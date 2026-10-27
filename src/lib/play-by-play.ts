/**
 * The play-by-play feed: plain-text descriptions of `v_play_by_play` rows (D-66 builds the
 * fielding text server side) and the grouping by half inning, newest first. Pure functions.
 */
import type { Database } from '@/lib/database.types';

export type PlayByPlayRow = Database['public']['Views']['v_play_by_play']['Row'];
export type NameOf = (playerId: string | null) => string;

/** Past-tense phrase per plate appearance result (the plate_appearances.result CHECK). */
const PA_PHRASE: Record<string, string> = {
  single: 'singled',
  double: 'doubled',
  triple: 'tripled',
  home_run: 'homered',
  walk: 'walked',
  intentional_walk: 'was intentionally walked',
  hbp: 'was hit by a pitch',
  strikeout_swinging: 'struck out swinging',
  strikeout_looking: 'struck out looking',
  strikeout_dropped_third: 'struck out and reached on a dropped third strike',
  groundout: 'grounded out',
  flyout: 'flied out',
  lineout: 'lined out',
  popout: 'popped out',
  sac_fly: 'hit a sacrifice fly',
  sac_bunt: 'sacrificed',
  fielders_choice: 'reached on a fielder’s choice',
  reached_on_error: 'reached on an error',
  double_play: 'grounded into a double play',
  triple_play: 'grounded into a triple play',
  catcher_interference: 'reached on catcher’s interference',
  inning_ended: 'was left on deck',
};

/** The phrase for a baserunning event; the runner is not in the view, so no name. */
const RUNNER_PHRASE: Record<string, string> = {
  stolen_base: 'Stolen base',
  caught_stealing: 'Caught stealing',
  wild_pitch: 'Wild pitch',
  passed_ball: 'Passed ball',
  pickoff: 'Pickoff',
  balk: 'Balk',
  defensive_indifference: 'Defensive indifference',
  advance_on_error: 'Advance on error',
};

function runsText(runs: number): string {
  return runs === 1 ? '1 run scores' : `${runs} runs score`;
}

function substitution(row: PlayByPlayRow, name: NameOf): string {
  const inn = name(row.player_in_id);
  const out = name(row.player_out_id);
  const pos = row.new_position ? ` (${row.new_position})` : '';
  switch (row.result) {
    case 'pitching_change':
      return `Pitching change: ${inn} replaces ${out}`;
    case 'pinch_hit':
      return `Pinch hitter: ${inn} for ${out}`;
    case 'pinch_run':
      return `Pinch runner: ${inn} for ${out}`;
    case 'courtesy_runner':
      return `Courtesy runner: ${inn} for ${out}`;
    case 'defensive':
      return `Defensive change: ${inn} replaces ${out}${pos}`;
    case 're_entry':
      return `Re-entry: ${inn} replaces ${out}${pos}`;
    default:
      return 'Substitution';
  }
}

/** One line for a feed row, e.g. "Smith singled", "Jones grounded out 6-3", "Pitching change: Diaz replaces Kim". */
export function describePlay(row: PlayByPlayRow, name: NameOf): string {
  const runs = row.runs_scored ?? 0;
  const withRuns = (text: string) => (runs > 0 ? `${text}, ${runsText(runs)}` : text);
  switch (row.event_type) {
    case 'pa_end': {
      const phrase = row.result ? PA_PHRASE[row.result] : undefined;
      if (!phrase) return withRuns('Play');
      const fielding = row.fielding ? ` ${row.fielding}` : '';
      return withRuns(`${name(row.batter_id)} ${phrase}${fielding}`);
    }
    case 'baserunning': {
      const phrase = row.result ? RUNNER_PHRASE[row.result] : undefined;
      return withRuns(phrase ?? 'Play');
    }
    case 'substitution':
      return substitution(row, name);
    case 'inning_end':
      return 'Inning over';
    case 'game_start':
      return 'Game started';
    case 'game_end':
      return 'Game over';
    default:
      return withRuns('Play');
  }
}

export type PlayGroup = {
  key: string;
  /** Null for the rows outside any inning (game start and end). */
  inning: number | null;
  half: 'top' | 'bottom' | null;
  /** Newest first. */
  rows: PlayByPlayRow[];
};

/** Groups the feed by half inning, newest group and newest row first. */
export function groupPlays(rows: readonly PlayByPlayRow[]): PlayGroup[] {
  const sorted = [...rows].sort((a, b) => b.seq - a.seq);
  const groups: PlayGroup[] = [];
  for (const row of sorted) {
    const half = row.half === 'top' || row.half === 'bottom' ? row.half : null;
    const key = row.inning_number !== null && half ? `${row.inning_number}-${half}` : 'game';
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.rows.push(row);
    } else {
      groups.push({ key, inning: key === 'game' ? null : row.inning_number, half: key === 'game' ? null : half, rows: [row] });
    }
  }
  return groups;
}
