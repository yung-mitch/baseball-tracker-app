import { render } from '@testing-library/react-native';

import { Diamond } from '@/components/Diamond';

const NONE = { first: null, second: null, third: null };

describe('Diamond', () => {
  it.each([
    ['empty bases', NONE, 'Bases empty'],
    ['a runner on first', { ...NONE, first: 'a' }, 'Runner on first'],
    ['runners on first and third', { ...NONE, first: 'a', third: 'c' }, 'Runners on first and third'],
    ['loaded bases', { first: 'a', second: 'b', third: 'c' }, 'Bases loaded'],
  ])('labels %s for assistive tech', async (_name, runners, label) => {
    const { getByLabelText } = await render(<Diamond runners={runners} />);

    expect(getByLabelText(label)).toBeTruthy();
  });
});
