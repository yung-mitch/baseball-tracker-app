import { parseOAuthLink } from '@/lib/auth-redirect';
import { handleOAuthLink, OAUTH_FAILED_MESSAGE } from '@/lib/oauth-links';
import type { RecoveryAuth } from '@/lib/recovery-links';

const CODE = '0b8f6c2e-4a1d-4c3b-9e7f-2a6d5c4b3a21';

type Session = { user: { id: string } } | null;

function fakeAuth({
  session = null as Session,
  sessionError = null as unknown,
  exchange = { data: {}, error: null as unknown } as unknown,
} = {}) {
  const auth = {
    getSession: jest.fn(async () => ({ data: { session }, error: sessionError })),
    exchangeCodeForSession: jest.fn(async (_code: string) => exchange),
  };
  return auth as unknown as typeof auth & RecoveryAuth;
}

const codeLink = { kind: 'code' as const, code: CODE };
const failed = { status: 'failed', message: OAUTH_FAILED_MESSAGE };

describe('parseOAuthLink', () => {
  it('reads a code returned to the sign-in screen', () => {
    expect(parseOAuthLink(`http://localhost:8081/sign-in?code=${CODE}`)).toEqual(codeLink);
  });

  it('reads a provider error (e.g. the user cancelled)', () => {
    expect(
      parseOAuthLink('http://localhost:8081/sign-in?error=access_denied&error_description=nope')
    ).toEqual({ kind: 'error', expired: true });
  });

  it('ignores the plain sign-in screen and other routes', () => {
    expect(parseOAuthLink('http://localhost:8081/sign-in')).toBeNull();
    expect(parseOAuthLink(`http://localhost:8081/confirm-email?code=${CODE}`)).toBeNull();
    expect(parseOAuthLink(`http://localhost:8081/reset-password?code=${CODE}`)).toBeNull();
  });
});

describe('handleOAuthLink', () => {
  it('error link: fails with fixed wording, no exchange', async () => {
    const auth = fakeAuth();
    await expect(handleOAuthLink({ kind: 'error', expired: false }, auth)).resolves.toEqual(failed);
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('fails closed when the session cannot be read', async () => {
    const auth = fakeAuth({ sessionError: new Error('refresh failed') });
    await expect(handleOAuthLink(codeLink, auth)).resolves.toEqual(failed);
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('never replaces someone already signed in', async () => {
    const auth = fakeAuth({ session: { user: { id: 'u1' } } });
    await expect(handleOAuthLink(codeLink, auth)).resolves.toEqual({ status: 'signed-in' });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('exchanges the code and signs in', async () => {
    const auth = fakeAuth();
    await expect(handleOAuthLink(codeLink, auth)).resolves.toEqual({ status: 'signed-in' });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith(CODE);
  });

  it('a refused exchange fails with fixed wording, never the server text', async () => {
    const auth = fakeAuth({ exchange: { data: {}, error: new Error('code verifier missing') } });
    await expect(handleOAuthLink(codeLink, auth)).resolves.toEqual(failed);
  });

  it('a thrown or hung exchange fails', async () => {
    const throws = fakeAuth();
    throws.exchangeCodeForSession.mockRejectedValue(new Error('network'));
    await expect(handleOAuthLink(codeLink, throws)).resolves.toEqual(failed);

    const hangs = fakeAuth();
    hangs.exchangeCodeForSession.mockImplementation(() => new Promise(() => {}));
    await expect(handleOAuthLink(codeLink, hangs, 10)).resolves.toEqual(failed);
  });
});
