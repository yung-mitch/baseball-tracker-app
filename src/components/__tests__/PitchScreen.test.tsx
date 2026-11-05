import { act, fireEvent, render } from '@testing-library/react-native';

import PitchScreen, { RESULT_BANNER_MS } from '@/app/game/[id]/pitch';
import { ZONE_LABEL, ZONE_RECT } from '@/components/StrikeZone';
import { confirmDestructive } from '@/lib/confirm';
import {
  useEndGame,
  useGameState,
  useGameTeams,
  usePlayerMap,
  useRecordFreeBase,
  useRecordPitch,
  useUndoLast,
} from '@/lib/game-api';
import type { GameState } from '@/lib/game-state';
import { useLeague } from '@/lib/league-context';
import { FriendlyError } from '@/lib/friendly-error';
import { ScoringTimeoutError, scoringErrorMessage, STALE_STATE_MESSAGE } from '@/lib/scoring-errors';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
const mockDismissTo = jest.fn();
const mockReset = jest.fn();
// The game stack under the pitch screen: the overview, unless a test opens the pitch screen alone.
let mockOverviewBelow = true;

jest.mock('expo-router', () => ({
  // The header's title (the batter) and right button (Undo) render, so tests can reach them.
  Stack: {
    Screen: ({ options }: { options?: { headerTitle?: () => React.ReactNode; headerRight?: () => React.ReactNode } }) => (
      <>
        {options?.headerTitle ? options.headerTitle() : null}
        {options?.headerRight ? options.headerRight() : null}
      </>
    ),
  },
  useLocalSearchParams: () => ({ id: 'g1' }),
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
    replace: mockReplace,
    canGoBack: () => mockCanGoBack,
    dismissTo: mockDismissTo,
  }),
  useNavigation: () => ({
    getState: () =>
      mockOverviewBelow
        ? { index: 1, routes: [{ name: 'index' }, { name: 'pitch' }] }
        : { index: 0, routes: [{ name: 'pitch' }] },
    reset: mockReset,
  }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn(), confirmAction: jest.fn() }));
jest.mock('@/lib/game-api', () => ({
  useEndGame: jest.fn(),
  useGameState: jest.fn(),
  useGameTeams: jest.fn(),
  usePlayerMap: jest.fn(),
  useRecordPitch: jest.fn(),
  useRecordFreeBase: jest.fn(),
  useUndoLast: jest.fn(),
}));

const mocked = {
  state: useGameState as jest.Mock,
  teams: useGameTeams as jest.Mock,
  players: usePlayerMap as jest.Mock,
  pitch: useRecordPitch as jest.Mock,
  freeBase: useRecordFreeBase as jest.Mock,
  undo: useUndoLast as jest.Mock,
  endGame: useEndGame as jest.Mock,
  confirm: confirmDestructive as jest.Mock,
};

