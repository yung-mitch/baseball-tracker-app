import { fireEvent, render, within } from '@testing-library/react-native';

import StatsScreen from '@/app/(tabs)/stats/index';
import { useLeague } from '@/lib/league-context';
import { useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { useSeasons } from '@/lib/seasons-api';
import {
  usePitcherWatchlist,
  useSearchPlayers,
  useSeasonBatting,
  useSeasonPitching,
  useStandings,
  useToggleWatch,
} from '@/lib/stats-api';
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
jest.mock('@/lib/roster-api', () => ({ useTeams: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/seasons-api', () => ({ useSeasons: jest.fn() }));
jest.mock('@/lib/stats-api', () => ({
  useStandings: jest.fn(),
  useSearchPlayers: jest.fn(),
  useSeasonBatting: jest.fn(),
  useSeasonPitching: jest.fn(),
  usePitcherWatchlist: jest.fn(),
  useToggleWatch: jest.fn(),
}));
const toggleWatch = jest.fn();

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
const ok = (data: unknown) => ({ isPending: false, isError: false, isSuccess: true, data, error: null, refetch: jest.fn() });
const pending = { isPending: true, isError: false, isSuccess: false, data: undefined, error: null, refetch: jest.fn() };
const failed = (error: Error) => ({ isPending: false, isError: true, isSuccess: false, data: undefined, error, refetch: jest.fn() });

const TEAMS = [
  { id: 'bears', name: 'Bears', shortName: null, abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null },
  { id: 'tigers', name: 'Tigers', shortName: null, abbreviation: 'TIG', primaryColor: null, secondaryColor: null },
];
const PLAYERS = [
  { id: 'sam', name: 'Sam Smith', teamId: 'bears', jersey: '7', position: 'SS', active: true },
  { id: 'sue', name: 'Sue Smithers', teamId: null, jersey: null, position: null, active: false },
];
const SEASONS = [
  { id: 's1', name: '2026', startsOn: null, endsOn: null, isCurrent: true, archivedAt: null },
  { id: 's0', name: '2025', startsOn: null, endsOn: null, isCurrent: false, archivedAt: '2025-12-01T00:00:00Z' },
];
const standing = (teamId: string, rank: number, w: number, l: number, gb: number) => ({
  teamId, rank, gp: w + l, w, l, t: 0, pct: w / (w + l), gb, rs: 10, ra: 4, runDiff: 6, streak: 'W2',
  homeW: 1, homeL: 0, homeT: 0, awayW: 2, awayL: 1, awayT: 0,
});
const hitter = (playerId: string, name: string, avg: number, qualified = true) => ({
  playerId, teamId: 'bears', name, qualified, g: 3, pa: 12, ab: 10, h: 5, hr: 2, rbi: 4, sb: 1, bb: 1, k: 1,
  avg, obp: 0.4, slg: 0.5, ops: 0.9,
});
const arm = (playerId: string, name: string) => ({
  playerId, teamId: 'tigers', name, qualified: true, g: 2, outsRecorded: 14, h: 3, er: 1, bb: 1, k: 6, era: 1.93, whip: 0.9,
});

beforeEach(() => {
  jest.clearAllMocks();
  (useTeams as jest.Mock).mockReturnValue(ok(TEAMS));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 's1', name: '2026', leagueId: 'L' }));
  (useSeasons as jest.Mock).mockReturnValue(ok(SEASONS));
  (useStandings as jest.Mock).mockReturnValue(ok([standing('bears', 1, 3, 1, 0), standing('tigers', 2, 2, 2, 1.5)]));
  (useSeasonBatting as jest.Mock).mockReturnValue(ok([hitter('p1', 'Ann Lee', 0.4), hitter('p2', 'Bo Fox', 0.3, false)]));
  (useSeasonPitching as jest.Mock).mockReturnValue(ok([arm('p3', 'Cy Young')]));
  (useSearchPlayers as jest.Mock).mockReturnValue(ok(PLAYERS));
  (usePitcherWatchlist as jest.Mock).mockReturnValue(ok(new Set()));
  (useToggleWatch as jest.Mock).mockReturnValue({ mutate: toggleWatch, isError: false });
  as('viewer');
});

describe('watchlist (D-146)', () => {
  it('is hidden while nobody is starred, and the player list is not fetched for it', async () => {
    const ui = await render(<StatsScreen />);
    expect(ui.queryByText('Your watchlist')).toBeNull();
    expect(useSearchPlayers).toHaveBeenLastCalledWith({ enabled: false });
  });

  it("lists starred players with this season's line, opens one and unstars one", async () => {
    (usePitcherWatchlist as jest.Mock).mockReturnValue(ok(new Set(['p1', 'p3', 'sam'])));
    const ui = await render(<StatsScreen />);

    expect(useSearchPlayers).toHaveBeenLastCalledWith({ enabled: true });
    expect(ui.getByText('Your watchlist')).toBeTruthy();
    expect(ui.getByLabelText('Ann Lee, AVG .400 · HR 2 · RBI 4')).toBeTruthy();
    expect(ui.getByLabelText('Cy Young, IP 4.2 · ERA 1.93 · K 6')).toBeTruthy();
    expect(ui.getByLabelText('Sam Smith, No games this season')).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('Ann Lee, AVG .400 · HR 2 · RBI 4'));
    expect(mockPush).toHaveBeenCalledWith('/stats/player/p1');
    await fireEvent.press(ui.getByLabelText('Remove Cy Young from your watchlist'));
    expect(toggleWatch).toHaveBeenCalledWith({ playerId: 'p3', watch: false });
  });
});

