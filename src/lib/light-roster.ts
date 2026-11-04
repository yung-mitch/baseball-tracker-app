/**
 * Light players are the name-only sides' players (D-90 and after): a placeholder per batting slot
 * ("Batter 3", and slot 0, "Pitcher") until the scorer names someone, then a first name, a last
 * name and a jersey, any of which may be missing.
 */

export type DisplayPlayer = {
  firstName: string | null;
  lastName: string | null;
  jersey: string | null;
  /** Set on a placeholder: its batting slot (0 is the pitcher). The name text is not consulted. */
  placeholderSlot: number | null;
};

/**
 * The one player-name formatter. A placeholder reads "Batter 3" or "Pitcher"; a jersey alone
 * "#7"; a name with a jersey "Jake #7"; nothing at all "Unnamed player".
 */
export function displayPlayerName(p: DisplayPlayer): string {
  if (p.placeholderSlot !== null) {
    return p.placeholderSlot === 0 ? 'Pitcher' : `Batter ${p.placeholderSlot}`;
  }
  const name = [p.firstName, p.lastName]
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .join(' ');
  const jersey = p.jersey?.trim() ? `#${p.jersey.trim()}` : '';
  return [name, jersey].filter(Boolean).join(' ') || 'Unnamed player';
}

/** One player a name-only team has used before, for the naming sheet's quick picks. */
export type LightRosterPick = {
  playerId: string;
  firstName: string | null;
  lastName: string | null;
  jersey: string | null;
  /** League-local date (YYYY-MM-DD) of the latest game he held a slot in; null if none. */
  lastSeen: string | null;
};

export const pickName = (pick: LightRosterPick): string =>
  displayPlayerName({ ...pick, placeholderSlot: null });

export const SLOT_NAME_LIMITS_MESSAGE =
  'A name can be up to 40 characters, and a jersey number is 1 to 3 digits.';

/** Plain words for a refused naming or add-batter write; `stale` is the shared out-of-date text. */
export function slotWriteErrorMessage(error: unknown, stale: string, fallback: string): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  if (code === '40001') return stale;
  if (code === '23514') return SLOT_NAME_LIMITS_MESSAGE;
  if (code === '42501') return "You don't have permission to change this lineup.";
  return fallback;
}
