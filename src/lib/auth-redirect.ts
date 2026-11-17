/**
 * Reading the link an auth email (password reset, sign-up confirmation) sends the user back to
 * the app with.
 *
 * Supabase Auth runs the PKCE flow (`flowType: 'pkce'` in src/lib/supabase.ts). Asking for a
 * reset stores a one-time code verifier on this device; the email link, once verified by Auth,
 * redirects to the `redirectTo` URL (the app's `/reset-password` route; `/confirm-email` for the
 * sign-up confirmation link, which carries a code or error the same way) with either
 * - a one-time code in the query: `?code=…`, which only the device holding the verifier can
 *   exchange for a session (see src/lib/recovery-links.ts), or
 * - an error, e.g. `#error=access_denied&error_code=otp_expired&error_description=…` (query or
 *   fragment).
 *
 * Anyone can craft such a link, so this module only reads facts out of it:
 * - only a URL whose app route is exactly the flow's own route counts (`/reset-password` for the
 *   reset parser, `/confirm-email` for the confirmation parser, never each other's); any other
 *   URL is an ordinary deep link and is ignored,
 * - the code is read from the query only. Tokens (`access_token`, `refresh_token`, as the
 *   implicit flow sent them) are never read: no session is ever built from a URL,
 * - an error is reduced to "expired or not"; its text is never kept, so it can never be shown.
 */

/** The app route a password-reset email links to. */
export const RESET_PASSWORD_PATH = '/reset-password';

/** The app route a sign-up confirmation email links to. */
export const CONFIRM_EMAIL_PATH = '/confirm-email';

export type AuthLink =
  /** A one-time PKCE auth code, to exchange for a session. */
  | { kind: 'code'; code: string }
  /** Auth refused the email link (e.g. used or expired); `expired` keys the fixed wording. */
  | { kind: 'error'; expired: boolean };

/** A password-reset link; the same shape as any auth email link. */
export type RecoveryLink = AuthLink;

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

/**
 * The link a URL carries for the given app route, or null when it carries none (any other URL,
 * including a URL on that route with neither a code nor an error). An error wins over a code, so
 * a link with both is never exchanged.
 */
function parseAuthLink(url: string, path: string): AuthLink | null {
  if (appPathOf(url) !== path) return null;

  const hashAt = url.indexOf('#');
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const queryAt = beforeHash.indexOf('?');
  const query = queryAt === -1 ? {} : parseParams(beforeHash.slice(queryAt + 1));
  const fragment = hashAt === -1 ? {} : parseParams(url.slice(hashAt + 1));

  for (const params of [fragment, query]) {
    if ('error' in params || 'error_code' in params || 'error_description' in params) {
      const code = params.error_code || params.error;
      return { kind: 'error', expired: code === 'otp_expired' || code === 'access_denied' };
    }
  }
  return query.code ? { kind: 'code', code: query.code } : null;
}

/** The reset link a URL carries, or null when it carries none. */
export function parseRecoveryLink(url: string): RecoveryLink | null {
  return parseAuthLink(url, RESET_PASSWORD_PATH);
}

/** The sign-up confirmation link a URL carries, or null when it carries none. */
export function parseConfirmationLink(url: string): AuthLink | null {
  return parseAuthLink(url, CONFIRM_EMAIL_PATH);
}

/**
 * The app route a Google or GitHub sign-in returns to (src/lib/oauth-links.ts). It is the sign-in
 * screen itself, which the signed-out gate already shows, so no extra route or gate is needed.
 */
export const OAUTH_CALLBACK_PATH = '/sign-in';

/** The OAuth sign-in result a URL carries, or null when it carries none. */
export function parseOAuthLink(url: string): AuthLink | null {
  return parseAuthLink(url, OAUTH_CALLBACK_PATH);
}
