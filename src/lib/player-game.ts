/**
 * One player's game, play by play (D-147): their at-bats, their base running, the plays they made
 * in the field and the batters they faced. Built from the game's live play-by-play feed, so
 * undone plays never show. Pure functions.
 */
import { formatHalfInning } from '@/lib/game-state';
import { describePlay, type NameOf, type PlayByPlayRow } from '@/lib/play-by-play';

/** A runner row of one play (`runner_advances`), with its play's event. */
export type RunnerMove = {
  eventId: string;
  fromBase: number;
  toBase: number | null;
  isOut: boolean;
  reason: string | null;
};

/** A fielding credit of one play (`fielding_credits`), with its play's event. */
export type FieldingMove = { eventId: string; position: string | null; creditType: string };

export type InsightItem = { key: string; when: string; text: string; tags: string[]; eventId?: string };

/** One marked pitch of an at-bat, numbered as thrown (D-154). */
export type AtBatPitch = { pitchNumber: number; outcome: string; zoneX: number; zoneY: number };
/** What an at-bat's expanded row draws: its marked pitches and, when put in play, where the ball went. */
export type AtBatDetail = {
  pitches: AtBatPitch[];
  hit: { x: number; y: number; trajectory: string } | null;
  /** The count before the at-bat's last live pitch, as "2-1" (D-158); null with no pitches recorded. */
  countWas: string | null;
};

export type PlayerGameInsights = {
  atBats: InsightItem[];
  running: InsightItem[];
  fielding: InsightItem[];
  pitching: InsightItem[];
  /** Times the player crossed the plate, including on their own home run. */
  runs: number;
  fieldingTotals: { po: number; a: number; e: number };
};

const BASE = ['home', '1st', '2nd', '3rd', 'home'];

const REASON: Record<string, string> = {
  hit: 'on a hit',
  walk: 'on a walk',
  error: 'on an error',
  wild_pitch: 'on a wild pitch',
  passed_ball: 'on a passed ball',
  fielders_choice: "on a fielder's choice",
  forced: 'on a force',
  balk: 'on a balk',
  tag_up: 'after tagging up',
  defensive_indifference: 'on defensive indifference',
};

/** "Stole 2nd", "Scored on a wild pitch", "Caught stealing 3rd", "Out at home". */
export function runnerText(move: RunnerMove, playType: string | null): string {
  if (move.isOut) {
    if (move.reason === 'caught_stealing' || playType === 'caught_stealing') return `Caught stealing ${BASE[move.fromBase + 1] ?? ''}`.trim();
    if (move.reason === 'pickoff' || playType === 'pickoff') return `Picked off ${BASE[move.fromBase]}`;
    return move.fromBase === 0 ? 'Out' : `Out from ${BASE[move.fromBase]}`;
  }
  const to = move.toBase ?? move.fromBase;
  if (move.reason === 'steal' || playType === 'stolen_base') return to === 4 ? 'Stole home' : `Stole ${BASE[to]}`;
  const why = move.reason ? REASON[move.reason] : undefined;
  const verb = to === 4 ? 'Scored' : `Took ${BASE[to]}`;
  return why ? `${verb} ${why}` : verb;
}

const CREDIT: Record<string, string> = { putout: 'Putout', assist: 'Assist', error: 'Error' };

export function buildPlayerGame(input: {
  playerId: string;
  /** The game's live feed, any order. */
  feed: readonly PlayByPlayRow[];
  /** RBI per plate appearance result event. */
  rbiByEvent: ReadonlyMap<string, number>;
  runnerMoves: readonly RunnerMove[];
  fieldingMoves: readonly FieldingMove[];
  name: NameOf;
}): PlayerGameInsights {
  const { playerId, name } = input;
  const feed = [...input.feed].sort((a, b) => a.seq - b.seq);
  const byEvent = new Map(feed.map((r) => [r.event_id, r]));
  const when = (row: PlayByPlayRow) =>
    row.inning_number !== null && (row.half === 'top' || row.half === 'bottom')
      ? formatHalfInning(row.inning_number, row.half)
      : '';
  const bySeq = (a: { seq: number }, b: { seq: number }) => a.seq - b.seq;

  const atBats: InsightItem[] = feed
    .filter((r) => r.event_type === 'pa_end' && r.batter_id === playerId && r.result !== 'inning_ended')
    .map((r) => {
      const rbi = r.event_id ? (input.rbiByEvent.get(r.event_id) ?? 0) : 0;
      const tags = [];
      if (rbi > 0) tags.push(rbi === 1 ? '1 RBI' : `${rbi} RBI`);
      if (r.pitcher_id) tags.push(`vs ${name(r.pitcher_id)}`);
      return { key: `ab-${r.seq}`, when: when(r), text: describePlay(r, name), tags, eventId: r.event_id ?? undefined };
    });

  let runs = 0;
  const running = input.runnerMoves
    .map((m) => ({ m, row: byEvent.get(m.eventId) }))
    .filter((x): x is { m: RunnerMove; row: PlayByPlayRow } => x.row !== undefined)
    .filter(({ m }) => {
      if (!m.isOut && m.toBase === 4) runs += 1;
      // The batter's own trip to a base is the at-bat; only a home run or an out on the bases
      // after it shows here.
      return m.fromBase > 0;
    })
    .sort((a, b) => bySeq(a.row, b.row))
    .map(({ m, row }, i) => ({
      key: `run-${row.seq}-${i}`,
      when: when(row),
      text: runnerText(m, row.result),
      tags: row.event_type === 'pa_end' && row.batter_id ? [`${name(row.batter_id)} batting`] : [],
    }));

  const fieldingTotals = { po: 0, a: 0, e: 0 };
  const fielding = input.fieldingMoves
    .map((f) => ({ f, row: byEvent.get(f.eventId) }))
    .filter((x): x is { f: FieldingMove; row: PlayByPlayRow } => x.row !== undefined)
    .sort((a, b) => bySeq(a.row, b.row))
    .map(({ f, row }, i) => {
      if (f.creditType === 'putout') fieldingTotals.po += 1;
      else if (f.creditType === 'assist') fieldingTotals.a += 1;
      else if (f.creditType === 'error') fieldingTotals.e += 1;
      const label = CREDIT[f.creditType] ?? f.creditType;
      return {
        key: `field-${row.seq}-${i}`,
        when: when(row),
        text: describePlay(row, name),
        tags: [f.position ? `${label} at ${f.position}` : label],
      };
    });

  const pitching = feed
    .filter(
      (r) =>
        r.pitcher_id === playerId &&
        ((r.event_type === 'pa_end' && r.result !== 'inning_ended') ||
          (r.event_type === 'baserunning' && (r.result === 'wild_pitch' || r.result === 'balk')))
    )
    .map((r) => ({ key: `pit-${r.seq}`, when: when(r), text: describePlay(r, name), tags: [] }));

  return { atBats, running, fielding, pitching, runs, fieldingTotals };
}
