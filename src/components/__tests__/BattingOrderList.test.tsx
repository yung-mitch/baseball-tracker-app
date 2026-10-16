import { render } from '@testing-library/react-native';

import { BattingOrderList } from '@/components/BattingOrderList';
import { CountBadge } from '@/components/CountBadge';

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

    expect(getByText('8. Ann Ace #7')).toBeTruthy();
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

    expect(getByText('1. Unknown player')).toBeTruthy();
  });
});

describe('CountBadge', () => {
  it('writes out the count so colour is never the only signal', async () => {
    const { getByLabelText, getByTestId } = await render(
      <CountBadge balls={3} strikes={1} fouls={0} />
    );

    expect(getByLabelText('Count: 3 balls, 1 strike, 0 fouls')).toBeTruthy();
    expect(getByTestId('count-balls')).toHaveTextContent('B3');
    expect(getByTestId('count-strikes')).toHaveTextContent('S1');
  });
});
