import type { Session } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { Platform } from 'react-native';

import {
  parseAuthRedirect,
  recoveryErrorMessage,
  RESET_PASSWORD_PATH,
  type AuthRedirect,
} from '@/lib/auth-redirect';
import { queryClient } from '@/lib/query-client';
import { supabase } from '@/lib/supabase';

/**
 * A password reset in progress, from opening the emailed link until the new password is saved:
 * - `verifying`: the link's session is being set up,
 * - `ready`: signed in with the recovery session; the user can choose a new password,
 * - `failed`: the link could not be used (expired, already used, offline).
 */
export type PasswordRecovery =
  | { status: 'verifying' }
  | { status: 'ready' }
  | { status: 'failed'; message: string };

type AuthContextValue = {
  session: Session | null;
  loading: boolean;
  signIn(email: string, password: string): Promise<void>;
  /**
   * Creates an account. With email confirmations off a session comes back and the auth listener
   * signs the user in; otherwise `needsEmailConfirmation` is true and they must confirm first.
   */
  signUp(
    email: string,
    password: string,
    displayName: string
  ): Promise<{ needsEmailConfirmation: boolean }>;
  /** Emails a reset link that opens the app's reset-password screen. */
  requestPasswordReset(email: string): Promise<void>;
  /** Non-null while a reset link is being handled; the root layout then shows the reset screen. */
  passwordRecovery: PasswordRecovery | null;
  /** Saves the new password of a recovery session and ends the reset. */
  updatePassword(password: string): Promise<void>;
  /** Leaves the reset screen without changing the password. */
  endPasswordRecovery(): void;
  signOut(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

/** The URL the reset email sends the user back to, e.g. `baseballscoringapp://reset-password`. */
export function passwordResetRedirectUrl(): string {
  return Linking.createURL(RESET_PASSWORD_PATH);
}

async function startRecoverySession(link: AuthRedirect): Promise<void> {
  if (link.kind === 'error') throw new Error(link.message);
  const { error } =
    link.kind === 'session'
      ? await supabase.auth.setSession({
          access_token: link.accessToken,
          refresh_token: link.refreshToken,
        })
      : await supabase.auth.exchangeCodeForSession(link.code);
  if (error) throw error;
}

/** On web the tokens stay in the address bar; drop them once read. */
function clearAuthParamsFromAddressBar() {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [passwordRecovery, setPasswordRecovery] = useState<PasswordRecovery | null>(null);

  useEffect(() => {
    let active = true;
    // The user the cache currently belongs to, to spot a direct switch from user A to user B.
    let cacheUserId: string | null = null;

    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (!active) return;
      const nextUserId = next?.user.id ?? null;
      // Signed out (here, on another tab, or the session expired), or a different user signed
      // in without a sign-out in between: drop the last user's data.
      if (!next || (cacheUserId !== null && nextUserId !== cacheUserId)) queryClient.clear();
      cacheUserId = nextUserId;
      setSession(next);
      setLoading(false);
      // supabase-js reports a recovery session itself when it reads the link (PKCE exchange).
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery({ status: 'ready' });
      if (event === 'SIGNED_OUT') setPasswordRecovery(null);
    });

    supabase.auth
      .getSession()
      .then(({ data: { session: initial } }) => {
        if (!active) return;
        // An auth event may already have delivered a newer session; keep it.
        cacheUserId ??= initial?.user.id ?? null;
        setSession((current) => current ?? initial);
      })
      .catch(() => {
        // Treat an unreadable stored session as signed out.
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // The reset email's link opens the app (detectSessionInUrl is off, so supabase-js does not
  // read it). Each link is handled once: the hook returns the launch URL again on a reload.
  const url = Linking.useLinkingURL();
  const [recoveryUrl, setRecoveryUrl] = useState<string | null>(null);
  if (url && url !== recoveryUrl && parseAuthRedirect(url)?.recovery) {
    // A new reset link: show the reset screen at once (adjusting state while rendering).
    setRecoveryUrl(url);
    setPasswordRecovery({ status: 'verifying' });
  }
  useEffect(() => {
    const link = recoveryUrl ? parseAuthRedirect(recoveryUrl) : null;
    if (!link) return;
    clearAuthParamsFromAddressBar();
    // Not cancelled when the URL changes again: the reset must not be left half-way.
    startRecoverySession(link).then(
      () => setPasswordRecovery({ status: 'ready' }),
      (e: unknown) =>
        setPasswordRecovery({
          status: 'failed',
          message: recoveryErrorMessage(e as { message?: unknown; code?: unknown }),
        })
    );
  }, [recoveryUrl]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, []);

  const signUp = useCallback(async (email: string, password: string, displayName: string) => {
    // The on_auth_user_created trigger copies display_name from the user metadata into the profile.
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { display_name: displayName.trim() } },
    });
    if (error) throw error;
    return { needsEmailConfirmation: !data.session };
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: passwordResetRedirectUrl(),
    });
    if (error) throw error;
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    setPasswordRecovery(null);
  }, []);

  const endPasswordRecovery = useCallback(() => setPasswordRecovery(null), []);

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    // Nothing cached for this user may be shown to the next one.
    queryClient.clear();
    setPasswordRecovery(null);
  }, []);

  const value = useMemo(
    () => ({
      session,
      loading,
      signIn,
      signUp,
      requestPasswordReset,
      passwordRecovery,
      updatePassword,
      endPasswordRecovery,
      signOut,
    }),
    [
      session,
      loading,
      signIn,
      signUp,
      requestPasswordReset,
      passwordRecovery,
      updatePassword,
      endPasswordRecovery,
      signOut,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useSession(): AuthContextValue {
  const value = use(AuthContext);
  if (!value) {
    throw new Error('useSession must be used within an <AuthProvider />');
  }
  return value;
}
