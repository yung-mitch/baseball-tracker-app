import { act, fireEvent, render } from '@testing-library/react-native';

import SubstitutionsScreen from '@/app/game/[id]/substitutions';
import {
  useCurrentPitcher,
  useGamePitcherRest,
  useGameRoster,
  useGameState,
  useGameTeams,
  useLineup,
  useLineupSlots,
  useSubstitute,
} from '@/lib/game-api';
import { FriendlyError } from '@/lib/friendly-error';
import { useLeague } from '@/lib/league-context';
import { ScoringTimeoutError, STALE_STATE_MESSAGE } from '@/lib/scoring-errors';
import { usePlayers, type RosterEntry } from '@/lib/roster-api';
import { substitutionErrorMessage } from '@/lib/substitution';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string> = { id: 'g1' };

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => true }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/game-api', () => ({
  useGameTeams: jest.fn(),
  useGameState: jest.fn(),
  useGameRoster: jest.fn(),
  useLineup: jest.fn(),
  useLineupSlots: jest.fn(),
  useCurrentPitcher: jest.fn(),
  useGamePitcherRest: jest.fn(),
  useSubstitute: jest.fn(),
}));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  usePlayers: jest.fn(),
}));

const mocked = {
  teams: useGameTeams as jest.Mock,
  state: useGameState as jest.Mock,
  roster: useGameRoster as jest.Mock,
  lineup: useLineup as jest.Mock,
  slots: useLineupSlots as jest.Mock,
  pitcher: useCurrentPitcher as jest.Mock,
  rest: useGamePitcherRest as jest.Mock,
  sub: useSubstitute as jest.Mock,
  players: usePlayers as jest.Mock,
};

const mutate = jest.fn();
const reset = jest.fn();

function rosterPlayer(
  playerId: string,
  firstName: string,
  jerseyNumber: string | null,
  extra: Partial<RosterEntry> = {}
): RosterEntry {
  return {
    entryId: `e-${playerId}`,
    playerId,
    firstName,
    lastName: 'Player',
    jerseyNumber,
    primaryPosition: null,
    bats: null,
    throws: null,
    teamId: 'away',
    seasonId: 's-game',
    active: true,
    activeElsewhere: false,
    ...extra,
  };
}

function setup(sub: Record<string, unknown> = {}, persona: PersonaName = 'commissioner') {
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
  mocked.teams.mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      leagueId: 'L',
      homeTeamId: 'home',
      awayTeamId: 'away',
      scorerTeamId: 'home',
      homeName: 'Bears',
      awayName: 'Tigers',
      seasonId: 's-game',
    },
  });
  mocked.state.mockReturnValue({ isPending: false, isError: false, data: { version: 4 } });
  mocked.roster.mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      players: new Map([
        ['a-1', { name: 'Ann Ace', jersey: '7' }],
        ['a-2', { name: 'Bo Bat', jersey: null }],
        ['p-9', { name: 'Pete Pitch', jersey: '30' }],
      ]),
      teamOf: new Map(),
      orderOf: new Map(),
      positionOf: new Map([
        ['a-1', 'SS'],
        ['a-2', 'CF'],
      ]),
      reEntered: new Set<string>(),
    },
  });
  // The starting lineups: the same two players, so nobody is waiting to re-enter.
  mocked.slots.mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      away: [
        { batting_order: 1, player_id: 'a-1', fielding_position: 'SS' },
        { batting_order: 2, player_id: 'a-2', fielding_position: 'CF' },
      ],
      home: [],
    },
  });
  mocked.lineup.mockImplementation((_gameId: string, teamId: string | null) =>
    teamId === null
      ? { isPending: false, isError: false, data: undefined }
      : {
          isPending: false,
          isError: false,
          data: [
            { batting_order: 1, player_id: 'a-1' },
            { batting_order: 2, player_id: 'a-2' },
          ],
        }
  );
  // The pitcher p-9 has no batting slot (he was pinch-hit for, or a DH bats for him).
  mocked.pitcher.mockReturnValue({ isPending: false, isError: false, data: 'p-9', refetch: jest.fn() });
  // a-1 is in the lineup, so only Cy and Di are on the bench.
  mocked.players.mockReturnValue({
    isPending: false,
    isError: false,
    data: [
      rosterPlayer('a-1', 'Ann', '7'),
      rosterPlayer('b-1', 'Cy', '21'),
      rosterPlayer('b-2', 'Di', null),
      rosterPlayer('p-9', 'Pete', '30'),
    ],
  });
  mocked.rest.mockReturnValue({ isPending: false, isError: false, data: new Map<string, string>() });
  mocked.sub.mockReturnValue({
    mutate,
    reset,
    isPending: false,
    isError: false,
    error: null,
    ...sub,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: 'g1' };
});

const disabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) =>
  el.props.accessibilityState?.disabled;

describe('SubstitutionsScreen', () => {
  it('asks for the team first and shows nothing else until it is chosen', async () => {
    setup();
    const { getByLabelText, queryByText } = await render(<SubstitutionsScreen />);

    expect(getByLabelText('Team Tigers (away)')).toBeTruthy();
    expect(getByLabelText('Team Bears (home)')).toBeTruthy();
    expect(queryByText('Player going out')).toBeNull();
    expect(queryByText('Make substitution')).toBeNull();
  });

  it('lists the lineup and only bench players not already in it', async () => {
    setup();
    const { getByLabelText, queryByLabelText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));

    expect(getByLabelText('Player going out Ann Ace, batting 1')).toBeTruthy();
    expect(getByLabelText('Player going out Bo Bat, batting 2')).toBeTruthy();
    expect(mocked.lineup).toHaveBeenCalledWith('g1', 'away');
    // The team's roster in the game's own season, never the current one by default.
    expect(mocked.players).toHaveBeenCalledWith('away', 's-game');

    expect(getByLabelText('Player coming in Cy Player')).toBeTruthy();
    expect(getByLabelText('Player coming in Di Player')).toBeTruthy();
    expect(queryByLabelText('Player coming in Ann Player')).toBeNull();
  });

  it('keeps Make substitution disabled until every required pick is made', async () => {
    setup();
    const { getByLabelText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));
    expect(disabled(getByLabelText('Make substitution'))).toBe(true);

    await fireEvent.press(getByLabelText('Player going out Ann Ace, batting 1'));
    expect(disabled(getByLabelText('Make substitution'))).toBe(true);

    await fireEvent.press(getByLabelText('Player coming in Cy Player'));
    expect(disabled(getByLabelText('Make substitution'))).toBe(true);

    // A defensive change needs a position; it starts from the outgoing player's (SS).
    await fireEvent.press(getByLabelText('Type Defensive change'));
    expect(getByLabelText('New position SS').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true })
    );
    expect(disabled(getByLabelText('Make substitution'))).toBe(false);

    await fireEvent.press(getByLabelText('New position SS')); // clears the position
    expect(disabled(getByLabelText('Make substitution'))).toBe(true);

    // A pinch hitter needs none.
    await fireEvent.press(getByLabelText('Type Pinch hitter'));
    expect(disabled(getByLabelText('Make substitution'))).toBe(false);
  });

  it('defaults the position to P for a pitching change', async () => {
    setup();
    const { getByLabelText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));
    await fireEvent.press(getByLabelText('Type Pitching change'));

    expect(getByLabelText('New position P').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true })
    );
  });

  it('sends the picks once even when pressed twice, then goes back on success', async () => {
    setup();
    const { getByLabelText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));
    await fireEvent.press(getByLabelText('Player going out Bo Bat, batting 2'));
    await fireEvent.press(getByLabelText('Player coming in Di Player'));
    await fireEvent.press(getByLabelText('Type Defensive change'));

    await fireEvent.press(getByLabelText('Make substitution'));
    await fireEvent.press(getByLabelText('Make substitution'));

    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith(
      {
        sub: { teamId: 'away', playerOut: 'a-2', playerIn: 'b-2', subType: 'defensive', newPosition: 'CF' },
        expectedVersion: 4,
      },
      expect.objectContaining({ onSuccess: expect.any(Function), onSettled: expect.any(Function) })
    );

    const callbacks = mutate.mock.calls[0][1] as { onSuccess: () => void; onSettled: () => void };
    callbacks.onSuccess();
    expect(mockBack).toHaveBeenCalledTimes(1);

    // After the call settles the guard releases, so a retry is possible.
    callbacks.onSettled();
    await fireEvent.press(getByLabelText('Make substitution'));
    expect(mutate).toHaveBeenCalledTimes(2);
  });

  it('sends a null position for a pinch hitter', async () => {
    setup();
    const { getByLabelText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Bears (home)'));
    await fireEvent.press(getByLabelText('Player going out Ann Ace, batting 1'));
    await fireEvent.press(getByLabelText('Player coming in Cy Player'));
    await fireEvent.press(getByLabelText('Type Pinch hitter'));
    await fireEvent.press(getByLabelText('Make substitution'));

    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        sub: expect.objectContaining({ teamId: 'home', subType: 'pinch_hit', newPosition: null }),
      }),
      expect.anything()
    );
  });

  it('shows the error text from a failed substitution', async () => {
    setup({ isError: true, error: new FriendlyError('That player is already in the lineup.') });
    const { getByLabelText, getByText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));

    expect(getByText('That player is already in the lineup.')).toBeTruthy();
  });

  it('shows the timeout text when the substitution took too long', async () => {
    setup({ isError: true, error: new ScoringTimeoutError() });
    const { getByLabelText, getByText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));

    expect(getByText('That took too long. Check the count before trying again.')).toBeTruthy();
  });

  it('explains a stale write (40001) in plain words, never the server text', async () => {
    // What useSubstitute rejects with when substitute answers 40001.
    setup({
      isError: true,
      error: new FriendlyError(substitutionErrorMessage({ code: '40001', message: 'game state changed' })),
    });
    const { getByLabelText, getByText, queryByText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));

    expect(getByText(STALE_STATE_MESSAGE)).toBeTruthy();
    expect(queryByText(/game state changed/)).toBeNull();
  });

  it('never shows raw server text for an unmapped failure', async () => {
    setup({ isError: true, error: new Error('FetchError: boom') });
    const { getByLabelText, getByText, queryByText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));

    expect(queryByText(/boom/)).toBeNull();
    expect(getByText("Couldn't reach the server. Check the count before trying again.")).toBeTruthy();
  });

  it('explains when nobody is left on the bench', async () => {
    setup();
    mocked.players.mockReturnValue({
      isPending: false,
      isError: false,
      data: [rosterPlayer('a-1', 'Ann', '7'), rosterPlayer('a-2', 'Bo', null)],
    });
    const { getByLabelText, getByText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));

    expect(getByText(/Everyone on this roster is already in the lineup/)).toBeTruthy();
  });

  describe('pitching change', () => {
    it('takes out the current pitcher, even one with no batting slot, and offers lineup players to replace him', async () => {
      setup();
      const { getByLabelText, getByText, queryByLabelText } = await render(<SubstitutionsScreen />);
      await fireEvent.press(getByLabelText('Team Tigers (away)'));
      await fireEvent.press(getByLabelText('Type Pitching change'));

      expect(mocked.pitcher).toHaveBeenLastCalledWith('g1', 'away', true);
      expect(getByText('Pete Pitch #30')).toBeTruthy();
      expect(getByLabelText('Player going out Pete Pitch, the current pitcher')).toBeTruthy();
      // The batting order is not a pick list for a pitching change.
      expect(queryByLabelText('Player going out Ann Ace, batting 1')).toBeNull();
      // Ann is in the lineup and may move to the mound; the pitcher going out may not come in.
      expect(getByLabelText('Player coming in Ann Player')).toBeTruthy();
      expect(getByLabelText('Player coming in Cy Player')).toBeTruthy();
      expect(queryByLabelText('Player coming in Pete Player')).toBeNull();

      await fireEvent.press(getByLabelText('Player coming in Ann Player'));
      await fireEvent.press(getByLabelText('Make substitution'));
      expect(mutate).toHaveBeenCalledWith(
        {
          sub: { teamId: 'away', playerOut: 'p-9', playerIn: 'a-1', subType: 'pitching_change', newPosition: 'P' },
          expectedVersion: 4,
        },
        expect.anything()
      );
    });

    it('cannot be submitted until the current pitcher is known, and offers a retry when the lookup fails', async () => {
      setup();
      const refetch = jest.fn();
      mocked.pitcher.mockReturnValue({
        isPending: false,
        isError: true,
        error: new Error('Could not load the current pitcher. boom'),
        data: undefined,
        refetch,
      });
      const { getByLabelText, getByText, queryByText } = await render(<SubstitutionsScreen />);
      await fireEvent.press(getByLabelText('Team Tigers (away)'));
      await fireEvent.press(getByLabelText('Type Pitching change'));
      await fireEvent.press(getByLabelText('Player coming in Cy Player'));

      // Plain words, never the query's own text.
      expect(queryByText(/boom/)).toBeNull();
      expect(getByText("Couldn't load the current pitcher. Check your connection and try again.")).toBeTruthy();
      expect(disabled(getByLabelText('Make substitution'))).toBe(true);
      await fireEvent.press(getByLabelText('Try again'));
      expect(refetch).toHaveBeenCalled();
    });

    it('drops a lineup player picked to pitch when the type changes to one that cannot use him', async () => {
      setup();
      const { getByLabelText, queryByLabelText } = await render(<SubstitutionsScreen />);
      await fireEvent.press(getByLabelText('Team Tigers (away)'));
      await fireEvent.press(getByLabelText('Type Pitching change'));
      await fireEvent.press(getByLabelText('Player coming in Ann Player'));
      expect(disabled(getByLabelText('Make substitution'))).toBe(false);

      await fireEvent.press(getByLabelText('Type Defensive change'));
      await fireEvent.press(getByLabelText('Player going out Bo Bat, batting 2'));

      expect(queryByLabelText('Player coming in Ann Player')).toBeNull();
      expect(disabled(getByLabelText('Make substitution'))).toBe(true);
    });
  });

  it('shows the load error with a retry', async () => {
    setup();
    const refetch = jest.fn();
    mocked.teams.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the teams. boom'),
      refetch,
    });
    const { getByText, getByLabelText, queryByText } = await render(<SubstitutionsScreen />);

    expect(queryByText(/boom/)).toBeNull();
    expect(getByText("Couldn't load the game. Check your connection and try again.")).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });

  it('never shows a parse failure of the game state, only the plain load text', async () => {
    setup();
    mocked.state.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Invalid game state: missing "version".'),
      refetch: jest.fn(),
    });
    const { getByText, queryByText } = await render(<SubstitutionsScreen />);

    expect(queryByText(/Invalid game state/)).toBeNull();
    expect(getByText("Couldn't load the game. Check your connection and try again.")).toBeTruthy();
  });

  it('shows the lineup load failure in plain words', async () => {
    setup();
    mocked.lineup.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the lineup. boom'),
      data: undefined,
      refetch: jest.fn(),
    });
    const { getByLabelText, getByText, queryByText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));

    expect(queryByText(/boom/)).toBeNull();
    expect(getByText("Couldn't load the lineup. Check your connection and try again.")).toBeTruthy();
  });
});

