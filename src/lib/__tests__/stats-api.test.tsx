import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useLeague } from '@/lib/league-context';
import {
  careerKey,
  pitcherEligibilityKey,
  playerGameLogKey,
  playerSeasonLinesKey,
  seasonBattingKey,
  seasonPitchingKey,
  standingsKey,
  statPlayersKey,
  teamSeasonStatsKey,
  usePitcherEligibility,
  usePlayerGameLog,
  useSeasonBatting,
  useSeasonPitching,
} from '@/lib/stats-api';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const from = supabase.from as jest.Mock;
const league = useLeague as jest.Mock;

type Call = { method: string; args: unknown[] };
type Builder = { table: string; calls: Call[] };

let queryClient: QueryClient;
let builders: Builder[];

function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

/**
 * Each `from(table)` gets a chainable builder that records its calls and resolves to the next
 * page queued for that table (a table with no queued page reads as no rows).
 */
function fakeTables(pages: Record<string, unknown[][]>) {
  from.mockImplementation((table: string) => {
    const b: Builder = { table, calls: [] };
    builders.push(b);
    const c: Record<string, unknown> = {
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve({ data: pages[table]?.shift() ?? [], error: null }).then(resolve, reject),
    };
    for (const method of ['select', 'eq', 'in', 'is', 'order', 'range']) {
      c[method] = jest.fn((...args: unknown[]) => {
        b.calls.push({ method, args });
        return c;
      });
    }
    return c;
  });
}

const callsOf = (table: string) => builders.filter((b) => b.table === table);
const argsOf = (b: Builder, method: string) => b.calls.filter((c) => c.method === method).map((c) => c.args);

beforeEach(() => {
  jest.resetAllMocks();
  builders = [];
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  league.mockReturnValue({ activeLeague: { id: 'league-1' } });
});

afterEach(() => queryClient.clear());

