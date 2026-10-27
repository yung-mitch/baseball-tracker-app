import {
  formatHalfInning,
  isMidAtBat,
  parseGameState,
  runnersLabel,
  type GameState,
} from '@/lib/game-state';

// Copied from what supabase/tests/07_scoring_core_test.sql asserts for a fresh game
// (get_game_state minus linescore) plus the linescore it asserts separately.
const FRESH: Record<string, unknown> = {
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
  batting_team_id: '33333333-3333-3333-3333-333333333333',
  fielding_team_id: '22222222-2222-2222-2222-222222222222',
  batter: { player_id: 'a0000000-0000-0000-0000-000000000001', batting_order: 1 },
  on_deck: { player_id: 'a0000000-0000-0000-0000-000000000002', batting_order: 2 },
  in_hole: { player_id: 'a0000000-0000-0000-0000-000000000003', batting_order: 3 },
  pa_open: false,
  pitch_number_in_pa: 0,
  version: 12,
  pitcher: { player_id: 'b0000000-0000-0000-0000-000000000001', pitches: 41 },
  pitch_limit: 85,
  rest_rules: [
    { min_pitches: 66, rest_days: 4 },
    { min_pitches: 21, rest_days: 1 },
  ],
  pitcher_change_required: false,
  end_reason: null,
};

// get_game_state for a game that is created but not started: no half inning exists,
// so everything derived from it is null (see the migration).
const SCHEDULED: Record<string, unknown> = {
  ...FRESH,
  status: 'scheduled',
  inning: null,
  half: null,
  linescore: [],
  batting_team_id: null,
  fielding_team_id: null,
  batter: null,
  on_deck: null,
  in_hole: null,
  pitcher: null,
};