describe('SubstitutionsScreen candidates', () => {
  it("offers only the team's active players of the game's season, never one playing for the other team in this game", async () => {
    setup();
    mocked.roster.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        players: new Map([
          ['a-1', { name: 'Ann Ace', jersey: '7' }],
          ['x-1', { name: 'Xav Moved', jersey: '3' }],
        ]),
        // Xav started this game for the home team and has since been transferred to the away team.
        teamOf: new Map([
          ['a-1', 'away'],
          ['x-1', 'home'],
        ]),
        orderOf: new Map(),
        positionOf: new Map([['a-1', 'SS']]),
      },
    });
    mocked.players.mockReturnValue({
      isPending: false,
      isError: false,
      data: [
        rosterPlayer('a-1', 'Ann', '7'),
        rosterPlayer('b-1', 'Cy', '21'),
        rosterPlayer('x-1', 'Xav', '3'),
        rosterPlayer('b-3', 'Ed', null, { active: false }),
        rosterPlayer('b-4', 'Flo', null, { seasonId: 's-current' }),
      ],
    });
    const { getByLabelText, queryByLabelText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));
    await fireEvent.press(getByLabelText('Type Pinch hitter'));

    expect(getByLabelText('Player coming in Cy Player')).toBeTruthy();
    expect(queryByLabelText('Player coming in Xav Player')).toBeNull();
    expect(queryByLabelText('Player coming in Ed Player')).toBeNull();
    expect(queryByLabelText('Player coming in Flo Player')).toBeNull();
  });
});

