import { formatInnings, fullName, shortPlayerName } from '@/lib/format';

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

describe('shortPlayerName', () => {
  it('shortens the last name to an initial', () => {
    expect(shortPlayerName('Sam Reed')).toBe('Sam R.');
    expect(shortPlayerName('  Mary Ann  Van Dyke ')).toBe('Mary D.');
  });

  it('keeps a single name, and names a missing one', () => {
    expect(shortPlayerName('Cher')).toBe('Cher');
    expect(shortPlayerName(undefined)).toBe('Unknown player');
    expect(shortPlayerName('')).toBe('Unknown player');
  });
});

describe('fullName', () => {
  it('joins the trimmed parts', () => {
    expect(fullName(' Sam ', 'Reed')).toBe('Sam Reed');
  });

  it('leaves out a missing part and names a player with none (a light player)', () => {
    expect(fullName('Sam', null)).toBe('Sam');
    expect(fullName(null, 'Reed')).toBe('Reed');
    expect(fullName(null, null)).toBe('Unnamed player');
    expect(fullName(' ', '')).toBe('Unnamed player');
  });
});
