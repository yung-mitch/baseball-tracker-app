import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { createElement, type PropsWithChildren } from 'react';

import {
  type BallInPlayArgs,
  boxScoreKey,
  playByPlayKey,
  createGameAndStart,
  GAME_NOT_STARTED_MESSAGE,
  GameSetupError,
  ROSTERED_LINEUP_MESSAGE,
  MISSING_SIDE_MESSAGE,
  currentPitcherKey,
  endGame,
  fetchBoxScoreStats,
  fetchCurrentPitcher,
  fetchGameRoster,
  fetchGameState,
  fetchGameTeams,
  fetchLineup,
  fetchLightRoster,
  fetchLineupSlots,
  addLineupSlot,
  nameLineupSlot,
  lineupSlotsKey,
  SEASON_CHANGED_MESSAGE,
  fetchPlayerMap,
  fetchPitcherRest,
  fetchRestOverrides,
  gamePlayersKey,
  pitcherRestKey,
  restOverridesKey,
  gameStateKey,
  recordBallInPlay,
  recordFreeBase,
  recordPitch,
  recordRunnerEvent,
  substitute,
  undoLast,
  useGameState,
  useRecordPitch,
  useEndGame,
  useRecordRunnerEvent,
  useSaveLineup,
  useStartGame,
  useStartScheduledGame,
  useSubstitute,
  useUndoLast,
} from '@/lib/game-api';
import { FriendlyError } from '@/lib/friendly-error';
import { CREATE_GAME_FALLBACK, type LineupSlot } from '@/lib/lineup';
import { SCORING_TIMEOUT_MS, ScoringTimeoutError, STALE_STATE_MESSAGE } from '@/lib/scoring-errors';
import { allGamesKey } from '@/lib/games-api';
import { useLeague } from '@/lib/league-context';
import { currentSeasonKey, NO_LEAGUE_MESSAGE, NO_SEASON_MESSAGE } from '@/lib/season';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: jest.fn(),
    rpc: jest.fn(),
  },
}));

jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const league = useLeague as jest.Mock;

const client = supabase as unknown as {
  from: jest.Mock;
  rpc: jest.Mock;
};

const SCOPE = { leagueId: 'league-1', seasonId: 'season-1' };

/**
 * React Query delivers observer updates on a setTimeout(0) batch. Awaiting this inside the same
 * act() as a mutation lets that batch land there; otherwise, under load, it can arrive after the
 * act and React warns "An update to HookContainer ... was not wrapped in act(...)".
 */
const flushNotifications = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];

function lineup(prefix: string): LineupSlot[] {
  return POSITIONS.map((fielding_position, i) => ({
    batting_order: i + 1,
    player_id: `${prefix}-${i + 1}`,
    fielding_position,
  }));
}

const ROSTERED = (teamId: string, prefix: string) => ({
  teamId,
  nameOnly: false,
  lineup: lineup(prefix),
  slots: 9,
});
const DRAFT = {
  home: ROSTERED('home-team', 'h'),
  away: ROSTERED('away-team', 'a'),
};

const gamesData = (home: string, away: string, homeKind: string, awayKind: string) => ({
  home_team_id: home,
  away_team_id: away,
  home: { kind: homeKind },
  away: { kind: awayKind },
});

type Result = { error: { code?: string; message: string } | null };
const OK: Result = { error: null };

/**
 * Records every RPC in order. `create_adhoc_game` returns `new-game-id`; the later `games` read
 * gives the two team ids (a typed name only gets its id from there).
 */
function setup(
  results: {
    rpc?: Partial<Record<string, { data?: unknown; error: { message: string; code?: string } | null }>>;
    gamesRead?: { data: unknown; error: { message: string } | null };
    gamesUpdate?: Result;
    slotsDelete?: Result;
  } = {}
) {
  const calls: string[] = [];
  const gamesUpdateEq = jest.fn(async () => {
    calls.push('games.update');
    return results.gamesUpdate ?? OK;
  });
  const gamesUpdate = jest.fn(() => ({ eq: gamesUpdateEq }));
  const slotsDeleteEq = jest.fn(async () => {
    calls.push('lineup_slots.delete');
    return results.slotsDelete ?? OK;
  });
  const slotsDelete = jest.fn(() => ({ eq: slotsDeleteEq }));
  const gamesRead = results.gamesRead ?? {
    data: gamesData('home-team', 'away-team', 'rostered', 'rostered'),
    error: null,
  };
  client.from.mockImplementation((table: string) => {
    if (table === 'games') {
      return {
        update: gamesUpdate,
        select: () => ({
          eq: () => ({
            single: async () => {
              calls.push('games.select');
              return gamesRead;
            },
          }),
        }),
      };
    }
    return { delete: slotsDelete };
  });
  client.rpc.mockImplementation(async (name: string) => {
    calls.push(`rpc.${name}`);
    const r = results.rpc?.[name];
    if (r) return { data: r.data ?? null, error: r.error };
    return { data: name === 'create_adhoc_game' ? 'new-game-id' : {}, error: null };
  });
  return { calls, gamesUpdate, gamesUpdateEq, slotsDeleteEq };
}

beforeEach(() => {
  jest.resetAllMocks();
  league.mockReturnValue({ activeLeague: { id: 'league-1' } });
});

const rpcArgs = (name: string) =>
  (client.rpc.mock.calls as [string, unknown][]).filter(([n]) => n === name).map(([, a]) => a);

