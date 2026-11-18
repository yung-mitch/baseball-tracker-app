import { fireEvent, render } from '@testing-library/react-native';

import PitchersScreen from '@/app/(tabs)/stats/pitchers';
import { useLeague } from '@/lib/league-context';
import { useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { usePitcherEligibility, usePitcherWatchlist, useToggleWatch } from '@/lib/stats-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();
let mockParams: { teamId?: string } = {};

jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => React.ReactNode } }) => {
      const React = jest.requireActual<typeof import('react')>('react');
      return React.createElement(React.Fragment, null, options?.headerRight?.());
    },
  },
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({ useTeams: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/stats-api', () => ({
  usePitcherEligibility: jest.fn(),
  usePitcherWatchlist: jest.fn(),
  useToggleWatch: jest.fn(),
}));
const toggleWatch = jest.fn();

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
const ok = (data: unknown) => ({ isPending: false, isError: false, isSuccess: true, data, error: null, refetch: jest.fn() });
const pending = { isPending: true, isError: false, isSuccess: false, data: undefined, error: null, refetch: jest.fn() };
const failed = (error: Error) => ({ isPending: false, isError: true, isSuccess: false, data: undefined, error, refetch: jest.fn() });

const TEAMS = [
  { id: 'bears', name: 'Bears', shortName: null, abbreviation: 'BEA', primaryColor: null, secondaryColor: null },
  { id: 'tigers', name: 'Tigers', shortName: null, abbreviation: 'TIG', primaryColor: null, secondaryColor: null },
];
const row = (over: Record<string, unknown>) => ({
  playerId: 'p', teamId: 'bears', name: 'Zed', position: null, lastPitchedOn: null, lastPitches: null,
  eligibleOn: null, availableToday: true, ...over,
});
const ROWS = [
  row({ playerId: 'a', name: 'Ann Rest', lastPitchedOn: '2026-04-05', lastPitches: 60, eligibleOn: '2026-04-08', availableToday: false }),
  row({ playerId: 'b', name: 'Bo Fresh', position: 'P' }),
  row({ playerId: 'c', name: 'Cy Fielder', position: 'SS' }),
  row({ playerId: 'd', name: 'Di Back', teamId: 'tigers', lastPitchedOn: '2026-03-20', lastPitches: 25, eligibleOn: '2026-03-21' }),
];

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  (useTeams as jest.Mock).mockReturnValue(ok(TEAMS));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 's1', name: '2026', leagueId: 'L' }));
  (usePitcherEligibility as jest.Mock).mockReturnValue(ok(ROWS));
  (usePitcherWatchlist as jest.Mock).mockReturnValue(ok(new Set<string>()));
  (useToggleWatch as jest.Mock).mockReturnValue({ mutate: toggleWatch, isError: false });
  as('viewer');
});

it('groups pitchers into Available today and Resting for a viewer', async () => {
  const ui = await render(<PitchersScreen />);
  expect(ui.getByText('View only')).toBeTruthy();
  expect(ui.getByText('Available today')).toBeTruthy();
  expect(ui.getByText('Resting')).toBeTruthy();
  expect(ui.getByText('Ann Rest')).toBeTruthy();
  expect(ui.getByText('Back Wed, Apr 8, 2026')).toBeTruthy();
  expect(ui.getByText('Last threw 60 pitches on Sun, Apr 5, 2026')).toBeTruthy();
  // Never pitched shows as available.
  expect(ui.getByText('Bo Fresh')).toBeTruthy();
  expect(ui.getAllByText('Never pitched')).toHaveLength(2);
  expect(ui.getByText('Di Back')).toBeTruthy();
  // Every rostered player is listed, not only pitchers (D-142).
  expect(ui.getByText('Cy Fielder')).toBeTruthy();
  expect(usePitcherEligibility).toHaveBeenLastCalledWith('s1', null);
});

it('lists a whole team once the team filter is set', async () => {
  const ui = await render(<PitchersScreen />);
  expect(ui.getByLabelText('Filters')).toBeTruthy();
  expect(ui.queryByLabelText('Team')).toBeNull();
  await fireEvent.press(ui.getByLabelText(/^Filters/));
  await fireEvent.press(ui.getByLabelText('Bears'));
  expect(usePitcherEligibility).toHaveBeenLastCalledWith('s1', 'bears');
  await fireEvent.press(ui.getByLabelText('Done'));
  expect(ui.getByLabelText('Filters · 1')).toBeTruthy();
  expect(ui.queryByLabelText('Team')).toBeNull();
  expect(ui.getByText('Cy Fielder')).toBeTruthy();
});

