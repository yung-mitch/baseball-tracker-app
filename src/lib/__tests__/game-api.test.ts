import {
  type BallInPlayArgs,
  createGameAndStart,
  endGame,
  fetchBoxScoreStats,
  fetchGameRoster,
  fetchGameState,
  fetchLineup,
  fetchPlayerMap,
  recordBallInPlay,
  recordFreeBase,
  recordPitch,
  substitute,
  undoLast,
} from '@/lib/game-api';
import type { LineupSlot } from '@/lib/lineup';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: jest.fn() },
    from: jest.fn(),
    rpc: jest.fn(),
  },
}));

const client = supabase as unknown as {
  auth: { getSession: jest.Mock };
  from: jest.Mock;
  rpc: jest.Mock;
};

const POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];

function lineup(prefix: string): LineupSlot[] {
  return POSITIONS.map((fielding_position, i) => ({
    batting_order: i + 1,
    player_id: `${prefix}-${i + 1}`,
    fielding_position,
  }));
}

const DRAFT = {
  homeTeamId: 'home-team',
  awayTeamId: 'away-team',
  homeLineup: lineup('h'),
  awayLineup: lineup('a'),
};

type Result = { error: { message: string } | null };
const OK: Result = { error: null };

/** Records every call in order and lets each table operation resolve with a chosen result. */
function setup(
  results: {
    gamesInsert?: Result;
    slotsInsert?: Result;
    slotsDelete?: Result;
    gamesUpdate?: Result;
    rpc?: { data: unknown; error: { message: string } | null };
  } = {}
) {
  const calls: string[] = [];
  const gamesInsert = jest.fn(async () => {
    calls.push('games.insert');
    return results.gamesInsert ?? OK;
  });
  const slotsInsert = jest.fn(async () => {
    calls.push('lineup_slots.insert');
    return results.slotsInsert ?? OK;
  });
  const slotsDeleteEq = jest.fn(async () => {
    calls.push('lineup_slots.delete');
    return results.slotsDelete ?? OK;
  });
  const gamesUpdateEq = jest.fn(async () => {
    calls.push('games.update');
    return results.gamesUpdate ?? OK;
  });
  const slotsDelete = jest.fn(() => ({ eq: slotsDeleteEq }));
  const gamesUpdate = jest.fn(() => ({ eq: gamesUpdateEq }));

  client.from.mockImplementation((table: string) =>
    table === 'games'
      ? { insert: gamesInsert, update: gamesUpdate }
      : { insert: slotsInsert, delete: slotsDelete }
  );
  client.rpc.mockImplementation(async () => {
    calls.push('rpc.start_game');
    return results.rpc ?? { data: {}, error: null };
  });
  return { calls, gamesInsert, slotsInsert, slotsDelete, slotsDeleteEq, gamesUpdate, gamesUpdateEq };
}

beforeEach(() => {
  jest.resetAllMocks();
  client.auth.getSession.mockResolvedValue({
    data: { session: { user: { id: 'user-1' } } },
    error: null,
  });
});

