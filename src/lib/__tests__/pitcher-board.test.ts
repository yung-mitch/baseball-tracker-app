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

it('lists players who have pitched or are rostered as P when no team is set', () => {
  const board = pitcherBoard(rows, null);
  expect(board.available.map((r) => r.playerId)).toEqual(['b', 'd']);
  expect(board.resting.map((r) => r.playerId)).toEqual(['e', 'a']);
});

it('lists every player of the filtered team', () => {
  const board = pitcherBoard(rows, 't1');
  expect(board.available.map((r) => r.playerId)).toEqual(['b', 'c']);
  expect(board.resting.map((r) => r.playerId)).toEqual(['e', 'a']);
});
