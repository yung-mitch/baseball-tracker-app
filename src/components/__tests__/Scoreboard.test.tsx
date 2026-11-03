import { render, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { Scoreboard } from '@/components/Scoreboard';

const LINESCORE = [
  { inning: 1, half: 'top', runs: 1 },
  { inning: 1, half: 'bottom', runs: 0 },
  { inning: 2, half: 'top', runs: 0 },
  { inning: 2, half: 'bottom', runs: 3 },
  { inning: 3, half: 'top', runs: 2 },
] as const;

const BASE = {
  linescore: LINESCORE,
  away: { name: 'Tigers', abbreviation: 'TIG', primaryColor: '#FFD600' },
  home: { name: 'Bears', abbreviation: null, primaryColor: '#1A237E' },
};

const TOP_OF_THIRD = { inning: 3, half: 'top', score: { away: 3, home: 3 } } as const;

describe('Scoreboard', () => {
  it('renders the runs for each played half inning and the R totals', async () => {
    const { getByTestId } = await render(<Scoreboard {...BASE} state={TOP_OF_THIRD} />);

    expect(getByTestId('cell-away-1')).toHaveTextContent('1');
    expect(getByTestId('cell-home-1')).toHaveTextContent('0');
    expect(getByTestId('cell-away-2')).toHaveTextContent('0');
    expect(getByTestId('cell-home-2')).toHaveTextContent('3');
    expect(getByTestId('cell-away-3')).toHaveTextContent('2');
    expect(getByTestId('total-away')).toHaveTextContent('3');
    expect(getByTestId('total-home')).toHaveTextContent('3');
  });

  it('shows the team names', async () => {
    const { getByText } = await render(<Scoreboard {...BASE} state={TOP_OF_THIRD} />);

    expect(getByText('Tigers')).toBeTruthy();
    expect(getByText('Bears')).toBeTruthy();
  });

  it('shows each team badge, with the default abbreviation when there is none', async () => {
    const { getAllByText } = await render(<Scoreboard {...BASE} state={TOP_OF_THIRD} />);

    const hidden = { includeHiddenElements: true } as const;
    // The crest comes first; the line score repeats the abbreviation in the score card's ink.
    expect(StyleSheet.flatten(getAllByText('TIG', hidden)[0].props.style).color).toBe('#000000');
    expect(StyleSheet.flatten(getAllByText('BEA', hidden)[0].props.style).color).toBe('#FFFFFF');
  });

  it('marks only the current half inning cell as selected', async () => {
    const { getByTestId } = await render(<Scoreboard {...BASE} state={TOP_OF_THIRD} />);

    expect(getByTestId('cell-away-3').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true })
    );
    expect(getByTestId('cell-home-3').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false })
    );
    expect(getByTestId('cell-away-2').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false })
    );
  });

  it('leaves an unplayed half empty rather than showing 0', async () => {
    const { getByTestId } = await render(<Scoreboard {...BASE} state={TOP_OF_THIRD} />);

    expect(getByTestId('cell-home-3')).toHaveTextContent('');
    expect(getByTestId('cell-home-3').props.accessibilityLabel).toBe('Bears, inning 3: not played');
    // Innings that were never reached are empty too.
    expect(getByTestId('cell-away-6')).toHaveTextContent('');
  });

  it('always shows at least six innings', async () => {
    const { queryByTestId } = await render(<Scoreboard {...BASE} state={TOP_OF_THIRD} />);

    expect(queryByTestId('cell-away-6')).toBeTruthy();
    expect(queryByTestId('cell-away-7')).toBeNull();
  });

  it('widens to the current inning in extra innings', async () => {
    const extra = [
      ...LINESCORE,
      { inning: 4, half: 'top', runs: 0 },
      { inning: 4, half: 'bottom', runs: 0 },
      { inning: 5, half: 'top', runs: 0 },
      { inning: 5, half: 'bottom', runs: 0 },
      { inning: 6, half: 'top', runs: 0 },
      { inning: 6, half: 'bottom', runs: 0 },
      { inning: 7, half: 'top', runs: 0 },
      { inning: 7, half: 'bottom', runs: 0 },
      { inning: 8, half: 'top', runs: 1 },
    ] as const;
    const { queryByTestId, getByTestId } = await render(
      <Scoreboard
        {...BASE}
        linescore={extra}
        state={{ inning: 8, half: 'top', score: { away: 4, home: 3 } }}
      />
    );

    expect(queryByTestId('cell-away-8')).toBeTruthy();
    expect(queryByTestId('cell-home-8')).toBeTruthy();
    expect(queryByTestId('cell-away-9')).toBeNull();
    expect(getByTestId('cell-away-8')).toHaveTextContent('1');
    expect(getByTestId('cell-away-8').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true })
    );
  });

  it('renders without a highlighted cell before the game has started', async () => {
    const { getByTestId } = await render(
      <Scoreboard
        {...BASE}
        linescore={[]}
        state={{ inning: null, half: null, score: { away: 0, home: 0 } }}
      />
    );

    expect(getByTestId('cell-away-1').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false })
    );
    expect(getByTestId('total-away')).toHaveTextContent('0');
  });
});

describe('Scoreboard pinned columns', () => {
  it('keeps the team names and the R totals outside the scrolling innings', async () => {
    const { getByTestId, getByText } = await render(<Scoreboard {...BASE} state={TOP_OF_THIRD} />);

    const innings = getByTestId('scoreboard-innings');
    expect(innings.props.horizontal).toBe(true);
    const inside = within(innings);
    expect(inside.getByTestId('cell-away-1')).toBeTruthy();
    expect(inside.queryByTestId('total-away')).toBeNull();
    expect(inside.queryByTestId('total-home')).toBeNull();
    expect(inside.queryByText('TIG')).toBeNull();

    expect(within(getByTestId('scoreboard-names')).getByText('TIG')).toBeTruthy();
    expect(within(getByTestId('scoreboard-totals')).getByTestId('total-home')).toBeTruthy();
    expect(getByText('Bears')).toBeTruthy();
  });
});
