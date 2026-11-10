import { fireEvent, render } from '@testing-library/react-native';
import { Keyboard, Text } from 'react-native';

import { FormScreen } from '@/components/ui';

describe('FormScreen keyboard handling', () => {
  it('dismisses the keyboard when the background is tapped (new player, add to roster, team forms)', async () => {
    const spy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    const ui = await render(
      <FormScreen>
        <Text>Form</Text>
      </FormScreen>
    );
    await fireEvent.press(ui.getByTestId('dismiss-keyboard'));
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