describe('createGameAndStart', () => {
  it('creates the game by RPC, saves each rostered lineup, then starts it', async () => {
    const t = setup();

    const id = await createGameAndStart(DRAFT, SCOPE);

    expect(id).toBe('new-game-id');
    expect(t.calls).toEqual([
      'rpc.create_adhoc_game',
      'games.select',
      'rpc.save_lineup',
      'rpc.save_lineup',
      'rpc.start_game',
    ]);
    expect(rpcArgs('create_adhoc_game')).toEqual([
      { p_season: 'season-1', p_home_team: 'home-team', p_away_team: 'away-team' },
    ]);
    const saves = rpcArgs('save_lineup') as Record<string, unknown>[];
    expect(saves.map((s) => s.p_team_id)).toEqual(['away-team', 'home-team']);
    expect(saves[0]).toEqual({
      p_game_id: 'new-game-id',
      p_team_id: 'away-team',
      p_slots: DRAFT.away.lineup,
    });
    expect(rpcArgs('start_game')).toEqual([{ p_game_id: 'new-game-id' }]);
  });

  it('prepares a name-only side with the stepper value, in order, for a typed name', async () => {
    const t = setup({
      gamesRead: { data: gamesData('home-team', 'new-team', 'rostered', 'name_only'), error: null },
    });

    await createGameAndStart(
      {
        home: ROSTERED('home-team', 'h'),
        away: { name: '  Visitors ', nameOnly: true, lineup: [], slots: 12 },
        venue: 'Park',
      },
      SCOPE
    );

    expect(t.calls).toEqual([
      'rpc.create_adhoc_game',
      'games.select',
      'rpc.prepare_name_only_lineup',
      'rpc.save_lineup',
      'rpc.start_game',
    ]);
    expect(rpcArgs('create_adhoc_game')).toEqual([
      {
        p_season: 'season-1',
        p_home_team: 'home-team',
        p_away_name: 'Visitors',
        p_venue: 'Park',
      },
    ]);
    expect(rpcArgs('prepare_name_only_lineup')).toEqual([
      { p_game_id: 'new-game-id', p_team_id: 'new-team', p_slots: 12 },
    ]);
  });

  it('uses an existing name-only team by id', async () => {
    const t = setup({
      gamesRead: { data: gamesData('home-team', 'away-team', 'name_only', 'name_only'), error: null },
    });
    await createGameAndStart(
      {
        home: { teamId: 'home-team', nameOnly: true, lineup: [], slots: 9 },
        away: { teamId: 'away-team', nameOnly: true, lineup: [], slots: 7 },
      },
      SCOPE
    );
    expect(t.calls).toEqual([
      'rpc.create_adhoc_game',
      'games.select',
      'rpc.prepare_name_only_lineup',
      'rpc.prepare_name_only_lineup',
      'rpc.start_game',
    ]);
    expect((rpcArgs('prepare_name_only_lineup') as { p_slots: number }[]).map((a) => a.p_slots)).toEqual([7, 9]);
  });

  it('follows the stored kind: a typed name that resolves to a rostered team is not prepared as name-only', async () => {
    const t = setup({
      gamesRead: { data: gamesData('home-team', 'found-team', 'rostered', 'rostered'), error: null },
    });

    // The draft took the typed name for a name-only side (empty lineup); the team has a roster.
    const failure = createGameAndStart(
      { home: ROSTERED('home-team', 'h'), away: { name: 'Found', nameOnly: true, lineup: [], slots: 9 } },
      SCOPE
    );
    await expect(failure).rejects.toThrow(ROSTERED_LINEUP_MESSAGE);
    // A plain error, not a GameSetupError: the screen shows no Retry that would loop.
    await expect(failure).rejects.not.toBeInstanceOf(GameSetupError);
    expect(t.calls).toEqual(['rpc.create_adhoc_game', 'games.select']);
  });

  it('saves a real lineup for a typed name that resolves to a rostered team, and prepares a name-only team the app thought rostered', async () => {
    const t = setup({
      gamesRead: { data: gamesData('home-team', 'found-team', 'name_only', 'rostered'), error: null },
    });

    await createGameAndStart(
      { home: ROSTERED('home-team', 'h'), away: { name: 'Found', lineup: lineup('a'), slots: 9, nameOnly: true } },
      SCOPE
    );

    expect(t.calls).toEqual([
      'rpc.create_adhoc_game',
      'games.select',
      'rpc.save_lineup',
      'rpc.prepare_name_only_lineup',
      'rpc.start_game',
    ]);
  });

  it('rejects an invalid rostered lineup before touching the database', async () => {
    const t = setup();

    await expect(
      createGameAndStart({ ...DRAFT, home: { ...DRAFT.home, lineup: DRAFT.home.lineup.slice(0, 5) } }, SCOPE)
    ).rejects.toThrow('The lineup needs at least 9 players.');
    expect(t.calls).toEqual([]);
  });

  it('rejects the same team, or the same typed name, on both sides before touching the database', async () => {
    const t = setup();

    await expect(
      createGameAndStart({ ...DRAFT, away: { ...DRAFT.away, teamId: 'home-team' } }, SCOPE)
    ).rejects.toThrow('Pick two different teams.');
    const named = (name: string) => ({ name, nameOnly: true, lineup: [], slots: 9 });
    await expect(
      createGameAndStart({ home: named('Tigers'), away: named(' tigers ') }, SCOPE)
    ).rejects.toThrow('Pick two different teams.');
    expect(t.calls).toEqual([]);
  });

  it('maps the database 22023 for the same team to "Pick two different teams."', async () => {
    setup({ rpc: { create_adhoc_game: { error: { code: '22023', message: 'a team cannot play itself' } } } });
    await expect(createGameAndStart(DRAFT, SCOPE)).rejects.toThrow('Pick two different teams.');
  });

  it('does not roll back when create_adhoc_game itself fails', async () => {
    const t = setup({ rpc: { create_adhoc_game: { error: { code: '42501', message: 'not a scorer there' } } } });

    const failure = createGameAndStart(DRAFT, SCOPE);
    await expect(failure).rejects.toThrow("You can't create games in this league.");
    await expect(failure).rejects.not.toThrow('scorer there');
    expect(t.calls).toEqual(['rpc.create_adhoc_game']);
  });

  it('gives a code-less create failure (a network error) the fallback text', async () => {
    setup({ rpc: { create_adhoc_game: { error: { message: 'TypeError: Network request failed' } } } });

    const failure = createGameAndStart(DRAFT, SCOPE);
    await expect(failure).rejects.toThrow(CREATE_GAME_FALLBACK);
    await expect(failure).rejects.not.toThrow('Network request');
  });

  it('keeps the game when a lineup save fails, and says it was set up but not started', async () => {
    const t = setup({ rpc: { save_lineup: { error: { code: '23514', message: 'save boom' } } } });

    const failure = createGameAndStart(DRAFT, SCOPE);
    await expect(failure).rejects.toThrow(`${GAME_NOT_STARTED_MESSAGE} That lineup doesn't fit this game.`);
    await expect(failure).rejects.not.toThrow('boom');
    await expect(failure).rejects.toMatchObject({ gameId: 'new-game-id' });
    await expect(failure).rejects.toBeInstanceOf(FriendlyError);
    // No rollback: nothing is deleted or soft-deleted, and start_game is never reached.
    expect(t.calls).toEqual(['rpc.create_adhoc_game', 'games.select', 'rpc.save_lineup']);
  });

  it('keeps the game when start_game fails, in plain text', async () => {
    const t = setup({
      rpc: { start_game: { error: { code: '22023', message: 'team t has no pitcher in the lineup' } } },
    });

    await expect(createGameAndStart(DRAFT, SCOPE)).rejects.toThrow(
      `${GAME_NOT_STARTED_MESSAGE} Both lineups need a pitcher (P) before the game can start.`
    );
    expect(t.calls).toEqual([
      'rpc.create_adhoc_game',
      'games.select',
      'rpc.save_lineup',
      'rpc.save_lineup',
      'rpc.start_game',
    ]);
    expect(t.gamesUpdate).not.toHaveBeenCalled();
  });

  it('resumes a kept game on retry without creating a second one', async () => {
    const t = setup({ rpc: { save_lineup: { error: { code: '40001', message: 'x' } } } });
    const first = await createGameAndStart(DRAFT, SCOPE).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(GameSetupError);
    const gameId = (first as GameSetupError).gameId;

    // The same draft goes through once the failing step works again.
    client.rpc.mockImplementation(async (name: string) => {
      t.calls.push(`rpc.${name}`);
      return { data: {}, error: null };
    });
    t.calls.length = 0;
    await expect(createGameAndStart({ ...DRAFT, resumeGameId: gameId }, SCOPE)).resolves.toBe(gameId);

    expect(t.calls).toEqual(['games.select', 'rpc.save_lineup', 'rpc.save_lineup', 'rpc.start_game']);
    expect(rpcArgs('create_adhoc_game')).toHaveLength(1);
    expect(rpcArgs('start_game')).toEqual([{ p_game_id: gameId }]);
  });

  it('refuses an empty or blank typed name before calling the database', async () => {
    const t = setup();
    for (const name of ['', '   ']) {
      await expect(
        createGameAndStart({ ...DRAFT, away: { name, nameOnly: true, lineup: [], slots: 9 } }, SCOPE)
      ).rejects.toThrow(MISSING_SIDE_MESSAGE);
    }
    expect(t.calls).toEqual([]);
  });

  it('refuses, before writing, lineups picked from another season than the one the game goes in', async () => {
    const t = setup();

    await expect(createGameAndStart({ ...DRAFT, seasonId: 'season-0' }, SCOPE)).rejects.toThrow(
      new FriendlyError(SEASON_CHANGED_MESSAGE)
    );
    expect(t.calls).toEqual([]);

    await expect(createGameAndStart({ ...DRAFT, seasonId: 'season-1' }, SCOPE)).resolves.toEqual(
      expect.any(String)
    );
  });
});

describe('useStartGame', () => {
  let queryClient: QueryClient;

  function Wrapper({ children }: PropsWithChildren) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  }

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
        mutations: { retry: false, gcTime: Infinity },
      },
    });
    // As in the app (staleTime 30 s): a season seeded below is fresh, so requireSeasonScope uses it.
    queryClient.setQueryDefaults(currentSeasonKey('league-1'), { staleTime: 30_000 });
  });

  afterEach(() => queryClient.clear());

  it('creates the game in the current season of the active league and refreshes game lists', async () => {
    queryClient.setQueryData(currentSeasonKey('league-1'), {
      id: 'season-1',
      name: 'S',
      leagueId: 'league-1',
    });
    setup();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useStartGame(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync(DRAFT);
      await flushNotifications();
    });

    expect(rpcArgs('create_adhoc_game')).toEqual([expect.objectContaining({ p_season: 'season-1' })]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: allGamesKey });
  });

  it('fails with the no-league message without an active league', async () => {
    league.mockReturnValue({ activeLeague: null });
    const t = setup();

    const { result } = await renderHook(() => useStartGame(), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync(DRAFT)).rejects.toThrow(NO_LEAGUE_MESSAGE);
      await flushNotifications();
    });
    expect(t.calls).toEqual([]);
  });

  it('fails with the no-season message when the league has no current season', async () => {
    queryClient.setQueryData(currentSeasonKey('league-1'), null);
    const t = setup();

    const { result } = await renderHook(() => useStartGame(), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync(DRAFT)).rejects.toThrow(NO_SEASON_MESSAGE);
      await flushNotifications();
    });
    expect(t.calls).toEqual([]);
  });

  it('re-reads a stale current season before writing, and refuses lineups from the old one', async () => {
    // The cache still says season-0, but staff have since made season-1 current.
    queryClient.setQueryData(
      currentSeasonKey('league-1'),
      { id: 'season-0', name: 'Old', leagueId: 'league-1' },
      { updatedAt: Date.now() - 60_000 }
    );
    const t = setup();
    const tables = client.from.getMockImplementation()!;
    const seasons = chain({ data: { id: 'season-1', name: 'New', league_id: 'league-1' }, error: null });
    client.from.mockImplementation((table: string) => (table === 'seasons' ? seasons : tables(table)));

    const { result } = await renderHook(() => useStartGame(), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ ...DRAFT, seasonId: 'season-0' })).rejects.toThrow(
        SEASON_CHANGED_MESSAGE
      );
      await flushNotifications();
    });
    expect(t.calls).toEqual([]);

    await act(async () => {
      await result.current.mutateAsync({ ...DRAFT, seasonId: 'season-1' });
      await flushNotifications();
    });
    expect(rpcArgs('create_adhoc_game')).toEqual([expect.objectContaining({ p_season: 'season-1' })]);
  });
});

