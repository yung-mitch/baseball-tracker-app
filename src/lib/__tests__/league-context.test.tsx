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

const rawLeague = (id: string, name: string, organizationId: string, over = {}) => ({
  id,
  name,
  organization_id: organizationId,
  role: null,
  effective_role: null,
  role_source: null,
  teams: [],
  ...over,
});

/**
 * o1 (owner): l1, l2. o2 (no role, reached through its leagues): l4, l5. o3 (admin): no league.
 * Organizations and leagues are listed by name, as the RPC does.
 */
const PAYLOAD = {
  is_super_admin: false,
  organizations: [
    { id: 'o1', name: 'Alpha Org', role: 'owner' },
    { id: 'o2', name: 'Beta Org', role: null },
    { id: 'o3', name: 'Gamma Org', role: 'admin' },
  ],
  leagues: [
    rawLeague('l1', 'Alpha', 'o1', {
      role: 'commissioner',
      effective_role: 'commissioner',
      role_source: 'direct',
    }),
    rawLeague('l2', 'Beta', 'o1', {
      effective_role: 'commissioner',
      role_source: 'organization',
      teams: [{ id: 't1', name: 'Tigers', role: 'manager' }],
    }),
    rawLeague('l4', 'Delta', 'o2', {
      role: 'viewer',
      effective_role: 'viewer',
      role_source: 'direct',
    }),
    rawLeague('l5', 'Epsilon', 'o2', {
      role: 'league_admin',
      effective_role: 'league_admin',
      role_source: 'direct',
    }),
  ],
};

