import { act, fireEvent, render } from '@testing-library/react-native';

import InPlayScreen from '@/app/game/[id]/in-play';
import { FIELD_LABEL, FIELD_VIEW } from '@/components/Field';
import { useGameState, useGameTeams, usePlayerMap, useRecordBallInPlay } from '@/lib/game-api';
import type { GameState } from '@/lib/game-state';
import { useLeague } from '@/lib/league-context';
import { FriendlyError } from '@/lib/friendly-error';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockDismissTo = jest.fn();
let mockCanGoBack = true;
let mockParams: Record<string, string> = { id: 'g1', zone_x: '1.2', zone_y: '0.5' };
// The game stack under the in-play screen: the overview and the pitch screen, unless a test deep links.
let mockStack: string[] = ['index', 'pitch', 'in-play'];
const mockReset = jest.fn();

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({
    back: mockBack,
    replace: mockReplace,
    dismissTo: mockDismissTo,
    canGoBack: () => mockCanGoBack,
  }),
  // The game stack under the in-play screen: the overview, then the pitch screen.
  useNavigation: () => ({
    getState: () => ({ index: mockStack.length - 1, routes: mockStack.map((name) => ({ name })) }),
    reset: mockReset,
  }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/game-api', () => ({
  useGameState: jest.fn(),
  useGameTeams: jest.fn(),
  usePlayerMap: jest.fn(),
  useRecordBallInPlay: jest.fn(),
}));

const mocked = {
  state: useGameState as jest.Mock,
  teams: useGameTeams as jest.Mock,
  players: usePlayerMap as jest.Mock,
  record: useRecordBallInPlay as jest.Mock,
};

const LIVE: GameState = {
  status: 'in_progress',
  inning: 3,
  half: 'top',
  outs: 0,
  balls: 1,
  strikes: 1,
  fouls: 0,
  score: { home: 0, away: 0 },
  linescore: [],
  runners: { first: 'r1', second: null, third: null },
  batting_team_id: 'away',
  fielding_team_id: 'home',
  batter: { player_id: 'a-4', batting_order: 4 },
  on_deck: { player_id: 'a-5', batting_order: 5 },
  in_hole: null,
  pa_open: true,
  pitch_number_in_pa: 2,
  version: 5,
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
type SentAdvance = { runner_id: string; to_base: number | null; is_out: boolean };
const mutate = jest.fn();

function setup(
  state: Partial<GameState> = {},
  pending = false,
  persona: PersonaName = 'owner'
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

const callbacks = () => mutate.mock.calls[0][1] as Callbacks;
const sentArgs = () => mutate.mock.calls[0][0].play;
const sentVersion = () => mutate.mock.calls[0][0].expectedVersion;

type Utils = Awaited<ReturnType<typeof render>>;
const tapField = (utils: Utils, x: number, y: number) =>
  fireEvent.press(utils.getByLabelText(FIELD_LABEL), { nativeEvent: { locationX: x, locationY: y } });
const isDisabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) =>
  !!el.props.accessibilityState?.disabled;
const isSelected = (el: { props: { accessibilityState?: { selected?: boolean } } }) =>
  !!el.props.accessibilityState?.selected;

beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack = true;
  mockStack = ['index', 'pitch', 'in-play'];
  mockParams = { id: 'g1', zone_x: '1.2', zone_y: '0.5' };
});


