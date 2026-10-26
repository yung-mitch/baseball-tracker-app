import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { STATUS_LABELS, allGamesKey, gamesKey, seasonGamesKey, useGames } from '@/lib/games-api';
import { useLeague } from '@/lib/league-context';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const from = supabase.from as jest.Mock;
const league = useLeague as jest.Mock;

let queryClient: QueryClient;

function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function fakeGames(rows: unknown[]) {
  const c: Record<string, unknown> = {
    select: jest.fn(() => c),
    eq: jest.fn(() => c),
    is: jest.fn(() => c),
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve({ data: rows, error: null }).then(resolve, reject),
  };
  from.mockReturnValue(c);
  return c;
}

beforeEach(() => {
  jest.resetAllMocks();
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  league.mockReturnValue({ activeLeague: { id: 'league-1' } });
});

afterEach(() => queryClient.clear());

describe('games query keys', () => {
  it('are prefixed with the league id, under one prefix for every league', () => {
    expect(gamesKey('league-1')).toEqual(['games', 'league-1']);
    // One list per season (or every season), under the league's prefix.
    expect(seasonGamesKey('league-1', 's1')).toEqual(['games', 'league-1', 's1']);
    expect(seasonGamesKey('league-1', null)).toEqual(['games', 'league-1', 'all']);
    expect(allGamesKey).toEqual(['games']);
  });
});

describe('STATUS_LABELS', () => {
  it('labels every status the database allows, so the list never shows a raw status', () => {
    expect(STATUS_LABELS).toEqual({
      scheduled: 'Scheduled',
      in_progress: 'In progress',
      final: 'Final',
      suspended: 'Suspended',
      forfeited: 'Forfeited',
      postponed: 'Postponed',
      cancelled: 'Cancelled',
    });
  });
});

describe('useGames', () => {
  it("lists the active league's games with their teams and scorer", async () => {
    const c = fakeGames([
      {
        id: 'g1',
        status: 'in_progress',
        scheduled_at: '2026-10-01T00:00:00Z',
        created_at: '2026-10-01T00:00:00Z',
        home_team_id: 'h',
        away_team_id: 'a',
        scorer_team_id: 'h',
        venue: 'Memorial Field',
        forfeit_winner_team_id: null,
        season_id: 's1',
        home: { name: 'Home', abbreviation: 'HOM', primary_color: '#8B1E3F', secondary_color: null },
        away: { name: 'Away', abbreviation: null, primary_color: null, secondary_color: '#FFFFFF' },
      },
    ]);

    const { result } = await renderHook(() => useGames(null), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([
      {
        id: 'g1',
        status: 'in_progress',
        scheduledAt: '2026-10-01T00:00:00Z',
        createdAt: '2026-10-01T00:00:00Z',
        homeTeamId: 'h',
        awayTeamId: 'a',
        scorerTeamId: 'h',
        homeName: 'Home',
        awayName: 'Away',
        homeTeam: { name: 'Home', abbreviation: 'HOM', primaryColor: '#8B1E3F', secondaryColor: null },
        awayTeam: { name: 'Away', abbreviation: null, primaryColor: null, secondaryColor: '#FFFFFF' },
        venue: 'Memorial Field',
        forfeitWinnerTeamId: null,
        seasonId: 's1',
      },
    ]);
    expect(c.select).toHaveBeenCalledWith(expect.stringContaining('scorer_team_id, venue, forfeit_winner_team_id, season_id'));
    expect(c.select).toHaveBeenCalledWith(
      expect.stringContaining('home:teams!games_home_team_id_fkey(name, abbreviation, primary_color, secondary_color)')
    );
    expect(c.eq).toHaveBeenCalledWith('league_id', 'league-1');
    expect(c.is).toHaveBeenCalledWith('deleted_at', null);
    // Every season: no season filter.
    expect(c.eq).not.toHaveBeenCalledWith('season_id', expect.anything());
    expect(queryClient.getQueryData(seasonGamesKey('league-1', null))).toEqual(result.current.data);
  });

  it("lists one season's games under that season's key", async () => {
    const c = fakeGames([]);
    const { result } = await renderHook(() => useGames('s1'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(c.eq).toHaveBeenCalledWith('league_id', 'league-1');
    expect(c.eq).toHaveBeenCalledWith('season_id', 's1');
    expect(queryClient.getQueryData(seasonGamesKey('league-1', 's1'))).toEqual([]);
  });

  it('does not query without an active league, or while not enabled', async () => {
    league.mockReturnValue({ activeLeague: null });
    const { result } = await renderHook(() => useGames('s1'), { wrapper: Wrapper });
    expect(result.current.fetchStatus).toBe('idle');

    league.mockReturnValue({ activeLeague: { id: 'league-1' } });
    const waiting = await renderHook(() => useGames(null, { enabled: false }), { wrapper: Wrapper });
    expect(waiting.result.current.fetchStatus).toBe('idle');
    expect(from).not.toHaveBeenCalled();
  });
});
