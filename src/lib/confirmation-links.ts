import type { AuthLink } from '@/lib/auth-redirect';
import {
  EXCHANGE_TIMEOUT_MS,
  failureOfExchangeError,
  withTimeout,
  type RecoveryAuth,
} from '@/lib/recovery-links';

/**
 * Using a sign-up confirmation link (parsed by src/lib/auth-redirect.ts) under the PKCE flow.
 *
 * It differs from the password-reset flow in recovery-links.ts because the link's purpose is
 * already served when it arrives: Supabase Auth confirmed the email before redirecting here. All
 * that is left is to sign the person in when this device can, and otherwise to say the email is
 * confirmed and ask them to sign in. So:
 * - There is no handled-link memory. A link delivered again after success finds a session and
 *   reports `confirmed`; a spent code that is exchanged anyway is also `confirmed`.
 * - Someone already signed in is never replaced: nothing is exchanged and the result is `confirmed`.
 * - A code that cannot be exchanged here (asked for on another device, spent, or expired) is
 *   `confirmed` too, never an error: the email is confirmed regardless.
 * - If the stored session cannot be read, nothing is exchanged (fail closed).
 * Failures are shown in fixed wording only, never with text from the link or the server.
 */

export type ConfirmationResult =
  | { status: 'signed-in' }
  | { status: 'confirmed' }
  | { status: 'failed'; message: string };

/** Shown on the sign-in screen after a confirmation that did not sign this device in. */
export const CONFIRMED_MESSAGE = 'Your email is confirmed. Sign in to continue.';

/** What to tell someone whose confirmation link did not work. Fixed wording only. */
export function confirmationFailureMessage(expired: boolean): string {
  return expired
    ? 'This confirmation link is invalid or has expired. Sign in with your email and password to get a new one.'
    : 'This confirmation link could not be used. Sign in with your email and password to get a new one.';
}

const failed = (expired: boolean): ConfirmationResult => ({
  status: 'failed',
  message: confirmationFailureMessage(expired),
});

/** Uses a confirmation link, with the rules described at the top of this file. */
export async function handleConfirmationLink(
  link: AuthLink,
  auth: RecoveryAuth,
  timeoutMs = EXCHANGE_TIMEOUT_MS
): Promise<ConfirmationResult> {
  if (link.kind === 'error') return failed(link.expired);
  try {
    const { data: current, error: sessionError } = await auth.getSession();
    if (sessionError) return failed(false);
    if (current.session) return { status: 'confirmed' };

    const { error } = await withTimeout(auth.exchangeCodeForSession(link.code), timeoutMs);
    if (!error) return { status: 'signed-in' };
    return failureOfExchangeError(error) === 'unknown' ? failed(false) : { status: 'confirmed' };
  } catch {
    return failed(false);
  }
}
