import { render } from '@testing-library/react-native';

import { FieldingPicker } from '@/components/FieldingPicker';

it('marks an optional picker "(optional)" and the required "Error by" one not', async () => {
  const optional = await render(<FieldingPicker title="Fielded by" mode="sequence" value={[]} onChange={jest.fn()} />);
  expect(optional.getByText('Fielded by (optional)')).toBeTruthy();
  await optional.unmount();

  const required = await render(<FieldingPicker title="Error by" mode="single" value={[]} onChange={jest.fn()} />);
  expect(required.getByText('Error by')).toBeTruthy();
  expect(required.queryByText(/optional/)).toBeNull();
});
