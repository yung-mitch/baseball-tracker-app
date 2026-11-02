import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useLeague } from '@/lib/league-context';
import { FIRST_NAME_MESSAGE, JERSEY_MESSAGE, PlayerNotRosteredError, SEASON_CHANGED_MESSAGE } from '@/lib/roster';
import {
  leaguePlayersKey,
  playerKey,
  playersKey,
  playersPrefix,
  teamsKey,
  useAddToRoster,
  useCreatePlayer,
  useCreateTeam,
  useLeaguePlayers,
  usePlayer,
  usePlayers,
  useTeamRoster,
  useTeams,
  useTransferPlayer,
  useUpdatePlayer,
  useUpdateRosterEntry,
} from '@/lib/roster-api';
import { currentSeasonKey, NO_LEAGUE_MESSAGE, NO_SEASON_MESSAGE } from '@/lib/season';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const from = supabase.from as jest.Mock;
const rpc = supabase.rpc as jest.Mock;
const league = useLeague as jest.Mock;

type Result = { data: unknown; error: { message: string; code?: string } | null };
type Chain = Record<'select' | 'eq' | 'is' | 'order' | 'insert' | 'update' | 'maybeSingle', jest.Mock> &
  PromiseLike<Result>;

/** A query-builder stand-in: every call returns the chain, and awaiting it yields `result`. */
function chain(result: Result): Chain {
  const then: PromiseLike<Result>['then'] = (onFulfilled, onRejected) =>
    Promise.resolve(result).then(onFulfilled, onRejected);
  const c = { then } as unknown as Chain;
  for (const m of ['select', 'eq', 'is', 'order', 'insert', 'update'] as const) {
    c[m] = jest.fn(() => c);
  }
  c.maybeSingle = jest.fn(async () => result);
  return c;
}

/**
 * Routes `supabase.from(table)` to a chain per table. A list gives one chain per call, in order
 * (the last one repeats), for a table written twice.
 */
function tables<T extends Record<string, Chain | Chain[]>>(byTable: T): T {
  const calls: Record<string, number> = {};
  from.mockImplementation((table: string) => {
    const entry = byTable[table];
    if (!Array.isArray(entry)) return entry;
    const n = calls[table] ?? 0;
    calls[table] = n + 1;
    return entry[Math.min(n, entry.length - 1)];
  });
  return byTable;
}

/**
 * One macrotask. React Query batches its notifications onto a 0 ms timer; awaiting this at the
 * end of an act lets that batch land inside the act instead of after it.
 */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let queryClient: QueryClient;

function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const SEASON_1 = { id: 'season-1', name: 'S1', leagueId: 'league-1' };
const SEASON_2 = { id: 'season-2', name: 'S2', leagueId: 'league-1' };
const setCurrentSeason = (season: typeof SEASON_1 | null) =>
  queryClient.setQueryData(currentSeasonKey('league-1'), season);

beforeEach(() => {
  jest.resetAllMocks();
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  // As in the app (staleTime 30 s): a season seeded below is fresh, so requireSeasonScope uses it.
  queryClient.setQueryDefaults(currentSeasonKey('league-1'), { staleTime: 30_000 });
  league.mockReturnValue({ activeLeague: { id: 'league-1' } });
});

afterEach(() => queryClient.clear());

describe('query keys', () => {
  it('are prefixed with the league id', () => {
    expect(teamsKey('league-1')).toEqual(['teams', 'league-1']);
    expect(playersKey('league-1', 'team-1', 'season-1')).toEqual(['players', 'league-1', 'team-1', 'season-1']);
    expect(leaguePlayersKey('league-1', 'season-1')).toEqual(['players', 'league-1', 'directory', 'season-1']);
    expect(playerKey('league-1', 'p1')).toEqual(['players', 'league-1', 'player', 'p1']);
    // The prefix of every roster, the directory and every player page, for invalidating them at once.
    expect(playersPrefix('league-1')).toEqual(['players', 'league-1']);
    for (const key of [
      playersKey('league-1', 'team-1', 'season-1'),
      leaguePlayersKey('league-1', ''),
      playerKey('league-1', 'p1'),
    ]) {
      expect(key.slice(0, 2)).toEqual(playersPrefix('league-1'));
    }
  });
});

