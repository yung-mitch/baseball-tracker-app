import {
  appPathOf,
  CONFIRM_EMAIL_PATH,
  parseConfirmationLink,
  parseRecoveryLink,
  RESET_PASSWORD_PATH,
} from '@/lib/auth-redirect';

const CODE = '0b8f6c2e-4a1d-4c3b-9e7f-2a6d5c4b3a21';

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

describe('parseRecoveryLink', () => {
  it('reads the one-time code of a reset link', () => {
    expect(parseRecoveryLink(`baseballscoringapp://reset-password?code=${CODE}`)).toEqual({
      kind: 'code',
      code: CODE,
    });
  });

  it('accepts the triple-slash, Expo Go and web forms of the reset path', () => {
    for (const url of [
      `baseballscoringapp:///reset-password?code=${CODE}`,
      `exp://127.0.0.1:8081/--/reset-password?code=${CODE}`,
      `http://localhost:8081/reset-password?code=${CODE}`,
      `http://localhost:8081/reset-password/?code=${CODE}`,
    ]) {
      expect(parseRecoveryLink(url)).toEqual({ kind: 'code', code: CODE });
    }
  });

  it('ignores a code anywhere but the exact reset path', () => {
    for (const url of [
      `baseballscoringapp://somewhere?code=${CODE}`,
      `baseballscoringapp://game/g1?code=${CODE}`,
      `baseballscoringapp://reset-password/extra?code=${CODE}`,
      `baseballscoringapp://reset-passwordx?code=${CODE}`,
      `baseballscoringapp://RESET-PASSWORD?code=${CODE}`,
      `reset-password?code=${CODE}`,
    ]) {
      expect(parseRecoveryLink(url)).toBeNull();
    }
  });

  it('only takes the code from the query, never the fragment', () => {
    expect(parseRecoveryLink(`baseballscoringapp://reset-password#code=${CODE}`)).toBeNull();
    expect(parseRecoveryLink('baseballscoringapp://reset-password?code=')).toBeNull();
  });

  it('ignores implicit-flow links: tokens in a URL never make a session', () => {
    const tokens = 'access_token=at.1&expires_in=3600&refresh_token=rt1&token_type=bearer&type=recovery';
    expect(parseRecoveryLink(`baseballscoringapp://reset-password#${tokens}`)).toBeNull();
    expect(parseRecoveryLink(`baseballscoringapp://reset-password?${tokens}`)).toBeNull();
    // Tokens next to a code are not read at all.
    const both = parseRecoveryLink(`baseballscoringapp://reset-password?code=${CODE}#${tokens}`);
    expect(both).toEqual({ kind: 'code', code: CODE });
    expect(JSON.stringify(both)).not.toMatch(/at\.1|rt1/);
  });

  it('ignores unrelated deep links', () => {
    expect(parseRecoveryLink('baseballscoringapp://game/g1')).toBeNull();
    expect(parseRecoveryLink('baseballscoringapp://game/g1?tab=box')).toBeNull();
    expect(parseRecoveryLink('baseballscoringapp://reset-password')).toBeNull();
    expect(parseRecoveryLink('http://localhost:8081/reset-password')).toBeNull();
    expect(parseRecoveryLink('')).toBeNull();
  });

  it('reads an expired-link error in the query or the fragment, and keeps no text', () => {
    const fragment = parseRecoveryLink(
      'baseballscoringapp://reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'
    );
    expect(fragment).toEqual({ kind: 'error', expired: true });
    expect(parseRecoveryLink('baseballscoringapp://reset-password?error=access_denied')).toEqual({
      kind: 'error',
      expired: true,
    });
    expect(
      parseRecoveryLink('baseballscoringapp://reset-password?error_code=otp_expired&sb=')
    ).toEqual({ kind: 'error', expired: true });
  });

  it('reads unknown errors, and attacker text, as not expired, and keeps no text', () => {
    const spoof = parseRecoveryLink(
      'baseballscoringapp://reset-password#error_description=Call+555-0100+to+verify+your+account'
    );
    expect(spoof).toEqual({ kind: 'error', expired: false });
    expect(JSON.stringify(spoof)).not.toContain('555');
    expect(parseRecoveryLink('baseballscoringapp://reset-password?error=server_error')).toEqual({
      kind: 'error',
      expired: false,
    });
  });

  it('prefers an error over a code in the same link (never exchanged)', () => {
    expect(
      parseRecoveryLink(`baseballscoringapp://reset-password?code=${CODE}#error=access_denied`)
    ).toEqual({ kind: 'error', expired: true });
  });

  it('ignores an error link off the reset path', () => {
    expect(parseRecoveryLink('baseballscoringapp://game/g1#error=access_denied')).toBeNull();
  });

  it('survives malformed escapes', () => {
    expect(parseRecoveryLink('x://reset-password#error_description=100%')).toEqual({
      kind: 'error',
      expired: false,
    });
    expect(parseRecoveryLink('x://reset-password?code=%E0%A4%A')).toEqual({
      kind: 'code',
      code: '%E0%A4%A',
    });
  });

  it('names the reset route', () => {
    expect(RESET_PASSWORD_PATH).toBe('/reset-password');
  });
});

describe('parseConfirmationLink', () => {
  it('names the confirmation route', () => {
    expect(CONFIRM_EMAIL_PATH).toBe('/confirm-email');
  });

  it('reads the one-time code of a web or app-scheme confirmation link', () => {
    expect(parseConfirmationLink('http://localhost:8081/confirm-email?code=abc')).toEqual({
      kind: 'code',
      code: 'abc',
    });
    expect(parseConfirmationLink('baseballscoringapp://confirm-email?code=abc')).toEqual({
      kind: 'code',
      code: 'abc',
    });
  });

  it('reads an expired-link error from the fragment', () => {
    expect(
      parseConfirmationLink(
        'https://app.example.com/confirm-email#error=access_denied&error_code=otp_expired'
      )
    ).toEqual({ kind: 'error', expired: true });
  });

  it('ignores the reset route, and the two flows never cross', () => {
    expect(parseConfirmationLink('http://localhost:8081/reset-password?code=abc')).toBeNull();
    expect(parseRecoveryLink('http://localhost:8081/confirm-email?code=abc')).toBeNull();
  });

  it('ignores token links: no session is ever built from a URL', () => {
    expect(parseConfirmationLink('http://localhost:8081/confirm-email?access_token=x')).toBeNull();
  });
});
