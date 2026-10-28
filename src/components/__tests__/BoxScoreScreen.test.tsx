import { fireEvent, render } from '@testing-library/react-native';

import BoxScoreScreen from '@/app/game/[id]/box-score';
import { buildBoxScore } from '@/lib/box-score';
import { useBoxScore } from '@/lib/game-api';

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'g1' }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/game-api', () => ({
  useBoxScore: jest.fn(),
  useGameState: () => ({ data: { status: 'final' } }),
}));
jest.mock('@/hooks/use-live-game', () => ({ useLiveGame: jest.fn() }));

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
      [{ player_id: 'a-1', ab: 3, h: 2, rbi: 1, bb: 1, k: 0, sb: 0, cs: 0 }],
      [{ player_id: 'h-1', outs_recorded: 19, h: 4, r: 2, er: 1, bb: 1, k: 5, pitches: 71, wp: 0, bk: 0 }]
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

  it('keeps each table in its own horizontal scroller, so a narrow screen never scrolls the page sideways', async () => {
    ready(
      [{ player_id: 'a-1', ab: 3, h: 2, rbi: 1, bb: 1, k: 0, sb: 0, cs: 0 }],
      [{ player_id: 'h-1', outs_recorded: 19, h: 4, r: 2, er: 1, bb: 1, k: 5, pitches: 71, wp: 0, bk: 0 }]
    );
    const { getAllByTestId } = await render(<BoxScoreScreen />);

    for (const id of ['batting-table', 'pitching-table']) {
      for (const table of getAllByTestId(id)) expect(table.props.horizontal).toBe(true);
    }
  });

  it('shows "Scroll for more" only on a table wider than its view', async () => {
    ready(
      [{ player_id: 'a-1', ab: 3, h: 2, rbi: 1, bb: 1, k: 0, sb: 0, cs: 0 }],
      [{ player_id: 'h-1', outs_recorded: 19, h: 4, r: 2, er: 1, bb: 1, k: 5, pitches: 71, wp: 0, bk: 0 }]
    );
    const { getAllByTestId, queryByText, getByText } = await render(<BoxScoreScreen />);
    expect(queryByText('Scroll for more →')).toBeNull();

    const [pitching] = getAllByTestId('pitching-table');
    await fireEvent(pitching, 'layout', { nativeEvent: { layout: { width: 343, height: 80 } } });
    await fireEvent(pitching, 'contentSizeChange', 400, 80);
    expect(getByText('Scroll for more →')).toBeTruthy();

    await fireEvent(pitching, 'contentSizeChange', 343, 80);
    expect(queryByText('Scroll for more →')).toBeNull();
  });

  it('shows empty states for both teams before anything is scored', async () => {
    ready([], []);
    const { getAllByText } = await render(<BoxScoreScreen />);

    expect(getAllByText('No at-bats yet.')).toHaveLength(2);
    expect(getAllByText('No pitching yet.')).toHaveLength(2);
  });

  it('lists players the rosters do not account for under Other players instead of dropping them', async () => {
    ready([{ player_id: 'ghost', ab: 1, h: 0, rbi: 0, bb: 0, k: 1, sb: 0, cs: 0 }], []);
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
    const { getByText, getByLabelText, queryByText } = await render(<BoxScoreScreen />);

    // Plain words, never the query's own text.
    expect(queryByText(/boom/)).toBeNull();
    expect(getByText("Couldn't load the box score. Check your connection and try again.")).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('shows the baserunning notes under each team: stolen bases, caught stealing, wild pitches and balks', async () => {
    ready(
      [
        { player_id: 'a-1', ab: 3, h: 2, rbi: 1, bb: 1, k: 0, sb: 2, cs: 1 },
        { player_id: 'h-1', ab: 2, h: 0, rbi: 0, bb: 0, k: 1, sb: 1, cs: 0 },
      ],
      [{ player_id: 'h-1', outs_recorded: 19, h: 4, r: 2, er: 1, bb: 1, k: 5, pitches: 71, wp: 3, bk: 1 }]
    );
    const { getByText, getByLabelText } = await render(<BoxScoreScreen />);

    expect(getByText('SB: Ann Ace 2')).toBeTruthy();
    expect(getByText('CS: Ann Ace')).toBeTruthy();
    expect(getByText('SB: Hal Home')).toBeTruthy();
    expect(getByText('WP: Hal Home 3')).toBeTruthy();
    expect(getByText('BK: Hal Home')).toBeTruthy();
    expect(getByLabelText('Stolen bases: Ann Ace 2')).toBeTruthy();
    expect(getByLabelText('Wild pitches: Hal Home 3')).toBeTruthy();
  });

  it('shows no note nobody earned', async () => {
    ready(
      [{ player_id: 'a-1', ab: 3, h: 2, rbi: 1, bb: 1, k: 0, sb: 0, cs: 0 }],
      [{ player_id: 'h-1', outs_recorded: 19, h: 4, r: 2, er: 1, bb: 1, k: 5, pitches: 71, wp: 0, bk: 0 }]
    );
    const { queryByText } = await render(<BoxScoreScreen />);

    expect(queryByText(/^SB:/)).toBeNull();
    expect(queryByText(/^CS:/)).toBeNull();
    expect(queryByText(/^WP:/)).toBeNull();
    expect(queryByText(/^BK:/)).toBeNull();
  });
});
