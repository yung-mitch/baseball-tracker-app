import type { GameListItem, GameTotals } from '@/lib/games-api';
import { groupHomeGames } from '@/lib/home';

const LOOK = { name: 'T', abbreviation: null, primaryColor: null, secondaryColor: null };

function game(id: string, scheduledAt: string | null, status = 'scheduled', extra: Partial<GameListItem> = {}): GameListItem {
  return {
    id, status, scheduledAt, createdAt: '2026-01-01T00:00:00Z',
    homeTeamId: 'home', awayTeamId: 'away', scorerTeamId: 'home',
    homeName: 'Bears', awayName: 'Tigers', homeTeam: LOOK, awayTeam: LOOK,
    venue: null, forfeitWinnerTeamId: null, seasonId: 's1', ...extra,
  };
}
const totals = (gameId: string, awayRuns: number, homeRuns: number): GameTotals => ({
  gameId, status: 'final', homeTeamId: 'home', awayTeamId: 'away', homeRuns, awayRuns,
  homeHits: 0, awayHits: 0, homeErrors: 0, awayErrors: 0, forfeitWinnerTeamId: null, innings: 7,
});

// Noon on Tue Mar 10 2026 in Chicago (CDT, UTC-5).
const NOW = new Date('2026-03-10T17:00:00Z');
const ZONE = 'America/Chicago';
const ids = (list: { game: GameListItem }[]) => list.map((h) => h.game.id);

it('groups by league-local day across midnight UTC', () => {
  // 8 PM Mar 10 in Chicago is 01:00Z on Mar 11: still "today" there.
  const evening = game('evening', '2026-03-11T01:00:00Z');
  // 8 PM Mar 11 in Chicago is 01:00Z on Mar 12: tomorrow.
  const tomorrow = game('tomorrow', '2026-03-12T01:00:00Z');
  const g = groupHomeGames([tomorrow, evening], [], NOW, ZONE);
  expect(ids(g.today)).toEqual(['evening']);
  expect(ids(g.upcoming)).toEqual(['tomorrow']);
});

it('puts live games first and keeps them out of the other groups', () => {
  const g = groupHomeGames([game('live', '2026-03-10T20:00:00Z', 'in_progress')], [], NOW, ZONE);
  expect(ids(g.live)).toEqual(['live']);
  expect(g.today).toEqual([]);
});

it('upcoming covers 7 days after today, scheduled or postponed, capped at 10', () => {
  const many = Array.from({ length: 12 }, (_, i) => game(`u${i}`, `2026-03-11T${String(12 + (i % 10)).padStart(2, '0')}:00:00Z`));
  const g = groupHomeGames(
    [...many, game('far', '2026-03-18T18:00:00Z'), game('late', '2026-03-19T18:00:00Z'), game('pp', '2026-03-12T18:00:00Z', 'postponed')],
    [], NOW, ZONE
  );
  expect(g.upcoming).toHaveLength(10);
  const wide = groupHomeGames([game('far', '2026-03-17T18:00:00Z'), game('late', '2026-03-18T18:00:00Z'), game('pp', '2026-03-12T18:00:00Z', 'postponed')], [], NOW, ZONE);
  expect(ids(wide.upcoming)).toEqual(['pp', 'far']);
});

it('recent is final or forfeited in the last 7 days, newest first, with scores, capped at 10', () => {
  const finals = [
    game('old', '2026-03-02T18:00:00Z', 'final'),
    game('a', '2026-03-05T18:00:00Z', 'final'),
    game('b', '2026-03-08T18:00:00Z', 'final'),
  ];
  const g = groupHomeGames(finals, [totals('a', 2, 3), totals('b', 5, 1)], NOW, ZONE);
  expect(ids(g.recent)).toEqual(['b', 'a']);
  expect(g.recent[0].score).toEqual({ away: 5, home: 1 });
  const capped = groupHomeGames(
    Array.from({ length: 12 }, (_, i) => game(`f${i}`, `2026-03-0${(i % 3) + 5}T18:00:00Z`, 'final')),
    [], NOW, ZONE
  );
  expect(capped.recent).toHaveLength(10);
});

it('forfeit shows W/L text, not a score', () => {
  const f = game('f', '2026-03-08T18:00:00Z', 'forfeited', { forfeitWinnerTeamId: 'away' });
  const g = groupHomeGames([f], [totals('f', 0, 0)], NOW, ZONE);
  expect(g.recent[0].score).toBeNull();
  expect(g.recent[0].forfeit).toEqual({ away: 'W', home: 'L' });
});

it('without a usable zone it lists the next games and latest results without day windows', () => {
  const g = groupHomeGames(
    [game('far', '2027-01-01T18:00:00Z'), game('old', '2025-01-01T18:00:00Z', 'final')],
    [], NOW, null
  );
  expect(g.today).toEqual([]);
  expect(ids(g.upcoming)).toEqual(['far']);
  expect(ids(g.recent)).toEqual(['old']);
  expect(g.attention).toEqual([]);
});

it('needs attention: a past scheduled game never started, and a postponed game dated today or earlier', () => {
  const g = groupHomeGames(
    [
      game('pp-today', '2026-03-10T23:00:00Z', 'postponed'),
      game('stale', '2026-03-09T23:00:00Z'),
      game('pp-old', '2026-02-01T18:00:00Z', 'postponed'),
      // 8 PM Mar 10 in Chicago: still today, so it is Today's, not stuck.
      game('tonight', '2026-03-11T01:00:00Z'),
      game('pp-next', '2026-03-12T18:00:00Z', 'postponed'),
      game('undated', null),
    ],
    [], NOW, ZONE
  );
  expect(ids(g.attention)).toEqual(['pp-old', 'stale', 'pp-today']);
  expect(ids(g.today)).toEqual(['tonight']);
  expect(ids(g.upcoming)).toEqual(['pp-next']);
});

it('keeps a suspended game, whatever its date, under live after the games in progress', () => {
  const g = groupHomeGames(
    [
      game('susp-old', '2026-03-01T18:00:00Z', 'suspended'),
      game('live', '2026-03-10T18:00:00Z', 'in_progress'),
      game('susp-today', '2026-03-10T16:00:00Z', 'suspended'),
    ],
    [totals('susp-old', 3, 2)], NOW, ZONE
  );
  expect(ids(g.live)).toEqual(['live', 'susp-old', 'susp-today']);
  expect(g.live[1].score).toEqual({ away: 3, home: 2 });
  expect([...g.today, ...g.upcoming, ...g.recent, ...g.attention]).toEqual([]);
});

it('without a usable zone it leaves out scheduled games that are already past', () => {
  const g = groupHomeGames(
    [game('past', '2025-01-01T18:00:00Z'), game('past-pp', '2025-01-02T18:00:00Z', 'postponed'), game('far', '2027-01-01T18:00:00Z')],
    [], NOW, null
  );
  expect(ids(g.upcoming)).toEqual(['far']);
});
