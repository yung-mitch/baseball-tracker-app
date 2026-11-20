import { act, fireEvent, render } from '@testing-library/react-native';

import GameOverviewScreen from '@/app/game/[id]';
import { confirmAction, confirmDestructive } from '@/lib/confirm';
import {
  useEndGame,
  useGameState,
  useGameTeams,
  usePlayerMap,
  usePlayByPlay,
  useAddSlot,
  useGameRoster,
  useRestOverrides,
} from '@/lib/game-api';
import { useLiveGame } from '@/hooks/use-live-game';
import type { GameState } from '@/lib/game-state';
import { OTHER_LEAGUE_TITLE } from '@/components/role-ui';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { useSetGameStatus } from '@/lib/schedule-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();
const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  // The header's right button (the game menu) renders, so tests can open the menu.
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => React.ReactNode } }) =>
      options?.headerRight ? options.headerRight() : null,
  },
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
  useRestOverrides: jest.fn(),
  usePlayByPlay: jest.fn(),
  useGamePitcherRest: () => ({ isPending: false, isError: false, data: new Map() }),
  // A scheduled game's lineups (ScheduledGameScreen.test.tsx covers them): none saved here.
  useLineupSlots: () => ({ isPending: false, isError: false, data: {} }),
  useStartScheduledGame: () => ({ mutate: jest.fn(), isPending: false, isError: false, error: null }),
  // Naming an opponent's slots and adding a batter (SlotNameSheet.test.tsx covers the sheet).
  useLightRoster: () => ({ isPending: false, isError: false, data: [] }),
  useNameSlot: () => ({ mutate: jest.fn(), isPending: false, isError: false, error: null, reset: jest.fn() }),
  useAddSlot: jest.fn(),
  useGameRoster: jest.fn(),
}));
jest.mock('@/hooks/use-live-game', () => ({ useLiveGame: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  usePlayers: () => ({ isPending: false, isError: false, data: [] }),
}));

const mocked = {
  state: useGameState as jest.Mock,
  teams: useGameTeams as jest.Mock,
  players: usePlayerMap as jest.Mock,
  endGame: useEndGame as jest.Mock,
  overrides: useRestOverrides as jest.Mock,
  confirm: confirmDestructive as jest.Mock,
  confirmAction: confirmAction as jest.Mock,
  setStatus: useSetGameStatus as jest.Mock,
};

const LIVE: GameState = {
  status: 'in_progress',
  inning: 3,
  half: 'bottom',
  outs: 2,
  balls: 3,
  strikes: 1,
  fouls: 0,
  score: { home: 2, away: 1 },
  linescore: [
    { inning: 1, half: 'top', runs: 0 },
    { inning: 1, half: 'bottom', runs: 2 },
    { inning: 2, half: 'top', runs: 1 },
    { inning: 2, half: 'bottom', runs: 0 },
    { inning: 3, half: 'top', runs: 0 },
    { inning: 3, half: 'bottom', runs: 0 },
  ],
  runners: { first: 'h-1', second: null, third: 'h-3' },
  batting_team_id: 'home',
  fielding_team_id: 'away',
  batter: { player_id: 'h-4', batting_order: 4 },
  on_deck: { player_id: 'h-5', batting_order: 5 },
  in_hole: null,
  pa_open: false,
  pitch_number_in_pa: 0,
  version: 3,
  pitcher: { player_id: 'a-1', pitches: 40 },
  pitch_limit: null,
  rest_rules: [],
  pitcher_change_required: false,
  end_reason: null,
};

const pbp = (seq: number, over: Record<string, unknown>) => ({
  game_id: 'g1', seq, event_id: 'e' + seq, event_type: 'pa_end', inning_number: 1, half: 'top',
  batting_team_id: 'away', batter_id: 'h-4', pitcher_id: null, result: 'single', outs_recorded: 0,
  runs_scored: 0, fielding: null, player_in_id: null, player_out_id: null, new_position: null,
  score_home: 0, score_away: 0, ...over,
});
const FEED = [
  pbp(3, { inning_number: 1, half: 'bottom', result: 'groundout', fielding: '6-3', outs_recorded: 1 }),
  pbp(2, { event_type: 'inning_end', result: null }),
  pbp(1, { result: 'home_run', runs_scored: 1 }),
];

const mutate = jest.fn();
const addSlot = jest.fn();
const setStatus = jest.fn();

