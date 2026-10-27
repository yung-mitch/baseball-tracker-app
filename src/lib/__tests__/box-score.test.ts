import { baserunningNotes, buildBoxScore, sumBatting, type BoxScoreInput } from '@/lib/box-score';

const TEAMS = { homeTeamId: 'home', awayTeamId: 'away', homeName: 'Bears', awayName: 'Tigers' };

const PLAYERS = new Map([
  ['a-1', { name: 'Ann Ace', jersey: '7' }],
  ['a-2', { name: 'Bo Bat', jersey: null }],
  ['a-9', { name: 'Sub Away', jersey: '9' }],
  ['h-1', { name: 'Hal Home', jersey: '12' }],
  ['h-2', { name: 'Ida Ink', jersey: null }],
]);

const TEAM_OF = new Map([
  ['a-1', 'away'],
  ['a-2', 'away'],
  ['a-9', 'away'], // came in by substitution
  ['h-1', 'home'],
  ['h-2', 'home'],
]);

const ORDER_OF = new Map([
  ['a-1', 1],
  ['a-2', 2],
  ['a-9', 2],
  ['h-1', 1],
  ['h-2', 2],
]);

const row = (player_id: string | null, ab = 0, h = 0, rbi = 0, bb = 0, k = 0, sb = 0, cs = 0) => ({
  player_id,
  ab,
  h,
  rbi,
  bb,
  k,
  sb,
  cs,
});

const pitchRow = (player_id: string | null, outs: number, pitches: number, wp = 0, bk = 0) => ({
  player_id,
  outs_recorded: outs,
  h: 2,
  r: 1,
  er: 1,
  bb: 1,
  k: 3,
  pitches,
  wp,
  bk,
});

function build(overrides: Partial<BoxScoreInput> = {}) {
  return buildBoxScore({
    batting: [],
    pitching: [],
    teams: TEAMS,
    players: PLAYERS,
    teamOf: TEAM_OF,
    orderOf: ORDER_OF,
    ...overrides,
  });
}

describe('buildBoxScore', () => {
  it('splits batters by team, in batting order, with totals', () => {
    const box = build({
      batting: [row('a-2', 3, 1, 1, 0, 1), row('h-1', 4, 2, 0, 0, 0), row('a-1', 2, 1, 2, 1, 0)],
    });

    expect(box.away.name).toBe('Tigers');
    expect(box.away.batting.map((l) => l.playerId)).toEqual(['a-1', 'a-2']);
    expect(box.away.batting[0]).toEqual(
      expect.objectContaining({ name: 'Ann Ace', jersey: '7', order: 1, ab: 2, h: 1, rbi: 2, bb: 1, k: 0 })
    );
    expect(box.away.battingTotals).toEqual({ ab: 5, h: 2, rbi: 3, bb: 1, k: 1 });
    expect(box.home.batting.map((l) => l.playerId)).toEqual(['h-1']);
    expect(box.home.battingTotals).toEqual({ ab: 4, h: 2, rbi: 0, bb: 0, k: 0 });
    expect(box.unassigned).toEqual({ batting: [], pitching: [] });
  });

  it('attributes a player who came in by substitution to the substituting team', () => {
    const box = build({ batting: [row('a-9', 1, 1)], pitching: [pitchRow('a-9', 3, 14)] });

    expect(box.away.batting.map((l) => l.playerId)).toEqual(['a-9']);
    expect(box.away.pitching.map((l) => l.playerId)).toEqual(['a-9']);
    expect(box.home.batting).toEqual([]);
    expect(box.home.pitching).toEqual([]);
  });

  it('has no totals row and empty tables when nobody has batted or pitched', () => {
    const box = build();

    expect(box.away.battingTotals).toBeNull();
    expect(box.home.battingTotals).toBeNull();
    expect(box.away.batting).toEqual([]);
    expect(box.away.pitching).toEqual([]);
  });

  it('puts players with no team in unassigned and drops rows with no player id, without crashing', () => {
    const box = build({
      batting: [row('ghost', 1, 1), row(null, 5, 5), row('a-1', 1, 0)],
      pitching: [pitchRow('ghost', 3, 20), pitchRow(null, 3, 20)],
    });

    expect(box.unassigned.batting.map((l) => l.playerId)).toEqual(['ghost']);
    expect(box.unassigned.batting[0].name).toBe('Unknown player');
    expect(box.unassigned.batting[0].order).toBeNull();
    expect(box.unassigned.pitching.map((l) => l.playerId)).toEqual(['ghost']);
    expect(box.away.batting.map((l) => l.playerId)).toEqual(['a-1']);
  });

  it('treats null view columns as zero', () => {
    const box = build({
      batting: [{ player_id: 'a-1', ab: null, h: null, rbi: null, bb: null, k: null, sb: null, cs: null }],
      pitching: [
        {
          player_id: 'h-1',
          outs_recorded: null,
          h: null,
          r: null,
          er: null,
          bb: null,
          k: null,
          pitches: null,
          wp: null,
          bk: null,
        },
      ],
    });

    expect(box.away.batting[0]).toEqual(
      expect.objectContaining({ ab: 0, h: 0, rbi: 0, bb: 0, k: 0, sb: 0, cs: 0 })
    );
    expect(box.home.pitching[0]).toEqual(expect.objectContaining({ outs: 0, pitches: 0, er: 0, wp: 0, bk: 0 }));
  });

  it('lists batters without a batting slot last, and pitchers by most pitches first', () => {
    const box = build({
      batting: [row('a-2', 1), row('a-1', 1)],
      orderOf: new Map([['a-2', 2]]),
      pitching: [pitchRow('h-2', 3, 10), pitchRow('h-1', 18, 70)],
    });

    expect(box.away.batting.map((l) => l.playerId)).toEqual(['a-2', 'a-1']);
    expect(box.home.pitching.map((l) => l.playerId)).toEqual(['h-1', 'h-2']);
    expect(box.home.pitching[0].outs).toBe(18);
  });
});

