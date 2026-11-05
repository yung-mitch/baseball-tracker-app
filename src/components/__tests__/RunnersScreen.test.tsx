import { act, fireEvent, render } from '@testing-library/react-native';

import RunnersScreen from '@/app/game/[id]/runners';
import { useGameState, useGameTeams, usePlayerMap, useRecordRunnerEvent } from '@/lib/game-api';
import { FriendlyError } from '@/lib/friendly-error';
import type { GameState } from '@/lib/game-state';
import { useLeague } from '@/lib/league-context';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockDismissTo = jest.fn();
const mockReset = jest.fn();
let mockCanGoBack = true;

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'g1' }),
  useRouter: () => ({
    back: mockBack,
    replace: mockReplace,
    dismissTo: mockDismissTo,
    canGoBack: () => mockCanGoBack,
  }),
  // The game stack under the runner sheet: the overview, the pitch screen, then the sheet.
  useNavigation: () => ({
    getState: () => ({ index: 2, routes: [{ name: 'index' }, { name: 'pitch' }, { name: 'runners' }] }),
    reset: mockReset,
  }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/game-api', () => ({
  useGameState: jest.fn(),
  useGameTeams: jest.fn(),
  usePlayerMap: jest.fn(),
  useRecordRunnerEvent: jest.fn(),
}));

const mocked = {
  state: useGameState as jest.Mock,
  teams: useGameTeams as jest.Mock,
  players: usePlayerMap as jest.Mock,
  record: useRecordRunnerEvent as jest.Mock,
};

const LIVE: GameState = {
  status: 'in_progress',
  inning: 3,
  half: 'top',
  outs: 1,
  balls: 1,
  strikes: 2,
  fouls: 0,
  score: { home: 0, away: 0 },
  linescore: [],
  runners: { first: 'r1', second: null, third: 'r3' },
  batting_team_id: 'away',
  fielding_team_id: 'home',
  batter: { player_id: 'a-4', batting_order: 4 },
  on_deck: { player_id: 'a-5', batting_order: 5 },
  in_hole: null,
  pa_open: true,
  pitch_number_in_pa: 3,
  version: 9,
  pitcher: { player_id: 'h-1', pitches: 40 },
  pitch_limit: null,
  rest_rules: [],
  pitcher_change_required: false,
  end_reason: null,
};

type Callbacks = {
  onSuccess: (s: GameState) => void;
  onError: (e: Error) => void;
  onSettled: () => void;
};
const mutate = jest.fn();

function setup(
  state: Partial<GameState> = {},
  pending = false,
  persona: PersonaName = 'scorer'
) {
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
  mocked.teams.mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      leagueId: 'L',
      homeTeamId: 'home',
      awayTeamId: 'away',
      homeName: 'Bears',
      awayName: 'Tigers',
    },
  });
  mocked.state.mockReturnValue({ isPending: false, isError: false, data: { ...LIVE, ...state } });
  mocked.players.mockReturnValue({
    isPending: false,
    isError: false,
    data: new Map([
      ['a-4', { name: 'Ann Ace', jersey: '4' }],
      ['r1', { name: 'Sam Reed', jersey: '9' }],
      ['r2', { name: 'Pat Moss', jersey: null }],
      ['r3', { name: 'Lou Vance', jersey: null }],
    ]),
  });
  mocked.record.mockReturnValue({ mutate, isPending: pending });
}

const callbacks = (n = 0) => mutate.mock.calls[n][1] as Callbacks;
const sent = (n = 0) => mutate.mock.calls[n][0];
const isDisabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) =>
  !!el.props.accessibilityState?.disabled;
const isSelected = (el: { props: { accessibilityState?: { selected?: boolean } } }) =>
  !!el.props.accessibilityState?.selected;

beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack = true;
});

