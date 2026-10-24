import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  EXCHANGE_TIMEOUT_MS,
  failureOfExchangeError,
  handleRecoveryLink,
  HANDLED_LINK_TTL_MS,
  HANDLED_RECOVERY_LINKS_KEY,
  MAX_HANDLED_LINKS,
  markRecoveryLinkHandled,
  pruneHandledLinks,
  recoveryFailureMessage,
  recoveryLinkFingerprint,
  wasRecoveryLinkHandled,
  type RecoveryAuth,
} from '@/lib/recovery-links';

// AsyncStorage is the in-memory mock from jest.setup.js.
const CODE_A = '0b8f6c2e-4a1d-4c3b-9e7f-2a6d5c4b3a21';
const CODE_B = '7d1e0f9a-8b2c-4d3e-a5f6-1b2c3d4e5f60';
const NOW = 1_800_000_000_000;

const EXPIRED = 'This reset link is invalid or has expired. Request a new one from the sign-in screen.';
const UNKNOWN = 'This reset link could not be used. Request a new one from the sign-in screen.';
const SIGNED_IN =
  "You're already signed in, so this reset link was not used. To reset your password, sign out and request a new link.";
const NO_VERIFIER =
  "This reset link can't be used here. Request a new link, then open the most recent email on the device where you asked for it.";

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

describe('recoveryLinkFingerprint', () => {
  it('is stable for the same code and differs between codes', () => {
    expect(recoveryLinkFingerprint(CODE_A)).toBe(recoveryLinkFingerprint(CODE_A));
    expect(recoveryLinkFingerprint(CODE_A)).not.toBe(recoveryLinkFingerprint(CODE_B));
  });

  it('is a short hex string that is not the code', () => {
    const f = recoveryLinkFingerprint(CODE_A);
    expect(f).toMatch(/^[0-9a-f]{1,14}$/);
    expect(CODE_A).not.toContain(f);
  });
});

describe('pruneHandledLinks', () => {
  it('drops expired, future-dated and malformed entries', () => {
    expect(
      pruneHandledLinks(
        [
          { f: 'keep', t: NOW - 1000 },
          { f: 'old', t: NOW - HANDLED_LINK_TTL_MS },
          { f: 'future', t: NOW + 1000 },
          { f: 1, t: NOW },
          null,
          'x',
        ],
        NOW
      )
    ).toEqual([{ f: 'keep', t: NOW - 1000 }]);
  });

  it('keeps only the newest entries', () => {
    const many = Array.from({ length: MAX_HANDLED_LINKS + 5 }, (_, i) => ({ f: `f${i}`, t: NOW - i }));
    const kept = pruneHandledLinks(many, NOW);
    expect(kept).toHaveLength(MAX_HANDLED_LINKS);
    expect(kept[0].f).toBe('f0');
  });

  it('reads anything but an array as empty', () => {
    expect(pruneHandledLinks({ f: 'x' }, NOW)).toEqual([]);
    expect(pruneHandledLinks(null, NOW)).toEqual([]);
  });
});

describe('handled-link memory', () => {
  it('remembers a handled link across reads (a cold start), and only that link', async () => {
    const a = recoveryLinkFingerprint(CODE_A);
    expect(await wasRecoveryLinkHandled(a, NOW)).toBe(false);

    await markRecoveryLinkHandled(a, NOW);

    expect(await wasRecoveryLinkHandled(a, NOW + 1000)).toBe(true);
    expect(await wasRecoveryLinkHandled(recoveryLinkFingerprint(CODE_B), NOW + 1000)).toBe(false);
  });

  it('stores fingerprints only, never the code', async () => {
    await markRecoveryLinkHandled(recoveryLinkFingerprint(CODE_A), NOW);
    const raw = (await AsyncStorage.getItem(HANDLED_RECOVERY_LINKS_KEY)) ?? '';
    expect(raw).not.toContain(CODE_A);
    expect(JSON.parse(raw)).toEqual([{ f: recoveryLinkFingerprint(CODE_A), t: NOW }]);
  });

  it('forgets a link once it expires', async () => {
    const a = recoveryLinkFingerprint(CODE_A);
    await markRecoveryLinkHandled(a, NOW);
    expect(await wasRecoveryLinkHandled(a, NOW + HANDLED_LINK_TTL_MS)).toBe(false);
  });

  it('stays bounded', async () => {
    for (let i = 0; i < MAX_HANDLED_LINKS + 3; i++) {
      await markRecoveryLinkHandled(`f${i}`, NOW + i);
    }
    const stored = JSON.parse((await AsyncStorage.getItem(HANDLED_RECOVERY_LINKS_KEY)) ?? '[]');
    expect(stored).toHaveLength(MAX_HANDLED_LINKS);
    expect(await wasRecoveryLinkHandled('f0', NOW + 100)).toBe(false);
    expect(await wasRecoveryLinkHandled(`f${MAX_HANDLED_LINKS + 2}`, NOW + 100)).toBe(true);
  });

  it('survives unreadable or failing storage', async () => {
    await AsyncStorage.setItem(HANDLED_RECOVERY_LINKS_KEY, '{not json');
    expect(await wasRecoveryLinkHandled('x', NOW)).toBe(false);

    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk full'));
    await expect(markRecoveryLinkHandled('x', NOW)).resolves.toBeUndefined();
  });
});