describe('InPlayScreen', () => {
  it('shows the batter, the situation and a row for the batter and each runner', async () => {
    setup();
    const { getByText, getByLabelText, queryByLabelText } = await render(<InPlayScreen />);
    await fireEvent.press(getByLabelText('Single'));

    expect(getByText('#4 Ann Ace · In play')).toBeTruthy();
    expect(getByText('Top 3rd · 0 outs · Runner on 1st')).toBeTruthy();
    expect(getByLabelText('Batter: Ann A. to 1st')).toBeTruthy();
    expect(getByLabelText('On 1st: Sam R. to 2nd')).toBeTruthy();
    expect(queryByLabelText(/On 2nd/)).toBeNull();
  });

  it('records a single with a runner on first: one RPC with the zone, the landing and both advances', async () => {
    setup();
    const utils = await render(<InPlayScreen />);

    await tapField(utils, FIELD_VIEW.width * 0.25, FIELD_VIEW.height * 0.5);
    await fireEvent.press(utils.getByLabelText('Single'));
    // The suggestion for a single moves him to 2nd; the scorer says he went to 3rd.
    await fireEvent.press(utils.getByLabelText('On 1st: Sam R. to 3rd'));
    await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

    expect(mutate).toHaveBeenCalledTimes(1);
    expect(sentArgs()).toEqual({
      result: 'single',
      battedBallType: 'ground',
      zone: { zone_x: 1.2, zone_y: 0.5 },
      landing: { landing_x: 0.25, landing_y: 0.5 },
      advances: [
        { runner_id: 'a-4', from_base: 0, to_base: 1, is_out: false, advance_reason: 'hit' },
        { runner_id: 'r1', from_base: 1, to_base: 3, is_out: false, advance_reason: 'hit' },
      ],
      rbi: 0,
      fielding: null,
    });
  });

  it('uses the suggested advance for the runner when the scorer does not change it', async () => {
    setup();
    const utils = await render(<InPlayScreen />);

    await tapField(utils, 100, 100);
    await fireEvent.press(utils.getByLabelText('Double'));
    await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

    expect(sentArgs().advances.map((a: SentAdvance) => a.to_base)).toEqual([2, 3]);
  });

  describe('after the at-bat is recorded', () => {
    async function confirmed() {
      setup();
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Single'));
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));
      return utils;
    }

    it('returns to the pitch screen beneath when the same half goes on', async () => {
      await confirmed();

      await act(async () => callbacks().onSuccess({ ...LIVE, version: 6, pa_open: false }));

      expect(mockDismissTo).toHaveBeenCalledTimes(1);
      expect(mockDismissTo).toHaveBeenCalledWith('/game/g1/pitch');
    });

    it('replaces itself with the pitch screen when none is below (a deep link)', async () => {
      mockStack = ['in-play'];
      await confirmed();

      await act(async () => callbacks().onSuccess({ ...LIVE, version: 6, pa_open: false }));

      expect(mockReplace).toHaveBeenCalledWith('/game/g1/pitch');
      expect(mockDismissTo).not.toHaveBeenCalled();
    });

    it('goes back two screens to the overview when the side is retired', async () => {
      await confirmed();

      await act(async () =>
        callbacks().onSuccess({ ...LIVE, half: 'bottom', outs: 0, pa_open: false })
      );

      expect(mockDismissTo).toHaveBeenCalledTimes(1);
      expect(mockDismissTo).toHaveBeenCalledWith('/game/g1');
    });

    it('goes to the overview when an end of game is suggested', async () => {
      await confirmed();

      await act(async () =>
        callbacks().onSuccess({ ...LIVE, pa_open: false, end_reason: 'regulation' })
      );

      expect(mockDismissTo).toHaveBeenCalledWith('/game/g1');
    });

    it('opens the results when the game is over', async () => {
      await confirmed();

      await act(async () =>
        callbacks().onSuccess({ ...LIVE, status: 'final', inning: null, half: null, batter: null })
      );

      expect(mockReplace).toHaveBeenCalledWith('/game/g1/results?ended=1');
      expect(mockDismissTo).not.toHaveBeenCalled();
    });
  });

  it('records exactly one at-bat when Confirm is pressed twice in the same tick', async () => {
    setup();
    const utils = await render(<InPlayScreen />);
    await tapField(utils, 100, 100);
    await fireEvent.press(utils.getByLabelText('Single'));
    const confirm = utils.getByLabelText('Confirm at-bat');

    // Both presses run before React re-renders, as with a fast double tap. Pressable's
    // host click handler is called directly because fireEvent.press is asynchronous.
    const click = { stopPropagation: () => {}, nativeEvent: {} };
    await act(async () => {
      confirm.props.onClick(click);
      confirm.props.onClick(click);
    });

    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('Back writes nothing and returns to the pitch screen', async () => {
    setup();
    const { getByLabelText } = await render(<InPlayScreen />);

    await fireEvent.press(getByLabelText('Back'));

    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('Back falls back to replacing the route when there is no history', async () => {
    mockCanGoBack = false;
    setup();
    const { getByLabelText } = await render(<InPlayScreen />);

    await fireEvent.press(getByLabelText('Back'));

    expect(mockReplace).toHaveBeenCalledWith('/game/g1/pitch');
    expect(mutate).not.toHaveBeenCalled();
  });

  describe('Confirm at-bat', () => {
    it('is disabled, with a reason, until a result is chosen', async () => {
      setup();
      const { getByLabelText, getByText } = await render(<InPlayScreen />);

      expect(isDisabled(getByLabelText('Confirm at-bat'))).toBe(true);
      expect(getByText('Choose a result.')).toBeTruthy();
    });

    it('is disabled until the location is marked or skipped', async () => {
      setup();
      const utils = await render(<InPlayScreen />);

      await fireEvent.press(utils.getByLabelText('Single'));
      expect(isDisabled(utils.getByLabelText('Confirm at-bat'))).toBe(true);
      expect(utils.getByText(/Tap the field to mark where the ball was hit/)).toBeTruthy();

      await tapField(utils, 100, 100);
      expect(isDisabled(utils.getByLabelText('Confirm at-bat'))).toBe(false);
    });

    it('sends null landing coordinates when the location is skipped, and still sends the ball type', async () => {
      setup();
      const utils = await render(<InPlayScreen />);

      await fireEvent.press(utils.getByLabelText('Fly out'));
      await fireEvent.press(utils.getByLabelText('Skip location'));
      expect(isDisabled(utils.getByLabelText('Confirm at-bat'))).toBe(false);
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      expect(sentArgs()).toEqual(
        expect.objectContaining({ result: 'flyout', battedBallType: 'fly', landing: null })
      );
    });

    it('is disabled while a request is in flight', async () => {
      setup({}, true);
      const { getByLabelText } = await render(<InPlayScreen />);

      expect(isDisabled(getByLabelText('Confirm at-bat'))).toBe(true);
      expect(isDisabled(getByLabelText('Single'))).toBe(true);
    });

    it('is disabled with a reason when two runners would share a base', async () => {
      setup();
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Single'));
      // Sam stays on 1st while the batter is also on 1st.
      await fireEvent.press(utils.getByLabelText('On 1st: Sam R. stays'));

      expect(isDisabled(utils.getByLabelText('Confirm at-bat'))).toBe(true);
      expect(utils.getByText('Two runners cannot end on the same base.')).toBeTruthy();
    });
  });

  describe('runner rows', () => {
    it('are reset when the result changes, and keep manual edits until then', async () => {
      setup();
      const { getByLabelText } = await render(<InPlayScreen />);

      await fireEvent.press(getByLabelText('Single'));
      await fireEvent.press(getByLabelText('On 1st: Sam R. is out'));
      expect(isSelected(getByLabelText('On 1st: Sam R. is out'))).toBe(true);

      // The same result again does not reset the edit.
      await fireEvent.press(getByLabelText('Single'));
      expect(isSelected(getByLabelText('On 1st: Sam R. is out'))).toBe(true);

      // A different result resets to that result's suggestion (a double moves him to 3rd).
      await fireEvent.press(getByLabelText('Double'));
      expect(isSelected(getByLabelText('On 1st: Sam R. is out'))).toBe(false);
      expect(isSelected(getByLabelText('On 1st: Sam R. to 3rd'))).toBe(true);
      expect(isSelected(getByLabelText('Batter: Ann A. to 2nd'))).toBe(true);
    });

    it('label every occupied base with the player name', async () => {
      setup({ runners: { first: 'r1', second: 'r2', third: 'r3' } });
      const { getByLabelText } = await render(<InPlayScreen />);
      await fireEvent.press(getByLabelText('Ground out'));

      expect(getByLabelText('On 1st: Sam R. stays')).toBeTruthy();
      expect(getByLabelText('On 2nd: Pat M. stays')).toBeTruthy();
      expect(getByLabelText('On 3rd: Lou V. stays')).toBeTruthy();
      expect(getByLabelText('Batter: Ann A. is out')).toBeTruthy();
    });
  });

  describe('ball type', () => {
    it('defaults from the result and can be overridden', async () => {
      setup();
      const utils = await render(<InPlayScreen />);

      // Always on screen below the field, nothing picked until a result or a tap (D-153).
      expect(isSelected(utils.getByLabelText('Ball type Fly'))).toBe(false);
      await fireEvent.press(utils.getByLabelText('Fly out'));
      expect(isSelected(utils.getByLabelText('Ball type Fly'))).toBe(true);

      await fireEvent.press(utils.getByLabelText('Ball type Pop up'));
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      expect(sentArgs().battedBallType).toBe('popup');
    });

    it.each([
      ['Home run', 'Fly'],
      ['Double', 'Line'],
      ['Triple', 'Line'],
      ['Single', 'Ground'],
      ['Ground out', 'Ground'],
    ])('preselects a sensible type for %s (%s)', async (result, type) => {
      setup();
      const utils = await render(<InPlayScreen />);

      await fireEvent.press(utils.getByLabelText(result));

      expect(isSelected(utils.getByLabelText(`Ball type ${type}`))).toBe(true);
    });

    it('keeps a type picked before the result', async () => {
      setup();
      const utils = await render(<InPlayScreen />);
      await fireEvent.press(utils.getByLabelText('Ball type Line'));
      await fireEvent.press(utils.getByLabelText('Ground out'));
      expect(isSelected(utils.getByLabelText('Ball type Line'))).toBe(true);
    });

    it('sends a home run as a fly ball by default', async () => {
      setup({ runners: { first: null, second: null, third: null } });
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 40);
      await fireEvent.press(utils.getByLabelText('Home run'));
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      expect(sentArgs().battedBallType).toBe('fly');
    });
  });

  describe('when a background refetch fails', () => {
    it('keeps the draft on screen, says so, and still records it', async () => {
      setup();
      const utils = await render(<InPlayScreen />);
      await tapField(utils, FIELD_VIEW.width * 0.25, FIELD_VIEW.height * 0.5);
      await fireEvent.press(utils.getByLabelText('Single'));
      await fireEvent.press(utils.getByLabelText('On 1st: Sam R. to 3rd'));
      await fireEvent.press(utils.getByLabelText('Ball type Line'));

      const refetch = jest.fn();
      mocked.state.mockReturnValue({
        isPending: false,
        isError: true,
        error: new Error('Could not load the game. offline'),
        data: LIVE,
        refetch,
      });
      await utils.rerender(<InPlayScreen />);

      expect(
        utils.getByText("Couldn't refresh the game. Showing the last known state.")
      ).toBeTruthy();
      expect(utils.queryByText('Could not load the game. offline')).toBeNull();
      expect(isSelected(utils.getByLabelText('Single'))).toBe(true);
      expect(isSelected(utils.getByLabelText('On 1st: Sam R. to 3rd'))).toBe(true);
      expect(isSelected(utils.getByLabelText('Ball type Line'))).toBe(true);

      await fireEvent.press(utils.getByLabelText('Retry'));
      expect(refetch).toHaveBeenCalledTimes(1);

      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));
      expect(sentArgs()).toEqual(
        expect.objectContaining({
          result: 'single',
          battedBallType: 'line',
          landing: { landing_x: 0.25, landing_y: 0.5 },
        })
      );
      expect(sentArgs().advances[1]).toEqual(expect.objectContaining({ runner_id: 'r1', to_base: 3 }));
    });
  });

  describe('fielders', () => {
    it('are optional: an out saved with none sends null fielding', async () => {
      setup();
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Fly out'));
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      expect(sentArgs().fielding).toBeNull();
    });

    it('a 6-3 sends an SS assist then a 1B putout', async () => {
      setup();
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Ground out'));
      await fireEvent.press(utils.getByLabelText('Fielded by 6 SS'));
      await fireEvent.press(utils.getByLabelText('Fielded by 3 1B'));
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      expect(sentArgs().fielding).toEqual([
        { position: 6, credit: 'assist' },
        { position: 3, credit: 'putout' },
      ]);
    });

    it('Clear empties the sequence', async () => {
      setup();
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Ground out'));
      await fireEvent.press(utils.getByLabelText('Fielded by 6 SS'));
      await fireEvent.press(utils.getByLabelText('Clear fielders'));
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      expect(sentArgs().fielding).toBeNull();
    });

    it('are not offered on a hit', async () => {
      setup();
      const utils = await render(<InPlayScreen />);
      await fireEvent.press(utils.getByLabelText('Single'));

      expect(utils.queryByLabelText('Fielded by 6 SS')).toBeNull();
      expect(utils.queryByLabelText('Error by 6 SS')).toBeNull();
    });

    it('an error result requires a fielder: Save stays disabled until one is picked', async () => {
      setup();
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Reached on error'));

      expect(isDisabled(utils.getByLabelText('Confirm at-bat'))).toBe(true);
      expect(utils.getByText('Choose who made the error.')).toBeTruthy();
      await fireEvent.press(utils.getByLabelText('Error by 6 SS'));
      expect(isDisabled(utils.getByLabelText('Confirm at-bat'))).toBe(false);
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      expect(sentArgs().fielding).toEqual([{ position: 6, credit: 'error' }]);
    });

    it('changing the result clears the fielders', async () => {
      setup();
      const utils = await render(<InPlayScreen />);
      await fireEvent.press(utils.getByLabelText('Ground out'));
      await fireEvent.press(utils.getByLabelText('Fielded by 6 SS'));
      await fireEvent.press(utils.getByLabelText('Fly out'));

      expect(isSelected(utils.getByLabelText('Fielded by 6 SS'))).toBe(false);
    });
  });

  describe('double plays and the third out', () => {
    it('sends double_play when the batter and a runner are both out on a groundout', async () => {
      setup();
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Ground out'));
      await fireEvent.press(utils.getByLabelText('On 1st: Sam R. is out'));
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      expect(sentArgs().result).toBe('double_play');
      expect(sentArgs().rbi).toBe(0);
      expect(sentArgs().advances.filter((a: SentAdvance) => a.is_out)).toHaveLength(2);
    });

    it('does not let a run score on a ground out that makes the third out', async () => {
      setup({ outs: 2, runners: { first: null, second: null, third: 'r3' } });
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Ground out'));
      await fireEvent.press(utils.getByLabelText('On 3rd: Lou V. scores'));
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      const r3 = sentArgs().advances.find((a: SentAdvance) => a.runner_id === 'r3');
      expect(r3.to_base).toBe(3);
      expect(sentArgs().rbi).toBe(0);
    });

    it('sends runners on 2nd and 3rd on valid bases when the third out cancels the run', async () => {
      setup({ outs: 2, runners: { first: null, second: 'r2', third: 'r3' } });
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Ground out'));
      await fireEvent.press(utils.getByLabelText('On 2nd: Pat M. to 3rd'));
      await fireEvent.press(utils.getByLabelText('On 3rd: Lou V. scores'));
      expect(isDisabled(utils.getByLabelText('Confirm at-bat'))).toBe(false);
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      const byRunner = (id: string) =>
        sentArgs().advances.find((a: SentAdvance) => a.runner_id === id);
      expect(byRunner('r3').to_base).toBe(3);
      expect(byRunner('r2').to_base).toBe(2);
      expect(byRunner('a-4').is_out).toBe(true);
      expect(sentArgs().rbi).toBe(0);
    });

    it('counts the RBI on a home run with runners on', async () => {
      setup({ runners: { first: 'r1', second: null, third: 'r3' } });
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 40);
      await fireEvent.press(utils.getByLabelText('Home run'));
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      expect(sentArgs().rbi).toBe(3);
    });
  });

  describe('sac fly', () => {
    const scoreFromThird = { runners: { first: null, second: null, third: 'r3' } };

    it('sends sac_fly, with the run batted in, for a fly out that scores a runner with fewer than two out', async () => {
      setup(scoreFromThird);
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Fly out'));
      await fireEvent.press(utils.getByLabelText('On 3rd: Lou V. scores'));

      expect(utils.getByTestId('sac-fly-note')).toBeTruthy();
      expect(utils.getByText('Sac fly')).toBeTruthy();
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

      expect(mutate.mock.calls[0][0].play).toEqual(
        expect.objectContaining({ result: 'sac_fly', battedBallType: 'fly', rbi: 1 })
      );
    });

    it('sends a line drive caught the same way, but not a ground ball or a pop up', async () => {
      setup(scoreFromThird);
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Fly out'));
      await fireEvent.press(utils.getByLabelText('On 3rd: Lou V. scores'));

      await fireEvent.press(utils.getByLabelText('Ball type Pop up'));
      expect(utils.queryByTestId('sac-fly-note')).toBeNull();
      await fireEvent.press(utils.getByLabelText('Ball type Line'));
      expect(utils.getByTestId('sac-fly-note')).toBeTruthy();
      await fireEvent.press(utils.getByLabelText('Ball type Ground'));
      expect(utils.queryByTestId('sac-fly-note')).toBeNull();
    });

    it('is not a sac fly with two out, or when nobody scores', async () => {
      setup({ ...scoreFromThird, outs: 2 });
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Fly out'));
      await fireEvent.press(utils.getByLabelText('On 3rd: Lou V. scores'));
      expect(utils.queryByTestId('sac-fly-note')).toBeNull();
    });

    it('is not a sac fly when the runner holds', async () => {
      setup(scoreFromThird);
      const utils = await render(<InPlayScreen />);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Fly out'));
      expect(utils.queryByTestId('sac-fly-note')).toBeNull();
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));
      expect(mutate.mock.calls[0][0].play.result).toBe('flyout');
    });
  });

  it('passes no zone when none came from the pitch screen', async () => {
    mockParams = { id: 'g1' };
    setup();
    const utils = await render(<InPlayScreen />);
    await tapField(utils, 100, 100);
    await fireEvent.press(utils.getByLabelText('Single'));
    await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

    expect(sentArgs().zone).toBeNull();
  });

  it('shows the error and allows another try', async () => {
    setup();
    const utils = await render(<InPlayScreen />);
    await tapField(utils, 100, 100);
    await fireEvent.press(utils.getByLabelText('Single'));
    await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

    await act(async () => {
      const cb = callbacks();
      cb.onError(new FriendlyError('Pitch limit reached. Make a pitching change before the next batter.'));
      cb.onSettled();
    });

    expect(
      utils.getByText('Pitch limit reached. Make a pitching change before the next batter.')
    ).toBeTruthy();
    await fireEvent.press(utils.getByLabelText('Confirm at-bat'));
    expect(mutate).toHaveBeenCalledTimes(2);
    expect(mockDismissTo).not.toHaveBeenCalled();
  });

  it('sends the version the draft began from', async () => {
    setup();
    const utils = await render(<InPlayScreen />);
    await tapField(utils, 100, 100);
    await fireEvent.press(utils.getByLabelText('Single'));
    await fireEvent.press(utils.getByLabelText('Confirm at-bat'));

    expect(sentVersion()).toBe(5);
  });

  it('never shows raw server text for an unmapped failure', async () => {
    setup();
    const utils = await render(<InPlayScreen />);
    await tapField(utils, 100, 100);
    await fireEvent.press(utils.getByLabelText('Single'));
    await fireEvent.press(utils.getByLabelText('Confirm at-bat'));
    await act(async () => {
      callbacks().onError(new Error('FetchError: boom'));
      callbacks().onSettled();
    });

    expect(utils.queryByText(/boom/)).toBeNull();
    expect(
      utils.getByText("Couldn't reach the server. Check the count before trying again.")
    ).toBeTruthy();
  });

  describe('after a failed write', () => {
    async function failedSend() {
      setup();
      const utils = await render(<InPlayScreen />);
      await tapField(utils, FIELD_VIEW.width * 0.25, FIELD_VIEW.height * 0.5);
      await fireEvent.press(utils.getByLabelText('Single'));
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));
      await act(async () => {
        callbacks().onError(new Error('FetchError: Network request failed'));
        callbacks().onSettled();
      });
      return utils;
    }

    it('keeps the draft after a failed write that did not commit', async () => {
      const utils = await failedSend();
      // The refetch brought back the same version: nothing was recorded.
      await utils.rerender(<InPlayScreen />);

      expect(isSelected(utils.getByLabelText('Single'))).toBe(true);
      expect(utils.queryByText(/changed while it was being sent/)).toBeNull();
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));
      expect(mutate).toHaveBeenCalledTimes(2);
      expect(mutate.mock.calls[1][0].expectedVersion).toBe(5);
    });

    it('committed write is explained, not re-sent', async () => {
      const utils = await failedSend();
      // The refetch shows a newer version: the at-bat may already be recorded.
      mocked.state.mockReturnValue({
        isPending: false,
        isError: false,
        data: { ...LIVE, version: 6, balls: 0, strikes: 0, pa_open: false, pitch_number_in_pa: 0 },
      });
      await utils.rerender(<InPlayScreen />);

      expect(
        utils.getByText('This at-bat changed while it was being sent. It may already be recorded.')
      ).toBeTruthy();
      expect(utils.queryByLabelText('Confirm at-bat')).toBeNull();
      expect(mutate).toHaveBeenCalledTimes(1);

      await fireEvent.press(utils.getByLabelText('Back to game'));
      expect(mockDismissTo).toHaveBeenCalledWith('/game/g1');
      expect(mutate).toHaveBeenCalledTimes(1);
    });

    it('a new attempt clears the failure, so a later change by another device is not called a committed write', async () => {
      const utils = await failedSend();
      // The scorer sends the draft again, then another device moves the game before this answer comes back.
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));
      expect(mutate).toHaveBeenCalledTimes(2);
      mocked.state.mockReturnValue({
        isPending: false,
        isError: false,
        data: { ...LIVE, version: 6 },
      });
      await utils.rerender(<InPlayScreen />);

      expect(utils.queryByText(/changed while it was being sent/)).toBeNull();
      expect(utils.getByLabelText('Confirm at-bat')).toBeTruthy();
      expect(isSelected(utils.getByLabelText('Single'))).toBe(true);
    });

    it('editing the draft after a failed send also starts a new attempt', async () => {
      const utils = await failedSend();
      await fireEvent.press(utils.getByLabelText('Double'));
      mocked.state.mockReturnValue({
        isPending: false,
        isError: false,
        data: { ...LIVE, version: 6 },
      });
      await utils.rerender(<InPlayScreen />);

      expect(utils.queryByText(/changed while it was being sent/)).toBeNull();
      expect(utils.getByLabelText('Confirm at-bat')).toBeTruthy();
    });

    it('a send that fails again after a new attempt is explained again once the game has moved', async () => {
      const utils = await failedSend();
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));
      mocked.state.mockReturnValue({
        isPending: false,
        isError: false,
        data: { ...LIVE, version: 6 },
      });
      await act(async () => {
        (mutate.mock.calls[1][1] as Callbacks).onError(new Error('FetchError: Network request failed'));
        (mutate.mock.calls[1][1] as Callbacks).onSettled();
      });
      await utils.rerender(<InPlayScreen />);

      expect(
        utils.getByText('This at-bat changed while it was being sent. It may already be recorded.')
      ).toBeTruthy();
    });

    it('Start over gives a fresh draft that begins from the newer version', async () => {
      const utils = await failedSend();
      mocked.state.mockReturnValue({
        isPending: false,
        isError: false,
        data: { ...LIVE, version: 6 },
      });
      await utils.rerender(<InPlayScreen />);

      await fireEvent.press(utils.getByLabelText('Start over'));

      expect(utils.getByLabelText('Confirm at-bat')).toBeTruthy();
      expect(isSelected(utils.getByLabelText('Single'))).toBe(false);
      await tapField(utils, 100, 100);
      await fireEvent.press(utils.getByLabelText('Double'));
      await fireEvent.press(utils.getByLabelText('Confirm at-bat'));
      expect(mutate).toHaveBeenCalledTimes(2);
      expect(mutate.mock.calls[1][0].expectedVersion).toBe(6);
    });
  });

  it('explains a game that is not in progress and offers a way back', async () => {
    setup({ status: 'final', batter: null, inning: null, half: null });
    const { getByText, getByLabelText, queryByLabelText } = await render(<InPlayScreen />);

    expect(getByText('Nothing to score')).toBeTruthy();
    expect(queryByLabelText('Single')).toBeNull();
    await fireEvent.press(getByLabelText('Back to game'));
    expect(mockDismissTo).toHaveBeenCalledWith('/game/g1');
  });

  it('shows the error with a retry when loading fails', async () => {
    setup();
    const refetch = jest.fn();
    mocked.state.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the game. boom'),
      refetch,
    });
    const { getByText, getByLabelText, queryByText } = await render(<InPlayScreen />);

    // Plain words, never the query's own text.
    expect(queryByText(/boom/)).toBeNull();
    expect(getByText("Couldn't load the game. Check your connection and try again.")).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });

  it('never shows a parse failure of the game state', async () => {
    setup();
    mocked.state.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Invalid game state: missing "version".'),
      refetch: jest.fn(),
    });
    const { getByText, queryByText } = await render(<InPlayScreen />);

    expect(queryByText(/Invalid game state/)).toBeNull();
    expect(getByText("Couldn't load the game. Check your connection and try again.")).toBeTruthy();
  });
});

