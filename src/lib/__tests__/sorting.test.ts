import { sortGames, type GameListItem } from '@/lib/games-api';
import { sortRoster, type RosterPlayer } from '@/lib/roster-api';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

function game(id: string, status: string, scheduledAt: string | null, createdAt = '2026-01-01T00:00:00Z'): GameListItem {
  return {
    id,
    status,
    scheduledAt,
    createdAt,
    homeTeamId: 'h',
    awayTeamId: 'a',
    scorerTeamId: 'h',
    homeName: 'Home',
    awayName: 'Away',
    homeTeam: { name: 'Home', abbreviation: null, primaryColor: null, secondaryColor: null },
    awayTeam: { name: 'Away', abbreviation: null, primaryColor: null, secondaryColor: null },
    venue: null,
    forfeitWinnerTeamId: null,
    seasonId: 's1',
  };
}

function player(id: string, jerseyNumber: string | null, lastName: string): RosterPlayer {
  return {
    entryId: id,
    playerId: id,
    firstName: 'Sam',
    lastName,
    jerseyNumber,
    primaryPosition: null,
    bats: null,
    throws: null,
  };
}

describe('sortGames', () => {
  it('puts in-progress games first, then newest scheduled first', () => {
    const sorted = sortGames([
      game('old', 'final', '2026-05-01T12:00:00Z'),
      game('live-old', 'in_progress', '2026-04-01T12:00:00Z'),
      game('new', 'scheduled', '2026-06-01T12:00:00Z'),
      game('live-new', 'in_progress', '2026-04-02T12:00:00Z'),
    ]);

    expect(sorted.map((g) => g.id)).toEqual(['live-new', 'live-old', 'new', 'old']);
  });

  it('falls back to created time when a game has no scheduled time', () => {
    const sorted = sortGames([
      game('unscheduled', 'scheduled', null, '2026-07-01T00:00:00Z'),
      game('scheduled', 'scheduled', '2026-06-01T00:00:00Z'),
    ]);

    expect(sorted.map((g) => g.id)).toEqual(['unscheduled', 'scheduled']);
  });
});

describe('sortRoster', () => {
  it('orders by jersey number numerically with numberless players last', () => {
    const sorted = sortRoster([
      player('none', null, 'Adams'),
      player('ten', '10', 'Brown'),
      player('two', '2', 'Clark'),
      player('zero', '00', 'Davis'),
    ]);

    expect(sorted.map((p) => p.entryId)).toEqual(['zero', 'two', 'ten', 'none']);
  });
});
