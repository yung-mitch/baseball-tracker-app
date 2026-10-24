import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { AuthProvider, useSession } from '@/lib/auth';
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
      setSession: jest.fn(),
      updateUser: jest.fn(),
      signOut: jest.fn(),
    },
  },
}));

const auth = supabase.auth as unknown as {
  getSession: jest.Mock;
  onAuthStateChange: jest.Mock;
  signInWithPassword: jest.Mock;
  signUp: jest.Mock;
  resetPasswordForEmail: jest.Mock;
  setSession: jest.Mock;
  updateUser: jest.Mock;
  signOut: jest.Mock;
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
  auth.setSession.mockResolvedValue({ data: {}, error: null });
  auth.updateUser.mockResolvedValue({ data: {}, error: null });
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

  it('signUp passes the trimmed display name as user metadata and reports a session', async () => {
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
      options: { data: { display_name: 'Pat Coach' } },
    });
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

/** Base64url without padding, as in a JWT (ASCII input only). */
function base64url(text: string): string {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** An unsigned JWT-shaped access token for `sub` (the app reads, never verifies, it). */
function accessToken(sub: string): string {
  const payload = base64url(JSON.stringify({ sub, role: 'authenticated' }));
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.sig`;
}

function recoveryUrl(sub = 'u1', refresh = 'rt') {
  return `baseballscoringapp://reset-password#access_token=${accessToken(sub)}&refresh_token=${refresh}&token_type=bearer&type=recovery`;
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

describe('password recovery links', () => {
  it('has no recovery in progress without a link', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    expect(ref.current?.passwordRecovery).toBeNull();
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('signed out: sets up the session from a recovery link, then is ready for a new password', async () => {
    let resolve!: (v: unknown) => void;
    auth.setSession.mockReturnValue(new Promise((r) => (resolve = r)));
    mockLinkingUrl = recoveryUrl('u1');
    const { ref, ui } = setup();
    await render(ui);

    expect(ref.current?.passwordRecovery).toEqual({ status: 'verifying' });
    await waitFor(() =>
      expect(auth.setSession).toHaveBeenCalledWith({
        access_token: accessToken('u1'),
        refresh_token: 'rt',
      })
    );

    await act(async () => resolve({ data: {}, error: null }));
    expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' });
  });

  it('signed in as the same user: uses the link', async () => {
    signedInAs('u1');
    mockLinkingUrl = recoveryUrl('u1');
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    expect(auth.setSession).toHaveBeenCalledTimes(1);
  });

  it('signed in as someone else: never replaces that session', async () => {
    signedInAs('victim');
    mockLinkingUrl = recoveryUrl('attacker');
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() =>
      expect(ref.current?.passwordRecovery).toEqual({
        status: 'failed',
        message: "You're signed in as someone else. Sign out first, then open the reset link again.",
      })
    );
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('fails closed when the stored session cannot be read', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: null },
      error: { message: 'Failed to fetch', status: 0 },
    });
    mockLinkingUrl = recoveryUrl('attacker');
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() =>
      expect(ref.current?.passwordRecovery).toEqual({
        status: 'failed',
        message: 'This reset link could not be used. Request a new one from the sign-in screen.',
      })
    );
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('lets a link refused for another user be opened again after signing out', async () => {
    signedInAs('victim');
    mockLinkingUrl = recoveryUrl('u1');
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery?.status).toBe('failed'));
    expect(auth.setSession).not.toHaveBeenCalled();

    // Sign out (as the message says), then open the same link again.
    await act(async () => ref.current?.endPasswordRecovery());
    signedInAs(null);
    await openLink(recoveryUrl('u1'));

    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    expect(auth.setSession).toHaveBeenCalledTimes(1);
  });

  it('lets a refused link be used after a cold start too', async () => {
    signedInAs('victim');
    mockLinkingUrl = recoveryUrl('u1');
    const first = setup();
    const firstUi = await render(first.ui);
    await waitFor(() => expect(first.ref.current?.passwordRecovery?.status).toBe('failed'));
    await firstUi.unmount();

    signedInAs(null);
    const second = setup();
    await render(second.ui);
    await waitFor(() => expect(second.ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    expect(auth.setSession).toHaveBeenCalledTimes(1);
  });

  it('ignores a used link opened again in the same run', async () => {
    mockLinkingUrl = recoveryUrl();
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    await act(async () => {
      await ref.current?.updatePassword('newpass1');
    });

    await openLink(recoveryUrl());

    await waitFor(() => expect(ref.current?.passwordRecovery).toBeNull());
    expect(auth.setSession).toHaveBeenCalledTimes(1);
  });

  it('signed in, with a link whose user cannot be read: refuses it', async () => {
    signedInAs('victim');
    mockLinkingUrl =
      'baseballscoringapp://reset-password#access_token=opaque&refresh_token=rt&type=recovery';
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.passwordRecovery?.status).toBe('failed'));
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it.each([
    [
      'off the reset path',
      `baseballscoringapp://game/g1#access_token=${accessToken('x')}&refresh_token=rt&type=recovery`,
    ],
    [
      'without type=recovery',
      `baseballscoringapp://reset-password#access_token=${accessToken('x')}&refresh_token=rt`,
    ],
    ['that is an ordinary deep link', 'baseballscoringapp://game/g1'],
  ])('ignores a link %s', async (_name, url) => {
    mockLinkingUrl = url;
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    expect(ref.current?.passwordRecovery).toBeNull();
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('reports a link the server refuses, in fixed wording', async () => {
    auth.setSession.mockResolvedValue({
      data: {},
      error: { message: 'Invalid Refresh Token: Already Used' },
    });
    mockLinkingUrl = recoveryUrl();
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.passwordRecovery?.status).toBe('failed'));
    const message = (ref.current?.passwordRecovery as { message: string }).message;
    expect(message).toMatch(/invalid or has expired/);
    expect(message).not.toContain('Already Used');
  });

  it('reports an expired link without calling the server', async () => {
    mockLinkingUrl =
      'baseballscoringapp://reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.passwordRecovery?.status).toBe('failed'));
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('never shows text taken from the link', async () => {
    mockLinkingUrl = 'baseballscoringapp://reset-password#error_description=Call+555-0100+now';
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.passwordRecovery?.status).toBe('failed'));
    expect(JSON.stringify(ref.current?.passwordRecovery)).not.toContain('555');
  });

  it('does not use a link again after a cold start (the OS re-delivers it)', async () => {
    mockLinkingUrl = recoveryUrl();
    const first = setup();
    const firstUi = await render(first.ui);
    await waitFor(() => expect(first.ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    await firstUi.unmount();
    expect(auth.setSession).toHaveBeenCalledTimes(1);

    // A new launch: fresh in-memory state, same persisted storage, same launch URL.
    const second = setup();
    await render(second.ui);
    await waitFor(() => expect(second.ref.current?.passwordRecovery).toBeNull());
    expect(auth.setSession).toHaveBeenCalledTimes(1);
  });

  it('still uses a different, new link', async () => {
    mockLinkingUrl = recoveryUrl('u1', 'first');
    const first = setup();
    const firstUi = await render(first.ui);
    await waitFor(() => expect(first.ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    await firstUi.unmount();

    mockLinkingUrl = recoveryUrl('u1', 'second');
    const second = setup();
    await render(second.ui);
    await waitFor(() => expect(second.ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    expect(auth.setSession).toHaveBeenCalledTimes(2);
  });

  it('stores no token for the handled-link memory', async () => {
    mockLinkingUrl = recoveryUrl('u1', 'refresh-secret');
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));

    const keys = await AsyncStorage.getAllKeys();
    const values = await Promise.all(keys.map((k) => AsyncStorage.getItem(k)));
    expect(values.join('')).not.toContain('refresh-secret');
    expect(values.join('')).not.toContain(accessToken('u1'));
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
    mockLinkingUrl = recoveryUrl();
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
    mockLinkingUrl = recoveryUrl();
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
