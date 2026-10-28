import { fireEvent, render, within } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/home/index';
import { useGames, useGameTotals, type GameListItem, type GameTotals } from '@/lib/games-api';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { useCurrentSeason } from '@/lib/season';
import { fromUtcIso, toUtcIso } from '@/lib/schedule';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => React.ReactNode } }) => {
      const React = jest.requireActual<typeof import('react')>('react');
      return React.createElement(React.Fragment, null, options?.headerRight?.());
    },
  },
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/games-api', () => ({
  ...jest.requireActual('@/lib/games-api'),
  useGames: jest.fn(),
  useGameTotals: jest.fn(),
}));
jest.mock('@/lib/league-api', () => ({ useLeagueDetails: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));

const ZONE = 'America/Chicago';
const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
const ok = (data: unknown) => ({ isPending: false, isError: false, isSuccess: true, data, error: null, refetch: jest.fn() });
const pending = { isPending: true, isError: false, isSuccess: false, data: undefined, error: null, refetch: jest.fn() };
const failed = (error: Error) => ({ isPending: false, isError: true, isSuccess: false, data: undefined, error, refetch: jest.fn() });

const LOOK = {
  bears: { name: 'Bears', abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null },
  tigers: { name: 'Tigers', abbreviation: 'TIG', primaryColor: null, secondaryColor: null },
};

/** Noon in the league's zone, `days` from today. */
function noon(days: number): string {
  const day = fromUtcIso(new Date(Date.now() + days * 86_400_000).toISOString(), ZONE).date;
  return toUtcIso(day, '12:00', ZONE);
}

function game(id: string, scheduledAt: string | null, status: string, extra: Partial<GameListItem> = {}): GameListItem {
  return {
    id, status, scheduledAt, createdAt: '2026-01-01T00:00:00Z',
    homeTeamId: 'bears', awayTeamId: 'tigers', scorerTeamId: 'bears',
    homeName: 'Bears', awayName: 'Tigers', homeTeam: LOOK.bears, awayTeam: LOOK.tigers,
    venue: null, forfeitWinnerTeamId: null, seasonId: 's1', ...extra,
  };
}
const total = (gameId: string, awayRuns: number, homeRuns: number): GameTotals => ({
  gameId, status: 'final', homeTeamId: 'bears', awayTeamId: 'tigers', homeRuns, awayRuns,
  homeHits: 0, awayHits: 0, homeErrors: 0, awayErrors: 0, forfeitWinnerTeamId: null, innings: 7,
});

const GAMES = [
  game('live', noon(0), 'in_progress'),
  game('today', noon(0), 'scheduled'),
  game('next', noon(2), 'scheduled'),
  game('done', noon(-2), 'final'),
  game('ff', noon(-3), 'forfeited', { forfeitWinnerTeamId: 'tigers' }),
];
const TOTALS = [total('live', 1, 2), total('done', 4, 6)];

beforeEach(() => {
  jest.clearAllMocks();
  (useGames as jest.Mock).mockReturnValue(ok(GAMES));
  (useGameTotals as jest.Mock).mockReturnValue(ok(TOTALS));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 's1', name: '2026', leagueId: 'L' }));
  (useLeagueDetails as jest.Mock).mockReturnValue(ok({ id: 'L', name: 'Sunday League', timezone: ZONE }));
  as('viewer');
});

it('shows live, today, coming up and recent sections with badges and scores', async () => {
  const ui = await render(<HomeScreen />);

  expect(ui.getAllByRole('header').map((h) => within(h).getByText(/./).props.children)).toEqual([
    'Live now', 'Today', 'Coming up', 'Recent results',
  ]);
  const live = ui.getByLabelText(/^Tigers 1, Bears 2/);
  expect(within(live).getAllByText('BEA', { includeHiddenElements: true }).length).toBeGreaterThan(0);
  expect(ui.getByLabelText(/^Tigers 4, Bears 6/)).toBeTruthy();
  // The forfeit shows W and L, not a score.
  expect(ui.getByLabelText(/^Tigers W, Bears L/)).toBeTruthy();
});

it('opens the game when a row is tapped', async () => {
  const ui = await render(<HomeScreen />);

  await fireEvent.press(ui.getByLabelText(/^Tigers 4, Bears 6/));
  expect(mockPush).toHaveBeenCalledWith('/game/done');
});

it('shows "No games this week" when there is nothing to show', async () => {
  (useGames as jest.Mock).mockReturnValue(ok([]));
  (useGameTotals as jest.Mock).mockReturnValue(ok([]));
  const ui = await render(<HomeScreen />);

  expect(ui.getByText('No games this week')).toBeTruthy();
});

