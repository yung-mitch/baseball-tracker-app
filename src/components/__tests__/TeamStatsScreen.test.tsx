import { fireEvent, render } from '@testing-library/react-native';

import TeamStatsScreen from '@/app/(tabs)/stats/team/[id]';
import { useLeague } from '@/lib/league-context';
import { useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { useSeasons } from '@/lib/seasons-api';
import { useSeasonBatting, useSeasonPitching, useStandings, useTeamSeasonStats } from '@/lib/stats-api';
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
  useLocalSearchParams: () => ({ id: 'bears' }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({ useTeams: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/seasons-api', () => ({ useSeasons: jest.fn() }));
jest.mock('@/lib/stats-api', () => ({
  useStandings: jest.fn(),
  useSeasonBatting: jest.fn(),
  useSeasonPitching: jest.fn(),
  useTeamSeasonStats: jest.fn(),
}));

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
const ok = (data: unknown) => ({ isPending: false, isError: false, isSuccess: true, data, error: null, refetch: jest.fn() });
const pending = { isPending: true, isError: false, isSuccess: false, data: undefined, error: null, refetch: jest.fn() };
const failed = (error: Error) => ({ isPending: false, isError: true, isSuccess: false, data: undefined, error, refetch: jest.fn() });

const TEAMS = [
  { id: 'bears', name: 'Bears', shortName: null, abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null },
  { id: 'tigers', name: 'Tigers', shortName: null, abbreviation: 'TIG', primaryColor: null, secondaryColor: null },
];
const STANDINGS = [
  { teamId: 'bears', rank: 1, gp: 4, w: 3, l: 1, t: 0, pct: 0.75, gb: 0, rs: 10, ra: 4, runDiff: 6, streak: 'W2', homeW: 1, homeL: 0, homeT: 0, awayW: 2, awayL: 1, awayT: 0 },
];
const TOTALS = {
  teamId: 'bears', gp: 4, rs: 10, ra: 4, ab: 120, h: 40, hr: 5, bb: 12, k: 20, sb: 3, avg: 0.333, obp: 0.4, slg: 0.5,
  outsPitched: 14, er: 4, era: 5.14, whip: 1.2, errors: 2,
};
const hitter = (playerId: string, name: string, teamId: string) => ({
  playerId, teamId, name, qualified: true, g: 3, pa: 12, ab: 10, h: 5, hr: 2, rbi: 4, sb: 1, bb: 1, k: 1,
  avg: 0.5, obp: 0.55, slg: 0.9, ops: 1.45,
});
const arm = (playerId: string, name: string, teamId: string) => ({
  playerId, teamId, name, qualified: true, g: 2, outsRecorded: 14, h: 3, er: 1, bb: 1, k: 6, era: 1.93, whip: 0.9,
});
const SEASON_1 = { id: 's1', name: '2026', startsOn: null, endsOn: null, isCurrent: true, archivedAt: null };

beforeEach(() => {
  jest.clearAllMocks();
  (useTeams as jest.Mock).mockReturnValue(ok(TEAMS));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 's1', name: '2026', leagueId: 'L' }));
  (useSeasons as jest.Mock).mockReturnValue(ok([SEASON_1]));
  (useStandings as jest.Mock).mockReturnValue(ok(STANDINGS));
  (useTeamSeasonStats as jest.Mock).mockReturnValue(ok(TOTALS));
  (useSeasonBatting as jest.Mock).mockReturnValue(ok([hitter('p1', 'Ann Lee', 'bears'), hitter('p9', 'Other Guy', 'tigers')]));
  (useSeasonPitching as jest.Mock).mockReturnValue(ok([arm('p3', 'Cy Young', 'bears'), arm('p8', 'Rival Arm', 'tigers')]));
  as('viewer');
});

it("shows the header, team totals and only this team's roster lines to a viewer", async () => {
  const ui = await render(<TeamStatsScreen />);
  expect(ui.getByText('View only')).toBeTruthy();
  expect(ui.getByText('Bears')).toBeTruthy();
  expect(ui.getByText('Rank 1 · Record 3-1-0')).toBeTruthy();
  expect(ui.getByText('.333')).toBeTruthy();
  expect(ui.getByText('5.14')).toBeTruthy();
  expect(ui.getByText('Ann Lee')).toBeTruthy();
  expect(ui.getByText('Cy Young')).toBeTruthy();
  expect(ui.queryByText('Other Guy')).toBeNull();
  expect(ui.queryByText('Rival Arm')).toBeNull();
  expect(ui.getByText('* Earned runs are approximate.')).toBeTruthy();
  expect(useTeamSeasonStats).toHaveBeenCalledWith('s1', 'bears');
});

it('opens a player and the pitcher board for the team', async () => {
  const ui = await render(<TeamStatsScreen />);
  await fireEvent.press(ui.getByLabelText(/^Ann Lee batting/));
  expect(mockPush).toHaveBeenCalledWith('/stats/player/p1');
  await fireEvent.press(ui.getByText('Pitcher availability'));
  expect(mockPush).toHaveBeenCalledWith('/stats/pitchers?teamId=bears');
});

it('shows a loading state', async () => {
  (useStandings as jest.Mock).mockReturnValue(pending);
  const ui = await render(<TeamStatsScreen />);
  expect(ui.getByLabelText('Loading')).toBeTruthy();
});

it('says when the team has no finished games', async () => {
  (useTeamSeasonStats as jest.Mock).mockReturnValue(ok(null));
  (useSeasonBatting as jest.Mock).mockReturnValue(ok([]));
  (useSeasonPitching as jest.Mock).mockReturnValue(ok([]));
  const ui = await render(<TeamStatsScreen />);
  expect(ui.getByText('No finished games yet')).toBeTruthy();
});

it('says when the team is not in the league', async () => {
  (useTeams as jest.Mock).mockReturnValue(ok([TEAMS[1]]));
  const ui = await render(<TeamStatsScreen />);
  expect(ui.getByText('Team not found')).toBeTruthy();
});

it('shows the fallback, never raw server text, and retries', async () => {
  const refetch = jest.fn();
  (useTeamSeasonStats as jest.Mock).mockReturnValue({ ...failed(new Error('relation v_team_season_stats missing')), refetch });
  const ui = await render(<TeamStatsScreen />);
  expect(ui.getByText("Couldn't load this team's stats.")).toBeTruthy();
  expect(ui.queryByText(/v_team_season_stats/)).toBeNull();
  await fireEvent.press(ui.getByText('Try again'));
  expect(refetch).toHaveBeenCalled();
});

it('shows the error, not "No current season", when the current season fails', async () => {
  (useCurrentSeason as jest.Mock).mockReturnValue(failed(new Error('boom')));
  const ui = await render(<TeamStatsScreen />);
  expect(ui.getByText("Couldn't load this team's stats.")).toBeTruthy();
  expect(ui.queryByText('No current season')).toBeNull();
});

it('ignores a picked season that is not in the active league after a switch', async () => {
  (useSeasons as jest.Mock).mockReturnValue(
    ok([SEASON_1, { id: 's0', name: '2025', startsOn: null, endsOn: null, isCurrent: false, archivedAt: '2025-12-01T00:00:00Z' }])
  );
  const ui = await render(<TeamStatsScreen />);
  expect(ui.queryByLabelText('Season')).toBeNull();
  await fireEvent.press(ui.getByLabelText(/^Filters/));
  await fireEvent.press(ui.getByLabelText('2025 (archived)'));
  expect(useStandings).toHaveBeenLastCalledWith('s0');
  expect(ui.getByLabelText('Done')).toBeTruthy();
  (useSeasons as jest.Mock).mockReturnValue(ok([{ id: 'x1', name: '2030', startsOn: null, endsOn: null, isCurrent: true, archivedAt: null }]));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 'x1', name: '2030', leagueId: 'M' }));
  await ui.rerender(<TeamStatsScreen />);
  expect(useStandings).toHaveBeenLastCalledWith('x1');
});

it('pull-to-refresh refetches the team and season queries', async () => {
  const hooks = [useStandings, useTeamSeasonStats, useSeasonBatting, useSeasonPitching];
  const refetches = hooks.map((hook) => {
    const refetch = jest.fn();
    (hook as jest.Mock).mockReturnValue({ ...(hook as jest.Mock)(), refetch });
    return refetch;
  });
  const ui = await render(<TeamStatsScreen />);
  await ui.getByTestId('stats-scroll').props.refreshControl.props.onRefresh();
  for (const refetch of refetches) expect(refetch).toHaveBeenCalledTimes(1);
});
