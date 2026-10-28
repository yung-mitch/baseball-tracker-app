/**
 * @jest-environment ./jest.timezone-env.js
 * @jest-environment-options {"timeZone": "Asia/Tokyo"}
 */
// The device is in Asia/Tokyo, far from the league's zone (Chicago).
import type { GameListItem, GameTotals } from '@/lib/games-api';
import { buildTeamHome } from '@/lib/home';
import type { BattingLine, PitchingLine, StandingRow } from '@/lib/stats-api';

const LOOK = { name: 'T', abbreviation: null, primaryColor: null, secondaryColor: null };

function game(id: string, scheduledAt: string | null, status = 'scheduled', extra: Partial<GameListItem> = {}): GameListItem {
  return {
    id, status, scheduledAt, createdAt: '2026-01-01T00:00:00Z',
    homeTeamId: 'me', awayTeamId: 'other', scorerTeamId: 'me',
    homeName: 'Bears', awayName: 'Tigers', homeTeam: LOOK, awayTeam: LOOK,
    venue: null, forfeitWinnerTeamId: null, seasonId: 's1', ...extra,
  };
}
const totals = (gameId: string, awayRuns: number, homeRuns: number): GameTotals => ({
  gameId, status: 'final', homeTeamId: 'me', awayTeamId: 'other', homeRuns, awayRuns,
  homeHits: 0, awayHits: 0, homeErrors: 0, awayErrors: 0, forfeitWinnerTeamId: null, innings: 7,
});
const bat = (playerId: string, name: string, x: Partial<BattingLine> = {}): BattingLine => ({
  playerId, teamId: 'me', name, qualified: true, g: 1, pa: 4, ab: 4, h: 1, hr: 0, rbi: 0, sb: 0, bb: 0, k: 0,
  avg: 0.25, obp: null, slg: null, ops: null, ...x,
});
const pit = (playerId: string, name: string, x: Partial<PitchingLine> = {}): PitchingLine => ({
  playerId, teamId: 'me', name, qualified: true, g: 1, outsRecorded: 9, h: 0, er: 0, bb: 0, k: 0, era: 3, whip: null, ...x,
});
const standing = (x: Partial<StandingRow> = {}): StandingRow => ({
  teamId: 'me', rank: 2, gp: 10, w: 6, l: 3, t: 1, pct: 0.6, gb: 1, rs: 40, ra: 30, runDiff: 10, streak: 'W2',
  homeW: 0, homeL: 0, homeT: 0, awayW: 0, awayL: 0, awayT: 0, ...x,
});

// Noon on Tue Mar 10 2026 in Chicago (CDT, UTC-5).
const NOW = new Date('2026-03-10T17:00:00Z');
const ZONE = 'America/Chicago';
const base = { teamId: 'me', games: [], totals: [], standings: [], batting: [], pitching: [], now: NOW, timeZone: ZONE };
const ids = (list: { game: GameListItem }[]) => list.map((h) => h.game.id);

it('empty team', () => {
  expect(buildTeamHome(base)).toEqual({
    teamId: 'me', record: null, live: null, next: null, upcoming: [], recent: [],
    leaders: { avg: [], hr: [], rbi: [], era: [], k: [] },
  });
});

it('maps the standings row to the record', () => {
  expect(buildTeamHome({ ...base, standings: [standing(), standing({ teamId: 'x', w: 9 })] }).record).toEqual({
    w: 6, l: 3, t: 1, rank: 2, streak: 'W2', rs: 40, ra: 30,
  });
});

it('league-local day: a Chicago evening game is still next', () => {
  // 8 PM Mar 10 in Chicago is 01:00Z Mar 11, still today there. Another team's game is ignored.
  const other = game('elsewhere', '2026-03-11T01:00:00Z', 'scheduled', { homeTeamId: 'a', awayTeamId: 'b' });
  const h = buildTeamHome({ ...base, games: [game('tonight', '2026-03-11T01:00:00Z'), game('yesterday', '2026-03-10T00:00:00Z'), other] });
  expect(h.next?.game.id).toBe('tonight');
  expect(h.upcoming).toEqual([]);
});

it('live replaces next', () => {
  const h = buildTeamHome({
    ...base,
    games: [game('live', '2026-03-10T16:00:00Z', 'in_progress'), game('later', '2026-03-12T18:00:00Z')],
  });
  expect(h.live?.game.id).toBe('live');
  expect(h.next).toBeNull();
  expect(ids(h.upcoming)).toEqual(['later']);
});

it('upcoming capped at 5 after next', () => {
  const games = Array.from({ length: 9 }, (_, i) => game('g' + i, '2026-03-' + (11 + i) + 'T18:00:00Z'));
  const h = buildTeamHome({ ...base, games });
  expect(h.next?.game.id).toBe('g0');
  expect(ids(h.upcoming)).toEqual(['g1', 'g2', 'g3', 'g4', 'g5']);
});

it('recent newest first with forfeit W/L, capped at 5', () => {
  const games = [
    ...Array.from({ length: 6 }, (_, i) => game('f' + i, '2026-02-0' + (i + 1) + 'T18:00:00Z', 'final')),
    game('ff', '2026-03-01T18:00:00Z', 'forfeited', { forfeitWinnerTeamId: 'other' }),
  ];
  const h = buildTeamHome({ ...base, games, totals: [totals('f5', 1, 4)] });
  expect(ids(h.recent)).toEqual(['ff', 'f5', 'f4', 'f3', 'f2']);
  expect(h.recent[0].forfeit).toEqual({ home: 'L', away: 'W' });
  expect(h.recent[1].score).toEqual({ home: 4, away: 1 });
});

it('leaders rules', () => {
  const h = buildTeamHome({
    ...base,
    batting: [
      bat('1', 'Zed', { avg: 0.4, hr: 2, rbi: 5 }),
      bat('2', 'Amy', { avg: 0.4, hr: 2, rbi: 0 }),
      bat('3', 'Bob', { avg: 0.9, pa: 0, hr: 0 }),
      bat('4', 'Cy', { avg: 0.3, hr: 1, rbi: 1 }),
      bat('5', 'Di', { avg: 0.2, hr: 1, rbi: 1 }),
      bat('6', 'Ed', { avg: 0.1, hr: 1, rbi: 1 }),
      { ...bat('7', 'Other', { avg: 0.99, hr: 50 }), teamId: 'x' },
    ],
    pitching: [
      pit('1', 'P1', { era: 2, k: 5 }),
      pit('2', 'P2', { era: 0, outsRecorded: 2, k: 0 }),
      pit('3', 'P3', { era: 4, k: 7 }),
    ],
  });
  expect(h.leaders.avg.map((l) => l.name)).toEqual(['Amy', 'Zed', 'Cy']);
  expect(h.leaders.hr.map((l) => l.name)).toEqual(['Amy', 'Zed', 'Cy']);
  expect(h.leaders.rbi.map((l) => l.name)).toEqual(['Zed', 'Cy', 'Di']);
  expect(h.leaders.era.map((l) => l.name)).toEqual(['P1', 'P3']);
  expect(h.leaders.k.map((l) => l.name)).toEqual(['P3', 'P1']);
});

it('null zone drops past-dated games', () => {
  const h = buildTeamHome({
    ...base,
    timeZone: null,
    games: [game('past', '2026-03-01T18:00:00Z'), game('soon', '2026-03-12T18:00:00Z'), game('later', '2026-03-13T18:00:00Z')],
  });
  expect(h.next?.game.id).toBe('soon');
  expect(ids(h.upcoming)).toEqual(['later']);
});