function setup(
  state: Partial<GameState>,
  persona: PersonaName = 'owner',
  gameLeagueId = 'L',
  game: Record<string, unknown> = {}
) {
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
  mocked.state.mockReturnValue({ isPending: false, isError: false, data: { ...LIVE, ...state } });
  mocked.teams.mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      leagueId: gameLeagueId,
      homeTeamId: 'home',
      awayTeamId: 'away',
      homeName: 'Bears',
      awayName: 'Tigers',
      homeTeam: { name: 'Bears', abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null },
      awayTeam: { name: 'Tigers', abbreviation: null, primaryColor: null, secondaryColor: null },
      seasonId: 's1',
      status: state.status ?? LIVE.status,
      scheduledAt: '2026-03-09T00:00:00+00:00',
      venue: 'Memorial Field',
      forfeitWinnerTeamId: null,
      ...game,
    },
  });
  mocked.players.mockReturnValue({
    isPending: false,
    isError: false,
    data: new Map([
      ['h-4', { name: 'Hal Hitter', jersey: '4' }],
      ['h-5', { name: 'Ida Ink', jersey: null }],
    ]),
  });
  (usePlayByPlay as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: FEED, refetch: jest.fn() });
  (useGameRoster as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      players: new Map([
        ['h-1', { name: 'Batter 1', jersey: null, light: true }],
        ['h-2', { name: 'Jake #7', jersey: '7', light: true }],
        ['h-4', { name: 'Batter 4', jersey: null, light: true }],
      ]),
      teamOf: new Map([['h-1', 'home'], ['h-2', 'home'], ['h-4', 'home'], ['a-1', 'away']]),
      orderOf: new Map([['h-1', 1], ['h-2', 2], ['h-4', 4], ['a-1', 1]]),
    },
  });
  (useAddSlot as jest.Mock).mockReturnValue({ mutate: addSlot, isPending: false, isError: false, error: null, reset: jest.fn() });
  mocked.endGame.mockReturnValue({ mutate, isPending: false, isError: false, error: null });
  mocked.overrides.mockReturnValue({ isPending: false, isError: false, data: [] });
  mocked.setStatus.mockReturnValue({ mutate: setStatus, isPending: false, isError: false, error: null });
  (useLeagueDetails as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: { id: 'L', name: 'Sunday League', timezone: 'America/Chicago' },
  });
}