describe('SubstitutionsScreen re-entry', () => {
  /** Ann (1) and Cy (3) started and were replaced by two bench players; Eve (5) already re-entered once. */
  function setupReEntry(reEntered: string[] = ['a-5']) {
    setup();
    mocked.roster.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        players: new Map([
          ['a-1', { name: 'Ann Ace', jersey: '7' }],
          ['a-2', { name: 'Bo Bat', jersey: null }],
          ['a-3', { name: 'Cy Cobb', jersey: '3' }],
          ['a-5', { name: 'Eve East', jersey: null }],
          ['b-1', { name: 'Bench One', jersey: null }],
          ['b-2', { name: 'Bench Two', jersey: null }],
        ]),
        teamOf: new Map(),
        orderOf: new Map(),
        positionOf: new Map([
          ['a-1', 'SS'],
          ['b-1', 'CF'],
          ['b-2', '3B'],
        ]),
        reEntered: new Set(reEntered),
      },
    });
    mocked.slots.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        away: [
          { batting_order: 1, player_id: 'a-1', fielding_position: 'SS' },
          { batting_order: 2, player_id: 'a-2', fielding_position: 'CF' },
          { batting_order: 3, player_id: 'a-3', fielding_position: '3B' },
          { batting_order: 5, player_id: 'a-5', fielding_position: 'RF' },
        ],
        home: [],
      },
    });
    // Eve (5) re-entered once and was then replaced again by b-3, so she cannot come back a second time.
    mocked.lineup.mockReturnValue({
      isPending: false,
      isError: false,
      data: [
        { batting_order: 1, player_id: 'b-1' },
        { batting_order: 2, player_id: 'a-2' },
        { batting_order: 3, player_id: 'b-2' },
        { batting_order: 5, player_id: 'b-3' },
      ],
    });
  }

  it('offers only the starters who left and have not re-entered, each for the player in his slot', async () => {
    setupReEntry();
    const { getByLabelText, queryByLabelText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));
    await fireEvent.press(getByLabelText('Type Re-entry'));

    expect(getByLabelText('Starter coming back Ann Ace, for Bench One, batting 1')).toBeTruthy();
    expect(getByLabelText('Starter coming back Cy Cobb, for Bench Two, batting 3')).toBeTruthy();
    // Bo never left; Eve already re-entered once.
    expect(queryByLabelText(/Starter coming back Bo Bat/)).toBeNull();
    expect(queryByLabelText(/Starter coming back Eve East/)).toBeNull();
    // The usual pick lists are not used.
    expect(queryByLabelText(/Player going out/)).toBeNull();
    expect(queryByLabelText(/Player coming in/)).toBeNull();
  });

  it("sends the starter in for the player in his slot, with that player's position", async () => {
    setupReEntry();
    const { getByLabelText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));
    await fireEvent.press(getByLabelText('Type Re-entry'));
    expect(disabled(getByLabelText('Make substitution'))).toBe(true);

    await fireEvent.press(getByLabelText('Starter coming back Ann Ace, for Bench One, batting 1'));
    expect(disabled(getByLabelText('Make substitution'))).toBe(false);
    await fireEvent.press(getByLabelText('Make substitution'));

    expect(mutate).toHaveBeenCalledWith(
      {
        sub: { teamId: 'away', playerOut: 'b-1', playerIn: 'a-1', subType: 're_entry', newPosition: 'CF' },
        expectedVersion: 4,
      },
      expect.anything()
    );
  });

  it('says so when nobody can re-enter', async () => {
    setupReEntry(['a-5', 'a-1', 'a-3']);
    const { getByLabelText, getByText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));
    await fireEvent.press(getByLabelText('Type Re-entry'));

    expect(getByText(/No starter can re-enter right now/)).toBeTruthy();
    expect(disabled(getByLabelText('Make substitution'))).toBe(true);
  });

  it('shows the starting lineups load failure in plain words, with a retry', async () => {
    setupReEntry();
    const refetch = jest.fn();
    mocked.slots.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the lineups. boom'),
      data: undefined,
      refetch,
    });
    const { getByLabelText, getByText, queryByText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));
    await fireEvent.press(getByLabelText('Type Re-entry'));

    expect(queryByText(/boom/)).toBeNull();
    expect(getByText("Couldn't load the starting lineups. Check your connection and try again.")).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });

  it('drops the starter picked when the type changes', async () => {
    setupReEntry();
    const { getByLabelText } = await render(<SubstitutionsScreen />);
    await fireEvent.press(getByLabelText('Team Tigers (away)'));
    await fireEvent.press(getByLabelText('Type Re-entry'));
    await fireEvent.press(getByLabelText('Starter coming back Ann Ace, for Bench One, batting 1'));
    await fireEvent.press(getByLabelText('Type Pinch hitter'));

    expect(disabled(getByLabelText('Make substitution'))).toBe(true);
  });
});

