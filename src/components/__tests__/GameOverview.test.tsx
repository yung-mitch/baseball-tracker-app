import { fireEvent, render } from '@testing-library/react-native';

import GameOverviewScreen from '@/app/game/[id]';
import { confirmDestructive } from '@/lib/confirm';
import { useEndGame, useGameState, useGameTeams, usePlayerMap } from '@/lib/game-api';
import type { GameState } from '@/lib/game-state';
import { OTHER_LEAGUE_TITLE } from '@/components/role-ui';
import { useLeague } from '@/lib/league-context';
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
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn() }));
jest.mock('@/lib/game-api', () => ({
  useGameState: jest.fn(),
  useGameTeams: jest.fn(),
  usePlayerMap: jest.fn(),
  useEndGame: jest.fn(),
}));

const mocked = {
  state: useGameState as jest.Mock,
  teams: useGameTeams as jest.Mock,
  players: usePlayerMap as jest.Mock,
  endGame: useEndGame as jest.Mock,
  confirm: confirmDestructive as jest.Mock,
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
};

const mutate = jest.fn();

function setup(
  state: Partial<GameState>,
  persona: PersonaName = 'commissioner',
  gameLeagueId = 'L'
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
      scorerTeamId: 'home',
      homeName: 'Bears',
      awayName: 'Tigers',
      homeTeam: { name: 'Bears', abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null },
      awayTeam: { name: 'Tigers', abbreviation: null, primaryColor: null, secondaryColor: null },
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
  mocked.endGame.mockReturnValue({ mutate, isPending: false, isError: false, error: null });
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('GameOverviewScreen', () => {
  it('shows the situation, the batting team order, and navigates to scoring', async () => {
    setup({});
    const { getByText, getByLabelText } = await render(<GameOverviewScreen />);

    expect(getByText('▼ Bottom 3rd')).toBeTruthy();
    expect(getByText('2 outs')).toBeTruthy();
    expect(getByLabelText('Count: 3 balls, 1 strike, 0 fouls')).toBeTruthy();
    expect(getByLabelText('Runners on first and third')).toBeTruthy();
    expect(getByText('Bears batting')).toBeTruthy();
    expect(getByText('4. Hal Hitter #4')).toBeTruthy();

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

    await fireEvent.press(getByLabelText('End game'));
    expect(mocked.confirm).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled();

    const onConfirm = mocked.confirm.mock.calls[0][1] as () => void;
    onConfirm();
    expect(mutate).toHaveBeenCalledWith('g1', expect.objectContaining({ onSuccess: expect.any(Function) }));
    (mutate.mock.calls[0][1] as { onSuccess: () => void }).onSuccess();
    expect(mockReplace).toHaveBeenCalledWith('/games');
  });

  it('disables End game, with the reason, while an at-bat is in progress', async () => {
    setup({ pa_open: true, pitch_number_in_pa: 2 });
    const { getByLabelText, getByText } = await render(<GameOverviewScreen />);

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
    expect(getByText('4. Unknown player')).toBeTruthy();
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
    const { getByText, getByLabelText } = await render(<GameOverviewScreen />);

    expect(getByText('Could not load the game. boom')).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });
});

describe('GameOverviewScreen role gate', () => {
  it.each(['viewer', 'awayTeamAdmin', 'awayManager'] as const)(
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

  it.each(['commissioner', 'leagueAdmin', 'homeTeamAdmin'] as const)(
    'gives a %s the scoring controls and no badge',
    async (persona) => {
      setup({}, persona);
      const { getByLabelText, queryByLabelText } = await render(<GameOverviewScreen />);

      expect(queryByLabelText('View only')).toBeNull();
      expect(getByLabelText('Score at-bat')).toBeTruthy();
      expect(getByLabelText('Substitutions')).toBeTruthy();
      expect(getByLabelText('End game')).toBeTruthy();
      expect(getByLabelText('Box score')).toBeTruthy();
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
      ...leagueContext('commissioner'),
      activeLeague: null,
      memberships: [],
    });
    const { getByLabelText, queryByLabelText } = await render(<GameOverviewScreen />);

    expect(getByLabelText('View only')).toBeTruthy();
    expect(queryByLabelText('Score at-bat')).toBeNull();
    expect(queryByLabelText('End game')).toBeNull();
  });

  it.each(['commissioner', 'leagueAdmin', 'homeTeamAdmin'] as const)(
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
