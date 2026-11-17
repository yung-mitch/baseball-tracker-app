import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { AuthProvider, useSession } from '@/lib/auth';
import { OAUTH_FAILED_MESSAGE } from '@/lib/oauth-links';
import { queryClient } from '@/lib/query-client';
import { supabase } from '@/lib/supabase';

// A plain in-memory AsyncStorage: the shared jest mock is built from jest.fn()s, which the
// jest.resetAllMocks() below would wipe.
jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: async (key: string) => store.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: async (key: string) => {
        store.delete(key);
      },
      clear: async () => store.clear(),
      getAllKeys: async () => [...store.keys()],
    },
  };
});

// The URL the app was launched with (set before rendering), and the `url` event listeners.
let mockLinkingUrl: string | null = null;
const mockUrlListeners = new Set<(event: { url: string }) => void>();
jest.mock('expo-linking', () => ({
  getLinkingURL: () => mockLinkingUrl,
  addEventListener: (_type: 'url', listener: (event: { url: string }) => void) => {
    mockUrlListeners.add(listener);
    return { remove: () => mockUrlListeners.delete(listener) };
  },
  createURL: (path: string) => `baseballscoringapp://${path.replace(/^\//, '')}`,
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(),
      onAuthStateChange: jest.fn(),
      signInWithPassword: jest.fn(),
      signUp: jest.fn(),
      resetPasswordForEmail: jest.fn(),
      exchangeCodeForSession: jest.fn(),
      // Never used by the app: a test asserts no session is built from tokens in a URL.
      setSession: jest.fn(),
      updateUser: jest.fn(),
      signOut: jest.fn(),
      resend: jest.fn(),
      signInWithOAuth: jest.fn(),
    },
  },
}));

const auth = supabase.auth as unknown as {
  getSession: jest.Mock;
  onAuthStateChange: jest.Mock;
  signInWithPassword: jest.Mock;
  signUp: jest.Mock;
  resetPasswordForEmail: jest.Mock;
  exchangeCodeForSession: jest.Mock;
  setSession: jest.Mock;
  updateUser: jest.Mock;
  signOut: jest.Mock;
  resend: jest.Mock;
  signInWithOAuth: jest.Mock;
};

type SessionValue = ReturnType<typeof useSession>;

function setup() {
  const ref: { current: SessionValue | null; first: SessionValue | null } = {
    current: null,
    first: null,
  };
  function Probe() {
    ref.current = useSession();
    ref.first ??= ref.current;
    return <Text>{ref.current.loading ? 'loading' : 'ready'}</Text>;
  }
  return { ref, ui: <AuthProvider><Probe /></AuthProvider> };
}

beforeEach(async () => {
  jest.resetAllMocks();
  auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  auth.onAuthStateChange.mockReturnValue({
    data: { subscription: { unsubscribe: jest.fn() } },
  });
  auth.signInWithPassword.mockResolvedValue({ data: {}, error: null });
  auth.signUp.mockResolvedValue({ data: { session: { user: { id: 'u1' } } }, error: null });
  auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  auth.signOut.mockResolvedValue({ error: null });
  auth.exchangeCodeForSession.mockResolvedValue({
    data: { session: { user: { id: 'u1' } }, redirectType: 'recovery' },
    error: null,
  });
  auth.updateUser.mockResolvedValue({ data: {}, error: null });
  auth.resend.mockResolvedValue({ data: {}, error: null });
  auth.signInWithOAuth.mockResolvedValue({ data: {}, error: null });
  mockLinkingUrl = null;
  mockUrlListeners.clear();
  // The handled-reset-link memory lives in AsyncStorage (the in-memory mock).
  await AsyncStorage.clear();
});

