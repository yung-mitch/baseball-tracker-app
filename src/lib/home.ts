import type { GameListItem, GameTotals } from '@/lib/games-api';
import { fromUtcIso } from '@/lib/schedule';
import type { BattingLine, PitchingLine, StandingRow } from '@/lib/stats-api';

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

export type LeaderRow = { playerId: string; name: string; value: number | null };

export type TeamHome = {
  teamId: string;
  record: { w: number; l: number; t: number; rank: number | null; streak: string | null; rs: number; ra: number } | null;
  /** An in-progress game of this team (a suspended one when none is in progress). */
  live: HomeGame | null;
  /** The first scheduled or postponed game from league-local today on; null while a game is live. */
  next: HomeGame | null;
  /** Up to 5 scheduled or postponed games after `next` (the first 5 while a game is live). */
  upcoming: HomeGame[];
  /** Up to 5 final or forfeited games, newest first. */
  recent: HomeGame[];
  /** Each list holds the top 3. */
  leaders: { avg: LeaderRow[]; hr: LeaderRow[]; rbi: LeaderRow[]; era: LeaderRow[]; k: LeaderRow[] };
};

/** Every game a team's Home section lists, so the league sections below can leave them out (D-144). */
export function teamHomeGameIds(home: TeamHome): string[] {
  return [home.live, home.next, ...home.upcoming, ...home.recent]
    .filter((g): g is HomeGame => g !== null)
    .map((g) => g.game.id);
}

const TEAM_UPCOMING_LIMIT = 5;
const TEAM_RECENT_LIMIT = 5;
const LEADER_LIMIT = 3;

function leaders<T extends { playerId: string; name: string }>(
  lines: readonly T[],
  value: (l: T) => number | null,
  better: 'high' | 'low',
  keep: (l: T) => boolean
): LeaderRow[] {
  return lines
    .filter((l) => keep(l) && value(l) !== null)
    .map((l) => ({ playerId: l.playerId, name: l.name, value: value(l) }))
    .sort((a, b) => {
      const d = (a.value as number) - (b.value as number);
      if (d !== 0) return better === 'high' ? -d : d;
      return a.name.localeCompare(b.name);
    })
    .slice(0, LEADER_LIMIT);
}

/**
 * One team's Home: its record, live game, next game, the five after, its last five results and its
 * top three in AVG, HR, RBI, ERA and K. Days are the league's local days (never the device's). With
 * `timeZone` null there are no days to count, so a pending game counts only while it has not passed
 * (a UTC instant needs no zone), as in `groupHomeGames`.
 * Leaders: AVG needs a plate appearance and ERA three outs; HR, RBI and K skip zeros; ties go by name.
 */
export function buildTeamHome(input: {
  teamId: string;
  games: readonly GameListItem[];
  totals: readonly GameTotals[];
  standings: readonly StandingRow[];
  batting: readonly BattingLine[];
  pitching: readonly PitchingLine[];
  now: Date;
  timeZone: string | null;
}): TeamHome {
  const { teamId, now, timeZone } = input;
  const byGame = new Map(input.totals.map((t) => [t.gameId, t]));
  const mine = input.games.filter((g) => g.homeTeamId === teamId || g.awayTeamId === teamId);
  const earliestFirst = (a: GameListItem, b: GameListItem) => ms(a) - ms(b);
  const today = timeZone ? fromUtcIso(now.toISOString(), timeZone).date : '';
  const notPast = (g: GameListItem) =>
    timeZone
      ? fromUtcIso(g.scheduledAt as string, timeZone).date >= today
      : Date.parse(g.scheduledAt as string) >= now.getTime();

  const inProgress = mine.filter((g) => g.status === 'in_progress').sort(earliestFirst);
  const suspended = mine.filter((g) => g.status === 'suspended').sort(earliestFirst);
  const liveGame = inProgress[0] ?? suspended[0] ?? null;

  const pending = mine
    .filter((g) => (g.status === 'scheduled' || g.status === 'postponed') && g.scheduledAt !== null)
    .filter(notPast)
    .sort(earliestFirst);
  const nextGame = liveGame ? null : (pending[0] ?? null);
  const after = liveGame ? pending : pending.slice(1);

  const done = mine
    .filter((g) => g.status === 'final' || g.status === 'forfeited')
    .sort((a, b) => ms(b) - ms(a))
    .slice(0, TEAM_RECENT_LIMIT);

  const row = input.standings.find((s) => s.teamId === teamId);
  const batting = input.batting.filter((b) => b.teamId === teamId);
  const pitching = input.pitching.filter((p) => p.teamId === teamId);

  return {
    teamId,
    record: row
      ? { w: row.w, l: row.l, t: row.t, rank: row.rank ?? null, streak: row.streak, rs: row.rs, ra: row.ra }
      : null,
    live: liveGame ? homeGame(liveGame, byGame) : null,
    next: nextGame ? homeGame(nextGame, byGame) : null,
    upcoming: after.slice(0, TEAM_UPCOMING_LIMIT).map((g) => homeGame(g, byGame)),
    recent: done.map((g) => homeGame(g, byGame)),
    leaders: {
      avg: leaders(batting, (b) => b.avg, 'high', (b) => b.pa >= 1),
      hr: leaders(batting, (b) => b.hr, 'high', (b) => b.hr > 0),
      rbi: leaders(batting, (b) => b.rbi, 'high', (b) => b.rbi > 0),
      era: leaders(pitching, (p) => p.era, 'low', (p) => p.outsRecorded >= 3),
      k: leaders(pitching, (p) => p.k, 'high', (p) => p.k > 0),
    },
  };
}
