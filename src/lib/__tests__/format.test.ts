import { formatInnings } from '@/lib/format';

describe('formatInnings', () => {
  it.each([
    [0, '0.0'],
    [1, '0.1'],
    [2, '0.2'],
    [3, '1.0'],
    [18, '6.0'],
    [19, '6.1'],
    [20, '6.2'],
  ])('formats %i outs as %s', (outs, expected) => {
    expect(formatInnings(outs)).toBe(expected);
  });

  it('rejects negative, fractional, and non-finite outs', () => {
    expect(() => formatInnings(-1)).toThrow('whole number');
    expect(() => formatInnings(1.5)).toThrow('whole number');
    expect(() => formatInnings(Number.NaN)).toThrow('whole number');
    expect(() => formatInnings(Number.POSITIVE_INFINITY)).toThrow('whole number');
  });
});
