/**
 * Reading the links Supabase Auth sends users back to the app with.
 *
 * The client uses supabase-js's default (implicit) flow with `detectSessionInUrl: false`, so the
 * app reads these links itself. After a password-reset email, Supabase redirects to the
 * `redirectTo` URL (the app's `/reset-password` route) with either
 * - the session in the fragment: `#access_token=…&refresh_token=…&type=recovery` (implicit flow),
 * - a `?code=…` to exchange for a session (PKCE flow, if the client is ever switched to it), or
 * - an error, e.g. `#error=access_denied&error_code=otp_expired&error_description=…`.
 */

/** The app route a password-reset email links to. */
export const RESET_PASSWORD_PATH = '/reset-password';

export type AuthRedirect =
  | { kind: 'session'; accessToken: string; refreshToken: string }
  | { kind: 'code'; code: string }
  | { kind: 'error'; message: string };

export type AuthRedirectLink = AuthRedirect & {
  /** A password-recovery link: `type=recovery`, or any auth link to the reset-password route. */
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

/** The path of a URL such as `scheme://reset-password?…`, `exp://host:8081/--/reset-password#…`. */
function pathOf(url: string): string {
  const withoutQuery = url.split(/[?#]/, 1)[0];
  return withoutQuery.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '/');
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

  const recovery = params.type === 'recovery' || pathOf(url).endsWith(RESET_PASSWORD_PATH);

  if (params.error || params.error_code || params.error_description) {
    const message =
      params.error_description || params.error_code || params.error || 'The link could not be used.';
    return { kind: 'error', message, recovery };
  }
  if (params.access_token && params.refresh_token) {
    return {
      kind: 'session',
      accessToken: params.access_token,
      refreshToken: params.refresh_token,
      recovery,
    };
  }
  if (params.code) return { kind: 'code', code: params.code, recovery };
  return null;
}

/** What to tell someone whose reset link did not work. */
export function recoveryErrorMessage(error: { message?: unknown; code?: unknown } | null): string {
  const text = typeof error?.message === 'string' ? error.message : '';
  if (/expired|invalid/i.test(text) || error?.code === 'otp_expired') {
    return 'This reset link is invalid or has expired. Request a new one from the sign-in screen.';
  }
  return text
    ? `This reset link could not be used. ${text}`
    : 'This reset link could not be used. Request a new one from the sign-in screen.';
}