describe('useStartScheduledGame', () => {
  let queryClient: QueryClient;
  function Wrapper({ children }: PropsWithChildren) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  }
  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
        mutations: { retry: false, gcTime: Infinity },
      },
    });
  });
  afterEach(() => queryClient.clear());

  it('calls start_game, caches the new state and refreshes the games, the state and the game row', async () => {
    client.rpc.mockResolvedValue({ data: FRESH_STATE, error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useStartScheduledGame('g1'), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync();
      await flushNotifications();
    });

    expect(client.rpc).toHaveBeenCalledWith('start_game', { p_game_id: 'g1' });
    expect(queryClient.getQueryData(gameStateKey('g1'))).toEqual(FRESH_STATE);
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([['games'], ['game-state', 'g1'], ['game-teams', 'g1']]));
  });

  it('sends the rest override reason when given, and refreshes the rest queries', async () => {
    client.rpc.mockResolvedValue({ data: FRESH_STATE, error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useStartScheduledGame('g1'), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ restOverrideReason: 'Short bench' });
      await flushNotifications();
    });

    expect(client.rpc).toHaveBeenCalledWith('start_game', {
      p_game_id: 'g1',
      p_rest_override_reason: 'Short bench',
    });
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([pitcherRestKey('g1'), restOverridesKey('g1')]));
  });

  it('rejects with the database error (code kept for the plain-text mapping) and refreshes the game', async () => {
    const error = { code: '55000', message: 'game g1 is postponed and cannot be started' };
    client.rpc.mockResolvedValue({ data: null, error });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useStartScheduledGame('g1'), { wrapper: Wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toBe(error);
      await flushNotifications();
    });
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([['game-state', 'g1'], ['game-teams', 'g1']]));
  });
});

describe('lineups of a scheduled game', () => {
  let queryClient: QueryClient;
  function Wrapper({ children }: PropsWithChildren) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  }
  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
        mutations: { retry: false, gcTime: Infinity },
      },
    });
  });
  afterEach(() => queryClient.clear());

  it('fetchLineupSlots reads the starting slots and groups them by team in batting order', async () => {
    const builder = chain({
      data: [
        { team_id: 'away', batting_order: 2, player_id: 'a-2', fielding_position: 'C' },
        { team_id: 'home', batting_order: 1, player_id: 'h-1', fielding_position: 'P' },
        { team_id: 'away', batting_order: 1, player_id: 'a-1', fielding_position: 'P' },
      ],
      error: null,
    });
    client.from.mockReturnValue(builder);

    const slots = await fetchLineupSlots('g1');

    expect(client.from).toHaveBeenCalledWith('lineup_slots');
    expect(builder.eq).toHaveBeenCalledWith('game_id', 'g1');
    expect(slots).toEqual({
      away: [
        { batting_order: 1, player_id: 'a-1', fielding_position: 'P' },
        { batting_order: 2, player_id: 'a-2', fielding_position: 'C' },
      ],
      home: [{ batting_order: 1, player_id: 'h-1', fielding_position: 'P' }],
    });
    // Under ['lineup', gameId], so a team change or a save refreshes it.
    expect(lineupSlotsKey('g1').slice(0, 2)).toEqual(['lineup', 'g1']);
  });

  it('useSaveLineup sends the slots to save_lineup and refreshes the lineups and the game roster', async () => {
    client.rpc.mockResolvedValue({ data: null, error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const slots = lineup('a');

    const { result } = await renderHook(() => useSaveLineup('g1', 'away'), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ slots, expectedSlots: slots });
      await flushNotifications();
    });

    expect(client.rpc).toHaveBeenCalledWith('save_lineup', {
      p_game_id: 'g1',
      p_team_id: 'away',
      p_slots: slots,
      p_expected_slots: slots,
    });
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([['lineup', 'g1'], gamePlayersKey('g1')]));
  });

  it('useSaveLineup clears a lineup with an empty array, and keeps the error code on a refusal', async () => {
    const error = { code: '42501', message: 'you may not edit this lineup' };
    client.rpc.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: null, error });

    const { result } = await renderHook(() => useSaveLineup('g1', 'away'), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ slots: [], expectedSlots: [] });
      await expect(result.current.mutateAsync({ slots: [], expectedSlots: [] })).rejects.toBe(error);
      await flushNotifications();
    });
    expect(client.rpc).toHaveBeenCalledWith('save_lineup', {
      p_game_id: 'g1',
      p_team_id: 'away',
      p_slots: [],
      p_expected_slots: [],
    });
  });
});

describe('fetchGameTeams', () => {
  it('returns the league, both teams and the scorer team', async () => {
    const c: Record<string, jest.Mock> = {
      select: jest.fn(() => c),
      eq: jest.fn(() => c),
      is: jest.fn(() => c),
      maybeSingle: jest.fn(async () => ({
        data: {
          league_id: 'L',
          home_team_id: 'h',
          away_team_id: 'a',
          season_id: 's1',
          status: 'forfeited',
          scheduled_at: '2026-03-09T00:00:00+00:00',
          venue: 'Memorial Field',
          forfeit_winner_team_id: 'a',
          season: { archived_at: '2026-06-01T00:00:00+00:00' },
          home: { name: 'Home', kind: 'rostered', abbreviation: 'HOM', primary_color: '#8B1E3F', secondary_color: '#F2C14E' },
          away: { name: 'Away', kind: 'name_only', abbreviation: null, primary_color: null, secondary_color: null },
        },
        error: null,
      })),
    };
    client.from.mockReturnValue(c);

    await expect(fetchGameTeams('g1')).resolves.toEqual({
      leagueId: 'L',
      homeTeamId: 'h',
      awayTeamId: 'a',
      homeName: 'Home',
      awayName: 'Away',
      homeNameOnly: false,
      awayNameOnly: true,
      homeTeam: { name: 'Home', abbreviation: 'HOM', primaryColor: '#8B1E3F', secondaryColor: '#F2C14E' },
      awayTeam: { name: 'Away', abbreviation: null, primaryColor: null, secondaryColor: null },
      seasonId: 's1',
      seasonArchived: true,
      status: 'forfeited',
      scheduledAt: '2026-03-09T00:00:00+00:00',
      venue: 'Memorial Field',
      forfeitWinnerTeamId: 'a',
    });
    expect(c.select).toHaveBeenCalledWith(
      expect.stringContaining('away_team_id, season_id, status, scheduled_at, venue, forfeit_winner_team_id')
    );
    expect(c.select).toHaveBeenCalledWith(
      expect.stringContaining('away:teams!games_away_team_id_fkey(name, kind, abbreviation, primary_color, secondary_color)')
    );
    expect(c.select).toHaveBeenCalledWith(expect.stringContaining('league_id'));
  });
});

/** A query-builder stand-in: every builder method returns itself and awaiting it yields the result. */
function chain(result: { data: unknown; error: { message: string } | null }) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'is', 'maybeSingle', 'order']) {
    builder[method] = jest.fn(() => builder);
  }
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return builder;
}

/**
 * An rpc() stand-in for the scoring calls: awaitable, with the abortSignal() they chain on.
 * Pass a promise that never settles to model a request that hangs.
 */
type RpcBuilder = PromiseLike<unknown> & {
  signal: AbortSignal | null;
  abortSignal: jest.Mock<RpcBuilder, [AbortSignal]>;
};

function rpcBuilder(result: unknown): RpcBuilder {
  const promise = Promise.resolve(result);
  const builder: RpcBuilder = {
    signal: null,
    abortSignal: jest.fn((signal: AbortSignal): RpcBuilder => {
      builder.signal = signal;
      return builder;
    }),
    then: (onFulfilled, onRejected) => promise.then(onFulfilled, onRejected),
  };
  return builder;
}