it('lists a jersey-only light player among the leaders as "#7"', async () => {
  (useSeasonBatting as jest.Mock).mockReturnValue(ok([hitter('l1', '#7', 0.5), hitter('p1', 'Ann Lee', 0.4)]));
  const ui = await render(<StatsScreen />);

  expect(ui.getAllByText('#7').length).toBeGreaterThan(0);
});

it('shows standings, home/away and leaders to a viewer, on the current season', async () => {
  const ui = await render(<StatsScreen />);

  expect(useStandings).toHaveBeenCalledWith('s1');
  expect(ui.getByText('View only')).toBeTruthy();
  const bears = ui.getByLabelText(/^Bears, rank 1/);
  expect(within(bears).getByText('BEA', { includeHiddenElements: true })).toBeTruthy();
  expect(within(bears).getByText('.750')).toBeTruthy();
  expect(ui.getByText('1.5')).toBeTruthy();
  // Home and away records live in the Form column set.
  await fireEvent.press(ui.getByRole('tab', { name: 'Streak & splits' }));
  expect(within(ui.getByLabelText(/^Bears, rank 1/)).getByText('1-0-0')).toBeTruthy();
  expect(within(ui.getByLabelText(/^Bears, rank 1/)).getByText('2-1-0')).toBeTruthy();
  expect(ui.getByText('STRK')).toBeTruthy();
  expect(ui.getByText('Leaders')).toBeTruthy();
  // Unqualified Bo Fox is not an AVG leader.
  expect(ui.getByLabelText('AVG leader 1, Ann Lee, .400')).toBeTruthy();
  expect(ui.queryByLabelText(/AVG leader 2/)).toBeNull();
  expect(ui.getByLabelText('IP leader 1, Cy Young, 4.2')).toBeTruthy();
  expect(ui.getByLabelText('ERA leader 1, Cy Young, 1.93, approximate')).toBeTruthy();
});

it('shows one column set at a time beside the fixed rank and team columns', async () => {
  const ui = await render(<StatsScreen />);

  expect(ui.getByRole('tab', { name: 'Record' }).props.accessibilityState).toMatchObject({ selected: true });
  expect(ui.getByText('PCT')).toBeTruthy();
  expect(ui.queryByText('DIFF')).toBeNull();

  await fireEvent.press(ui.getByRole('tab', { name: 'Runs' }));
  expect(ui.getByText('DIFF')).toBeTruthy();
  expect(ui.queryByText('PCT')).toBeNull();
  expect(ui.getByLabelText(/^Bears, rank 1/)).toBeTruthy();
});

it("opens a column name's meaning, and closes it again", async () => {
  const ui = await render(<StatsScreen />);

  expect(ui.getByText('Tap a column name to see what it means.')).toBeTruthy();
  await fireEvent.press(ui.getByLabelText('GB: Games behind. Tap for its meaning.'));
  expect(ui.getByText(/How far this team trails the leader/)).toBeTruthy();
  expect(ui.getByLabelText('GB: Games behind. Tap for its meaning.').props.accessibilityState).toMatchObject({
    expanded: true,
  });

  await fireEvent.press(ui.getByLabelText('Close definition'));
  expect(ui.queryByText(/How far this team trails the leader/)).toBeNull();

  // The leader card's abbreviation works the same way, and a second tap closes it.
  await fireEvent.press(ui.getByLabelText('AVG: Batting average. Tap for its meaning.'));
  expect(ui.getByText(/Hits divided by at-bats/)).toBeTruthy();
  await fireEvent.press(ui.getByLabelText('AVG: Batting average. Tap for its meaning.'));
  expect(ui.queryByText(/Hits divided by at-bats/)).toBeNull();
});

