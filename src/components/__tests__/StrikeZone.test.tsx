import { fireEvent, render } from '@testing-library/react-native';

import { StrikeZone, ZONE_LABEL, ZONE_RECT, ZONE_VIEW, describeZone } from '@/components/StrikeZone';

describe('StrikeZone', () => {
  it('is labelled for assistive tech and reports when nothing is marked', async () => {
    const { getByLabelText } = await render(<StrikeZone value={null} onChange={jest.fn()} />);

    const zone = getByLabelText(ZONE_LABEL);
    expect(zone.props.accessibilityValue).toEqual({ text: 'No location marked' });
  });

  it('converts a tap into zone-relative coordinates', async () => {
    const onChange = jest.fn();
    const { getByLabelText } = await render(<StrikeZone value={null} onChange={onChange} />);

    await fireEvent.press(getByLabelText(ZONE_LABEL), {
      nativeEvent: { locationX: ZONE_RECT.x, locationY: ZONE_RECT.y },
    });

    expect(onChange).toHaveBeenCalledWith({ zone_x: 0, zone_y: 0 });
  });

  it('scales taps back to drawing units when it is laid out larger than the drawing', async () => {
    const onChange = jest.fn();
    const { getByLabelText, getByTestId } = await render(<StrikeZone value={null} onChange={onChange} />);

    // Twice the drawing size, so a tap at 2x the zone centre is still the zone centre.
    await fireEvent(getByTestId('strike-zone-area'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: ZONE_VIEW.width * 2, height: ZONE_VIEW.height * 2 } },
    });
    await fireEvent.press(getByLabelText(ZONE_LABEL), {
      nativeEvent: { locationX: (ZONE_RECT.x + ZONE_RECT.width / 2) * 2, locationY: (ZONE_RECT.y + ZONE_RECT.height / 2) * 2 },
    });

    expect(onChange).toHaveBeenCalledWith({ zone_x: 0.5, zone_y: 0.5 });
  });

  it('announces the marker position', async () => {
    const { getByLabelText } = await render(
      <StrikeZone value={{ zone_x: 0.1, zone_y: 0.9 }} onChange={jest.fn()} />
    );

    expect(getByLabelText(ZONE_LABEL).props.accessibilityValue).toEqual({
      text: 'Marked in the strike zone, low left',
    });
  });
});

describe('describeZone', () => {
  it('describes in-zone, edge and ball-area locations', () => {
    expect(describeZone(null)).toBe('No location marked');
    expect(describeZone({ zone_x: 0.5, zone_y: 0.5 })).toBe('Marked in the middle of the strike zone');
    expect(describeZone({ zone_x: 0.9, zone_y: 0.1 })).toBe('Marked in the strike zone, high right');
    expect(describeZone({ zone_x: 1.2, zone_y: 0.5 })).toBe('Marked outside the strike zone, right');
    expect(describeZone({ zone_x: -0.1, zone_y: 1.3 })).toBe('Marked outside the strike zone, low left');
    expect(describeZone({ zone_x: 0.5, zone_y: -0.2 })).toBe('Marked outside the strike zone, high');
  });
});
