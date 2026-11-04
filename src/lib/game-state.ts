/**
 * The shape returned by the `get_game_state` RPC (supabase/migrations/20261016000100_scoring_rpcs.sql).
 * The generated Supabase type for it is `Json`; this is the one place it is narrowed.
 *
 * A game that has not been started has no half inning yet, so `inning`, `half`,
 * `batting_team_id`, `fielding_team_id`, `batter`, `on_deck` and `in_hole` are all
 * null and `linescore` is empty. Once started they are always set.
 */
export type GameStatus =
  | 'scheduled'
  | 'in_progress'
  | 'final'
  | 'suspended'
  | 'forfeited'
  | 'postponed'
  | 'cancelled';
export type Half = 'top' | 'bottom';
export type Outs = 0 | 1 | 2 | 3;

export type LineupSpot = { player_id: string; batting_order: number };
export type LinescoreEntry = { inning: number; half: Half; runs: number };
/** What the scoring screens show for a player id. */
/** A player as a game shows them. `bats` is the player's batting side when it is known. */
export type PlayerInfo = {
  /** For a light player (name-only side) already the display name, jersey included. */
  name: string;
  jersey: string | null;
  bats?: 'L' | 'R' | 'S' | null;
  /** A light player or placeholder of a name-only side: `name` already carries the jersey. */
  light?: boolean;
};
export type Runners = { first: string | null; second: string | null; third: string | null };

/** Why the game could be ended now: the mercy rule, or regulation play is complete. */
export type EndReason = 'mercy' | 'regulation';
/** The fielding team's pitcher and his pitches in this game. */
export type PitcherLine = { player_id: string; pitches: number };
/** One tier of the rest ladder in the game's ruleset snapshot: throw `min_pitches` or more, rest `rest_days`. */
export type RestRule = { min_pitches: number; rest_days: number };

export type GameState = {
  status: GameStatus;
  inning: number | null;
  half: Half | null;
  outs: Outs;
  balls: number;
  strikes: number;
  fouls: number;
  score: { home: number; away: number };
  linescore: LinescoreEntry[];
  runners: Runners;
  batting_team_id: string | null;
  fielding_team_id: string | null;
  batter: LineupSpot | null;
  on_deck: LineupSpot | null;
  in_hole: LineupSpot | null;
  pa_open: boolean;
  pitch_number_in_pa: number;
  /** Bumped by every scoring write; sent back as `p_expected_version` so a stale screen is refused. */
  version: number;
  /** The fielding team's pitcher; null before the game starts. */
  pitcher: PitcherLine | null;
  /** The game's pitches-per-outing limit (from its ruleset snapshot); null when there is none. */
  pitch_limit: number | null;
  /** The rest ladder from the ruleset snapshot, highest pitch count first as stored; empty when there is none. */
  rest_rules: RestRule[];
  /** True once the pitcher is at the limit and no at-bat is open: the next pitch needs a pitching change. */
  pitcher_change_required: boolean;
  /** Set when the game could be ended; nothing is ended automatically. */
  end_reason: EndReason | null;
};

const STATUSES: readonly GameStatus[] = [
  'scheduled',
  'in_progress',
  'final',
  'suspended',
  'forfeited',
  'postponed',
  'cancelled',
];
const HALVES: readonly Half[] = ['top', 'bottom'];
const END_REASONS: readonly EndReason[] = ['mercy', 'regulation'];

function fail(path: string, expected: string): never {
  throw new Error(`Invalid game state: "${path}" should be ${expected}.`);
}

function missing(path: string): never {
  throw new Error(`Invalid game state: missing "${path}".`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The value at `key`, which must be present (null is fine, undefined is not). */
function field(obj: Record<string, unknown>, key: string, prefix: string): unknown {
  const value = obj[key];
  if (value === undefined) missing(`${prefix}${key}`);
  return value;
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(path, 'an object');
  return value;
}

function count(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    fail(path, 'a whole number, zero or more');
  }
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    fail(path, `one of ${allowed.join(', ')}`);
  }
  return value as T;
}

function idOrNull(value: unknown, path: string): string | null {
  if (value !== null && typeof value !== 'string') fail(path, 'a string or null');
  return value;
}

function spot(value: unknown, path: string): LineupSpot | null {
  if (value === null) return null;
  const obj = record(value, path);
  const playerId = field(obj, 'player_id', `${path}.`);
  if (typeof playerId !== 'string') fail(`${path}.player_id`, 'a string');
  return {
    player_id: playerId,
    batting_order: count(field(obj, 'batting_order', `${path}.`), `${path}.batting_order`),
  };
}

function pitcherLine(value: unknown): PitcherLine | null {
  if (value === null) return null;
  const obj = record(value, 'pitcher');
  const playerId = field(obj, 'player_id', 'pitcher.');
  if (typeof playerId !== 'string') fail('pitcher.player_id', 'a string');
  return { player_id: playerId, pitches: count(field(obj, 'pitches', 'pitcher.'), 'pitcher.pitches') };
}

const isWhole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/**
 * The ladder is the snapshot's JSON, which the database does not shape-check, so an entry that is
 * not a pair of whole numbers is dropped (as `parseRestTiers` does for the rules screen). The key
 * itself must be an array: `get_game_state` always sends one.
 */
