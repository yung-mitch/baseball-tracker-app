/**
 * Reading the links Supabase Auth sends users back to the app with.
 *
 * The client uses supabase-js's default (implicit) flow with `detectSessionInUrl: false`, so the
 * app reads these links itself. After a password-reset email, Supabase redirects to the
 * `redirectTo` URL (the app's `/reset-password` route) with either
 * - the session in the fragment: `#access_token=…&refresh_token=…&type=recovery`, or
 * - an error, e.g. `#error=access_denied&error_code=otp_expired&error_description=…`.
 *
 * Anyone can craft such a link, so it is trusted as little as possible:
 * - a session is only taken from a link to `/reset-password` that also says `type=recovery`
 *   (anything else is an ordinary deep link and is ignored),
 * - an error link is shown with fixed wording keyed off its code, never with its text,
 * - and the caller never lets a link replace another signed-in user (see src/lib/auth.tsx).
 */

/** The app route a password-reset email links to. */
export const RESET_PASSWORD_PATH = '/reset-password';

/** Why a reset link could not be used. Each maps to fixed wording. */
export type RecoveryFailure = 'expired' | 'other-user' | 'unknown';

export type AuthRedirect =
  | { kind: 'session'; accessToken: string; refreshToken: string }
  | { kind: 'error'; failure: RecoveryFailure };

export type AuthRedirectLink = AuthRedirect & {
  /**
   * The link may be acted on as a password reset. A session link needs both the reset path and
   * `type=recovery`; an error link (which never touches the session) only the reset path.
   */
  recovery: boolean;
};

function decode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

/** Parses `a=1&b=2` (no leading `?` or `#`). Later keys win. */
function parseParams(text: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const part of text.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = decode(eq === -1 ? part : part.slice(0, eq));
    params[key] = eq === -1 ? '' : decode(part.slice(eq + 1));
  }
  return params;
}

/** Schemes whose URLs have a real host before the path (web, Expo Go). */
const HOST_SCHEMES = new Set(['http', 'https', 'exp', 'exps']);

/**
 * The app route a URL points at:
 * - `baseballscoringapp://reset-password` and `baseballscoringapp:///reset-password` (the app
 *   scheme, where the "host" is the first path segment),
 * - `exp://192.168.1.5:8081/--/reset-password` (Expo Go, whose routes follow `/--`),
 * - `http://localhost:8081/reset-password` (web).
 * Without a trailing slash; null when the URL has no scheme.
 */
export function appPathOf(url: string): string | null {
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)/i.exec(url);
  if (!match) return null;
  const [, scheme, host, rest] = match;
  let path = HOST_SCHEMES.has(scheme.toLowerCase()) ? rest : `/${host}${rest}`;
  if (path.startsWith('/--/') || path === '/--') path = path.slice(3);
  path = path.replace(/\/{2,}/g, '/').replace(/\/$/, '');
  return path.startsWith('/') ? path : `/${path}`;
}

/** Maps a link's error code to a failure; unknown codes are not trusted for wording. */
function failureOfCode(params: Record<string, string>): RecoveryFailure {
  const code = params.error_code || params.error;
  return code === 'otp_expired' || code === 'access_denied' ? 'expired' : 'unknown';
}

/**
 * The auth result carried by a redirect URL, or null when the URL carries none (an ordinary
 * deep link). Query and fragment parameters are both read; the fragment wins.
 */
export function parseAuthRedirect(url: string): AuthRedirectLink | null {
  const hashAt = url.indexOf('#');
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const queryAt = beforeHash.indexOf('?');
  const params = {
    ...(queryAt === -1 ? {} : parseParams(beforeHash.slice(queryAt + 1))),
    ...(hashAt === -1 ? {} : parseParams(url.slice(hashAt + 1))),
  };

  const onResetPath = appPathOf(url) === RESET_PASSWORD_PATH;

  if (params.error || params.error_code || params.error_description) {
    return { kind: 'error', failure: failureOfCode(params), recovery: onResetPath };
  }
  if (params.access_token && params.refresh_token) {
    return {
      kind: 'session',
      accessToken: params.access_token,
      refreshToken: params.refresh_token,
      recovery: onResetPath && params.type === 'recovery',
    };
  }
  return null;
}

/**
 * The `sub` (user id) claim of a JWT, read WITHOUT verifying it. Only for comparing a link's
 * user with the signed-in one before deciding whether to use the link; the server verifies the
 * token when it is used. Null when the token cannot be read.
 */
export function jwtSubject(token: string): string | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const claims: unknown = JSON.parse(globalThis.atob(padded));
    const sub = (claims as { sub?: unknown } | null)?.sub;
    return typeof sub === 'string' && sub ? sub : null;
  } catch {
    return null;
  }
}

/** A server error from using the link, as a failure (its text is never shown). */
export function failureOfError(error: { message?: unknown; code?: unknown } | null): RecoveryFailure {
  const text = typeof error?.message === 'string' ? error.message : '';
  if (/expired|invalid|not found/i.test(text) || error?.code === 'otp_expired') return 'expired';
  return 'unknown';
}

/** What to tell someone whose reset link did not work. Fixed wording only. */
export function recoveryFailureMessage(failure: RecoveryFailure): string {
  switch (failure) {
    case 'expired':
      return 'This reset link is invalid or has expired. Request a new one from the sign-in screen.';
    case 'other-user':
      return "You're signed in as someone else. Sign out first, then open the reset link again.";
    default:
      return 'This reset link could not be used. Request a new one from the sign-in screen.';
  }
}
