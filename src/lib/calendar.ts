/**
 * Calendar maths for the in-app month grid, as pure logic. Dates are `YYYY-MM-DD` strings with no
 * zone (a calendar date has none); nothing here reads the device's clock or zone.
 */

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

/** A 12-hour clock reading as `HH:MM`, the inverse of `to12h`. */
export function to24h(hour: number, minute: number, meridiem: 'AM' | 'PM'): string {
  const h = (hour % 12) + (meridiem === 'PM' ? 12 : 0);
  return `${pad(h)}:${pad(minute)}`;
}