const LIVE: GameState = {
  status: 'in_progress',
  inning: 3,
  half: 'top',
  outs: 1,
  balls: 3,
  strikes: 2,
  fouls: 1,
  score: { home: 0, away: 0 },
  linescore: [],
  runners: { first: null, second: null, third: null },
  batting_team_id: 'away',
  fielding_team_id: 'home',
  batter: { player_id: 'a-4', batting_order: 4 },
  on_deck: { player_id: 'a-5', batting_order: 5 },
  in_hole: null,
  pa_open: true,
  pitch_number_in_pa: 6,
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

const pitchMutate = jest.fn();
const freeBaseMutate = jest.fn();
const undoMutate = jest.fn();
const endMutate = jest.fn();

function setup(
  state: Partial<GameState> = {},
  pending: Partial<Record<'pitch' | 'freeBase' | 'undo', boolean>> = {},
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
  mocked.endGame.mockReturnValue({ mutate: endMutate, isPending: false, isError: false, error: null });
  mocked.state.mockReturnValue({ isPending: false, isError: false, data: { ...LIVE, ...state } });
  mocked.players.mockReturnValue({
    isPending: false,
    isError: false,
    data: new Map([['a-4', { name: 'Ann Ace', jersey: '4' }]]),
  });
  mocked.pitch.mockReturnValue({ mutate: pitchMutate, isPending: !!pending.pitch });
  mocked.freeBase.mockReturnValue({ mutate: freeBaseMutate, isPending: !!pending.freeBase });
  mocked.undo.mockReturnValue({ mutate: undoMutate, isPending: !!pending.undo });
}

const callbacksOf = (m: jest.Mock) => m.mock.calls[0][1] as Callbacks;
/** A tap at a zone-relative point (0..1 inside the strike zone), in the control's drawing units. */
const tap = (zoneX: number, zoneY: number) => ({
  nativeEvent: {
    locationX: ZONE_RECT.x + zoneX * ZONE_RECT.width,
    locationY: ZONE_RECT.y + zoneY * ZONE_RECT.height,
  },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack = true;
  mockOverviewBelow = true;
});

describe('PitchScreen', () => {
  it('shows the batter, the count and the outs', async () => {
    setup();
    const { getByText, getByLabelText } = await render(<PitchScreen />);

    expect(getByLabelText('At bat: 4, Ann Ace, jersey 4')).toBeTruthy();
    expect(getByText('#4 Ann Ace')).toBeTruthy();
    expect(getByLabelText('Count: 3 balls, 2 strikes, 1 foul')).toBeTruthy();
    expect(getByLabelText('1 out')).toBeTruthy();
  });

  it('records exactly one pitch when Ball is pressed twice in the same tick', async () => {
    setup();
    const { getByLabelText } = await render(<PitchScreen />);
    const ball = getByLabelText('Ball');

    // Both presses run before React re-renders, as with a fast double tap. Pressable's
    // host click handler is called directly because fireEvent.press is asynchronous.
    const click = { stopPropagation: () => {}, nativeEvent: {} };
    await act(async () => {
      ball.props.onClick(click);
      ball.props.onClick(click);
    });

    expect(pitchMutate).toHaveBeenCalledTimes(1);
  });

  it('sends null location when none was marked', async () => {
    setup();
    const { getByLabelText } = await render(<PitchScreen />);

    await fireEvent.press(getByLabelText('Foul'));

    expect(pitchMutate).toHaveBeenCalledWith(
      { outcome: 'foul', zone: null, expectedVersion: 9 },
      expect.any(Object)
    );
  });

  it('commits the marked location with the outcome, then clears the marker', async () => {
    setup({ balls: 0, strikes: 0 });
    const { getByLabelText } = await render(<PitchScreen />);

    // (130, 115) is the centre of the zone; (235, 115) is just outside it on the right.
    await fireEvent.press(getByLabelText(ZONE_LABEL), tap(1.2, 0.5));
    expect(getByLabelText(ZONE_LABEL).props.accessibilityValue).toEqual({
      text: 'Marked outside the strike zone, right',
    });
    await fireEvent.press(getByLabelText('Called strike'));

    const [vars] = pitchMutate.mock.calls[0] as [
      { outcome: string; zone: { zone_x: number; zone_y: number } },
    ];
    expect(vars.outcome).toBe('called_strike');
    expect(vars.zone.zone_x).toBeCloseTo(1.2, 10);
    expect(vars.zone.zone_y).toBeCloseTo(0.5, 10);

    await act(async () => callbacksOf(pitchMutate).onSuccess({ ...LIVE, balls: 0, strikes: 1 }));
    expect(getByLabelText(ZONE_LABEL).props.accessibilityValue).toEqual({
      text: 'No location marked',
    });
  });

  it('disables every action while a request is in flight', async () => {
    setup({}, { pitch: true });
    const { getByLabelText } = await render(<PitchScreen />);

    for (const label of [
      'Ball',
      'Called strike',
      'Swinging strike',
      'Foul',
      'In play',
      'Undo',
      'Hit by pitch',
      'Intentional walk',
      'Foul tip',
      'Runners',
    ]) {
      expect(getByLabelText(label).props.accessibilityState).toEqual(
        expect.objectContaining({ disabled: true })
      );
    }
    await fireEvent.press(getByLabelText('Ball'));
    expect(pitchMutate).not.toHaveBeenCalled();
  });

  describe('when the at-bat ends', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('names a walk on ball four, then stays for the next batter', async () => {
      setup({ strikes: 0 });
      mocked.players.mockReturnValue({
        isPending: false,
        isError: false,
        data: new Map([
          ['a-4', { name: 'Ann Ace', jersey: '4' }],
          ['a-5', { name: 'Bea Bat', jersey: '5' }],
        ]),
      });
      const utils = await render(<PitchScreen />);

      await fireEvent.press(utils.getByLabelText('Ball'));
      const AFTER = {
        ...LIVE,
        version: 10,
        strikes: 0,
        balls: 0,
        pa_open: false,
        runners: { first: 'a-4', second: null, third: null },
        batter: { player_id: 'a-5', batting_order: 5 },
      };
      await act(async () => callbacksOf(pitchMutate).onSuccess(AFTER));
      await act(async () => callbacksOf(pitchMutate).onSettled());

      expect(utils.getByTestId('result-banner')).toHaveTextContent('Walk');
      // Nothing can be pressed while the banner is up, so a double tap cannot hit the next batter.
      expect(utils.getByLabelText('Ball').props.accessibilityState).toEqual(
        expect.objectContaining({ disabled: true })
      );
      await fireEvent.press(utils.getByLabelText('Ball'));
      expect(pitchMutate).toHaveBeenCalledTimes(1);

      // The cache holds the new state by now.
      mocked.state.mockReturnValue({ isPending: false, isError: false, data: AFTER });
      await act(async () => jest.advanceTimersByTime(RESULT_BANNER_MS));
      await utils.rerender(<PitchScreen />);

      expect(utils.queryByTestId('result-banner')).toBeNull();
      expect(mockDismissTo).not.toHaveBeenCalled();
      expect(mockBack).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
      expect(mockReset).not.toHaveBeenCalled();
      expect(utils.getByText('#5 Bea Bat')).toBeTruthy();
      expect(utils.getByLabelText('Ball').props.accessibilityState).toEqual(
        expect.objectContaining({ disabled: false })
      );
      await fireEvent.press(utils.getByLabelText('Ball'));
      expect(pitchMutate).toHaveBeenCalledTimes(2);
      expect(pitchMutate.mock.calls[1][0].expectedVersion).toBe(10);
    });

    it('returns to the overview after a strikeout that retires the side', async () => {
      setup({ balls: 0, strikes: 2, outs: 2 });
      const { getByLabelText, getByTestId } = await render(<PitchScreen />);

      await fireEvent.press(getByLabelText('Called strike'));
      await act(async () =>
        callbacksOf(pitchMutate).onSuccess({
          ...LIVE,
          half: 'bottom',
          outs: 0,
          balls: 0,
          strikes: 0,
          pa_open: false,
        })
      );

      expect(getByTestId('result-banner')).toHaveTextContent(/Side retired/);
      expect(mockDismissTo).not.toHaveBeenCalled();
      await act(async () => jest.advanceTimersByTime(RESULT_BANNER_MS));
      // Popped to the overview below; the router's canGoBack (which counts tab history) is not asked.
      expect(mockDismissTo).toHaveBeenCalledTimes(1);
      expect(mockDismissTo).toHaveBeenCalledWith('/game/g1');
      expect(mockBack).not.toHaveBeenCalled();
    });

    it('returns to the overview when the at-bat leaves an end of game suggested (walk-off)', async () => {
      setup({ strikes: 0 });
      const { getByLabelText } = await render(<PitchScreen />);

      await fireEvent.press(getByLabelText('Ball'));
      await act(async () =>
        callbacksOf(pitchMutate).onSuccess({
          ...LIVE,
          balls: 0,
          strikes: 0,
          pa_open: false,
          end_reason: 'regulation',
          score: { home: 4, away: 3 },
        })
      );
      await act(async () => jest.advanceTimersByTime(RESULT_BANNER_MS));

      expect(mockDismissTo).toHaveBeenCalledWith('/game/g1');
    });

    it('opens the results when the pitch ended the game', async () => {
      setup({ strikes: 0 });
      const { getByLabelText } = await render(<PitchScreen />);

      await fireEvent.press(getByLabelText('Ball'));
      await act(async () =>
        callbacksOf(pitchMutate).onSuccess({
          ...LIVE,
          status: 'final',
          inning: null,
          half: null,
          batter: null,
          pa_open: false,
        })
      );
      await act(async () => jest.advanceTimersByTime(RESULT_BANNER_MS));

      expect(mockReplace).toHaveBeenCalledWith('/game/g1/results?ended=1');
      expect(mockDismissTo).not.toHaveBeenCalled();
    });

    it('names a strikeout with the new out count', async () => {
      setup({ balls: 0, strikes: 2, outs: 0 });
      const { getByLabelText, getByText } = await render(<PitchScreen />);

      await fireEvent.press(getByLabelText('Swinging strike'));
      await act(async () =>
        callbacksOf(pitchMutate).onSuccess({
          ...LIVE,
          balls: 0,
          strikes: 0,
          outs: 1,
          pa_open: false,
        })
      );

      expect(getByText('Strikeout. Out 1.')).toBeTruthy();
    });

    it('does not call a foul with two strikes a strikeout, and stays on the screen', async () => {
      setup({ balls: 0, strikes: 2 });
      const { getByLabelText, queryByText } = await render(<PitchScreen />);

      await fireEvent.press(getByLabelText('Foul'));
      await act(async () => callbacksOf(pitchMutate).onSuccess({ ...LIVE, balls: 0, strikes: 2 }));
      await act(async () => jest.advanceTimersByTime(RESULT_BANNER_MS * 2));

      expect(queryByText(/Strikeout/)).toBeNull();
      expect(mockDismissTo).not.toHaveBeenCalled();
    });

    it('says the side was retired when the half inning changes', async () => {
      setup({ balls: 0, strikes: 2, outs: 2 });
      const { getByLabelText, getByText } = await render(<PitchScreen />);

      await fireEvent.press(getByLabelText('Called strike'));
      await act(async () =>
        callbacksOf(pitchMutate).onSuccess({
          ...LIVE,
          inning: 3,
          half: 'bottom',
          outs: 0,
          balls: 0,
          strikes: 0,
          pa_open: false,
        })
      );

      expect(getByText('Strikeout. Side retired. Bottom 3rd.')).toBeTruthy();
    });

    it('opens the overview in the game stack when it is not below (a deep link), even with tab history', async () => {
      mockOverviewBelow = false;
      // The router would say yes: it counts tab history. Back from here would leave the game.
      mockCanGoBack = true;
      setup({ strikes: 0 });
      const { getByLabelText } = await render(<PitchScreen />);

      await fireEvent.press(getByLabelText('Ball'));
      await act(async () =>
        callbacksOf(pitchMutate).onSuccess({ ...LIVE, half: 'bottom', balls: 0, pa_open: false })
      );
      await act(async () => jest.advanceTimersByTime(RESULT_BANNER_MS));

      expect(mockBack).not.toHaveBeenCalled();
      expect(mockDismissTo).not.toHaveBeenCalled();
      expect(mockReset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'index', params: { id: 'g1' } }] });
    });
  });

  it('shows the error and allows another try', async () => {
    setup();
    const { getByLabelText, getByText } = await render(<PitchScreen />);

    await fireEvent.press(getByLabelText('Ball'));
    await act(async () => {
      const cb = callbacksOf(pitchMutate);
      cb.onError(new Error('FetchError: boom'));
      cb.onSettled();
    });

    expect(
      getByText("Couldn't reach the server. Check the count before trying again.")
    ).toBeTruthy();
    await fireEvent.press(getByLabelText('Ball'));
    expect(pitchMutate).toHaveBeenCalledTimes(2);
  });

  it('explains a timed-out write without repeating the hint', async () => {
    setup();
    const { getByLabelText, getByText } = await render(<PitchScreen />);

    await fireEvent.press(getByLabelText('Undo'));
    await act(async () => {
      const cb = callbacksOf(undoMutate);
      cb.onError(new ScoringTimeoutError());
      cb.onSettled();
    });

    expect(getByText('That took too long. Check the count before trying again.')).toBeTruthy();
  });

  it('explains a stale write (40001) in plain words, and allows another try', async () => {
    setup();
    const { getByLabelText, getByText, queryByText } = await render(<PitchScreen />);

    await fireEvent.press(getByLabelText('Ball'));
    await act(async () => {
      const cb = callbacksOf(pitchMutate);
      // What useRecordPitch rejects with when record_pitch answers 40001.
      cb.onError(new FriendlyError(scoringErrorMessage({ code: '40001', message: 'game state changed' })));
      cb.onSettled();
    });

    expect(getByText(STALE_STATE_MESSAGE)).toBeTruthy();
    expect(queryByText(/game state changed/)).toBeNull();
    await fireEvent.press(getByLabelText('Ball'));
    expect(pitchMutate).toHaveBeenCalledTimes(2);
  });

  it('keeps the scoring controls, the marker and the count when a background refetch fails', async () => {
    setup({ balls: 1, strikes: 0 });
    const refetch = jest.fn();
    mocked.state.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the game. offline'),
      data: { ...LIVE, balls: 1, strikes: 0 },
      refetch,
    });
    const { getByLabelText, getByText, queryByText } = await render(<PitchScreen />);

    expect(getByText("Couldn't refresh the game. Showing the last known state.")).toBeTruthy();
    expect(queryByText('Could not load the game. offline')).toBeNull();
    expect(getByLabelText('Count: 1 ball, 0 strikes, 1 foul')).toBeTruthy();
    for (const label of ['Ball', 'Called strike', 'In play', 'Undo', 'Intentional walk']) {
      expect(getByLabelText(label).props.accessibilityState).toEqual(
        expect.objectContaining({ disabled: false })
      );
    }

    await fireEvent.press(getByLabelText('Retry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('does not carry the strike-zone mark to the next batter after an in-play return', async () => {
    setup({ balls: 0, strikes: 0 });
    const utils = await render(<PitchScreen />);

    await fireEvent.press(utils.getByLabelText(ZONE_LABEL), tap(0.5, 0.5));
    await fireEvent.press(utils.getByLabelText('In play'));
    expect(mockPush).toHaveBeenCalledTimes(1);

    // The at-bat was recorded on the in-play screen; the pitch screen beneath shows the next batter.
    const NEXT = { ...LIVE, version: 10, balls: 0, strikes: 0, batter: { player_id: 'a-5', batting_order: 5 } };
    mocked.state.mockReturnValue({ isPending: false, isError: false, data: NEXT });
    await act(async () => {
      await utils.rerender(<PitchScreen />);
    });

    expect(utils.getByLabelText(ZONE_LABEL).props.accessibilityValue).toEqual({
      text: 'No location marked',
    });
    await fireEvent.press(utils.getByLabelText('Ball'));
    expect(pitchMutate).toHaveBeenCalledWith(
      { outcome: 'ball', zone: null, expectedVersion: 10 },
      expect.any(Object)
    );
  });

  it('keeps the mark while the same batter goes on (a foul)', async () => {
    setup({ balls: 0, strikes: 0 });
    const utils = await render(<PitchScreen />);

    await fireEvent.press(utils.getByLabelText(ZONE_LABEL), tap(0.5, 0.5));
    mocked.state.mockReturnValue({ isPending: false, isError: false, data: { ...LIVE, balls: 0, strikes: 0, version: 10 } });
    await act(async () => {
      await utils.rerender(<PitchScreen />);
    });

    expect(utils.getByLabelText(ZONE_LABEL).props.accessibilityValue).not.toEqual({
      text: 'No location marked',
    });
  });

  it('routes In play with the marked zone as string params and writes nothing', async () => {
    setup();
    const { getByLabelText } = await render(<PitchScreen />);

    await fireEvent.press(getByLabelText(ZONE_LABEL), tap(0.5, 0.5));
    await fireEvent.press(getByLabelText('In play'));

    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/game/[id]/in-play',
      params: { id: 'g1', zone_x: '0.5', zone_y: '0.5' },
    });
    expect(pitchMutate).not.toHaveBeenCalled();
  });

  it('omits the zone params from In play when no location was chosen', async () => {
    setup();
    const { getByLabelText } = await render(<PitchScreen />);

    await fireEvent.press(getByLabelText('In play'));

    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/game/[id]/in-play',
      params: { id: 'g1' },
    });
  });

  it('Intentional walk is sent without a zone; Hit by pitch carries the zone', async () => {
    setup();
    const { getByLabelText } = await render(<PitchScreen />);

    await fireEvent.press(getByLabelText(ZONE_LABEL), tap(0.5, 0.5));
    await fireEvent.press(getByLabelText('Intentional walk'));
    expect(freeBaseMutate).toHaveBeenLastCalledWith(
      { kind: 'intentional_walk', zone: null, expectedVersion: 9 },
      expect.any(Object)
    );
    await act(async () => {
      callbacksOf(freeBaseMutate).onSettled();
    });

    await fireEvent.press(getByLabelText('Hit by pitch'));
    expect(freeBaseMutate).toHaveBeenLastCalledWith(
      { kind: 'hbp', zone: { zone_x: 0.5, zone_y: 0.5 }, expectedVersion: 9 },
      expect.any(Object)
    );
  });

  it('Undo calls undo_last', async () => {
    setup();
    const { getByLabelText } = await render(<PitchScreen />);

    await fireEvent.press(getByLabelText('Undo'));

    expect(undoMutate).toHaveBeenCalledTimes(1);
    expect(undoMutate).toHaveBeenCalledWith({ expectedVersion: 9 }, expect.any(Object));
  });

  describe('Foul tip', () => {
    it('sends foul_tip with the marked zone', async () => {
      setup({ strikes: 1 });
      const { getByLabelText } = await render(<PitchScreen />);
      await fireEvent.press(getByLabelText(ZONE_LABEL), tap(0.5, 0.5));
      await fireEvent.press(getByLabelText('Foul tip'));

      expect(pitchMutate).toHaveBeenCalledTimes(1);
      expect(pitchMutate.mock.calls[0][0]).toEqual({
        outcome: 'foul_tip',
        zone: expect.any(Object),
        expectedVersion: 9,
      });
    });

    it('is a strike: with two strikes the banner says Strikeout', async () => {
      setup();
      const { getByLabelText, getByText } = await render(<PitchScreen />);
      await fireEvent.press(getByLabelText('Foul tip'));
      await act(async () => {
        callbacksOf(pitchMutate).onSuccess({
          ...LIVE,
          version: 10,
          outs: 2,
          pa_open: false,
          balls: 0,
          strikes: 0,
          fouls: 0,
          pitch_number_in_pa: 0,
        });
      });

      expect(getByText('Strikeout. Out 2.')).toBeTruthy();
    });
  });

  describe('Runners', () => {
    it('is disabled with the bases empty, and opens nothing', async () => {
      setup();
      const { getByLabelText } = await render(<PitchScreen />);

      expect(getByLabelText('Runners').props.accessibilityState).toEqual(
        expect.objectContaining({ disabled: true })
      );
      await fireEvent.press(getByLabelText('Runners'));
      expect(mockPush).not.toHaveBeenCalled();
    });

    it.each([
      { first: 'r1', second: null, third: null },
      { first: null, second: 'r2', third: null },
      { first: null, second: null, third: 'r3' },
    ])('opens the runner sheet with a runner on base (%j)', async (runners) => {
      setup({ runners });
      const { getByLabelText } = await render(<PitchScreen />);

      expect(getByLabelText('Runners').props.accessibilityState).toEqual(
        expect.objectContaining({ disabled: false })
      );
      await fireEvent.press(getByLabelText('Runners'));

      expect(mockPush).toHaveBeenCalledWith({ pathname: '/game/[id]/runners', params: { id: 'g1' } });
      expect(pitchMutate).not.toHaveBeenCalled();
    });
  });

  it('undo after a runner event shows the restored count', async () => {
    // Top 3rd, two out, Ann Ace at 1-2 with a runner on first. The runner is caught stealing for the
    // third out: the at-bat is closed unfinished and the other team comes to bat with a fresh count.
    const BEFORE: Partial<GameState> = {
      outs: 2,
      balls: 1,
      strikes: 2,
      fouls: 0,
      pitch_number_in_pa: 3,
      runners: { first: 'r1', second: null, third: null },
    };
    const AFTER_THIRD_OUT: Partial<GameState> = {
      version: 10,
      inning: 3,
      half: 'bottom',
      outs: 0,
      balls: 0,
      strikes: 0,
      fouls: 0,
      pitch_number_in_pa: 0,
      runners: { first: null, second: null, third: null },
      batting_team_id: 'home',
      fielding_team_id: 'away',
      batter: { player_id: 'h-1', batting_order: 1 },
    };
    setup(AFTER_THIRD_OUT);
    mocked.players.mockReturnValue({
      isPending: false,
      isError: false,
      data: new Map([
        ['a-4', { name: 'Ann Ace', jersey: '4' }],
        ['h-1', { name: 'Hal Home', jersey: null }],
      ]),
    });
    const utils = await render(<PitchScreen />);
    expect(utils.getByLabelText('Count: 0 balls, 0 strikes, 0 fouls')).toBeTruthy();
    expect(utils.getByLabelText('At bat: 1, Hal Home')).toBeTruthy();

    await fireEvent.press(utils.getByLabelText('Undo'));
    expect(undoMutate).toHaveBeenCalledWith({ expectedVersion: 10 }, expect.any(Object));

    // The undo brings back the closed at-bat with its count, and the runner.
    const RESTORED = { ...LIVE, ...BEFORE, version: 11 };
    mocked.state.mockReturnValue({ isPending: false, isError: false, data: RESTORED });
    await act(async () => {
      callbacksOf(undoMutate).onSuccess(RESTORED);
      callbacksOf(undoMutate).onSettled();
    });
    await utils.rerender(<PitchScreen />);

    expect(utils.getByLabelText('Count: 1 ball, 2 strikes, 0 fouls')).toBeTruthy();
    expect(utils.getByLabelText('At bat: 4, Ann Ace, jersey 4')).toBeTruthy();
    expect(utils.getByLabelText('2 outs')).toBeTruthy();
    // No result banner: an undo is not a result, and the next tap is sent against the restored version.
    expect(utils.queryByTestId('result-banner')).toBeNull();
    await fireEvent.press(utils.getByLabelText('Ball'));
    expect(pitchMutate.mock.calls[0][0].expectedVersion).toBe(11);
  });

  it('explains a game that is not in progress and offers a way back', async () => {
    setup({ status: 'final', batter: null, inning: null, half: null });
    const { getByText, getByLabelText, queryByLabelText } = await render(<PitchScreen />);

    expect(getByText('Nothing to score')).toBeTruthy();
    expect(queryByLabelText('Ball')).toBeNull();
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
    const { getByText, getByLabelText, queryByText } = await render(<PitchScreen />);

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
    const { getByText, queryByText } = await render(<PitchScreen />);

    expect(queryByText(/Invalid game state/)).toBeNull();
    expect(getByText("Couldn't load the game. Check your connection and try again.")).toBeTruthy();
  });
});

