import { FriendlyError } from '@/lib/friendly-error';
import {
  REST_OVERRIDE_STAFF_ONLY_MESSAGE,
  REST_OVERRIDE_STAFF_ONLY_PHRASE,
  REST_REASON_MESSAGE,
  REST_REASON_PHRASE,
} from '@/lib/pitch-rules';

export type LineupSlot = {
  batting_order: number;
  player_id: string;
  /** Null for a name-only side's slot until it has a position (lineup_slots.fielding_position is nullable). */
  fielding_position: string | null;
};

export type LineupValidation = { ok: true } | { ok: false; errors: string[] };

/** Minimum batting slots for this pass; a ruleset may relax it later. There is no maximum. */
export const MIN_LINEUP_SLOTS = 9;

/** Shown instead of the default lineup editor (and as the team page's hint) when fewer than nine players are available. */
export const SMALL_ROSTER_MESSAGE = `Add at least ${MIN_LINEUP_SLOTS} players to this team's roster to set a default lineup.`;

/** The nine positions every lineup must fill exactly once (DH and EH are extra hitters, not fielders). */
export const FIELDING_POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'] as const;

/** Extra hitters may repeat freely; every other position (including DH) appears once. */
const REPEATABLE_POSITIONS = new Set(['EH']);

/**
 * Checks a batting order and reports every problem found, in a stable order.
 * Each failure kind has its own message so the UI can show them as a list.
 */