describe('SubstitutionsScreen after a stale write', () => {
  type Callbacks = { onError: (e: Error) => void; onSettled: () => void };

  async function failFirstSend(error: Error) {
    setup();
    const utils = await render(<SubstitutionsScreen />);
    await fireEvent.press(utils.getByLabelText('Team Tigers (away)'));
    await fireEvent.press(utils.getByLabelText('Player going out Bo Bat, batting 2'));
    await fireEvent.press(utils.getByLabelText('Player coming in Di Player'));
    await fireEvent.press(utils.getByLabelText('Type Defensive change'));
    await fireEvent.press(utils.getByLabelText('Make substitution'));
    const cb = mutate.mock.calls[0][1] as Callbacks;
    await act(async () => {
      cb.onError(error);
      cb.onSettled();
    });
    return utils;
  }

  it('takes the version the screen now shows, so a retry works', async () => {
    const utils = await failFirstSend(new FriendlyError(STALE_STATE_MESSAGE));
    // The failed write refetched the game: another device had moved it to version 5.
    mocked.state.mockReturnValue({ isPending: false, isError: false, data: { version: 5 } });
    await utils.rerender(<SubstitutionsScreen />);

    await fireEvent.press(utils.getByLabelText('Make substitution'));

    expect(mutate).toHaveBeenCalledTimes(2);
    expect(mutate.mock.calls[0][0].expectedVersion).toBe(4);
    expect(mutate.mock.calls[1][0].expectedVersion).toBe(5);
  });

  it('keeps the version it opened with after any other failure', async () => {
    const utils = await failFirstSend(new Error('FetchError: Network request failed'));
    mocked.state.mockReturnValue({ isPending: false, isError: false, data: { version: 5 } });
    await utils.rerender(<SubstitutionsScreen />);

    await fireEvent.press(utils.getByLabelText('Make substitution'));

    // The write may have been recorded: a retry against the old version is refused if it was.
    expect(mutate.mock.calls[1][0].expectedVersion).toBe(4);
  });

  it('waits for the newer version when the refetch has not landed yet', async () => {
    const utils = await failFirstSend(new FriendlyError(STALE_STATE_MESSAGE));

    await fireEvent.press(utils.getByLabelText('Make substitution'));
    expect(mutate.mock.calls[1][0].expectedVersion).toBe(4);
    const cb = mutate.mock.calls[1][1] as Callbacks;
    await act(async () => {
      cb.onError(new FriendlyError(STALE_STATE_MESSAGE));
      cb.onSettled();
    });

    mocked.state.mockReturnValue({ isPending: false, isError: false, data: { version: 6 } });
    await utils.rerender(<SubstitutionsScreen />);
    await fireEvent.press(utils.getByLabelText('Make substitution'));
    expect(mutate.mock.calls[2][0].expectedVersion).toBe(6);
  });
});