const FRESH_STATE = {
  status: 'in_progress',
  inning: 1,
  half: 'top',
  outs: 0,
  balls: 0,
  strikes: 0,
  fouls: 0,
  score: { home: 0, away: 0 },
  linescore: [{ inning: 1, half: 'top', runs: 0 }],
  runners: { first: null, second: null, third: null },
  batting_team_id: 'away-team',
  fielding_team_id: 'home-team',
  batter: { player_id: 'a-1', batting_order: 1 },
  on_deck: { player_id: 'a-2', batting_order: 2 },
  in_hole: { player_id: 'a-3', batting_order: 3 },
  pa_open: false,
  pitch_number_in_pa: 0,
  version: 7,
  pitcher: { player_id: 'h-1', pitches: 0 },
  pitch_limit: null,
  rest_rules: [],
  pitcher_change_required: false,
  end_reason: null,
};

describe('fetchGameState', () => {
  it('calls get_game_state and returns the parsed state', async () => {
    client.rpc.mockResolvedValue({ data: FRESH_STATE, error: null });

    await expect(fetchGameState('g1')).resolves.toEqual(FRESH_STATE);
    expect(client.rpc).toHaveBeenCalledWith('get_game_state', { p_game_id: 'g1' });
  });

  it('reports an RPC error and a malformed payload clearly', async () => {
    client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await expect(fetchGameState('g1')).rejects.toThrow('Could not load the game. boom');

    client.rpc.mockResolvedValueOnce({ data: { status: 'in_progress' }, error: null });
    await expect(fetchGameState('g1')).rejects.toThrow('Invalid game state: missing');
  });
});

describe('endGame', () => {
  it('calls end_game and surfaces a server error', async () => {
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: FRESH_STATE, error: null }));
    await expect(endGame('g1', 7)).resolves.toEqual(FRESH_STATE);
    expect(client.rpc).toHaveBeenCalledWith('end_game', { p_game_id: 'g1', p_expected_version: 7 });

    client.rpc.mockReturnValueOnce(
      rpcBuilder({ data: null, error: { code: '55000', message: 'game g1 is final and cannot be ended' } })
    );
    await expect(endGame('g1', 7)).rejects.toThrow("This game isn't being scored right now.");
  });
});

const SUB_BASE = {
  team_id: 't-away',
  player_in_id: 'x',
  player_out_id: null,
  batting_order: 1,
  new_position: null,
  sub_type: 'pinch_hit',
  created_at: '2026-10-16T10:00:00Z',
};

describe('fetchPlayerMap', () => {
  it('resolves starters, substitutes, and the jersey of the team they play for', async () => {
    const tables: Record<string, unknown> = {
      lineup_slots: chain({
        data: [
          {
            team_id: 't-away',
            batting_order: 1,
            fielding_position: 'SS',
            player: { id: 'a-1', first_name: 'Ann', last_name: 'Ace' },
          },
          {
            team_id: 't-home',
            batting_order: 1,
            fielding_position: 'P',
            player: { id: 'h-1', first_name: 'Hal', last_name: 'Home', bats: 'L' },
          },
        ],
        error: null,
      }),
      substitutions: chain({
        data: [
          { ...SUB_BASE, player_in_id: 'a-9', player_out_id: 'a-1' },
          { ...SUB_BASE, player_in_id: 'a-1', player_out_id: null },
        ],
        error: null,
      }),
      players: chain({ data: [{ id: 'a-9', first_name: 'Sub', last_name: 'Stitute', bats: 'R' }], error: null }),
      games: chain({ data: { season_id: 's-game' }, error: null }),
      roster_entries: chain({
        data: [
          { player_id: 'a-1', team_id: 't-away', jersey_number: '7' },
          // Ann also appears on another team's roster; that jersey must not win.
          { player_id: 'a-1', team_id: 't-other', jersey_number: '99' },
          { player_id: 'a-9', team_id: 't-away', jersey_number: null },
          { player_id: 'h-1', team_id: 't-home', jersey_number: '12' },
        ],
        error: null,
      }),
    };
    client.from.mockImplementation((table: string) => tables[table]);

    const map = await fetchPlayerMap('g1');

    expect(map.get('a-1')).toEqual({ name: 'Ann Ace', jersey: '7' });
    // The batting side comes along when the player has one (the Pitch screen draws the batter).
    expect(map.get('h-1')).toEqual({ name: 'Hal Home', jersey: '12', bats: 'L' });
    expect(map.get('a-9')).toEqual({ name: 'Sub Stitute', jersey: null, bats: 'R' });
    // Only the substitute who is not already a starter is fetched.
    expect((tables.players as { in: jest.Mock }).in).toHaveBeenCalledWith('id', ['a-9']);
    // Jerseys come from the game's own season, not another season's entries.
    expect((tables.games as { eq: jest.Mock }).eq).toHaveBeenCalledWith('id', 'g1');
    expect((tables.roster_entries as { eq: jest.Mock }).eq).toHaveBeenCalledWith('season_id', 's-game');
  });

  it('surfaces a query error', async () => {
    client.from.mockImplementation((table: string) =>
      table === 'lineup_slots'
        ? chain({ data: null, error: { message: 'slots boom' } })
        : chain({ data: [], error: null })
    );

    await expect(fetchPlayerMap('g1')).rejects.toThrow('slots boom');
  });
});

describe('fetchPlayerMap, light players', () => {
  it('names placeholders and light players with the display name, jersey included', async () => {
    const tables: Record<string, unknown> = {
      lineup_slots: chain({
        data: [
          { team_id: 't-o', batting_order: 1, fielding_position: null, player: { id: 'o-1', first_name: 'Batter', last_name: '1', light: false, placeholder_slot: 1 } },
          { team_id: 't-o', batting_order: 2, fielding_position: null, player: { id: 'o-2', first_name: 'Jake', last_name: null, light: true, placeholder_slot: null } },
          { team_id: 't-o', batting_order: 3, fielding_position: null, player: { id: 'o-3', first_name: null, last_name: null, light: true, placeholder_slot: null } },
        ],
        error: null,
      }),
      substitutions: chain({ data: [], error: null }),
      players: chain({ data: [], error: null }),
      games: chain({ data: { season_id: 's1' }, error: null }),
      roster_entries: chain({
        data: [
          { player_id: 'o-2', team_id: 't-o', jersey_number: '7' },
          { player_id: 'o-3', team_id: 't-o', jersey_number: '12' },
        ],
        error: null,
      }),
    };
    client.from.mockImplementation((table: string) => tables[table]);

    const map = await fetchPlayerMap('g1');

    expect(map.get('o-1')).toEqual({ name: 'Batter 1', jersey: null, light: true });
    expect(map.get('o-2')).toEqual({ name: 'Jake #7', jersey: '7', light: true });
    expect(map.get('o-3')).toEqual({ name: '#12', jersey: '12', light: true });
  });
});