// Rendering the overview is slow when the whole suite runs at once; the default 5 s limit is not
// a measure of the screen, so give each test room instead of racing the machine.
jest.setTimeout(30_000);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('GameOverviewScreen', () => {
  it('shows a viewer the situation, pitcher, play-by-play (newest first), box score link and no controls', async () => {
    setup({}, 'viewer');
    const { getByText, getAllByText, getByLabelText, queryByLabelText, getAllByRole } = await render(
      <GameOverviewScreen />
    );
    expect(getByText('View only')).toBeTruthy();
    expect(getByLabelText('2 outs')).toBeTruthy();
    expect(getByText('#4 Hal Hitter')).toBeTruthy();
    expect(getByText('Pitching: Unknown player')).toBeTruthy();
    expect(getByText(/^40 (of \d+ )?pitches$/)).toBeTruthy();
    // A live game opens on the last plays, newest first.
    expect(getByText('Last plays')).toBeTruthy();
    const plays = getAllByText(/^Hal Hitter /).map((t) => t.props.children);
    expect(plays.indexOf('Hal Hitter grounded out 6-3')).toBeLessThan(plays.indexOf('Hal Hitter homered, 1 run scores'));
    expect(getAllByRole('header').length).toBeGreaterThan(0);
    expect(queryByLabelText('Game menu')).toBeNull();
    expect(getByLabelText('Box score')).toBeTruthy();
    expect(queryByLabelText('Score at-bat')).toBeNull();
    expect(queryByLabelText('End game')).toBeNull();
    expect(useLiveGame).toHaveBeenCalledWith('g1', true);
  });

  it('shows a scorer the play-by-play and the controls', async () => {
    setup({}, 'owner');
    const { getByText, getByLabelText } = await render(<GameOverviewScreen />);
    expect(getByText('Hal Hitter homered, 1 run scores')).toBeTruthy();
    expect(getByLabelText('Score at-bat')).toBeTruthy();
    await fireEvent.press(getByLabelText('Game menu'));
    expect(getByLabelText('End game')).toBeTruthy();
  });

  it('shows the play-by-play of a final game with no live subscription', async () => {
    setup({ status: 'final', inning: null, half: null }, 'viewer');
    const { getByText } = await render(<GameOverviewScreen />);
    expect(getByText('Hal Hitter homered, 1 run scores')).toBeTruthy();
    expect(useLiveGame).toHaveBeenCalledWith('g1', false);
  });

  it('shows the situation, the batting team order, and navigates to scoring', async () => {
    setup({});
    const { getByText, getByLabelText } = await render(<GameOverviewScreen />);

    expect(getByText('▼ Bottom 3rd')).toBeTruthy();
    expect(getByLabelText('2 outs')).toBeTruthy();
    expect(getByLabelText('Count: 3 balls, 1 strike, 0 fouls')).toBeTruthy();
    expect(getByLabelText('Runners on first and third')).toBeTruthy();
    expect(getByText('Bears batting')).toBeTruthy();
    expect(getByText('#4 Hal Hitter')).toBeTruthy();

    await fireEvent.press(getByLabelText('Score at-bat'));
    expect(mockPush).toHaveBeenCalledWith('/game/g1/pitch');
    await fireEvent.press(getByLabelText('Box score'));
    expect(mockPush).toHaveBeenCalledWith('/game/g1/box-score');
    await fireEvent.press(getByLabelText('Substitutions'));
    expect(mockPush).toHaveBeenCalledWith('/game/g1/substitutions');
  });

  it('asks for confirmation before ending the game, then goes to the Games tab', async () => {
    setup({});
    const { getByLabelText } = await render(<GameOverviewScreen />);

    await fireEvent.press(getByLabelText('Game menu'));
    await fireEvent.press(getByLabelText('End game'));
    expect(mocked.confirm).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled();

    const onConfirm = mocked.confirm.mock.calls[0][1] as () => void;
    onConfirm();
    expect(mutate).toHaveBeenCalledWith({ expectedVersion: 3 }, expect.objectContaining({ onSuccess: expect.any(Function) }));
    (mutate.mock.calls[0][1] as { onSuccess: () => void }).onSuccess();
    expect(mockReplace).toHaveBeenCalledWith('/game/g1/results?ended=1');
  });

  it('shows a failed End game in plain words, never the server text', async () => {
    setup({});
    mocked.endGame.mockReturnValue({
      mutate,
      isPending: false,
      isError: true,
      error: { code: '40001', message: 'game state changed' },
    });
    const { getByText, queryByText } = await render(<GameOverviewScreen />);

    expect(getByText(/This game changed on another device/)).toBeTruthy();
    expect(queryByText(/game state changed/)).toBeNull();
  });

  it('disables End game, with the reason, while an at-bat is in progress', async () => {
    setup({ pa_open: true, pitch_number_in_pa: 2 });
    const { getByLabelText, getByText } = await render(<GameOverviewScreen />);

    await fireEvent.press(getByLabelText('Game menu'));
    expect(getByText('Finish or undo the current at-bat first.')).toBeTruthy();
    expect(getByLabelText('End game').props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true })
    );
    await fireEvent.press(getByLabelText('End game'));
    expect(mocked.confirm).not.toHaveBeenCalled();
  });

  it('shows a Final banner and hides scoring and ending for a finished game', async () => {
    setup({ status: 'final' });
    const { getByText, queryByLabelText } = await render(<GameOverviewScreen />);

    expect(getByText('Final')).toBeTruthy();
    expect(queryByLabelText('Score at-bat')).toBeNull();
    expect(queryByLabelText('End game')).toBeNull();
    expect(queryByLabelText('Box score')).toBeTruthy();
  });

  it('links a finished game to its results', async () => {
    setup({ status: 'final' });
    const done = await render(<GameOverviewScreen />);
    await fireEvent.press(done.getByText('Results'));
    expect(mockPush).toHaveBeenCalledWith('/game/g1/results');
  });

  it('has no results link while the game is live', async () => {
    setup({});
    const live = await render(<GameOverviewScreen />);
    expect(live.queryByText('Results')).toBeNull();
  });

  it('explains a game that was never started instead of crashing', async () => {
    setup({
      status: 'scheduled',
      inning: null,
      half: null,
      linescore: [],
      batting_team_id: null,
      fielding_team_id: null,
      batter: null,
      on_deck: null,
      in_hole: null,
    });
    const { getByText, queryByLabelText } = await render(<GameOverviewScreen />);

    expect(getByText('Not started yet')).toBeTruthy();
    expect(queryByLabelText('Score at-bat')).toBeNull();
  });

  it('keeps the overview when a background refetch fails, with a notice and a retry', async () => {
    setup({});
    const refetch = jest.fn();
    mocked.state.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the game. offline'),
      data: LIVE,
      refetch,
    });
    const { getByText, getByLabelText, queryByText } = await render(<GameOverviewScreen />);

    expect(getByText("Couldn't refresh the game. Showing the last known state.")).toBeTruthy();
    expect(queryByText('Could not load the game. offline')).toBeNull();
    expect(getByText('▼ Bottom 3rd')).toBeTruthy();
    expect(getByLabelText('Score at-bat')).toBeTruthy();

    await fireEvent.press(getByLabelText('Retry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('never lets player names block the overview', async () => {
    setup({});
    const refetch = jest.fn();
    mocked.players.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the lineups. boom'),
      data: undefined,
      refetch,
    });
    const { getByText, getByLabelText } = await render(<GameOverviewScreen />);

    expect(getByLabelText('Score at-bat')).toBeTruthy();
    expect(getByText('Unknown player')).toBeTruthy();
    await fireEvent.press(getByLabelText('Retry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('does not wait for player names to show the overview', async () => {
    setup({});
    mocked.players.mockReturnValue({ isPending: true, isError: false, data: undefined });
    const { getByLabelText, queryByLabelText } = await render(<GameOverviewScreen />);

    expect(getByLabelText('Score at-bat')).toBeTruthy();
    expect(queryByLabelText('Loading')).toBeNull();
  });

  it('shows the error with a retry when loading fails', async () => {
    setup({});
    const refetch = jest.fn();
    mocked.state.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the game. boom'),
      refetch,
    });
    const { getByText, getByLabelText, queryByText } = await render(<GameOverviewScreen />);

    // Plain words, never the query's own text.
    expect(queryByText(/boom/)).toBeNull();
    expect(getByText("Couldn't load the game. Check your connection and try again.")).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });

  it('never shows a parse failure of the game state', async () => {
    setup({});
    mocked.state.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Invalid game state: missing "version".'),
      refetch: jest.fn(),
    });
    const { getByText, queryByText } = await render(<GameOverviewScreen />);

    expect(queryByText(/Invalid game state/)).toBeNull();
    expect(getByText("Couldn't load the game. Check your connection and try again.")).toBeTruthy();
  });
});

