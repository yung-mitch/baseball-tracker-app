import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useSession } from '@/lib/auth';
import { LeagueProvider, membershipsKey, useLeague } from '@/lib/league-context';
import { supabase } from '@/lib/supabase';

// AsyncStorage is the in-memory mock from jest.setup.js.
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));

const rpc = supabase.rpc as jest.Mock;
const session = useSession as jest.Mock;

/** A league as my_memberships returns it. */
const rawLeague = (id: string, name: string, over = {}) => ({
  league_id: id,
  league_name: name,
  role: 'viewer',
  is_original_owner: false,
  my_team_id: null,
  ...over,
});

/** The solo user: original owner of l1, owner of l2, scorer in l3 with a default team. Listed by name. */
const PAYLOAD = {
  is_super_admin: false,
  leagues: [
    rawLeague('l1', 'Alpha', { role: 'owner', is_original_owner: true }),
    rawLeague('l2', 'Beta', { role: 'owner' }),
    rawLeague('l4', 'Delta', { role: 'scorer', my_team_id: 't9' }),
  ],
};

const KEY = 'mllb.activeLeague.user-1';

let queryClient: QueryClient;

function Wrapper({ children }: PropsWithChildren) {
  return (
    <QueryClientProvider client={queryClient}>
      <LeagueProvider>{children}</LeagueProvider>
    </QueryClientProvider>
  );
}

function signIn(userId = 'user-1') {
  session.mockReturnValue({ session: { user: { id: userId } }, loading: false });
}

async function ready() {
  const hook = await renderHook(() => useLeague(), { wrapper: Wrapper });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  rpc.mockResolvedValue({ data: PAYLOAD, error: null });
  signIn();
});

afterEach(() => queryClient.clear());