const ORG_KEY = 'mllb.activeOrganization.user-1';
const lastKey = (orgId: string) => `mllb.lastLeague.user-1.${orgId}`;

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
    expect(result.current.organizations).toEqual([]);
    expect(result.current.activeOrganization).toBeNull();
    expect(result.current.leaguesInActiveOrg).toEqual([]);
    expect(result.current.activeLeague).toBeNull();
  });

  it('loads the memberships and defaults to the first organization and its first league', async () => {
    const { result } = await ready();

    expect(rpc).toHaveBeenCalledWith('my_memberships');
    expect(result.current.memberships.map((l) => l.id)).toEqual(['l1', 'l2', 'l4', 'l5']);
    expect(result.current.organizations).toEqual([
      { id: 'o1', name: 'Alpha Org', role: 'owner' },
      { id: 'o2', name: 'Beta Org', role: null },
      { id: 'o3', name: 'Gamma Org', role: 'admin' },
    ]);
    expect(result.current.activeOrganization).toEqual({ id: 'o1', name: 'Alpha Org', role: 'owner' });
    expect(result.current.leaguesInActiveOrg.map((l) => l.id)).toEqual(['l1', 'l2']);
    expect(result.current.activeLeague).toEqual({
      id: 'l1',
      name: 'Alpha',
      organizationId: 'o1',
      role: 'commissioner',
      effectiveRole: 'commissioner',
      roleSource: 'direct',
      teams: [],
    });
    expect(result.current.isSuperAdmin).toBe(false);
    expect(result.current.error).toBeNull();
    expect(queryClient.getQueryData(membershipsKey)).toBeDefined();
  });

  it('carries the effective role and role source of an organization-granted league', async () => {
    await AsyncStorage.setItem(lastKey('o1'), 'l2');
    const { result } = await ready();

    expect(result.current.activeLeague).toMatchObject({
      id: 'l2',
      role: null,
      effectiveRole: 'commissioner',
      roleSource: 'organization',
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
    rpc.mockResolvedValue({
      data: { is_super_admin: false, organizations: [], leagues: [] },
      error: null,
    });
    const { result } = await ready();

    expect(result.current.memberships).toEqual([]);
    expect(result.current.organizations).toEqual([]);
    expect(result.current.activeOrganization).toBeNull();
    expect(result.current.activeLeague).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('restores the remembered league of the active organization', async () => {
    await AsyncStorage.setItem(lastKey('o1'), 'l2');
    const { result } = await ready();

    expect(result.current.activeOrganization?.id).toBe('o1');
    expect(result.current.activeLeague?.id).toBe('l2');
  });

  it('restores the stored active organization and its remembered league', async () => {
    await AsyncStorage.setItem(ORG_KEY, 'o2');
    await AsyncStorage.setItem(lastKey('o2'), 'l5');
    await AsyncStorage.setItem(lastKey('o1'), 'l2');
    const { result } = await ready();

    expect(result.current.activeOrganization?.id).toBe('o2');
    expect(result.current.leaguesInActiveOrg.map((l) => l.id)).toEqual(['l4', 'l5']);
    expect(result.current.activeLeague?.id).toBe('l5');
  });

  it('falls back to the first league of the organization when the remembered one is gone', async () => {
    await AsyncStorage.setItem(lastKey('o1'), 'gone');
    const { result } = await ready();

    expect(result.current.activeLeague?.id).toBe('l1');
  });

  it('ignores a remembered league that belongs to another organization', async () => {
    await AsyncStorage.setItem(lastKey('o1'), 'l4');
    const { result } = await ready();

    expect(result.current.activeOrganization?.id).toBe('o1');
    expect(result.current.activeLeague?.id).toBe('l1');
  });

  it('falls back to the first organization with a league when the stored one is gone', async () => {
    await AsyncStorage.setItem(ORG_KEY, 'gone');
    const { result } = await ready();

    expect(result.current.activeOrganization?.id).toBe('o1');
    expect(result.current.activeLeague?.id).toBe('l1');
  });

  it('skips a leading organization without leagues when nothing is stored', async () => {
    rpc.mockResolvedValue({
      data: { ...PAYLOAD, organizations: [PAYLOAD.organizations[2], ...PAYLOAD.organizations.slice(0, 2)] },
      error: null,
    });
    const { result } = await ready();

    expect(result.current.activeOrganization?.id).toBe('o1');
  });

  it("ignores another user's stored organization and league", async () => {
    await AsyncStorage.setItem('mllb.activeOrganization.user-2', 'o2');
    await AsyncStorage.setItem('mllb.lastLeague.user-2.o1', 'l2');
    const { result } = await ready();

    expect(result.current.activeOrganization?.id).toBe('o1');
    expect(result.current.activeLeague?.id).toBe('l1');
  });

  it('still loads when storage cannot be read', async () => {
    // One read of the active organization and one per organization (three).
    const getItem = jest.spyOn(AsyncStorage, 'getItem');
    for (let i = 0; i < 4; i++) getItem.mockRejectedValueOnce(new Error('storage down'));
    const { result } = await ready();

    expect(result.current.activeOrganization?.id).toBe('o1');
    expect(result.current.activeLeague?.id).toBe('l1');
  });

  it('exposes a memberships error', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'db down' } });
    const { result } = await ready();

    expect(result.current.error?.message).toContain('db down');
    expect(result.current.memberships).toEqual([]);
  });

  describe('switching league', () => {
    it('switches league within the organization, persists it per user and organization, and clears the old league queries', async () => {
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
      expect(result.current.activeOrganization?.id).toBe('o1');
      expect(await AsyncStorage.getItem(lastKey('o1'))).toBe('l2');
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
    });

    it('refuses a switch to a league in another organization, and changes nothing', async () => {
      const { result } = await ready();
      queryClient.setQueryData(['teams', 'l1'], ['kept']);

      let caught: unknown;
      await act(async () => {
        await result.current.setActiveLeague('l4').catch((e: unknown) => (caught = e));
      });

      expect((caught as Error).message).toMatch(/another organization/i);
      expect(result.current.activeOrganization?.id).toBe('o1');
      expect(result.current.activeLeague?.id).toBe('l1');
      expect(await AsyncStorage.getItem(lastKey('o1'))).toBeNull();
      expect(await AsyncStorage.getItem(lastKey('o2'))).toBeNull();
      expect(queryClient.getQueryData(['teams', 'l1'])).toEqual(['kept']);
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
        data: {
          ...PAYLOAD,
          leagues: [...PAYLOAD.leagues, rawLeague('l3', 'Gamma', 'o1', { role: 'viewer', effective_role: 'viewer' })],
        },
        error: null,
      });
      await act(async () => {
        await result.current.refresh();
      });

      await waitFor(() => expect(result.current.activeLeague?.id).toBe('l3'));
      expect(queryClient.getQueryData(['teams', 'l2'])).toBeUndefined();
    });

    it('drops the queries of the active league when a refetch removes it', async () => {
      await AsyncStorage.setItem(lastKey('o1'), 'l2');
      const { result } = await ready();
      expect(result.current.activeLeague?.id).toBe('l2');
      queryClient.setQueryData(['teams', 'l2'], ['gone']);

      rpc.mockResolvedValue({
        data: { ...PAYLOAD, leagues: PAYLOAD.leagues.filter((l) => l.id !== 'l2') },
        error: null,
      });
      await act(async () => {
        await result.current.refresh();
      });

      await waitFor(() => expect(result.current.activeLeague?.id).toBe('l1'));
      expect(queryClient.getQueryData(['teams', 'l2'])).toBeUndefined();
    });
  });

  describe('switching organization', () => {
    it('switches organization, persists it, and lands on that organization\'s first league', async () => {
      const { result } = await ready();

      await act(async () => {
        await result.current.setActiveOrganization('o2');
      });

      expect(result.current.activeOrganization).toEqual({ id: 'o2', name: 'Beta Org', role: null });
      expect(result.current.leaguesInActiveOrg.map((l) => l.id)).toEqual(['l4', 'l5']);
      expect(result.current.activeLeague?.id).toBe('l4');
      expect(await AsyncStorage.getItem(ORG_KEY)).toBe('o2');
    });

    it('lands on the remembered league of the organization when it is still reachable', async () => {
      await AsyncStorage.setItem(lastKey('o2'), 'l5');
      const { result } = await ready();
      expect(result.current.activeLeague?.id).toBe('l1');

      await act(async () => {
        await result.current.setActiveOrganization('o2');
      });

      expect(result.current.activeLeague?.id).toBe('l5');
    });

    it('lands on a given league (a league just joined) over the remembered one, and remembers it', async () => {
      await AsyncStorage.setItem(lastKey('o2'), 'l4');
      const { result } = await ready();

      await act(async () => {
        await result.current.setActiveOrganization('o2', 'l5');
      });

      expect(result.current.activeOrganization?.id).toBe('o2');
      expect(result.current.activeLeague?.id).toBe('l5');
      expect(await AsyncStorage.getItem(lastKey('o2'))).toBe('l5');
    });

    it('lands on the first league when the remembered one is stale', async () => {
      await AsyncStorage.setItem(lastKey('o2'), 'long-gone');
      const { result } = await ready();

      await act(async () => {
        await result.current.setActiveOrganization('o2');
      });

      expect(result.current.activeLeague?.id).toBe('l4');
    });

    it('remembers the last league per organization across switches', async () => {
      const { result } = await ready();

      await act(async () => {
        await result.current.setActiveLeague('l2');
      });
      await act(async () => {
        await result.current.setActiveOrganization('o2');
      });
      await act(async () => {
        await result.current.setActiveLeague('l5');
      });
      expect(result.current.activeLeague?.id).toBe('l5');

      await act(async () => {
        await result.current.setActiveOrganization('o1');
      });
      expect(result.current.activeLeague?.id).toBe('l2');

      await act(async () => {
        await result.current.setActiveOrganization('o2');
      });
      expect(result.current.activeLeague?.id).toBe('l5');
      expect(await AsyncStorage.getItem(lastKey('o1'))).toBe('l2');
      expect(await AsyncStorage.getItem(lastKey('o2'))).toBe('l5');
    });

    it('clears the previous league and organization queries', async () => {
      const { result } = await ready();
      queryClient.setQueryData(['teams', 'l1'], ['old']);
      queryClient.setQueryData(['org-members', 'o1'], ['old']);
      queryClient.setQueryData(['org-members', 'o2'], ['keep']);
      queryClient.setQueryData(['game-state', 'g1'], { keep: true });

      await act(async () => {
        await result.current.setActiveOrganization('o2');
      });

      expect(queryClient.getQueryData(['teams', 'l1'])).toBeUndefined();
      expect(queryClient.getQueryData(['org-members', 'o1'])).toBeUndefined();
      expect(queryClient.getQueryData(['org-members', 'o2'])).toEqual(['keep']);
      expect(queryClient.getQueryData(['game-state', 'g1'])).toEqual({ keep: true });
      expect(queryClient.getQueryData(membershipsKey)).toBeDefined();
    });

    it('does nothing when switching to the organization that is already active', async () => {
      const { result } = await ready();
      queryClient.setQueryData(['org-members', 'o1'], ['kept']);

      await act(async () => {
        await result.current.setActiveOrganization('o1');
      });

      expect(queryClient.getQueryData(['org-members', 'o1'])).toEqual(['kept']);
      expect(await AsyncStorage.getItem(ORG_KEY)).toBeNull();
    });

    it('an organization with no reachable league has no active league', async () => {
      const { result } = await ready();

      await act(async () => {
        await result.current.setActiveOrganization('o3');
      });

      expect(result.current.activeOrganization).toEqual({ id: 'o3', name: 'Gamma Org', role: 'admin' });
      expect(result.current.leaguesInActiveOrg).toEqual([]);
      expect(result.current.activeLeague).toBeNull();
      // The user's other leagues are still listed in memberships, but none is active.
      expect(result.current.memberships).toHaveLength(4);
    });

    it('refuses a switch to a league of another organization while in an empty organization', async () => {
      await AsyncStorage.setItem(ORG_KEY, 'o3');
      const { result } = await ready();
      expect(result.current.activeLeague).toBeNull();

      let caught: unknown;
      await act(async () => {
        await result.current.setActiveLeague('l1').catch((e: unknown) => (caught = e));
      });

      expect((caught as Error).message).toMatch(/another organization/i);
      expect(result.current.activeLeague).toBeNull();
    });

    it('keeps the current organization while a picked organization is not in the list yet', async () => {
      const { result } = await ready();

      await act(async () => {
        await result.current.setActiveOrganization('o9');
      });
      expect(result.current.activeOrganization?.id).toBe('o1');
      expect(result.current.activeLeague?.id).toBe('l1');

      rpc.mockResolvedValue({
        data: {
          ...PAYLOAD,
          organizations: [...PAYLOAD.organizations, { id: 'o9', name: 'Zeta Org', role: 'owner' }],
        },
        error: null,
      });
      await act(async () => {
        await result.current.refresh();
      });

      await waitFor(() => expect(result.current.activeOrganization?.id).toBe('o9'));
      expect(result.current.activeLeague).toBeNull();
    });

    it('falls back when a refetch removes the active organization', async () => {
      await AsyncStorage.setItem(ORG_KEY, 'o2');
      const { result } = await ready();
      expect(result.current.activeOrganization?.id).toBe('o2');

      rpc.mockResolvedValue({
        data: {
          ...PAYLOAD,
          organizations: PAYLOAD.organizations.filter((o) => o.id !== 'o2'),
          leagues: PAYLOAD.leagues.filter((l) => l.organization_id !== 'o2'),
        },
        error: null,
      });
      await act(async () => {
        await result.current.refresh();
      });

      await waitFor(() => expect(result.current.activeOrganization?.id).toBe('o1'));
      expect(result.current.activeLeague?.id).toBe('l1');
    });

    it('still switches when storage cannot be written', async () => {
      const { result } = await ready();
      jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('storage down'));

      await act(async () => {
        await result.current.setActiveOrganization('o2');
      });

      expect(result.current.activeOrganization?.id).toBe('o2');
    });
  });

  it('refresh refetches the memberships, so a newly joined league can be made active', async () => {
    const { result } = await ready();

    rpc.mockResolvedValue({
      data: {
        ...PAYLOAD,
        leagues: [...PAYLOAD.leagues, rawLeague('l3', 'Gamma', 'o1', { role: 'commissioner', effective_role: 'commissioner' })],
      },
      error: null,
    });
    await act(async () => {
      await result.current.refresh();
      await result.current.setActiveLeague('l3');
    });

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(result.current.activeLeague?.id).toBe('l3');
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
    expect(result.current.activeOrganization?.id).toBe('o1');
  });

  it('reads the super admin flag', async () => {
    rpc.mockResolvedValue({ data: { ...PAYLOAD, is_super_admin: true }, error: null });
    const { result } = await ready();

    expect(result.current.isSuperAdmin).toBe(true);
  });
});

describe('useLeague', () => {
  it('throws outside a LeagueProvider', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(renderHook(() => useLeague())).rejects.toThrow('LeagueProvider');
  });
});
