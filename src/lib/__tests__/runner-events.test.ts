import {
  RUNNER_EVENT_KINDS,
  movesFromRows,
  runnerEventProblem,
  runnerRows,
  suggestRunnerMoves,
  type RunnerEventKind,
  type RunnerMove,
} from '@/lib/runner-events';

const FIRST_AND_THIRD = { first: 'r1', second: null, third: 'r3' };
const LOADED = { first: 'r1', second: 'r2', third: 'r3' };
const NONE = { first: null, second: null, third: null };

const move = (
  runner_id: string,
  from_base: RunnerMove['from_base'],
  to_base: RunnerMove['to_base'],
  is_out = false
): RunnerMove => ({ runner_id, from_base, to_base, is_out });

describe('RUNNER_EVENT_KINDS', () => {
  it('lists the eight kinds the database accepts, with plain labels', () => {
    expect(RUNNER_EVENT_KINDS).toEqual([
      { value: 'stolen_base', label: 'Stolen base' },
      { value: 'caught_stealing', label: 'Caught stealing' },
      { value: 'wild_pitch', label: 'Wild pitch' },
      { value: 'passed_ball', label: 'Passed ball' },
      { value: 'pickoff', label: 'Pickoff' },
      { value: 'balk', label: 'Balk' },
      { value: 'defensive_indifference', label: 'Defensive indifference' },
      { value: 'advance_on_error', label: 'Advance on error' },
    ]);
  });
});

describe('suggestRunnerMoves with runners on first and third', () => {
  it('stolen base: the runner on first takes second, not a one-tap steal of home', () => {
    expect(suggestRunnerMoves('stolen_base', FIRST_AND_THIRD)).toEqual([move('r1', 1, 2)]);
  });

  it('stolen base: the trailing runner whose next base is open moves up one', () => {
    // The runner on first is blocked by the one on second, who takes third.
    expect(suggestRunnerMoves('stolen_base', { first: 'r1', second: 'r2', third: null })).toEqual([
      move('r2', 2, 3),
    ]);
    expect(suggestRunnerMoves('stolen_base', { first: 'r1', second: null, third: null })).toEqual([
      move('r1', 1, 2),
    ]);
    expect(suggestRunnerMoves('stolen_base', { first: null, second: 'r2', third: null })).toEqual([
      move('r2', 2, 3),
    ]);
  });

  it('stolen base: home only when no other runner can steal', () => {
    expect(suggestRunnerMoves('stolen_base', { first: null, second: null, third: 'r3' })).toEqual([
      move('r3', 3, 4),
    ]);
    expect(suggestRunnerMoves('stolen_base', { first: null, second: 'r2', third: 'r3' })).toEqual([
      move('r3', 3, 4),
    ]);
    expect(suggestRunnerMoves('stolen_base', LOADED)).toEqual([move('r3', 3, 4)]);
  });

  it('caught stealing and pickoff: the lead runner is out', () => {
    expect(suggestRunnerMoves('caught_stealing', FIRST_AND_THIRD)).toEqual([move('r3', 3, null, true)]);
    expect(suggestRunnerMoves('pickoff', FIRST_AND_THIRD)).toEqual([move('r3', 3, null, true)]);
  });

  it('balk: every runner moves up one', () => {
    expect(suggestRunnerMoves('balk', FIRST_AND_THIRD)).toEqual([move('r3', 3, 4), move('r1', 1, 2)]);
  });

  it.each(['wild_pitch', 'passed_ball', 'defensive_indifference', 'advance_on_error'] as const)(
    '%s: every runner moves up one, lead runner first',
    (kind) => {
      expect(suggestRunnerMoves(kind, FIRST_AND_THIRD)).toEqual([move('r3', 3, 4), move('r1', 1, 2)]);
    }
  );

  it('moves a loaded set of runners up in a chain that leaves one runner per base', () => {
    expect(suggestRunnerMoves('wild_pitch', LOADED)).toEqual([
      move('r3', 3, 4),
      move('r2', 2, 3),
      move('r1', 1, 2),
    ]);
  });

  it('suggests nothing with the bases empty', () => {
    for (const { value } of RUNNER_EVENT_KINDS) expect(suggestRunnerMoves(value, NONE)).toEqual([]);
  });
});