describe('LeagueProvider', () => {
  it('does not fetch memberships while signed out', async () => {
    session.mockReturnValue({ session: null, loading: false });
    const { result } = await renderHook(() => useLeague(), { wrapper: Wrapper });

    expect(rpc).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    expect(result.current.memberships).toEqual([]);
    expect(result.current.activeLeague).toBeNull();
  });

  it('loads the memberships and defaults to the first league', async () => {
    const { result } = await ready();

    expect(rpc).toHaveBeenCalledWith('my_memberships');
    expect(result.current.memberships.map((l) => l.id)).toEqual(['l1', 'l2', 'l4']);
    expect(result.current.activeLeague).toEqual({
      id: 'l1',
      name: 'Alpha',
      role: 'owner',
      isOriginalOwner: true,
      myTeamId: null,
    });
    expect(result.current.isSuperAdmin).toBe(false);
    expect(result.current.error).toBeNull();
    expect(queryClient.getQueryData(membershipsKey)).toBeDefined();
  });

  it('carries the role, original-owner flag and default team of the active league', async () => {
    await AsyncStorage.setItem(KEY, 'l4');
    const { result } = await ready();

    expect(result.current.activeLeague).toMatchObject({
      id: 'l4',
      role: 'scorer',
      isOriginalOwner: false,
      myTeamId: 't9',
    });
  });

  it('is loading until the memberships arrive', async () => {
    let resolve!: (v: unknown) => void;
    rpc.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = await renderHook(() => useLeague(), { wrapper: Wrapper });

    expect(result.current.loading).toBe(true);
    await act(async () => resolve({ data: PAYLOAD, error: null }));
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it('tells "no memberships" apart from loading', async () => {
    rpc.mockResolvedValue({ data: { is_super_admin: false, leagues: [] }, error: null });
    const { result } = await ready();

    expect(result.current.memberships).toEqual([]);
    expect(result.current.activeLeague).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('restores the remembered league', async () => {
    await AsyncStorage.setItem(KEY, 'l2');
    const { result } = await ready();

    expect(result.current.activeLeague?.id).toBe('l2');
  });

  it('falls back to the first league when the remembered one is gone', async () => {
    await AsyncStorage.setItem(KEY, 'gone');
    const { result } = await ready();

    expect(result.current.activeLeague?.id).toBe('l1');
  });

  it("ignores another user's remembered league", async () => {
    await AsyncStorage.setItem('mllb.activeLeague.user-2', 'l2');
    const { result } = await ready();

    expect(result.current.activeLeague?.id).toBe('l1');
  });

  it('still loads when storage cannot be read', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('storage down'));
    const { result } = await ready();

    expect(result.current.activeLeague?.id).toBe('l1');
  });

  it('exposes a memberships error', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'db down' } });
    const { result } = await ready();

    expect(result.current.error?.message).toContain('db down');
    expect(result.current.memberships).toEqual([]);
  });

  describe('switching league', () => {
    it('switches league, persists it per user, and clears the old league queries', async () => {
      const { result } = await ready();

      queryClient.setQueryData(['teams', 'l1'], ['old']);
      queryClient.setQueryData(['games', 'l1'], ['old']);
      queryClient.setQueryData(['season', 'l1'], { id: 's1' });
      queryClient.setQueryData(['teams', 'l2'], ['keep']);
      queryClient.setQueryData(['game-state', 'g1'], { keep: true });

      await act(async () => {
        await result.current.setActiveLeague('l2');
      });

      expect(result.current.activeLeague?.id).toBe('l2');
      expect(await AsyncStorage.getItem(KEY)).toBe('l2');
      expect(queryClient.getQueryData(['teams', 'l1'])).toBeUndefined();
      expect(queryClient.getQueryData(['games', 'l1'])).toBeUndefined();
      expect(queryClient.getQueryData(['season', 'l1'])).toBeUndefined();
      expect(queryClient.getQueryData(['teams', 'l2'])).toEqual(['keep']);
      expect(queryClient.getQueryData(['game-state', 'g1'])).toEqual({ keep: true });
      expect(queryClient.getQueryData(membershipsKey)).toBeDefined();
    });

    it('does nothing when switching to the league that is already active', async () => {
      const { result } = await ready();
      queryClient.setQueryData(['teams', 'l1'], ['kept']);

      await act(async () => {
        await result.current.setActiveLeague('l1');
      });

      expect(queryClient.getQueryData(['teams', 'l1'])).toEqual(['kept']);
      expect(await AsyncStorage.getItem(KEY)).toBeNull();
    });

    it('keeps the current league (and its cache) while a picked league is not in the list yet', async () => {
      const { result } = await ready();
      await act(async () => {
        await result.current.setActiveLeague('l2');
      });
      queryClient.setQueryData(['teams', 'l2'], ['l2 teams']);

      await act(async () => {
        await result.current.setActiveLeague('l3');
      });

      // l3 is unknown: l2 stays active (not the first league) and keeps its data.
      expect(result.current.activeLeague?.id).toBe('l2');
      expect(queryClient.getQueryData(['teams', 'l2'])).toEqual(['l2 teams']);

      rpc.mockResolvedValue({
        data: { ...PAYLOAD, leagues: [...PAYLOAD.leagues, rawLeague('l3', 'Gamma', { role: 'owner' })] },
        error: null,
      });
      await act(async () => {
        await result.current.refresh();
      });

      await waitFor(() => expect(result.current.activeLeague?.id).toBe('l3'));
      expect(queryClient.getQueryData(['teams', 'l2'])).toBeUndefined();
    });

    it('drops the queries of the active league when a refetch removes it', async () => {
      await AsyncStorage.setItem(KEY, 'l2');
      const { result } = await ready();
      expect(result.current.activeLeague?.id).toBe('l2');
      queryClient.setQueryData(['teams', 'l2'], ['gone']);

      rpc.mockResolvedValue({
        data: { ...PAYLOAD, leagues: PAYLOAD.leagues.filter((l) => l.league_id !== 'l2') },
        error: null,
      });
      await act(async () => {
        await result.current.refresh();
      });

      await waitFor(() => expect(result.current.activeLeague?.id).toBe('l1'));
      expect(queryClient.getQueryData(['teams', 'l2'])).toBeUndefined();
    });

    it('still switches when storage cannot be written', async () => {
      const { result } = await ready();
      jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('storage down'));

      await act(async () => {
        await result.current.setActiveLeague('l2');
      });

      expect(result.current.activeLeague?.id).toBe('l2');
    });
  });

  it('refresh refetches the memberships, so a newly joined league can be made active', async () => {
    const { result } = await ready();

    rpc.mockResolvedValue({
      data: { ...PAYLOAD, leagues: [...PAYLOAD.leagues, rawLeague('l3', 'Gamma', { role: 'owner' })] },
      error: null,
    });
    await act(async () => {
      await result.current.refresh();
      await result.current.setActiveLeague('l3');
    });

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(result.current.activeLeague?.id).toBe('l3');
  });

  it('refresh shows a changed default team', async () => {
    const { result } = await ready();
    await act(async () => {
      await result.current.setActiveLeague('l4');
    });
    expect(result.current.activeLeague?.myTeamId).toBe('t9');

    rpc.mockResolvedValue({
      data: {
        ...PAYLOAD,
        leagues: PAYLOAD.leagues.map((l) => (l.league_id === 'l4' ? { ...l, my_team_id: null } : l)),
      },
      error: null,
    });
    await act(async () => {
      await result.current.refresh();
    });

    await waitFor(() => expect(result.current.activeLeague?.myTeamId).toBeNull());
  });

  it('refresh rejects when the refetch fails, so callers can stop', async () => {
    const { result } = await ready();

    rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    let caught: unknown;
    await act(async () => {
      await result.current.refresh().catch((e: unknown) => (caught = e));
    });

    expect((caught as Error).message).toContain('offline');
    // The failed refetch reaches the provider on a timer; wait for it inside the test's act scope.
    await waitFor(() => expect(result.current.error).not.toBeNull());
    // The last good list stays in place.
    expect(result.current.activeLeague?.id).toBe('l1');
  });

  it('reads the super admin flag, and a league without a membership row as a null role', async () => {
    rpc.mockResolvedValue({
      data: { is_super_admin: true, leagues: [rawLeague('l1', 'Alpha', { role: null })] },
      error: null,
    });
    const { result } = await ready();

    expect(result.current.isSuperAdmin).toBe(true);
    expect(result.current.activeLeague?.role).toBeNull();
  });
});

describe('useLeague', () => {
  it('throws outside a LeagueProvider', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(renderHook(() => useLeague())).rejects.toThrow('LeagueProvider');
  });
});
