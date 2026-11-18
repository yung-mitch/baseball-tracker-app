import { act, fireEvent, render } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { ConfirmHost } from '@/components/ConfirmHost';
import { confirmAction, confirmDestructive } from '@/lib/confirm';

const OPTIONS = { title: 'End the game?', message: 'Final score 3-2.', confirmLabel: 'End game' };

describe('ConfirmHost (web)', () => {
  const originalOS = Platform.OS;
  beforeEach(() => {
    Platform.OS = 'web';
  });
  afterEach(() => {
    Platform.OS = originalOS;
  });

  it('shows nothing until asked', async () => {
    const ui = await render(<ConfirmHost />);
    expect(ui.queryByText('End the game?')).toBeNull();
  });

  it('shows the question in the app and runs the action only on confirm', async () => {
    const ui = await render(<ConfirmHost />);
    const onConfirm = jest.fn();

    await act(async () => confirmAction(OPTIONS, onConfirm));
    expect(ui.getByText('End the game?')).toBeTruthy();
    expect(ui.getByText('Final score 3-2.')).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('End game'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(ui.queryByText('End the game?')).toBeNull();
  });

  it('closes without acting on Cancel', async () => {
    const ui = await render(<ConfirmHost />);
    const onConfirm = jest.fn();

    await act(async () => confirmDestructive({ ...OPTIONS, confirmLabel: 'Delete' }, onConfirm));
    // Cancel button and the scrim both carry the label; the button is the last one.
    const cancels = ui.getAllByLabelText('Cancel');
    await fireEvent.press(cancels[cancels.length - 1]);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(ui.queryByText('End the game?')).toBeNull();
  });
});