describe('parseGameState', () => {
  it('accepts a complete state', () => {
    const state = parseGameState(FRESH);

    expect(state).toEqual(FRESH);
    expect(state.status).toBe('in_progress');
    expect(state.batter?.batting_order).toBe(1);
  });

  it('accepts runners, null lineup spots, and a not-yet-started game', () => {
    const withRunner = parseGameState({
      ...FRESH,
      runners: { first: 'p1', second: null, third: 'p3' },
      in_hole: null,
    });
    expect(withRunner.runners.third).toBe('p3');
    expect(withRunner.in_hole).toBeNull();

    const scheduled = parseGameState(SCHEDULED);
    expect(scheduled.status).toBe('scheduled');
    expect(scheduled.inning).toBeNull();
    expect(scheduled.half).toBeNull();
  });

  it('reads the version, and refuses a state without one or with a bad one', () => {
    expect(parseGameState(FRESH).version).toBe(12);
    const { version: _version, ...withoutVersion } = FRESH;
    expect(() => parseGameState(withoutVersion)).toThrow('missing "version"');
    expect(() => parseGameState({ ...FRESH, version: -1 })).toThrow('"version"');
    expect(() => parseGameState({ ...FRESH, version: '12' })).toThrow('"version"');
  });

  it.each([
    'status',
    'outs',
    'score',
    'linescore',
    'runners',
    'pa_open',
    'batter',
    'inning',
    'pitcher',
    'pitch_limit',
    'rest_rules',
    'pitcher_change_required',
    'end_reason',
  ])(
    'throws a clear error naming the missing key %s',
    (key) => {
      const broken = { ...FRESH };
      delete broken[key];

      expect(() => parseGameState(broken)).toThrow(`Invalid game state: missing "${key}"`);
    }
  );

  it.each(['scheduled', 'in_progress', 'final', 'suspended', 'forfeited', 'postponed', 'cancelled'])(
    'accepts every status the database allows (%s)',
    (status) => {
      expect(parseGameState({ ...SCHEDULED, status }).status).toBe(status);
    }
  );

  it('reads the pitcher, the limit, the rest ladder, the forced change and the end reason', () => {
    const state = parseGameState({
      ...FRESH,
      pitcher_change_required: true,
      end_reason: 'mercy',
    });
    expect(state.pitcher).toEqual({ player_id: 'b0000000-0000-0000-0000-000000000001', pitches: 41 });
    expect(state.pitch_limit).toBe(85);
    expect(state.rest_rules).toHaveLength(2);
    expect(state.pitcher_change_required).toBe(true);
    expect(state.end_reason).toBe('mercy');
    expect(parseGameState({ ...FRESH, end_reason: 'regulation' }).end_reason).toBe('regulation');
  });

  it('accepts no pitcher, no limit and no ladder', () => {
    const state = parseGameState({ ...FRESH, pitcher: null, pitch_limit: null, rest_rules: [] });
    expect(state.pitcher).toBeNull();
    expect(state.pitch_limit).toBeNull();
    expect(state.rest_rules).toEqual([]);
  });

  it('drops ladder entries that are not a pair of whole numbers, as the snapshot is not shape-checked', () => {
    const state = parseGameState({
      ...FRESH,
      rest_rules: [{ min_pitches: 'x', rest_days: 1 }, 3, { min_pitches: 40, rest_days: 2 }],
    });
    expect(state.rest_rules).toEqual([{ min_pitches: 40, rest_days: 2 }]);
  });

  it('refuses mistyped pitch and end fields', () => {
    expect(() => parseGameState({ ...FRESH, pitch_limit: '85' })).toThrow('"pitch_limit"');
    expect(() => parseGameState({ ...FRESH, rest_rules: {} })).toThrow('"rest_rules"');
    expect(() => parseGameState({ ...FRESH, pitcher: { player_id: 'x' } })).toThrow(
      'missing "pitcher.pitches"'
    );
    expect(() => parseGameState({ ...FRESH, pitcher_change_required: 'yes' })).toThrow(
      '"pitcher_change_required"'
    );
    expect(() => parseGameState({ ...FRESH, end_reason: 'darkness' })).toThrow('"end_reason"');
  });

  it('throws on a wrong enum value', () => {
    expect(() => parseGameState({ ...FRESH, status: 'paused' })).toThrow(
      'Invalid game state: "status"'
    );
    expect(() => parseGameState({ ...FRESH, half: 'middle' })).toThrow('Invalid game state: "half"');
  });

  it('throws on out-of-range or mistyped values', () => {
    expect(() => parseGameState({ ...FRESH, outs: 4 })).toThrow('Invalid game state: "outs"');
    expect(() => parseGameState({ ...FRESH, balls: '2' })).toThrow('Invalid game state: "balls"');
    expect(() => parseGameState({ ...FRESH, pa_open: 'yes' })).toThrow(
      'Invalid game state: "pa_open"'
    );
    expect(() => parseGameState({ ...FRESH, score: { home: 0 } })).toThrow(
      'Invalid game state: missing "score.away"'
    );
    expect(() => parseGameState({ ...FRESH, linescore: [{ inning: 1, half: 'top' }] })).toThrow(
      'Invalid game state: missing "linescore[0].runs"'
    );
    expect(() => parseGameState({ ...FRESH, batter: { player_id: 'x' } })).toThrow(
      'Invalid game state: missing "batter.batting_order"'
    );
  });

  it('throws when the payload is not an object', () => {
    expect(() => parseGameState(null)).toThrow('Invalid game state');
    expect(() => parseGameState('nope')).toThrow('Invalid game state');
  });
});

describe('game state helpers', () => {
  it('formats the half inning', () => {
    expect(formatHalfInning(3, 'top')).toBe('Top 3rd');
    expect(formatHalfInning(1, 'bottom')).toBe('Bottom 1st');
    expect(formatHalfInning(2, 'top')).toBe('Top 2nd');
    expect(formatHalfInning(11, 'bottom')).toBe('Bottom 11th');
    expect(formatHalfInning(12, 'top')).toBe('Top 12th');
    expect(formatHalfInning(22, 'top')).toBe('Top 22nd');
  });

  it('describes who is on base', () => {
    expect(runnersLabel({ first: null, second: null, third: null })).toBe('Bases empty');
    expect(runnersLabel({ first: 'a', second: null, third: null })).toBe('Runner on first');
    expect(runnersLabel({ first: 'a', second: null, third: 'c' })).toBe(
      'Runners on first and third'
    );
    expect(runnersLabel({ first: null, second: 'b', third: 'c' })).toBe(
      'Runners on second and third'
    );
    expect(runnersLabel({ first: 'a', second: 'b', third: 'c' })).toBe('Bases loaded');
  });

  it('is mid at-bat only when a plate appearance is open with a pitch thrown', () => {
    const base: GameState = parseGameState(FRESH);
    expect(isMidAtBat({ ...base, pa_open: false, pitch_number_in_pa: 0 })).toBe(false);
    expect(isMidAtBat({ ...base, pa_open: true, pitch_number_in_pa: 0 })).toBe(false);
    expect(isMidAtBat({ ...base, pa_open: true, pitch_number_in_pa: 2 })).toBe(true);
  });
});