describe('AuthProvider', () => {
  it('exposes a null session and stops loading when no session exists', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);

    expect(ref.first?.loading).toBe(true);
    await waitFor(() => getByText('ready'));
    expect(ref.current?.session).toBeNull();
    expect(ref.current?.loading).toBe(false);
  });

  it('signIn calls supabase.auth.signInWithPassword', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await act(async () => {
      await ref.current?.signIn('a@b.co', 'pw');
    });

    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'a@b.co', password: 'pw' });
  });

  it('signIn throws when supabase returns an error', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: new Error('Invalid login') });
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await expect(ref.current!.signIn('a@b.co', 'bad')).rejects.toThrow('Invalid login');
  });

  it('signUp passes the trimmed display name, the confirm-email redirect, and reports a session', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    let result: unknown;
    await act(async () => {
      result = await ref.current?.signUp(' a@b.co ', 'secret1', '  Pat Coach ');
    });

    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'a@b.co',
      password: 'secret1',
      options: {
        data: { display_name: 'Pat Coach' },
        emailRedirectTo: 'baseballscoringapp://confirm-email',
      },
    });
    expect(auth.signUp.mock.calls[0][0].options.emailRedirectTo).toMatch(/\/confirm-email$/);
    expect(result).toEqual({ needsEmailConfirmation: false });
  });

  it('signUp asks for email confirmation when no session comes back', async () => {
    auth.signUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: null }, error: null });
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await expect(ref.current!.signUp('a@b.co', 'secret1', 'Pat')).resolves.toEqual({
      needsEmailConfirmation: true,
    });
  });

  it('signUp throws when supabase returns an error', async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: new Error('User already registered') });
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await expect(ref.current!.signUp('a@b.co', 'secret1', 'Pat')).rejects.toThrow(
      'User already registered'
    );
  });

  it('requestPasswordReset sends the trimmed email and the app reset-password redirect', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await act(async () => {
      await ref.current?.requestPasswordReset(' a@b.co ');
    });

    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('a@b.co', {
      redirectTo: 'baseballscoringapp://reset-password',
    });
  });

  it('requestPasswordReset throws when supabase returns an error', async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ data: null, error: new Error('rate limited') });
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await expect(ref.current!.requestPasswordReset('a@b.co')).rejects.toThrow('rate limited');
  });

  it('signOut calls supabase.auth.signOut', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await act(async () => {
      await ref.current?.signOut();
    });

    expect(auth.signOut).toHaveBeenCalled();
  });
});

describe('signing out clears cached data', () => {
  beforeEach(() => {
    queryClient.setQueryData(['game-state', 'g1'], { status: 'in_progress' });
  });
  afterEach(() => queryClient.clear());

  it('signOut empties the query cache', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await act(async () => {
      await ref.current?.signOut();
    });

    expect(queryClient.getQueryData(['game-state', 'g1'])).toBeUndefined();
  });

  it('keeps the cache when signOut fails', async () => {
    auth.signOut.mockResolvedValue({ error: new Error('offline') });
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await expect(ref.current!.signOut()).rejects.toThrow('offline');
    expect(queryClient.getQueryData(['game-state', 'g1'])).toEqual({ status: 'in_progress' });
  });

  it('an auth event that ends the session empties the cache, one that keeps it does not', async () => {
    const { ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));
    const listener = auth.onAuthStateChange.mock.calls[0][0] as (
      event: string,
      session: unknown
    ) => void;

    await act(async () => listener('TOKEN_REFRESHED', { user: { id: 'u1' } }));
    expect(queryClient.getQueryData(['game-state', 'g1'])).toEqual({ status: 'in_progress' });

    await act(async () => listener('SIGNED_OUT', null));
    expect(queryClient.getQueryData(['game-state', 'g1'])).toBeUndefined();
  });
});

describe('switching users clears cached data', () => {
  afterEach(() => queryClient.clear());

  it('clears the cache when the session user changes directly (A to B)', async () => {
    const { ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));
    const listener = auth.onAuthStateChange.mock.calls[0][0] as (
      event: string,
      session: unknown
    ) => void;

    await act(async () => listener('SIGNED_IN', { user: { id: 'userA' } }));
    queryClient.setQueryData(['memberships'], { isSuperAdmin: false, leagues: ['A league'] });

    await act(async () => listener('TOKEN_REFRESHED', { user: { id: 'userA' } }));
    expect(queryClient.getQueryData(['memberships'])).toBeDefined();

    await act(async () => listener('SIGNED_IN', { user: { id: 'userB' } }));
    expect(queryClient.getQueryData(['memberships'])).toBeUndefined();
  });

  it('does not clear the cache on the first sign-in', async () => {
    const { ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));
    const listener = auth.onAuthStateChange.mock.calls[0][0] as (
      event: string,
      session: unknown
    ) => void;

    queryClient.setQueryData(['memberships'], { leagues: [] });
    await act(async () => listener('SIGNED_IN', { user: { id: 'userA' } }));
    expect(queryClient.getQueryData(['memberships'])).toBeDefined();
  });
});

