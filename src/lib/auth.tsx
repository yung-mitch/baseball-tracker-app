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
  CONFIRM_EMAIL_PATH,
  OAUTH_CALLBACK_PATH,
  parseConfirmationLink,
  parseOAuthLink,
  parseRecoveryLink,
  RESET_PASSWORD_PATH,
  type AuthLink,
  type RecoveryLink,
} from '@/lib/auth-redirect';
import { handleConfirmationLink } from '@/lib/confirmation-links';
import { handleOAuthLink, type OAuthProvider } from '@/lib/oauth-links';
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

/**
 * A sign-up confirmation link being handled (src/lib/confirmation-links.ts), until its outcome
 * has been shown:
 * - `verifying`: the link's code is being exchanged,
 * - `confirmed`: the email is confirmed but this device is not signed in by the link (asked for
 *   elsewhere, already used, or someone already signed in); the user signs in themselves,
 * - `failed`: the link could not be used; `message` is fixed app wording.
 * A link that signs the user in ends the confirmation at once (null), so the app takes over.
 */
export type EmailConfirmation =
  | { status: 'verifying' }
  | { status: 'confirmed' }
  | { status: 'failed'; message: string };

/**
 * A Google or GitHub sign-in returning to the sign-in screen (src/lib/oauth-links.ts):
 * - `verifying`: the returned code is being exchanged,
 * - `failed`: the user cancelled or the code could not be used; `message` is fixed app wording.
 * Success ends it at once (null); the auth listener signs the user in.
 */
export type OAuthSignIn = { status: 'verifying' } | { status: 'failed'; message: string };

