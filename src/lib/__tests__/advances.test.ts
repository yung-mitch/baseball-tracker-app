import {
  advancesProblem,
  applyOutsRule,
  buildAtBat,
  finalResult,
  isSacFly,
  rbiFor,
  suggestAdvances,
  type Advance,
  type Result,
} from '@/lib/advances';

const NONE = { first: null, second: null, third: null };
const LOADED = { first: 'r1', second: 'r2', third: 'r3' };

const REASONS = [
  'hit',
  'walk',
  'steal',
  'error',
  'wild_pitch',
  'passed_ball',
  'fielders_choice',
  'forced',
  'balk',
  'tag_up',
  'defensive_indifference',
];

const byId = (advances: Advance[], id: string) => {
  const found = advances.find((a) => a.runner_id === id);
  if (!found) throw new Error(`no row for ${id}`);
  return found;
};

const row = (
  runner_id: string,
  from_base: Advance['from_base'],
  to_base: Advance['to_base'],
  is_out = false
): Advance => ({ runner_id, from_base, to_base, is_out, advance_reason: 'hit' });

describe('suggestAdvances', () => {
  it('double with a runner on first: batter to 2nd, runner to 3rd', () => {
    const result = suggestAdvances('double', { first: 'r1', second: null, third: null }, 'b');

    expect(result).toEqual([
      { runner_id: 'b', from_base: 0, to_base: 2, is_out: false, advance_reason: 'hit' },
      { runner_id: 'r1', from_base: 1, to_base: 3, is_out: false, advance_reason: 'hit' },
    ]);
  });

  it('single with the bases loaded scores the runner from third', () => {
    const result = suggestAdvances('single', LOADED, 'b');

    expect(byId(result, 'b').to_base).toBe(1);
    expect(byId(result, 'r1').to_base).toBe(2);
    expect(byId(result, 'r2').to_base).toBe(3);
    expect(byId(result, 'r3').to_base).toBe(4);
  });

  it('a double with a runner on third scores him', () => {
    const result = suggestAdvances('double', { first: null, second: null, third: 'r3' }, 'b');

    expect(byId(result, 'r3')).toMatchObject({ from_base: 3, to_base: 4, is_out: false });
    expect(byId(result, 'b').to_base).toBe(2);
  });

  it('a triple scores every runner and puts the batter on third', () => {
    const result = suggestAdvances('triple', LOADED, 'b');

    expect(result.map((a) => a.to_base)).toEqual([3, 4, 4, 4]);
  });

  it('a home run with the bases loaded scores four', () => {
    const result = suggestAdvances('home_run', LOADED, 'b');

    expect(result).toHaveLength(4);
    expect(result.every((a) => a.to_base === 4 && !a.is_out)).toBe(true);
  });

  it('a groundout marks only the batter out and leaves runners where they are', () => {
    const result = suggestAdvances('groundout', { first: 'r1', second: null, third: 'r3' }, 'b');

    expect(byId(result, 'b')).toMatchObject({ from_base: 0, to_base: null, is_out: true });
    expect(byId(result, 'r1')).toMatchObject({ from_base: 1, to_base: 1, is_out: false });
    expect(byId(result, 'r3')).toMatchObject({ from_base: 3, to_base: 3, is_out: false });
    expect(result.filter((a) => a.is_out)).toHaveLength(1);
  });

  it('a flyout marks only the batter out and leaves runners where they are', () => {
    const result = suggestAdvances('flyout', { first: null, second: 'r2', third: null }, 'b');

    expect(byId(result, 'b').is_out).toBe(true);
    expect(byId(result, 'r2')).toMatchObject({ from_base: 2, to_base: 2, is_out: false });
  });

  it('fielder\'s choice with a runner on first: that runner is out, the batter is safe at first', () => {
    const result = suggestAdvances('fielders_choice', { first: 'r1', second: null, third: null }, 'b');

    expect(byId(result, 'r1')).toMatchObject({ from_base: 1, to_base: null, is_out: true });
    expect(byId(result, 'b')).toMatchObject({ from_base: 0, to_base: 1, is_out: false });
  });

  it('fielder\'s choice with the bases loaded retires the lead forced runner and moves the others up', () => {
    const result = suggestAdvances('fielders_choice', LOADED, 'b');

    expect(byId(result, 'r3')).toMatchObject({ to_base: null, is_out: true });
    expect(byId(result, 'r2').to_base).toBe(3);
    expect(byId(result, 'r1').to_base).toBe(2);
    expect(byId(result, 'b').to_base).toBe(1);
  });

  it('fielder\'s choice with first and third: only the forced runner on first is out', () => {
    const result = suggestAdvances('fielders_choice', { first: 'r1', second: null, third: 'r3' }, 'b');

    expect(byId(result, 'r1').is_out).toBe(true);
    expect(byId(result, 'r3')).toMatchObject({ to_base: 3, is_out: false });
    expect(byId(result, 'b').to_base).toBe(1);
  });

  it('fielder\'s choice with nobody forced retires the lead runner', () => {
    const result = suggestAdvances('fielders_choice', { first: null, second: 'r2', third: null }, 'b');

    expect(byId(result, 'r2').is_out).toBe(true);
    expect(byId(result, 'b').to_base).toBe(1);
  });

  it('fielder\'s choice with the bases empty retires nobody', () => {
    const result = suggestAdvances('fielders_choice', NONE, 'b');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ runner_id: 'b', to_base: 1, is_out: false });
  });

  it('reached on error with the bases empty puts only the batter on first', () => {
    const result = suggestAdvances('reached_on_error', NONE, 'b');

    expect(result).toEqual([
      { runner_id: 'b', from_base: 0, to_base: 1, is_out: false, advance_reason: 'error' },
    ]);
  });

  it('reached on error moves only forced runners', () => {
    const forced = suggestAdvances('reached_on_error', { first: 'r1', second: 'r2', third: null }, 'b');
    expect(forced.map((a) => [a.runner_id, a.to_base])).toEqual([
      ['b', 1],
      ['r1', 2],
      ['r2', 3],
    ]);

    const notForced = suggestAdvances('reached_on_error', { first: null, second: 'r2', third: 'r3' }, 'b');
    expect(byId(notForced, 'r2').to_base).toBe(2);
    expect(byId(notForced, 'r3').to_base).toBe(3);

    const loaded = suggestAdvances('reached_on_error', LOADED, 'b');
    expect(byId(loaded, 'r3').to_base).toBe(4);
  });

  it('always has a row for the batter and one for every occupied base, in base order', () => {
    const results: Result[] = [
      'single',
      'double',
      'triple',
      'home_run',
      'groundout',
      'flyout',
      'fielders_choice',
      'reached_on_error',
    ];
    for (const result of results) {
      const advances = suggestAdvances(result, { first: 'r1', second: null, third: 'r3' }, 'b');
      expect(advances.map((a) => a.runner_id)).toEqual(['b', 'r1', 'r3']);
      expect(advances.map((a) => a.from_base)).toEqual([0, 1, 3]);
    }
  });

  it('never suggests two runners on one base or an invalid reason', () => {
    const results: Result[] = [
      'single',
      'double',
      'triple',
      'home_run',
      'groundout',
      'flyout',
      'fielders_choice',
      'reached_on_error',
    ];
    const bases = [null, 'x'] as const;
    for (const result of results) {
      for (const a of bases) {
        for (const b of bases) {
          for (const c of bases) {
            const runners = {
              first: a && 'r1',
              second: b && 'r2',
              third: c && 'r3',
            };
            const advances = suggestAdvances(result, runners, 'b');
            const ends = advances
              .filter((r) => !r.is_out && r.to_base !== null && r.to_base < 4)
              .map((r) => r.to_base);
            expect(new Set(ends).size).toBe(ends.length);
            for (const r of advances) {
              expect(REASONS).toContain(r.advance_reason);
              expect(r.is_out).toBe(r.to_base === null);
              if (!r.is_out) expect(r.to_base as number).toBeGreaterThanOrEqual(r.from_base);
            }
          }
        }
      }
    }
  });
});

