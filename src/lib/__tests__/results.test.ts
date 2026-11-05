import { nextGameFor, recordLabel, summaryLine } from '@/lib/results';

const game = (id: string, over: Partial<Parameters<typeof nextGameFor>[0][number]> = {}) => ({
  id,
  status: 'scheduled',
  scheduledAt: '2026-06-10T18:00:00Z',
  homeTeamId: 'a',
  awayTeamId: 'b',
  ...over,
});

describe('nextGameFor', () => {
  const after = '2026-06-01T18:00:00Z';

  it('skips games that are not scheduled', () => {
    const games = ['cancelled', 'postponed', 'final', 'in_progress'].map((status, i) =>
      game(`x${i}`, { status })
    );
    expect(nextGameFor(games, 'a', after)).toBeNull();
  });

  it('skips earlier games, the same instant and games with no time', () => {
    const games = [
      game('early', { scheduledAt: '2026-05-30T18:00:00Z' }),
      game('same', { scheduledAt: after }),
      game('none', { scheduledAt: null }),
    ];
    expect(nextGameFor(games, 'a', after)).toBeNull();
  });

  it('skips games the team is not in', () => {
    expect(nextGameFor([game('g', { homeTeamId: 'c', awayTeamId: 'd' })], 'a', after)).toBeNull();
  });

  it('picks the earliest later game, home or away', () => {
    const games = [
      game('late', { scheduledAt: '2026-06-20T18:00:00Z' }),
      game('soon', { scheduledAt: '2026-06-05T18:00:00Z', homeTeamId: 'c', awayTeamId: 'a' }),
      game('mid', { scheduledAt: '2026-06-10T18:00:00Z' }),
    ];
    expect(nextGameFor(games, 'a', after)?.id).toBe('soon');
  });

  it('returns null with no games', () => {
    expect(nextGameFor([], 'a', after)).toBeNull();
  });
});

describe('recordLabel', () => {
  it('shows wins and losses', () => expect(recordLabel({ w: 4, l: 2, t: 0 })).toBe('4-2'));
  it('adds ties when there are any', () => expect(recordLabel({ w: 4, l: 2, t: 1 })).toBe('4-2-1'));
  it('is 0-0 with no row', () => expect(recordLabel(undefined)).toBe('0-0'));
});

describe('summaryLine', () => {
  it('names the mercy rule', () => expect(summaryLine('mercy')).toBe('Ended early: mercy rule'));
  it('says nothing for a regulation or unknown ending', () => {
    expect(summaryLine('regulation')).toBeNull();
    expect(summaryLine(null)).toBeNull();
  });
});