describe('PitchScreen role gate', () => {
  it.each(['viewer'] as const)(
    'shows a read-only message and a back button, not the controls, to a %s',
    async (persona) => {
      setup({}, {}, persona);
      const { getByText, getByLabelText, queryByLabelText } = await render(<PitchScreen />);

      expect(getByText("You can't score this game")).toBeTruthy();
      expect(getByLabelText('View only')).toBeTruthy();
      expect(queryByLabelText('Ball')).toBeNull();
      expect(queryByLabelText('In play')).toBeNull();
      expect(queryByLabelText('Undo')).toBeNull();
      // Without scoring rights the scoring state is never even requested.
      expect(mocked.state).not.toHaveBeenCalled();
      await fireEvent.press(getByLabelText('Back to game'));
      expect(mockBack).toHaveBeenCalledTimes(1);
      expect(pitchMutate).not.toHaveBeenCalled();
    }
  );

  it('goes to the game overview when there is no history to go back to', async () => {
    mockCanGoBack = false;
    setup({}, {}, 'viewer');
    const { getByLabelText } = await render(<PitchScreen />);

    await fireEvent.press(getByLabelText('Back to game'));
    expect(mockReplace).toHaveBeenCalledWith('/game/g1');
  });

  it.each(['owner', 'originalOwner', 'scorer'] as const)(
    'shows the controls to a %s',
    async (persona) => {
      setup({}, {}, persona);
      const { getByLabelText, queryByText } = await render(<PitchScreen />);

      expect(getByLabelText('Ball')).toBeTruthy();
      expect(getByLabelText('In play')).toBeTruthy();
      expect(queryByText("You can't score this game")).toBeNull();
    }
  );

  it('shows only a spinner while the game is still loading', async () => {
    setup({}, {}, 'viewer');
    mocked.teams.mockReturnValue({ isPending: true, isError: false, data: undefined });
    const { getByLabelText, queryByLabelText } = await render(<PitchScreen />);

    expect(getByLabelText('Loading')).toBeTruthy();
    expect(queryByLabelText('Ball')).toBeNull();
  });

  it('offers a retry when the game cannot be loaded', async () => {
    setup({}, {}, 'owner');
    const refetch = jest.fn();
    mocked.teams.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the teams. offline'),
      data: undefined,
      refetch,
    });
    const { getByText, getByLabelText, queryByText } = await render(<PitchScreen />);

    expect(queryByText(/offline/)).toBeNull();
    expect(getByText("Couldn't load the game. Check your connection and try again.")).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the controls when a background refetch of the game fails', async () => {
    setup({}, {}, 'owner');
    mocked.teams.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the teams. offline'),
      refetch: jest.fn(),
      data: {
        leagueId: 'L',
        homeTeamId: 'home',
        awayTeamId: 'away',
        homeName: 'Bears',
        awayName: 'Tigers',
      },
    });
    const { getByLabelText, queryByText } = await render(<PitchScreen />);

    expect(getByLabelText('Ball')).toBeTruthy();
    expect(queryByText('Could not load the teams. offline')).toBeNull();
  });

  it('still hides the controls from a viewer when a background refetch fails', async () => {
    setup({}, {}, 'viewer');
    mocked.teams.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('offline'),
      refetch: jest.fn(),
      data: {
        leagueId: 'L',
        homeTeamId: 'home',
        awayTeamId: 'away',
        homeName: 'Bears',
        awayName: 'Tigers',
      },
    });
    const { getByText, queryByLabelText } = await render(<PitchScreen />);

    expect(getByText("You can't score this game")).toBeTruthy();
    expect(queryByLabelText('Ball')).toBeNull();
  });

  it('hides the controls while there is no active league yet', async () => {
    setup({}, {}, 'owner');
    (useLeague as jest.Mock).mockReturnValue({
      ...leagueContext('owner'),
      activeLeague: null,
      memberships: [],
    });
    const { getByText, queryByLabelText } = await render(<PitchScreen />);

    expect(getByText("You can't score this game")).toBeTruthy();
    expect(queryByLabelText('Ball')).toBeNull();
  });

  it.each(['owner', 'originalOwner', 'scorer'] as const)(
    'gives a %s of the active league no controls on a game of another league',
    async (persona) => {
      setup({}, {}, persona);
      mocked.teams.mockReturnValue({
        isPending: false,
        isError: false,
        data: {
          leagueId: 'other-league',
          homeTeamId: 'home',
          awayTeamId: 'away',
          homeName: 'Bears',
          awayName: 'Tigers',
        },
      });
      const { getByText, queryByLabelText } = await render(<PitchScreen />);

      expect(getByText('This game belongs to another league')).toBeTruthy();
      expect(queryByLabelText('Ball')).toBeNull();
    }
  );
});

