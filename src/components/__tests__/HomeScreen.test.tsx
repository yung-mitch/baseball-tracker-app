import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/home/index';
import { useGames, useGameTotals, type GameListItem, type GameTotals } from '@/lib/games-api';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { useCurrentSeason } from '@/lib/season';
import { useSeasonBatting, useSeasonPitching, useStandings } from '@/lib/stats-api';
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
jest.mock('@/lib/stats-api', () => ({
  useStandings: jest.fn(),
  useSeasonBatting: jest.fn(),
  useSeasonPitching: jest.fn(),
}));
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
  // Step the local calendar date, not 24-hour blocks: a clock-change day is 23 or 25 hours long.
  const today = fromUtcIso(new Date().toISOString(), ZONE).date;
  const [y, m, d] = today.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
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

const STANDINGS = [
  { teamId: 'bears', rank: 1, gp: 4, w: 3, l: 1, t: 0, pct: 0.75, gb: 0, rs: 20, ra: 10, runDiff: 10, streak: 'W2' },
];
const BATTING = [
  { playerId: 'p1', teamId: 'bears', name: 'Ann Ash', qualified: true, g: 4, pa: 10, ab: 10, h: 4, hr: 2, rbi: 5, avg: 0.4 },
];
const PITCHING = [
  { playerId: 'p2', teamId: 'bears', name: 'Bo Birch', qualified: true, g: 2, outsRecorded: 9, er: 3, k: 7, era: 2.5 },
];

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  (useStandings as jest.Mock).mockReturnValue(ok(STANDINGS));
  (useSeasonBatting as jest.Mock).mockReturnValue(ok(BATTING));
  (useSeasonPitching as jest.Mock).mockReturnValue(ok(PITCHING));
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

  it('shows a league viewer neither the section nor those games', async () => {
    (useGames as jest.Mock).mockReturnValue(ok(STUCK));
    (useGameTotals as jest.Mock).mockReturnValue(ok([]));
    const ui = await render(<HomeScreen />);

    expect(ui.queryByText('Needs attention')).toBeNull();
    expect(ui.queryByLabelText(/^Tigers at Bears/)).toBeNull();
    expect(ui.getByText('No games this week')).toBeTruthy();
  });

  it.each(['homeManager', 'homeTeamAdmin', 'awayManager'] as const)(
    'shows %s no "Needs attention" section',
    async (persona) => {
      as(persona);
      (useGames as jest.Mock).mockReturnValue(ok(STUCK));
      (useGameTotals as jest.Mock).mockReturnValue(ok([]));
      const ui = await render(<HomeScreen />);

      expect(ui.queryByText('Needs attention')).toBeNull();
      expect(ui.queryByText('No games this week')).toBeNull();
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

describe('My team', () => {
  const bears = { id: 'bears', name: 'Bears' };
  const tigers = { id: 'tigers', name: 'Tigers' };
  const headers = (ui: Awaited<ReturnType<typeof render>>) =>
    ui.getAllByRole('header').map((h) => within(h).getByText(/./).props.children);
  /** A membership with the given league role and team roles. */
  function ctx(
    role: 'commissioner' | 'league_admin' | 'viewer' | null,
    teams: { id: string; name: string }[],
    teamRole = 'manager'
  ) {
    const base = leagueContext('viewer');
    const activeLeague = { ...base.activeLeague, role, effectiveRole: role, teams: teams.map((t) => ({ ...t, role: teamRole })) };
    (useLeague as jest.Mock).mockReturnValue({ ...base, memberships: [activeLeague], activeLeague });
  }

  it('gives a team manager with one team their team and nothing else', async () => {
    ctx(null, [bears]);
    const ui = await render(<HomeScreen />);

    expect(ui.getByLabelText(/^Bears, record 3-1-0, Rank 1 · Streak W2 · RS 20 · RA 10/)).toBeTruthy();
    expect(headers(ui)).toEqual(['Live now', 'Upcoming', 'Recent results', 'Team leaders']);
    expect(ui.queryByLabelText('My team')).toBeNull();
    expect(ui.queryByText('Coming up')).toBeNull();
    expect(ui.queryByText('Schedule a game')).toBeNull();
    expect(ui.getByLabelText('AVG leader Ann Ash, .400')).toBeTruthy();
    expect(ui.getByLabelText('ERA leader Bo Birch, 2.50, approximate')).toBeTruthy();
  });

  it("marks recent results W or L from the team's side", async () => {
    ctx(null, [bears, tigers]);
    const ui = await render(<HomeScreen />);

    expect(ui.getByLabelText(/^Tigers 4, Bears 6, W · /)).toBeTruthy();
    expect(ui.getByLabelText(/^Tigers W, Bears L, L · /)).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Tigers'));
    expect(ui.getByLabelText(/^Tigers 4, Bears 6, L · /)).toBeTruthy();
    expect(ui.getByLabelText(/^Tigers W, Bears L, W · /)).toBeTruthy();
  });

  it('shows no games of other seasons when the league has no current season', async () => {
    ctx(null, [bears]);
    (useCurrentSeason as jest.Mock).mockReturnValue(ok(null));
    for (const hook of [useStandings, useSeasonBatting, useSeasonPitching]) (hook as jest.Mock).mockReturnValue(ok(undefined));
    const ui = await render(<HomeScreen />);

    expect(ui.getByLabelText(/^Bears, record —, No games played yet/)).toBeTruthy();
    expect(ui.queryByText('Recent results')).toBeNull();
  });

  it('gives a team viewer their team too', async () => {
    ctx(null, [bears], 'viewer');
    const ui = await render(<HomeScreen />);

    expect(ui.getByLabelText(/^Bears, record 3-1-0/)).toBeTruthy();
    expect(ui.queryByText('Coming up')).toBeNull();
  });

  it('shows a team chip row for two teams, picks one and remembers it', async () => {
    ctx(null, [bears, tigers]);
    const ui = await render(<HomeScreen />);

    expect(ui.getByLabelText('My team')).toBeTruthy();
    expect(ui.getByLabelText(/^Bears, record 3-1-0/)).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Tigers'));
    expect(ui.getByLabelText(/^Tigers, record —, No games played yet/)).toBeTruthy();
    await waitFor(async () => expect(await AsyncStorage.getItem('home-team:L')).toBe('tigers'));
  });

  it('opens the remembered team', async () => {
    await AsyncStorage.setItem('home-team:L', 'tigers');
    ctx(null, [bears, tigers]);
    const ui = await render(<HomeScreen />);

    await waitFor(() => expect(ui.getByLabelText(/^Tigers, record/)).toBeTruthy());
  });

  it('falls back to the first team when the remembered one is no longer the user\'s', async () => {
    await AsyncStorage.setItem('home-team:L', 'gone');
    ctx(null, [bears, tigers]);
    const ui = await render(<HomeScreen />);

    await waitFor(() => expect(AsyncStorage.getItem).toHaveBeenCalled());
    // Let the stored pick resolve and be applied before asserting the fallback.
    await act(async () => {});
    expect(ui.getByLabelText(/^Bears, record 3-1-0/)).toBeTruthy();
    expect(ui.queryByLabelText(/^Tigers, record/)).toBeNull();
  });

  it('still works when the stored pick cannot be read', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('denied'));
    ctx(null, [bears, tigers]);
    const ui = await render(<HomeScreen />);

    expect(ui.getByLabelText(/^Bears, record 3-1-0/)).toBeTruthy();
  });

  it('shows league staff with a team their team and the league sections', async () => {
    ctx('commissioner', [bears]);
    (useGames as jest.Mock).mockReturnValue(ok([...GAMES, game('stale', noon(-1), 'scheduled')]));
    const ui = await render(<HomeScreen />);

    expect(ui.getByLabelText(/^Bears, record 3-1-0/)).toBeTruthy();
    expect(headers(ui)).toEqual([
      'Live now', 'Upcoming', 'Recent results', 'Team leaders',
      'Live now', 'Today', 'Needs attention', 'Coming up', 'Recent results',
    ]);
    expect(ui.getByText('Schedule a game')).toBeTruthy();
  });

  it('shows league staff with no team only the league sections', async () => {
    as('leagueAdmin');
    const ui = await render(<HomeScreen />);

    expect(headers(ui)).toEqual(['Live now', 'Today', 'Coming up', 'Recent results']);
    expect(ui.queryByText('Pitcher availability')).toBeNull();
    expect(ui.queryByLabelText('My team')).toBeNull();
  });

  it('shows a league viewer with no team the league sections and fetches no team numbers', async () => {
    const ui = await render(<HomeScreen />);

    expect(headers(ui)).toEqual(['Live now', 'Today', 'Coming up', 'Recent results']);
    expect(useStandings).toHaveBeenCalledWith(null);
    expect(useSeasonBatting).toHaveBeenCalledWith(null);
    expect(useSeasonPitching).toHaveBeenCalledWith(null);
  });

  it('shows a team with nothing yet as empty', async () => {
    ctx(null, [bears]);
    (useGames as jest.Mock).mockReturnValue(ok([]));
    (useGameTotals as jest.Mock).mockReturnValue(ok([]));
    (useStandings as jest.Mock).mockReturnValue(ok([]));
    (useSeasonBatting as jest.Mock).mockReturnValue(ok([]));
    (useSeasonPitching as jest.Mock).mockReturnValue(ok([]));
    const ui = await render(<HomeScreen />);

    expect(ui.getByText('No games yet')).toBeTruthy();
    expect(ui.getByLabelText(/^Bears, record —, No games played yet/)).toBeTruthy();
  });

  it('shows loading while the team numbers load', async () => {
    ctx(null, [bears]);
    (useStandings as jest.Mock).mockReturnValue(pending);
    const ui = await render(<HomeScreen />);

    expect(ui.getByLabelText('Loading')).toBeTruthy();
  });

  it('shows an error, never raw server text, when the team numbers fail', async () => {
    ctx(null, [bears]);
    (useSeasonBatting as jest.Mock).mockReturnValue(failed(new Error('relation "v_season_batting" does not exist')));
    const ui = await render(<HomeScreen />);

    expect(ui.getByText("Couldn't load your team's numbers.")).toBeTruthy();
    expect(ui.queryByText(/relation/)).toBeNull();
    expect(ui.queryByText('No games yet')).toBeNull();
  });

  it('shows a games error once when staff have a team', async () => {
    ctx('commissioner', [bears]);
    (useGames as jest.Mock).mockReturnValue(failed(new Error('boom')));
    const ui = await render(<HomeScreen />);

    expect(ui.getAllByText("Couldn't load the games.")).toHaveLength(1);
  });

  it('shows a games error to a team member', async () => {
    ctx(null, [bears]);
    (useGames as jest.Mock).mockReturnValue(failed(new Error('boom')));
    const ui = await render(<HomeScreen />);

    expect(ui.getByText("Couldn't load the games.")).toBeTruthy();
    expect(ui.queryByText(/boom/)).toBeNull();
  });

  it('pull-to-refresh refetches the team numbers too', async () => {
    ctx(null, [bears]);
    const standingsRefetch = jest.fn();
    const battingRefetch = jest.fn();
    const pitchingRefetch = jest.fn();
    const gamesRefetch = jest.fn();
    (useStandings as jest.Mock).mockReturnValue({ ...ok(STANDINGS), refetch: standingsRefetch });
    (useSeasonBatting as jest.Mock).mockReturnValue({ ...ok(BATTING), refetch: battingRefetch });
    (useSeasonPitching as jest.Mock).mockReturnValue({ ...ok(PITCHING), refetch: pitchingRefetch });
    (useGames as jest.Mock).mockReturnValue({ ...ok(GAMES), refetch: gamesRefetch });
    const ui = await render(<HomeScreen />);

    await ui.getByTestId('home-scroll').props.refreshControl.props.onRefresh();
    expect(standingsRefetch).toHaveBeenCalledTimes(1);
    expect(battingRefetch).toHaveBeenCalledTimes(1);
    expect(pitchingRefetch).toHaveBeenCalledTimes(1);
    expect(gamesRefetch).toHaveBeenCalledTimes(1);
  });

  it('footnotes the ERA leaders as approximate, as the Stats screen does', async () => {
    ctx(null, [bears]);
    const ui = await render(<HomeScreen />);

    expect(ui.getByLabelText('ERA leader Bo Birch, 2.50, approximate')).toBeTruthy();
    expect(ui.getByText('* Earned runs are approximate.')).toBeTruthy();
    expect(ui.getByLabelText('AVG leader Ann Ash, .400')).toBeTruthy();
  });

  it('shows the team with no record, not loading, when the league has no current season', async () => {
    ctx(null, [bears]);
    (useCurrentSeason as jest.Mock).mockReturnValue(ok(null));
    (useGames as jest.Mock).mockReturnValue(ok([]));
    (useGameTotals as jest.Mock).mockReturnValue(ok([]));
    (useStandings as jest.Mock).mockReturnValue({ ...pending, isPending: true });
    (useSeasonBatting as jest.Mock).mockReturnValue({ ...pending, isPending: true });
    (useSeasonPitching as jest.Mock).mockReturnValue({ ...pending, isPending: true });
    const ui = await render(<HomeScreen />);

    expect(ui.queryByLabelText('Loading')).toBeNull();
    expect(ui.getByLabelText(/^Bears, record —, No games played yet/)).toBeTruthy();
    expect(ui.getByText('No games yet')).toBeTruthy();
  });

  it('lets a chip tap before the stored pick loads win over it', async () => {
    let release: (v: string | null) => void = () => {};
    jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise((r) => (release = r)));
    ctx(null, [bears, tigers]);
    const ui = await render(<HomeScreen />);

    await fireEvent.press(ui.getByLabelText('Tigers'));
    await waitFor(() => expect(ui.getByLabelText(/^Tigers, record/)).toBeTruthy());
    release('bears');
    await new Promise((r) => setTimeout(r, 0));
    expect(ui.getByLabelText(/^Tigers, record/)).toBeTruthy();
    expect(ui.queryByLabelText(/^Bears, record/)).toBeNull();
  });

  it('opens the team, a leader, pitcher availability and a game', async () => {
    ctx(null, [bears]);
    const ui = await render(<HomeScreen />);

    await fireEvent.press(ui.getByLabelText(/^Bears, record 3-1-0/));
    expect(mockPush).toHaveBeenLastCalledWith('/stats/team/bears');
    await fireEvent.press(ui.getByLabelText('HR leader Ann Ash, 2'));
    expect(mockPush).toHaveBeenLastCalledWith('/stats/player/p1');
    await fireEvent.press(ui.getByText('Pitcher availability'));
    expect(mockPush).toHaveBeenLastCalledWith('/stats/pitchers?teamId=bears');
    await fireEvent.press(ui.getByLabelText(/^Tigers 4, Bears 6/));
    expect(mockPush).toHaveBeenLastCalledWith('/game/done');
  });
});
