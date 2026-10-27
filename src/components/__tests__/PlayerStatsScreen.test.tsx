import { fireEvent, render } from '@testing-library/react-native';

import PlayerStatsScreen from '@/app/(tabs)/stats/player/[id]';
import { useLeague } from '@/lib/league-context';
import { usePlayer, useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { useSeasons } from '@/lib/seasons-api';
import { useCareer, usePlayerGameLog, usePlayerSeasonLines } from '@/lib/stats-api';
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
  useLocalSearchParams: () => ({ id: 'p1' }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({ useTeams: jest.fn(), usePlayer: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/seasons-api', () => ({ useSeasons: jest.fn() }));
jest.mock('@/lib/stats-api', () => ({
  useCareer: jest.fn(),
  usePlayerGameLog: jest.fn(),
  usePlayerSeasonLines: jest.fn(),
}));

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
const ok = (data: unknown) => ({ isPending: false, isError: false, isSuccess: true, data, error: null, refetch: jest.fn() });
const pending = { isPending: true, isError: false, isSuccess: false, data: undefined, error: null, refetch: jest.fn() };
const failed = (error: Error) => ({ isPending: false, isError: true, isSuccess: false, data: undefined, error, refetch: jest.fn() });

const TEAMS = [
  { id: 'bears', name: 'Bears', shortName: null, abbreviation: 'BEA', primaryColor: null, secondaryColor: null },
  { id: 'tigers', name: 'Tigers', shortName: null, abbreviation: 'TIG', primaryColor: null, secondaryColor: null },
];
const bat = { g: 3, pa: 12, ab: 10, h: 5, hr: 2, rbi: 4, sb: 1, bb: 1, k: 1, avg: 0.5, obp: 0.55, slg: 0.9, ops: 1.45 };
const pit = { g: 2, outsRecorded: 14, h: 3, er: 1, bb: 1, k: 6, era: 1.93, whip: 0.9 };
const SEASONS = [
  { id: 's1', name: '2026', startsOn: null, endsOn: null, isCurrent: true, archivedAt: null },
  { id: 's0', name: '2025', startsOn: null, endsOn: null, isCurrent: false, archivedAt: '2025-12-01T00:00:00Z' },
];

beforeEach(() => {
  jest.clearAllMocks();
  (usePlayer as jest.Mock).mockReturnValue(ok({ id: 'p1', firstName: 'Ann', lastName: 'Lee', history: [] }));
  (useTeams as jest.Mock).mockReturnValue(ok(TEAMS));
  (useSeasons as jest.Mock).mockReturnValue(ok(SEASONS));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 's1', name: '2026', leagueId: 'L' }));
  (usePlayerSeasonLines as jest.Mock).mockReturnValue(
    ok({
      batting: [{ ...bat, seasonId: 's1', teamId: 'bears' }, { ...bat, g: 5, seasonId: 's0', teamId: 'bears' }],
      pitching: [{ ...pit, seasonId: 's1', teamId: 'bears' }],
    })
  );
  (useCareer as jest.Mock).mockReturnValue(ok({ batting: { ...bat, g: 8 }, pitching: { ...pit, g: 2 } }));
  (usePlayerGameLog as jest.Mock).mockReturnValue(
    ok({
      batting: [{ gameId: 'g2', date: '2026-04-05', opponentTeamId: 'tigers', isHome: true, ab: 4, h: 2, hr: 1, rbi: 2 }],
      pitching: [{ gameId: 'g1', date: '2026-04-01', opponentTeamId: 'tigers', isHome: false, outsRecorded: 14, k: 6, er: 1 }],
    })
  );
  as('viewer');
});

it('shows season and career lines and a game log to a viewer', async () => {
  const ui = await render(<PlayerStatsScreen />);
  expect(ui.getByText('View only')).toBeTruthy();
  expect(ui.getAllByText('Career').length).toBe(2);
  expect(ui.getAllByText('2026').length).toBeGreaterThan(0);
  expect(ui.getAllByText('.500').length).toBeGreaterThan(0);
  expect(ui.getByText('* Earned runs are approximate.')).toBeTruthy();
  expect(usePlayerGameLog).toHaveBeenCalledWith('p1', 's1');
  expect(ui.getByText('H/AB 2/4 · HR 1 · RBI 2')).toBeTruthy();
  expect(ui.getByText('IP 4.2 · K 6 · ER 1')).toBeTruthy();
});

it('opens the box score from a game row', async () => {
  const ui = await render(<PlayerStatsScreen />);
  await fireEvent.press(ui.getByLabelText(/vs Tigers, H\/AB 2\/4/));
  expect(mockPush).toHaveBeenCalledWith('/game/g2/box-score');
  await fireEvent.press(ui.getByLabelText(/at Tigers, IP 4\.2/));
  expect(mockPush).toHaveBeenCalledWith('/game/g1/box-score');
});

it('switches the game log season', async () => {
  const ui = await render(<PlayerStatsScreen />);
  await fireEvent.press(ui.getByLabelText('2025 (archived)'));
  expect(usePlayerGameLog).toHaveBeenLastCalledWith('p1', 's0');
});

it("ignores a picked season that is no longer one of the player's", async () => {
  const ui = await render(<PlayerStatsScreen />);
  await fireEvent.press(ui.getByLabelText('2025 (archived)'));
  (usePlayerSeasonLines as jest.Mock).mockReturnValue(
    ok({ batting: [{ ...bat, seasonId: 'x1', teamId: 'bears' }], pitching: [] })
  );
  (useSeasons as jest.Mock).mockReturnValue(ok([{ id: 'x1', name: '2030', startsOn: null, endsOn: null, isCurrent: true, archivedAt: null }]));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 'x1', name: '2030', leagueId: 'M' }));
  await ui.rerender(<PlayerStatsScreen />);
  expect(usePlayerGameLog).toHaveBeenLastCalledWith('p1', 'x1');
});

