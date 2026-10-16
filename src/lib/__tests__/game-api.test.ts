import { createGameAndStart } from '@/lib/game-api';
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
