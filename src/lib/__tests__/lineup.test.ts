import { emptyDraft, validateDraft, validateLineup, type DraftSlot, type LineupSlot } from '@/lib/lineup';

const NINE: LineupSlot[] = [
  { batting_order: 1, player_id: 'p1', fielding_position: 'SS' },
  { batting_order: 2, player_id: 'p2', fielding_position: '2B' },
  { batting_order: 3, player_id: 'p3', fielding_position: 'CF' },
  { batting_order: 4, player_id: 'p4', fielding_position: '1B' },
  { batting_order: 5, player_id: 'p5', fielding_position: 'LF' },
  { batting_order: 6, player_id: 'p6', fielding_position: 'RF' },
  { batting_order: 7, player_id: 'p7', fielding_position: '3B' },
  { batting_order: 8, player_id: 'p8', fielding_position: 'C' },
  { batting_order: 9, player_id: 'p9', fielding_position: 'P' },
];

function errorsOf(slots: LineupSlot[]): string[] {
  const result = validateLineup(slots);
  return result.ok ? [] : result.errors;
}

describe('validateLineup', () => {
  it('accepts a valid nine-player lineup', () => {
    expect(validateLineup(NINE)).toEqual({ ok: true });
  });

  it('accepts a valid ten-player lineup (no maximum)', () => {
    const ten = [...NINE, { batting_order: 10, player_id: 'p10', fielding_position: 'DH' }];
    expect(validateLineup(ten)).toEqual({ ok: true });
  });

  it('accepts a long lineup with several extra hitters', () => {
    const long = [
      ...NINE,
      { batting_order: 10, player_id: 'p10', fielding_position: 'EH' },
      { batting_order: 11, player_id: 'p11', fielding_position: 'EH' },
      { batting_order: 12, player_id: 'p12', fielding_position: 'EH' },
    ];
    expect(validateLineup(long)).toEqual({ ok: true });
  });

  it('fails when there is no pitcher', () => {
    const slots = NINE.map((s) => (s.fielding_position === 'P' ? { ...s, fielding_position: 'DH' } : s));
    expect(errorsOf(slots)).toEqual(['The lineup needs a pitcher (P).']);
  });

  it('fails on a duplicate player', () => {
    const slots = NINE.map((s) => (s.batting_order === 2 ? { ...s, player_id: 'p1' } : s));
    expect(errorsOf(slots)).toEqual(['A player is in the lineup more than once.']);
  });

  it('fails on a duplicate fielding position', () => {
    const slots = NINE.map((s) => (s.batting_order === 2 ? { ...s, fielding_position: 'SS' } : s));
    expect(errorsOf(slots)).toEqual(['A fielding position is used more than once: SS.']);
  });

  it('allows multiple extra hitters but only one designated hitter', () => {
    const eh = [
      ...NINE,
      { batting_order: 10, player_id: 'p10', fielding_position: 'EH' },
      { batting_order: 11, player_id: 'p11', fielding_position: 'EH' },
    ];
    expect(validateLineup(eh)).toEqual({ ok: true });

    const dh = [
      ...NINE,
      { batting_order: 10, player_id: 'p10', fielding_position: 'DH' },
      { batting_order: 11, player_id: 'p11', fielding_position: 'DH' },
    ];
    expect(errorsOf(dh)).toEqual(['A fielding position is used more than once: DH.']);
  });

  it('fails when the batting order has a gap', () => {
    const slots = NINE.map((s) => (s.batting_order === 9 ? { ...s, batting_order: 10 } : s));
    expect(errorsOf(slots)).toEqual(['The batting order must run 1, 2, 3 with no gaps or repeats.']);
  });

  it('fails when the batting order does not start at 1', () => {
    const slots = NINE.map((s) => ({ ...s, batting_order: s.batting_order + 1 }));
    expect(errorsOf(slots)).toEqual(['The batting order must run 1, 2, 3 with no gaps or repeats.']);
  });

  it('fails on a repeated batting order number', () => {
    const slots = NINE.map((s) => (s.batting_order === 9 ? { ...s, batting_order: 8 } : s));
    expect(errorsOf(slots)).toEqual(['The batting order must run 1, 2, 3 with no gaps or repeats.']);
  });

  it('fails with fewer than nine players', () => {
    const eight = NINE.slice(0, 8).map((s) =>
      s.batting_order === 8 ? { ...s, fielding_position: 'P' } : s
    );
    expect(errorsOf(eight)).toEqual(['The lineup needs at least 9 players.']);
  });

  it('fails on an empty lineup with the count and pitcher errors', () => {
    const errors = errorsOf([]);
    expect(errors).toContain('The lineup needs at least 9 players.');
    expect(errors).toContain('The lineup needs a pitcher (P).');
  });

  it('reports every problem, not just the first', () => {
    const slots: LineupSlot[] = [
      { batting_order: 1, player_id: 'p1', fielding_position: 'SS' },
      { batting_order: 3, player_id: 'p1', fielding_position: 'SS' },
      { batting_order: 4, player_id: 'p3', fielding_position: 'CF' },
    ];
    const errors = errorsOf(slots);
    expect(errors).toHaveLength(5);
    expect(new Set(errors).size).toBe(5);
    expect(errors).toEqual(
      expect.arrayContaining([
        'The lineup needs at least 9 players.',
        'A player is in the lineup more than once.',
        'A fielding position is used more than once: SS.',
        'The lineup needs a pitcher (P).',
        'The batting order must run 1, 2, 3 with no gaps or repeats.',
      ])
    );
  });
});

describe('validateDraft', () => {
  it('turns a complete draft into lineup slots numbered from 1', () => {
    const draft: DraftSlot[] = NINE.map((s) => ({
      player_id: s.player_id,
      fielding_position: s.fielding_position,
    }));
    expect(validateDraft(draft)).toEqual({ slots: NINE, errors: [] });
  });

  it('reports empty slots and still validates the filled ones', () => {
    const draft: DraftSlot[] = [
      ...NINE.map((s) => ({ player_id: s.player_id, fielding_position: s.fielding_position })),
      { player_id: null, fielding_position: null },
      { player_id: 'p11', fielding_position: null },
    ];
    const { slots, errors } = validateDraft(draft);
    expect(slots).toEqual(NINE);
    expect(errors).toEqual(['2 slots still need a player and a position. Fill or remove them.']);
  });

  it('uses singular wording for one incomplete slot', () => {
    const { errors } = validateDraft([{ player_id: null, fielding_position: null }]);
    expect(errors[0]).toBe('1 slot still needs a player and a position. Fill or remove it.');
  });

  it('creates an empty draft of the requested size', () => {
    expect(emptyDraft()).toHaveLength(9);
    expect(emptyDraft(3)).toEqual(Array(3).fill({ player_id: null, fielding_position: null }));
  });
});