const CODE = '0b8f6c2e-4a1d-4c3b-9e7f-2a6d5c4b3a21';

/** The URL a PKCE reset email redirects to. */
function resetLink(code = CODE) {
  return `baseballscoringapp://reset-password?code=${code}`;
}

function signedInAs(userId: string | null) {
  auth.getSession.mockResolvedValue({
    data: { session: userId ? { user: { id: userId } } : null },
    error: null,
  });
}

/** The OS opening a link while the app runs (again, possibly the same link). */
async function openLink(url: string) {
  await act(async () => mockUrlListeners.forEach((listener) => listener({ url })));
}

const EXPIRED = 'This reset link is invalid or has expired. Request a new one from the sign-in screen.';
const UNKNOWN = 'This reset link could not be used. Request a new one from the sign-in screen.';

describe('password recovery links', () => {
  it('has no recovery in progress without a link', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    expect(ref.current?.passwordRecovery).toBeNull();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('signed out: exchanges the code of a reset link, then is ready for a new password', async () => {
    let resolve!: (v: unknown) => void;
    auth.exchangeCodeForSession.mockReturnValue(new Promise((r) => (resolve = r)));
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);

    expect(ref.current?.passwordRecovery).toEqual({ status: 'verifying' });
    await waitFor(() => expect(auth.exchangeCodeForSession).toHaveBeenCalledWith(CODE));

    await act(async () => resolve({ data: { redirectType: 'recovery' }, error: null }));
    expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' });
  });

  it('ignores an implicit-flow link with tokens: no session is ever built from a URL', async () => {
    mockLinkingUrl =
      'baseballscoringapp://reset-password#access_token=at.1&expires_in=3600&refresh_token=rt&token_type=bearer&type=recovery';
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    expect(ref.current?.passwordRecovery).toBeNull();
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it.each([
    ['off the reset path', `baseballscoringapp://game/g1?code=${CODE}`],
    ['with no code', 'baseballscoringapp://reset-password'],
    ['that is an ordinary deep link', 'baseballscoringapp://game/g1'],
  ])('ignores a link %s', async (_name, url) => {
    mockLinkingUrl = url;
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    expect(ref.current?.passwordRecovery).toBeNull();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('signed in: never exchanges the code', async () => {
    signedInAs('u1');
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() =>
      expect(ref.current?.passwordRecovery).toEqual({
        status: 'failed',
        message:
          "You're already signed in, so this reset link was not used. To reset your password, sign out and request a new link.",
      })
    );
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('fails closed when the stored session cannot be read', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: { message: 'Failed to fetch', status: 0 },
    });
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() =>
      expect(ref.current?.passwordRecovery).toEqual({ status: 'failed', message: UNKNOWN })
    );
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('reports a link asked for on another device (the CSRF case) in fixed wording', async () => {
    auth.exchangeCodeForSession.mockResolvedValue({
      data: { user: null, session: null, redirectType: null },
      error: {
        name: 'AuthPKCECodeVerifierMissingError',
        code: 'pkce_code_verifier_not_found',
        message: 'PKCE code verifier not found in storage.',
      },
    });
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() =>
      expect(ref.current?.passwordRecovery).toEqual({
        status: 'failed',
        message:
          "This reset link can't be used here. Request a new link, then open the most recent email on the device where you asked for it.",
      })
    );
  });

  it('reports a used code as expired, without the server text', async () => {
    auth.exchangeCodeForSession.mockResolvedValue({
      data: { user: null, session: null, redirectType: null },
      error: { code: 'flow_state_not_found', message: 'invalid flow state, no valid flow state found' },
    });
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() =>
      expect(ref.current?.passwordRecovery).toEqual({ status: 'failed', message: EXPIRED })
    );
  });

  it('reports an expired email link without any auth call, and never shows its text', async () => {
    // The shape Auth sends (checked against the local stack): the error in query and fragment.
    mockLinkingUrl =
      'baseballscoringapp://reset-password?error=access_denied&error_code=otp_expired&error_description=Call+555-0100#error=access_denied&error_code=otp_expired&sb=';
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() =>
      expect(ref.current?.passwordRecovery).toEqual({ status: 'failed', message: EXPIRED })
    );
    expect(JSON.stringify(ref.current?.passwordRecovery)).not.toContain('555');
    expect(auth.getSession).toHaveBeenCalledTimes(1); // the provider's own initial read only
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('keeps the new-password form when the same link is delivered again', async () => {
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));

    await openLink(resetLink());
    expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' });
    // Let any async work settle: still the form, and the code was exchanged once.
    await act(async () => {});
    expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('does not start a second exchange while the first one runs', async () => {
    let resolve!: (v: unknown) => void;
    auth.exchangeCodeForSession.mockReturnValue(new Promise((r) => (resolve = r)));
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1));

    await openLink(resetLink());
    await act(async () => {});
    // The second delivery neither starts an exchange nor takes the reset screen away.
    expect(ref.current?.passwordRecovery).toEqual({ status: 'verifying' });
    await act(async () => resolve({ data: { redirectType: 'recovery' }, error: null }));

    expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('ignores a used link opened again after the reset (signed in)', async () => {
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    await act(async () => {
      await ref.current?.updatePassword('newpass1');
    });
    signedInAs('u1'); // the recovery session stays after the new password is saved

    await openLink(resetLink());

    await waitFor(() => expect(ref.current?.passwordRecovery).toBeNull());
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('reports a used link opened again while signed out as expired', async () => {
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    await act(async () => {
      await ref.current?.updatePassword('newpass1');
    });
    await act(async () => {
      await ref.current?.signOut();
    });

    await openLink(resetLink());

    await waitFor(() =>
      expect(ref.current?.passwordRecovery).toEqual({ status: 'failed', message: EXPIRED })
    );
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('lets the user leave a slow exchange, and does not bring its result back', async () => {
    let resolve!: (v: unknown) => void;
    auth.exchangeCodeForSession.mockReturnValue(new Promise((r) => (resolve = r)));
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1));

    await act(async () => ref.current?.endPasswordRecovery());
    expect(ref.current?.passwordRecovery).toBeNull();

    await act(async () =>
      resolve({ data: { redirectType: null }, error: { code: 'flow_state_not_found' } })
    );
    expect(ref.current?.passwordRecovery).toBeNull();
  });

  it('uses a new link opened while a failure shows', async () => {
    mockLinkingUrl = 'baseballscoringapp://reset-password#error=access_denied';
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery?.status).toBe('failed'));

    await openLink(resetLink());

    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith(CODE);
  });

  it('does not use a link again after a cold start (the OS re-delivers it)', async () => {
    mockLinkingUrl = resetLink();
    const first = setup();
    const firstUi = await render(first.ui);
    await waitFor(() => expect(first.ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    await firstUi.unmount();
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);

    // A new launch: fresh in-memory state, same persisted storage, same launch URL, and the
    // session the reset left behind.
    signedInAs('u1');
    const second = setup();
    await render(second.ui);
    await waitFor(() => expect(second.ref.current?.passwordRecovery).toBeNull());
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('still uses a different, new link', async () => {
    mockLinkingUrl = resetLink('11111111-1111-4111-8111-111111111111');
    const first = setup();
    const firstUi = await render(first.ui);
    await waitFor(() => expect(first.ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    await firstUi.unmount();

    mockLinkingUrl = resetLink('22222222-2222-4222-8222-222222222222');
    const second = setup();
    await render(second.ui);
    await waitFor(() => expect(second.ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(2);
  });

  it('stores no code for the handled-link memory', async () => {
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));

    const keys = await AsyncStorage.getAllKeys();
    const values = await Promise.all(keys.map((k) => AsyncStorage.getItem(k)));
    expect(values.join('')).not.toContain(CODE);
  });

  it('becomes ready on the PASSWORD_RECOVERY event, and a sign-out ends it', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));
    const listener = auth.onAuthStateChange.mock.calls[0][0] as (
      event: string,
      session: unknown
    ) => void;

    await act(async () => listener('PASSWORD_RECOVERY', { user: { id: 'u1' } }));
    expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' });

    await act(async () => listener('SIGNED_OUT', null));
    expect(ref.current?.passwordRecovery).toBeNull();
  });

  it('updatePassword saves the password and ends the recovery', async () => {
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));

    await act(async () => {
      await ref.current?.updatePassword('newpass1');
    });

    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'newpass1' });
    expect(ref.current?.passwordRecovery).toBeNull();
  });

  it('updatePassword throws and keeps the recovery when the server refuses', async () => {
    auth.updateUser.mockResolvedValue({ data: null, error: new Error('Password is too weak') });
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));

    await expect(ref.current!.updatePassword('x')).rejects.toThrow('Password is too weak');
    expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' });
  });

  it('endPasswordRecovery leaves the reset', async () => {
    mockLinkingUrl = 'baseballscoringapp://reset-password#error=access_denied';
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery?.status).toBe('failed'));

    await act(async () => ref.current?.endPasswordRecovery());
    expect(ref.current?.passwordRecovery).toBeNull();
  });
});

