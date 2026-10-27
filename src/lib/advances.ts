/**
 * Runner advances for a ball in play: the suggestion made when a result is chosen, and
 * the normalisation applied before the scorer's edited rows are sent to
 * `record_ball_in_play`. Pure functions, no I/O.
 *
 * The server only refuses what is impossible (a runner who is not where the row says,
 * two runners on a base, more than three outs). It does not decide forces or whether a
 * run counts on a third out, so `applyOutsRule` does that here.
 *
 * Every row has an `advance_reason` from the server's allowed list. Runners who simply
 * hold a base get a row too (`to_base = from_base`), so nothing is left to inference.
 */

import type { BattedBallType } from '@/lib/game-api';

export type Result =
  | 'single'
  | 'double'
  | 'triple'
  | 'home_run'
  | 'groundout'
  | 'flyout'
  | 'fielders_choice'
  | 'reached_on_error';

/**
 * What is actually sent: a groundout that retires two or three becomes a double or triple play,
 * and a fly out that meets the sacrifice-fly conditions (see `isSacFly`) becomes a sac fly.
 */
export type SentResult = Result | 'double_play' | 'triple_play' | 'sac_fly';

export type Advance = {
  runner_id: string;
  from_base: 0 | 1 | 2 | 3;
  to_base: 1 | 2 | 3 | 4 | null;
  is_out: boolean;
  advance_reason: string;
};

export type RunnerIds = { first: string | null; second: string | null; third: string | null };

const HIT_BASES: Partial<Record<Result, 1 | 2 | 3 | 4>> = {
  single: 1,
  double: 2,
  triple: 3,
  home_run: 4,
};

const OUT_TYPES: readonly Result[] = ['groundout', 'flyout', 'fielders_choice'];

type Base = 1 | 2 | 3;
type Occupant = { id: string; base: Base };

function occupants(runners: RunnerIds): Occupant[] {
  const list: Occupant[] = [];
  if (runners.first) list.push({ id: runners.first, base: 1 });
  if (runners.second) list.push({ id: runners.second, base: 2 });
  if (runners.third) list.push({ id: runners.third, base: 3 });
  return list;
}

/**
 * The server's `advance_reason` for a row, from the result and what happened to the runner.
 * The list has no "batter out" or "held" value, so those use `forced` (the batter is
 * always forced to run) and a runner moving up on a fly ball is `tag_up`.
 */
export function reasonFor(
  result: Result,
  from: 0 | 1 | 2 | 3,
  to: 1 | 2 | 3 | 4 | null
): string {
  switch (result) {
    case 'single':
    case 'double':
    case 'triple':
    case 'home_run':
      return 'hit';
    case 'reached_on_error':
      return 'error';
    case 'fielders_choice':
      return 'fielders_choice';
    case 'flyout':
      return from > 0 && to !== null && to > from ? 'tag_up' : 'forced';
    case 'groundout':
      return 'forced';
  }
}

function row(
  result: Result,
  runner_id: string,
  from_base: 0 | 1 | 2 | 3,
  to_base: 1 | 2 | 3 | 4 | null
): Advance {
  return {
    runner_id,
    from_base,
    to_base,
    is_out: to_base === null,
    advance_reason: reasonFor(result, from_base, to_base),
  };
}

/**
 * The most likely account of the play, for the scorer to correct. One row for the batter
 * and one for every occupied base, in base order (batter first).
 *
 * - Hits: the batter takes N bases and every runner moves N bases, capped at 4 (scored).
 * - `groundout` / `flyout`: the batter is out; runners hold.
 * - `fielders_choice`: the batter is safe at 1st and one runner is out. That is the runner
 *   on the lead FORCED base (a force chain runs up from 1st through consecutive occupied
 *   bases); with nobody forced (no runner on 1st) it is the lead runner on base; with the
 *   bases empty nobody is out. Other forced runners move up one base, the rest hold.
 * - `reached_on_error`: the batter is safe at 1st and runners move only when forced.
 */
export function suggestAdvances(result: Result, runners: RunnerIds, batterId: string): Advance[] {
  const on = occupants(runners);
  const hitBases = HIT_BASES[result];

  if (hitBases !== undefined) {
    const batterTo = hitBases;
    return [
      row(result, batterId, 0, batterTo),
      ...on.map(({ id, base }) => row(result, id, base, Math.min(4, base + hitBases) as 1 | 2 | 3 | 4)),
    ];
  }

  if (result === 'groundout' || result === 'flyout') {
    return [row(result, batterId, 0, null), ...on.map(({ id, base }) => row(result, id, base, base))];
  }

  // The force chain: bases 1..k that are all occupied, with the batter forcing from home.
  const forced = new Set<Base>();
  for (const base of [1, 2, 3] as const) {
    if (on.some((o) => o.base === base) && (base === 1 || forced.has((base - 1) as Base))) {
      forced.add(base);
    } else {
      break;
    }
  }

  if (result === 'reached_on_error') {
    return [
      row(result, batterId, 0, 1),
      ...on.map(({ id, base }) =>
        row(result, id, base, forced.has(base) ? ((base + 1) as 2 | 3 | 4) : base)
      ),
    ];
  }

  // fielders_choice
  const leadForced = forced.size > 0 ? (Math.max(...forced) as Base) : null;
  const outBase: Base | null = leadForced ?? (on.length > 0 ? on[on.length - 1].base : null);
  return [
    row(result, batterId, 0, 1),
    ...on.map(({ id, base }) => {
      if (base === outBase) return row(result, id, base, null);
      // Forced runners behind the retired one move up; with a retired lead runner that is all of them.
      return row(result, id, base, forced.has(base) && outBase !== null && base < outBase ? ((base + 1) as 2 | 3) : base);
    }),
  ];
}