describe('createGameAndStart', () => {
  it('inserts the game, then the lineup slots, then calls start_game, and returns the game id', async () => {
    const t = setup();

    const id = await createGameAndStart(DRAFT);

    expect(t.calls).toEqual(['games.insert', 'lineup_slots.insert', 'rpc.start_game']);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    expect(t.gamesInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id,
        owner_id: 'user-1',
        home_team_id: 'home-team',
        away_team_id: 'away-team',
        ruleset_snapshot: {},
        scheduled_at: expect.any(String),
      })
    );
    expect(client.rpc).toHaveBeenCalledWith('start_game', { p_game_id: id });
  });

  it('inserts every slot for both teams in one call with owner and game ids', async () => {
    const t = setup();

    const id = await createGameAndStart(DRAFT);

    expect(t.slotsInsert).toHaveBeenCalledTimes(1);
    const rows = (t.slotsInsert.mock.calls as unknown[][])[0][0] as Record<string, unknown>[];
    expect(rows).toHaveLength(18);
    expect(rows.every((r) => r.owner_id === 'user-1' && r.game_id === id)).toBe(true);
    expect(rows.filter((r) => r.team_id === 'home-team')).toHaveLength(9);
    expect(rows.filter((r) => r.team_id === 'away-team')).toHaveLength(9);
    expect(rows[0]).toEqual(
      expect.objectContaining({ batting_order: 1, player_id: 'a-1', fielding_position: 'P' })
    );
  });

  it('rejects an invalid lineup before touching the database', async () => {
    const t = setup();

    await expect(
      createGameAndStart({ ...DRAFT, homeLineup: DRAFT.homeLineup.slice(0, 5) })
    ).rejects.toThrow('The lineup needs at least 9 players.');
    expect(t.calls).toEqual([]);
  });

  it('rejects the same team on both sides before touching the database', async () => {
    const t = setup();

    await expect(createGameAndStart({ ...DRAFT, awayTeamId: 'home-team' })).rejects.toThrow(
      'different teams'
    );
    expect(t.calls).toEqual([]);
  });

  it('rolls back the game when the lineup insert fails', async () => {
    const t = setup({ slotsInsert: { error: { message: 'insert lineup boom' } } });

    await expect(createGameAndStart(DRAFT)).rejects.toThrow('insert lineup boom');

    expect(t.calls).toEqual([
      'games.insert',
      'lineup_slots.insert',
      'lineup_slots.delete',
      'games.update',
    ]);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('deletes the lineup slots and soft-deletes the game when start_game fails', async () => {
    const t = setup({ rpc: { data: null, error: { message: 'start_game boom' } } });

    await expect(createGameAndStart(DRAFT)).rejects.toThrow('start_game boom');

    expect(t.calls).toEqual([
      'games.insert',
      'lineup_slots.insert',
      'rpc.start_game',
      'lineup_slots.delete',
      'games.update',
    ]);
    const gameId = (client.rpc.mock.calls[0] as [string, { p_game_id: string }])[1].p_game_id;
    expect(t.slotsDeleteEq).toHaveBeenCalledWith('game_id', gameId);
    expect(t.gamesUpdate).toHaveBeenCalledWith({ deleted_at: expect.any(String) });
    expect(t.gamesUpdateEq).toHaveBeenCalledWith('id', gameId);
  });

  it('surfaces the original error even when the rollback also fails', async () => {
    setup({
      rpc: { data: null, error: { message: 'start_game boom' } },
      slotsDelete: { error: { message: 'delete boom' } },
      gamesUpdate: { error: { message: 'update boom' } },
    });

    const failure = createGameAndStart(DRAFT);
    await expect(failure).rejects.toThrow('start_game boom');
    await expect(failure).rejects.not.toThrow('delete boom');
  });

  it('does not roll back when the games insert itself fails', async () => {
    const t = setup({ gamesInsert: { error: { message: 'games boom' } } });

    await expect(createGameAndStart(DRAFT)).rejects.toThrow('games boom');
    expect(t.calls).toEqual(['games.insert']);
  });

  it('throws when the user is signed out', async () => {
    const t = setup();
    client.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });

    await expect(createGameAndStart(DRAFT)).rejects.toThrow('signed in');
    expect(t.calls).toEqual([]);
  });
});

