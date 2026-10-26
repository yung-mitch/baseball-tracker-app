import { act, fireEvent, render } from '@testing-library/react-native';

import GameOverviewScreen from '@/app/game/[id]';
import {
  useEndGame,
  useGameState,
  useGameTeams,
  useLineupSlots,
  usePlayerMap,
  useStartScheduledGame,
} from '@/lib/game-api';
import type { GameState } from '@/lib/game-state';
import type { LineupSlot } from '@/lib/lineup';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { useSetGameStatus } from '@/lib/schedule-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();
const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'g1' }),
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn(), confirmAction: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ useLeagueDetails: jest.fn() }));
jest.mock('@/lib/schedule-api', () => ({ useSetGameStatus: jest.fn() }));
jest.mock('@/lib/game-api', () => ({
  useGameState: jest.fn(),
  useGameTeams: jest.fn(),
  usePlayerMap: jest.fn(),
  useEndGame: jest.fn(),
  useLineupSlots: jest.fn(),
  useStartScheduledGame: jest.fn(),
}));

const NOT_STARTED: GameState = {
  status: 'scheduled',
  inning: null,
  half: null,
  outs: 0,
  balls: 0,
  strikes: 0,
  fouls: 0,
  score: { home: 0, away: 0 },
  linescore: [],
  runners: { first: null, second: null, third: null },
  batting_team_id: null,
  fielding_team_id: null,
  batter: null,
  on_deck: null,
  in_hole: null,
  pa_open: false,
  pitch_number_in_pa: 0,
};

const NINE = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
const ready = (prefix: string): LineupSlot[] =>
  NINE.map((fielding_position, i) => ({
    batting_order: i + 1,
    player_id: `${prefix}-${i + 1}`,
    fielding_position,
  }));

const start = jest.fn();

function setup(
  persona: PersonaName,
  {
    status = 'scheduled',
    slots = {},
    startResult = {},
  }: {
    status?: GameState['status'];
    slots?: Record<string, LineupSlot[]>;
    startResult?: Record<string, unknown>;
  } = {}
) {
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
  (useGameState as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: { ...NOT_STARTED, status },
  });
  (useGameTeams as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      leagueId: 'L',
      homeTeamId: 'home',
      awayTeamId: 'away',
      scorerTeamId: 'home',
      homeName: 'Bears',
      awayName: 'Tigers',
      homeTeam: { name: 'Bears', abbreviation: 'BEA', primaryColor: null, secondaryColor: null },
      awayTeam: { name: 'Tigers', abbreviation: null, primaryColor: null, secondaryColor: null },
      seasonId: 's1',
      status,
      scheduledAt: '2026-03-09T00:00:00+00:00',
      venue: 'Memorial Field',
      forfeitWinnerTeamId: null,
    },
  });
  (usePlayerMap as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: new Map() });
  (useEndGame as jest.Mock).mockReturnValue({ mutate: jest.fn(), isPending: false, isError: false });
  (useSetGameStatus as jest.Mock).mockReturnValue({ mutate: jest.fn(), isPending: false, isError: false });
  (useLeagueDetails as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: { id: 'L', name: 'Sunday League', timezone: 'America/Chicago' },
  });
  (useLineupSlots as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: slots });
  (useStartScheduledGame as jest.Mock).mockReturnValue({
    mutate: start,
    isPending: false,
    isError: false,
    error: null,
    ...startResult,
  });
}

const EDIT_AWAY = 'Edit Tigers lineup';
const EDIT_HOME = 'Edit Bears lineup';
const disabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) =>
  el.props.accessibilityState?.disabled;

beforeEach(() => jest.clearAllMocks());

