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

import { parseRecoveryLink, RESET_PASSWORD_PATH, type RecoveryLink } from '@/lib/auth-redirect';
import { queryClient } from '@/lib/query-client';
import { handleRecoveryLink, type RecoveryResult } from '@/lib/recovery-links';
import { supabase } from '@/lib/supabase';

/**
 * A password reset in progress, from opening the emailed link until the new password is saved:
 * - `verifying`: the link's code is being exchanged,
 * - `ready`: signed in with the recovery session; the user can choose a new password,
 * - `failed`: the link could not be used (expired, already used, another device, someone signed
 *   in); `message` is fixed app wording, never text from the link or the server.
 */
export type PasswordRecovery = { status: 'verifying' } | NonNullable<RecoveryResult>;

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
  /**
   * Emails a reset link that opens the app's reset-password screen. Under PKCE the link only
   * works on this device, which keeps the code verifier until the link is used.
   */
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

/** On web the code stays in the address bar; drop it once read. */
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
      // supabase-js reports the recovery session when the reset link's code is exchanged.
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

  // The reset email's link opens the app (detectSessionInUrl is off, so supabase-js never reads
  // a URL itself). Only a reset link is acted on (auth-redirect.ts), with the checks in
  // recovery-links.ts. Each delivery is looked at once. While a reset is verifying or ready,
  // further links are ignored: the same link again (a re-tap, a re-delivery) must not wipe the
  // new-password form, and no other code link could succeed. While verifying, the exchange under
  // way spends this device's only reachable verifier; once ready, the user is signed in, so any
  // code link would be refused.
  const delivery = useLinkDeliveries();
  const [seenDelivery, setSeenDelivery] = useState<LinkDelivery | null>(null);
  const [pendingLink, setPendingLink] = useState<{ link: RecoveryLink } | null>(null);
  if (delivery !== seenDelivery) {
    // Adjusting state while rendering, so the reset screen shows at once.
    setSeenDelivery(delivery);
    const link = delivery ? parseRecoveryLink(delivery.url) : null;
    const inProgress = passwordRecovery !== null && passwordRecovery.status !== 'failed';
    if (link && !inProgress) {
      setPendingLink({ link });
      setPasswordRecovery({ status: 'verifying' });
    }
  }
  useEffect(() => {
    if (!pendingLink) return;
    clearAuthParamsFromAddressBar();
    // Not cancelled when another link arrives: the reset must not be left half-way.
    void handleRecoveryLink(pendingLink.link, supabase.auth).then((result) =>
      // Only while still verifying: the PASSWORD_RECOVERY event may already have shown the form,
      // or the user may have left the spinner ("Back to sign in").
      setPasswordRecovery((current) => (current?.status === 'verifying' ? result : current))
    );
  }, [pendingLink]);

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
