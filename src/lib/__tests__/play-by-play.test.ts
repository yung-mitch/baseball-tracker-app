import { describePlay, groupPlays, type PlayByPlayRow } from '@/lib/play-by-play';

const names: Record<string, string> = { b: 'Smith', j: 'Jones', d: 'Diaz', k: 'Kim' };
const name = (id: string | null) => (id ? (names[id] ?? 'Unknown player') : 'Unknown player');

const row = (over: Partial<PlayByPlayRow>): PlayByPlayRow => ({
  game_id: 'g', seq: 1, event_id: 'e1', event_type: 'pa_end', inning_number: 1, half: 'top',
  batting_team_id: 't', batter_id: 'b', pitcher_id: null, result: null, outs_recorded: 0,
  runs_scored: 0, fielding: null, player_in_id: null, player_out_id: null, new_position: null,
  score_home: 0, score_away: 0, ...over,
});

describe('describePlay', () => {
  it.each([
    ['single', 'Smith singled'],
    ['double', 'Smith doubled'],
    ['triple', 'Smith tripled'],
    ['home_run', 'Smith homered'],
    ['walk', 'Smith walked'],
    ['intentional_walk', 'Smith was intentionally walked'],
    ['hbp', 'Smith was hit by a pitch'],
    ['strikeout_swinging', 'Smith struck out swinging'],
    ['strikeout_looking', 'Smith struck out looking'],
    ['flyout', 'Smith flied out'],
    ['lineout', 'Smith lined out'],
    ['popout', 'Smith popped out'],
    ['sac_fly', 'Smith hit a sacrifice fly'],
    ['sac_bunt', 'Smith sacrificed'],
    ['reached_on_error', 'Smith reached on an error'],
    ['double_play', 'Smith grounded into a double play'],
    ['triple_play', 'Smith grounded into a triple play'],
  ])('plate appearance %s', (result, text) => {
    expect(describePlay(row({ result }), name)).toBe(text);
  });

  it('every plate appearance result in the CHECK has a phrase', () => {
    const all = [
      'single', 'double', 'triple', 'home_run', 'walk', 'intentional_walk', 'hbp',
      'strikeout_swinging', 'strikeout_looking', 'groundout', 'flyout', 'lineout', 'popout',
      'sac_fly', 'sac_bunt', 'fielders_choice', 'reached_on_error', 'double_play', 'triple_play',
      'catcher_interference', 'strikeout_dropped_third', 'inning_ended',
    ];
    for (const result of all) {
      expect(describePlay(row({ result }), name)).not.toBe('Play');
    }
  });

  it('adds fielding and runs', () => {
    expect(describePlay(row({ batter_id: 'j', result: 'groundout', fielding: '6-3' }), name)).toBe(
      'Jones grounded out 6-3'
    );
    expect(describePlay(row({ result: 'home_run', runs_scored: 2 }), name)).toBe(
      'Smith homered, 2 runs score'
    );
    expect(describePlay(row({ result: 'single', runs_scored: 1 }), name)).toBe(
      'Smith singled, 1 run scores'
    );
  });

  it.each([
    ['stolen_base', 'Stolen base'],
    ['caught_stealing', 'Caught stealing'],
    ['wild_pitch', 'Wild pitch'],
    ['passed_ball', 'Passed ball'],
    ['pickoff', 'Pickoff'],
    ['balk', 'Balk'],
    ['defensive_indifference', 'Defensive indifference'],
    ['advance_on_error', 'Advance on error'],
  ])('baserunning %s', (result, text) => {
    expect(describePlay(row({ event_type: 'baserunning', batter_id: null, result }), name)).toBe(text);
  });

  it('a baserunning event that scores runs says so', () => {
    expect(
      describePlay(row({ event_type: 'baserunning', result: 'wild_pitch', runs_scored: 2 }), name)
    ).toBe('Wild pitch, 2 runs score');
  });

  it.each([
    ['pitching_change', 'Pitching change: Diaz replaces Kim'],
    ['pinch_hit', 'Pinch hitter: Diaz for Kim'],
    ['pinch_run', 'Pinch runner: Diaz for Kim'],
    ['courtesy_runner', 'Courtesy runner: Diaz for Kim'],
    ['defensive', 'Defensive change: Diaz replaces Kim (SS)'],
    ['re_entry', 'Re-entry: Diaz replaces Kim (SS)'],
  ])('substitution %s', (result, text) => {
    const r = row({
      event_type: 'substitution', result, player_in_id: 'd', player_out_id: 'k', new_position: 'SS',
    });
    // Only the defensive and re-entry texts name the position.
    expect(describePlay(r, name)).toBe(text);
  });

  it('game and inning markers', () => {
    expect(describePlay(row({ event_type: 'inning_end' }), name)).toBe('Inning over');
    expect(describePlay(row({ event_type: 'game_start' }), name)).toBe('Game started');
    expect(describePlay(row({ event_type: 'game_end' }), name)).toBe('Game over');
  });

  it('falls back to a neutral Play for an unknown value', () => {
    expect(describePlay(row({ result: 'mystery' }), name)).toBe('Play');
    expect(describePlay(row({ event_type: 'baserunning', result: 'mystery' }), name)).toBe('Play');
    expect(describePlay(row({ event_type: 'substitution', result: 'mystery' }), name)).toBe('Substitution');
    expect(describePlay(row({ event_type: 'weird' }), name)).toBe('Play');
  });
});

describe('groupPlays', () => {
  it('groups by half inning, newest group and row first, with game rows apart', () => {
    const groups = groupPlays([
      row({ seq: 1, event_type: 'game_start', inning_number: null, half: null }),
      row({ seq: 2, inning_number: 1, half: 'top' }),
      row({ seq: 3, inning_number: 1, half: 'top' }),
      row({ seq: 4, inning_number: 1, half: 'bottom' }),
    ]);
    expect(groups.map((g) => [g.key, g.rows.map((r) => r.seq)])).toEqual([
      ['1-bottom', [4]],
      ['1-top', [3, 2]],
      ['game', [1]],
    ]);
  });
});