describe('fetchGameRoster', () => {
  function mockRoster(subs: unknown[]) {
    const tables: Record<string, unknown> = {
      lineup_slots: chain({
        data: [
          {
            team_id: 't-away',
            batting_order: 2,
            fielding_position: 'SS',
            player: { id: 'a-2', first_name: 'Ann', last_name: 'Ace' },
          },
          {
            team_id: 't-home',
            batting_order: 1,
            fielding_position: 'P',
            player: { id: 'h-1', first_name: 'Hal', last_name: 'Home' },
          },
        ],
        error: null,
      }),
      substitutions: chain({ data: subs, error: null }),
      players: chain({
        data: [
          { id: 'a-9', first_name: 'Sub', last_name: 'One' },
          { id: 'a-10', first_name: 'Sub', last_name: 'Two' },
          { id: 'a-11', first_name: 'Run', last_name: 'Ner' },
        ],
        error: null,
      }),
      roster_entries: chain({ data: [], error: null }),
      games: chain({ data: { season_id: 's1' }, error: null }),
    };
    client.from.mockImplementation((table: string) => tables[table]);
  }

  it('maps each player to a team, batting slot, and position, with later substitutions winning', async () => {
    mockRoster([
      // Out of order on purpose: created_at decides which is applied first.
      {
        ...SUB_BASE,
        player_in_id: 'a-10',
        player_out_id: 'a-9',
        batting_order: 2,
        new_position: '3B',
        sub_type: 'defensive',
        created_at: '2026-10-16T11:00:00Z',
      },
      {
        ...SUB_BASE,
        player_in_id: 'a-9',
        player_out_id: 'a-2',
        batting_order: 2,
        sub_type: 'pinch_hit',
        created_at: '2026-10-16T10:00:00Z',
      },
      {
        ...SUB_BASE,
        player_in_id: 'a-11',
        player_out_id: 'a-10',
        batting_order: 2,
        sub_type: 'courtesy_runner',
        created_at: '2026-10-16T12:00:00Z',
      },
    ]);

    const r = await fetchGameRoster('g1');

    expect(r.teamOf.get('a-2')).toBe('t-away');
    expect(r.teamOf.get('a-9')).toBe('t-away');
    expect(r.teamOf.get('a-11')).toBe('t-away');
    expect(r.teamOf.get('h-1')).toBe('t-home');
    expect(r.orderOf.get('a-2')).toBe(2);
    expect(r.orderOf.get('a-9')).toBe(2);
    // A courtesy runner takes no batting slot and no position.
    expect(r.orderOf.has('a-11')).toBe(false);
    expect(r.positionOf.has('a-11')).toBe(false);
    // The pinch hitter inherits SS; the defensive change then puts the next player at 3B.
    expect(r.positionOf.get('a-9')).toBe('SS');
    expect(r.positionOf.get('a-10')).toBe('3B');
    expect(r.positionOf.get('h-1')).toBe('P');
    expect(r.players.get('a-10')).toEqual({ name: 'Sub Two', jersey: null });
  });

  it('lists the players who re-entered, and keeps them in their own slot', async () => {
    mockRoster([
      {
        ...SUB_BASE,
        player_in_id: 'a-9',
        player_out_id: 'a-2',
        batting_order: 2,
        sub_type: 'pinch_hit',
        created_at: '2026-10-16T10:00:00Z',
      },
      {
        ...SUB_BASE,
        player_in_id: 'a-2',
        player_out_id: 'a-9',
        batting_order: 2,
        new_position: 'SS',
        sub_type: 're_entry',
        created_at: '2026-10-16T11:00:00Z',
      },
    ]);

    const r = await fetchGameRoster('g1');

    expect([...r.reEntered]).toEqual(['a-2']);
    expect(r.orderOf.get('a-2')).toBe(2);
    expect(r.positionOf.get('a-2')).toBe('SS');
  });

  it('has nobody re-entered when there was no re-entry', async () => {
    mockRoster([]);
    expect((await fetchGameRoster('g1')).reEntered.size).toBe(0);
  });

  it('reads only substitutions whose event has not been undone', async () => {
    mockRoster([]);
    const subs = client.from.getMockImplementation()!('substitutions') as {
      select: jest.Mock;
      is: jest.Mock;
    };

    await fetchGameRoster('g1');

    // An inner join to the substitution's event, filtered to live events.
    expect(subs.select.mock.calls[0][0]).toContain(
      'event:game_events!substitutions_event_id_game_id_fkey!inner(undone_at)'
    );
    expect(subs.is).toHaveBeenCalledWith('event.undone_at', null);
  });
});

describe('fetchCurrentPitcher', () => {
  it('reads the open pitching appearance of the team in the game', async () => {
    const builder = chain({ data: { pitcher_id: 'h-1' }, error: null });
    client.from.mockReturnValue(builder);

    await expect(fetchCurrentPitcher('g1', 't-home')).resolves.toBe('h-1');
    expect(client.from).toHaveBeenCalledWith('pitching_appearances');
    const b = builder as Record<string, jest.Mock>;
    expect(b.eq).toHaveBeenCalledWith('game_id', 'g1');
    expect(b.eq).toHaveBeenCalledWith('team_id', 't-home');
    expect(b.is).toHaveBeenCalledWith('exited_event_id', null);
    expect(b.maybeSingle).toHaveBeenCalled();
  });

  it('returns null when nobody is pitching and surfaces a query error', async () => {
    client.from.mockReturnValueOnce(chain({ data: null, error: null }));
    await expect(fetchCurrentPitcher('g1', 't')).resolves.toBeNull();

    client.from.mockReturnValueOnce(chain({ data: null, error: { message: 'boom' } }));
    await expect(fetchCurrentPitcher('g1', 't')).rejects.toThrow(
      'Could not load the current pitcher. boom'
    );
  });

  it('keys under the lineup so substitutions and undo refresh it', () => {
    expect(currentPitcherKey('g1', 't')).toEqual(['lineup', 'g1', 't', 'pitcher']);
  });
});

describe('pitcher rest', () => {
  it('fetchPitcherRest reads game_pitcher_rest into a map of player to eligible date', async () => {
    client.rpc.mockResolvedValueOnce({
      data: [
        { team_id: 't1', player_id: 'p1', eligible_on: '2026-10-30' },
        { team_id: 't2', player_id: 'p2', eligible_on: '2026-11-02' },
      ],
      error: null,
    });

    const rest = await fetchPitcherRest('g1');

    expect(client.rpc).toHaveBeenCalledWith('game_pitcher_rest', { p_game_id: 'g1' });
    expect(rest.get('p1')).toBe('2026-10-30');
    expect(rest.get('p2')).toBe('2026-11-02');
    expect(rest.size).toBe(2);
  });

  it('fetchPitcherRest surfaces an error', async () => {
    client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await expect(fetchPitcherRest('g1')).rejects.toThrow('Could not load pitcher rest. boom');
  });

  it('fetchRestOverrides reads the override rows of the game, oldest first', async () => {
    const builder = chain({
      data: [{ pitcher_id: 'p1', reason: 'Short bench', created_at: '2026-10-26T18:00:00Z' }],
      error: null,
    });
    client.from.mockReturnValue(builder);

    await expect(fetchRestOverrides('g1')).resolves.toEqual([
      { pitcherId: 'p1', reason: 'Short bench', createdAt: '2026-10-26T18:00:00Z' },
    ]);
    expect(client.from).toHaveBeenCalledWith('pitcher_rest_overrides');
    const b = builder as Record<string, jest.Mock>;
    expect(b.eq).toHaveBeenCalledWith('game_id', 'g1');
    expect(b.order).toHaveBeenCalledWith('created_at', { ascending: true });
  });

  it('fetchRestOverrides surfaces an error', async () => {
    client.from.mockReturnValueOnce(chain({ data: null, error: { message: 'boom' } }));
    await expect(fetchRestOverrides('g1')).rejects.toThrow('Could not load rest overrides. boom');
  });

  it('keys by game under their own names', () => {
    expect(pitcherRestKey('g1')).toEqual(['pitcher-rest', 'g1']);
    expect(restOverridesKey('g1')).toEqual(['rest-overrides', 'g1']);
  });
});

describe('fetchBoxScoreStats', () => {
  it('reads both stat views for the game', async () => {
    const batting = chain({
      data: [{ player_id: 'a-1', ab: 3, h: 1, rbi: 0, bb: 0, k: 1, sb: 1, cs: 0 }],
      error: null,
    });
    const pitching = chain({ data: [{ player_id: 'h-1', outs_recorded: 4 }], error: null });
    client.from.mockImplementation((table: string) =>
      table === 'v_batting_stats' ? batting : pitching
    );

    const stats = await fetchBoxScoreStats('g1');

    expect(stats.batting).toHaveLength(1);
    expect(stats.pitching).toHaveLength(1);
    // The baserunning columns come with the rest.
    expect((batting as { select: jest.Mock }).select).toHaveBeenCalledWith(
      'player_id, ab, h, rbi, bb, k, sb, cs'
    );
    expect((pitching as { select: jest.Mock }).select).toHaveBeenCalledWith(
      'player_id, outs_recorded, h, r, er, bb, k, pitches, wp, bk'
    );
    expect((batting as { eq: jest.Mock }).eq).toHaveBeenCalledWith('game_id', 'g1');
    expect((pitching as { eq: jest.Mock }).eq).toHaveBeenCalledWith('game_id', 'g1');
  });

  it('surfaces a query error', async () => {
    client.from.mockImplementation((table: string) =>
      table === 'v_batting_stats'
        ? chain({ data: null, error: { message: 'stats boom' } })
        : chain({ data: [], error: null })
    );

    await expect(fetchBoxScoreStats('g1')).rejects.toThrow(
      'Could not load batting stats. stats boom'
    );
  });
});

