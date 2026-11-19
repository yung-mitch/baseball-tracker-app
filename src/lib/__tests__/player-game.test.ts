import { pitchChart, pitchGroup } from '@/lib/pitch-chart';
import type { PlayByPlayRow } from '@/lib/play-by-play';
import { buildPlayerGame, runnerText } from '@/lib/player-game';
import { NO_GAMES_THIS_SEASON, watchlistRows } from '@/lib/watchlist';

const row = (over: Partial<PlayByPlayRow>): PlayByPlayRow =>
  ({
    game_id: 'g',
    seq: 1,
    event_id: 'e1',
    event_type: 'pa_end',
    inning_number: 1,
    half: 'top',
    batting_team_id: 't2',
    batter_id: null,
    pitcher_id: null,
    result: null,
    outs_recorded: 0,
    runs_scored: 0,
    fielding: null,
    player_in_id: null,
    player_out_id: null,
    new_position: null,
    score_home: 0,
    score_away: 0,
    ...over,
  }) as PlayByPlayRow;

const NAMES: Record<string, string> = { me: 'Ann Lee', p: 'Cy Young', b: 'Bo Fox' };
const name = (id: string | null) => (id ? NAMES[id] : undefined) ?? 'Unknown player';

describe('buildPlayerGame', () => {
  const feed = [
    row({ seq: 9, event_id: 'e9', batter_id: 'me', pitcher_id: 'p', result: 'home_run', runs_scored: 2, inning_number: 3 }),
    row({ seq: 2, event_id: 'e2', batter_id: 'me', pitcher_id: 'p', result: 'single' }),
    row({ seq: 3, event_id: 'e3', event_type: 'baserunning', result: 'stolen_base' }),
    row({ seq: 4, event_id: 'e4', batter_id: 'b', pitcher_id: 'p', result: 'single', runs_scored: 1 }),
    row({ seq: 6, event_id: 'e6', half: 'bottom', batter_id: 'b', pitcher_id: 'me', result: 'groundout', fielding: '6-3' }),
    row({ seq: 7, event_id: 'e7', half: 'bottom', event_type: 'baserunning', pitcher_id: 'me', result: 'wild_pitch' }),
    row({ seq: 8, event_id: 'e8', half: 'bottom', batter_id: 'b', pitcher_id: 'me', result: 'inning_ended' }),
  ];

  const insights = buildPlayerGame({
    playerId: 'me',
    feed,
    rbiByEvent: new Map([['e9', 2], ['e2', 0]]),
    runnerMoves: [
      { eventId: 'e2', fromBase: 0, toBase: 1, isOut: false, reason: 'hit' },
      { eventId: 'e3', fromBase: 1, toBase: 2, isOut: false, reason: 'steal' },
      { eventId: 'e4', fromBase: 2, toBase: 4, isOut: false, reason: 'hit' },
      { eventId: 'e9', fromBase: 0, toBase: 4, isOut: false, reason: 'hit' },
      // An undone play is not in the live feed, so it never shows.
      { eventId: 'gone', fromBase: 1, toBase: 2, isOut: false, reason: 'steal' },
    ],
    fieldingMoves: [
      { eventId: 'e6', position: 'P', creditType: 'assist' },
      { eventId: 'gone', position: 'P', creditType: 'error' },
    ],
    name,
  });

  it('lists at-bats in game order, with RBI and the pitcher', () => {
    expect(insights.atBats.map((a) => [a.when, a.text, a.tags])).toEqual([
      ['Top 1st', 'Ann Lee singled', ['vs Cy Young']],
      ['Top 3rd', 'Ann Lee homered, 2 runs score', ['2 RBI', 'vs Cy Young']],
    ]);
  });

  it('lists base running past the first base and counts runs, home runs included', () => {
    expect(insights.running.map((r) => [r.text, r.tags])).toEqual([
      ['Stole 2nd', []],
      ['Scored on a hit', ['Bo Fox batting']],
    ]);
    expect(insights.runs).toBe(2);
  });

  it('lists fielding credits of live plays and totals them', () => {
    expect(insights.fielding.map((f) => [f.when, f.text, f.tags])).toEqual([
      ['Bottom 1st', 'Bo Fox grounded out 6-3', ['Assist at P']],
    ]);
    expect(insights.fieldingTotals).toEqual({ po: 0, a: 1, e: 0 });
  });

  it('lists batters faced and wild pitches, never an unfinished at-bat', () => {
    expect(insights.pitching.map((p) => p.text)).toEqual(['Bo Fox grounded out 6-3', 'Wild pitch']);
  });
});