describe('watchlist', () => {
  it('stars and unstars a player, for any member', async () => {
    (usePitcherWatchlist as jest.Mock).mockReturnValue(ok(new Set(['d'])));
    const ui = await render(<PitchersScreen />);

    await fireEvent.press(ui.getByLabelText('Add Bo Fresh to your watchlist'));
    expect(toggleWatch).toHaveBeenLastCalledWith({ playerId: 'b', watch: true });
    await fireEvent.press(ui.getByLabelText('Remove Di Back from your watchlist'));
    expect(toggleWatch).toHaveBeenLastCalledWith({ playerId: 'd', watch: false });
    // Starring never opens the player.
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('lists starred players first', async () => {
    (usePitcherWatchlist as jest.Mock).mockReturnValue(ok(new Set(['c'])));
    const ui = await render(<PitchersScreen />);
    const names = ui.getAllByLabelText(/^(Bo Fresh|Cy Fielder|Di Back),/).map((n) => n.props.accessibilityLabel.split(',')[0]);
    expect(names).toEqual(['Cy Fielder', 'Bo Fresh', 'Di Back']);
  });

  it('shows only starred players with "Watchlist only"', async () => {
    (usePitcherWatchlist as jest.Mock).mockReturnValue(ok(new Set(['a'])));
    const ui = await render(<PitchersScreen />);
    await fireEvent.press(ui.getByLabelText(/^Filters/));
    await fireEvent(ui.getByLabelText('Watchlist only'), 'valueChange', true);
    await fireEvent.press(ui.getByLabelText('Done'));

    expect(ui.getByLabelText('Filters · 1')).toBeTruthy();
    expect(ui.getByText('Ann Rest')).toBeTruthy();
    expect(ui.queryByText('Bo Fresh')).toBeNull();
  });

  it('explains an empty watchlist', async () => {
    const ui = await render(<PitchersScreen />);
    await fireEvent.press(ui.getByLabelText(/^Filters/));
    await fireEvent(ui.getByLabelText('Watchlist only'), 'valueChange', true);
    await fireEvent.press(ui.getByLabelText('Done'));
    expect(ui.getByText('Your watchlist is empty')).toBeTruthy();
  });
});

it('starts filtered when opened from a team page, ignoring an unknown team', async () => {
  mockParams = { teamId: 'tigers' };
  const ui = await render(<PitchersScreen />);
  expect(usePitcherEligibility).toHaveBeenLastCalledWith('s1', 'tigers');
  expect(ui.getByLabelText('Filters · 1')).toBeTruthy();
  expect(ui.getByText('Di Back')).toBeTruthy();
});

it('ignores a team filter from a stale link', async () => {
  mockParams = { teamId: 'elsewhere' };
  await render(<PitchersScreen />);
  expect(usePitcherEligibility).toHaveBeenLastCalledWith('s1', null);
});

it('opens a player', async () => {
  const ui = await render(<PitchersScreen />);
  await fireEvent.press(ui.getByLabelText(/^Bo Fresh/));
  expect(mockPush).toHaveBeenCalledWith('/stats/player/b');
});

it('shows a loading state', async () => {
  (usePitcherEligibility as jest.Mock).mockReturnValue(pending);
  const ui = await render(<PitchersScreen />);
  expect(ui.getByLabelText('Loading')).toBeTruthy();
});

it('says when nobody is listed', async () => {
  (usePitcherEligibility as jest.Mock).mockReturnValue(ok([]));
  const ui = await render(<PitchersScreen />);
  expect(ui.getByText('No players yet')).toBeTruthy();
});

it('shows the fallback, never raw server text, and retries', async () => {
  const refetch = jest.fn();
  (usePitcherEligibility as jest.Mock).mockReturnValue({ ...failed(new Error('relation v_pitcher_eligibility')), refetch });
  const ui = await render(<PitchersScreen />);
  expect(ui.getByText("Couldn't load pitcher availability.")).toBeTruthy();
  expect(ui.queryByText(/v_pitcher/)).toBeNull();
  await fireEvent.press(ui.getByText('Try again'));
  expect(refetch).toHaveBeenCalled();
});

it('shows the error, not "No current season", when the current season fails', async () => {
  (useCurrentSeason as jest.Mock).mockReturnValue(failed(new Error('boom')));
  const ui = await render(<PitchersScreen />);
  expect(ui.getByText("Couldn't load pitcher availability.")).toBeTruthy();
  expect(ui.queryByText('No current season')).toBeNull();
});

it('pull-to-refresh refetches the board and the teams', async () => {
  const refetch = jest.fn();
  (usePitcherEligibility as jest.Mock).mockReturnValue({ ...ok(ROWS), refetch });
  const ui = await render(<PitchersScreen />);
  await ui.getByTestId('stats-scroll').props.refreshControl.props.onRefresh();
  expect(refetch).toHaveBeenCalledTimes(1);
});
