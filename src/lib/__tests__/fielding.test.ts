import { creditsForSequence, errorCredit, formatFielding } from '@/lib/fielding';

describe('creditsForSequence', () => {
  it('gives earlier fielders an assist and the last one the putout', () => {
    expect(creditsForSequence([6, 3], 1)).toEqual([
      { position: 6, credit: 'assist' },
      { position: 3, credit: 'putout' },
    ]);
  });

  it('gives a lone fielder the putout', () => {
    expect(creditsForSequence([8], 1)).toEqual([{ position: 8, credit: 'putout' }]);
  });

  it('returns nothing for no fielders or no outs', () => {
    expect(creditsForSequence([], 1)).toEqual([]);
    expect(creditsForSequence([6, 3], 0)).toEqual([]);
  });
});

describe('errorCredit', () => {
  it('is an error credit at the position', () => {
    expect(errorCredit(6)).toEqual({ position: 6, credit: 'error' });
  });
});

describe('formatFielding', () => {
  it('writes a putout sequence as 6-4-3', () => {
    expect(formatFielding(creditsForSequence([6, 4, 3], 1))).toBe('6-4-3');
  });

  it('writes an error as E6', () => {
    expect(formatFielding([errorCredit(6)])).toBe('E6');
  });

  it('is empty for no credits', () => {
    expect(formatFielding([])).toBe('');
  });
});