describe('RunnersScreen', () => {
  it('shows the situation and asks what happened, with Confirm off until a kind is chosen', async () => {
    setup();
    const { getByText, getByLabelText } = await render(<RunnersScreen />);

    for (const label of [
      'Stolen base',
      'Caught stealing',
      'Wild pitch',
      'Passed ball',
      'Pickoff',
      'Balk',
      'Defensive indifference',
      'Advance on error',
    ]) {
      expect(getByLabelText(`Event ${label}`)).toBeTruthy();
    }
    expect(getByText(/^Top 3rd · 1 out · Count stays [0-3]-[0-2]$/)).toBeTruthy();
    expect(getByText('Choose what happened.')).toBeTruthy();
    expect(isDisabled(getByLabelText(/^Confirm/))).toBe(true);
  });

  it('says on Confirm what will be recorded', async () => {
    setup();
    const { getByLabelText } = await render(<RunnersScreen />);

    expect(getByLabelText('Confirm')).toBeTruthy();
    await fireEvent.press(getByLabelText('Event Wild pitch'));
    expect(getByLabelText('Confirm wild pitch')).toBeTruthy();
    await fireEvent.press(getByLabelText('Event Caught stealing'));
    expect(getByLabelText('Confirm caught stealing')).toBeTruthy();
  });

  it('a team admin picks Caught stealing: one call with the lead runner out and the version, then back to the pitch screen', async () => {
    setup();
    const { getByLabelText } = await render(<RunnersScreen />);

    await fireEvent.press(getByLabelText('Event Caught stealing'));
    expect(isSelected(getByLabelText('On 3rd: Lou V. is out'))).toBe(true);
    await fireEvent.press(getByLabelText(/^Confirm/));

    expect(mutate).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual({
      kind: 'caught_stealing',
      moves: [{ runner_id: 'r3', from_base: 3, to_base: null, is_out: true }],
      expectedVersion: 9,
      fielding: null,
    });
    await act(async () => {
      callbacks().onSuccess({ ...LIVE, version: 10, outs: 2 });
      callbacks().onSettled();
    });
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockDismissTo).not.toHaveBeenCalled();
  });

  it('shows the overview when the event makes the third out', async () => {
    setup();
    const { getByLabelText } = await render(<RunnersScreen />);

    await fireEvent.press(getByLabelText('Event Caught stealing'));
    await fireEvent.press(getByLabelText(/^Confirm/));
    await act(async () => {
      callbacks().onSuccess({ ...LIVE, version: 10, half: 'bottom', outs: 0 });
      callbacks().onSettled();
    });

    expect(mockDismissTo).toHaveBeenCalledTimes(1);
    expect(mockDismissTo).toHaveBeenCalledWith('/game/g1');
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('suggests the move for each kind and lets the scorer change it', async () => {
    setup();
    const { getByLabelText } = await render(<RunnersScreen />);

    await fireEvent.press(getByLabelText('Event Wild pitch'));
    expect(isSelected(getByLabelText('On 3rd: Lou V. scores'))).toBe(true);
    expect(isSelected(getByLabelText('On 1st: Sam R. to 2nd'))).toBe(true);

    // The runner on third holds; the one on first takes third.
    await fireEvent.press(getByLabelText('On 3rd: Lou V. stays'));
    await fireEvent.press(getByLabelText('On 1st: Sam R. to 3rd'));
    expect(isDisabled(getByLabelText(/^Confirm/))).toBe(true);
  });

  it('caught stealing offers Put out by and sends the credits in tap order', async () => {
    setup();
    const { getByLabelText } = await render(<RunnersScreen />);

    await fireEvent.press(getByLabelText('Event Caught stealing'));
    await fireEvent.press(getByLabelText('Put out by 2 C'));
    await fireEvent.press(getByLabelText('Put out by 6 SS'));
    await fireEvent.press(getByLabelText(/^Confirm/));

    expect(sent().fielding).toEqual([
      { position: 2, credit: 'assist' },
      { position: 6, credit: 'putout' },
    ]);
  });

  it('caught stealing with no fielders sends null fielding', async () => {
    setup();
    const { getByLabelText } = await render(<RunnersScreen />);

    await fireEvent.press(getByLabelText('Event Caught stealing'));
    await fireEvent.press(getByLabelText(/^Confirm/));

    expect(sent().fielding).toBeNull();
  });

  it('a steal offers no fielders and sends none', async () => {
    setup();
    const { getByLabelText, queryByLabelText } = await render(<RunnersScreen />);

    await fireEvent.press(getByLabelText('Event Stolen base'));
    expect(queryByLabelText('Put out by 2 C')).toBeNull();
    expect(queryByLabelText('Error by 6 SS')).toBeNull();
    await fireEvent.press(getByLabelText(/^Confirm/));

    expect(sent().fielding).toBeNull();
  });

  it('advance on error requires an error fielder', async () => {
    setup();
    const { getByLabelText, getByText } = await render(<RunnersScreen />);

    await fireEvent.press(getByLabelText('Event Advance on error'));
    expect(getByText('Choose who made the error.')).toBeTruthy();
    expect(isDisabled(getByLabelText(/^Confirm/))).toBe(true);
    await fireEvent.press(getByLabelText('Error by 5 3B'));
    await fireEvent.press(getByLabelText(/^Confirm/));

    expect(sent().fielding).toEqual([{ position: 5, credit: 'error' }]);
  });

  it('sends only the runners who moved', async () => {
    setup();
    const { getByLabelText } = await render(<RunnersScreen />);

    await fireEvent.press(getByLabelText('Event Passed ball'));
    await fireEvent.press(getByLabelText('On 3rd: Lou V. stays'));
    await fireEvent.press(getByLabelText(/^Confirm/));

    expect(sent()).toEqual({
      kind: 'passed_ball',
      moves: [{ runner_id: 'r1', from_base: 1, to_base: 2, is_out: false }],
      expectedVersion: 9,
      fielding: null,
    });
  });

  it('a balk moves every runner up one, and the rows are locked', async () => {
    setup();
    const { getByLabelText, getByText, queryByLabelText } = await render(<RunnersScreen />);

    await fireEvent.press(getByLabelText('Event Balk'));

    expect(getByText('On 3rd: Lou V. scores')).toBeTruthy();
    expect(getByText('On 1st: Sam R. to 2nd')).toBeTruthy();
    expect(queryByLabelText('On 3rd: Lou V. stays')).toBeNull();
    await fireEvent.press(getByLabelText(/^Confirm/));
    expect(sent()).toEqual({
      kind: 'balk',
      moves: [
        { runner_id: 'r3', from_base: 3, to_base: 4, is_out: false },
        { runner_id: 'r1', from_base: 1, to_base: 2, is_out: false },
      ],
      expectedVersion: 9,
      fielding: null,
    });
  });

  describe('a blocked move', () => {
    it('shows its problem and disables Confirm: two outs on a caught stealing', async () => {
      setup();
      const { getByLabelText, getByText } = await render(<RunnersScreen />);

      await fireEvent.press(getByLabelText('Event Caught stealing'));
      await fireEvent.press(getByLabelText('On 1st: Sam R. is out'));

      expect(getByText('A caught stealing puts out exactly one runner.')).toBeTruthy();
      expect(isDisabled(getByLabelText(/^Confirm/))).toBe(true);
      await fireEvent.press(getByLabelText(/^Confirm/));
      expect(mutate).not.toHaveBeenCalled();
    });

    it('an out on a stolen base', async () => {
      setup();
      const { getByLabelText, getByText } = await render(<RunnersScreen />);

      await fireEvent.press(getByLabelText('Event Stolen base'));
      await fireEvent.press(getByLabelText('On 1st: Sam R. is out'));

      expect(getByText('No runner is out on a stolen base.')).toBeTruthy();
      expect(isDisabled(getByLabelText(/^Confirm/))).toBe(true);
    });

    it('a steal of an occupied base', async () => {
      setup({ runners: { first: 'r1', second: 'r2', third: null } });
      const { getByLabelText, getByText } = await render(<RunnersScreen />);

      await fireEvent.press(getByLabelText('Event Stolen base'));
      // The suggestion moves the runner on second; sending the one on first instead is blocked.
      await fireEvent.press(getByLabelText('On 2nd: Pat M. stays'));
      await fireEvent.press(getByLabelText('On 1st: Sam R. to 2nd'));

      expect(getByText('Two runners cannot end on the same base.')).toBeTruthy();
      expect(isDisabled(getByLabelText(/^Confirm/))).toBe(true);
    });

    it('nobody moving', async () => {
      setup();
      const { getByLabelText, getByText } = await render(<RunnersScreen />);

      await fireEvent.press(getByLabelText('Event Wild pitch'));
      await fireEvent.press(getByLabelText('On 3rd: Lou V. stays'));
      await fireEvent.press(getByLabelText('On 1st: Sam R. stays'));

      expect(getByText('A wild pitch needs at least one runner to move.')).toBeTruthy();
      expect(isDisabled(getByLabelText(/^Confirm/))).toBe(true);
    });
  });

  it('sends one call when Confirm is pressed twice in the same tick', async () => {
    setup();
    const { getByLabelText } = await render(<RunnersScreen />);
    await fireEvent.press(getByLabelText('Event Caught stealing'));
    const confirm = getByLabelText(/^Confirm/);

    const click = { stopPropagation: () => {}, nativeEvent: {} };
    await act(async () => {
      confirm.props.onClick(click);
      confirm.props.onClick(click);
    });

    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('is locked while a request is in flight', async () => {
    setup({}, true);
    const { getByLabelText } = await render(<RunnersScreen />);

    expect(isDisabled(getByLabelText('Event Balk'))).toBe(true);
    expect(isDisabled(getByLabelText(/^Confirm/))).toBe(true);
  });

  it('Cancel writes nothing and goes back', async () => {
    setup();
    const { getByLabelText } = await render(<RunnersScreen />);

    await fireEvent.press(getByLabelText('Cancel'));

    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('goes to the pitch screen when there is no history to go back to', async () => {
    mockCanGoBack = false;
    setup();
    const { getByLabelText } = await render(<RunnersScreen />);
    await fireEvent.press(getByLabelText('Event Caught stealing'));
    await fireEvent.press(getByLabelText(/^Confirm/));
    await act(async () => callbacks().onSuccess({ ...LIVE, version: 10 }));

    expect(mockReplace).toHaveBeenCalledWith('/game/g1/pitch');
  });

  it('explains when no runner is on base', async () => {
    setup({ runners: { first: null, second: null, third: null } });
    const { getByText, queryByLabelText, getByLabelText } = await render(<RunnersScreen />);

    expect(getByText('No runners on base')).toBeTruthy();
    expect(queryByLabelText('Event Balk')).toBeNull();
    await fireEvent.press(getByLabelText('Back to game'));
    expect(mockBack).toHaveBeenCalled();
  });

  it('explains a game that is not in progress', async () => {
    setup({ status: 'final', batter: null, inning: null, half: null });
    const { getByText, queryByLabelText } = await render(<RunnersScreen />);

    expect(getByText('Nothing to score')).toBeTruthy();
    expect(queryByLabelText('Event Balk')).toBeNull();
  });

  describe('after a failed write', () => {
    async function failedSend(error: Error = new Error('FetchError: Network request failed')) {
      setup();
      const utils = await render(<RunnersScreen />);
      await fireEvent.press(utils.getByLabelText('Event Caught stealing'));
      await fireEvent.press(utils.getByLabelText(/^Confirm/));
      await act(async () => {
        callbacks().onError(error);
        callbacks().onSettled();
      });
      return utils;
    }

    it('shows the error in plain words and allows another try against the same version', async () => {
      const utils = await failedSend(new FriendlyError('That pitcher must rest today.'));
      await utils.rerender(<RunnersScreen />);

      expect(utils.getByText('That pitcher must rest today.')).toBeTruthy();
      await fireEvent.press(utils.getByLabelText(/^Confirm/));
      expect(mutate).toHaveBeenCalledTimes(2);
      expect(sent(1).expectedVersion).toBe(9);
    });

    it('never shows raw server text for an unmapped failure', async () => {
      const utils = await failedSend(new Error('FetchError: boom'));

      expect(utils.queryByText(/boom/)).toBeNull();
      expect(
        utils.getByText("Couldn't reach the server. Check the count before trying again.")
      ).toBeTruthy();
    });

    it('a committed write is explained, not re-sent', async () => {
      const utils = await failedSend();
      mocked.state.mockReturnValue({
        isPending: false,
        isError: false,
        data: { ...LIVE, version: 10, outs: 2, runners: { first: 'r1', second: null, third: null } },
      });
      await utils.rerender(<RunnersScreen />);

      expect(
        utils.getByText('This game changed while the event was being sent. It may already be recorded.')
      ).toBeTruthy();
      expect(utils.queryByLabelText('Confirm')).toBeNull();
      expect(mutate).toHaveBeenCalledTimes(1);

      await fireEvent.press(utils.getByLabelText('Back to game'));
      expect(mockBack).toHaveBeenCalledTimes(1);
      expect(mutate).toHaveBeenCalledTimes(1);
    });

    it('Start over begins from the newer version and the runners now on base', async () => {
      const utils = await failedSend();
      mocked.state.mockReturnValue({
        isPending: false,
        isError: false,
        data: { ...LIVE, version: 10, outs: 2, runners: { first: 'r1', second: null, third: null } },
      });
      await utils.rerender(<RunnersScreen />);

      await fireEvent.press(utils.getByLabelText('Start over'));
      await fireEvent.press(utils.getByLabelText('Event Stolen base'));
      await fireEvent.press(utils.getByLabelText(/^Confirm/));

      expect(sent(1)).toEqual({
        kind: 'stolen_base',
        moves: [{ runner_id: 'r1', from_base: 1, to_base: 2, is_out: false }],
        expectedVersion: 10,
        fielding: null,
      });
    });

    it('a new attempt clears the failure, so a later change by another device is not called a committed write', async () => {
      const utils = await failedSend();
      await fireEvent.press(utils.getByLabelText(/^Confirm/));
      expect(mutate).toHaveBeenCalledTimes(2);
      mocked.state.mockReturnValue({
        isPending: false,
        isError: false,
        data: { ...LIVE, version: 10 },
      });
      await utils.rerender(<RunnersScreen />);

      expect(utils.queryByText(/changed while the event was being sent/)).toBeNull();
      expect(utils.getByLabelText(/^Confirm/)).toBeTruthy();
    });

    it('choosing another kind after a failed send also starts a new attempt', async () => {
      const utils = await failedSend();
      await fireEvent.press(utils.getByLabelText('Event Balk'));
      mocked.state.mockReturnValue({
        isPending: false,
        isError: false,
        data: { ...LIVE, version: 10 },
      });
      await utils.rerender(<RunnersScreen />);

      expect(utils.queryByText(/changed while the event was being sent/)).toBeNull();
    });
  });

  it('shows the error with a retry when loading fails, in plain words', async () => {
    setup();
    const refetch = jest.fn();
    mocked.state.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Invalid game state: missing "version". boom'),
      refetch,
    });
    const { getByText, getByLabelText, queryByText } = await render(<RunnersScreen />);

    expect(queryByText(/boom|Invalid/)).toBeNull();
    expect(getByText("Couldn't load the game. Check your connection and try again.")).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });
});

describe('RunnersScreen role gate', () => {
  it.each(['viewer'] as const)(
    'shows a read-only message and a back button, not the sheet, to a %s',
    async (persona) => {
      setup({}, false, persona);
      const { getByText, getByLabelText, queryByLabelText } = await render(<RunnersScreen />);

      expect(getByText("You can't score this game")).toBeTruthy();
      expect(getByLabelText('View only')).toBeTruthy();
      expect(queryByLabelText('Event Balk')).toBeNull();
      expect(mocked.state).not.toHaveBeenCalled();

      await fireEvent.press(getByLabelText('Back to game'));
      expect(mockBack).toHaveBeenCalledTimes(1);
      expect(mutate).not.toHaveBeenCalled();
    }
  );

  it.each(['owner', 'originalOwner', 'scorer'] as const)(
    'shows the sheet to a %s',
    async (persona) => {
      setup({}, false, persona);
      const { getByLabelText, queryByText } = await render(<RunnersScreen />);

      expect(getByLabelText('Event Balk')).toBeTruthy();
      expect(queryByText("You can't score this game")).toBeNull();
    }
  );
});
