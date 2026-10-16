import { fireEvent, render } from '@testing-library/react-native';

import BoxScoreScreen from '@/app/game/[id]/box-score';
import { buildBoxScore } from '@/lib/box-score';
import { useBoxScore } from '@/lib/game-api';

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'g1' }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/game-api', () => ({ useBoxScore: jest.fn() }));

const mockedBox = useBoxScore as jest.Mock;

const TEAMS = { homeTeamId: 'home', awayTeamId: 'away', homeName: 'Bears', awayName: 'Tigers' };
const PLAYERS = new Map([
  ['a-1', { name: 'Ann Ace', jersey: '7' }],
  ['h-1', { name: 'Hal Home', jersey: null }],
]);

function ready(
  batting: Parameters<typeof buildBoxScore>[0]['batting'],
  pitching: Parameters<typeof buildBoxScore>[0]['pitching']
) {
  mockedBox.mockReturnValue({
    isPending: false,
    isError: false,
    error: null,
    refetch: jest.fn(),
    data: buildBoxScore({
      batting,
      pitching,
      teams: TEAMS,
      players: PLAYERS,
      teamOf: new Map([
        ['a-1', 'away'],
        ['h-1', 'home'],
      ]),
      orderOf: new Map([
        ['a-1', 1],
        ['h-1', 1],
      ]),
    }),
  });
}

beforeEach(() => jest.clearAllMocks());

describe('BoxScoreScreen', () => {
  it('shows away then home, batting lines with totals, pitching with baseball innings and the ER note', async () => {
    ready(
      [{ player_id: 'a-1', ab: 3, h: 2, rbi: 1, bb: 1, k: 0 }],
      [{ player_id: 'h-1', outs_recorded: 19, h: 4, r: 2, er: 1, bb: 1, k: 5, pitches: 71 }]
    );
    const { getByText, getAllByText, getByLabelText, queryByText } = await render(<BoxScoreScreen />);

    expect(getByText('Tigers (away)')).toBeTruthy();
    expect(getByText('Bears (home)')).toBeTruthy();
    expect(getByText('1. Ann Ace #7')).toBeTruthy();
    expect(getByLabelText('1. Ann Ace #7: 3 at-bats, 2 hits, 1 RBI, 1 walk, 0 strikeouts')).toBeTruthy();
    expect(getByText('Totals')).toBeTruthy();

    expect(getByText('Hal Home')).toBeTruthy();
    // 19 outs is 6.1 innings, never the decimal.
    expect(getByText('6.1')).toBeTruthy();
    expect(queryByText('6.333')).toBeNull();
    expect(getByText('71')).toBeTruthy();
    expect(getByText(/ER \(approx\.\)/)).toBeTruthy();

    // The home side has no at-bats, the away side no pitching.
    expect(getAllByText('No at-bats yet.')).toHaveLength(1);
    expect(getAllByText('No pitching yet.')).toHaveLength(1);
  });

  it('shows empty states for both teams before anything is scored', async () => {
    ready([], []);
    const { getAllByText } = await render(<BoxScoreScreen />);

    expect(getAllByText('No at-bats yet.')).toHaveLength(2);
    expect(getAllByText('No pitching yet.')).toHaveLength(2);
  });

  it('lists players the rosters do not account for under Other players instead of dropping them', async () => {
    ready([{ player_id: 'ghost', ab: 1, h: 0, rbi: 0, bb: 0, k: 1 }], []);
    const { getByText } = await render(<BoxScoreScreen />);

    expect(getByText('Other players')).toBeTruthy();
    expect(getByText('Unknown player')).toBeTruthy();
  });

  it('shows a loading indicator while the data loads', async () => {
    mockedBox.mockReturnValue({ isPending: true, isError: false, error: null, data: undefined });
    const { getByLabelText } = await render(<BoxScoreScreen />);

    expect(getByLabelText('Loading')).toBeTruthy();
  });

  it('shows the error with a retry when loading fails', async () => {
    const refetch = jest.fn();
    mockedBox.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load batting stats. boom'),
      data: undefined,
      refetch,
    });
    const { getByText, getByLabelText } = await render(<BoxScoreScreen />);

    expect(getByText('Could not load batting stats. boom')).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
