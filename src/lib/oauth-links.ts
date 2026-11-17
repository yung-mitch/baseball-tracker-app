import type { AuthLink } from '@/lib/auth-redirect';
import { EXCHANGE_TIMEOUT_MS, withTimeout, type RecoveryAuth } from '@/lib/recovery-links';

/**
 * Finishing a "Continue with Google / GitHub" sign-in (web only for now) under the PKCE flow.
 *
 * signInWithOAuth stores a code verifier on this device and sends the browser to the provider.
 * Supabase Auth then redirects back to the sign-in screen (OAUTH_CALLBACK_PATH) with either a
 * one-time `?code=` or an error (e.g. the user cancelled). So:
 * - an error link fails with fixed wording,
 * - someone already signed in is never replaced: nothing is exchanged,
 * - if the stored session cannot be read, nothing is exchanged (fail closed),
 * - otherwise the code is exchanged; success signs the user in through the auth listener.
 * Failures are shown in fixed wording only, never with text from the link or the server.
 */

export type OAuthResult = { status: 'signed-in' } | { status: 'failed'; message: string };

export type OAuthProvider = 'google' | 'github';

export const OAUTH_PROVIDER_LABELS: Record<OAuthProvider, string> = {
  google: 'Google',
  github: 'GitHub',
};

/** What to tell someone whose provider sign-in did not finish. Fixed wording only. */
export const OAUTH_FAILED_MESSAGE =
  'Sign-in was cancelled or could not be completed. Please try again.';

const failed: OAuthResult = { status: 'failed', message: OAUTH_FAILED_MESSAGE };

/** Finishes a provider sign-in, with the rules described at the top of this file. */
export async function handleOAuthLink(
  link: AuthLink,
  auth: RecoveryAuth,
  timeoutMs = EXCHANGE_TIMEOUT_MS
): Promise<OAuthResult> {
  if (link.kind === 'error') return failed;
  try {
    const { data: current, error: sessionError } = await auth.getSession();
    if (sessionError) return failed;
    if (current.session) return { status: 'signed-in' };

    const { error } = await withTimeout(auth.exchangeCodeForSession(link.code), timeoutMs);
    return error ? failed : { status: 'signed-in' };
  } catch {
    return failed;
  }
}
