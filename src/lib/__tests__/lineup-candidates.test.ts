import {
  draftFromSlots,
  eligiblePlayerIds,
  lineupCandidates,
  lineupStatus,
  type CandidateEntry,
} from '@/lib/lineup-candidates';
import type { LineupSlot } from '@/lib/lineup';

// sortRoster lives with the roster hooks, which import the client.
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

function entry(playerId: string, overrides: Partial<CandidateEntry> = {}): CandidateEntry {
  return {
    entryId: `e-${playerId}`,
    playerId,
    firstName: 'Pat',
    lastName: playerId,
    jerseyNumber: null,
    primaryPosition: null,
    bats: null,
    throws: null,
    seasonId: 's1',
    active: true,
    ...overrides,
  };
}

describe('lineupCandidates', () => {
  it('keeps only active, live entries of the game season', () => {
    const roster = [
      entry('ok'),
      entry('inactive', { active: false }),
      // A transfer deactivates the old team's entry at once.
      entry('transferred', { active: false, activeElsewhere: true }),
      entry('deleted', { deletedAt: '2026-10-01T00:00:00Z' }),
      entry('other-season', { seasonId: 's2' }),
    ];

    expect(lineupCandidates(roster, 's1').map((p) => p.playerId)).toEqual(['ok']);
  });

  it('sorts like the roster: by jersey number (numberless last), then by name', () => {
    const roster = [
      entry('none', { lastName: 'Zed' }),
      entry('ten', { jerseyNumber: '10', lastName: 'Ten' }),
      entry('two-b', { jerseyNumber: '2', lastName: 'Bee' }),
      entry('two-a', { jerseyNumber: '2', lastName: 'Ay' }),
      entry('noname', { lastName: 'Abe' }),
    ];

    expect(lineupCandidates(roster, 's1').map((p) => p.playerId)).toEqual([
      'two-a',
      'two-b',
      'ten',
      'noname',
      'none',
    ]);
  });

  it('offers nobody without a roster or a season', () => {
    expect(lineupCandidates(undefined, 's1')).toEqual([]);
    expect(lineupCandidates([entry('ok')], null)).toEqual([]);
  });
});

const NINE = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
const slots = (positions: string[]): LineupSlot[] =>
  positions.map((fielding_position, i) => ({
    batting_order: i + 1,
    player_id: `p${i + 1}`,
    fielding_position,
  }));

describe('lineupStatus', () => {
  it('is none for no slots', () => {
    expect(lineupStatus([])).toBe('none');
    expect(lineupStatus(undefined)).toBe('none');
  });

  it('is invalid when the lineup.ts rules fail, for example no pitcher', () => {
    expect(lineupStatus(slots(['DH', ...NINE.slice(1)]))).toBe('invalid');
    expect(lineupStatus(slots(NINE.slice(0, 5)))).toBe('invalid');
  });

  it('is ready for a valid lineup, in any stored order', () => {
    expect(lineupStatus(slots(NINE))).toBe('ready');
    expect(lineupStatus([...slots(NINE)].reverse())).toBe('ready');
  });

  it('is stale when a saved player is no longer eligible, before the lineup.ts rules', () => {
    const all = new Set(NINE.map((_, i) => `p${i + 1}`));
    expect(lineupStatus(slots(NINE), all)).toBe('ready');
    const transferred = new Set([...all].filter((id) => id !== 'p4'));
    expect(lineupStatus(slots(NINE), transferred)).toBe('stale');
    expect(lineupStatus(slots(NINE.slice(0, 5)), transferred)).toBe('stale');
    expect(lineupStatus(slots(NINE.slice(0, 3)), transferred)).toBe('invalid');
  });
});

describe('eligiblePlayerIds', () => {
  it("is the candidates less the other team's lineup", () => {
    const other: LineupSlot[] = [{ batting_order: 1, player_id: 'b', fielding_position: 'P' }];
    expect([...eligiblePlayerIds([entry('a'), entry('b'), entry('c')], other)]).toEqual(['a', 'c']);
    expect([...eligiblePlayerIds([entry('a')], undefined)]).toEqual(['a']);
  });
});

describe('draftFromSlots', () => {
  it('starts an empty nine-slot draft when nothing is saved', () => {
    expect(draftFromSlots([], new Set())).toEqual({
      draft: Array(9).fill({ player_id: null, fielding_position: null }),
      dropped: 0,
    });
  });

  it('puts saved slots in batting order and keeps their positions', () => {
    const saved = [...slots(NINE)].reverse();
    const offered = new Set(saved.map((s) => s.player_id));
    const { draft, dropped } = draftFromSlots(saved, offered);
    expect(dropped).toBe(0);
    expect(draft.map((s) => s.player_id)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']);
    expect(draft[0].fielding_position).toBe('P');
  });

  it('empties the player of a slot whose player is no longer offered, and counts it', () => {
    const saved = slots(NINE);
    const offered = new Set(saved.map((s) => s.player_id).filter((id) => id !== 'p3'));
    const { draft, dropped } = draftFromSlots(saved, offered);
    expect(dropped).toBe(1);
    expect(draft[2]).toEqual({ player_id: null, fielding_position: '1B' });
  });

  it('pads a short saved lineup to nine slots', () => {
    const saved = slots(['P', 'C']);
    const { draft } = draftFromSlots(saved, new Set(['p1', 'p2']));
    expect(draft).toHaveLength(9);
    expect(draft[2]).toEqual({ player_id: null, fielding_position: null });
  });
});
