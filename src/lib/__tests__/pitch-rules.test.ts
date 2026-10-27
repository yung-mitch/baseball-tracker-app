import type { GameState } from '@/lib/game-state';
import {
  endPromptCopy,
  PITCH_CHANGE_REQUIRED_TEXT,
  PITCH_WARNING_MARGIN,
  pitchBanner,
  pitchBannerText,
  pitchCountStatus,
  restDaysFor,
  cleanRestReason,
  REST_REASON_MAX,
  shouldPromptEnd,
} from '@/lib/pitch-rules';

// The seed ruleset's ladder, highest first as it is stored.
const LADDER = [
  { min_pitches: 66, rest_days: 4 },
  { min_pitches: 51, rest_days: 3 },
  { min_pitches: 36, rest_days: 2 },
  { min_pitches: 21, rest_days: 1 },
];

describe('pitchCountStatus', () => {
  it('uses a warning margin of 10', () => {
    expect(PITCH_WARNING_MARGIN).toBe(10);
  });

  it.each([
    [74, 'ok'],
    [75, 'warning'],
    [84, 'warning'],
    [85, 'limit'],
    [90, 'limit'],
  ])('at %i pitches of 85 is %s', (pitches, status) => {
    expect(pitchCountStatus(pitches, 85)).toBe(status);
  });

  it('is none with no limit, whatever the count', () => {
    expect(pitchCountStatus(0, null)).toBe('none');
    expect(pitchCountStatus(200, null)).toBe('none');
  });
});

describe('restDaysFor', () => {
  it.each([
    [0, 0],
    [20, 0],
    [21, 1],
    [35, 1],
    [36, 2],
    [65, 3],
    [66, 4],
    [120, 4],
  ])('%i pitches earn %i rest days on the seed ladder', (pitches, days) => {
    expect(restDaysFor(pitches, LADDER)).toBe(days);
  });

  it('gives the same answer for a ladder stored in the other order', () => {
    expect(restDaysFor(65, [...LADDER].reverse())).toBe(3);
  });

  it('is 0 with no ladder', () => {
    expect(restDaysFor(80, [])).toBe(0);
  });
});

describe('pitchBannerText', () => {
  it('counts down to the limit and names the rest days at 78 of 85', () => {
    expect(pitchBannerText('warning', 78, 85, 4)).toBe(
      "Pitch count 78 of 85 · 7 left · 4 days' rest if he stops now"
    );
  });

  it('says "1 day\'s rest" for one day and leaves the clause out for none', () => {
    expect(pitchBannerText('warning', 80, 85, 1)).toBe(
      "Pitch count 80 of 85 · 5 left · 1 day's rest if he stops now"
    );
    expect(pitchBannerText('warning', 80, 85, 0)).toBe('Pitch count 80 of 85 · 5 left');
  });

  it('says the limit is reached, and the batter is finished first', () => {
    expect(pitchBannerText('limit', 85, 85, 4)).toBe(
      'Pitch limit reached (85). Finish this batter, then change pitchers.'
    );
  });

  it('asks for the change between batters', () => {
    expect(pitchBannerText('change_required', 85, 85, 4)).toBe(
      'Change pitchers before the next batter.'
    );
    expect(PITCH_CHANGE_REQUIRED_TEXT).toBe('Change pitchers before the next batter.');
  });

  it('has nothing to say when the count is fine or there is no limit', () => {
    expect(pitchBannerText('ok', 10, 85, 0)).toBeNull();
    expect(pitchBannerText('none', 10, null, 0)).toBeNull();
  });
});

describe('pitchBanner', () => {
  const base = {
    pitcher: { player_id: 'p', pitches: 78 },
    pitch_limit: 85,
    rest_rules: LADDER,
    pitcher_change_required: false,
  };

  it('reads the state: warning with the rest days of the count so far', () => {
    expect(pitchBanner(base)).toEqual({
      kind: 'warning',
      text: "Pitch count 78 of 85 · 7 left · 4 days' rest if he stops now",
    });
  });

  it('puts the forced change before the count', () => {
    expect(
      pitchBanner({ ...base, pitcher: { player_id: 'p', pitches: 86 }, pitcher_change_required: true })
    ).toEqual({ kind: 'change_required', text: 'Change pitchers before the next batter.' });
  });

  it('is quiet below the warning, with no limit and with no pitcher', () => {
    expect(pitchBanner({ ...base, pitcher: { player_id: 'p', pitches: 30 } })).toBeNull();
    expect(pitchBanner({ ...base, pitch_limit: null })).toBeNull();
    expect(pitchBanner({ ...base, pitcher: null })).toBeNull();
  });
});

describe('shouldPromptEnd', () => {
  const state = (end_reason: GameState['end_reason'], pa_open = false, pitch_number_in_pa = 0) =>
    ({ end_reason, pa_open, pitch_number_in_pa }) as GameState;

  it('is true when the suggestion is set and the scorer has not been asked', () => {
    expect(shouldPromptEnd(state('mercy'), false)).toBe(true);
    expect(shouldPromptEnd(state('regulation'), false)).toBe(true);
  });

  it('is false once asked', () => {
    expect(shouldPromptEnd(state('mercy'), true)).toBe(false);
  });

  it('is false with no suggestion', () => {
    expect(shouldPromptEnd(state(null), false)).toBe(false);
  });

  it('is true mid at-bat too: a runner event can bring in the winning run, and end_game accepts it', () => {
    expect(shouldPromptEnd(state('regulation', true, 1), false)).toBe(true);
    expect(shouldPromptEnd(state('mercy', true, 2), false)).toBe(true);
    expect(shouldPromptEnd(state('mercy', true, 2), true)).toBe(false);
  });
});

describe('endPromptCopy', () => {
  const teams = { homeName: 'Bears', awayName: 'Tigers' };

  it('names the leader and puts his runs first', () => {
    expect(endPromptCopy('mercy', { home: 12, away: 2 }, teams)).toBe(
      'Mercy rule: Bears leads 12–2. End the game?'
    );
    expect(endPromptCopy('mercy', { home: 1, away: 11 }, teams)).toBe(
      'Mercy rule: Tigers leads 11–1. End the game?'
    );
  });

  it('says who wins at regulation', () => {
    expect(endPromptCopy('regulation', { home: 5, away: 3 }, teams)).toBe(
      'Regulation complete: Bears wins 5–3. End the game?'
    );
    expect(endPromptCopy('regulation', { home: 2, away: 4 }, teams)).toBe(
      'Regulation complete: Tigers wins 4–2. End the game?'
    );
  });

  it('does not invent a winner for a tie', () => {
    expect(endPromptCopy('regulation', { home: 3, away: 3 }, teams)).toBe(
      'Regulation complete: tied 3–3. End the game?'
    );
  });
});

describe('cleanRestReason', () => {
  it('trims, and keeps 1 to 200 characters', () => {
    expect(cleanRestReason('  Short bench, league final  ')).toBe('Short bench, league final');
    expect(cleanRestReason('x')).toBe('x');
    expect(cleanRestReason('x'.repeat(REST_REASON_MAX))).toBe('x'.repeat(REST_REASON_MAX));
  });

  it('refuses a blank reason and one over 200 characters after the trim', () => {
    expect(cleanRestReason('')).toBeNull();
    expect(cleanRestReason('   \n ')).toBeNull();
    expect(cleanRestReason('x'.repeat(REST_REASON_MAX + 1))).toBeNull();
    expect(cleanRestReason(` ${'x'.repeat(REST_REASON_MAX)} `)).toBe('x'.repeat(REST_REASON_MAX));
  });
});