describe('sumBatting', () => {
  it('adds each column', () => {
    const lines = build({ batting: [row('a-1', 2, 1, 1, 1, 0), row('a-2', 3, 2, 0, 0, 2)] }).away.batting;
    expect(sumBatting(lines)).toEqual({ ab: 5, h: 3, rbi: 1, bb: 1, k: 2 });
    expect(sumBatting([])).toEqual({ ab: 0, h: 0, rbi: 0, bb: 0, k: 0 });
  });
});

describe('baserunning columns', () => {
  it('carry stolen bases and caught stealing onto the batting line, and wild pitches and balks onto the pitching line', () => {
    const box = build({
      batting: [row('a-1', 2, 1, 0, 0, 0, 2, 1)],
      pitching: [pitchRow('h-1', 9, 40, 3, 1)],
    });

    expect(box.away.batting[0]).toEqual(expect.objectContaining({ sb: 2, cs: 1 }));
    expect(box.home.pitching[0]).toEqual(expect.objectContaining({ wp: 3, bk: 1 }));
  });

  it('keeps a pinch runner who only stole a base (no plate appearance) as a row with zero at-bats', () => {
    const box = build({ batting: [row('a-9', 0, 0, 0, 0, 0, 1, 0)] });

    expect(box.away.batting.map((l) => l.playerId)).toEqual(['a-9']);
    expect(box.away.batting[0]).toEqual(expect.objectContaining({ ab: 0, sb: 1 }));
  });
});

describe('baserunningNotes', () => {
  const line = (name: string, counts: { sb?: number; cs?: number; wp?: number; bk?: number }) => ({
    name,
    ...counts,
  });

  it('lists who did what, with a count only above one', () => {
    const notes = baserunningNotes([
      line('Ruiz', { sb: 2, cs: 0 }),
      line('Kim', { sb: 1 }),
      line('Lee', { cs: 1 }),
      line('Moss', { wp: 3 }),
      line('Ode', { bk: 1 }),
    ]);

    expect(notes).toEqual({ sb: 'SB: Ruiz 2, Kim', cs: 'CS: Lee', wp: 'WP: Moss 3', bk: 'BK: Ode' });
  });

  it('is null for a note nobody earned', () => {
    expect(baserunningNotes([line('Ruiz', { sb: 1 })])).toEqual({ sb: 'SB: Ruiz', cs: null, wp: null, bk: null });
    expect(baserunningNotes([])).toEqual({ sb: null, cs: null, wp: null, bk: null });
    expect(baserunningNotes([line('Ruiz', { sb: 0, cs: 0, wp: 0, bk: 0 })])).toEqual({
      sb: null,
      cs: null,
      wp: null,
      bk: null,
    });
  });

  it('keeps the order of the lines it is given', () => {
    const notes = baserunningNotes([line('B', { sb: 1 }), line('A', { sb: 1 })]);
    expect(notes.sb).toBe('SB: B, A');
  });
});
