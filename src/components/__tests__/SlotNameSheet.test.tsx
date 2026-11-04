import { fireEvent, render } from '@testing-library/react-native';

import { SlotNameSheet } from '@/components/SlotNameSheet';
import { useLightRoster, useNameSlot } from '@/lib/game-api';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/game-api', () => ({
  useLightRoster: jest.fn(),
  useNameSlot: jest.fn(),
}));

const mutate = jest.fn();
const onClose = jest.fn();

function setup(slot = 3, picks: unknown[] = []) {
  (useLightRoster as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: picks });
  (useNameSlot as jest.Mock).mockReturnValue({
    mutate,
    isPending: false,
    isError: false,
    error: null,
    reset: jest.fn(),
  });
  return render(
    <SlotNameSheet visible gameId="g1" teamId="t1" teamName="Hawks" slot={slot} version={9} onClose={onClose} />
  );
}

beforeEach(() => jest.clearAllMocks());

describe('SlotNameSheet', () => {
  it('sends p_player_id for a quick pick', async () => {
    const { getByLabelText } = await setup(3, [
      { playerId: 'p1', firstName: 'Jake', lastName: null, jersey: '7', lastSeen: '2026-10-01' },
    ]);
    await fireEvent.press(getByLabelText('Jake #7'));
    expect(mutate).toHaveBeenCalledWith(
      { teamId: 't1', slot: 3, expectedVersion: 9, playerId: 'p1' },
      expect.any(Object)
    );
  });

  it('sends only the jersey when only a jersey is typed', async () => {
    const { getByLabelText } = await setup();
    await fireEvent.changeText(getByLabelText('Jersey'), '7');
    await fireEvent.press(getByLabelText('Save'));
    const [vars] = mutate.mock.calls[0];
    expect(vars).toEqual({ teamId: 't1', slot: 3, expectedVersion: 9, jersey: '7' });
  });

  it('sends the typed names', async () => {
    const { getByLabelText } = await setup();
    await fireEvent.changeText(getByLabelText('First name'), ' Jake ');
    await fireEvent.changeText(getByLabelText('Last name'), 'Nolan');
    await fireEvent.press(getByLabelText('Save'));
    expect(mutate.mock.calls[0][0]).toEqual({
      teamId: 't1',
      slot: 3,
      expectedVersion: 9,
      firstName: 'Jake',
      lastName: 'Nolan',
    });
  });

  it('disables Save while everything is empty', async () => {
    const { getByLabelText } = await setup();
    expect(getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(getByLabelText('Save'));
    expect(mutate).not.toHaveBeenCalled();
  });

  it('titles the pitcher slot', async () => {
    const { getByText } = await setup(0);
    expect(getByText('Name the pitcher')).toBeTruthy();
  });
});
