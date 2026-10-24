import { act, render, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { AuthProvider, useSession } from '@/lib/auth';
import { queryClient } from '@/lib/query-client';
import { supabase } from '@/lib/supabase';

// The URL the app was opened with; set before rendering.
let mockLinkingUrl: string | null = null;
jest.mock('expo-linking', () => ({
  useLinkingURL: () => mockLinkingUrl,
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
      exchangeCodeForSession: jest.fn(),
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
  exchangeCodeForSession: jest.Mock;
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

beforeEach(() => {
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
  auth.exchangeCodeForSession.mockResolvedValue({ data: {}, error: null });
  auth.updateUser.mockResolvedValue({ data: {}, error: null });
  mockLinkingUrl = null;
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

describe('password recovery links', () => {
  const RECOVERY =
    'baseballscoringapp://reset-password#access_token=at&refresh_token=rt&token_type=bearer&type=recovery';

  it('has no recovery in progress without a link', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    expect(ref.current?.passwordRecovery).toBeNull();
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('sets up the session from a recovery link, then is ready for a new password', async () => {
    let resolve!: (v: unknown) => void;
    auth.setSession.mockReturnValue(new Promise((r) => (resolve = r)));
    mockLinkingUrl = RECOVERY;
    const { ref, ui } = setup();
    await render(ui);

    expect(ref.current?.passwordRecovery).toEqual({ status: 'verifying' });
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: 'at', refresh_token: 'rt' });

    await act(async () => resolve({ data: {}, error: null }));
    expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' });
  });

  it('exchanges a PKCE code', async () => {
    mockLinkingUrl = 'baseballscoringapp://reset-password?code=c1';
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('c1');
  });

  it('reports a link the server refuses', async () => {
    auth.setSession.mockResolvedValue({ data: {}, error: { message: 'Invalid Refresh Token' } });
    mockLinkingUrl = RECOVERY;
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.passwordRecovery?.status).toBe('failed'));
    expect(ref.current?.passwordRecovery).toMatchObject({
      message: expect.stringMatching(/invalid or has expired/),
    });
  });

  it('reports an expired link without calling the server', async () => {
    mockLinkingUrl =
      'baseballscoringapp://reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
    const { ref, ui } = setup();
    await render(ui);

    await waitFor(() => expect(ref.current?.passwordRecovery?.status).toBe('failed'));
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('ignores ordinary deep links', async () => {
    mockLinkingUrl = 'baseballscoringapp://game/g1';
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    expect(ref.current?.passwordRecovery).toBeNull();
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
    mockLinkingUrl = RECOVERY;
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
    mockLinkingUrl = RECOVERY;
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' }));

    await expect(ref.current!.updatePassword('x')).rejects.toThrow('Password is too weak');
    expect(ref.current?.passwordRecovery).toEqual({ status: 'ready' });
  });

  it('endPasswordRecovery leaves the reset', async () => {
    mockLinkingUrl = 'baseballscoringapp://reset-password#error_description=expired';
    const { ref, ui } = setup();
    await render(ui);
    await waitFor(() => expect(ref.current?.passwordRecovery?.status).toBe('failed'));

    await act(async () => ref.current?.endPasswordRecovery());
    expect(ref.current?.passwordRecovery).toBeNull();
  });
});
