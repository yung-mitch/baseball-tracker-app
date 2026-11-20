import { fireEvent, render } from '@testing-library/react-native';

import { FieldingPicker, tapOrder } from '@/components/FieldingPicker';

it('marks an optional picker "(optional)" and the required "Error by" one not', async () => {
  const optional = await render(<FieldingPicker title="Fielded by" mode="sequence" value={[]} onChange={jest.fn()} />);
  expect(optional.getByText('Fielded by (optional)')).toBeTruthy();
  await optional.unmount();

  const required = await render(<FieldingPicker title="Error by" mode="single" value={[]} onChange={jest.fn()} />);
  expect(required.getByText('Error by')).toBeTruthy();
  expect(required.queryByText(/optional/)).toBeNull();
});

it('numbers the fielders on the field in the order tapped, with Undo and Clear (D-156)', async () => {
  const onChange = jest.fn();
  const ui = await render(<FieldingPicker title="Fielded by" mode="sequence" value={[6, 4, 3]} onChange={onChange} />);
  expect(ui.getByText('Fielded by: 6-4-3')).toBeTruthy();
  expect(ui.getByLabelText('Fielded by 6 SS').props.accessibilityHint).toBe('Selected, number 1');
  expect(ui.getByLabelText('Fielded by 3 1B').props.accessibilityHint).toBe('Selected, number 3');
  expect(ui.getByText('2')).toBeTruthy();

  await fireEvent.press(ui.getByLabelText('Fielded by 6 SS'));
  expect(onChange).toHaveBeenLastCalledWith([6, 4, 3, 6]);
  await fireEvent.press(ui.getByLabelText('Remove the last fielder'));
  expect(onChange).toHaveBeenLastCalledWith([6, 4]);
  await fireEvent.press(ui.getByLabelText('Clear fielders'));
  expect(onChange).toHaveBeenLastCalledWith([]);
});

it('picks and clears one fielder for an error', async () => {
  const onChange = jest.fn();
  const ui = await render(<FieldingPicker title="Error by" mode="single" value={[5]} onChange={onChange} />);
  await fireEvent.press(ui.getByLabelText('Error by 5 3B'));
  expect(onChange).toHaveBeenLastCalledWith([]);
  await fireEvent.press(ui.getByLabelText('Error by 6 SS'));
  expect(onChange).toHaveBeenLastCalledWith([6]);
  expect(ui.queryByLabelText('Clear fielders')).toBeNull();
});

it('lists a position once per tap', () => {
  expect(tapOrder([6, 4, 6], 6)).toEqual([1, 3]);
  expect(tapOrder([6, 4, 6], 3)).toEqual([]);
});