it('switches season from the picker', async () => {
  const ui = await render(<StatsScreen />);
  expect(ui.getByLabelText('Filters')).toBeTruthy();
  expect(ui.queryByLabelText('Season')).toBeNull();
  await fireEvent.press(ui.getByLabelText(/^Filters/));
  await fireEvent.press(ui.getByLabelText('2025 (archived)'));
  expect(useStandings).toHaveBeenLastCalledWith('s0');
  await fireEvent.press(ui.getByLabelText('Done'));
  expect(ui.getByLabelText('Filters · 1')).toBeTruthy();
});

it('opens a team and a player', async () => {
  const ui = await render(<StatsScreen />);
  await fireEvent.press(ui.getByLabelText(/^Tigers, rank 2/));
  expect(mockPush).toHaveBeenCalledWith('/stats/team/tigers');
  await fireEvent.press(ui.getByLabelText('HR leader 1, Ann Lee, 2'));
  expect(mockPush).toHaveBeenCalledWith('/stats/player/p1');
});

it('shows a loading state', async () => {
  (useStandings as jest.Mock).mockReturnValue(pending);
  const ui = await render(<StatsScreen />);
  expect(ui.getByLabelText('Loading')).toBeTruthy();
});

it('says when no games are finished', async () => {
  (useStandings as jest.Mock).mockReturnValue(ok([]));
  (useSeasonBatting as jest.Mock).mockReturnValue(ok([]));
  (useSeasonPitching as jest.Mock).mockReturnValue(ok([]));
  const ui = await render(<StatsScreen />);
  expect(ui.getByText('No finished games yet')).toBeTruthy();
});

it('shows the fallback, never raw server text, and retries', async () => {
  const refetch = jest.fn();
  (useStandings as jest.Mock).mockReturnValue({ ...failed(new Error('relation v_standings does not exist')), refetch });
  const ui = await render(<StatsScreen />);
  expect(ui.getByText("Couldn't load the stats.")).toBeTruthy();
  expect(ui.queryByText(/v_standings/)).toBeNull();
  await fireEvent.press(ui.getByText('Try again'));
  expect(refetch).toHaveBeenCalled();
});

it('shows the error, not "No current season", when the current season fails to load', async () => {
  (useCurrentSeason as jest.Mock).mockReturnValue(failed(new Error('boom')));
  const ui = await render(<StatsScreen />);
  expect(ui.getByText("Couldn't load the stats.")).toBeTruthy();
  expect(ui.queryByText('No current season')).toBeNull();
});

it('ignores a picked season that is not in the active league after a switch', async () => {
  const ui = await render(<StatsScreen />);
  await fireEvent.press(ui.getByLabelText(/^Filters/));
  await fireEvent.press(ui.getByLabelText('2025 (archived)'));
  expect(useStandings).toHaveBeenLastCalledWith('s0');
  (useSeasons as jest.Mock).mockReturnValue(ok([{ id: 'x1', name: '2030', startsOn: null, endsOn: null, isCurrent: true, archivedAt: null }]));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 'x1', name: '2030', leagueId: 'M' }));
  await ui.rerender(<StatsScreen />);
  expect(useStandings).toHaveBeenLastCalledWith('x1');
});

it('links to the pitcher availability board', async () => {
  const ui = await render(<StatsScreen />);
  await fireEvent.press(ui.getByText('Pitcher availability'));
  expect(mockPush).toHaveBeenCalledWith('/stats/pitchers');
});

it('marks ERA leaders as approximate', async () => {
  const ui = await render(<StatsScreen />);
  expect(ui.getByText('* Earned runs are approximate.')).toBeTruthy();
});

it('pull-to-refresh refetches standings, batting, pitching and teams', async () => {
  const refetches = [useStandings, useSeasonBatting, useSeasonPitching].map((hook) => {
    const refetch = jest.fn();
    (hook as jest.Mock).mockReturnValue({ ...(hook as jest.Mock)(), refetch });
    return refetch;
  });
  const ui = await render(<StatsScreen />);
  await ui.getByTestId('stats-scroll').props.refreshControl.props.onRefresh();
  for (const refetch of refetches) expect(refetch).toHaveBeenCalledTimes(1);
});