describe('PitchScreen pitch counts', () => {
  const OUTCOME_LABELS = [
    'Ball',
    'Called strike',
    'Swinging strike',
    'Foul',
    'In play',
    'Hit by pitch',
    'Intentional walk',
    'Foul tip',
  ];
  const LADDER = [
    { min_pitches: 66, rest_days: 4 },
    { min_pitches: 51, rest_days: 3 },
    { min_pitches: 36, rest_days: 2 },
    { min_pitches: 21, rest_days: 1 },
  ];
  const LIMITED = { pitch_limit: 85, rest_rules: LADDER };
  const CHANGE: Partial<GameState> = {
    ...LIMITED,
    pitcher: { player_id: 'h-1', pitches: 86 },
    pitcher_change_required: true,
    pa_open: false,
    pitch_number_in_pa: 0,
    balls: 0,
    strikes: 0,
    fouls: 0,
  };

  it('shows the warning banner at 78 of 85, and keeps the outcomes open', async () => {
    setup({ ...LIMITED, pitcher: { player_id: 'h-1', pitches: 78 } });
    const { getByTestId, getByLabelText } = await render(<PitchScreen />);

    expect(getByTestId('pitch-count-banner')).toHaveTextContent(
      "Pitch count 78 of 85 · 7 left · 4 days' rest if he stops now"
    );
    expect(getByLabelText('Ball').props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: false })
    );
  });

  it('says the limit is reached, and still lets the batter be finished', async () => {
    setup({ ...LIMITED, pitcher: { player_id: 'h-1', pitches: 85 } });
    const { getByTestId, getByLabelText, queryByLabelText } = await render(<PitchScreen />);

    expect(getByTestId('pitch-count-banner')).toHaveTextContent(
      'Pitch limit reached (85). Finish this batter, then change pitchers.'
    );
    expect(queryByLabelText('Pitching change')).toBeNull();
    await fireEvent.press(getByLabelText('Ball'));
    expect(pitchMutate).toHaveBeenCalledTimes(1);
  });

  it('shows no banner below the warning', async () => {
    setup({ ...LIMITED, pitcher: { player_id: 'h-1', pitches: 60 } });
    const { queryByTestId } = await render(<PitchScreen />);
    expect(queryByTestId('pitch-count-banner')).toBeNull();
  });

  it('shows no banner when the game has no limit', async () => {
    setup({ pitcher: { player_id: 'h-1', pitches: 200 } });
    const { queryByTestId } = await render(<PitchScreen />);
    expect(queryByTestId('pitch-count-banner')).toBeNull();
  });

  it('outcomes locked when a change is required', async () => {
    setup(CHANGE);
    const { getByTestId, getByText, getByLabelText } = await render(<PitchScreen />);

    expect(getByTestId('pitch-count-banner')).toBeTruthy();
    expect(getByText('Change pitchers before the next batter.')).toBeTruthy();
    for (const label of OUTCOME_LABELS) {
      expect(getByLabelText(label).props.accessibilityState).toEqual(
        expect.objectContaining({ disabled: true })
      );
      await fireEvent.press(getByLabelText(label));
    }
    expect(pitchMutate).not.toHaveBeenCalled();
    expect(freeBaseMutate).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('keeps Runners… available while a change is required, with a runner on', async () => {
    setup({ ...CHANGE, runners: { first: 'r1', second: null, third: null } });
    const { getByLabelText } = await render(<PitchScreen />);

    expect(getByLabelText('Runners').props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: false })
    );
    await fireEvent.press(getByLabelText('Runners'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/game/[id]/runners', params: { id: 'g1' } });
  });

  it('keeps Undo available while a change is required, and sends it', async () => {
    setup(CHANGE);
    const { getByLabelText } = await render(<PitchScreen />);

    expect(getByLabelText('Undo').props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: false })
    );
    await fireEvent.press(getByLabelText('Undo'));
    expect(undoMutate).toHaveBeenCalledWith({ expectedVersion: 9 }, expect.any(Object));
  });

  it('offers a Pitching change that opens the fielding team preselected', async () => {
    setup(CHANGE);
    const { getByLabelText } = await render(<PitchScreen />);

    await fireEvent.press(getByLabelText('Pitching change'));
    expect(mockPush).toHaveBeenCalledWith(
      '/game/g1/substitutions?teamId=home&type=pitching_change'
    );
  });

  it.each(['owner', 'originalOwner', 'scorer'] as const)(
    'shows the forced change to a %s who may score',
    async (persona) => {
      setup(CHANGE, {}, persona);
      const { getByTestId, getByLabelText } = await render(<PitchScreen />);
      expect(getByTestId('pitch-count-banner')).toBeTruthy();
      expect(getByLabelText('Pitching change')).toBeTruthy();
    }
  );

  it('shows a viewer neither the banner nor the controls', async () => {
    setup(CHANGE, {}, 'viewer');
    const { queryByTestId, queryByLabelText } = await render(<PitchScreen />);
    expect(queryByTestId('pitch-count-banner')).toBeNull();
    expect(queryByLabelText('Ball')).toBeNull();
  });
});

