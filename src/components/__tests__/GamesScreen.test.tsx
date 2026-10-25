import { fireEvent, render, within } from '@testing-library/react-native';

import GamesScreen from '@/app/(tabs)/games/index';
import type { GameListItem } from '@/lib/games-api';
import { useGames } from '@/lib/games-api';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  // Renders the header buttons so the "+" gate can be asserted.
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
jest.mock('@/lib/games-api', () => ({ ...jest.requireActual('@/lib/games-api'), useGames: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ useLeagueDetails: jest.fn() }));

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
const ok = (data: unknown) => ({ isPending: false, isError: false, data, error: null, refetch: jest.fn(), isRefetching: false });
const zone = (timezone: string) =>
  (useLeagueDetails as jest.Mock).mockReturnValue(ok({ id: 'L', name: 'Sunday League', timezone }));

const LOOK = {
  bears: { name: 'Bears', abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null },
  tigers: { name: 'Tigers', abbreviation: null, primaryColor: null, secondaryColor: null },
  hawks: { name: 'Hawks', abbreviation: 'HAW', primaryColor: null, secondaryColor: null },
};

function game(
  id: string,
  away: keyof typeof LOOK,
  home: keyof typeof LOOK,
  scheduledAt: string | null,
  status = 'scheduled',
  venue: string | null = null
): GameListItem {
  return {
    id,
    status,
    scheduledAt,
    createdAt: '2026-01-01T00:00:00Z',
    homeTeamId: home,
    awayTeamId: away,
    scorerTeamId: home,
    homeName: LOOK[home].name,
    awayName: LOOK[away].name,
    homeTeam: LOOK[home],
    awayTeam: LOOK[away],
    venue,
    forfeitWinnerTeamId: null,
    seasonId: 's1',
  };
}

const GAMES = [
  game('g1', 'tigers', 'bears', '2026-03-09T00:00:00Z', 'scheduled', 'Memorial Field'), // Sun Mar 8, 7 PM in Chicago
  game('g2', 'hawks', 'tigers', '2026-03-08T15:00:00Z', 'postponed'), // Sun Mar 8, 10 AM
  game('g3', 'bears', 'hawks', '2026-03-10T01:00:00Z', 'in_progress'), // Mon Mar 9, 8 PM
  game('g4', 'tigers', 'hawks', null, 'cancelled'),
];

beforeEach(() => {
  jest.clearAllMocks();
  (useGames as jest.Mock).mockReturnValue(ok(GAMES));
  zone('America/Chicago');
  as('viewer');
});

const headers = (ui: Awaited<ReturnType<typeof render>>) => ui.getAllByRole('header').map((h) => within(h).getByText(/./).props.children);
const rows = (ui: Awaited<ReturnType<typeof render>>) =>
  ui.getAllByLabelText(/ at /).map((r) => r.props.accessibilityLabel as string);

it("groups the games by the league's local date, earliest first, unscheduled last", async () => {
  const ui = await render(<GamesScreen />);

  expect(headers(ui)).toEqual(['Sun, Mar 8, 2026', 'Mon, Mar 9, 2026', 'Unscheduled']);
  expect(rows(ui)).toEqual([
    'Hawks at Tigers, Postponed, 10:00 AM',
    'Tigers at Bears, Scheduled, 7:00 PM, Memorial Field',
    'Bears at Hawks, In progress, 8:00 PM',
    'Tigers at Hawks, Cancelled, Unscheduled',
  ]);
  expect(ui.getByText('7:00 PM · Memorial Field')).toBeTruthy();
});

it("shows a league in another zone its own dates and times, whatever the device's zone", async () => {
  zone('Asia/Tokyo');
  const ui = await render(<GamesScreen />);

  expect(headers(ui)).toEqual(['Mon, Mar 9, 2026', 'Tue, Mar 10, 2026', 'Unscheduled']);
  expect(rows(ui)[1]).toBe('Tigers at Bears, Scheduled, 9:00 AM, Memorial Field');
});

it('shows each game with both badges and a status chip', async () => {
  const ui = await render(<GamesScreen />);
  const row = ui.getByLabelText(/^Hawks at Tigers/);

  expect(within(row).getByText('HAW', { includeHiddenElements: true })).toBeTruthy();
  expect(within(row).getByText('TIG', { includeHiddenElements: true })).toBeTruthy();
  expect(within(row).getByText('Postponed')).toBeTruthy();
});

