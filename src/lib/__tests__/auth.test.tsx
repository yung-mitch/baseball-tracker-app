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
      signOut: jest.fn(),
    },
  },
}));

const auth = supabase.auth as unknown as {
  getSession: jest.Mock;
  onAuthStateChange: jest.Mock;
  signInWithPassword: jest.Mock;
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
