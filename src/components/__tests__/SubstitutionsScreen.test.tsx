import { fireEvent, render } from '@testing-library/react-native';

import SubstitutionsScreen from '@/app/game/[id]/substitutions';
import {
  useCurrentPitcher,
  useGameRoster,
  useGameState,
  useGameTeams,
  useLineup,
  useSubstitute,
} from '@/lib/game-api';
import { FriendlyError } from '@/lib/friendly-error';
import { useLeague } from '@/lib/league-context';
import { ScoringTimeoutError } from '@/lib/scoring-errors';
import { usePlayers, type RosterEntry } from '@/lib/roster-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockBack = jest.fn();
const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'g1' }),
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => true }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/game-api', () => ({
  useGameTeams: jest.fn(),
  useGameState: jest.fn(),
  useGameRoster: jest.fn(),
  useLineup: jest.fn(),
  useCurrentPitcher: jest.fn(),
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
  pitcher: useCurrentPitcher as jest.Mock,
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
      const { getByLabelText, getByText } = await render(<SubstitutionsScreen />);
      await fireEvent.press(getByLabelText('Team Tigers (away)'));
      await fireEvent.press(getByLabelText('Type Pitching change'));
      await fireEvent.press(getByLabelText('Player coming in Cy Player'));

      expect(getByText('Could not load the current pitcher. boom')).toBeTruthy();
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
    const { getByText, getByLabelText } = await render(<SubstitutionsScreen />);

    expect(getByText('Could not load the teams. boom')).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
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
