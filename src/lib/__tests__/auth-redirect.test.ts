import {
  appPathOf,
  failureOfError,
  jwtSubject,
  parseAuthRedirect,
  recoveryFailureMessage,
  RESET_PASSWORD_PATH,
} from '@/lib/auth-redirect';

const TOKENS = 'access_token=at.1&expires_in=3600&refresh_token=rt1&token_type=bearer';

/** Base64url without padding, as in a JWT (ASCII input only). */
function base64url(text: string): string {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** An unsigned JWT-shaped token with the given claims (the app never verifies it). */
function jwt(claims: object): string {
  const part = base64url(JSON.stringify(claims));
  return `eyJhbGciOiJIUzI1NiJ9.${part}.signature`;
}

describe('appPathOf', () => {
  it('reads the route of app-scheme, Expo Go and web URLs', () => {
    expect(appPathOf('baseballscoringapp://reset-password#x')).toBe('/reset-password');
    expect(appPathOf('baseballscoringapp:///reset-password?x')).toBe('/reset-password');
    expect(appPathOf('exp://192.168.1.5:8081/--/reset-password#x')).toBe('/reset-password');
    expect(appPathOf('http://localhost:8081/reset-password/')).toBe('/reset-password');
    expect(appPathOf('baseballscoringapp://game/g1')).toBe('/game/g1');
    expect(appPathOf('baseballscoringapp://reset-password/extra')).toBe('/reset-password/extra');
  });

  it('is null without a scheme', () => {
    expect(appPathOf('/reset-password')).toBeNull();
    expect(appPathOf('')).toBeNull();
  });
});

describe('parseAuthRedirect', () => {
  it('accepts a recovery session on the reset path', () => {
    expect(parseAuthRedirect(`baseballscoringapp://reset-password#${TOKENS}&type=recovery`)).toEqual({
      kind: 'session',
      accessToken: 'at.1',
      refreshToken: 'rt1',
      recovery: true,
    });
  });

  it('accepts the Expo Go and web forms of the reset path', () => {
    expect(
      parseAuthRedirect(`exp://192.168.1.5:8081/--/reset-password#${TOKENS}&type=recovery`)?.recovery
    ).toBe(true);
    expect(parseAuthRedirect(`http://localhost:8081/reset-password#${TOKENS}&type=recovery`)?.recovery).toBe(
      true
    );
  });

  it('does not act on the reset path without type=recovery', () => {
    expect(parseAuthRedirect(`baseballscoringapp://reset-password#${TOKENS}`)?.recovery).toBe(false);
    expect(parseAuthRedirect(`baseballscoringapp://reset-password#${TOKENS}&type=signup`)?.recovery).toBe(
      false
    );
  });

  it('does not act on type=recovery off the reset path', () => {
    for (const url of [
      `baseballscoringapp://somewhere#${TOKENS}&type=recovery`,
      `baseballscoringapp://game/g1#${TOKENS}&type=recovery`,
      `baseballscoringapp://reset-password/extra#${TOKENS}&type=recovery`,
      `baseballscoringapp://reset-passwordx#${TOKENS}&type=recovery`,
    ]) {
      expect(parseAuthRedirect(url)?.recovery).toBe(false);
    }
  });

  it('ignores unrelated deep links', () => {
    expect(parseAuthRedirect('baseballscoringapp://game/g1')).toBeNull();
    expect(parseAuthRedirect('baseballscoringapp://game/g1?tab=box')).toBeNull();
    expect(parseAuthRedirect('baseballscoringapp://reset-password')).toBeNull();
    expect(parseAuthRedirect('baseballscoringapp://reset-password#access_token=only')).toBeNull();
    expect(parseAuthRedirect('baseballscoringapp://reset-password?code=abc')).toBeNull();
    expect(parseAuthRedirect('')).toBeNull();
  });

  it('lets the fragment win over the query', () => {
    expect(
      parseAuthRedirect(
        'x://reset-password?access_token=old&refresh_token=old#access_token=new&refresh_token=new&type=recovery'
      )
    ).toMatchObject({ accessToken: 'new', refreshToken: 'new' });
  });

  it('maps known error codes to a failure and never keeps the description', () => {
    const expired = parseAuthRedirect(
      'baseballscoringapp://reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'
    );
    expect(expired).toEqual({ kind: 'error', failure: 'expired', recovery: true });
    expect(parseAuthRedirect('baseballscoringapp://reset-password?error=access_denied')).toEqual({
      kind: 'error',
      failure: 'expired',
      recovery: true,
    });
  });

  it('maps unknown error codes, and attacker text, to the generic failure', () => {
    const spoof = parseAuthRedirect(
      'baseballscoringapp://reset-password#error_description=Call+555-0100+to+verify+your+account'
    );
    expect(spoof).toEqual({ kind: 'error', failure: 'unknown', recovery: true });
    expect(JSON.stringify(spoof)).not.toContain('555');
    expect(parseAuthRedirect('baseballscoringapp://reset-password?error=server_error')).toMatchObject({
      failure: 'unknown',
    });
  });

  it('only shows an error link on the reset path', () => {
    expect(parseAuthRedirect('baseballscoringapp://game/g1#error=access_denied')?.recovery).toBe(false);
  });

  it('survives malformed escapes', () => {
    expect(parseAuthRedirect('x://reset-password#error_description=100%')).toMatchObject({
      kind: 'error',
      failure: 'unknown',
    });
  });

  it('names the reset route', () => {
    expect(RESET_PASSWORD_PATH).toBe('/reset-password');
  });
});

describe('jwtSubject', () => {
  it('reads the sub claim without verifying the token', () => {
    expect(jwtSubject(jwt({ sub: 'user-1', role: 'authenticated' }))).toBe('user-1');
  });

  it('reads base64url payloads that need padding', () => {
    // Supabase subjects are UUIDs; payload lengths vary, so every padding case comes up.
    expect(jwtSubject(jwt({ sub: '6f1c2a9e-3b4d-4e5f-8a7b-1c2d3e4f5a6b' }))).toBe(
      '6f1c2a9e-3b4d-4e5f-8a7b-1c2d3e4f5a6b'
    );
    expect(jwtSubject(jwt({ sub: 'a?>' }))).toBe('a?>');
    expect(jwtSubject(jwt({ sub: 'ab' }))).toBe('ab');
    expect(jwtSubject(jwt({ sub: 'abc' }))).toBe('abc');
  });

  it('is null for anything that is not a readable token with a sub', () => {
    expect(jwtSubject('not-a-jwt')).toBeNull();
    expect(jwtSubject('a.%%%.c')).toBeNull();
    expect(jwtSubject(jwt({ role: 'anon' }))).toBeNull();
    expect(jwtSubject(jwt({ sub: 42 }))).toBeNull();
    expect(jwtSubject('')).toBeNull();
  });
});

describe('failureOfError', () => {
  it('reads an expired or used token as expired', () => {
    expect(failureOfError({ message: 'Invalid Refresh Token: Already Used' })).toBe('expired');
    expect(failureOfError({ code: 'otp_expired' })).toBe('expired');
  });

  it('reads anything else as unknown', () => {
    expect(failureOfError({ message: 'Network request failed' })).toBe('unknown');
    expect(failureOfError(null)).toBe('unknown');
  });
});

describe('recoveryFailureMessage', () => {
  it('has fixed wording for each failure', () => {
    expect(recoveryFailureMessage('expired')).toMatch(/invalid or has expired/);
    expect(recoveryFailureMessage('other-user')).toBe(
      "You're signed in as someone else. Sign out first, then open the reset link again."
    );
    expect(recoveryFailureMessage('unknown')).toMatch(/could not be used/);
  });
});
