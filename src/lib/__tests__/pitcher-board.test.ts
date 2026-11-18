import { pitcherBoard } from '@/lib/pitcher-board';
import type { PitcherEligibilityRow } from '@/lib/stats-api';

const row = (over: Partial<PitcherEligibilityRow>): PitcherEligibilityRow => ({
  playerId: 'p',
  teamId: 't1',
  name: 'Zed',
  position: null,
  lastPitchedOn: null,
  lastPitches: null,
  eligibleOn: null,
  availableToday: true,
  ...over,
});

const rows = [
  row({ playerId: 'a', name: 'Ann', lastPitchedOn: '2026-04-01', lastPitches: 40, eligibleOn: '2026-04-03', availableToday: false }),
  row({ playerId: 'b', name: 'Bo', position: 'P' }),
  row({ playerId: 'c', name: 'Cy', position: 'SS' }),
  row({ playerId: 'd', name: 'Di', teamId: 't2', lastPitchedOn: '2026-03-20', eligibleOn: '2026-03-22' }),
  row({ playerId: 'e', name: 'Al', lastPitchedOn: '2026-04-02', eligibleOn: '2026-04-02', availableToday: false }),
];

it('lists every active player with no filter, not only pitchers', () => {
  const board = pitcherBoard(rows, { teamId: null });
  expect(board.available.map((r) => r.playerId)).toEqual(['b', 'c', 'd']);
  expect(board.resting.map((r) => r.playerId)).toEqual(['e', 'a']);
});

it('lists every player of the filtered team', () => {
  const board = pitcherBoard(rows, { teamId: 't1' });
  expect(board.available.map((r) => r.playerId)).toEqual(['b', 'c']);
  expect(board.resting.map((r) => r.playerId)).toEqual(['e', 'a']);
});

it('puts starred players first in each group', () => {
  const board = pitcherBoard(rows, { teamId: null, watched: new Set(['d', 'a']) });
  expect(board.available.map((r) => r.playerId)).toEqual(['d', 'b', 'c']);
  expect(board.resting.map((r) => r.playerId)).toEqual(['a', 'e']);
});

it('shows only starred players with the watchlist filter, combined with a team', () => {
  const watched = new Set(['d', 'a', 'c']);
  expect(pitcherBoard(rows, { teamId: null, watched, watchlistOnly: true }).available.map((r) => r.playerId)).toEqual([
    'c',
    'd',
  ]);
  const t1 = pitcherBoard(rows, { teamId: 't1', watched, watchlistOnly: true });
  expect(t1.available.map((r) => r.playerId)).toEqual(['c']);
  expect(t1.resting.map((r) => r.playerId)).toEqual(['a']);
});

it('shows nobody for the watchlist filter with nothing starred', () => {
  const board = pitcherBoard(rows, { teamId: null, watchlistOnly: true });
  expect(board.available).toEqual([]);
  expect(board.resting).toEqual([]);
});