describe('search', () => {
  const type = async (ui: Awaited<ReturnType<typeof render>>, text: string) =>
    fireEvent.changeText(ui.getByLabelText('Search players and teams'), text);

  it('shows matching players in place of Standings and Leaders, and a viewer can search', async () => {
    const ui = await render(<StatsScreen />);
    await type(ui, 'smi');
    expect(ui.getByLabelText('Sam Smith, Bears, number 7, SS')).toBeTruthy();
    expect(ui.queryByText('Standings')).toBeNull();
    expect(ui.queryByText('Leaders')).toBeNull();
  });

  it('pull-to-refresh also refetches the player list while searching', async () => {
    const refetch = jest.fn();
    (useSearchPlayers as jest.Mock).mockReturnValue({ ...ok(PLAYERS), refetch });
    const ui = await render(<StatsScreen />);
    await ui.getByTestId('stats-scroll').props.refreshControl.props.onRefresh();
    expect(refetch).not.toHaveBeenCalled();
    await type(ui, 'smi');
    await ui.getByTestId('stats-scroll').props.refreshControl.props.onRefresh();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('shows nothing for a single letter', async () => {
    const ui = await render(<StatsScreen />);
    await type(ui, 's');
    expect(ui.queryByLabelText(/Sam Smith/)).toBeNull();
    expect(ui.getByText('Standings')).toBeTruthy();
  });

  it('opens a player, a team and an inactive player with no team', async () => {
    const ui = await render(<StatsScreen />);
    await type(ui, 'smi');
    await fireEvent.press(ui.getByLabelText('Sam Smith, Bears, number 7, SS'));
    expect(mockPush).toHaveBeenCalledWith('/stats/player/sam');
    expect(ui.getByLabelText('Sue Smithers, No team this season, inactive')).toBeTruthy();
    expect(ui.getByText('Inactive')).toBeTruthy();
    await type(ui, 'tig');
    await fireEvent.press(ui.getByLabelText('Team Tigers'));
    expect(mockPush).toHaveBeenCalledWith('/stats/team/tigers');
  });

  it('brings Standings back when the field is cleared', async () => {
    const ui = await render(<StatsScreen />);
    await type(ui, 'smi');
    await type(ui, '');
    expect(ui.getByText('Standings')).toBeTruthy();
    expect(ui.queryByLabelText(/Sam Smith/)).toBeNull();
  });

  it('says when nothing matches', async () => {
    const ui = await render(<StatsScreen />);
    await type(ui, 'zzz');
    expect(ui.getByText('No players or teams match')).toBeTruthy();
  });

  it('says players are loading', async () => {
    (useSearchPlayers as jest.Mock).mockReturnValue(pending);
    const ui = await render(<StatsScreen />);
    await type(ui, 'smi');
    expect(ui.getByText('Loading players…')).toBeTruthy();
  });

  it('shows the fallback, never raw server text, and retries', async () => {
    const refetch = jest.fn();
    (useSearchPlayers as jest.Mock).mockReturnValue({ ...failed(new Error('relation players denied')), refetch });
    const ui = await render(<StatsScreen />);
    await type(ui, 'smi');
    expect(ui.getByText("Couldn't load the players.")).toBeTruthy();
    expect(ui.queryByText(/denied/)).toBeNull();
    await fireEvent.press(ui.getByText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });

  it('comes back empty when switching league A, B, A', async () => {
    const ui = await render(<StatsScreen />);
    await type(ui, 'smi');
    const base = leagueContext('viewer');
    const inLeague = (id: string) => ({ ...base, activeLeague: { ...base.activeLeague, id } });
    (useLeague as jest.Mock).mockReturnValue(inLeague('M'));
    await ui.rerender(<StatsScreen />);
    (useLeague as jest.Mock).mockReturnValue(inLeague('L'));
    await ui.rerender(<StatsScreen />);
    expect(ui.getByLabelText('Search players and teams').props.value).toBe('');
    expect(ui.getByText('Standings')).toBeTruthy();
  });

  it('keeps taps on results working with the keyboard open', async () => {
    const ui = await render(<StatsScreen />);
    expect(ui.getByTestId('stats-scroll').props.keyboardShouldPersistTaps).toBe('handled');
  });

  it('clears the query on a league switch', async () => {
    const ui = await render(<StatsScreen />);
    await type(ui, 'smi');
    const other = leagueContext('viewer');
    (useLeague as jest.Mock).mockReturnValue({ ...other, activeLeague: { ...other.activeLeague, id: 'M' } });
    await ui.rerender(<StatsScreen />);
    expect(ui.getByLabelText('Search players and teams').props.value).toBe('');
    expect(ui.getByText('Standings')).toBeTruthy();
  });
});