it('filters by team, and clears the filter', async () => {
  const ui = await render(<GamesScreen />);

  await fireEvent.press(ui.getByLabelText('Bears'));
  expect(rows(ui)).toEqual([
    'Tigers at Bears, Scheduled, 7:00 PM, Memorial Field',
    'Bears at Hawks, In progress, 8:00 PM',
  ]);
  expect(headers(ui)).toEqual(['Sun, Mar 8, 2026', 'Mon, Mar 9, 2026']);

  await fireEvent.press(ui.getByLabelText('Bears'));
  expect(rows(ui)).toHaveLength(4);
});

it('opens a game', async () => {
  const ui = await render(<GamesScreen />);
  await fireEvent.press(ui.getByLabelText(/^Tigers at Bears/));
  expect(mockPush).toHaveBeenCalledWith('/game/g1');
});

describe.each(['viewer', 'homeTeamAdmin', 'awayManager'] as const)('as %s', (persona) => {
  it('has no "+"', async () => {
    as(persona);
    const ui = await render(<GamesScreen />);
    expect(ui.queryByLabelText('New game')).toBeNull();
    expect(ui.queryByText('Schedule a game')).toBeNull();
  });
});

describe.each(['leagueAdmin', 'commissioner'] as const)('as %s', (persona) => {
  it('offers "Schedule a game" and "Start an ad-hoc game" from "+"', async () => {
    as(persona);
    const ui = await render(<GamesScreen />);
    expect(ui.queryByText('Schedule a game')).toBeNull();

    await fireEvent.press(ui.getByLabelText('New game'));
    await fireEvent.press(ui.getByLabelText('Schedule a game'));
    expect(mockPush).toHaveBeenLastCalledWith('/games/schedule-game');

    await fireEvent.press(ui.getByLabelText('New game'));
    await fireEvent.press(ui.getByLabelText('Start an ad-hoc game'));
    expect(mockPush).toHaveBeenLastCalledWith('/new-game/teams');
  });
});

it('closes the "+" menu without going anywhere', async () => {
  as('commissioner');
  const ui = await render(<GamesScreen />);
  await fireEvent.press(ui.getByLabelText('New game'));
  await fireEvent.press(ui.getByLabelText('Close'));
  expect(ui.queryByText('Schedule a game')).toBeNull();
  expect(mockPush).not.toHaveBeenCalled();
});

it('shows fixed text, not the raw error, when the games cannot be loaded', async () => {
  (useGames as jest.Mock).mockReturnValue({
    isPending: false,
    isError: true,
    data: undefined,
    error: new Error('JWT expired at 12:00'),
    refetch: jest.fn(),
    isRefetching: false,
  });
  const ui = await render(<GamesScreen />);
  expect(ui.getByText("Couldn't load the games.")).toBeTruthy();
  expect(ui.queryByText(/JWT/)).toBeNull();
});

it("waits for the league's time zone before placing games on dates", async () => {
  (useLeagueDetails as jest.Mock).mockReturnValue({ isPending: true, isError: false, data: undefined, refetch: jest.fn() });
  const ui = await render(<GamesScreen />);
  expect(ui.queryByLabelText(/ at /)).toBeNull();
});

it("offers a retry when the league's time zone cannot be loaded", async () => {
  const refetch = jest.fn();
  (useLeagueDetails as jest.Mock).mockReturnValue({
    isPending: false,
    isError: true,
    data: undefined,
    error: new Error('boom'),
    refetch,
  });
  const ui = await render(<GamesScreen />);
  expect(ui.getByText("Couldn't load the league's time zone.")).toBeTruthy();
  await fireEvent.press(ui.getByLabelText('Try again'));
  expect(refetch).toHaveBeenCalled();
});

it("explains a league zone this device can't use instead of failing to draw", async () => {
  zone('Mars/Olympus');
  const ui = await render(<GamesScreen />);
  expect(ui.getByText(/can't show times in the league's time zone \(Mars\/Olympus\)/)).toBeTruthy();
  expect(ui.queryByLabelText(/ at /)).toBeNull();
});