describe('recoveryFailureMessage', () => {
  it('has fixed wording for each failure', () => {
    expect(recoveryFailureMessage('expired')).toBe(EXPIRED);
    expect(recoveryFailureMessage('signed-in')).toBe(SIGNED_IN);
    expect(recoveryFailureMessage('no-verifier')).toBe(NO_VERIFIER);
    expect(recoveryFailureMessage('unknown')).toBe(UNKNOWN);
  });
});

describe('failureOfExchangeError', () => {
  it('reads a missing code verifier as no verifier for this link', () => {
    // As auth-js reports it: asked for on another device, storage cleared, or this device's
    // verifier already spent (e.g. on an older email's link).
    expect(
      failureOfExchangeError({
        name: 'AuthPKCECodeVerifierMissingError',
        code: 'pkce_code_verifier_not_found',
        message: 'PKCE code verifier not found in storage.',
      })
    ).toBe('no-verifier');
  });

  it('reads a verifier for another request (an older email) as no verifier for this link', () => {
    // Auth answers 400 bad_code_verifier (checked against the local stack).
    expect(failureOfExchangeError({ code: 'bad_code_verifier', message: 'expired' })).toBe(
      'no-verifier'
    );
  });

  it('reads a used or expired code as expired', () => {
    // A replayed code: Auth answers 404 flow_state_not_found (checked against the local stack).
    expect(failureOfExchangeError({ code: 'flow_state_not_found', message: 'invalid flow state' })).toBe(
      'expired'
    );
    expect(failureOfExchangeError({ code: 'flow_state_expired' })).toBe('expired');
    expect(failureOfExchangeError({ code: 'otp_expired' })).toBe('expired');
  });

  it('reads anything else as unknown', () => {
    expect(failureOfExchangeError({ message: 'Network request failed' })).toBe('unknown');
    expect(failureOfExchangeError(null)).toBe('unknown');
  });
});

type Session = { user: { id: string } } | null;

/** A stand-in for supabase.auth with the two calls the reset link uses. */
function fakeAuth({
  session = null as Session,
  sessionError = null as unknown,
  exchange = { data: { redirectType: 'recovery' as string | null }, error: null as unknown },
} = {}) {
  const auth = {
    getSession: jest.fn(async () => ({ data: { session }, error: sessionError })),
    exchangeCodeForSession: jest.fn(async (_code: string) => exchange),
  };
  return auth as unknown as typeof auth & RecoveryAuth;
}

const codeLink = (code = CODE_A) => ({ kind: 'code' as const, code });

