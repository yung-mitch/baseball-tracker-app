import { fractionOf, hexToHsv, hsvToHex } from '@/lib/color';

describe('hexToHsv / hsvToHex', () => {
  it.each([
    ['#FF0000', { h: 0, s: 1, v: 1 }],
    ['#00FF00', { h: 120, s: 1, v: 1 }],
    ['#0000FF', { h: 240, s: 1, v: 1 }],
    ['#FFFFFF', { h: 0, s: 0, v: 1 }],
    ['#000000', { h: 0, s: 0, v: 0 }],
  ])('reads %s', (hex, hsv) => {
    expect(hexToHsv(hex)).toEqual(hsv);
  });

  it.each(['#1F6FEB', '#C8102E', '#7A7A7A', '#00843D', '#FDB827'])('round-trips %s', (hex) => {
    expect(hsvToHex(hexToHsv(hex)!)).toBe(hex);
  });

  it('accepts lower case and surrounding space, and rejects anything else', () => {
    expect(hexToHsv(' #ff0000 ')).toEqual({ h: 0, s: 1, v: 1 });
    expect(hexToHsv('#F00')).toBeNull();
    expect(hexToHsv('red')).toBeNull();
    expect(hexToHsv('')).toBeNull();
  });

  it('clamps and wraps out-of-range values', () => {
    expect(hsvToHex({ h: 360, s: 1, v: 1 })).toBe('#FF0000');
    expect(hsvToHex({ h: -120, s: 1, v: 1 })).toBe('#0000FF');
    expect(hsvToHex({ h: 0, s: 2, v: -1 })).toBe('#000000');
  });
});

describe('fractionOf', () => {
  it('maps a position into 0–1 and clamps outside the track', () => {
    expect(fractionOf(50, 200)).toBe(0.25);
    expect(fractionOf(-10, 200)).toBe(0);
    expect(fractionOf(500, 200)).toBe(1);
    expect(fractionOf(10, 0)).toBe(0);
  });
});