describe('runnerEventProblem', () => {
  it('is null for a legal event of each kind', () => {
    expect(runnerEventProblem('stolen_base', [move('r1', 1, 2)], 0)).toBeNull();
    expect(runnerEventProblem('caught_stealing', [move('r1', 1, null, true)], 1)).toBeNull();
    expect(runnerEventProblem('pickoff', [move('r1', 1, null, true)], 0)).toBeNull();
    expect(runnerEventProblem('balk', [move('r3', 3, 4), move('r1', 1, 2)], 2)).toBeNull();
    expect(runnerEventProblem('wild_pitch', [move('r3', 3, 4), move('r1', 1, 3)], 2)).toBeNull();
    expect(runnerEventProblem('advance_on_error', [move('r1', 1, 4)], 0)).toBeNull();
  });

  it('needs at least one runner to move', () => {
    expect(runnerEventProblem('wild_pitch', [], 0)).toBe('A wild pitch needs at least one runner to move.');
    expect(runnerEventProblem('caught_stealing', [], 0)).toBe(
      'A caught stealing needs the runner who was put out.'
    );
  });

  it('refuses two outs on a caught stealing or a pickoff', () => {
    const two = [move('r3', 3, null, true), move('r1', 1, null, true)];
    expect(runnerEventProblem('caught_stealing', two, 0)).toBe(
      'A caught stealing puts out exactly one runner.'
    );
    expect(runnerEventProblem('pickoff', two, 0)).toBe('A pickoff puts out exactly one runner.');
  });

  it('refuses a caught stealing or a pickoff where the runner is safe', () => {
    expect(runnerEventProblem('caught_stealing', [move('r1', 1, 2)], 0)).toBe(
      'A caught stealing puts out exactly one runner.'
    );
  });

  it('refuses an out on a kind that never puts a runner out', () => {
    expect(runnerEventProblem('wild_pitch', [move('r1', 1, null, true)], 0)).toBe(
      'No runner is out on a wild pitch.'
    );
    expect(runnerEventProblem('stolen_base', [move('r1', 1, null, true)], 0)).toBe(
      'No runner is out on a stolen base.'
    );
  });

  it('refuses a balk row that does not move up exactly one base', () => {
    expect(runnerEventProblem('balk', [move('r1', 1, 3)], 0)).toBe(
      'On a balk each runner moves up exactly one base.'
    );
    expect(runnerEventProblem('balk', [move('r3', 3, 3 as unknown as 4)], 0)).toBe(
      'On a balk each runner moves up exactly one base.'
    );
  });

  it('refuses a safe runner who does not move forward', () => {
    expect(runnerEventProblem('wild_pitch', [move('r2', 2, 2 as unknown as 3)], 0)).toBe(
      'A runner has to move forward.'
    );
  });

  it('refuses a steal of an occupied base', () => {
    const runners = { first: 'r1', second: 'r2', third: null };
    expect(runnerEventProblem('stolen_base', [move('r1', 1, 2)], 0, runners)).toBe(
      'Two runners cannot end on the same base.'
    );
    // Both move, so the base is vacated.
    expect(runnerEventProblem('stolen_base', [move('r2', 2, 3), move('r1', 1, 2)], 0, runners)).toBeNull();
  });

  it('refuses two moved runners ending on one base', () => {
    expect(runnerEventProblem('wild_pitch', [move('r2', 2, 3), move('r1', 1, 3)], 0)).toBe(
      'Two runners cannot end on the same base.'
    );
    // Scoring runs share home plate.
    expect(runnerEventProblem('wild_pitch', [move('r3', 3, 4), move('r2', 2, 4)], 0)).toBeNull();
  });

  it('refuses more than three outs in the inning', () => {
    expect(runnerEventProblem('caught_stealing', [move('r1', 1, null, true)], 3)).toBe(
      'That would be more than three outs in the inning.'
    );
    expect(runnerEventProblem('caught_stealing', [move('r1', 1, null, true)], 2)).toBeNull();
  });
});

describe('runnerRows and movesFromRows', () => {
  it('make a row for every runner on base, holding unless a move says otherwise', () => {
    const rows = runnerRows(FIRST_AND_THIRD, [move('r3', 3, 4)]);

    expect(rows.map((r) => [r.runner_id, r.from_base, r.to_base, r.is_out])).toEqual([
      ['r1', 1, 1, false],
      ['r3', 3, 4, false],
    ]);
  });

  it('turn an out into an out row', () => {
    const rows = runnerRows(FIRST_AND_THIRD, [move('r1', 1, null, true)]);

    expect(rows.find((r) => r.runner_id === 'r1')).toMatchObject({ to_base: null, is_out: true });
  });

  it('send back only the runners who moved or were put out', () => {
    const rows = runnerRows(LOADED, [move('r3', 3, 4), move('r1', 1, null, true)]);

    expect(movesFromRows(rows)).toEqual([move('r3', 3, 4), move('r1', 1, null, true)]);
  });

  it('send nothing for runners who all hold', () => {
    expect(movesFromRows(runnerRows(LOADED, []))).toEqual([]);
  });
});

describe('the suggestion is always accepted by runnerEventProblem', () => {
  const kinds: RunnerEventKind[] = RUNNER_EVENT_KINDS.map((k) => k.value);
  it.each(kinds)('%s with runners on 1st and 3rd and with the bases loaded', (kind) => {
    for (const runners of [FIRST_AND_THIRD, LOADED]) {
      expect(runnerEventProblem(kind, suggestRunnerMoves(kind, runners), 0, runners)).toBeNull();
    }
  });
});