describe('substitutions', () => {
  it('fetchLineup calls _lineup for the team and sorts by batting order', async () => {
    client.rpc.mockResolvedValueOnce({
      data: [
        { batting_order: 3, player_id: 'c' },
        { batting_order: 1, player_id: 'a' },
        { batting_order: 2, player_id: 'b' },
      ],
      error: null,
    });

    const lineup = await fetchLineup('g1', 't1');

    expect(client.rpc).toHaveBeenCalledWith('_lineup', { p_game_id: 'g1', p_team_id: 't1' });
    expect(lineup.map((e) => e.player_id)).toEqual(['a', 'b', 'c']);
  });

  it('substitute sends every argument, with a null position when unset, and returns the parsed state', async () => {
    client.rpc.mockImplementation(() => rpcBuilder({ data: FRESH_STATE, error: null }));

    await expect(
      substitute('g1', {
        teamId: 't1',
        playerOut: 'p-out',
        playerIn: 'p-in',
        subType: 'pinch_hit',
        newPosition: null,
      }, 7)
    ).resolves.toEqual(FRESH_STATE);
    expect(client.rpc).toHaveBeenLastCalledWith('substitute', {
      p_expected_version: 7,
      p_game_id: 'g1',
      p_team_id: 't1',
      p_player_out: 'p-out',
      p_player_in: 'p-in',
      p_sub_type: 'pinch_hit',
      p_new_position: null,
    });

    await substitute('g1', {
      teamId: 't1',
      playerOut: 'p-out',
      playerIn: 'p-in',
      subType: 'defensive',
      newPosition: 'SS',
    }, 7);
    expect(client.rpc).toHaveBeenLastCalledWith(
      'substitute',
      expect.objectContaining({ p_sub_type: 'defensive', p_new_position: 'SS' })
    );
  });

  it('substitute turns known server errors into plain sentences and rejects a malformed payload', async () => {
    const sub = {
      teamId: 't1',
      playerOut: 'p-out',
      playerIn: 'p-in',
      subType: 'pitching_change',
      newPosition: 'P',
    } as const;
    client.rpc.mockReturnValueOnce(rpcBuilder({
      data: null,
      error: { code: '22023', message: 'player x is already in the lineup' },
    }));
    await expect(substitute('g1', sub, 7)).rejects.toThrow('That player is already in the lineup.');

    client.rpc.mockReturnValueOnce(rpcBuilder({
      data: null,
      error: { code: '55000', message: 'game g1 is final and is not being scored' },
    }));
    await expect(substitute('g1', sub, 7)).rejects.toThrow('not in progress');

    client.rpc.mockReturnValueOnce(rpcBuilder({
      data: null,
      error: { code: 'XX000', message: 'odd failure' },
    }));
    await expect(substitute('g1', sub, 7)).rejects.toThrow(
      'Something went wrong. Check the count before trying again.'
    );

    client.rpc.mockReturnValueOnce(rpcBuilder({ data: { status: 'in_progress' }, error: null }));
    await expect(substitute('g1', sub, 7)).rejects.toThrow('Invalid game state');
  });
});

describe('scoring RPCs', () => {
  const STATE_AFTER = { ...FRESH_STATE, balls: 1, pa_open: true, pitch_number_in_pa: 1 };

  it('recordPitch sends null zone params when no location was chosen and returns the parsed state', async () => {
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: STATE_AFTER, error: null }));

    await expect(recordPitch('g1', 'ball', null, 7)).resolves.toEqual(STATE_AFTER);
    expect(client.rpc).toHaveBeenCalledWith('record_pitch', {
      p_game_id: 'g1',
      p_outcome: 'ball',
      p_zone_x: null,
      p_zone_y: null,
      p_expected_version: 7,
    });
  });

  it('recordPitch passes the zone as given, including values outside 0..1', async () => {
    client.rpc.mockImplementation(() => rpcBuilder({ data: STATE_AFTER, error: null }));

    await recordPitch('g1', 'swinging_strike', { zone_x: 1.2, zone_y: 0.5 }, 7);
    expect(client.rpc).toHaveBeenLastCalledWith('record_pitch', {
      p_game_id: 'g1',
      p_outcome: 'swinging_strike',
      p_zone_x: 1.2,
      p_zone_y: 0.5,
      p_expected_version: 7,
    });

    await recordPitch('g1', 'foul_tip', { zone_x: -0.5, zone_y: 1.5 }, 7);
    expect(client.rpc).toHaveBeenLastCalledWith('record_pitch', {
      p_game_id: 'g1',
      p_outcome: 'foul_tip',
      p_zone_x: -0.5,
      p_zone_y: 1.5,
      p_expected_version: 7,
    });
  });

  it('recordPitch surfaces a server error and a malformed payload', async () => {
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: null, error: { message: 'no open game' } }));
    await expect(recordPitch('g1', 'ball', null, 7)).rejects.toThrow(
      "Couldn't reach the server. Check the count before trying again."
    );

    client.rpc.mockReturnValueOnce(rpcBuilder({ data: { status: 'in_progress' }, error: null }));
    await expect(recordPitch('g1', 'ball', null, 7)).rejects.toThrow('Invalid game state');
  });

  it('recordFreeBase sends the kind and the zone (null when absent)', async () => {
    client.rpc.mockImplementation(() => rpcBuilder({ data: STATE_AFTER, error: null }));

    await recordFreeBase('g1', 'intentional_walk', null, 7);
    expect(client.rpc).toHaveBeenLastCalledWith('record_free_base', {
      p_game_id: 'g1',
      p_kind: 'intentional_walk',
      p_zone_x: null,
      p_zone_y: null,
      p_expected_version: 7,
    });

    await recordFreeBase('g1', 'hbp', { zone_x: 0.1, zone_y: 0.9 }, 7);
    expect(client.rpc).toHaveBeenLastCalledWith('record_free_base', {
      p_game_id: 'g1',
      p_kind: 'hbp',
      p_zone_x: 0.1,
      p_zone_y: 0.9,
      p_expected_version: 7,
    });
  });

  it('recordRunnerEvent sends the kind, the moves and the version, and returns the parsed state', async () => {
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: STATE_AFTER, error: null }));
    const moves = [
      { runner_id: 'r3', from_base: 3 as const, to_base: 4 as const, is_out: false },
      { runner_id: 'r1', from_base: 1 as const, to_base: null, is_out: true },
    ];

    await expect(recordRunnerEvent('g1', 'wild_pitch', moves, 7)).resolves.toEqual(STATE_AFTER);
    expect(client.rpc).toHaveBeenCalledWith('record_runner_event', {
      p_game_id: 'g1',
      p_kind: 'wild_pitch',
      p_advances: moves,
      p_fielding: null,
      p_expected_version: 7,
    });
  });

  it('recordRunnerEvent turns a refusal into plain words and rejects a malformed payload', async () => {
    client.rpc.mockReturnValueOnce(
      rpcBuilder({ data: null, error: { code: '22023', message: 'runner r is not on base 2' } })
    );
    await expect(recordRunnerEvent('g1', 'balk', [], 7)).rejects.toThrow(
      "That play isn't possible from the current situation. Check the runners and try again."
    );
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: null, error: { message: 'boom' } }));
    await expect(recordRunnerEvent('g1', 'balk', [], 7)).rejects.toThrow(
      "Couldn't reach the server. Check the count before trying again."
    );
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: { status: 'in_progress' }, error: null }));
    await expect(recordRunnerEvent('g1', 'balk', [], 7)).rejects.toThrow('Invalid game state');
  });

  it('undoLast calls undo_last and returns the parsed state', async () => {
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: FRESH_STATE, error: null }));
    await expect(undoLast('g1', 7)).resolves.toEqual(FRESH_STATE);
    expect(client.rpc).toHaveBeenCalledWith('undo_last', { p_game_id: 'g1', p_expected_version: 7 });

    client.rpc.mockReturnValueOnce(rpcBuilder({ data: null, error: { message: 'nothing to undo' } }));
    await expect(undoLast('g1', 7)).rejects.toThrow("Couldn't reach the server. Check the count before trying again.");
  });
});