describe('InPlayScreen role gate', () => {
  it.each(['viewer'] as const)(
    'shows a read-only message and a back button, not the form, to a %s',
    async (persona) => {
      setup({}, false, persona);
      const { getByText, getByLabelText, queryByLabelText } = await render(<InPlayScreen />);

      expect(getByText("You can't score this game")).toBeTruthy();
      expect(getByLabelText('View only')).toBeTruthy();
      expect(queryByLabelText('Single')).toBeNull();
      expect(mocked.state).not.toHaveBeenCalled();

      await fireEvent.press(getByLabelText('Back to game'));
      expect(mockBack).toHaveBeenCalledTimes(1);
      expect(mutate).not.toHaveBeenCalled();
    }
  );

  it('replaces the route with the overview when there is no history', async () => {
    mockCanGoBack = false;
    setup({}, false, 'viewer');
    const { getByLabelText } = await render(<InPlayScreen />);

    await fireEvent.press(getByLabelText('Back to game'));
    expect(mockReplace).toHaveBeenCalledWith('/game/g1');
  });

  it.each(['owner', 'originalOwner', 'scorer'] as const)(
    'shows the form to a %s',
    async (persona) => {
      setup({}, false, persona);
      const { getByLabelText, queryByText } = await render(<InPlayScreen />);

      expect(getByLabelText('Single')).toBeTruthy();
      expect(queryByText("You can't score this game")).toBeNull();
    }
  );
});
