import { fireEvent, render } from '@testing-library/react-native';

import { LineupBuilder } from '@/components/lineup-editor';
import { emptyDraft } from '@/lib/lineup';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

describe('LineupBuilder extra hitters', () => {
  it('offers Remove last extra hitter only beyond nine slots', async () => {
    const onChange = jest.fn();
    const nine = await render(<LineupBuilder candidates={[]} value={emptyDraft(9)} onChange={onChange} />);
    expect(nine.getByLabelText('Add extra hitter')).toBeTruthy();
    expect(nine.queryByLabelText('Remove last extra hitter')).toBeNull();
    expect(nine.getByText("Extra hitters bat but don't field (DH or EH).")).toBeTruthy();
    nine.unmount();

    const ten = await render(<LineupBuilder candidates={[]} value={emptyDraft(10)} onChange={onChange} />);
    await fireEvent.press(ten.getByLabelText('Remove last extra hitter'));
    expect(onChange).toHaveBeenCalledWith(emptyDraft(9));
  });
});
