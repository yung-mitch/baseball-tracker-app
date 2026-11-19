import { fireEvent, render, within } from '@testing-library/react-native';

import PlayerStatsScreen from '@/app/(tabs)/stats/player/[id]';
import { useLeague } from '@/lib/league-context';
import { usePlayer, useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { useSeasons } from '@/lib/seasons-api';
import {
  useCareer,
  usePitcherWatchlist,
  usePitchLocations,
  usePlayerGameLog,
  usePlayerSeasonLines,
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
  usePitcherWatchlist: jest.fn(),
  usePitchLocations: jest.fn(),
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
const bat = {
  g: 3, pa: 12, ab: 10, h: 5, hr: 2, rbi: 4, sb: 1, bb: 1, k: 1, avg: 0.5, obp: 0.55, slg: 0.9, ops: 1.45,
  doubles: 1, triples: 0, hbp: 1, cs: 0,
};
const pit = {
  g: 2, outsRecorded: 14, h: 3, er: 1, bb: 1, k: 6, era: 1.93, whip: 0.9, bf: 20, r: 2, wp: 3, bk: 1, pitches: 77,
};
const PITCHES = [
  { pitchId: 'x1', gameId: 'g1', seasonId: 's1', batterId: 'b', outcome: 'called_strike', zoneX: 0.5, zoneY: 0.5, ballsBefore: 0, strikesBefore: 0 },
  { pitchId: 'x2', gameId: 'g1', seasonId: 's1', batterId: 'b', outcome: 'ball', zoneX: 1.3, zoneY: 0.5, ballsBefore: 0, strikesBefore: 1 },
];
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
      fielding: [
        { seasonId: 's1', teamId: 'bears', po: 8, a: 1, e: 1, pb: 2 },
        { seasonId: 's0', teamId: 'bears', po: 2, a: 0, e: 0, pb: 0 },
      ],
    })
  );
  (usePitcherWatchlist as jest.Mock).mockReturnValue(ok(new Set()));
  (useToggleWatch as jest.Mock).mockReturnValue({ mutate: toggleWatch, isError: false });
  (usePitchLocations as jest.Mock).mockReturnValue(ok(PITCHES));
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
  expect(ui.getAllByText('Career').length).toBe(3);
  expect(ui.getAllByText('2026').length).toBeGreaterThan(0);
  expect(ui.getAllByText('.500').length).toBeGreaterThan(0);
  expect(ui.getByText('* Earned runs are approximate. PIT is pitches thrown.')).toBeTruthy();
  expect(usePlayerGameLog).toHaveBeenCalledWith('p1', 's1');
  expect(ui.getByText('H/AB 2/4 · HR 1 · RBI 2')).toBeTruthy();
  expect(ui.getByText('IP 4.2 · K 6 · ER 1')).toBeTruthy();
});

it("opens the player's game from a game row (D-147)", async () => {
  const ui = await render(<PlayerStatsScreen />);
  await fireEvent.press(ui.getByLabelText(/vs Tigers, H\/AB 2\/4/));
  expect(mockPush).toHaveBeenCalledWith('/stats/player-game/p1/g2');
  await fireEvent.press(ui.getByLabelText(/at Tigers, IP 4\.2/));
  expect(mockPush).toHaveBeenCalledWith('/stats/player-game/p1/g1');
});

it('shows every counted column, fielding with passed balls, and the pitch chart (D-148)', async () => {
  const ui = await render(<PlayerStatsScreen />);
  for (const label of ['2B', '3B', 'HBP', 'CS', 'BF', 'WP', 'BK', 'PIT', 'PO', 'PB', 'FPCT']) {
    expect(ui.getAllByText(label).length).toBeGreaterThan(0);
  }
  expect(ui.getByText('Fielding')).toBeTruthy();
  // 2026: (8 + 1) / 10 chances; career (10 + 1) / 12.
  const fielding = within(ui.getByLabelText('Fielding by season'));
  expect(fielding.getByText('.900')).toBeTruthy();
  expect(fielding.getByText('.917')).toBeTruthy();
  expect(ui.getByText('Pitch locations')).toBeTruthy();
  expect(usePitchLocations).toHaveBeenCalledWith('p1', { seasonId: 's1' });
  expect(ui.getByLabelText(/^Pitch locations\. 2 of 2 marked pitches shown\. 50% in the strike zone/)).toBeTruthy();
  await fireEvent.press(ui.getByLabelText('Strikes'));
  expect(ui.getByLabelText(/^Pitch locations\. 1 of 2 marked pitches shown\. 100% in the strike zone/)).toBeTruthy();
});

it('hides the pitch chart from a player who never pitched', async () => {
  (usePlayerSeasonLines as jest.Mock).mockReturnValue(
    ok({ batting: [{ ...bat, seasonId: 's1', teamId: 'bears' }], pitching: [], fielding: [] })
  );
  (useCareer as jest.Mock).mockReturnValue(ok({ batting: bat, pitching: null }));
  const ui = await render(<PlayerStatsScreen />);
  expect(ui.queryByText('Pitch locations')).toBeNull();
  expect(ui.queryByText('Fielding')).toBeNull();
});

it('stars and unstars the player on the shared watchlist (D-146)', async () => {
  const ui = await render(<PlayerStatsScreen />);
  await fireEvent.press(ui.getByLabelText('Add Ann Lee to your watchlist'));
  expect(toggleWatch).toHaveBeenCalledWith({ playerId: 'p1', watch: true });

  (usePitcherWatchlist as jest.Mock).mockReturnValue(ok(new Set(['p1'])));
  await ui.rerender(<PlayerStatsScreen />);
  await fireEvent.press(ui.getByLabelText('Remove Ann Lee from your watchlist'));
  expect(toggleWatch).toHaveBeenLastCalledWith({ playerId: 'p1', watch: false });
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
    ok({ batting: [{ ...bat, seasonId: 'x1', teamId: 'bears' }], pitching: [], fielding: [] })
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
  (usePlayerSeasonLines as jest.Mock).mockReturnValue(ok({ batting: [], pitching: [], fielding: [] }));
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