/** The URL a PKCE sign-up confirmation email redirects to. */
function confirmLink(code = CODE) {
  return `baseballscoringapp://confirm-email?code=${code}`;
}

describe('sign-up confirmation links', () => {
  it('has no confirmation in progress without a link', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    expect(ref.current?.emailConfirmation).toBeNull();
  });

  it('signed out: exchanges the code, then ends the confirmation once signed in', async () => {
    let resolve!: (v: unknown) => void;
    auth.exchangeCodeForSession.mockReturnValue(new Promise((r) => (resolve = r)));
    mockLinkingUrl = confirmLink();
    const { ref, ui } = setup();
    await render(ui);

    expect(ref.current?.emailConfirmation).toEqual({ status: 'verifying' });
    await waitFor(() => expect(auth.exchangeCodeForSession).toHaveBeenCalledWith(CODE));

    await act(async () => resolve({ data: { session: { user: { id: 'u1' } } }, error: null }));
    expect(ref.current?.emailConfirmation).toBeNull();
    expect(ref.current?.passwordRecovery).toBeNull();
  });

  it('reports a link asked for on another device as confirmed', async () => {
    auth.exchangeCodeForSession.mockResolvedValue({
      data: { user: null, session: null },
      error: {
        name: 'AuthPKCECodeVerifierMissingError',
        code: 'pkce_code_verifier_not_found',
        message: 'PKCE code verifier not found in storage.',
      },
    });
    mockLinkingUrl = confirmLink();
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.emailConfirmation).toEqual({ status: 'confirmed' }));
  });

  it('a reset link does not touch the confirmation', async () => {
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    expect(ref.current?.emailConfirmation).toBeNull();
  });

  it('a confirmation link does not touch a password reset in progress', async () => {
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));

    await openLink(confirmLink('22222222-2222-4222-8222-222222222222'));
    await act(async () => {});

    expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' });
    expect(ref.current?.emailConfirmation).toBeNull();
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('does not start a second exchange while the first one runs', async () => {
    let resolve!: (v: unknown) => void;
    auth.exchangeCodeForSession.mockReturnValue(new Promise((r) => (resolve = r)));
    mockLinkingUrl = confirmLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1));

    await openLink(confirmLink());
    await act(async () => {});
    expect(ref.current?.emailConfirmation).toEqual({ status: 'verifying' });

    await act(async () => resolve({ data: { session: { user: { id: 'u1' } } }, error: null }));
    expect(ref.current?.emailConfirmation).toBeNull();
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('reports an error link in fixed wording, without any exchange', async () => {
    mockLinkingUrl =
      'baseballscoringapp://confirm-email#error=access_denied&error_code=otp_expired&error_description=Call+555-0100';
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() =>
      expect(ref.current?.emailConfirmation).toEqual({
        status: 'failed',
        message:
          'This confirmation link is invalid or has expired. Sign in with your email and password to get a new one.',
      })
    );
    expect(JSON.stringify(ref.current?.emailConfirmation)).not.toContain('555');
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('endEmailConfirmation leaves the confirmation, and a late result does not bring it back', async () => {
    let resolve!: (v: unknown) => void;
    auth.exchangeCodeForSession.mockReturnValue(new Promise((r) => (resolve = r)));
    mockLinkingUrl = confirmLink();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1));

    await act(async () => ref.current?.endEmailConfirmation());
    expect(ref.current?.emailConfirmation).toBeNull();

    await act(async () => resolve({ data: {}, error: { code: 'flow_state_not_found' } }));
    expect(ref.current?.emailConfirmation).toBeNull();
  });

  it('resendConfirmation resends the sign-up email to the trimmed address', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await act(async () => {
      await ref.current?.resendConfirmation(' a@b.co ');
    });

    expect(auth.resend).toHaveBeenCalledWith({
      type: 'signup',
      email: 'a@b.co',
      options: { emailRedirectTo: 'baseballscoringapp://confirm-email' },
    });
  });

  it('resendConfirmation throws when supabase returns an error', async () => {
    auth.resend.mockResolvedValue({ data: {}, error: new Error('rate limited') });
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await expect(ref.current!.resendConfirmation('a@b.co')).rejects.toThrow('rate limited');
  });

  it('signOut clears the confirmation', async () => {
    mockLinkingUrl = 'baseballscoringapp://confirm-email#error=access_denied';
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.emailConfirmation?.status).toBe('failed'));

    await act(async () => {
      await ref.current?.signOut();
    });
    expect(ref.current?.emailConfirmation).toBeNull();
  });

  it('a SIGNED_OUT event ends the confirmation', async () => {
    mockLinkingUrl = 'baseballscoringapp://confirm-email#error=access_denied';
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.emailConfirmation?.status).toBe('failed'));
    const listener = auth.onAuthStateChange.mock.calls[0][0] as (
      event: string,
      session: unknown
    ) => void;

    await act(async () => listener('SIGNED_OUT', null));
    expect(ref.current?.emailConfirmation).toBeNull();
  });
});

