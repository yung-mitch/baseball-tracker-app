import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { RunnerRow, choicesFor } from '@/components/RunnerRow';
import type { Advance } from '@/lib/advances';

const adv = (from_base: Advance['from_base'], to_base: Advance['to_base'], is_out = false): Advance => ({
  runner_id: 'r',
  from_base,
  to_base,
  is_out,
  advance_reason: 'hit',
});

const labels = (from: Advance['from_base']) => choicesFor(from).map((c) => c.label);

describe('choicesFor', () => {
  it('offers only bases at or past the current one', () => {
    expect(labels(0)).toEqual(['1st', '2nd', '3rd', 'Scores', 'Out']);
    expect(labels(1)).toEqual(['Stay', '2nd', '3rd', 'Scores', 'Out']);
    expect(labels(2)).toEqual(['Stay', '3rd', 'Scores', 'Out']);
    expect(labels(3)).toEqual(['Stay', 'Scores', 'Out']);
  });
});

describe('RunnerRow', () => {
  it('marks the selected choice by weight as well as state', async () => {
    const { getByLabelText, getByText } = await render(
      <RunnerRow label="On 1st: Sam R." advance={adv(1, 3)} onChange={jest.fn()} />
    );

    expect(getByLabelText('On 1st: Sam R. to 3rd').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true })
    );
    expect(getByLabelText('On 1st: Sam R. stays').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false })
    );
    // The picked segment is raised and bold, so it never reads by color alone.
    expect(StyleSheet.flatten(getByText('3rd').props.style).fontFamily).toBe('PublicSans_800ExtraBold');
    expect(StyleSheet.flatten(getByText('Stay').props.style).fontFamily).toBe('PublicSans_700Bold');
  });

  it('shows a runner who holds as Stay', async () => {
    const { getByLabelText } = await render(
      <RunnerRow label="On 3rd: Al B." advance={adv(3, 3)} onChange={jest.fn()} />
    );

    expect(getByLabelText('On 3rd: Al B. stays').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true })
    );
  });

  it('reports a base, Home, Out and Stay as the right advance', async () => {
    const onChange = jest.fn();
    const { getByLabelText } = await render(
      <RunnerRow label="On 1st: Sam R." advance={adv(1, 2)} onChange={onChange} />
    );

    await fireEvent.press(getByLabelText('On 1st: Sam R. scores'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ to_base: 4, is_out: false }));

    await fireEvent.press(getByLabelText('On 1st: Sam R. is out'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ to_base: null, is_out: true }));

    await fireEvent.press(getByLabelText('On 1st: Sam R. stays'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ to_base: 1, is_out: false }));
  });

  it('selects Out for an out runner and lets the batter be put out', async () => {
    const onChange = jest.fn();
    const { getByLabelText } = await render(
      <RunnerRow label="Batter: Ann A." advance={adv(0, null, true)} onChange={onChange} />
    );

    expect(getByLabelText('Batter: Ann A. is out').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true })
    );
    await fireEvent.press(getByLabelText('Batter: Ann A. to 2nd'));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ from_base: 0, to_base: 2, is_out: false }));
  });
});