/** A query-builder stand-in: every builder method returns itself and awaiting it yields the result. */
function chain(result: { data: unknown; error: { message: string } | null }) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'is']) builder[method] = jest.fn(() => builder);
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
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
    client.rpc.mockResolvedValueOnce({ data: {}, error: null });
    await expect(endGame('g1')).resolves.toBeUndefined();
    expect(client.rpc).toHaveBeenCalledWith('end_game', { p_game_id: 'g1' });

    client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'game is final' } });
    await expect(endGame('g1')).rejects.toThrow('Could not end the game. game is final');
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
            player: { id: 'h-1', first_name: 'Hal', last_name: 'Home' },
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
      players: chain({ data: [{ id: 'a-9', first_name: 'Sub', last_name: 'Stitute' }], error: null }),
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
    expect(map.get('h-1')).toEqual({ name: 'Hal Home', jersey: '12' });
    expect(map.get('a-9')).toEqual({ name: 'Sub Stitute', jersey: null });
    // Only the substitute who is not already a starter is fetched.
    expect((tables.players as { in: jest.Mock }).in).toHaveBeenCalledWith('id', ['a-9']);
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
});

describe('fetchBoxScoreStats', () => {
  it('reads both stat views for the game', async () => {
    const batting = chain({
      data: [{ player_id: 'a-1', ab: 3, h: 1, rbi: 0, bb: 0, k: 1 }],
      error: null,
    });
    const pitching = chain({ data: [{ player_id: 'h-1', outs_recorded: 4 }], error: null });
    client.from.mockImplementation((table: string) =>
      table === 'v_batting_stats' ? batting : pitching
    );

    const stats = await fetchBoxScoreStats('g1');

    expect(stats.batting).toHaveLength(1);
    expect(stats.pitching).toHaveLength(1);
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
    client.rpc.mockResolvedValue({ data: FRESH_STATE, error: null });

    await expect(
      substitute('g1', {
        teamId: 't1',
        playerOut: 'p-out',
        playerIn: 'p-in',
        subType: 'pinch_hit',
        newPosition: null,
      })
    ).resolves.toEqual(FRESH_STATE);
    expect(client.rpc).toHaveBeenLastCalledWith('substitute', {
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
    });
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
    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '22023', message: 'player x is already in the lineup' },
    });
    await expect(substitute('g1', sub)).rejects.toThrow('That player is already in the lineup.');

    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '55000', message: 'game g1 is final and is not being scored' },
    });
    await expect(substitute('g1', sub)).rejects.toThrow('not in progress');

    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'XX000', message: 'odd failure' },
    });
    await expect(substitute('g1', sub)).rejects.toThrow(
      'Could not make the substitution. odd failure'
    );

    client.rpc.mockResolvedValueOnce({ data: { status: 'in_progress' }, error: null });
    await expect(substitute('g1', sub)).rejects.toThrow('Invalid game state');
  });
});