describe('GameOverviewScreen role gate', () => {
  it.each(['viewer'] as const)(
    'is read-only for a %s: a View only badge, the box score, and no scoring controls',
    async (persona) => {
      setup({}, persona);
      const { getByText, getByLabelText, queryByLabelText } = await render(<GameOverviewScreen />);

      expect(getByLabelText('View only')).toBeTruthy();
      // The situation is still visible to everyone.
      expect(getByText('▼ Bottom 3rd')).toBeTruthy();
      expect(getByLabelText('Box score')).toBeTruthy();
      expect(queryByLabelText('Score at-bat')).toBeNull();
      expect(queryByLabelText('Substitutions')).toBeNull();
      expect(queryByLabelText('End game')).toBeNull();

      await fireEvent.press(getByLabelText('Box score'));
      expect(mockPush).toHaveBeenCalledWith('/game/g1/box-score');
    }
  );

  it.each(['owner', 'originalOwner', 'scorer'] as const)(
    'gives a %s the scoring controls and no badge',
    async (persona) => {
      setup({}, persona);
      const { getByLabelText, queryByLabelText } = await render(<GameOverviewScreen />);

      expect(queryByLabelText('View only')).toBeNull();
      expect(getByLabelText('Score at-bat')).toBeTruthy();
      expect(getByLabelText('Substitutions')).toBeTruthy();
      expect(getByLabelText('Box score')).toBeTruthy();
      await fireEvent.press(getByLabelText('Game menu'));
      expect(getByLabelText('End game')).toBeTruthy();
    }
  );

  it('marks a finished game as view only for a viewer, with the box score', async () => {
    setup({ status: 'final' }, 'viewer');
    const { getByText, getByLabelText } = await render(<GameOverviewScreen />);

    expect(getByText('Final')).toBeTruthy();
    expect(getByLabelText('View only')).toBeTruthy();
    expect(getByLabelText('Box score')).toBeTruthy();
  });

  it('shows no controls while there is no active league yet', async () => {
    setup({});
    (useLeague as jest.Mock).mockReturnValue({
      ...leagueContext('owner'),
      activeLeague: null,
      memberships: [],
    });
    const { getByLabelText, queryByLabelText } = await render(<GameOverviewScreen />);

    expect(getByLabelText('View only')).toBeTruthy();
    expect(queryByLabelText('Score at-bat')).toBeNull();
    expect(queryByLabelText('End game')).toBeNull();
  });

  it.each(['owner', 'originalOwner', 'scorer'] as const)(
    'gives a %s of the active league no controls on a game of another league',
    async (persona) => {
      setup({}, persona, 'other-league');
      const { getByText, getByLabelText, queryByLabelText } = await render(<GameOverviewScreen />);

      expect(getByLabelText('View only')).toBeTruthy();
      expect(getByText(OTHER_LEAGUE_TITLE)).toBeTruthy();
      expect(getByText('▼ Bottom 3rd')).toBeTruthy();
      expect(getByLabelText('Box score')).toBeTruthy();
      expect(queryByLabelText('Score at-bat')).toBeNull();
      expect(queryByLabelText('Substitutions')).toBeNull();
      expect(queryByLabelText('End game')).toBeNull();
    }
  );

  it('explains a game of another league to a viewer instead of only saying view only', async () => {
    setup({}, 'viewer', 'other-league');
    const { getByText } = await render(<GameOverviewScreen />);

    expect(getByText(OTHER_LEAGUE_TITLE)).toBeTruthy();
  });

  it('shows no other-league note on a game of the active league', async () => {
    setup({}, 'viewer');
    const { queryByText } = await render(<GameOverviewScreen />);

    expect(queryByText(OTHER_LEAGUE_TITLE)).toBeNull();
  });
});