function restRules(value: unknown): RestRule[] {
  if (!Array.isArray(value)) fail('rest_rules', 'an array');
  return value.flatMap((tier: unknown): RestRule[] => {
    if (!isRecord(tier)) return [];
    const { min_pitches, rest_days } = tier;
    return isWhole(min_pitches) && isWhole(rest_days) ? [{ min_pitches, rest_days }] : [];
  });
}

/**
 * Validates the JSON returned by `get_game_state` and returns it typed. Throws an
 * Error naming the first missing or invalid key, so a server/client mismatch fails
 * loudly instead of rendering nonsense.
 */
export function parseGameState(json: unknown): GameState {
  if (!isRecord(json)) fail('(root)', 'an object');
  const get = (key: string) => field(json, key, '');

  const status = oneOf(get('status'), STATUSES, 'status');

  const inningRaw = get('inning');
  const inning = inningRaw === null ? null : count(inningRaw, 'inning');
  const halfRaw = get('half');
  const half = halfRaw === null ? null : oneOf(halfRaw, HALVES, 'half');

  const outs = count(get('outs'), 'outs');
  if (outs > 3) fail('outs', 'between 0 and 3');

  const scoreObj = record(get('score'), 'score');
  const score = {
    home: count(field(scoreObj, 'home', 'score.'), 'score.home'),
    away: count(field(scoreObj, 'away', 'score.'), 'score.away'),
  };

  const linescoreRaw = get('linescore');
  if (!Array.isArray(linescoreRaw)) fail('linescore', 'an array');
  const linescore = linescoreRaw.map((entry: unknown, i): LinescoreEntry => {
    const path = `linescore[${i}]`;
    const obj = record(entry, path);
    return {
      inning: count(field(obj, 'inning', `${path}.`), `${path}.inning`),
      half: oneOf(field(obj, 'half', `${path}.`), HALVES, `${path}.half`),
      runs: count(field(obj, 'runs', `${path}.`), `${path}.runs`),
    };
  });

  const runnersObj = record(get('runners'), 'runners');
  const runners: Runners = {
    first: idOrNull(field(runnersObj, 'first', 'runners.'), 'runners.first'),
    second: idOrNull(field(runnersObj, 'second', 'runners.'), 'runners.second'),
    third: idOrNull(field(runnersObj, 'third', 'runners.'), 'runners.third'),
  };

  const paOpen = get('pa_open');
  if (typeof paOpen !== 'boolean') fail('pa_open', 'true or false');

  const limitRaw = get('pitch_limit');
  const pitchLimit = limitRaw === null ? null : count(limitRaw, 'pitch_limit');
  const changeRequired = get('pitcher_change_required');
  if (typeof changeRequired !== 'boolean') fail('pitcher_change_required', 'true or false');
  const endReasonRaw = get('end_reason');
  const endReason = endReasonRaw === null ? null : oneOf(endReasonRaw, END_REASONS, 'end_reason');

  return {
    status,
    inning,
    half,
    outs: outs as Outs,
    balls: count(get('balls'), 'balls'),
    strikes: count(get('strikes'), 'strikes'),
    fouls: count(get('fouls'), 'fouls'),
    score,
    linescore,
    runners,
    batting_team_id: idOrNull(get('batting_team_id'), 'batting_team_id'),
    fielding_team_id: idOrNull(get('fielding_team_id'), 'fielding_team_id'),
    batter: spot(get('batter'), 'batter'),
    on_deck: spot(get('on_deck'), 'on_deck'),
    in_hole: spot(get('in_hole'), 'in_hole'),
    pa_open: paOpen,
    pitch_number_in_pa: count(get('pitch_number_in_pa'), 'pitch_number_in_pa'),
    version: count(get('version'), 'version'),
    pitcher: pitcherLine(get('pitcher')),
    pitch_limit: pitchLimit,
    rest_rules: restRules(get('rest_rules')),
    pitcher_change_required: changeRequired,
    end_reason: endReason,
  };
}

export function ordinal(n: number): string {
  const teen = n % 100;
  if (teen >= 11 && teen <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** "Top 3rd" / "Bottom 3rd". */
export function formatHalfInning(inning: number, half: Half): string {
  return `${half === 'top' ? 'Top' : 'Bottom'} ${ordinal(inning)}`;
}

/** Spoken description of the base state, e.g. "Runners on first and third". */
export function runnersLabel(runners: Runners): string {
  const occupied = (['first', 'second', 'third'] as const).filter((base) => runners[base] !== null);
  if (occupied.length === 0) return 'Bases empty';
  if (occupied.length === 3) return 'Bases loaded';
  if (occupied.length === 1) return `Runner on ${occupied[0]}`;
  return `Runners on ${occupied[0]} and ${occupied[1]}`;
}

/**
 * True when a plate appearance is open and at least one pitch has been thrown.
 * `end_game` leaves such an at-bat open on the server, so the client refuses it.
 */
export function isMidAtBat(state: Pick<GameState, 'pa_open' | 'pitch_number_in_pa'>): boolean {
  return state.pa_open && state.pitch_number_in_pa > 0;
}
