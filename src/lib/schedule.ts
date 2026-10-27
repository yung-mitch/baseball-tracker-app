/**
 * The league schedule, as pure logic: local date and time in the league's zone to and from a UTC
 * instant, the games list grouped by local date and filtered by team, which status actions league
 * staff are offered, the schedule form's checks and its error text.
 *
 * Times are entered and shown in the league's time zone (`leagues.timezone`) and stored as UTC
 * (`games.scheduled_at`). Nothing here reads the device's zone: every conversion names the zone.
 */
import { FriendlyError } from '@/lib/friendly-error';
import type { GameStatus } from '@/lib/game-state';
import type { GameListItem } from '@/lib/games-api';
import { NOT_FOUND_MESSAGE } from '@/lib/league-settings';
import { isIsoDate } from '@/lib/seasons';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

type WallClock = { year: number; month: number; day: number; hour: number; minute: number };

const formatters = new Map<string, Intl.DateTimeFormat>();

/** One formatter per zone (building one is the slow part). Throws RangeError for an unknown zone. */
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/**
 * The wall clock in `timeZone` at instant `ms`. Uses `formatToParts` where the engine has it, and
 * otherwise reads the digits of `format` ("03/08/2026, 19:00" in en-US: month, day, year, hour,
 * minute), so it works the same on engines with a partial Intl. An hour of 24 (an old engine
 * quirk for midnight) is read as 0.
 */
function wallClock(ms: number, timeZone: string): WallClock {
  const f = formatterFor(timeZone);
  const date = new Date(ms);
  let year: number;
  let month: number;
  let day: number;
  let hour: number;
  let minute: number;
  if (typeof f.formatToParts === 'function') {
    const parts: Record<string, number> = {};
    for (const p of f.formatToParts(date)) {
      if (p.type !== 'literal') parts[p.type] = Number(p.value);
    }
    ({ year, month, day, hour, minute } = parts as WallClock);
  } else {
    const digits = f.format(date).match(/\d+/g)?.map(Number) ?? [];
    [month, day, year, hour, minute] = digits;
  }
  const clock = { year, month, day, hour: hour % 24, minute };
  if (Object.values(clock).some((n) => !Number.isFinite(n))) {
    throw new RangeError(`Could not read the time in ${timeZone}.`);
  }
  return clock;
}

/**
 * Whether this engine reads wall clocks the way `wallClock` expects: 2026-01-02 13:05 UTC must come
 * back as exactly that. It catches an engine whose `format` fallback would be misread (one that
 * ignores `hourCycle` and writes "01:05 PM", or puts the year first), which would otherwise store
 * a wrong time without any error.
 */
function engineReadsClocks(): boolean {
  try {
    const w = wallClock(Date.UTC(2026, 0, 2, 13, 5), 'UTC');
    return w.year === 2026 && w.month === 1 && w.day === 2 && w.hour === 13 && w.minute === 5;
  } catch {
    return false;
  }
}

/**
 * Whether this device's `Intl` can convert times in `timeZone`. The database only stores exact
 * IANA names, but a device's time zone data may lack one, or its engine may format times in a way
 * the conversion can't read (`engineReadsClocks`); screens check first and explain, rather than
 * fail while drawing or store a wrong time. Checked on every call, as it is cheap (the formatters
 * are cached).
 */