describe('GameOverviewScreen schedule and status actions', () => {
  const NOT_STARTED: Partial<GameState> = {
    status: 'scheduled',
    inning: null,
    half: null,
    outs: 0,
    balls: 0,
    strikes: 0,
    linescore: [],
    score: { home: 0, away: 0 },
    runners: { first: null, second: null, third: null },
    batting_team_id: null,
    fielding_team_id: null,
    batter: null,
    on_deck: null,
    in_hole: null,
  };
  const ACTION_LABELS = ['Edit schedule', 'Postpone', 'Cancel game', 'Forfeit', 'Restore', 'Reschedule', 'Reopen game'];
  const shown = (ui: Awaited<ReturnType<typeof render>>) => ACTION_LABELS.filter((l) => ui.queryByLabelText(l));

  it("shows everyone when and where, in the league's time zone", async () => {
    setup(NOT_STARTED, 'viewer');
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Sun, Mar 8, 2026 · 7:00 PM · Memorial Field')).toBeTruthy();
  });

  it.each([
    ['scheduled', ['Edit schedule', 'Postpone', 'Cancel game', 'Forfeit']],
    ['postponed', ['Cancel game', 'Reschedule']],
    ['cancelled', ['Edit schedule', 'Restore']],
    ['forfeited', ['Edit schedule']],
    ['final', ['Edit schedule', 'Forfeit', 'Reopen game']],
    ['in_progress', ['Edit schedule', 'Forfeit']],
    ['suspended', ['Edit schedule', 'Forfeit']],
  ])('offers league staff the actions for a %s game', async (status, labels) => {
    setup(
      status === 'in_progress' ? {} : { ...NOT_STARTED, status: status as GameState['status'] },
      'owner',
      'L',
      status === 'forfeited' ? { forfeitWinnerTeamId: 'away' } : {}
    );
    const ui = await render(<GameOverviewScreen />);
    // A live game keeps its schedule and status actions in the header menu.
    if (status === 'in_progress') await fireEvent.press(ui.getByLabelText('Game menu'));
    expect(shown(ui)).toEqual(labels);
  });

  const NON_STAFF_CASES = (['viewer', 'scorer'] as const).flatMap((persona) =>
    (['scheduled', 'postponed', 'cancelled', 'final', 'in_progress', 'suspended'] as const).map((status) => [persona, status] as const)
  );
  it.each(NON_STAFF_CASES)('offers a %s no status actions on a %s game', async (persona, status) => {
    setup({ ...NOT_STARTED, status }, persona);
    const ui = await render(<GameOverviewScreen />);
    expect(shown(ui)).toEqual([]);
  });

  it('offers no actions on a game of another league', async () => {
    setup(NOT_STARTED, 'owner', 'other-league');
    const ui = await render(<GameOverviewScreen />);
    expect(shown(ui)).toEqual([]);
  });

  it('opens the edit screen inside the game, and the reschedule one', async () => {
    // A postponed game has no Edit (D-160): Reschedule is its edit.
    setup(NOT_STARTED);
    const scheduled = await render(<GameOverviewScreen />);
    await fireEvent.press(scheduled.getByLabelText('Edit schedule'));
    await scheduled.unmount();
    setup({ ...NOT_STARTED, status: 'postponed' });
    const ui = await render(<GameOverviewScreen />);
    expect(mockPush).toHaveBeenCalledWith('/game/g1/schedule');
    await fireEvent.press(ui.getByLabelText('Reschedule'));
    expect(mockPush).toHaveBeenCalledWith('/game/g1/schedule?reschedule=1');
  });

  it('postpones after a confirmation', async () => {
    setup(NOT_STARTED);
    const ui = await render(<GameOverviewScreen />);
    await fireEvent.press(ui.getByLabelText('Postpone'));
    expect(setStatus).not.toHaveBeenCalled();
    (mocked.confirmAction.mock.calls[0][1] as () => void)();
    expect(setStatus).toHaveBeenCalledWith({ gameId: 'g1', status: 'postponed', from: 'scheduled' });
  });

  it('cancels after a destructive confirmation', async () => {
    setup(NOT_STARTED);
    const ui = await render(<GameOverviewScreen />);
    await fireEvent.press(ui.getByLabelText('Cancel game'));
    expect(mocked.confirm.mock.calls[0][0]).toMatchObject({ title: 'Cancel this game?' });
    (mocked.confirm.mock.calls[0][1] as () => void)();
    expect(setStatus).toHaveBeenCalledWith({ gameId: 'g1', status: 'cancelled', from: 'scheduled' });
  });

  it('requires picking the winner before a forfeit', async () => {
    setup(NOT_STARTED);
    const ui = await render(<GameOverviewScreen />);

    await fireEvent.press(ui.getByLabelText('Forfeit'));
    expect(mocked.confirm).not.toHaveBeenCalled();
    expect(ui.getByText('Who wins by forfeit?')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Tigers win'));
    expect(mocked.confirm.mock.calls[0][0]).toMatchObject({ title: 'Forfeit this game?' });
    expect(mocked.confirm.mock.calls[0][0].message).toMatch(/Tigers win by forfeit/);
    // The confirmation closes the winner picker (a state update), so run it inside act().
    await act(async () => (mocked.confirm.mock.calls[0][1] as () => void)());
    expect(setStatus).toHaveBeenCalledWith({
      gameId: 'g1',
      status: 'forfeited',
      forfeitWinnerTeamId: 'away',
      from: 'scheduled',
    });
  });

  it('lets the forfeit picker be closed without forfeiting', async () => {
    setup(NOT_STARTED);
    const ui = await render(<GameOverviewScreen />);
    await fireEvent.press(ui.getByLabelText('Forfeit'));
    await fireEvent.press(ui.getByLabelText('Keep the game'));
    expect(ui.queryByText('Who wins by forfeit?')).toBeNull();
    expect(setStatus).not.toHaveBeenCalled();
  });

  it('restores a cancelled game after a confirmation', async () => {
    setup({ ...NOT_STARTED, status: 'cancelled' });
    const ui = await render(<GameOverviewScreen />);
    await fireEvent.press(ui.getByLabelText('Restore'));
    (mocked.confirmAction.mock.calls[0][1] as () => void)();
    expect(setStatus).toHaveBeenCalledWith({ gameId: 'g1', status: 'scheduled', from: 'cancelled' });
  });

  it('reopens a final game only after a confirmation', async () => {
    setup({ status: 'final' });
    const ui = await render(<GameOverviewScreen />);
    await fireEvent.press(ui.getByLabelText('Reopen game'));
    expect(mocked.confirmAction.mock.calls[0][0]).toMatchObject({ title: 'Reopen this game?' });
    expect(setStatus).not.toHaveBeenCalled();
    (mocked.confirmAction.mock.calls[0][1] as () => void)();
    expect(setStatus).toHaveBeenCalledWith({ gameId: 'g1', status: 'in_progress', from: 'final' });
  });

  it('names the winner of a forfeited game', async () => {
    setup({ ...NOT_STARTED, status: 'forfeited' }, 'viewer', 'L', { forfeitWinnerTeamId: 'away' });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Tigers win by forfeit.')).toBeTruthy();
  });

  it('shows a refused status change as friendly text', async () => {
    setup(NOT_STARTED);
    mocked.setStatus.mockReturnValue({
      mutate: setStatus,
      isPending: false,
      isError: true,
      error: { code: '23514', message: 'a game cannot move from cancelled to postponed' },
    });
    const ui = await render(<GameOverviewScreen />);
    expect(
      ui.getByText("That change isn't possible any more: the game's status has changed. Refresh and try again.")
    ).toBeTruthy();
    expect(ui.queryByText(/cannot move from/)).toBeNull();
  });
});

it("leaves out the time, not the actions, when this device can't use the league's zone", async () => {
  setup({ status: 'final' }, 'owner');
  (useLeagueDetails as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: { id: 'L', name: 'Sunday League', timezone: 'Mars/Olympus' },
  });
  const ui = await render(<GameOverviewScreen />);
  expect(ui.queryByText(/7:00 PM/)).toBeNull();
  expect(ui.getByText('Memorial Field')).toBeTruthy();
  expect(ui.getByLabelText('Reopen game')).toBeTruthy();
});

