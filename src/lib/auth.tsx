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
  failureOfError,
  jwtSubject,
  parseAuthRedirect,
  recoveryFailureMessage,
  RESET_PASSWORD_PATH,
  type AuthRedirectLink,
  type RecoveryFailure,
} from '@/lib/auth-redirect';
import { queryClient } from '@/lib/query-client';
import {
  markRecoveryLinkHandled,
  recoveryLinkFingerprint,
  wasRecoveryLinkHandled,
} from '@/lib/recovery-links';
import { supabase } from '@/lib/supabase';

/**
 * A password reset in progress, from opening the emailed link until the new password is saved:
 * - `verifying`: the link's session is being set up,
 * - `ready`: signed in with the recovery session; the user can choose a new password,
 * - `failed`: the link could not be used (expired, already used, another user is signed in);
 *   `message` is fixed app wording, never text from the link.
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

const failed = (failure: RecoveryFailure): PasswordRecovery => ({
  status: 'failed',
  message: recoveryFailureMessage(failure),
});

/**
 * Uses a reset link, and returns the state of the reset (null: nothing to do).
 * - A link used before, even in an earlier launch, is ignored.
 * - A link for another user than the signed-in one never replaces that session, and neither
 *   does any link while the stored session cannot be read (fail closed).
 * - A link is only remembered as used once it passed every check, right before it is used, so
 *   a refused link can be opened again (e.g. after signing out, as the message says).
 * Tokens and claims are never logged or stored.
 */
async function applyRecoveryLink(url: string, link: AuthRedirectLink): Promise<PasswordRecovery | null> {
  const fingerprint = recoveryLinkFingerprint(url);
  if (await wasRecoveryLinkHandled(fingerprint)) return null;

  if (link.kind === 'error') return failed(link.failure);

  // The stored session, read through supabase-js so it is known even on a cold start. On an
  // error (e.g. a stored session whose refresh failed) it may still be in storage: refuse.
  const { data, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) return failed('unknown');
  const current = data.session?.user.id ?? null;
  if (current !== null && current !== jwtSubject(link.accessToken)) return failed('other-user');

  // Every check passed: remember the link before using it, so a crash or a kill half-way, or
  // the OS delivering it again after a cold start, never lets it be used twice.
  await markRecoveryLinkHandled(fingerprint);
  const { error } = await supabase.auth.setSession({
    access_token: link.accessToken,
    refresh_token: link.refreshToken,
  });
  if (error) return failed(failureOfError(error));
  return { status: 'ready' };
}

/** One hand-over of a URL to the app: the launch URL (seq 0) or a later `url` event. */
type LinkDelivery = { url: string; seq: number };

/**
 * Every URL the OS hands the app. Unlike useLinkingURL, opening the same link again is a new
 * delivery, so a refused reset link can be opened again in the same run.
 */
function useLinkDeliveries(): LinkDelivery | null {
  const [delivery, setDelivery] = useState<LinkDelivery | null>(() => {
    const url = Linking.getLinkingURL();
    return url ? { url, seq: 0 } : null;
  });
  useEffect(() => {
    const subscription = Linking.addEventListener('url', ({ url }) =>
      setDelivery((last) => ({ url, seq: (last?.seq ?? 0) + 1 }))
    );
    return () => subscription.remove();
  }, []);
  return delivery;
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
      // supabase-js reports a recovery session itself when it reads a link (detectSessionInUrl).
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
  // read it). Only a link to /reset-password with type=recovery is used (see auth-redirect.ts).
  // Each delivery is handled once; a link that was used is ignored for good, across launches
  // (the OS can deliver the launch URL again).
  const delivery = useLinkDeliveries();
  const [recoveryDelivery, setRecoveryDelivery] = useState<LinkDelivery | null>(null);
  if (delivery && delivery !== recoveryDelivery && parseAuthRedirect(delivery.url)?.recovery) {
    // A new reset link: show the reset screen at once (adjusting state while rendering).
    setRecoveryDelivery(delivery);
    setPasswordRecovery({ status: 'verifying' });
  }
  useEffect(() => {
    const url = recoveryDelivery?.url ?? null;
    const link = url ? parseAuthRedirect(url) : null;
    if (!url || !link?.recovery) return;
    clearAuthParamsFromAddressBar();
    // Not cancelled when the URL changes again: the reset must not be left half-way.
    applyRecoveryLink(url, link).then(setPasswordRecovery, (e: unknown) =>
      setPasswordRecovery(failed(failureOfError(e as { message?: unknown; code?: unknown })))
    );
  }, [recoveryDelivery]);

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