/** The URL a Google or GitHub sign-in returns to. */
function oauthLink(query = `code=${CODE}`) {
  return `baseballscoringapp://sign-in?${query}`;
}

describe('provider (Google / GitHub) sign-in', () => {
  it('starts the provider redirect back to the sign-in screen', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await act(async () => ref.current?.signInWithProvider('github'));
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'github',
      options: { redirectTo: 'baseballscoringapp://sign-in' },
    });
  });

  it('throws when the provider redirect cannot start', async () => {
    auth.signInWithOAuth.mockResolvedValue({ data: {}, error: new Error('provider disabled') });
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await act(async () => {
      await expect(ref.current!.signInWithProvider('google')).rejects.toThrow('provider disabled');
    });
  });

  it('exchanges the returned code, then ends once signed in', async () => {
    let resolve!: (v: unknown) => void;
    auth.exchangeCodeForSession.mockReturnValue(new Promise((r) => (resolve = r)));
    mockLinkingUrl = oauthLink();
    const { ref, ui } = setup();
    await render(ui);

    expect(ref.current?.oauthSignIn).toEqual({ status: 'verifying' });
    await waitFor(() => expect(auth.exchangeCodeForSession).toHaveBeenCalledWith(CODE));

    await act(async () => resolve({ data: { session: { user: { id: 'u1' } } }, error: null }));
    expect(ref.current?.oauthSignIn).toBeNull();
    expect(ref.current?.emailConfirmation).toBeNull();
    expect(ref.current?.passwordRecovery).toBeNull();
  });

  it('a cancelled sign-in fails with fixed wording, and can be cleared', async () => {
    mockLinkingUrl = oauthLink('error=access_denied&error_description=user+said+no');
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.oauthSignIn?.status).toBe('failed'));
    expect(ref.current?.oauthSignIn).toEqual({ status: 'failed', message: OAUTH_FAILED_MESSAGE });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();

    await act(async () => ref.current?.endOAuthSignIn());
    expect(ref.current?.oauthSignIn).toBeNull();
  });

  it('the plain sign-in screen URL starts nothing', async () => {
    mockLinkingUrl = 'baseballscoringapp://sign-in';
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    expect(ref.current?.oauthSignIn).toBeNull();
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('a reset link is never taken for a provider sign-in', async () => {
    mockLinkingUrl = resetLink();
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    expect(ref.current?.oauthSignIn).toBeNull();
  });
});