describe('useTeams', () => {
  it("lists the active league's teams", async () => {
    const t = tables({
      teams: chain({
        data: [
          {
            id: 't1',
            name: 'Tigers',
            short_name: 'TIG',
            abbreviation: 'TIG',
            primary_color: '#F28C28',
            secondary_color: null,
            viewer_invites_enabled: false,
          },
        ],
        error: null,
      }),
    });

    const { result } = await renderHook(() => useTeams(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([
      {
        id: 't1',
        name: 'Tigers',
        shortName: 'TIG',
        abbreviation: 'TIG',
        primaryColor: '#F28C28',
        secondaryColor: null,
        viewerInvitesEnabled: false,
      },
    ]);
    expect(t.teams.select).toHaveBeenCalledWith(
      'id, name, short_name, abbreviation, primary_color, secondary_color, viewer_invites_enabled'
    );
    expect(t.teams.eq).toHaveBeenCalledWith('league_id', 'league-1');
    expect(t.teams.is).toHaveBeenCalledWith('deleted_at', null);
    expect(queryClient.getQueryData(teamsKey('league-1'))).toEqual(result.current.data);
  });

  it('does not query without an active league', async () => {
    league.mockReturnValue({ activeLeague: null });
    const { result } = await renderHook(() => useTeams(), { wrapper: Wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(from).not.toHaveBeenCalled();
  });
});

const entryRow = (
  id: string,
  patch: { active?: boolean; jersey?: string | null; seasonId?: string; elsewhere?: string[] } = {}
) => ({
  id,
  team_id: 'team-1',
  season_id: patch.seasonId ?? 'season-1',
  jersey_number: patch.jersey === undefined ? '7' : patch.jersey,
  primary_position: 'SS',
  active: patch.active ?? true,
  player: {
    id: `p-${id}`,
    first_name: 'Ann',
    last_name: id,
    bats: 'R',
    throws: 'R',
    // The player's live, active entries this season (the query filters them to that).
    entries: [...(patch.active === false ? [] : [{ team_id: 'team-1' }]), ...(patch.elsewhere ?? []).map((t) => ({ team_id: t }))],
  },
});

describe('usePlayers', () => {
  it("lists the team's active roster of the current season", async () => {
    setCurrentSeason(SEASON_1);
    const t = tables({
      roster_entries: chain({
        data: [entryRow('e1'), entryRow('e2', { active: false })],
        error: null,
      }),
    });

    const { result } = await renderHook(() => usePlayers('team-1'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((p) => p.playerId)).toEqual(['p-e1']);
    expect(t.roster_entries.eq).toHaveBeenCalledWith('team_id', 'team-1');
    expect(t.roster_entries.eq).toHaveBeenCalledWith('season_id', 'season-1');
    expect(t.roster_entries.is).toHaveBeenCalledWith('deleted_at', null);
  });

  it('players key includes season id', async () => {
    setCurrentSeason(SEASON_1);
    const t = tables({ roster_entries: chain({ data: [entryRow('e1')], error: null }) });

    const { result } = await renderHook(() => usePlayers('team-1'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // The default season comes from useCurrentSeason, and is part of the key.
    expect(queryClient.getQueryData(playersKey('league-1', 'team-1', 'season-1'))).toBeDefined();

    // React Query re-renders only for result fields that were read; read the ones checked below.
    expect(result.current.isFetching).toBe(false);
    expect(result.current.isPlaceholderData).toBe(false);

    // The current season changes: a different key, fetched for the new season.
    await act(async () => {
      setCurrentSeason(SEASON_2);
      await flush();
    });
    await waitFor(() =>
      expect(queryClient.getQueryData(playersKey('league-1', 'team-1', 'season-2'))).toBeDefined()
    );
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    expect(result.current.isPlaceholderData).toBe(false);
    expect(t.roster_entries.eq).toHaveBeenCalledWith('season_id', 'season-2');
    expect(playersKey('league-1', 'team-1', 'season-1')).not.toEqual(playersKey('league-1', 'team-1', 'season-2'));
  });

  it('reads the season it is given instead of the current one', async () => {
    setCurrentSeason(SEASON_1);
    const t = tables({ roster_entries: chain({ data: [entryRow('e1', { seasonId: 'season-old' })], error: null }) });

    const { result } = await renderHook(() => usePlayers('team-1', 'season-old'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(t.roster_entries.eq).toHaveBeenCalledWith('season_id', 'season-old');
    expect(t.roster_entries.eq).not.toHaveBeenCalledWith('season_id', 'season-1');
    expect(queryClient.getQueryData(playersKey('league-1', 'team-1', 'season-old'))).toBeDefined();
  });

  it('is empty when the league has no current season', async () => {
    setCurrentSeason(null);
    tables({});

    const { result } = await renderHook(() => usePlayers('team-1'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });

  it('reports a current season that cannot be loaded, and retries it', async () => {
    const seasons = chain({ data: null, error: { message: 'offline' } });
    tables({ seasons });

    const { result } = await renderHook(() => usePlayers('team-1'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isPending).toBe(false);
    expect(result.current.error?.message).toMatch(/Could not load the current season/);
    await act(async () => {
      await result.current.refetch();
      await flush();
    });
    expect(seasons.maybeSingle).toHaveBeenCalledTimes(2);
  });
});

describe('roster placeholder while another season loads', () => {
  /** A chain whose result arrives only when `release` is called. */
  function deferredChain(result: Result) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const c = chain(result);
    const then: PromiseLike<Result>['then'] = (onFulfilled, onRejected) =>
      gate.then(() => result).then(onFulfilled, onRejected);
    Object.assign(c, { then });
    return { chain: c, release };
  }

  it("keeps the same team's previous season on screen, never another team's", async () => {
    setCurrentSeason(SEASON_1);
    const first = chain({ data: [entryRow('e1')], error: null });
    const second = deferredChain({ data: [entryRow('e2', { seasonId: 'season-old' })], error: null });
    const third = deferredChain({ data: [], error: null });
    tables({ roster_entries: [first, second.chain, third.chain] });

    const { result, rerender } = await renderHook(
      ({ teamId, seasonId }: { teamId: string; seasonId?: string }) => useTeamRoster(teamId, seasonId),
      { wrapper: Wrapper, initialProps: { teamId: 'team-1', seasonId: undefined as string | undefined } }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.isPlaceholderData).toBe(false);

    // Same team, another season: the first season's rows stay while the new one loads.
    await act(async () => {
      await rerender({ teamId: 'team-1', seasonId: 'season-old' });
      await flush();
    });
    expect(result.current.isPending).toBe(false);
    expect(result.current.isPlaceholderData).toBe(true);
    expect(result.current.data?.map((r) => r.entryId)).toEqual(['e1']);
    await act(async () => {
      second.release();
      await flush();
    });
    await waitFor(() => expect(result.current.isPlaceholderData).toBe(false));
    expect(result.current.data?.map((r) => r.entryId)).toEqual(['e2']);

    // Another team: no placeholder, so nobody picks the wrong team's player.
    await act(async () => {
      await rerender({ teamId: 'team-2', seasonId: 'season-old' });
      await flush();
    });
    expect(result.current.isPending).toBe(true);
    expect(result.current.data).toBeUndefined();
    await act(async () => {
      third.release();
      await flush();
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });
});

describe('usePlayers across a season change', () => {
  it('shows no placeholder: lineups never offer the old season players while the new one loads', async () => {
    setCurrentSeason(SEASON_1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const first = chain({ data: [entryRow('e1')], error: null });
    const second = chain({ data: [entryRow('e2', { seasonId: 'season-2' })], error: null });
    Object.assign(second, {
      then: ((onFulfilled, onRejected) =>
        gate.then(() => ({ data: [entryRow('e2', { seasonId: 'season-2' })], error: null })).then(onFulfilled, onRejected)) as PromiseLike<Result>['then'],
    });
    tables({ roster_entries: [first, second] });

    const { result } = await renderHook(() => usePlayers('team-1'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((p) => p.playerId)).toEqual(['p-e1']);

    // The current season changes; the new season's roster has not arrived yet.
    await act(async () => {
      setCurrentSeason(SEASON_2);
      await flush();
    });
    expect(result.current.isPending).toBe(true);
    expect(result.current.isPlaceholderData).toBe(false);
    expect(result.current.data).toBeUndefined();

    await act(async () => {
      release();
      await flush();
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((p) => p.playerId)).toEqual(['p-e2']);
  });
});

describe('useTeamRoster', () => {
  it('lists inactive entries too, with their season and whether the player is active elsewhere', async () => {
    setCurrentSeason(SEASON_1);
    tables({
      roster_entries: chain({
        data: [entryRow('e1', { jersey: '2' }), entryRow('e2', { active: false, jersey: '1', elsewhere: ['team-2'] })],
        error: null,
      }),
    });

    const { result } = await renderHook(() => useTeamRoster('team-1'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([
      expect.objectContaining({ entryId: 'e2', teamId: 'team-1', seasonId: 'season-1', active: false, activeElsewhere: true }),
      expect.objectContaining({ entryId: 'e1', active: true, activeElsewhere: false }),
    ]);
  });
});

describe('useLeaguePlayers', () => {
  it("lists the league's live players with their current-season teams only", async () => {
    setCurrentSeason(SEASON_1);
    const t = tables({
      players: chain({
        data: [
          {
            id: 'p1',
            first_name: 'Ann',
            last_name: 'Lee',
            bats: 'R',
            throws: null,
            birthdate: '2014-05-09',
            entries: [
              { team_id: 't1', season_id: 'season-1', jersey_number: '7', active: true, deleted_at: null, team: { name: 'Tigers', deleted_at: null } },
              { team_id: 't2', season_id: 'season-0', jersey_number: '9', active: true, deleted_at: null, team: { name: 'Hawks', deleted_at: null } },
              { team_id: 't3', season_id: 'season-1', jersey_number: '1', active: true, deleted_at: '2026-01-01', team: { name: 'Bears', deleted_at: null } },
              // On a soft-deleted team: roster_entries_no_poach still counts it, so the directory does too.
              { team_id: 't4', season_id: 'season-1', jersey_number: '4', active: true, deleted_at: null, team: { name: 'Owls', deleted_at: '2026-02-01' } },
            ],
          },
        ],
        error: null,
      }),
    });

    const { result } = await renderHook(() => useLeaguePlayers(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([
      {
        id: 'p1',
        firstName: 'Ann',
        lastName: 'Lee',
        bats: 'R',
        throws: null,
        birthdate: '2014-05-09',
        currentTeams: [
          { teamId: 't1', teamName: 'Tigers', jerseyNumber: '7', active: true },
          { teamId: 't4', teamName: 'Owls', jerseyNumber: '4', active: true },
        ],
      },
    ]);
    expect(t.players.eq).toHaveBeenCalledWith('league_id', 'league-1');
    expect(t.players.is).toHaveBeenCalledWith('deleted_at', null);
    expect(queryClient.getQueryData(leaguePlayersKey('league-1', 'season-1'))).toBeDefined();
  });
});

describe('usePlayer', () => {
  it("returns the player's details and live roster history", async () => {
    tables({
      players: chain({
        data: {
          id: 'p1',
          first_name: 'Ann',
          last_name: 'Lee',
          bats: null,
          throws: 'L',
          birthdate: null,
          entries: [
            {
              id: 'e1', team_id: 't1', season_id: 's1', jersey_number: '7', primary_position: 'SS', active: true, deleted_at: null,
              team: { name: 'Tigers' },
              season: { name: '2026', starts_on: '2026-04-01', is_current: true, archived_at: null, deleted_at: null },
            },
            {
              id: 'e0', team_id: 't1', season_id: 's0', jersey_number: null, primary_position: null, active: true, deleted_at: '2026-01-01',
              team: { name: 'Tigers' },
              season: { name: '2025', starts_on: null, is_current: false, archived_at: '2025-08-01', deleted_at: null },
            },
          ],
        },
        error: null,
      }),
    });

    const { result } = await renderHook(() => usePlayer('p1'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toMatchObject({ id: 'p1', firstName: 'Ann', throws: 'L' });
    expect(result.current.data?.history).toEqual([
      expect.objectContaining({ entryId: 'e1', teamName: 'Tigers', seasonName: '2026', isCurrent: true, archived: false }),
    ]);
  });

  it('is null for a player outside the league or removed', async () => {
    tables({ players: chain({ data: null, error: null }) });
    const { result } = await renderHook(() => usePlayer('nope'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });
});

describe('useCreateTeam', () => {
  it('creates the team in the active league and refreshes its team list', async () => {
    const t = tables({ teams: chain({ data: null, error: null }) });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useCreateTeam(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ name: ' Owls ', shortName: '' });
      await flush();
    });

    expect(t.teams.insert).toHaveBeenCalledWith(
      expect.objectContaining({ league_id: 'league-1', name: 'Owls', short_name: null })
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: teamsKey('league-1') });
  });

  it('fails without an active league', async () => {
    league.mockReturnValue({ activeLeague: null });
    const { result } = await renderHook(() => useCreateTeam(), { wrapper: Wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync({ name: 'Owls' })).rejects.toThrow(NO_LEAGUE_MESSAGE);
      await flush();
    });
    expect(from).not.toHaveBeenCalled();
  });
});

describe('useCreatePlayer', () => {
  const INPUT = { teamId: 'team-1', firstName: 'Ann', lastName: 'Lee', jerseyNumber: '7' };
  const RAW = 'player 1 is already active on another team this season; only league staff may roster them on a second team';

  it('adds the player to the league and the current season roster', async () => {
    setCurrentSeason(SEASON_1);
    const t = tables({
      players: chain({ data: null, error: null }),
      roster_entries: chain({ data: null, error: null }),
    });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useCreatePlayer(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync(INPUT);
      await flush();
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(t.players.insert as jest.Mock).toHaveBeenCalledWith(
      expect.objectContaining({ league_id: 'league-1', first_name: 'Ann', last_name: 'Lee' })
    );
    expect((t.roster_entries as Chain).insert).toHaveBeenCalledWith(
      expect.objectContaining({ team_id: 'team-1', season_id: 'season-1', jersey_number: '7' })
    );
    // Every roster and the directory: the new player shows in both.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: playersPrefix('league-1') });
  });

  it('fails before writing when the league has no current season', async () => {
    setCurrentSeason(null);
    tables({});

    const { result } = await renderHook(() => useCreatePlayer(), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync(INPUT)).rejects.toThrow(NO_SEASON_MESSAGE);
      await flush();
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('checks the names and jersey before writing', async () => {
    setCurrentSeason(SEASON_1);
    tables({});
    const { result } = await renderHook(() => useCreatePlayer(), { wrapper: Wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync({ ...INPUT, firstName: ' ' })).rejects.toThrow(FIRST_NAME_MESSAGE);
      await expect(result.current.mutateAsync({ ...INPUT, jerseyNumber: '1234' })).rejects.toThrow(JERSEY_MESSAGE);
      await flush();
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('hides the new player when the roster entry fails, and says nothing was saved', async () => {
    setCurrentSeason(SEASON_1);
    const insert = chain({ data: null, error: null });
    const cleanup = chain({ data: [{ id: 'p' }], error: null });
    tables({
      players: [insert, cleanup],
      roster_entries: chain({ data: null, error: { code: '42501', message: RAW } }),
    });

    const { result } = await renderHook(() => useCreatePlayer(), { wrapper: Wrapper });
    let error: Error | undefined;
    await act(async () => {
      error = await result.current.mutateAsync(INPUT).catch((e: Error) => e) as Error;
      await flush();
    });

    expect(cleanup.update).toHaveBeenCalledWith({ deleted_at: expect.any(String) });
    expect(cleanup.select).toHaveBeenCalledWith('id');
    expect(error?.message).toMatch(/^Could not add Ann Lee to the roster, so nothing was saved\. /);
    expect(error?.message).toMatch(/already active on another team this season\. Only league staff/);
    expect(error?.message).not.toContain(RAW);
  });

  it.each([
    ['is refused', { data: null, error: { code: '42501', message: 'only league staff may delete or restore a player' } }],
    ['matches no row (RLS)', { data: [], error: null }],
  ])('says the player exists but is not rostered when the cleanup %s', async (_label, cleanupResult) => {
    setCurrentSeason(SEASON_1);
    const cleanup = chain(cleanupResult);
    tables({
      players: [chain({ data: null, error: null }), cleanup],
      roster_entries: chain({ data: null, error: { code: '42501', message: RAW } }),
    });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useCreatePlayer(), { wrapper: Wrapper });
    let error: Error | undefined;
    await act(async () => {
      error = await result.current.mutateAsync(INPUT).catch((e: Error) => e) as Error;
      await flush();
    });

    expect(cleanup.update).toHaveBeenCalled();
    expect(error).toBeInstanceOf(PlayerNotRosteredError);
    expect((error as PlayerNotRosteredError).playerId).toEqual(expect.any(String));
    expect(error?.message).toMatch(/^Ann Lee was added to the league's players, but not to this roster\./);
    expect(error?.message).toContain('on the team\'s roster, choose "Add existing player" and pick Ann Lee');
    expect(error?.message).not.toContain('nothing was saved');
    expect(error?.message).not.toContain(RAW);
    expect(error?.message).not.toContain('delete or restore');
    // The directory refetches, so the half-saved player can be found there.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: playersPrefix('league-1') });
  });
});

describe('useUpdatePlayer', () => {
  const INPUT = { playerId: 'p1', firstName: ' Ann ', lastName: 'Lee', birthdate: '2014-05-09', bats: 'L' as const };

  it('saves the checked values in the active league and refreshes every roster', async () => {
    const t = tables({ players: chain({ data: [{ id: 'p1' }], error: null }) });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useUpdatePlayer(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync(INPUT);
      await flush();
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect((t.players as Chain).update).toHaveBeenCalledWith({
      first_name: 'Ann',
      last_name: 'Lee',
      birthdate: '2014-05-09',
      bats: 'L',
      throws: null,
    });
    expect((t.players as Chain).eq).toHaveBeenCalledWith('id', 'p1');
    expect((t.players as Chain).eq).toHaveBeenCalledWith('league_id', 'league-1');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: playersPrefix('league-1') });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-players'] });
  });

  it('refuses invalid input before writing', async () => {
    tables({});
    const { result } = await renderHook(() => useUpdatePlayer(), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ ...INPUT, firstName: '' })).rejects.toThrow(FIRST_NAME_MESSAGE);
      await flush();
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('reports a player RLS hides as 42501', async () => {
    tables({ players: chain({ data: [], error: null }) });
    const { result } = await renderHook(() => useUpdatePlayer(), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync(INPUT)).rejects.toMatchObject({ code: '42501' });
      await flush();
    });
  });
});

describe('useUpdateRosterEntry', () => {
  it('saves the jersey, position and active flag', async () => {
    const t = tables({ roster_entries: chain({ data: [{ id: 'e1' }], error: null }) });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useUpdateRosterEntry(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ entryId: 'e1', jerseyNumber: ' 00 ', primaryPosition: 'C', active: false });
      await flush();
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect((t.roster_entries as Chain).update).toHaveBeenCalledWith({
      jersey_number: '00',
      primary_position: 'C',
      active: false,
    });
    expect((t.roster_entries as Chain).eq).toHaveBeenCalledWith('id', 'e1');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: playersPrefix('league-1') });
  });

  it('reports an entry RLS hides as 42501, and passes database refusals on', async () => {
    tables({ roster_entries: chain({ data: [], error: null }) });
    const { result } = await renderHook(() => useUpdateRosterEntry(), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ entryId: 'e1', active: true })).rejects.toMatchObject({ code: '42501' });
      await flush();
    });

    tables({ roster_entries: chain({ data: null, error: { code: '42501', message: 'only league staff may change rosters outside the current season' } }) });
    await act(async () => {
      await expect(result.current.mutateAsync({ entryId: 'e1', active: true })).rejects.toMatchObject({
        message: 'only league staff may change rosters outside the current season',
      });
      await flush();
    });
  });
});

describe('useAddToRoster', () => {
  it('puts an existing player on the roster for the season', async () => {
    setCurrentSeason(SEASON_1);
    const t = tables({ roster_entries: chain({ data: null, error: null }) });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useAddToRoster(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ playerId: 'p1', teamId: 'team-1', seasonId: 'season-1', jerseyNumber: '0' });
      await flush();
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect((t.roster_entries as Chain).insert).toHaveBeenCalledWith({
      id: expect.any(String),
      team_id: 'team-1',
      season_id: 'season-1',
      player_id: 'p1',
      jersey_number: '0',
      primary_position: null,
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: playersPrefix('league-1') });
  });

  it('refetches a stale current season, and writes nothing when it has changed', async () => {
    // The cached season is stale (another device made season-2 current).
    queryClient.setQueryData(currentSeasonKey('league-1'), SEASON_1, { updatedAt: 0 });
    const t = tables({
      seasons: chain({ data: { id: 'season-2', name: 'S2', league_id: 'league-1' }, error: null }),
      roster_entries: chain({ data: null, error: null }),
    });

    const { result } = await renderHook(() => useAddToRoster(), { wrapper: Wrapper });
    await act(async () => {
      await expect(
        result.current.mutateAsync({ playerId: 'p1', teamId: 'team-1', seasonId: 'season-1' })
      ).rejects.toThrow(SEASON_CHANGED_MESSAGE);
      await flush();
    });

    expect((t.seasons as Chain).maybeSingle).toHaveBeenCalled();
    expect((t.roster_entries as Chain).insert).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(currentSeasonKey('league-1'))).toEqual(SEASON_2);
  });

  it('writes into the refetched season when it still matches', async () => {
    queryClient.setQueryData(currentSeasonKey('league-1'), SEASON_1, { updatedAt: 0 });
    const t = tables({
      seasons: chain({ data: { id: 'season-1', name: 'S1', league_id: 'league-1' }, error: null }),
      roster_entries: chain({ data: null, error: null }),
    });

    const { result } = await renderHook(() => useAddToRoster(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ playerId: 'p1', teamId: 'team-1', seasonId: 'season-1' });
      await flush();
    });

    expect((t.seasons as Chain).maybeSingle).toHaveBeenCalled();
    expect((t.roster_entries as Chain).insert).toHaveBeenCalledWith(expect.objectContaining({ season_id: 'season-1' }));
  });

  it('passes a database refusal on, without refreshing', async () => {
    setCurrentSeason({ id: 's', name: 'S', leagueId: 'league-1' });
    tables({ roster_entries: chain({ data: null, error: { code: '55000', message: 'season s is archived' } }) });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useAddToRoster(), { wrapper: Wrapper });
    await act(async () => {
      await expect(
        result.current.mutateAsync({ playerId: 'p1', teamId: 'team-1', seasonId: 's' })
      ).rejects.toMatchObject({ code: '55000' });
      await flush();
    });
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe('useTransferPlayer', () => {
  it('calls transfer_player and refreshes rosters, the directory, teams and game rosters', async () => {
    rpc.mockResolvedValue({ data: 'entry-9', error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useTransferPlayer(), { wrapper: Wrapper });
    let entryId: string | undefined;
    await act(async () => {
      entryId = await result.current.mutateAsync({
        playerId: 'p1',
        toTeamId: 'team-2',
        seasonId: 'season-1',
        jerseyNumber: ' 00 ',
        primaryPosition: 'SS',
      });
      await flush();
    });

    expect(rpc).toHaveBeenCalledWith('transfer_player', {
      p_player: 'p1',
      p_to_team: 'team-2',
      p_season: 'season-1',
      p_jersey_number: '00',
      p_primary_position: 'SS',
    });
    expect(entryId).toBe('entry-9');
    // ['players', L] covers every roster and the directory (['players', L, 'directory', …]).
    expect(invalidate).toHaveBeenCalledWith({ queryKey: playersPrefix('league-1') });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: teamsKey('league-1') });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-players'] });
  });

  it('leaves a blank jersey and position out, so the database keeps the old values', async () => {
    rpc.mockResolvedValue({ data: 'entry-9', error: null });
    const { result } = await renderHook(() => useTransferPlayer(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ playerId: 'p1', toTeamId: 'team-2', seasonId: 'season-1', jerseyNumber: '  ' });
      await flush();
    });

    const args = rpc.mock.calls[0][1];
    expect(args).toEqual({ p_player: 'p1', p_to_team: 'team-2', p_season: 'season-1' });
    expect(args).not.toHaveProperty('p_jersey_number');
    expect(args).not.toHaveProperty('p_primary_position');
  });

  it('refuses a bad jersey before calling the database', async () => {
    const { result } = await renderHook(() => useTransferPlayer(), { wrapper: Wrapper });
    await act(async () => {
      await expect(
        result.current.mutateAsync({ playerId: 'p1', toTeamId: 'team-2', seasonId: 'season-1', jerseyNumber: '1234' })
      ).rejects.toThrow(JERSEY_MESSAGE);
      await flush();
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('fails without an active league', async () => {
    league.mockReturnValue({ activeLeague: null });
    const { result } = await renderHook(() => useTransferPlayer(), { wrapper: Wrapper });
    await act(async () => {
      await expect(
        result.current.mutateAsync({ playerId: 'p1', toTeamId: 'team-2', seasonId: 'season-1' })
      ).rejects.toThrow(NO_LEAGUE_MESSAGE);
      await flush();
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('passes a database refusal on, without refreshing', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'player p1 is already active on that team' } });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useTransferPlayer(), { wrapper: Wrapper });
    await act(async () => {
      await expect(
        result.current.mutateAsync({ playerId: 'p1', toTeamId: 'team-2', seasonId: 'season-1' })
      ).rejects.toMatchObject({ code: '22023' });
      await flush();
    });
    expect(invalidate).not.toHaveBeenCalled();
  });
});
