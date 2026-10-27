/**
 * Baserunning events between pitches (a steal, a wild pitch, a balk and the rest): the
 * suggestion made when a kind is chosen, and the check that mirrors `record_runner_event`
 * (supabase/migrations/20261026000300_baserunning_events.sql) so a refusal is plain text on the
 * sheet, never a server error. Pure functions, no I/O.
 *
 * One kind per event (D-48). A runner who is not listed is not involved and holds his base.
 */
import type { Advance, RunnerIds } from '@/lib/advances';

export type RunnerEventKind =
  | 'stolen_base'
  | 'caught_stealing'
  | 'wild_pitch'
  | 'passed_ball'
  | 'pickoff'
  | 'balk'
  | 'defensive_indifference'
  | 'advance_on_error';

export const RUNNER_EVENT_KINDS: readonly { value: RunnerEventKind; label: string }[] = [
  { value: 'stolen_base', label: 'Stolen base' },
  { value: 'caught_stealing', label: 'Caught stealing' },
  { value: 'wild_pitch', label: 'Wild pitch' },
  { value: 'passed_ball', label: 'Passed ball' },
  { value: 'pickoff', label: 'Pickoff' },
  { value: 'balk', label: 'Balk' },
  { value: 'defensive_indifference', label: 'Defensive indifference' },
  { value: 'advance_on_error', label: 'Advance on error' },
];

/** One row of the call: where a runner was and where he went (null and `is_out` when he was put out). */
export type RunnerMove = {
  runner_id: string;
  from_base: 1 | 2 | 3;
  to_base: 2 | 3 | 4 | null;
  is_out: boolean;
};

type Base = 1 | 2 | 3;

/** The runners on base, lead runner (3rd) first. */
function leadFirst(runners: RunnerIds): { id: string; base: Base }[] {
  const list: { id: string; base: Base }[] = [];
  if (runners.third) list.push({ id: runners.third, base: 3 });
  if (runners.second) list.push({ id: runners.second, base: 2 });
  if (runners.first) list.push({ id: runners.first, base: 1 });
  return list;
}

const up = (id: string, base: Base): RunnerMove => ({
  runner_id: id,
  from_base: base,
  to_base: (base + 1) as 2 | 3 | 4,
  is_out: false,
});

/**
 * The most likely account of an event, for the scorer to correct. Lead runner first.
 *
 * - Stolen base: the trailing runner whose next base is open moves up one (with runners on 1st
 *   and 3rd, the runner on 1st takes 2nd). A steal of home, which scores a run on one tap, is
 *   suggested only when no other runner can steal.
 * - Caught stealing and pickoff: the lead runner is out.
 * - Balk: every runner moves up one (the database requires exactly that).
 * - Wild pitch, passed ball, defensive indifference, advance on error: every runner moves up one.
 */
export function suggestRunnerMoves(kind: RunnerEventKind, runners: RunnerIds): RunnerMove[] {
  const lead = leadFirst(runners);
  if (lead.length === 0) return [];

  switch (kind) {
    case 'stolen_base': {
      const taken = new Set<number>(lead.map((r) => r.base));
      const trailing = [...lead].reverse();
      const stealer =
        trailing.find((r) => r.base !== 3 && !taken.has(r.base + 1)) ?? lead.find((r) => r.base === 3);
      return stealer ? [up(stealer.id, stealer.base)] : [];
    }
    case 'caught_stealing':
    case 'pickoff':
      return [{ runner_id: lead[0].id, from_base: lead[0].base, to_base: null, is_out: true }];
    default:
      return lead.map((r) => up(r.id, r.base));
  }
}

function labelOf(kind: RunnerEventKind): string {
  return (RUNNER_EVENT_KINDS.find((k) => k.value === kind)?.label ?? kind).toLowerCase();
}

function withArticle(text: string): string {
  return `${/^[aeiou]/.test(text) ? 'An' : 'A'} ${text}`;
}

/**
 * A reason the event cannot be sent (shown to the scorer), or null when it is fine. The exact
 * mirror of the database's rules, in plain words. `runners` (the bases now) lets it also catch a
 * runner who ends on a base an unmoved runner still holds.
 */
export function runnerEventProblem(
  kind: RunnerEventKind,
  moves: readonly RunnerMove[],
  outsBefore: number,
  runners?: RunnerIds
): string | null {
  const label = labelOf(kind);
  const outs = moves.filter((m) => m.is_out).length;

  if (kind === 'caught_stealing' || kind === 'pickoff') {
    if (moves.length === 0) return `${withArticle(label)} needs the runner who was put out.`;
    if (moves.length !== 1 || outs !== 1) return `${withArticle(label)} puts out exactly one runner.`;
  } else {
    if (moves.length === 0) return `${withArticle(label)} needs at least one runner to move.`;
    if (outs > 0) return `No runner is out on a ${label}.`;
  }

  if (kind === 'balk' && moves.some((m) => m.to_base !== m.from_base + 1)) {
    return 'On a balk each runner moves up exactly one base.';
  }
  for (const m of moves) {
    if (!m.is_out && (m.to_base === null || m.to_base <= m.from_base)) {
      return 'A runner has to move forward.';
    }
  }

  // Bases 1..3 after the event: nobody may share one, and an unmoved runner still holds his.
  const ends = moves.filter((m) => !m.is_out && m.to_base !== null && m.to_base < 4).map((m) => m.to_base);
  const unmoved: number[] = [];
  if (runners) {
    const moved = new Set(moves.map((m) => m.runner_id));
    for (const [base, id] of [[1, runners.first], [2, runners.second], [3, runners.third]] as const) {
      if (id && !moved.has(id)) unmoved.push(base);
    }
  }
  if (new Set([...ends, ...unmoved]).size !== ends.length + unmoved.length) {
    return 'Two runners cannot end on the same base.';
  }

  if (outsBefore + outs > 3) return 'That would be more than three outs in the inning.';
  return null;
}

/**
 * One draft row for every runner on base, lead runner last (base order), for the runner rows.
 * A runner with no move holds (`to_base` = `from_base`); `advance_reason` is unused here.
 */
export function runnerRows(runners: RunnerIds, moves: readonly RunnerMove[]): Advance[] {
  const rows: Advance[] = [];
  for (const [base, id] of [[1, runners.first], [2, runners.second], [3, runners.third]] as const) {
    if (!id) continue;
    const found = moves.find((m) => m.runner_id === id);
    rows.push({
      runner_id: id,
      from_base: base,
      to_base: found ? found.to_base : base,
      is_out: found?.is_out ?? false,
      advance_reason: '',
    });
  }
  return rows;
}

/** The moves to send from the draft rows, lead runner first: only runners who moved or were put out. */
export function movesFromRows(rows: readonly Advance[]): RunnerMove[] {
  const moves: RunnerMove[] = [];
  for (const row of [...rows].sort((a, b) => b.from_base - a.from_base)) {
    if (row.from_base === 0) continue;
    const from = row.from_base;
    if (row.is_out) {
      moves.push({ runner_id: row.runner_id, from_base: from, to_base: null, is_out: true });
    } else if (row.to_base !== null && row.to_base > from) {
      moves.push({ runner_id: row.runner_id, from_base: from, to_base: row.to_base as 2 | 3 | 4, is_out: false });
    }
  }
  return moves;
}
