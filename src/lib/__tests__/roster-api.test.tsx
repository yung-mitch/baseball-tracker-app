import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useLeague } from '@/lib/league-context';
import {
  playersKey,
  playersPrefix,
  teamsKey,
  useCreatePlayer,
  useCreateTeam,
  usePlayers,
  useTeams,
} from '@/lib/roster-api';
import { currentSeasonKey, NO_LEAGUE_MESSAGE, NO_SEASON_MESSAGE } from '@/lib/season';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const from = supabase.from as jest.Mock;
const league = useLeague as jest.Mock;

type Result = { data: unknown; error: { message: string } | null };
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

/** Routes `supabase.from(table)` to one chain per table. */
function tables(byTable: Record<string, Chain>) {
  from.mockImplementation((table: string) => byTable[table]);
  return byTable;
}

let queryClient: QueryClient;

function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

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
    expect(playersKey('league-1', 'team-1')).toEqual(['players', 'league-1', 'team-1']);
    // The prefix of every team's roster in the league, for invalidating them all at once.
    expect(playersPrefix('league-1')).toEqual(['players', 'league-1']);
    expect(playersKey('league-1', 'team-1').slice(0, 2)).toEqual(playersPrefix('league-1'));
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
      },
    ]);
    expect(t.teams.select).toHaveBeenCalledWith(
      'id, name, short_name, abbreviation, primary_color, secondary_color'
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

describe('usePlayers', () => {
  it("lists the team's active roster of the current season", async () => {
    queryClient.setQueryData(currentSeasonKey('league-1'), {
      id: 'season-1',
      name: 'S',
      leagueId: 'league-1',
    });
    const t = tables({
      roster_entries: chain({
        data: [
          {
            id: 'e1',
            jersey_number: '7',
            primary_position: 'SS',
            player: { id: 'p1', first_name: 'Ann', last_name: 'Lee', bats: 'R', throws: 'R' },
          },
        ],
        error: null,
      }),
    });

    const { result } = await renderHook(() => usePlayers('team-1'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((p) => p.playerId)).toEqual(['p1']);
    expect(t.roster_entries.eq).toHaveBeenCalledWith('team_id', 'team-1');
    expect(t.roster_entries.eq).toHaveBeenCalledWith('season_id', 'season-1');
    expect(t.roster_entries.eq).toHaveBeenCalledWith('active', true);
    expect(queryClient.getQueryData(playersKey('league-1', 'team-1'))).toEqual(result.current.data);
  });

  it('is empty when the league has no current season', async () => {
    queryClient.setQueryData(currentSeasonKey('league-1'), null);
    tables({});

    const { result } = await renderHook(() => usePlayers('team-1'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });
});

describe('useCreateTeam', () => {
  it('creates the team in the active league and refreshes its team list', async () => {
    const t = tables({ teams: chain({ data: null, error: null }) });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useCreateTeam(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ name: ' Owls ', shortName: '' });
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
    });
    expect(from).not.toHaveBeenCalled();
  });
});

describe('useCreatePlayer', () => {
  const INPUT = { teamId: 'team-1', firstName: 'Ann', lastName: 'Lee', jerseyNumber: '7' };

  it('adds the player to the league and the current season roster', async () => {
    queryClient.setQueryData(currentSeasonKey('league-1'), {
      id: 'season-1',
      name: 'S',
      leagueId: 'league-1',
    });
    const t = tables({
      players: chain({ data: null, error: null }),
      roster_entries: chain({ data: null, error: null }),
    });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useCreatePlayer(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync(INPUT);
    });

    expect(t.players.insert).toHaveBeenCalledWith(
      expect.objectContaining({ league_id: 'league-1', first_name: 'Ann', last_name: 'Lee' })
    );
    expect(t.roster_entries.insert).toHaveBeenCalledWith(
      expect.objectContaining({ team_id: 'team-1', season_id: 'season-1', jersey_number: '7' })
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: playersKey('league-1', 'team-1') });
  });

  it('fails before writing when the league has no current season', async () => {
    queryClient.setQueryData(currentSeasonKey('league-1'), null);
    tables({});

    const { result } = await renderHook(() => useCreatePlayer(), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync(INPUT)).rejects.toThrow(NO_SEASON_MESSAGE);
    });
    expect(from).not.toHaveBeenCalled();
  });
});