describe('recordBallInPlay', () => {
  const STATE_AFTER = { ...FRESH_STATE, outs: 1, pa_open: false };
  const ADVANCES = [
    { runner_id: 'b', from_base: 0, to_base: 1, is_out: false, advance_reason: 'hit' },
    { runner_id: 'r1', from_base: 1, to_base: 3, is_out: false, advance_reason: 'hit' },
  ] as const;

  it('calls record_ball_in_play with every argument and returns the parsed state', async () => {
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: STATE_AFTER, error: null }));

    await expect(
      recordBallInPlay('g1', {
        result: 'single',
        battedBallType: 'line',
        zone: { zone_x: 0.4, zone_y: 0.6 },
        landing: { landing_x: 0.25, landing_y: 0.75 },
        advances: [...ADVANCES],
        rbi: 0,
      }, 7)
    ).resolves.toEqual(STATE_AFTER);

    expect(client.rpc).toHaveBeenCalledWith('record_ball_in_play', {
      p_game_id: 'g1',
      p_result: 'single',
      p_batted_ball_type: 'line',
      p_zone_x: 0.4,
      p_zone_y: 0.6,
      p_landing_x: 0.25,
      p_landing_y: 0.75,
      p_advances: ADVANCES,
      p_rbi: 0,
      p_fielding: null,
      p_expected_version: 7,
    });
  });

  it('sends the fielding credits with a ball in play and a runner event', async () => {
    const fielding = [
      { position: 6, credit: 'assist' as const },
      { position: 3, credit: 'putout' as const },
    ];
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: STATE_AFTER, error: null }));
    await recordBallInPlay('g1', { result: 'groundout', battedBallType: 'ground', zone: null, landing: null, advances: [], rbi: 0, fielding }, 7);
    expect(client.rpc).toHaveBeenLastCalledWith('record_ball_in_play', expect.objectContaining({ p_fielding: fielding }));

    client.rpc.mockReturnValueOnce(rpcBuilder({ data: STATE_AFTER, error: null }));
    await recordRunnerEvent('g1', 'caught_stealing', [], 7, [{ position: 2, credit: 'assist' }]);
    expect(client.rpc).toHaveBeenLastCalledWith('record_runner_event', expect.objectContaining({ p_fielding: [{ position: 2, credit: 'assist' }] }));
  });

  it('sends nulls when the pitch zone or the landing spot is absent, and keeps the ball type', async () => {
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: STATE_AFTER, error: null }));

    await recordBallInPlay('g1', {
      result: 'flyout',
      battedBallType: 'fly',
      zone: null,
      landing: null,
      advances: [],
      rbi: 1,
    }, 7);

    expect(client.rpc).toHaveBeenLastCalledWith('record_ball_in_play', {
      p_game_id: 'g1',
      p_result: 'flyout',
      p_batted_ball_type: 'fly',
      p_zone_x: null,
      p_zone_y: null,
      p_landing_x: null,
      p_landing_y: null,
      p_advances: [],
      p_rbi: 1,
      p_fielding: null,
      p_expected_version: 7,
    });
  });

  it('passes pitch zone values outside 0..1 through unclamped', async () => {
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: STATE_AFTER, error: null }));

    await recordBallInPlay('g1', {
      result: 'groundout',
      battedBallType: 'ground',
      zone: { zone_x: 1.2, zone_y: -0.3 },
      landing: null,
      advances: [],
      rbi: 0,
    }, 7);

    expect(client.rpc).toHaveBeenLastCalledWith(
      'record_ball_in_play',
      expect.objectContaining({ p_zone_x: 1.2, p_zone_y: -0.3 })
    );
  });

  it('surfaces a server error and a malformed payload', async () => {
    const args: BallInPlayArgs = {
      result: 'single',
      battedBallType: 'ground',
      zone: null,
      landing: null,
      advances: [],
      rbi: 0,
    };
    client.rpc.mockReturnValueOnce(rpcBuilder({ data: null, error: { message: 'two runners cannot be on base 2' } }));
    await expect(recordBallInPlay('g1', args, 7)).rejects.toThrow(
      "Couldn't reach the server. Check the count before trying again."
    );

    client.rpc.mockReturnValueOnce(rpcBuilder({ data: { status: 'in_progress' }, error: null }));
    await expect(recordBallInPlay('g1', args, 7)).rejects.toThrow('Invalid game state');
  });
});

describe('scoring timeout', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('useSubstitute times out and refetches the game state before it settles', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
    });
    const wrapper = ({ children }: PropsWithChildren) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const NEWER = { ...FRESH_STATE, version: 8 };
    let stateCalls = 0;
    client.rpc.mockImplementation((name: string) => {
      if (name === 'substitute') return rpcBuilder(new Promise(() => {}));
      stateCalls += 1;
      return rpcBuilder({ data: stateCalls === 1 ? FRESH_STATE : NEWER, error: null });
    });

    const { result } = await renderHook(
      () => ({ state: useGameState('g1'), sub: useSubstitute('g1') }),
      { wrapper }
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(result.current.state.data).toEqual(FRESH_STATE);

    let failure: unknown = null;
    await act(async () => {
      result.current.sub
        .mutateAsync({
          sub: { teamId: 't', playerOut: 'a', playerIn: 'b', subType: 'pinch_hit', newPosition: null },
          expectedVersion: 7,
        })
        .catch((e: unknown) => {
          failure = e;
        });
      await jest.advanceTimersByTimeAsync(SCORING_TIMEOUT_MS);
    });
    expect(failure).toBeInstanceOf(ScoringTimeoutError);
    expect(stateCalls).toBe(2);
    expect(queryClient.getQueryData(gameStateKey('g1'))).toEqual(NEWER);
    queryClient.clear();
  });

  it('gives up on a hung scoring call after the timeout and aborts the request', async () => {
    const hung = rpcBuilder(new Promise(() => {}));
    client.rpc.mockReturnValueOnce(hung);

    let settled = false;
    const call = recordPitch('g1', 'ball', null, 7).finally(() => {
      settled = true;
    });
    const outcome = call.then(
      () => null,
      (e: unknown) => e
    );

    await jest.advanceTimersByTimeAsync(SCORING_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    expect(hung.signal?.aborted).toBe(false);

    await jest.advanceTimersByTimeAsync(1);
    const error = await outcome;
    expect(error).toBeInstanceOf(ScoringTimeoutError);
    expect((error as Error).message).toBe('That took too long. Check the count before trying again.');
    expect(hung.signal?.aborted).toBe(true);
  });

  it('applies to every scoring write', async () => {
    for (const run of [
      () => recordFreeBase('g1', 'hbp', null, 7),
      () => undoLast('g1', 7),
      () => recordRunnerEvent('g1', 'balk', [], 7),
      () =>
        recordBallInPlay('g1', {
          result: 'single',
          battedBallType: 'line',
          zone: null,
          landing: null,
          advances: [],
          rbi: 0,
        }, 7),
    ]) {
      client.rpc.mockReturnValueOnce(rpcBuilder(new Promise(() => {})));
      const outcome = run().then(
        () => null,
        (e: unknown) => e
      );
      await jest.advanceTimersByTimeAsync(SCORING_TIMEOUT_MS);
      expect(await outcome).toBeInstanceOf(ScoringTimeoutError);
    }
  });
});

describe('stale and refused writes', () => {
  it('maps a 40001 to the changed-elsewhere text on every write', async () => {
    const stale = { code: '40001', message: 'game state changed' };
    for (const run of [
      () => recordPitch('g1', 'ball', null, 7),
      () => recordFreeBase('g1', 'hbp', null, 7),
      () => undoLast('g1', 7),
      () => recordRunnerEvent('g1', 'balk', [], 7),
      () => endGame('g1', 7),
      () => substitute('g1', { teamId: 't', playerOut: 'a', playerIn: 'b', subType: 'pinch_hit', newPosition: null }, 7),
      () => recordBallInPlay('g1', { result: 'single', battedBallType: 'line', zone: null, landing: null, advances: [], rbi: 0 }, 7),
    ]) {
      client.rpc.mockReturnValueOnce(rpcBuilder({ data: null, error: stale }));
      await expect(run()).rejects.toThrow(STALE_STATE_MESSAGE);
    }
  });

  it('shows the pitch-limit and rest refusals in plain words, never the server text', async () => {
    client.rpc.mockReturnValueOnce(
      rpcBuilder({ data: null, error: { code: '55000', message: 'pitcher p has pitch limit reached (95)' } })
    );
    await expect(recordPitch('g1', 'ball', null, 7)).rejects.toThrow(
      'Pitch limit reached. Make a pitching change before the next batter.'
    );
    client.rpc.mockReturnValueOnce(
      rpcBuilder({ data: null, error: { code: '55000', message: 'pitcher p must rest 2 more days' } })
    );
    await expect(
      substitute('g1', { teamId: 't', playerOut: 'a', playerIn: 'b', subType: 'pitching_change', newPosition: 'P' }, 7)
    ).rejects.toThrow('That pitcher must rest today. Only owners can override.');
  });
});