describe('PitchScreen end of game banner', () => {
  const MERCY: Partial<GameState> = {
    end_reason: 'mercy',
    score: { home: 12, away: 2 },
    pa_open: false,
    pitch_number_in_pa: 0,
  };

  it('shows the same copy with an End game button, which asks before ending', async () => {
    setup(MERCY);
    const { getByTestId, getByText, getByLabelText } = await render(<PitchScreen />);

    expect(getByTestId('end-game-banner')).toBeTruthy();
    expect(getByText('Mercy rule: Bears leads 12–2. End the game?')).toBeTruthy();
    await fireEvent.press(getByLabelText('End game'));
    expect(mocked.confirm).toHaveBeenCalledTimes(1);
    (mocked.confirm.mock.calls[0][1] as () => void)();
    expect(endMutate).toHaveBeenCalledWith({ expectedVersion: 9 }, expect.any(Object));
    (endMutate.mock.calls[0][1] as { onSuccess: () => void }).onSuccess();
    expect(mockReplace).toHaveBeenCalledWith('/game/g1/results?ended=1');
  });

  it('keeps scoring open while the suggestion stands', async () => {
    setup(MERCY);
    const { getByLabelText } = await render(<PitchScreen />);
    await fireEvent.press(getByLabelText('Ball'));
    expect(pitchMutate).toHaveBeenCalledTimes(1);
  });

  it('keeps End game enabled mid at-bat when the end is suggested (a walk-off on a runner event)', async () => {
    setup({ end_reason: 'regulation', score: { home: 4, away: 3 }, pa_open: true, pitch_number_in_pa: 1 });
    const { getByLabelText, queryByText } = await render(<PitchScreen />);

    expect(queryByText('Finish or undo the current at-bat first.')).toBeNull();
    expect(getByLabelText('End game').props.accessibilityState).not.toEqual(
      expect.objectContaining({ disabled: true })
    );
    await fireEvent.press(getByLabelText('End game'));
    expect(mocked.confirm).toHaveBeenCalledTimes(1);
    (mocked.confirm.mock.calls[0][1] as () => void)();
    expect(endMutate).toHaveBeenCalledWith({ expectedVersion: 9 }, expect.any(Object));
  });

  it('shows no banner without a suggestion', async () => {
    setup();
    const { queryByTestId } = await render(<PitchScreen />);
    expect(queryByTestId('end-game-banner')).toBeNull();
  });

  it('renders no naming control, even for a name-only team with a placeholder batter', async () => {
    setup();
    mocked.teams.mockReturnValue({
      isPending: false,
      isError: false,
      data: { leagueId: 'L', homeTeamId: 'home', awayTeamId: 'away', homeName: 'Bears', awayName: 'Tigers', homeNameOnly: true, awayNameOnly: true },
    });
    mocked.players.mockReturnValue({
      isPending: false,
      isError: false,
      data: new Map([['a-4', { name: 'Batter 4', jersey: null, light: true }]]),
    });
    const { getByText, queryByLabelText, queryByText } = await render(<PitchScreen />);
    expect(getByText('Batter 4')).toBeTruthy();
    expect(queryByLabelText(/^Name /)).toBeNull();
    expect(queryByText('Name')).toBeNull();
    expect(queryByLabelText('Add batter')).toBeNull();
  });
});
