import {
  CONFIRMED_MESSAGE,
  confirmationFailureMessage,
  handleConfirmationLink,
} from '@/lib/confirmation-links';
import type { RecoveryAuth } from '@/lib/recovery-links';

const CODE = '0b8f6c2e-4a1d-4c3b-9e7f-2a6d5c4b3a21';

const EXPIRED =
  'This confirmation link is invalid or has expired. Sign in with your email and password to get a new one.';
const GENERIC =
  'This confirmation link could not be used. Sign in with your email and password to get a new one.';

type Session = { user: { id: string } } | null;

function fakeAuth({
  session = null as Session,
  sessionError = null as unknown,
  exchange = { data: {}, error: null as unknown },
} = {}) {
  const auth = {
    getSession: jest.fn(async () => ({ data: { session }, error: sessionError })),
    exchangeCodeForSession: jest.fn(async (_code: string) => exchange),
  };
  return auth as unknown as typeof auth & RecoveryAuth;
}

const codeLink = { kind: 'code' as const, code: CODE };

describe('confirmation messages', () => {
  it('has fixed wording', () => {
    expect(CONFIRMED_MESSAGE).toBe('Your email is confirmed. Sign in to continue.');
    expect(confirmationFailureMessage(true)).toBe(EXPIRED);
    expect(confirmationFailureMessage(false)).toBe(GENERIC);
  });
});

describe('handleConfirmationLink', () => {
  it('error link, expired: fails with the expired message, no exchange', async () => {
    const auth = fakeAuth();
    await expect(handleConfirmationLink({ kind: 'error', expired: true }, auth)).resolves.toEqual({
      status: 'failed',
      message: EXPIRED,
    });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('error link, not expired: fails with the generic message, no exchange', async () => {
    const auth = fakeAuth();
    await expect(handleConfirmationLink({ kind: 'error', expired: false }, auth)).resolves.toEqual({
      status: 'failed',
      message: GENERIC,
    });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('fails closed when the session cannot be read', async () => {
    const auth = fakeAuth({ sessionError: new Error('refresh failed') });
    await expect(handleConfirmationLink(codeLink, auth)).resolves.toEqual({
      status: 'failed',
      message: GENERIC,
    });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('someone already signed in: confirmed, no exchange', async () => {
    const auth = fakeAuth({ session: { user: { id: 'u1' } } });
    await expect(handleConfirmationLink(codeLink, auth)).resolves.toEqual({ status: 'confirmed' });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('exchange succeeds: signed in', async () => {
    const auth = fakeAuth();
    await expect(handleConfirmationLink(codeLink, auth)).resolves.toEqual({ status: 'signed-in' });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith(CODE);
  });

  it.each([
    ['no verifier (name)', { name: 'AuthPKCECodeVerifierMissingError' }],
    ['no verifier (code)', { code: 'pkce_code_verifier_not_found' }],
    ['bad verifier', { code: 'bad_code_verifier' }],
    ['expired', { code: 'otp_expired' }],
    ['flow state not found', { code: 'flow_state_not_found' }],
  ])('exchange error (%s): confirmed', async (_label, error) => {
    const auth = fakeAuth({ exchange: { data: {}, error } });
    await expect(handleConfirmationLink(codeLink, auth)).resolves.toEqual({ status: 'confirmed' });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('exchange fails with an unknown error: generic failure', async () => {
    const auth = fakeAuth({ exchange: { data: {}, error: { code: 'server_error' } } });
    await expect(handleConfirmationLink(codeLink, auth)).resolves.toEqual({
      status: 'failed',
      message: GENERIC,
    });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('exchange throws: generic failure', async () => {
    const auth = fakeAuth();
    auth.exchangeCodeForSession.mockRejectedValue(new Error('network'));
    await expect(handleConfirmationLink(codeLink, auth)).resolves.toEqual({
      status: 'failed',
      message: GENERIC,
    });
  });

  it('exchange times out: generic failure', async () => {
    const auth = fakeAuth();
    auth.exchangeCodeForSession.mockImplementation(() => new Promise(() => {}));
    await expect(handleConfirmationLink(codeLink, auth, 10)).resolves.toEqual({
      status: 'failed',
      message: GENERIC,
    });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });
});
