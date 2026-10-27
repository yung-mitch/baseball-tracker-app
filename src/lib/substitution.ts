import { FriendlyError } from '@/lib/friendly-error';
import { REST_OVERRIDE_STAFF_ONLY_MESSAGE, REST_REASON_MESSAGE } from '@/lib/pitch-rules';
import type { LineupEntry } from '@/lib/game-api';
import type { RosterPlayer } from '@/lib/roster-api';
import { ScoringTimeoutError, scoringErrorMessage } from '@/lib/scoring-errors';

export const SUB_TYPES = [
  { value: 'pinch_hit', label: 'Pinch hitter' },
  { value: 'pinch_run', label: 'Pinch runner' },
  { value: 'defensive', label: 'Defensive change' },
  { value: 'pitching_change', label: 'Pitching change' },
  { value: 'courtesy_runner', label: 'Courtesy runner' },
  { value: 're_entry', label: 'Re-entry' },
] as const;

export type SubType = (typeof SUB_TYPES)[number]['value'];

/** Types where the new fielding position is optional (the player does not take the field). */
const POSITION_OPTIONAL: readonly SubType[] = ['pinch_hit', 'pinch_run', 'courtesy_runner'];

export function positionRequired(type: SubType): boolean {
  return !POSITION_OPTIONAL.includes(type);
}

/**
 * The position to pre-select for a type: a pitching change puts the new player on the
 * mound, hitters and runners need none, and a defensive change starts from the outgoing
 * player's position when it is known.
 */
export function defaultPosition(type: SubType | null, outgoingPosition: string | null): string | null {
  if (type === 'pitching_change') return 'P';
  if (type !== null && POSITION_OPTIONAL.includes(type)) return null;
  return outgoingPosition;
}

export type SubstitutionPicks = {
  teamId: string | null;
  playerOut: string | null;
  playerIn: string | null;
  subType: SubType | null;
  position: string | null;
  /** The team's pitcher in the game (open pitching appearance); null while unknown. */
  currentPitcherId?: string | null;
};

/**
 * True when every required choice is made. A pitching change must take out the team's
 * current pitcher, so it cannot be sent until he is known.
 */
export function canSubmitSubstitution(picks: SubstitutionPicks): boolean {
  if (!picks.teamId || !picks.playerOut || !picks.playerIn || !picks.subType) return false;
  if (picks.playerOut === picks.playerIn) return false;
  if (picks.subType === 'pitching_change' && picks.playerOut !== (picks.currentPitcherId ?? null)) {
    return false;
  }
  return !positionRequired(picks.subType) || picks.position !== null;
}

/** One way a replaced starter can come back: he goes in for the player now batting in his slot. */
export type ReEntryOption = { playerIn: string; playerOut: string; battingOrder: number };

/**
 * Who may re-enter, mirroring the database's rule (`substitute`, `re_entry`): a starter who is
 * not in the current lineup and has not re-entered already, back into his own batting slot for
 * whoever holds it now. A bench player who never started, or a starter still in the game, is not
 * offered. In batting order.
 */
export function reEntryOptions(
  starting: readonly LineupEntry[],
  current: readonly LineupEntry[],
  reEntered: ReadonlySet<string>
): ReEntryOption[] {
  const inLineup = new Set(current.map((entry) => entry.player_id));
  const holderOf = new Map(current.map((entry) => [entry.batting_order, entry.player_id] as const));
  const options: ReEntryOption[] = [];
  for (const starter of starting) {
    if (inLineup.has(starter.player_id) || reEntered.has(starter.player_id)) continue;
    const playerOut = holderOf.get(starter.batting_order);
    if (playerOut === undefined) continue;
    options.push({ playerIn: starter.player_id, playerOut, battingOrder: starter.batting_order });
  }
  return options.sort((a, b) => a.battingOrder - b.battingOrder);
}

/** Active roster players who are not in the team's current lineup. */
export function availableSubstitutes(
  roster: readonly RosterPlayer[],
  lineupPlayerIds: ReadonlySet<string>
): RosterPlayer[] {
  return roster.filter((p) => !lineupPlayerIds.has(p.playerId));
}

/**
 * Who may come in. A pitching change may bring in anyone on the active roster but the
 * pitcher going out, lineup players included (the shortstop goes to the mound and keeps his
 * batting slot). Every other type brings in a bench player: one not in the current lineup.
 */
export function incomingCandidates(
  roster: readonly RosterPlayer[],
  subType: SubType | null,
  lineupPlayerIds: ReadonlySet<string>,
  outgoingId: string | null
): RosterPlayer[] {
  if (subType === 'pitching_change') return roster.filter((p) => p.playerId !== outgoingId);
  return availableSubstitutes(roster, lineupPlayerIds);
}

const NOT_IN_PROGRESS = 'This game is not in progress, so substitutions are closed.';

/**
 * A pitcher who has already thrown the limit in this game cannot come back in
 * (`pitching_appearances_rules_guard`, "pitch limit reached: …", pinned in 28_pitch_rules_test.sql).
 * The scoring wording ("make a pitching change") would tell someone already making one to do it.
 */
export const PITCHER_AT_LIMIT_MESSAGE =
  "That pitcher has reached the pitch limit in this game and can't pitch again. Pick another pitcher.";

const SUB_ERRORS: readonly { match: RegExp; text: string }[] = [
  { match: /is not being scored/i, text: NOT_IN_PROGRESS },
  { match: /already in the lineup/i, text: 'That player is already in the lineup.' },
  {
    match: /is not the pitcher/i,
    text: 'The player going out has to be the current pitcher for a pitching change.',
  },
  { match: /is not in the lineup/i, text: 'The player going out is not in the lineup.' },
  { match: /is not on base/i, text: 'The player going out has to be on base for a runner change.' },
  { match: /cannot replace himself/i, text: 'Pick two different players.' },
  // The last two are the exact phrases pinned in supabase/tests/28_pitch_rules_test.sql.
  { match: /a rest override reason must be 1 to 200 characters/, text: REST_REASON_MESSAGE },
  { match: /only league staff may override a pitcher's rest/, text: REST_OVERRIDE_STAFF_ONLY_MESSAGE },
];

/**
 * Plain-language text for a failed `substitute` call. Known rule violations are rewritten by
 * their message, the scoring refusals (stale game, pitch limit, rest, permissions) by their code
 * through `scoringErrorMessage`; a roster or re-entry problem (22023) that is not listed gets a
 * general line. Raw server text is never shown.
 */
export function substitutionErrorMessage(error: unknown): string {
  if (error instanceof FriendlyError || error instanceof ScoringTimeoutError) return error.message;
  const raw =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : '';
  for (const { match, text } of SUB_ERRORS) {
    if (match.test(raw)) return text;
  }
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  if (code === '55000' && /pitch limit reached/i.test(raw)) return PITCHER_AT_LIMIT_MESSAGE;
  if (code === '55000' && !/must rest/i.test(raw)) return NOT_IN_PROGRESS;
  if (code === '22023') return "That substitution isn't allowed. Check the lineup and try again.";
  return scoringErrorMessage(error);
}