describe('runnerText', () => {
  it('says what happened to the runner', () => {
    expect(runnerText({ eventId: 'e', fromBase: 3, toBase: 4, isOut: false, reason: 'steal' }, 'stolen_base')).toBe('Stole home');
    expect(runnerText({ eventId: 'e', fromBase: 1, toBase: null, isOut: true, reason: 'caught_stealing' }, 'caught_stealing')).toBe(
      'Caught stealing 2nd'
    );
    expect(runnerText({ eventId: 'e', fromBase: 2, toBase: null, isOut: true, reason: 'pickoff' }, 'pickoff')).toBe('Picked off 2nd');
    expect(runnerText({ eventId: 'e', fromBase: 1, toBase: 3, isOut: false, reason: 'wild_pitch' }, 'wild_pitch')).toBe(
      'Took 3rd on a wild pitch'
    );
    expect(runnerText({ eventId: 'e', fromBase: 2, toBase: null, isOut: true, reason: 'forced' }, 'out')).toBe('Out from 2nd');
    expect(runnerText({ eventId: 'e', fromBase: 1, toBase: 2, isOut: false, reason: 'unknown' }, null)).toBe('Took 2nd');
  });
});

describe('pitchChart', () => {
  const pitches = [
    { pitchId: '1', outcome: 'called_strike', zoneX: 0.5, zoneY: 0.5 },
    { pitchId: '2', outcome: 'foul_tip', zoneX: 0.9, zoneY: 0.1 },
    { pitchId: '3', outcome: 'ball', zoneX: -0.2, zoneY: 0.5 },
    { pitchId: '4', outcome: 'hit_by_pitch', zoneX: 9, zoneY: 0.5 },
    { pitchId: '5', outcome: 'in_play', zoneX: 0.4, zoneY: 0.6 },
  ];

  it('groups results: strikes, balls (a hit batter too) and balls in play', () => {
    expect(['swinging_strike', 'foul', 'ball', 'hit_by_pitch', 'in_play'].map(pitchGroup)).toEqual([
      'strike', 'strike', 'ball', 'ball', 'in_play',
    ]);
  });

  it('counts every group, filters the points and clamps stray coordinates', () => {
    const all = pitchChart(pitches, 'all');
    expect(all.counts).toEqual({ ball: 2, strike: 2, in_play: 1 });
    expect(all.total).toBe(5);
    expect(all.inZoneShare).toBeCloseTo(3 / 5);
    expect(all.points.find((p) => p.id === '4')?.x).toBe(1.5);

    const balls = pitchChart(pitches, 'ball');
    expect(balls.points.map((p) => p.id)).toEqual(['3', '4']);
    expect(balls.inZoneShare).toBe(0);
    expect(balls.counts).toEqual(all.counts);
    expect(pitchChart([], 'all').inZoneShare).toBeNull();
  });
});

describe('watchlistRows', () => {
  const players = [
    { id: 'a', name: 'Zed Cole', teamId: 'bears' },
    { id: 'b', name: 'Amy Ruiz', teamId: 'tigers' },
    { id: 'c', name: 'Cal Ng', teamId: null },
  ];
  const bat = (playerId: string, teamId: string, g: number, avg: number) => ({
    playerId, teamId, name: 'x', g, avg, hr: 1, rbi: 2,
  });

  it("gives each starred player this season's line, by name; deleted players drop out", () => {
    const rows = watchlistRows(
      new Set(['a', 'b', 'c', 'deleted']),
      players,
      [bat('a', 'bears', 2, 0.25), bat('a', 'tigers', 5, 0.3)],
      [{ playerId: 'b', teamId: 'tigers', name: 'x', g: 1, outsRecorded: 7, era: 2.5, k: 3 }]
    );
    expect(rows).toEqual([
      { playerId: 'b', name: 'Amy Ruiz', teamId: 'tigers', summary: 'IP 2.1 · ERA 2.50 · K 3' },
      { playerId: 'c', name: 'Cal Ng', teamId: null, summary: NO_GAMES_THIS_SEASON },
      // Moved teams: the line with the most games.
      { playerId: 'a', name: 'Zed Cole', teamId: 'tigers', summary: 'AVG .300 · HR 1 · RBI 2' },
    ]);
  });
});