describe('SubstitutionsScreen role gate', () => {
  it.each(['viewer', 'awayTeamAdmin', 'awayManager'] as const)(
    'shows a read-only message and a back button, not the form, to a %s',
    async (persona) => {
      setup({}, persona);
      const { getByText, getByLabelText, queryByLabelText } = await render(<SubstitutionsScreen />);

      expect(getByText("You can't score this game")).toBeTruthy();
      expect(getByLabelText('View only')).toBeTruthy();
      expect(queryByLabelText('Team Tigers (away)')).toBeNull();

      await fireEvent.press(getByLabelText('Back to game'));
      expect(mockBack).toHaveBeenCalledTimes(1);
      expect(mutate).not.toHaveBeenCalled();
    }
  );

  it.each(['commissioner', 'leagueAdmin', 'homeTeamAdmin'] as const)(
    'shows the form to a %s',
    async (persona) => {
      setup({}, persona);
      const { getByLabelText, queryByText } = await render(<SubstitutionsScreen />);

      expect(getByLabelText('Team Tigers (away)')).toBeTruthy();
      expect(queryByText("You can't score this game")).toBeNull();
    }
  );
});

describe('SubstitutionsScreen rest overrides', () => {
  const RESTING = new Map([['b-1', '2026-10-30']]);

  async function openPitchingChange(persona: PersonaName) {
    setup({}, persona);
    mocked.rest.mockReturnValue({ isPending: false, isError: false, data: RESTING });
    const ui = await render(<SubstitutionsScreen />);
    await fireEvent.press(ui.getByLabelText('Team Tigers (away)'));
    await fireEvent.press(ui.getByLabelText('Type Pitching change'));
    return ui;
  }

  it('marks a resting pitcher with the date he can pitch, and an ordinary one without', async () => {
    const ui = await openPitchingChange('homeTeamAdmin');

    expect(ui.getByText('Can pitch on Fri, Oct 30, 2026')).toBeTruthy();
    expect(ui.queryAllByText(/Can pitch on/)).toHaveLength(1);
  });

  it('staff override sends the reason: a team admin cannot pick a resting pitcher, the commissioner can, and only with a reason', async () => {
    // A team admin of the scoring team may make the change, but not the override.
    const admin = await openPitchingChange('homeTeamAdmin');
    expect(disabled(admin.getByLabelText('Player coming in Cy Player'))).toBe(true);
    await fireEvent.press(admin.getByLabelText('Player coming in Cy Player'));
    expect(admin.getByLabelText('Player coming in Cy Player').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false })
    );
    expect(admin.queryByLabelText('Rest override reason')).toBeNull();
    expect(disabled(admin.getByLabelText('Make substitution'))).toBe(true);
    await fireEvent.press(admin.getByLabelText('Make substitution'));
    expect(mutate).not.toHaveBeenCalled();
    // He can still pick someone who is rested.
    await fireEvent.press(admin.getByLabelText('Player coming in Di Player'));
    expect(disabled(admin.getByLabelText('Make substitution'))).toBe(false);
    await fireEvent.press(admin.getByLabelText('Make substitution'));
    expect(mutate.mock.calls[0][0].sub).not.toHaveProperty('restOverrideReason');
    // The same screen for the commissioner, who picks him but cannot send without a reason.
    (mutate.mock.calls[0][1] as { onSettled: () => void }).onSettled();
    mutate.mockClear();
    (useLeague as jest.Mock).mockReturnValue(leagueContext('commissioner'));
    await admin.rerender(<SubstitutionsScreen />);
    const staff = admin;
    await fireEvent.press(staff.getByLabelText('Player coming in Cy Player'));
    expect(staff.getByLabelText('Rest override reason')).toBeTruthy();
    expect(disabled(staff.getByLabelText('Make substitution'))).toBe(true);

    await fireEvent.changeText(staff.getByLabelText('Rest override reason'), '   ');
    expect(disabled(staff.getByLabelText('Make substitution'))).toBe(true);
    await fireEvent.changeText(staff.getByLabelText('Rest override reason'), 'x'.repeat(201));
    expect(disabled(staff.getByLabelText('Make substitution'))).toBe(true);
    expect(staff.getByText('Give a reason of 1 to 200 characters.')).toBeTruthy();

    await fireEvent.changeText(
      staff.getByLabelText('Rest override reason'),
      '  Short bench, league final  '
    );
    expect(disabled(staff.getByLabelText('Make substitution'))).toBe(false);
    await fireEvent.press(staff.getByLabelText('Make substitution'));

    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0][0]).toEqual({
      sub: {
        teamId: 'away',
        playerOut: 'p-9',
        playerIn: 'b-1',
        subType: 'pitching_change',
        newPosition: 'P',
        restOverrideReason: 'Short bench, league final',
      },
      expectedVersion: 4,
    });
  });

  it.each(['commissioner', 'leagueAdmin'] as const)(
    'lets a %s pick a resting pitcher',
    async (persona) => {
      const ui = await openPitchingChange(persona);
      expect(disabled(ui.getByLabelText('Player coming in Cy Player'))).toBe(false);
      await fireEvent.press(ui.getByLabelText('Player coming in Cy Player'));
      expect(ui.getByLabelText('Rest override reason')).toBeTruthy();
    }
  );

  it('sends no reason for a rested pitcher, even from staff', async () => {
    const ui = await openPitchingChange('commissioner');
    await fireEvent.press(ui.getByLabelText('Player coming in Di Player'));

    expect(ui.queryByLabelText('Rest override reason')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Make substitution'));
    expect(mutate.mock.calls[0][0].sub).not.toHaveProperty('restOverrideReason');
  });

  it('does not look at rest for any other kind of substitution', async () => {
    setup({}, 'homeTeamAdmin');
    mocked.rest.mockReturnValue({ isPending: false, isError: false, data: RESTING });
    const ui = await render(<SubstitutionsScreen />);
    await fireEvent.press(ui.getByLabelText('Team Tigers (away)'));
    await fireEvent.press(ui.getByLabelText('Type Pinch hitter'));

    expect(ui.queryByText(/Can pitch on/)).toBeNull();
    expect(disabled(ui.getByLabelText('Player coming in Cy Player'))).toBe(false);
  });

  it('waits for the rest list before a pitching change can be sent', async () => {
    setup({}, 'commissioner');
    mocked.rest.mockReturnValue({ isPending: true, isError: false, data: undefined });
    const ui = await render(<SubstitutionsScreen />);
    await fireEvent.press(ui.getByLabelText('Team Tigers (away)'));
    await fireEvent.press(ui.getByLabelText('Type Pitching change'));
    await fireEvent.press(ui.getByLabelText('Player coming in Di Player'));

    expect(disabled(ui.getByLabelText('Make substitution'))).toBe(true);
  });

  it('says so when the rest list cannot be loaded, and leaves the decision to the server', async () => {
    setup({}, 'commissioner');
    mocked.rest.mockReturnValue({ isPending: false, isError: true, data: undefined });
    const ui = await render(<SubstitutionsScreen />);
    await fireEvent.press(ui.getByLabelText('Team Tigers (away)'));
    await fireEvent.press(ui.getByLabelText('Type Pitching change'));
    await fireEvent.press(ui.getByLabelText('Player coming in Di Player'));

    expect(ui.getByText(/Couldn't check which pitchers must rest/)).toBeTruthy();
    expect(disabled(ui.getByLabelText('Make substitution'))).toBe(false);
  });

  it('shows a refused override in plain words', async () => {
    const ui = await openPitchingChange('commissioner');
    mocked.sub.mockReturnValue({
      mutate,
      reset,
      isPending: false,
      isError: true,
      error: { code: '55000', message: 'pitcher x must rest: eligible on 2026-10-30' },
    });
    await ui.rerender(<SubstitutionsScreen />);

    expect(ui.getByText('That pitcher must rest today. Only league staff can override.')).toBeTruthy();
    expect(ui.queryByText(/eligible on/)).toBeNull();
  });
});

describe('SubstitutionsScreen opened from the pitch screen', () => {
  it('preselects the team and the pitching change', async () => {
    mockParams = { id: 'g1', teamId: 'away', type: 'pitching_change' };
    setup();
    const ui = await render(<SubstitutionsScreen />);

    expect(ui.getByLabelText('Team Tigers (away)').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true })
    );
    expect(ui.getByLabelText('Type Pitching change').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true })
    );
    expect(ui.getByLabelText('New position P').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true })
    );
    expect(ui.getByLabelText('Player going out Pete Pitch, the current pitcher')).toBeTruthy();
    expect(mocked.pitcher).toHaveBeenCalledWith('g1', 'away', true);
  });

  it('can be sent after one pick', async () => {
    mockParams = { id: 'g1', teamId: 'away', type: 'pitching_change' };
    setup();
    const ui = await render(<SubstitutionsScreen />);
    await fireEvent.press(ui.getByLabelText('Player coming in Di Player'));
    await fireEvent.press(ui.getByLabelText('Make substitution'));

    expect(mutate.mock.calls[0][0].sub).toEqual({
      teamId: 'away',
      playerOut: 'p-9',
      playerIn: 'b-2',
      subType: 'pitching_change',
      newPosition: 'P',
    });
  });

  it('ignores a team that is not in the game and a type that does not exist', async () => {
    mockParams = { id: 'g1', teamId: 'nobody', type: 'bogus' };
    setup();
    const ui = await render(<SubstitutionsScreen />);

    expect(ui.queryByText('Make substitution')).toBeNull();
    expect(ui.getByLabelText('Team Tigers (away)').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false })
    );
  });

  it('keeps a type without a team out of the form until the team is chosen', async () => {
    mockParams = { id: 'g1', type: 'pitching_change' };
    setup();
    const ui = await render(<SubstitutionsScreen />);
    expect(ui.queryByText('Make substitution')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Team Tigers (away)'));
    expect(ui.getByLabelText('Type Pitching change').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false })
    );
  });
});