type AuthContextValue = {
  session: Session | null;
  loading: boolean;
  signIn(email: string, password: string): Promise<void>;
  /**
   * Creates an account. With email confirmations off a session comes back and the auth listener
   * signs the user in; otherwise `needsEmailConfirmation` is true and they must confirm first,
   * with a link that opens the app's confirm-email screen.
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
  /** Non-null while a confirmation link is being handled; the root layout then shows its screen. */
  emailConfirmation: EmailConfirmation | null;
  /** Leaves the confirm-email screen. */
  endEmailConfirmation(): void;
  /** Emails the sign-up confirmation link again, to the same confirm-email screen. */
  resendConfirmation(email: string): Promise<void>;
  /**
   * Signs in (or signs up, on first use) with Google or GitHub. Web only: the browser leaves for
   * the provider and comes back to the sign-in screen, where `oauthSignIn` tracks the result.
   */
  signInWithProvider(provider: OAuthProvider): Promise<void>;
  /** Non-null while a provider sign-in's return is handled, or after it failed. */
  oauthSignIn: OAuthSignIn | null;
  /** Clears a failed provider sign-in's message. */
  endOAuthSignIn(): void;
  signOut(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

/** The URL the reset email sends the user back to, e.g. `baseballscoringapp://reset-password`. */
export function passwordResetRedirectUrl(): string {
  return Linking.createURL(RESET_PASSWORD_PATH);
}

/** The URL the sign-up confirmation email sends the user back to. */
export function confirmEmailRedirectUrl(): string {
  return Linking.createURL(CONFIRM_EMAIL_PATH);
}

/** The URL a Google or GitHub sign-in returns to: the sign-in screen. */
export function oauthRedirectUrl(): string {
  return Linking.createURL(OAUTH_CALLBACK_PATH);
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
  const [emailConfirmation, setEmailConfirmation] = useState<EmailConfirmation | null>(null);
  const [oauthSignIn, setOAuthSignIn] = useState<OAuthSignIn | null>(null);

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
      if (event === 'SIGNED_OUT') {
        setPasswordRecovery(null);
        setEmailConfirmation(null);
      }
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
  //
  // A delivery that is not a reset link may be a sign-up confirmation link (confirmation-links.ts),
  // the two never overlap. A confirmation link is ignored while one is verifying (the same reason
  // as above), and while a reset is verifying or ready: it must not race the reset's exchange for
  // this device's verifier, nor touch the recovery session. A reset link never touches a
  // confirmation; the route gate shows the reset first.
  //
  // A provider sign-in's return (oauth-links.ts) lands on /sign-in, which neither of the others
  // uses. It is ignored while any of the three is verifying, or while a reset is ready, for the
  // same reasons: one verifier exchange at a time, and never touch a recovery session.
  const delivery = useLinkDeliveries();
  const [seenDelivery, setSeenDelivery] = useState<LinkDelivery | null>(null);
  const [pendingLink, setPendingLink] = useState<{ link: RecoveryLink } | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<{ link: AuthLink } | null>(null);
  const [pendingOAuth, setPendingOAuth] = useState<{ link: AuthLink } | null>(null);
  if (delivery !== seenDelivery) {
    // Adjusting state while rendering, so the reset (or confirmation) screen shows at once.
    setSeenDelivery(delivery);
    const recoveryInProgress = passwordRecovery !== null && passwordRecovery.status !== 'failed';
    const link = delivery ? parseRecoveryLink(delivery.url) : null;
    const confirmation = delivery && !link ? parseConfirmationLink(delivery.url) : null;
    const oauth = delivery && !link && !confirmation ? parseOAuthLink(delivery.url) : null;
    if (link && !recoveryInProgress) {
      setPendingLink({ link });
      setPasswordRecovery({ status: 'verifying' });
    } else if (
      confirmation &&
      !recoveryInProgress &&
      emailConfirmation?.status !== 'verifying'
    ) {
      setPendingConfirmation({ link: confirmation });
      setEmailConfirmation({ status: 'verifying' });
    } else if (
      oauth &&
      !recoveryInProgress &&
      emailConfirmation?.status !== 'verifying' &&
      oauthSignIn?.status !== 'verifying'
    ) {
      setPendingOAuth({ link: oauth });
      setOAuthSignIn({ status: 'verifying' });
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
  useEffect(() => {
    if (!pendingConfirmation) return;
    clearAuthParamsFromAddressBar();
    // Not cancelled when another link arrives, as for a reset link.
    void handleConfirmationLink(pendingConfirmation.link, supabase.auth).then((result) =>
      // Only while still verifying: the user may have left the spinner. Signed in, the
      // confirmation ends and the app takes over.
      setEmailConfirmation((current) =>
        current?.status !== 'verifying' ? current : result.status === 'signed-in' ? null : result
      )
    );
  }, [pendingConfirmation]);
  useEffect(() => {
    if (!pendingOAuth) return;
    clearAuthParamsFromAddressBar();
    void handleOAuthLink(pendingOAuth.link, supabase.auth).then((result) =>
      setOAuthSignIn((current) =>
        current?.status !== 'verifying' ? current : result.status === 'signed-in' ? null : result
      )
    );
  }, [pendingOAuth]);

  const signInWithProvider = useCallback(async (provider: OAuthProvider) => {
    setOAuthSignIn(null);
    // On web supabase-js stores the PKCE verifier, then sends the browser to the provider.
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: oauthRedirectUrl() },
    });
    if (error) throw error;
  }, []);

  const endOAuthSignIn = useCallback(() => setOAuthSignIn(null), []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, []);

  const signUp = useCallback(async (email: string, password: string, displayName: string) => {
    // The on_auth_user_created trigger copies display_name from the user metadata into the profile.
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { display_name: displayName.trim() },
        emailRedirectTo: confirmEmailRedirectUrl(),
      },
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

  const endEmailConfirmation = useCallback(() => setEmailConfirmation(null), []);

  const resendConfirmation = useCallback(async (email: string) => {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: { emailRedirectTo: confirmEmailRedirectUrl() },
    });
    if (error) throw error;
  }, []);

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    // Nothing cached for this user may be shown to the next one.
    queryClient.clear();
    setPasswordRecovery(null);
    setEmailConfirmation(null);
    setOAuthSignIn(null);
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
      emailConfirmation,
      endEmailConfirmation,
      resendConfirmation,
      signInWithProvider,
      oauthSignIn,
      endOAuthSignIn,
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
      emailConfirmation,
      endEmailConfirmation,
      resendConfirmation,
      signInWithProvider,
      oauthSignIn,
      endOAuthSignIn,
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
