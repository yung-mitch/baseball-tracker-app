import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { BattingOrderList } from '@/components/BattingOrderList';
import { CountBadge, CountBeads } from '@/components/CountBadge';

const PLAYERS = new Map([
  ['p1', { name: 'Ann Ace', jersey: '7' }],
  ['p2', { name: 'Bo Bat', jersey: null }],
]);

describe('BattingOrderList', () => {
  it('shows batting order, name and jersey, and skips null entries', async () => {
    const { getByText, queryByTestId } = await render(
      <BattingOrderList
        batter={{ player_id: 'p1', batting_order: 8 }}
        onDeck={{ player_id: 'p2', batting_order: 9 }}
        inHole={null}
        players={PLAYERS}
      />
    );

    // The batter large, jersey first as the scorebook names people; the next batter on one line.
    expect(getByText('At bat · 8th')).toBeTruthy();
    expect(getByText('#7 Ann Ace')).toBeTruthy();
    expect(getByText('9. Bo Bat')).toBeTruthy();
    expect(queryByTestId('batting-hole')).toBeNull();
  });

  it('falls back for a player it cannot resolve', async () => {
    const { getByText } = await render(
      <BattingOrderList
        batter={{ player_id: 'missing', batting_order: 1 }}
        onDeck={null}
        inHole={null}
        players={PLAYERS}
      />
    );

    expect(getByText('At bat · 1st')).toBeTruthy();
    expect(getByText('Unknown player')).toBeTruthy();
  });
});

describe('CountBadge', () => {
  it('writes out the count so colour is never the only signal', async () => {
    const { getByLabelText, getByText } = await render(
      <CountBadge balls={3} strikes={1} fouls={0} outs={2} />
    );

    expect(getByLabelText('Count: 3 balls, 1 strike, 0 fouls')).toBeTruthy();
    expect(getByText('3-1')).toBeTruthy();
    expect(getByLabelText('2 outs')).toBeTruthy();
  });

  it('adds the fouls to the figures when there are any', async () => {
    const { getByText } = await render(<CountBadge balls={1} strikes={2} fouls={3} />);
    expect(getByText('1-2 · 3F')).toBeTruthy();
  });
});

describe('CountBeads', () => {
  it('draws balls, strikes and outs as labelled 64 pt modules', async () => {
    const { getByLabelText, getByTestId } = await render(
      <CountBeads balls={2} strikes={1} fouls={0} outs={1} />
    );

    expect(getByLabelText('Count: 2 balls, 1 strike, 0 fouls')).toBeTruthy();
    expect(getByLabelText('1 out')).toBeTruthy();
    for (const id of ['count-balls', 'count-strikes', 'count-outs']) {
      expect(StyleSheet.flatten(getByTestId(id).props.style).height).toBe(64);
    }
    expect(getByTestId('count-balls')).toHaveTextContent('Balls');
    expect(getByTestId('count-outs')).toHaveTextContent('Outs');
  });
});