/**
 * Normalises the scorer's rows before sending. When the play makes the third out of the
 * half inning and the result is an out-type (groundout, flyout, fielder's choice), no run
 * can score, so every safe runner at `to_base = 4` goes back to his own base (the batter
 * to 1st). The server refuses a runner moving backwards or two runners on one base, so
 * the safe runners are then re-seated from the highest starting base down: each keeps
 * the base the scorer gave him (or the cancelled run's base) when it is free, otherwise
 * he falls back toward his own base, and only if nothing at or past his own base is free
 * does he move up. The inning is over, so any valid arrangement is fine, and the runner
 * who started furthest ahead always keeps his own base ahead of one who moved onto it.
 * Hits and errors are left alone. Returns a new array.
 */
export function applyOutsRule(advances: Advance[], outsBefore: number, result: Result): Advance[] {
  const outs = advances.filter((a) => a.is_out).length;
  if (!OUT_TYPES.includes(result) || outsBefore + outs < 3) {
    return advances.map((a) => ({ ...a }));
  }

  const taken = new Set<number>();
  const rows = advances.map((a) => ({ ...a }));
  const safe = rows.filter((a) => !a.is_out).sort((x, y) => y.from_base - x.from_base);

  for (const a of safe) {
    const floor = Math.max(1, a.from_base);
    // The base he was given (or his own, when the run is cancelled), never past 3rd.
    const wanted = a.to_base === null || a.to_base === 4 ? floor : Math.max(floor, a.to_base);
    const candidates: number[] = [];
    for (let b = wanted; b >= floor; b -= 1) candidates.push(b);
    for (let b = wanted + 1; b <= 3; b += 1) candidates.push(b);
    const seat = candidates.find((b) => !taken.has(b)) ?? wanted;
    taken.add(seat);
    a.to_base = seat as 1 | 2 | 3;
  }
  return rows;
}

/**
 * True when the play is a sacrifice fly, by the database's rule (D-49, `record_ball_in_play`): a
 * fly out caught on a fly ball or line drive, fewer than two out before it, the batter the play's
 * only out, and a runner other than the batter scoring. The database decides this on its own
 * whatever the app sends; the app mirrors it to show "Sac fly" and send the matching result.
 */
export function isSacFly(
  result: Result,
  battedBallType: BattedBallType | null | undefined,
  advances: readonly Advance[],
  outsBefore: number
): boolean {
  if (result !== 'flyout' || (battedBallType !== 'fly' && battedBallType !== 'line')) return false;
  if (outsBefore >= 2) return false;
  const outs = advances.filter((a) => a.is_out);
  if (outs.length !== 1 || outs[0].from_base !== 0) return false;
  return advances.some((a) => a.from_base > 0 && !a.is_out && a.to_base === 4);
}

/**
 * A groundout that retires exactly two is a double play, three a triple play. With the outs before
 * the play and the ball type, a qualifying fly out is a sac fly.
 */
export function finalResult(
  result: Result,
  advances: Advance[],
  outsBefore?: number,
  battedBallType?: BattedBallType | null
): SentResult {
  if (result === 'flyout' && outsBefore !== undefined && isSacFly(result, battedBallType, advances, outsBefore)) {
    return 'sac_fly';
  }
  if (result !== 'groundout') return result;
  const outs = advances.filter((a) => a.is_out).length;
  if (outs === 2) return 'double_play';
  if (outs >= 3) return 'triple_play';
  return result;
}

/**
 * Runs batted in: the safe runners who score. None on an error or a double / triple play;
 * capped at the server's limit of 4.
 */
export function rbiFor(result: SentResult, advances: Advance[]): number {
  if (result === 'reached_on_error' || result === 'double_play' || result === 'triple_play') return 0;
  const runs = advances.filter((a) => !a.is_out && a.to_base === 4).length;
  return Math.min(4, runs);
}

/** A reason the rows cannot be sent (shown to the scorer), or null when they are fine. */
export function advancesProblem(advances: Advance[], outsBefore: number): string | null {
  const outs = advances.filter((a) => a.is_out).length;
  if (outsBefore + outs > 3) return 'That would be more than three outs in the inning.';
  if (advances.some((a) => !a.is_out && a.to_base !== null && a.to_base < a.from_base)) {
    return 'A runner cannot move backwards.';
  }
  const ends = advances
    .filter((a) => !a.is_out && a.to_base !== null && a.to_base < 4)
    .map((a) => a.to_base);
  if (new Set(ends).size !== ends.length) return 'Two runners cannot end on the same base.';
  return null;
}

/**
 * Everything sent with an at-bat, from the scorer's edited rows: the third-out rule, the
 * double / triple play or sac fly result, a valid reason on every row, and the RBI.
 */
export function buildAtBat(
  result: Result,
  advances: Advance[],
  outsBefore: number,
  battedBallType?: BattedBallType | null
): { result: SentResult; advances: Advance[]; rbi: number } {
  const ruled = applyOutsRule(advances, outsBefore, result);
  const withReasons = ruled.map((a) => ({
    ...a,
    advance_reason: reasonFor(result, a.from_base, a.to_base),
  }));
  const sent = finalResult(result, withReasons, outsBefore, battedBallType);
  return { result: sent, advances: withReasons, rbi: rbiFor(sent, withReasons) };
}
