/**
 * Calendar maths for the in-app month grid, as pure logic. Dates are `YYYY-MM-DD` strings with no
 * zone (a calendar date has none); nothing here reads the device's clock or zone.
 */

import type { GameListItem } from '@/lib/games-api';
import { fromUtcIso } from '@/lib/schedule';

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const pad = (n: number) => String(n).padStart(2, '0');

/** "November 2026" for 2026, 11. */
export function monthTitle(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/** "November 5, 2026" for `2026-11-05`. */
export function dayLabel(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return `${MONTH_NAMES[month - 1]} ${day}, ${year}`;
}

/** The month's weeks, Sunday first: each cell a `YYYY-MM-DD`, or null outside the month. */
export function monthMatrix(year: number, month: number): (string | null)[][] {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: firstWeekday }, () => null);
  for (let day = 1; day <= days; day += 1) cells.push(`${year}-${pad(month)}-${pad(day)}`);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The month `delta` months from `year`/`month` (1-12), across year ends. */
export function addMonths(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** `HH:MM` (24-hour) as a 12-hour clock reading: `00:00` is 12 AM, `12:00` is 12 PM. */
export function to12h(time24: string): { hour: number; minute: number; meridiem: 'AM' | 'PM' } {
  const [h, minute] = time24.split(':').map(Number);
  return { hour: h % 12 === 0 ? 12 : h % 12, minute, meridiem: h < 12 ? 'AM' : 'PM' };
}

/**
 * The schedule form's time choices (D-151): every quarter hour of the day as 24-hour `HH:MM`, in
 * order, plus `keep` (an existing game's time off the quarter hour) in its place.
 */
export function quarterHourTimes(keep?: string | null): string[] {
  const times: string[] = [];
  for (let h = 0; h < 24; h++) for (const m of [0, 15, 30, 45]) times.push(`${pad(h)}:${pad(m)}`);
  if (keep && /^\d{2}:\d{2}$/.test(keep) && !times.includes(keep)) {
    times.push(keep);
    times.sort();
  }
  return times;
}

/** A 12-hour clock reading as `HH:MM`, the inverse of `to12h`. */
export function to24h(hour: number, minute: number, meridiem: 'AM' | 'PM'): string {
  const h = (hour % 12) + (meridiem === 'PM' ? 12 : 0);
  return `${pad(h)}:${pad(minute)}`;
}

type Timed = Pick<GameListItem, 'scheduledAt' | 'createdAt'>;

/**
 * The local date (`YYYY-MM-DD`) in `timeZone` a game sits on in the calendar: its scheduled time,
 * else the day it was created (a game has no start time of its own; `sortGames` falls back the same way).
 */
export function gameDay(game: Timed, timeZone: string): string {
  return fromUtcIso(game.scheduledAt ?? game.createdAt, timeZone).date;
}

/** The games by local day, each day's games in time order. `day` says which day a game is on (null: none). */
export function gamesByDay<T extends Timed>(
  games: readonly T[],
  timeZone: string,
  day: (g: T, tz: string) => string | null
): Map<string, T[]> {
  const when = (g: T) => Date.parse(g.scheduledAt ?? g.createdAt);
  const days = new Map<string, T[]>();
  for (const g of [...games].sort((a, b) => when(a) - when(b))) {
    const d = day(g, timeZone);
    if (d === null) continue;
    const list = days.get(d);
    if (list) list.push(g);
    else days.set(d, [g]);
  }
  return days;
}

/**
 * The month the calendar opens on: today's, the first game day's when every game day is after
 * today, or the last game day's when every one is before it (a past season).
 */
export function initialCalendarMonth(
  today: string,
  seasonGameDays: readonly string[]
): { year: number; month: number } {
  const sorted = [...seasonGameDays].sort();
  const upcomingOnly = sorted.length > 0 && sorted.every((d) => d > today);
  const pastOnly = sorted.length > 0 && sorted.every((d) => d < today);
  const date = upcomingOnly ? sorted[0] : pastOnly ? sorted[sorted.length - 1] : today;
  return { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
}