describe('handleRecoveryLink', () => {
  it('signed out: marks the link handled, then exchanges its code, and is ready', async () => {
    const auth = fakeAuth();
    let handledBeforeExchange: boolean | null = null;
    auth.exchangeCodeForSession.mockImplementation(async () => {
      handledBeforeExchange = await wasRecoveryLinkHandled(recoveryLinkFingerprint(CODE_A));
      return { data: { redirectType: 'recovery' }, error: null };
    });

    await expect(handleRecoveryLink(codeLink(), auth)).resolves.toEqual({ status: 'ready' });

    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith(CODE_A);
    expect(handledBeforeExchange).toBe(true);
  });

  it('signed in: ignores a link handled before, even in an earlier launch', async () => {
    // E.g. Android re-delivering the launch intent after a reset that worked.
    await markRecoveryLinkHandled(recoveryLinkFingerprint(CODE_A));
    const auth = fakeAuth({ session: { user: { id: 'u1' } } });

    await expect(handleRecoveryLink(codeLink(), auth)).resolves.toBeNull();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('signed out: reports a link handled before as expired, without exchanging it', async () => {
    await markRecoveryLinkHandled(recoveryLinkFingerprint(CODE_A));
    const auth = fakeAuth();

    await expect(handleRecoveryLink(codeLink(), auth)).resolves.toEqual({
      status: 'failed',
      message: EXPIRED,
    });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('ignores a link handled before when the session cannot be read', async () => {
    await markRecoveryLinkHandled(recoveryLinkFingerprint(CODE_A));
    const auth = fakeAuth({ sessionError: { message: 'Failed to fetch', status: 0 } });

    await expect(handleRecoveryLink(codeLink(), auth)).resolves.toBeNull();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('gives up on an exchange that never answers', async () => {
    const auth = fakeAuth();
    auth.exchangeCodeForSession.mockReturnValue(new Promise(() => {}));

    await expect(handleRecoveryLink(codeLink(), auth, 20)).resolves.toEqual({
      status: 'failed',
      message: UNKNOWN,
    });
  });

  it('waits a sensible time for the exchange by default', () => {
    expect(EXCHANGE_TIMEOUT_MS).toBeGreaterThanOrEqual(15_000);
    expect(EXCHANGE_TIMEOUT_MS).toBeLessThanOrEqual(60_000);
  });

  it('fails closed when the stored session cannot be read, and keeps the link usable', async () => {
    const auth = fakeAuth({ sessionError: { message: 'Failed to fetch', status: 0 } });

    await expect(handleRecoveryLink(codeLink(), auth)).resolves.toEqual({
      status: 'failed',
      message: UNKNOWN,
    });

    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(await wasRecoveryLinkHandled(recoveryLinkFingerprint(CODE_A))).toBe(false);
  });

  it('signed in: never exchanges (the session and the verifier stay as they are)', async () => {
    const auth = fakeAuth({ session: { user: { id: 'u1' } } });

    await expect(handleRecoveryLink(codeLink(), auth)).resolves.toEqual({
      status: 'failed',
      message: SIGNED_IN,
    });

    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(await wasRecoveryLinkHandled(recoveryLinkFingerprint(CODE_A))).toBe(false);
  });

  it('reports a code this device has no verifier for', async () => {
    const auth = fakeAuth({
      exchange: {
        data: { redirectType: null },
        error: { name: 'AuthPKCECodeVerifierMissingError', code: 'pkce_code_verifier_not_found' },
      },
    });

    await expect(handleRecoveryLink(codeLink(), auth)).resolves.toEqual({
      status: 'failed',
      message: NO_VERIFIER,
    });
  });

  it('reports a used code as expired, and never shows the server text', async () => {
    const auth = fakeAuth({
      exchange: {
        data: { redirectType: null },
        error: { code: 'flow_state_not_found', message: 'invalid flow state, no valid flow state found' },
      },
    });

    const result = await handleRecoveryLink(codeLink(), auth);

    expect(result).toEqual({ status: 'failed', message: EXPIRED });
    expect(JSON.stringify(result)).not.toContain('flow state');
  });

  it('does not show the new-password form for a session that is not a recovery', async () => {
    const auth = fakeAuth({ exchange: { data: { redirectType: null }, error: null } });

    await expect(handleRecoveryLink(codeLink(), auth)).resolves.toBeNull();
  });

  it('turns a throw anywhere into the generic failure', async () => {
    const throwsOnSession = fakeAuth();
    throwsOnSession.getSession.mockRejectedValue(new Error('storage exploded'));
    await expect(handleRecoveryLink(codeLink(), throwsOnSession)).resolves.toEqual({
      status: 'failed',
      message: UNKNOWN,
    });

    const throwsOnExchange = fakeAuth();
    throwsOnExchange.exchangeCodeForSession.mockRejectedValue(new Error('boom'));
    await expect(handleRecoveryLink(codeLink(CODE_B), throwsOnExchange)).resolves.toEqual({
      status: 'failed',
      message: UNKNOWN,
    });
  });

  it('shows an error link in fixed wording without any auth call', async () => {
    const auth = fakeAuth();

    await expect(handleRecoveryLink({ kind: 'error', expired: true }, auth)).resolves.toEqual({
      status: 'failed',
      message: EXPIRED,
    });
    await expect(handleRecoveryLink({ kind: 'error', expired: false }, auth)).resolves.toEqual({
      status: 'failed',
      message: UNKNOWN,
    });

    expect(auth.getSession).not.toHaveBeenCalled();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });
});