describe('scoring RPCs', () => {
  const STATE_AFTER = { ...FRESH_STATE, balls: 1, pa_open: true, pitch_number_in_pa: 1 };

  it('recordPitch sends null zone params when no location was chosen and returns the parsed state', async () => {
    client.rpc.mockResolvedValueOnce({ data: STATE_AFTER, error: null });

    await expect(recordPitch('g1', 'ball', null)).resolves.toEqual(STATE_AFTER);
    expect(client.rpc).toHaveBeenCalledWith('record_pitch', {
      p_game_id: 'g1',
      p_outcome: 'ball',
      p_zone_x: null,
      p_zone_y: null,
    });
  });

  it('recordPitch passes the zone as given, including values outside 0..1', async () => {
    client.rpc.mockResolvedValue({ data: STATE_AFTER, error: null });

    await recordPitch('g1', 'swinging_strike', { zone_x: 1.2, zone_y: 0.5 });
    expect(client.rpc).toHaveBeenLastCalledWith('record_pitch', {
      p_game_id: 'g1',
      p_outcome: 'swinging_strike',
      p_zone_x: 1.2,
      p_zone_y: 0.5,
    });

    await recordPitch('g1', 'foul_tip', { zone_x: -0.5, zone_y: 1.5 });
    expect(client.rpc).toHaveBeenLastCalledWith('record_pitch', {
      p_game_id: 'g1',
      p_outcome: 'foul_tip',
      p_zone_x: -0.5,
      p_zone_y: 1.5,
    });
  });

  it('recordPitch surfaces a server error and a malformed payload', async () => {
    client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'no open game' } });
    await expect(recordPitch('g1', 'ball', null)).rejects.toThrow(
      'Could not record the pitch. no open game'
    );

    client.rpc.mockResolvedValueOnce({ data: { status: 'in_progress' }, error: null });
    await expect(recordPitch('g1', 'ball', null)).rejects.toThrow('Invalid game state');
  });

  it('recordFreeBase sends the kind and the zone (null when absent)', async () => {
    client.rpc.mockResolvedValue({ data: STATE_AFTER, error: null });

    await recordFreeBase('g1', 'intentional_walk', null);
    expect(client.rpc).toHaveBeenLastCalledWith('record_free_base', {
      p_game_id: 'g1',
      p_kind: 'intentional_walk',
      p_zone_x: null,
      p_zone_y: null,
    });

    await recordFreeBase('g1', 'hbp', { zone_x: 0.1, zone_y: 0.9 });
    expect(client.rpc).toHaveBeenLastCalledWith('record_free_base', {
      p_game_id: 'g1',
      p_kind: 'hbp',
      p_zone_x: 0.1,
      p_zone_y: 0.9,
    });
  });

  it('undoLast calls undo_last and returns the parsed state', async () => {
    client.rpc.mockResolvedValueOnce({ data: FRESH_STATE, error: null });
    await expect(undoLast('g1')).resolves.toEqual(FRESH_STATE);
    expect(client.rpc).toHaveBeenCalledWith('undo_last', { p_game_id: 'g1' });

    client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'nothing to undo' } });
    await expect(undoLast('g1')).rejects.toThrow('Could not undo. nothing to undo');
  });
});

describe('recordBallInPlay', () => {
  const STATE_AFTER = { ...FRESH_STATE, outs: 1, pa_open: false };
  const ADVANCES = [
    { runner_id: 'b', from_base: 0, to_base: 1, is_out: false, advance_reason: 'hit' },
    { runner_id: 'r1', from_base: 1, to_base: 3, is_out: false, advance_reason: 'hit' },
  ] as const;

  it('calls record_ball_in_play with every argument and returns the parsed state', async () => {
    client.rpc.mockResolvedValueOnce({ data: STATE_AFTER, error: null });

    await expect(
      recordBallInPlay('g1', {
        result: 'single',
        battedBallType: 'line',
        zone: { zone_x: 0.4, zone_y: 0.6 },
        landing: { landing_x: 0.25, landing_y: 0.75 },
        advances: [...ADVANCES],
        rbi: 0,
      })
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
    });
  });

  it('sends nulls when the pitch zone or the landing spot is absent, and keeps the ball type', async () => {
    client.rpc.mockResolvedValueOnce({ data: STATE_AFTER, error: null });

    await recordBallInPlay('g1', {
      result: 'flyout',
      battedBallType: 'fly',
      zone: null,
      landing: null,
      advances: [],
      rbi: 1,
    });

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
    });
  });

  it('passes pitch zone values outside 0..1 through unclamped', async () => {
    client.rpc.mockResolvedValueOnce({ data: STATE_AFTER, error: null });

    await recordBallInPlay('g1', {
      result: 'groundout',
      battedBallType: 'ground',
      zone: { zone_x: 1.2, zone_y: -0.3 },
      landing: null,
      advances: [],
      rbi: 0,
    });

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
    client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'two runners cannot be on base 2' } });
    await expect(recordBallInPlay('g1', args)).rejects.toThrow(
      'Could not record the at-bat. two runners cannot be on base 2'
    );

    client.rpc.mockResolvedValueOnce({ data: { status: 'in_progress' }, error: null });
    await expect(recordBallInPlay('g1', args)).rejects.toThrow('Invalid game state');
  });
});