it('says "No games yet" with an empty game log', async () => {
  (usePlayerGameLog as jest.Mock).mockReturnValue(ok({ batting: [], pitching: [] }));
  const ui = await render(<PlayerStatsScreen />);
  expect(ui.getByText('No games yet')).toBeTruthy();
});

it('says when the player has no finished games at all', async () => {
  (usePlayerSeasonLines as jest.Mock).mockReturnValue(ok({ batting: [], pitching: [] }));
  (useCareer as jest.Mock).mockReturnValue(ok({ batting: null, pitching: null }));
  const ui = await render(<PlayerStatsScreen />);
  expect(ui.getByText('No finished games yet')).toBeTruthy();
  expect(ui.getByText('No games yet')).toBeTruthy();
});

it('shows a loading state', async () => {
  (usePlayerSeasonLines as jest.Mock).mockReturnValue(pending);
  const ui = await render(<PlayerStatsScreen />);
  expect(ui.getByLabelText('Loading')).toBeTruthy();
});

it('says when the player is not in the league', async () => {
  (usePlayer as jest.Mock).mockReturnValue(ok(null));
  const ui = await render(<PlayerStatsScreen />);
  expect(ui.getByText('Player not found')).toBeTruthy();
});

it('shows the fallback, never raw server text, and retries', async () => {
  const refetch = jest.fn();
  (useCareer as jest.Mock).mockReturnValue({ ...failed(new Error('relation v_career_batting missing')), refetch });
  const ui = await render(<PlayerStatsScreen />);
  expect(ui.getByText("Couldn't load this player's stats.")).toBeTruthy();
  expect(ui.queryByText(/v_career/)).toBeNull();
  await fireEvent.press(ui.getByText('Try again'));
  expect(refetch).toHaveBeenCalled();
});

it('shows a game-log error with the fallback', async () => {
  (usePlayerGameLog as jest.Mock).mockReturnValue(failed(new Error('boom')));
  const ui = await render(<PlayerStatsScreen />);
  expect(ui.getByText("Couldn't load this player's stats.")).toBeTruthy();
});

it('pull-to-refresh refetches the player, season lines, career and game log', async () => {
  const hooks = [usePlayer, usePlayerSeasonLines, useCareer, usePlayerGameLog];
  const refetches = hooks.map((hook) => {
    const refetch = jest.fn();
    (hook as jest.Mock).mockReturnValue({ ...(hook as jest.Mock)(), refetch });
    return refetch;
  });
  const ui = await render(<PlayerStatsScreen />);
  await ui.getByTestId('stats-scroll').props.refreshControl.props.onRefresh();
  for (const refetch of refetches) expect(refetch).toHaveBeenCalledTimes(1);
});
