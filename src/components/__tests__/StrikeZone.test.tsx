import { fireEvent, render } from '@testing-library/react-native';

import {
  batterSide,
  describeZone,
  SIDE_WIDTH,
  StrikeZone,
  ZONE_LABEL,
  ZONE_RECT,
  ZONE_VIEW,
} from '@/components/StrikeZone';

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

    // Twice the drawing size (the batter's room on each side included), so a tap at 2x the zone
    // centre is still the zone centre.
    const fullWidth = ZONE_VIEW.width + SIDE_WIDTH * 2;
    await fireEvent(getByTestId('strike-zone-area'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: fullWidth * 2, height: ZONE_VIEW.height * 2 } },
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

  it('draws the batter on their side of the plate, in the catcher’s view', async () => {
    const right = await render(<StrikeZone value={null} onChange={jest.fn()} bats="R" />);
    expect(right.getByLabelText('Right-handed batter, on the left of the plate')).toBeTruthy();
    right.unmount();

    const left = await render(<StrikeZone value={null} onChange={jest.fn()} bats="L" />);
    expect(left.getByLabelText('Left-handed batter, on the right of the plate')).toBeTruthy();
  });

  it('draws no batter for a switch hitter or an unknown side', async () => {
    for (const bats of ['S', null, undefined] as const) {
      const ui = await render(<StrikeZone value={null} onChange={jest.fn()} bats={bats} />);
      expect(ui.queryByLabelText(/batter, on the/)).toBeNull();
      ui.unmount();
    }
    expect(batterSide('R')).toBe('left');
    expect(batterSide('L')).toBe('right');
    expect(batterSide('S')).toBeNull();
  });
});
