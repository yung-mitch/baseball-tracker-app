import { parseAuthRedirect, recoveryErrorMessage, RESET_PASSWORD_PATH } from '@/lib/auth-redirect';

describe('parseAuthRedirect', () => {
  it('reads an implicit-flow recovery session from the fragment', () => {
    expect(
      parseAuthRedirect(
        'baseballscoringapp://reset-password#access_token=at.1&expires_at=9&expires_in=3600&refresh_token=rt1&token_type=bearer&type=recovery'
      )
    ).toEqual({ kind: 'session', accessToken: 'at.1', refreshToken: 'rt1', recovery: true });
  });

  it('reads an Expo Go URL and a web URL', () => {
    expect(
      parseAuthRedirect('exp://192.168.1.5:8081/--/reset-password#access_token=a&refresh_token=r&type=recovery')
    ).toMatchObject({ kind: 'session', recovery: true });
    expect(
      parseAuthRedirect('http://localhost:8081/reset-password#access_token=a&refresh_token=r')
    ).toMatchObject({ kind: 'session', accessToken: 'a', recovery: true });
  });

  it('reads a PKCE code from the query', () => {
    expect(parseAuthRedirect('baseballscoringapp://reset-password?code=abc-123')).toEqual({
      kind: 'code',
      code: 'abc-123',
      recovery: true,
    });
  });

  it('reads an error, decoding the description', () => {
    expect(
      parseAuthRedirect(
        'baseballscoringapp://reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'
      )
    ).toEqual({ kind: 'error', message: 'Email link is invalid or has expired', recovery: true });
  });

  it('falls back to the error code when there is no description', () => {
    expect(parseAuthRedirect('baseballscoringapp://reset-password?error=server_error')).toEqual({
      kind: 'error',
      message: 'server_error',
      recovery: true,
    });
  });

  it('lets the fragment win over the query', () => {
    expect(
      parseAuthRedirect('x://reset-password?access_token=old&refresh_token=old#access_token=new&refresh_token=new')
    ).toMatchObject({ accessToken: 'new', refreshToken: 'new' });
  });

  it('flags type=recovery even on another path, and not other auth links', () => {
    expect(parseAuthRedirect('x://somewhere#access_token=a&refresh_token=r&type=recovery')?.recovery).toBe(true);
    expect(parseAuthRedirect('x://somewhere#access_token=a&refresh_token=r&type=signup')?.recovery).toBe(false);
  });

  it('is null for an ordinary deep link', () => {
    expect(parseAuthRedirect('baseballscoringapp://game/g1')).toBeNull();
    expect(parseAuthRedirect('baseballscoringapp://reset-password')).toBeNull();
    expect(parseAuthRedirect('x://reset-password#access_token=only')).toBeNull();
    expect(parseAuthRedirect('')).toBeNull();
  });

  it('survives malformed escapes', () => {
    expect(parseAuthRedirect('x://reset-password#error_description=100%')).toMatchObject({
      kind: 'error',
      message: '100%',
    });
  });

  it('names the reset route', () => {
    expect(RESET_PASSWORD_PATH).toBe('/reset-password');
  });
});

describe('recoveryErrorMessage', () => {
  it('explains an expired or used link', () => {
    expect(recoveryErrorMessage({ message: 'Email link is invalid or has expired' })).toMatch(
      /invalid or has expired/
    );
    expect(recoveryErrorMessage({ code: 'otp_expired' })).toMatch(/Request a new one/);
  });

  it('passes other messages through', () => {
    expect(recoveryErrorMessage({ message: 'Network request failed' })).toBe(
      'This reset link could not be used. Network request failed'
    );
  });

  it('has a default', () => {
    expect(recoveryErrorMessage(null)).toMatch(/could not be used/);
  });
});
