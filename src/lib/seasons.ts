/** Pure helpers for the Seasons settings screen: order, form checks, labels, error text. */
import { adminErrorMessage } from '@/lib/league-settings';

/** A live (not soft-deleted) season of the active league. Dates are `YYYY-MM-DD`. */
export type SeasonRow = {
  id: string;
  name: string;
  startsOn: string | null;
  endsOn: string | null;
  isCurrent: boolean;
  archivedAt: string | null;
};

export type SeasonInput = { name: string; startsOn?: string | null; endsOn?: string | null };

export const MAX_SEASON_NAME_LENGTH = 60;

const rank = (row: SeasonRow) => (row.isCurrent ? 0 : row.archivedAt ? 2 : 1);

/**
 * Current season first, then the other live seasons, then archived ones; within a group the
 * latest start date first (undated last), then by name. Returns a new array.
 */
export function sortSeasons(rows: readonly SeasonRow[]): SeasonRow[] {
  return [...rows].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    if (a.startsOn !== b.startsOn) {
      if (a.startsOn === null) return 1;
      if (b.startsOn === null) return -1;
      return a.startsOn < b.startsOn ? 1 : -1;
    }
    return a.name.localeCompare(b.name);
  });
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(text: string): boolean {
  const match = DATE_PATTERN.exec(text);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** A blank date field means "no date". */
export function blankToNull(text: string | null | undefined): string | null {
  return text?.trim() || null;
}

/** The first problem with a new season's fields, or null when they can be saved. */
export function validateSeasonInput(input: SeasonInput): string | null {
  const name = input.name.trim();
  if (!name) return 'Enter a season name.';
  if (name.length > MAX_SEASON_NAME_LENGTH) {
    return `Season names can be at most ${MAX_SEASON_NAME_LENGTH} characters.`;
  }
  const startsOn = blankToNull(input.startsOn);
  const endsOn = blankToNull(input.endsOn);
  if ((startsOn !== null && !isIsoDate(startsOn)) || (endsOn !== null && !isIsoDate(endsOn))) {
    return 'Enter dates as YYYY-MM-DD, for example 2027-04-01.';
  }
  if (startsOn !== null && endsOn !== null && endsOn < startsOn) {
    return "The end date can't be before the start date.";
  }
  return null;
}

/** The status chip: 'Current', 'Archived', or '' for any other live season. */
export function seasonStatusLabel(row: SeasonRow): 'Current' | 'Archived' | '' {
  if (row.isCurrent) return 'Current';
  if (row.archivedAt) return 'Archived';
  return '';
}

/** A season chip's text: its name, and whether it is the current or an archived one. */
export function seasonChipText(row: SeasonRow): string {
  return `${row.name}${row.isCurrent ? ' (current)' : row.archivedAt ? ' (archived)' : ''}`;
}

export function seasonDatesLabel(row: SeasonRow): string {
  if (row.startsOn && row.endsOn) return `${row.startsOn} to ${row.endsOn}`;
  if (row.startsOn) return `From ${row.startsOn}`;
  if (row.endsOn) return `Until ${row.endsOn}`;
  return 'No dates set';
}

export type SeasonAction = 'create' | 'make-current' | 'archive' | 'unarchive';

export const ARCHIVE_CURRENT_MESSAGE =
  "The current season can't be archived. Make another season current first.";
export const CURRENT_ARCHIVED_MESSAGE =
  "An archived season can't be made current. Unarchive it first.";

const FALLBACKS: Record<SeasonAction, string> = {
  create: 'Could not create the season.',
  'make-current': 'Could not change the current season.',
  archive: 'Could not archive the season.',
  unarchive: 'Could not unarchive the season.',
};

/**
 * Friendly text for a failed season change. 55000 is the season being in the wrong state
 * (archive_season: it is current; set_current_season: it is archived or deleted); for any other
 * action it gets the action's fixed fallback. Everything else follows `adminErrorMessage`: no raw
 * database or network text.
 */
export function seasonErrorMessage(error: unknown, action: SeasonAction): string {
  const e = error as { code?: unknown; message?: unknown } | null | undefined;
  if (e?.code === '55000') {
    // adminErrorMessage reads "original owner" 55000s only, but this 55000 is a season in the wrong state.
    if (action === 'archive') return ARCHIVE_CURRENT_MESSAGE;
    if (action === 'make-current') return CURRENT_ARCHIVED_MESSAGE;
    return FALLBACKS[action];
  }
  return adminErrorMessage(error, FALLBACKS[action]);
}