describe('GameOverviewScreen end of game', () => {
  const MERCY: Partial<GameState> = { end_reason: 'mercy', score: { home: 12, away: 2 }, version: 4 };
  const QUESTION = 'Mercy rule: Bears leads 12–2. End the game?';

  /** A write lands: the cached state changes and the screen re-renders with it. */
  async function writeLands(ui: Awaited<ReturnType<typeof render>>, state: Partial<GameState>) {
    mocked.state.mockReturnValue({ isPending: false, isError: false, data: { ...LIVE, ...state } });
    await ui.rerender(<GameOverviewScreen />);
  }

  it('mercy prompt once: asks the scorer when a write sets end_reason, and not again', async () => {
    setup({});
    const ui = await render(<GameOverviewScreen />);
    expect(mocked.confirmAction).not.toHaveBeenCalled();
    expect(ui.queryByTestId('end-game-banner')).toBeNull();

    await writeLands(ui, MERCY);
    expect(mocked.confirmAction).toHaveBeenCalledTimes(1);
    expect(mocked.confirmAction.mock.calls[0][0]).toMatchObject({ message: QUESTION });

    // Re-rendering with the same state, or a later write while the suggestion stands, does not ask again.
    await writeLands(ui, MERCY);
    await writeLands(ui, { ...MERCY, version: 5, balls: 1 });
    expect(mocked.confirmAction).toHaveBeenCalledTimes(1);
  });

  it('confirming the prompt ends the game with the version it was asked about', async () => {
    setup({});
    const ui = await render(<GameOverviewScreen />);
    await writeLands(ui, MERCY);

    (mocked.confirmAction.mock.calls[0][1] as () => void)();
    expect(mutate).toHaveBeenCalledWith(
      { expectedVersion: 4 },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });

  it('declining leaves the End game banner with the same words', async () => {
    setup({});
    const ui = await render(<GameOverviewScreen />);
    await writeLands(ui, MERCY);

    expect(ui.getByTestId('end-game-banner')).toBeTruthy();
    expect(ui.getByText(QUESTION)).toBeTruthy();
    // Declining ended nothing.
    expect(mutate).not.toHaveBeenCalled();

    await fireEvent.press(ui.getByLabelText('End game'));
    expect(mocked.confirm).toHaveBeenCalledTimes(1);
    (mocked.confirm.mock.calls[0][1] as () => void)();
    expect(mutate).toHaveBeenCalledWith({ expectedVersion: 4 }, expect.any(Object));
  });

  it('a game opened with the suggestion already standing shows the banner and does not ask', async () => {
    setup(MERCY);
    const ui = await render(<GameOverviewScreen />);

    expect(mocked.confirmAction).not.toHaveBeenCalled();
    expect(ui.getByText(QUESTION)).toBeTruthy();
  });

  it('says who wins at regulation', async () => {
    setup({ end_reason: 'regulation', score: { home: 3, away: 5 } });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Regulation complete: Tigers wins 5–3. End the game?')).toBeTruthy();
  });

  it.each(['viewer'] as const)(
    'gives a %s no prompt and no banner',
    async (persona) => {
      setup({}, persona);
      const ui = await render(<GameOverviewScreen />);
      await writeLands(ui, MERCY);

      expect(mocked.confirmAction).not.toHaveBeenCalled();
      expect(ui.queryByTestId('end-game-banner')).toBeNull();
      expect(ui.queryByText(QUESTION)).toBeNull();
    }
  );

  it.each(['owner', 'originalOwner', 'scorer'] as const)(
    'asks a %s who may score, once',
    async (persona) => {
      setup({}, persona);
      const ui = await render(<GameOverviewScreen />);
      await writeLands(ui, MERCY);

      expect(mocked.confirmAction).toHaveBeenCalledTimes(1);
      expect(ui.getByTestId('end-game-banner')).toBeTruthy();
    }
  );

  it('asks at once when a runner event mid at-bat brings the suggestion, and ends it from there', async () => {
    // A walk-off: tie game, bottom of the last inning, one pitch thrown, then a wild pitch scores
    // the winning run. end_game accepts the open at-bat and leaves it uncharged.
    setup({});
    const ui = await render(<GameOverviewScreen />);
    await writeLands(ui, { ...MERCY, pa_open: true, pitch_number_in_pa: 1 });

    expect(mocked.confirmAction).toHaveBeenCalledTimes(1);
    expect(mocked.confirmAction.mock.calls[0][0]).toMatchObject({ message: QUESTION });
    (mocked.confirmAction.mock.calls[0][1] as () => void)();
    expect(mutate).toHaveBeenCalledWith({ expectedVersion: 4 }, expect.any(Object));
  });

  it('keeps the banner button enabled mid at-bat, and does not ask again when the at-bat closes', async () => {
    setup({});
    const ui = await render(<GameOverviewScreen />);
    await writeLands(ui, { ...MERCY, pa_open: true, pitch_number_in_pa: 2 });
    expect(mocked.confirmAction).toHaveBeenCalledTimes(1);

    expect(ui.queryByText('Finish or undo the current at-bat first.')).toBeNull();
    expect(ui.getByLabelText('End game').props.accessibilityState).not.toEqual(
      expect.objectContaining({ disabled: true })
    );
    await fireEvent.press(ui.getByLabelText('End game'));
    expect(mocked.confirm).toHaveBeenCalledTimes(1);

    await writeLands(ui, { ...MERCY, version: 5 });
    expect(mocked.confirmAction).toHaveBeenCalledTimes(1);
  });

  it('asks again if the suggestion goes away (an undo) and comes back', async () => {
    setup({});
    const ui = await render(<GameOverviewScreen />);
    await writeLands(ui, MERCY);
    await writeLands(ui, { version: 5 });
    await writeLands(ui, { ...MERCY, version: 6 });
    expect(mocked.confirmAction).toHaveBeenCalledTimes(2);
  });

  it('shows no banner for a game that is already over', async () => {
    setup({ ...MERCY, status: 'final' });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.queryByTestId('end-game-banner')).toBeNull();
  });
});