describe('a scheduled game', () => {
  it("shows each team's lineup status", async () => {
    setup('viewer', { slots: { home: ready('h'), away: ready('a').slice(0, 4) } });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Tigers (away): Lineup incomplete')).toBeTruthy();
    expect(ui.getByText('Bears (home): Lineup set')).toBeTruthy();

    setup('viewer');
    const empty = await render(<GameOverviewScreen />);
    expect(empty.getByText('Tigers (away): No lineup yet')).toBeTruthy();
    expect(empty.getByText('Bears (home): No lineup yet')).toBeTruthy();
  });

  it('gives the away team admin "Edit lineup" for the away team only, and no Start game', async () => {
    setup('awayTeamAdmin');
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByLabelText(EDIT_AWAY)).toBeTruthy();
    expect(ui.queryByLabelText(EDIT_HOME)).toBeNull();
    expect(ui.queryByLabelText('Start game')).toBeNull();

    await fireEvent.press(ui.getByLabelText(EDIT_AWAY));
    expect(mockPush).toHaveBeenCalledWith('/game/g1/lineup?teamId=away');
  });

  it.each(['homeManager', 'homeTeamAdmin', 'leagueAdmin', 'commissioner'] as const)(
    'gives a %s (the scorer) both edit buttons and Start game, disabled until both lineups are ready',
    async (persona) => {
      setup(persona, { slots: { home: ready('h') } });
      const ui = await render(<GameOverviewScreen />);
      expect(ui.getByLabelText(EDIT_AWAY)).toBeTruthy();
      expect(ui.getByLabelText(EDIT_HOME)).toBeTruthy();
      expect(disabled(ui.getByLabelText('Start game'))).toBe(true);
      expect(ui.getByText('Both lineups need to be set before the game can start.')).toBeTruthy();
      await fireEvent.press(ui.getByLabelText('Start game'));
      expect(start).not.toHaveBeenCalled();
    }
  );

  it('starts the game once both lineups are ready', async () => {
    setup('homeManager', { slots: { home: ready('h'), away: ready('a') } });
    const ui = await render(<GameOverviewScreen />);
    const button = ui.getByLabelText('Start game');
    expect(disabled(button)).toBe(false);
    await fireEvent.press(button);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('shows a refused start as plain text', async () => {
    setup('homeManager', {
      slots: { home: ready('h'), away: ready('a') },
      startResult: { isError: true, error: { code: '22023', message: 'team x has no pitcher in the lineup' } },
    });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Both lineups need a pitcher (P) before the game can start.')).toBeTruthy();
    expect(ui.queryByText(/no pitcher in the lineup/)).toBeNull();
  });

  it.each(['viewer', 'awayManager'] as const)('shows a %s statuses only, or their own edit', async (persona) => {
    setup(persona, { slots: { home: ready('h'), away: ready('a') } });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Bears (home): Lineup set')).toBeTruthy();
    expect(ui.queryByLabelText(EDIT_HOME)).toBeNull();
    expect(ui.queryByLabelText('Start game')).toBeNull();
    if (persona === 'viewer') expect(ui.queryByLabelText(EDIT_AWAY)).toBeNull();
    else expect(ui.getByLabelText(EDIT_AWAY)).toBeTruthy();
  });

  it('shows no lineup or start controls on a postponed game', async () => {
    setup('commissioner', { status: 'postponed', slots: { home: ready('h'), away: ready('a') } });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.queryByText(/Lineup set|No lineup yet/)).toBeNull();
    expect(ui.queryByLabelText(EDIT_AWAY)).toBeNull();
    expect(ui.queryByLabelText(EDIT_HOME)).toBeNull();
    expect(ui.queryByLabelText('Start game')).toBeNull();
  });

  it('explains a failed lineup load with a retry, never the raw error', async () => {
    setup('commissioner');
    const refetch = jest.fn();
    (useLineupSlots as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the lineups. relation boom'),
      refetch,
    });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText("Couldn't load the lineups.")).toBeTruthy();
    expect(ui.queryByText(/relation boom/)).toBeNull();
    expect(ui.queryByLabelText('Start game')).toBeNull();
    await act(async () => fireEvent.press(ui.getByLabelText('Try again')));
    expect(refetch).toHaveBeenCalled();
  });
});
