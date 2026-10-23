import { act, render, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { AuthProvider, useSession } from '@/lib/auth';
import { queryClient } from '@/lib/query-client';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(),
      onAuthStateChange: jest.fn(),
      signInWithPassword: jest.fn(),
      signUp: jest.fn(),
      resetPasswordForEmail: jest.fn(),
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

  it('requestPasswordReset calls supabase.auth.resetPasswordForEmail with the trimmed email', async () => {
    const { ref, ui } = setup();
    const { getByText } = await render(ui);
    await waitFor(() => getByText('ready'));

    await act(async () => {
      await ref.current?.requestPasswordReset(' a@b.co ');
    });

    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('a@b.co');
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