describe('GameOverviewScreen rest overrides', () => {
  const OVERRIDES = [
    { pitcherId: 'h-4', reason: 'Short bench, league final', createdAt: '2026-03-08T23:00:00Z' },
    { pitcherId: 'unknown', reason: 'Tournament rules', createdAt: '2026-03-08T23:30:00Z' },
  ];

  it.each(['viewer', 'scorer', 'owner'] as const)(
    'lists them for a %s',
    async (persona) => {
      setup({}, persona);
      mocked.overrides.mockReturnValue({ isPending: false, isError: false, data: OVERRIDES });
      const ui = await render(<GameOverviewScreen />);

      expect(ui.getByText('Rest override: Hal Hitter — Short bench, league final')).toBeTruthy();
      expect(ui.getByText('Rest override: Unknown player — Tournament rules')).toBeTruthy();
    }
  );

  it('shows nothing when there are none', async () => {
    setup({});
    const ui = await render(<GameOverviewScreen />);
    expect(ui.queryByTestId('rest-overrides')).toBeNull();
    expect(ui.queryByText("Couldn't load the rest overrides.")).toBeNull();
  });

  it('says so, in friendly words, when the list cannot be loaded', async () => {
    setup({});
    mocked.overrides.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load rest overrides. JWT expired'),
      data: undefined,
    });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText("Couldn't load the rest overrides.")).toBeTruthy();
    expect(ui.queryByText(/JWT/)).toBeNull();
    expect(ui.queryByTestId('rest-overrides')).toBeNull();
  });
});

