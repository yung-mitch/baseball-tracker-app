import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { RecoveryLink } from '@/lib/auth-redirect';

/**
 * Using a password-reset link (parsed by src/lib/auth-redirect.ts) under the PKCE flow.
 *
 * Asking for a reset stores a one-time code verifier on this device (supabase-js does it in
 * resetPasswordForEmail; the auth storage keeps it across app restarts). The link carries only a
 * one-time `code`. Exchanging it needs that verifier, so a link asked for on another device, or
 * crafted from someone else's reset, never signs anyone in here: that is what closes login CSRF.
 * The checks below, in order, are what is left for the app to decide:
 * 1. A link handled before, even in an earlier launch, is ignored. Android re-delivers the launch
 *    intent when a killed app is reopened from Recents; the code would fail anyway, but the user
 *    must not see a failure for a reset that worked.
 * 2. If the stored session cannot be read, nothing is exchanged (fail closed).
 * 3. If someone is signed in, nothing is exchanged: a successful exchange would replace that
 *    session, maybe with another account's. The link is not remembered, but signing out clears
 *    every pending verifier (auth-js does that), so the message asks for a new link.
 * 4. Otherwise the link is remembered, then its code exchanged. supabase-js reports the recovery
 *    session with a PASSWORD_RECOVERY event and removes the verifier, whatever the outcome.
 * Failures are shown in fixed wording only, never with text from the link or the server.
 *
 * Only a fingerprint of the code is stored: a 53-bit non-cryptographic hash. It identifies a code
 * that comes back verbatim, and cannot be turned back into the code. The list is bounded and
 * entries expire.
 */

export const HANDLED_RECOVERY_LINKS_KEY = 'mllb.handledRecoveryLinks';
/** Older entries are dropped: by then the link's code has long expired anyway. */
export const HANDLED_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_HANDLED_LINKS = 20;

type HandledLink = { f: string; t: number };

/** cyrb53: a fast 53-bit string hash (public domain), as hex. Not for secrets or security. */
export function recoveryLinkFingerprint(code: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < code.length; i++) {
    const ch = code.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/** Drops expired and malformed entries and keeps the newest `MAX_HANDLED_LINKS`. */
export function pruneHandledLinks(entries: unknown, now: number): HandledLink[] {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter(
      (e): e is HandledLink =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as HandledLink).f === 'string' &&
        typeof (e as HandledLink).t === 'number' &&
        now - (e as HandledLink).t < HANDLED_LINK_TTL_MS &&
        (e as HandledLink).t <= now
    )
    .sort((a, b) => b.t - a.t)
    .slice(0, MAX_HANDLED_LINKS);
}

async function readHandled(now: number): Promise<HandledLink[]> {
  try {
    const raw = await AsyncStorage.getItem(HANDLED_RECOVERY_LINKS_KEY);
    return pruneHandledLinks(raw ? JSON.parse(raw) : [], now);
  } catch {
    return [];
  }
}

/** True when this link was handled before (and has not expired from the list). */
export async function wasRecoveryLinkHandled(fingerprint: string, now = Date.now()): Promise<boolean> {
  return (await readHandled(now)).some((e) => e.f === fingerprint);
}

/** Records a link as handled. Best effort: a storage failure only loses the memory. */
export async function markRecoveryLinkHandled(fingerprint: string, now = Date.now()): Promise<void> {
  const kept = (await readHandled(now)).filter((e) => e.f !== fingerprint);
  const next = pruneHandledLinks([{ f: fingerprint, t: now }, ...kept], now);
  try {
    await AsyncStorage.setItem(HANDLED_RECOVERY_LINKS_KEY, JSON.stringify(next));
  } catch {
    // Best effort.
  }
}

/** Why a reset link could not be used. Each maps to fixed wording. */
export type RecoveryFailure = 'expired' | 'signed-in' | 'other-device' | 'unknown';

/** What to tell someone whose reset link did not work. Fixed wording only. */
export function recoveryFailureMessage(failure: RecoveryFailure): string {
  switch (failure) {
    case 'expired':
      return 'This reset link is invalid or has expired. Request a new one from the sign-in screen.';
    case 'signed-in':
      return "You're already signed in, so this reset link was not used. To reset your password, sign out and request a new link.";
    case 'other-device':
      return 'Open this reset link on the device where you asked for it. If you did, request a new one from the sign-in screen.';
    default:
      return 'This reset link could not be used. Request a new one from the sign-in screen.';
  }
}

/** Auth error codes for a code that was already used, or is too old. */
const EXPIRED_CODES = new Set(['flow_state_not_found', 'flow_state_expired', 'otp_expired']);

/** An error from exchanging the code, as a failure (its text is never shown). */
export function failureOfExchangeError(
  error: { name?: unknown; code?: unknown; message?: unknown } | null
): RecoveryFailure {
  if (error?.name === 'AuthPKCECodeVerifierMissingError' || error?.code === 'pkce_code_verifier_not_found') {
    return 'other-device';
  }
  return typeof error?.code === 'string' && EXPIRED_CODES.has(error.code) ? 'expired' : 'unknown';
}

/** The two auth calls a reset link needs (supabase.auth in the app). */
export type RecoveryAuth = Pick<SupabaseClient['auth'], 'getSession' | 'exchangeCodeForSession'>;

/** Where using a reset link left the reset; null: nothing to show (e.g. a link used before). */
export type RecoveryResult = { status: 'ready' } | { status: 'failed'; message: string } | null;

const failed = (failure: RecoveryFailure): RecoveryResult => ({
  status: 'failed',
  message: recoveryFailureMessage(failure),
});

/** Uses a reset link, with the checks in the order described at the top of this file. */
export async function handleRecoveryLink(link: RecoveryLink, auth: RecoveryAuth): Promise<RecoveryResult> {
  if (link.kind === 'error') return failed(link.expired ? 'expired' : 'unknown');
  try {
    const fingerprint = recoveryLinkFingerprint(link.code);
    if (await wasRecoveryLinkHandled(fingerprint)) return null;

    // Read through supabase-js so a stored session is known even on a cold start. On an error
    // (e.g. a stored session whose refresh failed) it may still be in storage: refuse.
    const { data: current, error: sessionError } = await auth.getSession();
    if (sessionError) return failed('unknown');
    if (current.session) return failed('signed-in');

    // Remembered before use, so a kill half-way or a re-delivery never shows it a second time.
    await markRecoveryLinkHandled(fingerprint);
    const { data, error } = await auth.exchangeCodeForSession(link.code);
    if (error) return failed(failureOfExchangeError(error));
    // auth-js also returns the stored flow's redirectType ('recovery' for a reset); its types
    // omit it. Anything else signed the user in but is not a reset.
    return (data as { redirectType?: unknown }).redirectType === 'recovery' ? { status: 'ready' } : null;
  } catch {
    return failed('unknown');
  }
}
