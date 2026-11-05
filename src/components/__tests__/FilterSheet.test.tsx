import { fireEvent, render } from '@testing-library/react-native';
import { Text } from 'react-native';

import { FilterSheet, filterButtonLabel } from '@/components/FilterSheet';

describe('filterButtonLabel', () => {
  it('says Filters for none and adds the count otherwise', () => {
    expect(filterButtonLabel(0)).toBe('Filters');
    expect(filterButtonLabel(2)).toBe('Filters · 2');
  });
});

describe('FilterSheet', () => {
  it('shows its children only once the button is pressed, and Done hides them', async () => {
    const ui = await render(
      <FilterSheet activeCount={1}>
        <Text>Inside</Text>
      </FilterSheet>
    );
    expect(ui.queryByText('Inside')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Filters · 1'));
    expect(ui.getByText('Inside')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Done'));
    expect(ui.queryByText('Inside')).toBeNull();
  });
});
