import { afterPlay } from '../at-bat-flow';
import type { GameState } from '../game-state';

const BEFORE: GameState = {
  status: 'in_progress',
  inning: 3,
  half: 'top',
  outs: 0,
  balls: 0,
  strikes: 2,
  fouls: 0,
  score: { home: 0, away: 0 },
  linescore: [],
  runners: { first: null, second: null, third: null },
  batting_team_id: 'away',
  fielding_team_id: 'home',
  batter: { player_id: 'a-4', batting_order: 4 },
  on_deck: { player_id: 'a-5', batting_order: 5 },
  in_hole: null,
  pa_open: true,
  pitch_number_in_pa: 2,
  version: 5,
  pitcher: { player_id: 'h-1', pitches: 40 },
  pitch_limit: null,
  rest_rules: [],
  pitcher_change_required: false,
  end_reason: null,
};

describe('afterPlay', () => {
  it('stays when the same half goes on (outs 0 to 1)', () => {
    expect(afterPlay(BEFORE, { ...BEFORE, outs: 1, pa_open: false, version: 6 })).toBe('stay');
  });

  it('returns to the overview when the half changes', () => {
    expect(afterPlay(BEFORE, { ...BEFORE, half: 'bottom', outs: 0 })).toBe('overview');
  });

  it('returns to the overview when the inning changes', () => {
    const before = { ...BEFORE, half: 'bottom' as const };
    expect(afterPlay(before, { ...before, inning: 4, half: 'bottom' })).toBe('overview');
  });

  it('returns to the overview when an end of game is suggested', () => {
    expect(afterPlay(BEFORE, { ...BEFORE, end_reason: 'mercy' })).toBe('overview');
  });

  it('stays once the end of game was already suggested and declined', () => {
    const before = { ...BEFORE, end_reason: 'mercy' as const };
    expect(afterPlay(before, { ...before, outs: 1, pa_open: false })).toBe('stay');
  });

  it('returns to the overview for a walk-off that leaves the game in progress', () => {
    expect(afterPlay(BEFORE, { ...BEFORE, end_reason: 'regulation', pa_open: false })).toBe('overview');
  });

  it('shows the results when the game is over', () => {
    expect(afterPlay(BEFORE, { ...BEFORE, status: 'final', inning: null, half: null, batter: null })).toBe(
      'results'
    );
  });
});