/** What the server enforces on the rows: no backwards moves, one runner per base, out <=> no base. */
function expectValidRows(rows: Advance[]) {
  const ends: number[] = [];
  for (const r of rows) {
    expect(r.is_out).toBe(r.to_base === null);
    if (!r.is_out) {
      expect(r.to_base as number).toBeGreaterThanOrEqual(r.from_base);
      if ((r.to_base as number) < 4) ends.push(r.to_base as number);
    }
  }
  expect(new Set(ends).size).toBe(ends.length);
}

describe('applyOutsRule', () => {
  it('sends a would-be run back to its base when the third out is an out-type result', () => {
    // Two outs; the batter grounds out for the third and the runner from third "scores".
    const edited = [row('b', 0, null, true), row('r3', 3, 4)];

    const result = applyOutsRule(edited, 2, 'groundout');

    expect(byId(result, 'r3')).toMatchObject({ from_base: 3, to_base: 3, is_out: false });
    expect(byId(result, 'b').is_out).toBe(true);
  });

  it('applies to flyouts and fielder\'s choices too', () => {
    expect(byId(applyOutsRule([row('b', 0, null, true), row('r3', 3, 4)], 2, 'flyout'), 'r3').to_base).toBe(3);
    expect(
      byId(applyOutsRule([row('b', 0, 1), row('r1', 1, null, true), row('r3', 3, 4)], 2, 'fielders_choice'), 'r3')
        .to_base
    ).toBe(3);
  });

  it('counts outs on the play together with the outs before', () => {
    // One out before, a double play makes three: no run scores.
    const edited = [row('b', 0, null, true), row('r1', 1, null, true), row('r3', 3, 4)];

    expect(byId(applyOutsRule(edited, 1, 'groundout'), 'r3').to_base).toBe(3);
  });

  it('leaves runs alone when the inning does not end', () => {
    const edited = [row('b', 0, null, true), row('r3', 3, 4)];

    expect(applyOutsRule(edited, 1, 'groundout')).toEqual(edited);
  });

  it('leaves hits and errors alone even on a third out', () => {
    const edited = [row('b', 0, 1), row('r1', 1, null, true), row('r3', 3, 4)];

    expect(applyOutsRule(edited, 1, 'single')).toEqual(edited);
    expect(applyOutsRule(edited, 1, 'reached_on_error')).toEqual(edited);
  });

  it('keeps the runner from third on third and drops the runner from second back to second', () => {
    // Runners on 2nd and 3rd, two outs, ground out: batter out, 2nd -> 3rd, 3rd -> home.
    const edited = [row('b', 0, null, true), row('r2', 2, 3), row('r3', 3, 4)];

    const result = applyOutsRule(edited, 2, 'groundout');

    expect(byId(result, 'r3').to_base).toBe(3);
    expect(byId(result, 'r2').to_base).toBe(2);
    expect(byId(result, 'b')).toMatchObject({ is_out: true, to_base: null });
    expectValidRows(result);
  });

  it('settles the bases-loaded ground out with two outs without sending anyone backwards', () => {
    // Batter out, everybody else moves up one, the runner from third scores.
    const edited = [row('b', 0, null, true), row('r1', 1, 2), row('r2', 2, 3), row('r3', 3, 4)];

    const result = applyOutsRule(edited, 2, 'groundout');

    expect(result.map((a) => a.to_base)).toEqual([null, 1, 2, 3]);
    expectValidRows(result);
  });

  it('keeps a lone runner who was sent home on his own base', () => {
    const edited = [row('b', 0, null, true), row('r3', 3, 4)];

    const result = applyOutsRule(edited, 2, 'groundout');

    expect(byId(result, 'r3')).toMatchObject({ from_base: 3, to_base: 3, is_out: false });
    expectValidRows(result);
  });

  it('settles a batter who was given home, with the runners behind falling back', () => {
    // Fielder's choice, two outs: runner from 1st is out, the batter was given home, and the
    // runner from 2nd moved to 3rd while the runner from 3rd was sent home.
    const edited = [row('b', 0, 4), row('r1', 1, null, true), row('r2', 2, 3), row('r3', 3, 4)];

    const result = applyOutsRule(edited, 2, 'fielders_choice');

    expect(byId(result, 'r3').to_base).toBe(3);
    expect(byId(result, 'r2').to_base).toBe(2);
    expect(byId(result, 'b').to_base).toBe(1);
    expectValidRows(result);
  });

  it('always produces rows the server accepts, whatever the scorer edited', () => {
    const results: Result[] = ['groundout', 'flyout', 'fielders_choice'];
    const bases = [null, 'x'] as const;
    let checked = 0;
    for (const result of results) {
      for (const first of bases) {
        for (const second of bases) {
          for (const third of bases) {
            const occupied = [
              { id: 'b', from: 0 as const },
              ...(first ? [{ id: 'r1', from: 1 as const }] : []),
              ...(second ? [{ id: 'r2', from: 2 as const }] : []),
              ...(third ? [{ id: 'r3', from: 3 as const }] : []),
            ];
            // Every legal fate for every person: stay / any base at or past his own / home / out.
            const fates = occupied.map(({ id, from }) => {
              const options: Advance[] = [row(id, from, null, true), row(id, from, 4)];
              for (let to = Math.max(1, from); to <= 3; to += 1) {
                options.push(row(id, from, to as 1 | 2 | 3));
              }
              return options;
            });
            const combos = fates.reduce<Advance[][]>(
              (acc, options) => acc.flatMap((rows) => options.map((o) => [...rows, o])),
              [[]]
            );
            for (const outsBefore of [0, 1, 2]) {
              for (const edited of combos) {
                if (advancesProblem(edited, outsBefore) !== null) continue;
                const result_ = applyOutsRule(edited, outsBefore, result);
                expectValidRows(result_);
                expect(result_.map((a) => a.is_out)).toEqual(edited.map((a) => a.is_out));
                const outs = edited.filter((a) => a.is_out).length;
                if (outsBefore + outs >= 3) {
                  expect(result_.some((a) => !a.is_out && a.to_base === 4)).toBe(false);
                }
                checked += 1;
              }
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('does not change its input', () => {
    const edited = [row('b', 0, null, true), row('r3', 3, 4)];
    const copy = JSON.parse(JSON.stringify(edited));

    applyOutsRule(edited, 2, 'groundout');

    expect(edited).toEqual(copy);
  });
});

describe('finalResult', () => {
  it('turns a groundout with two outs on the play into a double play', () => {
    expect(finalResult('groundout', [row('b', 0, null, true), row('r1', 1, null, true)])).toBe('double_play');
  });

  it('turns a groundout with three outs on the play into a triple play', () => {
    const three = [row('b', 0, null, true), row('r1', 1, null, true), row('r2', 2, null, true)];

    expect(finalResult('groundout', three)).toBe('triple_play');
  });

  it('leaves a groundout with one out, and every other result, unchanged', () => {
    expect(finalResult('groundout', [row('b', 0, null, true)])).toBe('groundout');
    expect(finalResult('flyout', [row('b', 0, null, true), row('r1', 1, null, true)])).toBe('flyout');
    expect(finalResult('fielders_choice', [row('b', 0, 1), row('r1', 1, null, true)])).toBe('fielders_choice');
    expect(finalResult('single', [row('b', 0, 1)])).toBe('single');
  });
});

describe('rbiFor', () => {
  it('counts the runs that scored, including the batter on a home run', () => {
    expect(rbiFor('home_run', suggestAdvances('home_run', LOADED, 'b'))).toBe(4);
    expect(rbiFor('single', suggestAdvances('single', LOADED, 'b'))).toBe(1);
  });

  it('counts a run on a groundout, flyout or fielder\'s choice', () => {
    const scoring = [row('b', 0, null, true), row('r3', 3, 4)];
    expect(rbiFor('groundout', scoring)).toBe(1);
    expect(rbiFor('flyout', scoring)).toBe(1);
    expect(rbiFor('fielders_choice', [row('b', 0, 1), row('r1', 1, null, true), row('r3', 3, 4)])).toBe(1);
  });

  it('is zero on an error and on double and triple plays', () => {
    const scoring = [row('b', 0, 1), row('r3', 3, 4)];
    expect(rbiFor('reached_on_error', scoring)).toBe(0);
    expect(rbiFor('double_play', scoring)).toBe(0);
    expect(rbiFor('triple_play', scoring)).toBe(0);
  });

  it('does not count a runner who is out or still on base', () => {
    expect(rbiFor('groundout', [row('b', 0, null, true), row('r3', 3, 3), row('r2', 2, null, true)])).toBe(0);
  });

  it('never exceeds four', () => {
    const five = [row('a', 0, 4), row('b', 1, 4), row('c', 2, 4), row('d', 3, 4), row('e', 3, 4)];
    expect(rbiFor('home_run', five)).toBe(4);
  });
});

describe('advancesProblem', () => {
  it('is null for a legal play', () => {
    expect(advancesProblem(suggestAdvances('single', LOADED, 'b'), 0)).toBeNull();
  });

  it('flags two runners ending on the same base', () => {
    expect(advancesProblem([row('b', 0, 1), row('r1', 1, 1)], 0)).toMatch(/same base/);
  });

  it('flags more than three outs in the half inning', () => {
    expect(advancesProblem([row('b', 0, null, true), row('r1', 1, null, true)], 2)).toMatch(/three outs/);
  });

  it('flags a runner moving backwards', () => {
    expect(advancesProblem([row('b', 0, 1), row('r3', 3, 1)], 0)).toMatch(/backwards/);
  });

  it('allows several runners to score', () => {
    expect(advancesProblem([row('b', 0, 4), row('r1', 1, 4)], 0)).toBeNull();
  });
});

describe('buildAtBat', () => {
  it('normalises a double play: result, reasons and rbi', () => {
    const edited = [row('b', 0, null, true), row('r1', 1, null, true), row('r3', 3, 4)];

    const built = buildAtBat('groundout', edited, 0);

    expect(built.result).toBe('double_play');
    expect(built.rbi).toBe(0);
    expect(built.advances.every((a) => REASONS.includes(a.advance_reason))).toBe(true);
  });

  it('applies the third-out rule before counting rbi', () => {
    const edited = [row('b', 0, null, true), row('r3', 3, 4)];

    const built = buildAtBat('groundout', edited, 2);

    expect(built.result).toBe('groundout');
    expect(built.rbi).toBe(0);
    expect(byId(built.advances, 'r3').to_base).toBe(3);
  });

  it('gives a runner who advances on a flyout the tag_up reason', () => {
    const edited = [row('b', 0, null, true), row('r3', 3, 4)];

    const built = buildAtBat('flyout', edited, 0);

    expect(byId(built.advances, 'r3').advance_reason).toBe('tag_up');
    expect(byId(built.advances, 'b').advance_reason).toBe('forced');
    expect(built.rbi).toBe(1);
  });
});

describe('isSacFly (D-49)', () => {
  const scoring = [row('b', 0, null, true), row('r3', 3, 4)];

  it('is true for a fly ball caught for the only out with a runner scoring and fewer than two out', () => {
    expect(isSacFly('flyout', 'fly', scoring, 0)).toBe(true);
    expect(isSacFly('flyout', 'fly', scoring, 1)).toBe(true);
  });

  it('counts a line drive too, but not a ground ball, a pop up or a bunt', () => {
    expect(isSacFly('flyout', 'line', scoring, 0)).toBe(true);
    expect(isSacFly('flyout', 'ground', scoring, 0)).toBe(false);
    expect(isSacFly('flyout', 'popup', scoring, 0)).toBe(false);
    expect(isSacFly('flyout', 'bunt', scoring, 0)).toBe(false);
  });

  it('is false with two outs before the play', () => {
    expect(isSacFly('flyout', 'fly', scoring, 2)).toBe(false);
  });

  it('is false when nobody scores or only the batter does', () => {
    expect(isSacFly('flyout', 'fly', [row('b', 0, null, true), row('r3', 3, 3)], 0)).toBe(false);
    expect(isSacFly('flyout', 'fly', [row('b', 0, 4)], 0)).toBe(false);
  });

  it('is false when the batter is not out', () => {
    expect(isSacFly('flyout', 'fly', [row('b', 0, 1), row('r3', 3, 4)], 0)).toBe(false);
  });

  it('is false when anyone else is out on the play', () => {
    expect(
      isSacFly('flyout', 'fly', [row('b', 0, null, true), row('r1', 1, null, true), row('r3', 3, 4)], 0)
    ).toBe(false);
  });

  it('is false for any result but a fly out', () => {
    for (const result of ['groundout', 'single', 'fielders_choice', 'reached_on_error'] as const) {
      expect(isSacFly(result, 'fly', scoring, 0)).toBe(false);
    }
  });

  it('is false when the ball type is not known', () => {
    expect(isSacFly('flyout', null, scoring, 0)).toBe(false);
  });
});

describe('sac fly in the at-bat that is sent', () => {
  const scoring = [row('b', 0, null, true), row('r3', 3, 4)];

  it('finalResult sends sac_fly for a qualifying fly out', () => {
    expect(finalResult('flyout', scoring, 0, 'fly')).toBe('sac_fly');
    expect(finalResult('flyout', scoring, 0, 'popup')).toBe('flyout');
    expect(finalResult('flyout', scoring)).toBe('flyout');
  });

  it('buildAtBat sends sac_fly with the run batted in', () => {
    const built = buildAtBat('flyout', scoring, 1, 'fly');

    expect(built.result).toBe('sac_fly');
    expect(built.rbi).toBe(1);
    expect(byId(built.advances, 'r3').advance_reason).toBe('tag_up');
  });

  it('buildAtBat leaves a fly out alone without the ball type, as before', () => {
    expect(buildAtBat('flyout', scoring, 0).result).toBe('flyout');
  });

  it('a third-out fly out cannot be a sac fly (the run is cancelled first)', () => {
    const built = buildAtBat('flyout', scoring, 2, 'fly');

    expect(built.result).toBe('flyout');
    expect(built.rbi).toBe(0);
  });
});