describe('GameOverviewScreen forfeiting a started game', () => {
  it.each(['in_progress', 'suspended', 'final'] as const)(
    'asks league staff to pick the winner and confirm for a %s game',
    async (status) => {
      setup({ status });
      const ui = await render(<GameOverviewScreen />);

      if (status === 'in_progress') await fireEvent.press(ui.getByLabelText('Game menu'));
      await fireEvent.press(ui.getByLabelText('Forfeit'));
      await fireEvent.press(ui.getByLabelText('Bears win'));
      expect(mocked.confirm.mock.calls[0][0]).toMatchObject({
        title: 'Forfeit this game?',
        message: "The plays recorded so far are kept, but it can't be scored or reopened.",
        confirmLabel: 'Forfeit',
      });
      await act(async () => (mocked.confirm.mock.calls[0][1] as () => void)());
      expect(setStatus).toHaveBeenCalledWith({
        gameId: 'g1',
        status: 'forfeited',
        forfeitWinnerTeamId: 'home',
        from: status,
      });
    }
  );

  it.each(['viewer', 'scorer'] as const)(
    'offers a %s no Forfeit on a live game',
    async (persona) => {
      setup({}, persona);
      const ui = await render(<GameOverviewScreen />);
      expect(ui.queryByLabelText('Forfeit')).toBeNull();
    }
  );

  describe('name-only opponents', () => {
    it('gives a scorer Name on each batting-order row and the pitcher, and Add batter, for a name-only team', async () => {
      setup({}, 'scorer', 'L', { homeNameOnly: true, awayNameOnly: true });
      const { getByLabelText } = await render(<GameOverviewScreen />);
      expect(getByLabelText('Name batter 4')).toBeTruthy();
      expect(getByLabelText('Name batter 5')).toBeTruthy();
      expect(getByLabelText('Name pitcher')).toBeTruthy();
      await fireEvent.press(getByLabelText('Add batter'));
      expect(addSlot).toHaveBeenCalledWith({ teamId: 'home', expectedVersion: 3 });
    });

    it('names slot 2 from the collapsed-by-default lineup while slot 4 is batting', async () => {
      setup({}, 'scorer', 'L', { homeNameOnly: true });
      const { getByLabelText, queryByLabelText, getByText } = await render(<GameOverviewScreen />);
      expect(queryByLabelText('Name Bears batter 2')).toBeNull();
      await fireEvent.press(getByLabelText('Bears lineup'));
      expect(getByText('2. Jake #7')).toBeTruthy();
      await fireEvent.press(getByLabelText('Name Bears batter 2'));
      expect(getByText('Name batter 2')).toBeTruthy();
      await fireEvent.press(getByLabelText('Add batter to Bears'));
      expect(addSlot).toHaveBeenCalledWith({ teamId: 'home', expectedVersion: 3 });
    });

    it('shows a viewer no lineup section', async () => {
      setup({}, 'viewer', 'L', { homeNameOnly: true });
      const { queryByLabelText } = await render(<GameOverviewScreen />);
      expect(queryByLabelText('Bears lineup')).toBeNull();
    });

    it('opens the naming sheet for the tapped slot', async () => {
      setup({}, 'scorer', 'L', { homeNameOnly: true });
      const { getByLabelText, getByText } = await render(<GameOverviewScreen />);
      await fireEvent.press(getByLabelText('Name batter 5'));
      expect(getByText('Name batter 5')).toBeTruthy();
    });

    it('shows a viewer names only: no Name, no Add batter', async () => {
      setup({}, 'viewer', 'L', { homeNameOnly: true, awayNameOnly: true });
      const { queryByLabelText } = await render(<GameOverviewScreen />);
      expect(queryByLabelText('Name batter 4')).toBeNull();
      expect(queryByLabelText('Name pitcher')).toBeNull();
      expect(queryByLabelText('Add batter')).toBeNull();
    });

    it('shows no naming controls for rostered teams', async () => {
      setup({}, 'scorer');
      const { queryByLabelText } = await render(<GameOverviewScreen />);
      expect(queryByLabelText('Name batter 4')).toBeNull();
      expect(queryByLabelText('Add batter')).toBeNull();
    });

    it('hides Subs when both sides are name-only', async () => {
      setup({}, 'scorer', 'L', { homeNameOnly: true, awayNameOnly: true });
      const { queryByLabelText } = await render(<GameOverviewScreen />);
      expect(queryByLabelText('Substitutions')).toBeNull();
    });
  });
});