describe('games that need attention', () => {
  const STUCK = [
    game('stale', noon(-1), 'scheduled'),
    game('pp', noon(0), 'postponed'),
  ];

  it.each(['commissioner', 'leagueAdmin'] as const)(
    'shows %s a past scheduled game and a postponed one dated today under "Needs attention"',
    async (persona) => {
      as(persona);
      (useGames as jest.Mock).mockReturnValue(ok([...GAMES, ...STUCK]));
      const ui = await render(<HomeScreen />);

      expect(ui.getAllByRole('header').map((h) => within(h).getByText(/./).props.children)).toEqual([
        'Live now', 'Today', 'Needs attention', 'Coming up', 'Recent results',
      ]);
      expect(ui.getAllByLabelText(/^Tigers at Bears, Scheduled/).length).toBe(3);
      expect(ui.getByLabelText(/^Tigers at Bears, Postponed/)).toBeTruthy();
      await fireEvent.press(ui.getByLabelText(/^Tigers at Bears, Postponed/));
      expect(mockPush).toHaveBeenCalledWith('/game/pp');
    }
  );

  it.each(['viewer', 'homeManager', 'homeTeamAdmin', 'awayManager'] as const)(
    'shows %s neither the section nor those games',
    async (persona) => {
      as(persona);
      (useGames as jest.Mock).mockReturnValue(ok(STUCK));
      (useGameTotals as jest.Mock).mockReturnValue(ok([]));
      const ui = await render(<HomeScreen />);

      expect(ui.queryByText('Needs attention')).toBeNull();
      expect(ui.queryByLabelText(/^Tigers at Bears/)).toBeNull();
      expect(ui.getByText('No games this week')).toBeTruthy();
    }
  );
});

it('keeps a suspended game under "Live now", labelled Suspended', async () => {
  (useGames as jest.Mock).mockReturnValue(ok([game('susp', noon(-3), 'suspended')]));
  (useGameTotals as jest.Mock).mockReturnValue(ok([total('susp', 2, 1)]));
  const ui = await render(<HomeScreen />);

  expect(ui.getAllByRole('header').map((h) => within(h).getByText(/./).props.children)).toEqual(['Live now']);
  expect(ui.getByLabelText(/^Tigers 2, Bears 1, Suspended/)).toBeTruthy();
});

it('shows loading', async () => {
  (useGames as jest.Mock).mockReturnValue(pending);
  const ui = await render(<HomeScreen />);
  expect(ui.getByLabelText('Loading')).toBeTruthy();
});

it('shows an error, never raw server text or the empty state', async () => {
  (useGames as jest.Mock).mockReturnValue(failed(new Error('relation "games" does not exist')));
  const ui = await render(<HomeScreen />);
  expect(ui.getByText("Couldn't load the games.")).toBeTruthy();
  expect(ui.queryByText(/relation/)).toBeNull();
  expect(ui.queryByText('No games this week')).toBeNull();
});

it('shows an error when only the totals fail', async () => {
  (useGameTotals as jest.Mock).mockReturnValue(failed(new Error('boom')));
  const ui = await render(<HomeScreen />);
  expect(ui.getByText("Couldn't load the games.")).toBeTruthy();
  expect(ui.queryByText(/boom/)).toBeNull();
});

it('lists games without times, under a banner, when the zone is unusable', async () => {
  (useLeagueDetails as jest.Mock).mockReturnValue(ok({ id: 'L', name: 'Sunday League', timezone: 'Not/AZone' }));
  const ui = await render(<HomeScreen />);

  expect(ui.getByText("Times can't be shown")).toBeTruthy();
  expect(ui.getByLabelText(/^Tigers 4, Bears 6/)).toBeTruthy();
});

it('lets a viewer see everything, with no schedule shortcut', async () => {
  const ui = await render(<HomeScreen />);

  expect(ui.getByText('Live now')).toBeTruthy();
  expect(ui.queryByText('Schedule a game')).toBeNull();
});

it.each(['leagueAdmin', 'commissioner'] as const)('gives %s a "Schedule a game" shortcut', async (persona) => {
  as(persona);
  const ui = await render(<HomeScreen />);

  await fireEvent.press(ui.getByText('Schedule a game'));
  expect(mockPush).toHaveBeenCalledWith('/games/schedule-game');
});

it.each(['homeManager', 'homeTeamAdmin', 'awayManager', 'awayTeamAdmin'] as const)(
  'gives %s no schedule shortcut',
  async (persona) => {
    as(persona);
    const ui = await render(<HomeScreen />);

    expect(ui.queryByText('Schedule a game')).toBeNull();
  }
);

it('pull-to-refresh refetches the games and the totals', async () => {
  const gamesRefetch = jest.fn();
  const totalsRefetch = jest.fn();
  (useGames as jest.Mock).mockReturnValue({ ...ok(GAMES), refetch: gamesRefetch });
  (useGameTotals as jest.Mock).mockReturnValue({ ...ok(TOTALS), refetch: totalsRefetch });
  const ui = await render(<HomeScreen />);

  await ui.getByTestId('home-scroll').props.refreshControl.props.onRefresh();
  expect(gamesRefetch).toHaveBeenCalledTimes(1);
  expect(totalsRefetch).toHaveBeenCalledTimes(1);
});