export function isUsableTimeZone(timeZone: string): boolean {
  if (!engineReadsClocks()) return false;
  try {
    wallClock(Date.UTC(2026, 0, 1), timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Shown when `isUsableTimeZone` says no. */
export function unusableTimeZoneMessage(timeZone: string): string {
  return `This device can't show times in the league's time zone (${timeZone}). Update the device, or ask a league admin to check the zone in League settings.`;
}

/** The zone's offset from UTC at instant `ms` (to the minute), in milliseconds. */
function offsetAt(ms: number, timeZone: string): number {
  const at = Math.floor(ms / MINUTE) * MINUTE;
  const w = wallClock(at, timeZone);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - at;
}

const pad = (n: number) => String(n).padStart(2, '0');

const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;

/** `H:MM` or `HH:MM`, 00:00 to 23:59, as `HH:MM`; null for anything else. */
function normalizeTime(text: string): string | null {
  const match = TIME_PATTERN.exec(text.trim());
  if (!match) return null;
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  if (hour > 23 || minute > 59) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

/**
 * The UTC instant (ISO 8601, e.g. `2026-03-09T00:00:00.000Z`) of a local date (`YYYY-MM-DD`) and
 * time (`HH:MM`, 24-hour) in `timeZone`, an IANA name such as `America/Chicago`. Pure: the
 * device's zone plays no part. Throws RangeError for an impossible date or time or an unknown
 * zone.
 *
 * Daylight saving:
 * - **A time that does not exist** (in the spring-forward gap, e.g. 02:30 in Chicago on
 *   2026-03-08, when clocks jump from 02:00 to 03:00) moves forward to the first valid minute
 *   after the gap: 03:00, the instant the clocks change.
 * - **A time that happens twice** (in the fall-back overlap, e.g. 01:30 in Chicago on
 *   2026-11-01) takes the earlier instant: 01:30 CDT, before the clocks go back.
 */
export function toUtcIso(localDate: string, localTime: string, timeZone: string): string {
  const time = normalizeTime(localTime);
  if (!isIsoDate(localDate) || time === null) {
    throw new RangeError(`Not a local date and time: ${localDate} ${localTime}`);
  }
  const [year, month, day] = localDate.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  // The wall clock read as if it were UTC; the real instant is this minus the zone's offset.
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The offsets in force a day either side. Every instant that could show this wall clock lies
  // within UTC-12 to UTC+14 of it, so at most one change of offset falls in between.
  const before = offsetAt(wall - DAY, timeZone);
  const after = offsetAt(wall + DAY, timeZone);
  const instants = [...new Set([before, after])]
    .map((offset) => wall - offset)
    .filter((t) => offsetAt(t, timeZone) === wall - t);
  if (instants.length > 0) return new Date(Math.min(...instants)).toISOString();
  if (before === after) return new Date(wall - before).toISOString();
  // In the gap: the first minute on the new offset is the change itself, whose wall clock is the
  // first valid time after the gap.
  let lo = wall - DAY; // still on `before`
  let hi = wall + DAY; // already on `after`
  while (hi - lo > MINUTE) {
    const mid = lo + Math.floor((hi - lo) / MINUTE / 2) * MINUTE;
    if (offsetAt(mid, timeZone) === before) lo = mid;
    else hi = mid;
  }
  return new Date(hi).toISOString();
}

/**
 * The local date (`YYYY-MM-DD`) and time (`HH:MM`, 24-hour) in `timeZone` of a UTC instant.
 * Pure: the device's zone plays no part. Throws RangeError for an unreadable instant or an
 * unknown zone.
 */
export function fromUtcIso(iso: string, timeZone: string): { date: string; time: string } {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new RangeError(`Not an instant: ${iso}`);
  const w = wallClock(ms, timeZone);
  return { date: `${w.year}-${pad(w.month)}-${pad(w.day)}`, time: `${pad(w.hour)}:${pad(w.minute)}` };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sun, Mar 8, 2026" for `2026-03-08`. A calendar date has no zone, so none is consulted. */
export function localDateTitle(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${weekday}, ${MONTHS[month - 1]} ${day}, ${year}`;
}

/** "7:00 PM" for `19:00`. */
export function timeLabel(time: string): string {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${pad(minute)} ${hour < 12 ? 'AM' : 'PM'}`;
}

export const UNSCHEDULED_TITLE = 'Unscheduled';

/** "Sun, Mar 8, 2026 · 7:00 PM" in the league's zone, or "Unscheduled" without a time. */
export function gameWhenLabel(scheduledAt: string | null, timeZone: string): string {
  if (!scheduledAt) return UNSCHEDULED_TITLE;
  const { date, time } = fromUtcIso(scheduledAt, timeZone);
  return `${localDateTitle(date)} · ${timeLabel(time)}`;
}

export type GameSection = {
  /** `YYYY-MM-DD` for a dated section, `''` otherwise. */
  date: string;
  title: string;
  games: GameListItem[];
  /** `live`: "Live now"; `date`: one local date; `unscheduled`: no time; `all`: every game, when times can't be shown. */
  kind: 'live' | 'date' | 'unscheduled' | 'all';
};

export const LIVE_NOW_TITLE = 'Live now';
export const ALL_GAMES_TITLE = 'All games';

/**
 * The games in sections by their local date in `timeZone`, earliest first, each section's games
 * by time. Games with no time come last under "Unscheduled" (`date` is `''`).
 */
export function groupGamesByLocalDate(games: readonly GameListItem[], timeZone: string): GameSection[] {
  const scheduled = games
    .filter((g) => g.scheduledAt !== null)
    .map((g) => ({ game: g, ms: Date.parse(g.scheduledAt as string) }))
    .sort((a, b) => a.ms - b.ms);
  const sections: GameSection[] = [];
  for (const { game } of scheduled) {
    const { date } = fromUtcIso(game.scheduledAt as string, timeZone);
    const last = sections[sections.length - 1];
    if (last?.date === date) last.games.push(game);
    else sections.push({ date, title: localDateTitle(date), games: [game], kind: 'date' });
  }
  const unscheduled = games.filter((g) => g.scheduledAt === null);
  if (unscheduled.length > 0) {
    sections.push({ date: '', title: UNSCHEDULED_TITLE, games: unscheduled, kind: 'unscheduled' });
  }
  return sections;
}

const isLive = (g: GameListItem) => g.status === 'in_progress' || g.status === 'suspended';

/** By scheduled time, earliest first; games with no time last. */
const byTime = (a: GameListItem, b: GameListItem) =>
  (a.scheduledAt === null ? Infinity : Date.parse(a.scheduledAt)) -
  (b.scheduledAt === null ? Infinity : Date.parse(b.scheduledAt));

/**
 * The games list's sections: games in progress or suspended first, under "Live now", then every
 * other game by its local date (`groupGamesByLocalDate`). With `timeZone` null (this device can't
 * use the league's zone) the other games form one "All games" section in time order instead, so
 * the list never goes empty for want of dates.
 */
export function scheduleSections(games: readonly GameListItem[], timeZone: string | null): GameSection[] {
  const live = games.filter(isLive).sort(byTime);
  const rest = games.filter((g) => !isLive(g));
  const sections: GameSection[] = live.length > 0 ? [{ date: '', title: LIVE_NOW_TITLE, games: live, kind: 'live' }] : [];
  if (timeZone === null) {
    if (rest.length > 0) sections.push({ date: '', title: ALL_GAMES_TITLE, games: [...rest].sort(byTime), kind: 'all' });
    return sections;
  }
  return [...sections, ...groupGamesByLocalDate(rest, timeZone)];
}

/**
 * Where the list opens: the first dated section on or after `today` (`YYYY-MM-DD` in the league's
 * zone), or the last dated one once every game is past. The top (0) while a game is live, so
 * "Live now" is what shows, and when nothing is dated.
 */
export function firstUpcomingSectionIndex(sections: readonly GameSection[], today: string): number {
  if (sections[0]?.kind === 'live') return 0;
  let last = -1;
  for (let i = 0; i < sections.length; i += 1) {
    if (sections[i].kind !== 'date') continue;
    if (sections[i].date >= today) return i;
    last = i;
  }
  return Math.max(last, 0);
}

/** The games `teamId` plays in, home or away; every game when no team is picked. */
export function filterGamesByTeam<T extends Pick<GameListItem, 'homeTeamId' | 'awayTeamId'>>(
  games: readonly T[],
  teamId: string | null
): T[] {
  if (teamId === null) return [...games];
  return games.filter((g) => g.homeTeamId === teamId || g.awayTeamId === teamId);
}

/** The teams that appear in `games`, by name, for the team filter. */
export function teamFilterOptions(games: readonly GameListItem[]): { id: string; name: string }[] {
  const byId = new Map<string, string>();
  for (const g of games) {
    byId.set(g.homeTeamId, g.homeName);
    byId.set(g.awayTeamId, g.awayName);
  }
  return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export const GAME_STATUSES = [
  'scheduled',
  'postponed',
  'cancelled',
  'in_progress',
  'suspended',
  'final',
  'forfeited',
] as const satisfies readonly GameStatus[];
export type { GameStatus };

/**
 * What league staff may do to a game from its overview. `edit` changes the time and venue (and,
 * before the game is under way, the teams, scorer and season) without a status move; the others
 * are the status moves in `STATUS_ACTION_TARGET`.
 */
export type StatusAction = 'edit' | 'postpone' | 'cancel' | 'forfeit' | 'restore' | 'reschedule' | 'reopen';

/** The status each action moves a game to. */
export const STATUS_ACTION_TARGET: Record<Exclude<StatusAction, 'edit'>, GameStatus> = {
  postpone: 'postponed',
  cancel: 'cancelled',
  forfeit: 'forfeited',
  restore: 'scheduled',
  reschedule: 'scheduled',
  reopen: 'in_progress',
};

/**
 * The actions per status, in the order they show. Every move here is a row of the status
 * transition table that `games_update_guard` enforces (docs/handbook/data-model.md, "Game status
 * transitions"). `forfeit` is offered on every status a game can be forfeited from, including a
 * started one (in progress, suspended, final), where the plays recorded so far are kept. Not
 * offered here: starting and ending a game (the scoring RPCs), and suspending and resuming one
 * (Phase 4 scoring). `edit` is on every status because the guard lets staff
 * change any column while the status stays the same; `canChangeTeams` narrows what the form
 * offers once a game is under way.
 */
const ACTIONS: Record<GameStatus, StatusAction[]> = {
  scheduled: ['edit', 'postpone', 'cancel', 'forfeit'],
  postponed: ['edit', 'reschedule', 'cancel'],
  cancelled: ['edit', 'restore'],
  in_progress: ['edit', 'forfeit'],
  suspended: ['edit', 'forfeit'],
  final: ['edit', 'reopen', 'forfeit'],
  forfeited: ['edit'],
};

const isGameStatus = (status: string): status is GameStatus =>
  (GAME_STATUSES as readonly string[]).includes(status);

/**
 * The status actions to offer on a game: league staff only (`games_update_guard` lets no one
 * else make these moves or edit the schedule), and nothing for an unknown status. A game of
 * another league than the active one should be passed with `canManageLeague: false`.
 */
export function allowedStatusActions(
  game: { status: string },
  perms: { canManageLeague: boolean }
): StatusAction[] {
  if (!perms.canManageLeague || !isGameStatus(game.status)) return [];
  return [...ACTIONS[game.status]];
}

/**
 * Whether the edit form may change the teams, scorer and season: only before a game is under
 * way. Afterwards its events, lineups and forfeit winner belong to those teams, so only the time
 * and venue can be corrected.
 */
export function canChangeTeams(status: string): boolean {
  return status === 'scheduled' || status === 'postponed';
}

export const MAX_VENUE_LENGTH = 80;

export type ScheduleInput = {
  date: string;
  time: string;
  homeTeamId: string;
  awayTeamId: string;
  /** Blank or absent: the home team scores. */
  scorerTeamId?: string | null;
  venue: string;
};

export type ScheduleValues = {
  /** null with `time`: leave the game unscheduled (only with `allowUnscheduled`). */
  date: string | null;
  /** `HH:MM`, or null with `date`. */
  time: string | null;
  homeTeamId: string;
  awayTeamId: string;
  scorerTeamId: string;
  /** Trimmed; null when blank. */
  venue: string | null;
};

export type ScheduleInputErrors = Partial<Record<keyof ScheduleInput, string>>;

export const DATE_MESSAGE = 'Enter the date as YYYY-MM-DD, for example 2027-04-01.';
export const TIME_MESSAGE = 'Enter the time as HH:MM on a 24-hour clock, for example 19:00.';
export const SAME_TEAMS_MESSAGE = 'Pick two different teams.';
export const SCORER_MESSAGE = 'The scoring team must be the home or away team.';
export const VENUE_MESSAGE = `Use ${MAX_VENUE_LENGTH} characters or fewer.`;

/**
 * The schedule form's checks, the same rules the database enforces (`games_check`: two different
 * teams; `scorer_team_id` home or away; `games_venue_length`: a venue of at most 80 characters
 * after trimming, counted in characters). A blank venue is stored as null and a blank scorer
 * means the home team. With `allowUnscheduled` (editing a game), a blank date and a blank time
 * together mean "no time": the game stays, or becomes, unscheduled.
 */
export function validateScheduleInput(
  input: ScheduleInput,
  { allowUnscheduled = false }: { allowUnscheduled?: boolean } = {}
): { values: ScheduleValues; errors?: undefined } | { values?: undefined; errors: ScheduleInputErrors } {
  const errors: ScheduleInputErrors = {};
  const date = input.date.trim();
  const unscheduled = allowUnscheduled && date === '' && input.time.trim() === '';
  if (!unscheduled && !isIsoDate(date)) errors.date = DATE_MESSAGE;
  const time = unscheduled ? null : normalizeTime(input.time);
  if (!unscheduled && time === null) errors.time = TIME_MESSAGE;
  if (!input.homeTeamId) errors.homeTeamId = 'Pick the home team.';
  if (!input.awayTeamId) errors.awayTeamId = 'Pick the away team.';
  else if (input.awayTeamId === input.homeTeamId) errors.awayTeamId = SAME_TEAMS_MESSAGE;
  const scorerTeamId = input.scorerTeamId || input.homeTeamId;
  if (input.homeTeamId && scorerTeamId !== input.homeTeamId && scorerTeamId !== input.awayTeamId) {
    errors.scorerTeamId = SCORER_MESSAGE;
  }
  const venue = input.venue.trim();
  if ([...venue].length > MAX_VENUE_LENGTH) errors.venue = VENUE_MESSAGE;
  if (Object.keys(errors).length > 0) return { errors };
  return {
    values: {
      date: unscheduled ? null : date,
      time,
      homeTeamId: input.homeTeamId,
      awayTeamId: input.awayTeamId,
      scorerTeamId,
      venue: venue || null,
    },
  };
}

export const INVALID_GAME_MESSAGE = "Those details aren't valid.";
export const STATUS_CHANGED_MESSAGE =
  "That change isn't possible any more: the game's status has changed. Refresh and try again.";
export const SCHEDULE_NOT_ALLOWED_MESSAGE = 'Only league staff can change the schedule.';
export const SEASON_ARCHIVED_MESSAGE = 'That season is archived. Pick another season.';
export const FORFEIT_WINNER_MESSAGE = 'A forfeit needs a winner: the home or away team.';
export const LINEUPS_TEAM_CHANGE_MESSAGE =
  "This game already has lineups, so its teams can't be changed. Clear both lineups first.";

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

/**
 * Friendly text for a failed schedule write or status change. `23514` is told apart by the
 * constraint or the guard's wording ("a game cannot move from …", pinned in
 * supabase/tests/21_game_schedule_test.sql); `42501` is a caller who is not league staff; `55000`
 * is a team change on a game with lineups ("… has lineups …", pinned in
 * supabase/tests/22_reopen_lineup_guard_test.sql) or otherwise an archived season. An error without a code shows its message only when it is a
 * `FriendlyError` (the hooks' own checks); the raw database text is never shown.
 */
export function scheduleErrorMessage(error: unknown, fallback: string): string {
  const e = error as ErrorLike;
  const code = e && typeof e.code === 'string' ? e.code : null;
  const message = e && typeof e.message === 'string' ? e.message : '';
  switch (code) {
    case null:
      return error instanceof FriendlyError && message ? message : fallback;
    case '23514':
      if (message.includes('games_venue_length')) return `Venues can be at most ${MAX_VENUE_LENGTH} characters.`;
      if (message.includes('cannot move from')) return STATUS_CHANGED_MESSAGE;
      if (message.includes('forfeit_winner')) return FORFEIT_WINNER_MESSAGE;
      if (message.includes('games_check')) return SAME_TEAMS_MESSAGE;
      return INVALID_GAME_MESSAGE;
    case '42501':
      return SCHEDULE_NOT_ALLOWED_MESSAGE;
    case '55000':
      return message.includes('has lineups') ? LINEUPS_TEAM_CHANGE_MESSAGE : SEASON_ARCHIVED_MESSAGE;
    case 'P0002':
      return NOT_FOUND_MESSAGE;
    case '22007':
    case '22008':
    case '22023':
    case '22P02':
    case '23503':
      return INVALID_GAME_MESSAGE;
    default:
      return fallback;
  }
}
