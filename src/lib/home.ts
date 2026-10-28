import type { GameListItem, GameTotals } from '@/lib/games-api';
import { fromUtcIso } from '@/lib/schedule';

/** How many days ahead "Coming up" looks, and how many days back "Recent results" looks. */
export const HOME_WINDOW_DAYS = 7;
/** The most games "Coming up" and "Recent results" each show. */
export const HOME_LIST_LIMIT = 10;

export type HomeGame = {
  game: GameListItem;
  /** The runs, when the game has a score to show; null for a forfeit, or when no totals came back. */
  score: { home: number; away: number } | null;
  /** A forfeited game shows W or L for each side instead of a score; null for every other game. */
  forfeit: { home: string; away: string } | null;
};

export type HomeGroups = {
  live: HomeGame[];
  today: HomeGame[];
  upcoming: HomeGame[];
  recent: HomeGame[];
  /** Games that need staff action; the screen shows them to league staff only. */
  attention: HomeGame[];
};

/** `date` (`YYYY-MM-DD`) moved by `days`. A calendar date has no zone, so none is consulted. */
function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function homeGame(game: GameListItem, totals: ReadonlyMap<string, GameTotals>): HomeGame {
  if (game.status === 'forfeited') {
    const winner = game.forfeitWinnerTeamId;
    const text = (teamId: string) => (winner === null ? '—' : winner === teamId ? 'W' : 'L');
    return { game, score: null, forfeit: { home: text(game.homeTeamId), away: text(game.awayTeamId) } };
  }
  const t = totals.get(game.id);
  const score = t ? { home: t.homeRuns, away: t.awayRuns } : null;
  return { game, score, forfeit: null };
}

const ms = (g: GameListItem) => Date.parse(g.scheduledAt ?? g.createdAt);

/**
 * The league's games for the Home tab, by the league's local days (never the device's).
 * - `live`: in progress, earliest first, then suspended (started and not over, whatever its date;
 *   the row's status reads "Suspended"), earliest first.
 * - `today`: scheduled for today in `timeZone`, earliest first.
 * - `upcoming`: scheduled or postponed games dated in the next 7 days after today, earliest first, at most 10.
 * - `recent`: final or forfeited games dated in the last 7 days (today included), newest first, at most 10.
 * - `attention`: games nobody will play as they stand: scheduled ones dated before today (never
 *   started) and postponed ones dated today or earlier, earliest first, at most 10. For league staff,
 *   who can start, reschedule or cancel them (D-71).
 * A game's date is its scheduled time, or its creation time when it has none.
 * With `timeZone` null (this device can't use the league's zone) there are no days to count: `today` and
 * `attention` are empty, `upcoming` is the next scheduled or postponed games that have not passed (a UTC instant needs no zone), and `recent` the latest results.
 */
export function groupHomeGames(
  games: readonly GameListItem[],
  totals: readonly GameTotals[],
  now: Date,
  timeZone: string | null
): HomeGroups {
  const byGame = new Map(totals.map((t) => [t.gameId, t]));
  const dateOf = (g: GameListItem) => (timeZone ? fromUtcIso(g.scheduledAt ?? g.createdAt, timeZone).date : '');
  const today = timeZone ? fromUtcIso(now.toISOString(), timeZone).date : '';
  const weekAhead = timeZone ? addDays(today, HOME_WINDOW_DAYS) : '';
  const weekAgo = timeZone ? addDays(today, -HOME_WINDOW_DAYS) : '';
  const earliestFirst = (a: GameListItem, b: GameListItem) => ms(a) - ms(b);
  const pick = (list: GameListItem[]) => list.map((g) => homeGame(g, byGame));

  const live = [
    ...games.filter((g) => g.status === 'in_progress').sort(earliestFirst),
    ...games.filter((g) => g.status === 'suspended').sort(earliestFirst),
  ];
  const dayOf = (g: GameListItem) => (g.scheduledAt === null ? null : dateOf(g));
  const pending = games.filter((g) => g.status === 'scheduled' || g.status === 'postponed');

  const todays = timeZone ? games.filter((g) => g.status === 'scheduled' && dayOf(g) === today) : [];
  const ahead = pending
    .filter((g) => g.scheduledAt !== null)
    .filter((g) =>
      timeZone ? dateOf(g) > today && dateOf(g) <= weekAhead : Date.parse(g.scheduledAt as string) >= now.getTime()
    )
    .sort(earliestFirst)
    .slice(0, HOME_LIST_LIMIT);
  const done = games
    .filter((g) => g.status === 'final' || g.status === 'forfeited')
    .filter((g) => (timeZone ? dateOf(g) >= weekAgo && dateOf(g) <= today : true))
    .sort((a, b) => ms(b) - ms(a))
    .slice(0, HOME_LIST_LIMIT);
  const stuck = timeZone
    ? pending
        .filter((g) => g.scheduledAt !== null)
        .filter((g) => (g.status === 'scheduled' ? dateOf(g) < today : dateOf(g) <= today))
        .sort(earliestFirst)
        .slice(0, HOME_LIST_LIMIT)
    : [];

  return {
    live: pick(live),
    today: pick(todays.sort(earliestFirst)),
    upcoming: pick(ahead),
    recent: pick(done),
    attention: pick(stuck),
  };
}
