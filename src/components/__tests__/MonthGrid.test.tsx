import { fireEvent, render } from '@testing-library/react-native';

import { MonthGrid } from '@/components/MonthGrid';

it('labels days, marks game days, and reports selections and month changes', async () => {
  const onSelect = jest.fn();
  const onMonthChange = jest.fn();
  const ui = await render(
    <MonthGrid
      year={2026}
      month={12}
      selected="2026-12-05"
      marked={new Set(['2026-12-12'])}
      onSelect={onSelect}
      onMonthChange={onMonthChange}
    />
  );

  expect(ui.getByText('December 2026')).toBeTruthy();
  expect(ui.getByLabelText('December 5, 2026').props.accessibilityState).toMatchObject({ selected: true });
  expect(ui.getByLabelText('December 6, 2026').props.accessibilityState).toMatchObject({ selected: false });
  expect(ui.getByLabelText('December 12, 2026, games')).toBeTruthy();
  expect(ui.queryByLabelText('December 13, 2026, games')).toBeNull();

  await fireEvent.press(ui.getByLabelText('December 6, 2026'));
  expect(onSelect).toHaveBeenCalledWith('2026-12-06');
  await fireEvent.press(ui.getByLabelText('Next month'));
  expect(onMonthChange).toHaveBeenLastCalledWith({ year: 2027, month: 1 });
  await fireEvent.press(ui.getByLabelText('Previous month'));
  expect(onMonthChange).toHaveBeenLastCalledWith({ year: 2026, month: 11 });
});
