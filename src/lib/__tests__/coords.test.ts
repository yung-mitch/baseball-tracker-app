import { fieldFromTap, zoneFromTap } from '@/lib/coords';

const SIZE = { width: 260, height: 230 };
const ZONE = { x: 55, y: 40, width: 150, height: 150 };

describe('zoneFromTap', () => {
  it('maps the centre of the strike zone to (0.5, 0.5)', () => {
    expect(zoneFromTap(130, 115, SIZE, ZONE)).toEqual({ zone_x: 0.5, zone_y: 0.5 });
  });

  it('maps the top-left corner of the strike zone to (0, 0)', () => {
    expect(zoneFromTap(55, 40, SIZE, ZONE)).toEqual({ zone_x: 0, zone_y: 0 });
  });

  it('keeps taps just outside the zone as ball-area values instead of clamping to 1', () => {
    const result = zoneFromTap(235, 115, SIZE, ZONE);
    expect(result.zone_x).toBeCloseTo(1.2, 10);
    expect(result.zone_y).toBeCloseTo(0.5, 10);
  });

  it('clamps far-away taps to [-0.5, 1.5]', () => {
    // (-10 - 55) / 150 is -0.433, inside the limit, so the brief's x of -10 needs a
    // further-out tap to hit the clamp.
    expect(zoneFromTap(-100, 5000, SIZE, ZONE)).toEqual({ zone_x: -0.5, zone_y: 1.5 });
    expect(zoneFromTap(5000, -100, SIZE, ZONE)).toEqual({ zone_x: 1.5, zone_y: -0.5 });
    expect(zoneFromTap(-10, 5000, SIZE, ZONE).zone_x).toBeCloseTo(-0.4333, 3);
  });
});

describe('fieldFromTap', () => {
  const FIELD = { width: 260, height: 190 };

  it('maps the centre of the drawing to (0.5, 0.5)', () => {
    expect(fieldFromTap(130, 95, FIELD)).toEqual({ landing_x: 0.5, landing_y: 0.5 });
  });

  it('puts home plate (bottom centre) at x 0.5 and y near 1', () => {
    expect(fieldFromTap(130, 190, FIELD)).toEqual({ landing_x: 0.5, landing_y: 1 });
  });

  it('clamps taps outside the drawing to the 0..1 edge', () => {
    expect(fieldFromTap(-20, 5000, FIELD)).toEqual({ landing_x: 0, landing_y: 1 });
    expect(fieldFromTap(5000, -20, FIELD)).toEqual({ landing_x: 1, landing_y: 0 });
  });

  it('can be measured against a rectangle inside the drawing', () => {
    const rect = { x: 10, y: 20, width: 200, height: 100 };

    expect(fieldFromTap(110, 70, FIELD, rect)).toEqual({ landing_x: 0.5, landing_y: 0.5 });
    expect(fieldFromTap(0, 0, FIELD, rect)).toEqual({ landing_x: 0, landing_y: 0 });
  });
});