export function validateLineup(slots: LineupSlot[]): LineupValidation {
  const errors: string[] = [];

  if (slots.length < MIN_LINEUP_SLOTS) {
    errors.push(`The lineup needs at least ${MIN_LINEUP_SLOTS} players.`);
  }

  const playerIds = slots.map((s) => s.player_id);
  if (new Set(playerIds).size !== playerIds.length) {
    errors.push('A player is in the lineup more than once.');
  }

  const seen = new Set<string>();
  const repeated: string[] = [];
  for (const { fielding_position: position } of slots) {
    if (position === null || REPEATABLE_POSITIONS.has(position)) continue;
    if (seen.has(position) && !repeated.includes(position)) repeated.push(position);
    seen.add(position);
  }
  if (repeated.length > 0) {
    errors.push(`A fielding position is used more than once: ${repeated.join(', ')}.`);
  }

  const missing = FIELDING_POSITIONS.filter((p) => !slots.some((s) => s.fielding_position === p));
  if (missing.length > 0) {
    errors.push(`Every fielding position needs a player. Missing: ${missing.join(', ')}.`);
  }

  const orders = slots.map((s) => s.batting_order).sort((a, b) => a - b);
  if (orders.some((order, index) => order !== index + 1)) {
    errors.push('The batting order must run 1, 2, 3 with no gaps or repeats.');
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/** A batting slot while the lineup is being built; either field may still be unchosen. */
export type DraftSlot = { player_id: string | null; fielding_position: string | null };

export function emptyDraft(count = MIN_LINEUP_SLOTS): DraftSlot[] {
  return Array.from({ length: count }, () => ({ player_id: null, fielding_position: null }));
}

/**
 * Validates an in-progress lineup. Complete slots become `LineupSlot`s numbered
 * from 1 in order; slots missing a player or position are reported as one error
 * and left out before `validateLineup` runs on the rest.
 */
export function validateDraft(draft: DraftSlot[]): { slots: LineupSlot[]; errors: string[] } {
  const slots: LineupSlot[] = [];
  let incomplete = 0;
  for (const slot of draft) {
    if (slot.player_id && slot.fielding_position) {
      slots.push({
        batting_order: slots.length + 1,
        player_id: slot.player_id,
        fielding_position: slot.fielding_position,
      });
    } else {
      incomplete += 1;
    }
  }

  const errors: string[] = [];
  if (incomplete > 0) {
    errors.push(
      incomplete === 1
        ? '1 slot still needs a player and a position. Fill or remove it.'
        : `${incomplete} slots still need a player and a position. Fill or remove them.`
    );
  }
  const result = validateLineup(slots);
  if (!result.ok) errors.push(...result.errors);
  return { slots, errors };
}

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

function codeAndMessage(error: unknown): { code: string | null; message: string } {
  const e = error as ErrorLike;
  return {
    code: e && typeof e.code === 'string' ? e.code : null,
    message: e && typeof e.message === 'string' ? e.message : '',
  };
}

export const NOT_ON_ROSTER_MESSAGE =
  "A player in this lineup isn't on the team's roster this season any more. Pick someone else.";
export const IN_OTHER_LINEUP_MESSAGE =
  "A player in this lineup is already in the other team's lineup. Pick someone else.";
export const SEASON_ARCHIVED_LINEUP_MESSAGE =
  "This game's season is archived, so its lineups can't change and it can't be started.";
export const NINE_POSITIONS_MESSAGE =
  'Every fielding position (P, C, 1B, 2B, 3B, SS, LF, CF, RF) needs exactly one player.';
export const START_NINE_POSITIONS_MESSAGE =
  'Both lineups need all nine fielding positions filled before the game can start.';
export const STALE_LINEUP_START_MESSAGE =
  'A lineup has a player who left the roster or is in both lineups. Fix the lineups, then start the game.';

export const STALE_LINEUP_MESSAGE = 'Someone else changed this lineup. Go back, open the lineup again and redo your changes.';
export const SAVE_LINEUP_FALLBACK = "Couldn't save the lineup. Check your connection and try again.";
export const START_GAME_FALLBACK = "Couldn't start the game. Check your connection and try again.";

/**
 * Plain text for a failed `save_lineup`, never the database's own words: `42501` the caller may
 * not edit that lineup, `55000` the game's season is archived ("… is archived …") or the game is
 * no longer `scheduled`, `22023` a slot problem (a repeated player, a player not active on the
 * team's roster in the game's season, or one already in the other lineup each get their own
 * line; the wording is pinned in supabase/tests/24_lineup_eligibility_test.sql), `23514` an
 * integrity trigger (a team not in the game). A code-less error is shown only when it is a
 * `FriendlyError`.
 */
export function saveLineupErrorMessage(error: unknown): string {
  const { code, message } = codeAndMessage(error);
  switch (code) {
    case null:
      return error instanceof FriendlyError && message ? message : SAVE_LINEUP_FALLBACK;
    case '40001':
      return STALE_LINEUP_MESSAGE;
    case '42501':
      return "You can't edit this lineup.";
    case '55000':
      return /archived/.test(message)
        ? SEASON_ARCHIVED_LINEUP_MESSAGE
        : 'Lineups can be changed only while the game is scheduled. This game has started or been moved.';
    case '22023':
      if (/listed twice/.test(message)) return 'A player is in the lineup more than once.';
      if (/every fielding position|used more than once/.test(message)) return NINE_POSITIONS_MESSAGE;
      if (/not active on this team's roster/.test(message)) return NOT_ON_ROSTER_MESSAGE;
      if (/other team's lineup/.test(message)) return IN_OTHER_LINEUP_MESSAGE;
      return "That lineup isn't valid. Check every slot has one player and one position.";
    case '23514':
      return "That lineup doesn't fit this game. Refresh and pick the players again.";
    default:
      return SAVE_LINEUP_FALLBACK;
  }
}

export const SAME_TEAM_MESSAGE = 'Pick two different teams.';
const INVALID_GAME_MESSAGE = "That game isn't valid. Check both teams and try again.";
export const CREATE_GAME_FALLBACK = "Couldn't create the game. Check your connection and try again.";

/**
 * Plain text for a failed `create_adhoc_game` (the ad-hoc new-game flow), never the database's
 * own words: `42501` the caller may not create games here, `23503` a team or the season is gone,
 * `22023` the same team twice or a bad side or name, `23514` a detail the table refuses, `55000` an
 * archived season, `23505` the game already exists. A code-less error
 * is shown only when it is a `FriendlyError`.
 */
export function createGameErrorMessage(error: unknown): string {
  const { code, message } = codeAndMessage(error);
  switch (code) {
    case null:
      return error instanceof FriendlyError && message ? message : CREATE_GAME_FALLBACK;
    case '42501':
      return "You can't create games in this league.";
    case '23503':
      return 'A team or the season no longer exists. Go back and pick them again.';
    case '22023':
      if (/play itself/.test(message)) return SAME_TEAM_MESSAGE;
      if (/team or a name/.test(message)) return 'Pick a team or type a name for each side.';
      if (/name must be/.test(message)) return 'A team name must be 1 to 60 characters.';
      return INVALID_GAME_MESSAGE;
    case '23514':
      return INVALID_GAME_MESSAGE;
    case '55000':
      return 'This season is archived, so it takes no new games.';
    case '23505':
      return 'This game was already created. Check the games list.';
    default:
      return CREATE_GAME_FALLBACK;
  }
}

export const STARTER_MUST_REST_MESSAGE =
  'A starting pitcher must rest. Change the pitcher, or ask an owner to override.';

/**
 * Plain text for a failed `start_game`: `P0002` the game is gone or hidden from a caller who may
 * not score it (the RPC's `for update` skips rows the caller cannot update), `42501` a refused
 * write, `55000` a lineup holding a player who may not play ("… fix the lineup first"), the
 * game's season archived ("… archived …"), or otherwise the game no longer `scheduled`, `22023` a
 * lineup without a pitcher. The wording is pinned in supabase/tests/24_lineup_eligibility_test.sql.
 * Phase 4 adds `55000` "must rest" (a resting starter, no override), `42501` for an override from
 * anyone but league staff and `22023` for a reason outside 1 to 200 characters.
 */
export function startGameErrorMessage(error: unknown): string {
  const { code, message } = codeAndMessage(error);
  switch (code) {
    case null:
      return error instanceof FriendlyError && message ? message : START_GAME_FALLBACK;
    case 'P0002':
      return "You can't start this game, or it no longer exists.";
    case '42501':
      if (message.includes(REST_OVERRIDE_STAFF_ONLY_PHRASE)) return REST_OVERRIDE_STAFF_ONLY_MESSAGE;
      return "You can't start this game.";
    case '55000':
      if (/must rest/.test(message)) return STARTER_MUST_REST_MESSAGE;
      if (/fix the lineup/.test(message)) return STALE_LINEUP_START_MESSAGE;
      if (/archived/.test(message)) return SEASON_ARCHIVED_LINEUP_MESSAGE;
      return "This game can't be started: it isn't scheduled any more. Refresh to see its status.";
    case '22023':
      if (message.includes(REST_REASON_PHRASE)) return REST_REASON_MESSAGE;
      if (/missing fielding positions/.test(message)) return START_NINE_POSITIONS_MESSAGE;
      return 'Both lineups need a pitcher (P) before the game can start.';
    default:
      return START_GAME_FALLBACK;
  }
}

/**
 * Fills a lineup in progress from a team's default lineup (D-114). Filled slots are never touched.
 * Each empty slot takes the default player at the same batting spot only if that player is in
 * `eligible` and is not already placed anywhere in the lineup; otherwise the slot stays empty. An
 * empty slot with no position takes the default's position either way. The result is as long as the
 * longer of the two, and nothing fills automatically: the caller runs this on a button press.
 */
export function applyDefaultLineup(
  current: DraftSlot[],
  defaults: readonly DraftSlot[],
  eligible: ReadonlySet<string>
): DraftSlot[] {
  const used = new Set(current.flatMap((s) => (s.player_id ? [s.player_id] : [])));
  const length = Math.max(current.length, defaults.length);
  return Array.from({ length }, (_, i) => {
    const slot = current[i] ?? { player_id: null, fielding_position: null };
    if (slot.player_id) return slot;
    const wanted = defaults[i];
    if (!wanted) return slot;
    const take = wanted.player_id !== null && eligible.has(wanted.player_id) && !used.has(wanted.player_id);
    if (take && wanted.player_id) used.add(wanted.player_id);
    return {
      player_id: take ? wanted.player_id : null,
      fielding_position: slot.fielding_position ?? wanted.fielding_position,
    };
  });
}

export const SAVE_DEFAULT_LINEUP_FALLBACK = "Couldn't save the default lineup. Check your connection and try again.";
export const CLEAR_DEFAULT_LINEUP_FALLBACK = "Couldn't clear the default lineup. Check your connection and try again.";

/**
 * Plain text for a failed `save_default_lineup` or `clear_default_lineup`, never the database's
 * own words: `42501` the caller may not set it, `22023` a name-only team, a repeated player, or a
 * player who is not on the team's roster, or an invalid slot. A code-less error is shown only when
 * it is a `FriendlyError`.
 */
export function defaultLineupErrorMessage(error: unknown, fallback = SAVE_DEFAULT_LINEUP_FALLBACK): string {
  const { code, message } = codeAndMessage(error);
  switch (code) {
    case null:
      return error instanceof FriendlyError && message ? message : fallback;
    case '42501':
      return "You can't set this team's default lineup.";
    case '22023':
      if (/name-only/.test(message)) return 'A team without a roster has no default lineup.';
      if (/listed twice/.test(message)) return 'A player is in the lineup more than once.';
      if (/not on this team's roster/.test(message)) {
        return "A player in this lineup isn't on the team's roster any more. Pick someone else.";
      }
      if (/fielding position/.test(message)) return 'Every fielding position needs a player, once each.';
      return "That lineup isn't valid. Check every slot's player and position.";
    default:
      return fallback;
  }
}