describe('scoring mutations', () => {
  let queryClient: QueryClient;
  function Wrapper({ children }: PropsWithChildren) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  }

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
        mutations: { retry: false, gcTime: Infinity },
      },
    });
  });
  afterEach(() => queryClient.clear());

  it('refetches the game state before a failed write settles, so the screen shows the truth', async () => {
    const SERVER_STATE = { ...FRESH_STATE, balls: 1, pa_open: true, pitch_number_in_pa: 1 };
    let releaseRefetch: () => void = () => {};
    let stateCalls = 0;
    client.rpc.mockImplementation((name: string) => {
      if (name === 'record_pitch') {
        // The write reached the server, but the answer was lost.
        return rpcBuilder({ data: null, error: { message: 'FetchError: Network request failed' } });
      }
      stateCalls += 1;
      if (stateCalls === 1) return rpcBuilder({ data: FRESH_STATE, error: null });
      return rpcBuilder(
        new Promise((resolve) => {
          releaseRefetch = () => resolve({ data: SERVER_STATE, error: null });
        })
      );
    });

    const { result } = await renderHook(
      () => ({ state: useGameState('g1'), pitch: useRecordPitch('g1') }),
      { wrapper: Wrapper }
    );
    await waitFor(() => expect(result.current.state.data).toEqual(FRESH_STATE));

    let settled = false;
    let failure: unknown = null;
    await act(async () => {
      result.current.pitch
        .mutateAsync({ outcome: 'ball', zone: null, expectedVersion: 7 })
        .catch((e: unknown) => {
          failure = e;
        })
        .finally(() => {
          settled = true;
        });
    });

    await waitFor(() => expect(stateCalls).toBe(2));
    // Still locked: the refetch has not come back yet.
    expect(settled).toBe(false);
    await waitFor(() => expect(result.current.pitch.isPending).toBe(true));

    await act(async () => releaseRefetch());
    await waitFor(() => expect(settled).toBe(true));
    expect((failure as Error).message).toBe(
      "Couldn't reach the server. Check the count before trying again."
    );
    expect(queryClient.getQueryData(gameStateKey('g1'))).toEqual(SERVER_STATE);
    await waitFor(() => expect(result.current.pitch.isPending).toBe(false));
  });

  it('a 40001 refetches the game and the write rejects with the changed-elsewhere text', async () => {
    const NEWER = { ...FRESH_STATE, version: 8, balls: 1, pa_open: true, pitch_number_in_pa: 1 };
    let stateCalls = 0;
    client.rpc.mockImplementation((name: string) => {
      if (name === 'record_pitch') {
        return rpcBuilder({ data: null, error: { code: '40001', message: 'game state changed' } });
      }
      stateCalls += 1;
      return rpcBuilder({ data: stateCalls === 1 ? FRESH_STATE : NEWER, error: null });
    });

    const { result } = await renderHook(
      () => ({ state: useGameState('g1'), pitch: useRecordPitch('g1') }),
      { wrapper: Wrapper }
    );
    await waitFor(() => expect(result.current.state.data).toEqual(FRESH_STATE));

    let failure: unknown = null;
    await act(async () => {
      await result.current.pitch
        .mutateAsync({ outcome: 'ball', zone: null, expectedVersion: 7 })
        .catch((e: unknown) => {
          failure = e;
        });
      await flushNotifications();
    });
    expect((failure as Error).message).toBe(STALE_STATE_MESSAGE);
    expect(client.rpc).toHaveBeenCalledWith(
      'record_pitch',
      expect.objectContaining({ p_expected_version: 7 })
    );
    expect(queryClient.getQueryData(gameStateKey('g1'))).toEqual(NEWER);
  });

  it('a runner event puts the new state in the cache and refreshes the box score', async () => {
    const AFTER = { ...FRESH_STATE, version: 8, outs: 1 };
    client.rpc.mockImplementation(() => rpcBuilder({ data: AFTER, error: null }));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useRecordRunnerEvent('g1'), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ kind: 'balk', moves: [], expectedVersion: 7 });
      await flushNotifications();
    });

    expect(client.rpc).toHaveBeenCalledWith(
      'record_runner_event',
      expect.objectContaining({ p_kind: 'balk', p_expected_version: 7 })
    );
    expect(queryClient.getQueryData(gameStateKey('g1'))).toEqual(AFTER);
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(
      expect.arrayContaining([gameStateKey('g1'), boxScoreKey('g1'), playByPlayKey('g1'), ['game-totals']])
    );
    // Play in a live game moves only the score: no standings or stats refetch per pitch.
    expect(keys).not.toContainEqual(['standings']);
    expect(keys).not.toContainEqual(['season-batting']);
    expect(keys).not.toContainEqual(['pitcher-eligibility']);
  });

  it('ending a game refreshes game totals, standings and stats', async () => {
    client.rpc.mockImplementation(() => rpcBuilder({ data: FRESH_STATE, error: null }));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useEndGame('g1'), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ expectedVersion: 7 });
      await flushNotifications();
    });

    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(
      expect.arrayContaining([
        ['game-totals'],
        ['standings'],
        ['season-batting'],
        ['season-pitching'],
        ['team-season-stats'],
        ['player-game-log'],
      ])
    );
  });

  it('substitute sends the rest override reason only when one is given', async () => {
    client.rpc.mockImplementation(() => rpcBuilder({ data: FRESH_STATE, error: null }));
    const base = { teamId: 't1', playerOut: 'p-out', playerIn: 'p-in', subType: 'pitching_change' as const, newPosition: 'P' };

    await substitute('g1', { ...base, restOverrideReason: 'Short bench' }, 7);
    expect(client.rpc).toHaveBeenLastCalledWith(
      'substitute',
      expect.objectContaining({ p_rest_override_reason: 'Short bench' })
    );

    await substitute('g1', base, 7);
    const args = client.rpc.mock.calls[client.rpc.mock.calls.length - 1][1] as Record<string, unknown>;
    expect(args).not.toHaveProperty('p_rest_override_reason');
  });

  it('a substitution and an undo refresh who must rest and the recorded overrides', async () => {
    client.rpc.mockImplementation(() => rpcBuilder({ data: FRESH_STATE, error: null }));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const sub = await renderHook(() => useSubstitute('g1'), { wrapper: Wrapper });
    const undo = await renderHook(() => useUndoLast('g1'), { wrapper: Wrapper });
    await act(async () => {
      await sub.result.current.mutateAsync({
        sub: { teamId: 't', playerOut: 'a', playerIn: 'b', subType: 'pinch_hit', newPosition: null },
        expectedVersion: 7,
      });
      await undo.result.current.mutateAsync({ expectedVersion: 8 });
      await flushNotifications();
    });

    const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));
    expect(keys.filter((k) => k === JSON.stringify(pitcherRestKey('g1')))).toHaveLength(2);
    expect(keys.filter((k) => k === JSON.stringify(restOverridesKey('g1')))).toHaveLength(2);
  });

  it('a failed substitution refreshes the lineups and the game roster as well as the game', async () => {
    client.rpc.mockImplementation((name: string) =>
      name === 'substitute'
        ? rpcBuilder({ data: null, error: { code: '40001', message: 'game state changed' } })
        : rpcBuilder({ data: FRESH_STATE, error: null })
    );
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useSubstitute('g1'), { wrapper: Wrapper });
    await act(async () => {
      await result.current
        .mutateAsync({
          sub: { teamId: 't', playerOut: 'a', playerIn: 'b', subType: 'pinch_hit', newPosition: null },
          expectedVersion: 7,
        })
        .catch(() => undefined);
      await flushNotifications();
    });

    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([['lineup', 'g1'], gamePlayersKey('g1')]));
  });

  it('undo refreshes the lineups, the game roster and the box score', async () => {
    client.rpc.mockImplementation(() => rpcBuilder({ data: FRESH_STATE, error: null }));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useUndoLast('g1'), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ expectedVersion: 7 });
      await flushNotifications();
    });

    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(
      expect.arrayContaining([
        gameStateKey('g1'),
        ['lineup', 'g1'],
        gamePlayersKey('g1'),
        boxScoreKey('g1'),
      ])
    );
    expect(queryClient.getQueryData(gameStateKey('g1'))).toEqual(FRESH_STATE);
  });
});

describe('naming slots of a name-only side', () => {
  beforeEach(() => client.rpc.mockReset());

  it('sends the slot, the version and only what was given', async () => {
    client.rpc.mockReturnValue(rpcBuilder({ data: 'p1', error: null }));
    await expect(
      nameLineupSlot('g1', { teamId: 't1', slot: 3, expectedVersion: 9, jersey: '7' })
    ).resolves.toBe('p1');
    expect(client.rpc).toHaveBeenCalledWith(
      'name_lineup_slot',
      expect.objectContaining({
        p_game_id: 'g1',
        p_team_id: 't1',
        p_slot: 3,
        p_expected_version: 9,
        p_jersey: '7',
        p_player_id: undefined,
        p_first_name: undefined,
      })
    );
  });

  it('reads a stale version (40001) as the shared out-of-date message', async () => {
    client.rpc.mockReturnValue(rpcBuilder({ data: null, error: { code: '40001', message: 'stale' } }));
    await expect(
      nameLineupSlot('g1', { teamId: 't1', slot: 3, expectedVersion: 1, playerId: 'p1' })
    ).rejects.toThrow(STALE_STATE_MESSAGE);
  });

  it('adds a batter with the version', async () => {
    client.rpc.mockReturnValue(rpcBuilder({ data: 10, error: null }));
    await expect(addLineupSlot('g1', { teamId: 't1', expectedVersion: 9 })).resolves.toBe(10);
    expect(client.rpc).toHaveBeenCalledWith('add_lineup_slot', {
      p_game_id: 'g1',
      p_team_id: 't1',
      p_expected_version: 9,
    });
  });

  it('maps the light roster rows', async () => {
    client.rpc.mockResolvedValue({
      data: [{ player_id: 'p1', first_name: 'Jake', last_name: null, jersey_number: '7', last_seen: '2026-10-01' }],
      error: null,
    });
    await expect(fetchLightRoster('t1')).resolves.toEqual([
      { playerId: 'p1', firstName: 'Jake', lastName: null, jersey: '7', lastSeen: '2026-10-01' },
    ]);
  });
});