describe('light players in the stats', () => {
  const line = (playerId: string) => ({
    player_id: playerId, team_id: 't9', qualified: true, g: 1, pa: 3, ab: 3, h: 2, hr: 0, rbi: 1, sb: 0, bb: 0, k: 0,
    avg: 0.667, obp: 0.667, slg: 0.667, ops: 1.333,
  });

  it('names a jersey-only light player "#7" and a first-name-only one by that name', async () => {
    fakeTables({
      v_season_batting: [[line('l1'), line('l2'), line('p1')]],
      players: [[
        { id: 'l1', first_name: null, last_name: null, light: true },
        { id: 'l2', first_name: 'Jake', last_name: null, light: true },
        { id: 'p1', first_name: 'Ann', last_name: 'Ace', light: false },
      ]],
      roster_entries: [[
        { player_id: 'l1', jersey_number: '7', updated_at: '2026-06-01T00:00:00Z' },
        { player_id: 'l2', jersey_number: '12', updated_at: '2026-06-01T00:00:00Z' },
        { player_id: 'p1', jersey_number: '3', updated_at: '2026-06-01T00:00:00Z' },
      ]],
    });
    const { result } = await renderHook(() => useSeasonBatting('s1'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.map((l) => l.name)).toEqual(['#7', 'Jake #12', 'Ann Ace']);
  });

  it('leaves placeholder players out of the name lookup', async () => {
    fakeTables({ v_season_batting: [[line('p1')]], players: [[{ id: 'p1', first_name: 'Ann', last_name: 'Ace', light: false }]] });
    const { result } = await renderHook(() => useSeasonBatting('s1'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [names] = callsOf('players');
    expect(argsOf(names, 'is')).toContainEqual(['placeholder_team_id', null]);
  });
});

describe('stats query keys', () => {
  it('put the league id second, after the name invalidateGameDerived matches on', () => {
    expect(standingsKey('league-1', 's1')).toEqual(['standings', 'league-1', 's1']);
    expect(seasonBattingKey('league-1', 's1')).toEqual(['season-batting', 'league-1', 's1']);
    expect(seasonPitchingKey('league-1', 's1')).toEqual(['season-pitching', 'league-1', 's1']);
    expect(statPlayersKey('league-1')).toEqual(['stat-players', 'league-1']);
    expect(teamSeasonStatsKey('league-1', 's1', 't1')).toEqual(['team-season-stats', 'league-1', 's1', 't1']);
    expect(playerSeasonLinesKey('league-1', 'p1')).toEqual(['player-season-lines', 'league-1', 'p1']);
    expect(playerGameLogKey('league-1', 'p1', 's1')).toEqual(['player-game-log', 'league-1', 'p1', 's1']);
    expect(careerKey('league-1', 'p1')).toEqual(['career', 'league-1', 'p1']);
    expect(pitcherEligibilityKey('league-1', 's1', 't1')).toEqual(['pitcher-eligibility', 'league-1', 's1', 't1']);
  });
});

describe('player names', () => {
  it('joins each season batting line to its name, and says "Unknown player" for an id with none', async () => {
    fakeTables({
      v_season_batting: [
        [
          { player_id: 'p1', team_id: 't1', qualified: true, g: 2, pa: 8, ab: 7, h: 3, hr: 1, rbi: 2, sb: 0, bb: 1, k: 2, avg: 0.429, obp: 0.5, slg: 0.857, ops: 1.357 },
          { player_id: 'p9', team_id: 't1', qualified: false, g: 1, pa: 1, ab: 1, h: 0, hr: 0, rbi: 0, sb: 0, bb: 0, k: 1, avg: 0, obp: 0, slg: 0, ops: 0 },
          { player_id: null, team_id: 't1', qualified: null, g: null, pa: null, ab: null, h: null, hr: null, rbi: null, sb: null, bb: null, k: null, avg: null, obp: null, slg: null, ops: null },
        ],
      ],
      players: [[{ id: 'p1', first_name: 'Ann', last_name: 'Ace ' }]],
    });

    const { result } = await renderHook(() => useSeasonBatting('s1'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.map((l) => [l.playerId, l.name, l.qualified])).toEqual([
      ['p1', 'Ann Ace', true],
      ['p9', 'Unknown player', false],
    ]);
    const [names] = callsOf('players');
    expect(argsOf(names, 'eq')).toEqual([['league_id', 'league-1']]);
    const [lines] = callsOf('v_season_batting');
    expect(argsOf(lines, 'eq')).toEqual([
      ['league_id', 'league-1'],
      ['season_id', 's1'],
    ]);
  });

  it('pages through the league\'s players, and batting and pitching share one name lookup', async () => {
    const firstPage = Array.from({ length: 1000 }, (_, i) => ({ id: `x${i}`, first_name: 'X', last_name: String(i) }));
    fakeTables({
      v_season_batting: [[{ player_id: 'p2', team_id: 't1', qualified: false }]],
      v_season_pitching: [[{ player_id: 'p2', team_id: 't1', qualified: true, outs_recorded: 9, era: 3, whip: 1 }]],
      players: [firstPage, [{ id: 'p2', first_name: 'Bo', last_name: 'Bat' }]],
    });

    const bat = await renderHook(() => useSeasonBatting('s1'), { wrapper: Wrapper });
    await waitFor(() => expect(bat.result.current.isSuccess).toBe(true));
    const pit = await renderHook(() => useSeasonPitching('s1'), { wrapper: Wrapper });
    await waitFor(() => expect(pit.result.current.isSuccess).toBe(true));

    expect(bat.result.current.data?.[0].name).toBe('Bo Bat');
    expect(pit.result.current.data?.[0]).toEqual(
      expect.objectContaining({ name: 'Bo Bat', outsRecorded: 9, qualified: true, g: 0 })
    );
    const pages = callsOf('players');
    expect(pages.map((b) => argsOf(b, 'range'))).toEqual([[[0, 999]], [[1000, 1999]]]);
  });

  it('joins the pitcher board to names and to each roster entry\'s position', async () => {
    fakeTables({
      v_pitcher_eligibility: [
        [
          { player_id: 'p1', team_id: 't1', last_pitched_on: '2026-03-01', last_pitches: 40, eligible_on: '2026-03-03', available_today: true },
          { player_id: 'p3', team_id: 't1', last_pitched_on: null, last_pitches: null, eligible_on: null, available_today: null },
        ],
      ],
      roster_entries: [[{ player_id: 'p1', team_id: 't1', primary_position: 'P' }]],
      players: [[{ id: 'p1', first_name: 'Ann', last_name: 'Ace' }]],
    });

    const { result } = await renderHook(() => usePitcherEligibility('s1', 't1'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toEqual([
      expect.objectContaining({ playerId: 'p1', name: 'Ann Ace', position: 'P', availableToday: true }),
      expect.objectContaining({ playerId: 'p3', name: 'Unknown player', position: null, availableToday: false }),
    ]);
    expect(argsOf(callsOf('v_pitcher_eligibility')[0], 'eq')).toContainEqual(['team_id', 't1']);
    expect(argsOf(callsOf('roster_entries')[0], 'eq')).toContainEqual(['team_id', 't1']);
  });
});

describe('usePlayerGameLog', () => {
  it('asks both game logs for final and forfeited games only, in the league, player and season', async () => {
    fakeTables({
      v_game_batting_log: [
        [
          { game_id: 'g1', game_date: '2026-03-01', opponent_team_id: 't2', is_home: true, ab: 3, h: 1, hr: 0, rbi: 1 },
          { game_id: 'g2', game_date: '2026-03-05', opponent_team_id: 't3', is_home: false, ab: 4, h: 2, hr: 1, rbi: 2 },
        ],
      ],
      v_game_pitching_log: [[]],
    });

    const { result } = await renderHook(() => usePlayerGameLog('p1', 's1'), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    for (const table of ['v_game_batting_log', 'v_game_pitching_log']) {
      const [b] = callsOf(table);
      expect(argsOf(b, 'in')).toEqual([['status', ['final', 'forfeited']]]);
      expect(argsOf(b, 'eq')).toEqual([
        ['league_id', 'league-1'],
        ['player_id', 'p1'],
        ['season_id', 's1'],
      ]);
    }
    expect(result.current.data?.batting.map((r) => [r.gameId, r.isHome])).toEqual([
      ['g2', false],
      ['g1', true],
    ]);
  });
});
