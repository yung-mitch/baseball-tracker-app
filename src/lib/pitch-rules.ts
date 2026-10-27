/**
 * Pitch-count and end-of-game wording for the scoring screens (Phase 4, D-50 to D-52). Pure: the
 * numbers come from `get_game_state`, which reads the game's own ruleset snapshot (D-26). The
 * database enforces the limit and the rest days; this only tells the scorer what is coming.
 */
import { type EndReason, type GameState, type RestRule } from '@/lib/game-state';

/** The warning starts this many pitches before the limit. */
export const PITCH_WARNING_MARGIN = 10;

export type PitchCountStatus = 'none' | 'ok' | 'warning' | 'limit';

/**
 * `none` with no limit, `warning` from the limit minus the margin, `limit` at the limit or over,
 * else `ok`.
 */
export function pitchCountStatus(pitches: number, limit: number | null): PitchCountStatus {
  if (limit === null) return 'none';
  if (pitches >= limit) return 'limit';
  if (pitches >= limit - PITCH_WARNING_MARGIN) return 'warning';
  return 'ok';
}

/**
 * The rest days a pitcher who throws `pitches` earns: the tier he has reached, or 0 below the
 * first. The ladder is stored highest first, so that is its first reachable tier; the largest
 * `rest_days` of the reachable tiers is taken, as `v_pitcher_workload` does, so a ladder in any
 * order gives the same answer.
 */
export function restDaysFor(pitches: number, ladder: readonly RestRule[]): number {
  let days = 0;
  for (const tier of ladder) {
    if (tier.min_pitches <= pitches && tier.rest_days > days) days = tier.rest_days;
  }
  return days;
}

export const PITCH_CHANGE_REQUIRED_TEXT = 'Change pitchers before the next batter.';

/** What the banner says; `change_required` is the forced change between batters. Null when there is nothing to say. */
export type PitchBannerKind = PitchCountStatus | 'change_required';

export function pitchBannerText(
  kind: PitchBannerKind,
  pitches: number,
  limit: number | null,
  restDays: number
): string | null {
  if (kind === 'change_required') return PITCH_CHANGE_REQUIRED_TEXT;
  if (limit === null) return null;
  if (kind === 'limit') {
    return `Pitch limit reached (${limit}). Finish this batter, then change pitchers.`;
  }
  if (kind === 'warning') {
    const rest =
      restDays > 0 ? ` · ${restDays} ${restDays === 1 ? "day's" : "days'"} rest if he stops now` : '';
    return `Pitch count ${pitches} of ${limit} · ${limit - pitches} left${rest}`;
  }
  return null;
}

/** The banner for the current state: the forced change first, else the count status. Null when quiet. */
export function pitchBanner(
  state: Pick<GameState, 'pitcher' | 'pitch_limit' | 'rest_rules' | 'pitcher_change_required'>
): { kind: PitchBannerKind; text: string } | null {
  const pitches = state.pitcher?.pitches ?? 0;
  const kind: PitchBannerKind = state.pitcher_change_required
    ? 'change_required'
    : pitchCountStatus(pitches, state.pitch_limit);
  const text = pitchBannerText(kind, pitches, state.pitch_limit, restDaysFor(pitches, state.rest_rules));
  return text === null ? null : { kind, text };
}

/**
 * True the first time the suggestion is seen: it is set and the scorer has not been asked yet
 * (`asked`). That includes mid at-bat: a wild pitch, passed ball, balk or steal of home can bring
 * in a walk-off or mercy run with the batter still up, and `end_game` accepts an open at-bat
 * (it stays uncharged, D-52). The caller tracks `asked`: false when the suggestion is absent, true
 * once asked, and true from the start for a game opened with the suggestion already standing
 * (declined earlier), which gets the banner only.
 */
export function shouldPromptEnd(state: GameState, asked: boolean): boolean {
  return state.end_reason !== null && !asked;
}

/** "12–2": the leader's runs first. */
function leaderScore(score: GameState['score']): { leader: 'home' | 'away' | null; text: string } {
  const { home, away } = score;
  if (home === away) return { leader: null, text: `${home}–${away}` };
  return home > away
    ? { leader: 'home', text: `${home}–${away}` }
    : { leader: 'away', text: `${away}–${home}` };
}

/** The question asked when the game could end: "Mercy rule: Bears leads 12–2. End the game?" */
export function endPromptCopy(
  reason: EndReason,
  score: GameState['score'],
  teams: { homeName: string; awayName: string }
): string {
  const { leader, text } = leaderScore(score);
  const name = leader === 'home' ? teams.homeName : teams.awayName;
  if (reason === 'mercy') return `Mercy rule: ${name} leads ${text}. End the game?`;
  if (leader === null) return `Regulation complete: tied ${text}. End the game?`;
  return `Regulation complete: ${name} wins ${text}. End the game?`;
}

// ---------------------------------------------------------------------------
// Rest overrides
// ---------------------------------------------------------------------------

export const REST_REASON_MAX = 200;
export const REST_REASON_MESSAGE = `Give a reason of 1 to ${REST_REASON_MAX} characters.`;
export const REST_OVERRIDE_STAFF_ONLY_MESSAGE = "Only league staff can override a pitcher's rest.";

/** The database wording the app matches, pinned by exact phrase in supabase/tests/28_pitch_rules_test.sql. */
export const REST_OVERRIDE_STAFF_ONLY_PHRASE = "only league staff may override a pitcher's rest";
export const REST_REASON_PHRASE = 'a rest override reason must be 1 to 200 characters';

/**
 * The reason to send for a rest override: trimmed, and only when it is 1 to 200 characters long
 * (the check `rest_override_reason` makes, so a bad one is caught before sending); else null.
 */
export function cleanRestReason(text: string): string | null {
  const reason = text.trim();
  return reason.length >= 1 && reason.length <= REST_REASON_MAX ? reason : null;
}
