import { fireEvent, render } from '@testing-library/react-native';

import { FIELD_LABEL, FIELD_VIEW, Field, describeField } from '@/components/Field';

describe('Field', () => {
  it('is labelled for assistive tech and reports when nothing is marked', async () => {
    const { getByLabelText } = await render(<Field value={null} onChange={jest.fn()} />);

    expect(getByLabelText(FIELD_LABEL).props.accessibilityValue).toEqual({ text: 'No location marked' });
  });

  it('converts a tap into 0..1 landing coordinates over the whole drawing', async () => {
    const onChange = jest.fn();
    const { getByLabelText } = await render(<Field value={null} onChange={onChange} />);

    await fireEvent.press(getByLabelText(FIELD_LABEL), {
      nativeEvent: { locationX: FIELD_VIEW.width / 2, locationY: FIELD_VIEW.height / 2 },
    });

    expect(onChange).toHaveBeenCalledWith({ landing_x: 0.5, landing_y: 0.5 });
  });

  it('scales taps back to drawing units when laid out larger than the drawing', async () => {
    const onChange = jest.fn();
    const { getByLabelText, getByTestId } = await render(<Field value={null} onChange={onChange} />);

    await fireEvent(getByTestId('field-area'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: FIELD_VIEW.width * 2, height: FIELD_VIEW.height * 2 } },
    });
    await fireEvent.press(getByLabelText(FIELD_LABEL), {
      nativeEvent: { locationX: FIELD_VIEW.width * 0.5, locationY: FIELD_VIEW.height * 0.25 },
    });

    // Half the width of a drawing shown at 2x is a quarter of the way across.
    expect(onChange).toHaveBeenCalledWith({ landing_x: 0.25, landing_y: 0.125 });
  });

  it('clamps a tap outside the drawing to the edge', async () => {
    const onChange = jest.fn();
    const { getByLabelText } = await render(<Field value={null} onChange={onChange} />);

    await fireEvent.press(getByLabelText(FIELD_LABEL), {
      nativeEvent: { locationX: -20, locationY: 5000 },
    });

    expect(onChange).toHaveBeenCalledWith({ landing_x: 0, landing_y: 1 });
  });

  it('announces the marked spot', async () => {
    const { getByLabelText } = await render(
      <Field value={{ landing_x: 0.5, landing_y: 0.25 }} onChange={jest.fn()} />
    );

    expect(getByLabelText(FIELD_LABEL).props.accessibilityValue).toEqual({
      text: 'Marked in the outfield, center field',
    });
  });
});

describe('describeField', () => {
  it('names the infield, the outfield lanes and foul territory', () => {
    expect(describeField({ landing_x: 0.5, landing_y: 0.6 })).toBe('Marked in the infield, up the middle');
    expect(describeField({ landing_x: 0.62, landing_y: 0.7 })).toBe('Marked in the infield, right side');
    expect(describeField({ landing_x: 0.25, landing_y: 0.35 })).toBe('Marked in the outfield, left field');
    expect(describeField({ landing_x: 0.75, landing_y: 0.35 })).toBe('Marked in the outfield, right field');
    expect(describeField({ landing_x: 0.02, landing_y: 0.9 })).toBe('Marked in foul territory, left');
    expect(describeField({ landing_x: 0.98, landing_y: 0.6 })).toBe('Marked in foul territory, right');
  });

  it('names the band beyond the fence by lane', () => {
    expect(describeField({ landing_x: 0.5, landing_y: 5 / FIELD_VIEW.height })).toBe(
      'Marked over the fence, center field'
    );
    expect(describeField({ landing_x: 0.2, landing_y: 10 / FIELD_VIEW.height })).toBe(
      'Marked over the fence, left field'
    );
    expect(describeField({ landing_x: 0.8, landing_y: 10 / FIELD_VIEW.height })).toBe(
      'Marked over the fence, right field'
    );
  });

  it('tap just inside the fence top is outfield, center', () => {
    expect(describeField({ landing_x: 0.5, landing_y: 40 / FIELD_VIEW.height })).toBe(
      'Marked in the outfield, center field'
    );
  });
});

describe('Field over the fence', () => {
  it('top-center tap is over the fence, center field, and not clamped', async () => {
    const onChange = jest.fn();
    const { getByLabelText } = await render(<Field value={null} onChange={onChange} />);

    await fireEvent.press(getByLabelText(FIELD_LABEL), {
      nativeEvent: { locationX: FIELD_VIEW.width / 2, locationY: 8 },
    });

    const next = onChange.mock.calls[0][0];
    expect(next.landing_y).toBeCloseTo(8 / FIELD_VIEW.height);
    expect(next.landing_y).toBeGreaterThan(0);
    expect(describeField(next)).toBe('Marked over the fence, center field');
  });
});
