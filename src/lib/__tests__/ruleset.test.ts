import { NOT_ALLOWED_MESSAGE } from '@/lib/league-settings';
import {
  DEFAULT_RULES,
  mercySummary,
  parseRestTiers,
  restTierSummary,
  RULES_INVALID_MESSAGE,
  rulesErrorMessage,
  rulesFormFromRow,
  rulesRowFromForm,
  validateRules,
  type RulesForm,
  type RulesValues,
} from '@/lib/ruleset';

// The seed's ladder, in the order it is stored: highest pitch count first.
const SEED_LADDER = [
  { min_pitches: 66, rest_days: 4 },
  { min_pitches: 51, rest_days: 3 },
  { min_pitches: 36, rest_days: 2 },
  { min_pitches: 21, rest_days: 1 },
];

const seedRules: RulesValues = {
  regulation_innings: 6,
  mercy_rule_enabled: true,
  mercy_run_differential: 10,
  mercy_after_inning: 4,
  dh_allowed: false,
  courtesy_runner_allowed: true,
  continuous_batting_order: true,
  max_pitches_per_outing: 85,
  pitch_count_rest_rules: SEED_LADDER,
};

const form = (overrides: Partial<RulesForm> = {}): RulesForm => ({
  ...rulesFormFromRow(seedRules),
  ...overrides,
});

describe('rulesFormFromRow / rulesRowFromForm', () => {
  it('turns a row into strings for the form, keeping the ladder order', () => {
    expect(rulesFormFromRow(seedRules)).toEqual({
      regulationInnings: '6',
      mercyEnabled: true,
      mercyRunDifferential: '10',
      mercyAfterInning: '4',
      dhAllowed: false,
      courtesyRunnerAllowed: true,
      continuousBattingOrder: true,
      maxPitchesPerOuting: '85',
      restTiers: [
        { minPitches: '66', restDays: '4' },
        { minPitches: '51', restDays: '3' },
        { minPitches: '36', restDays: '2' },
        { minPitches: '21', restDays: '1' },
      ],
    });
  });

  it('round-trips valid rules without loss', () => {
    expect(rulesRowFromForm(rulesFormFromRow(seedRules))).toEqual(seedRules);
    expect(rulesRowFromForm(rulesFormFromRow(DEFAULT_RULES))).toEqual(DEFAULT_RULES);
    const mercyOffWithValues = { ...seedRules, mercy_rule_enabled: false };
    expect(rulesRowFromForm(rulesFormFromRow(mercyOffWithValues))).toEqual(mercyOffWithValues);
  });

  it('maps an empty max-pitches value to null (no limit)', () => {
    expect(rulesFormFromRow({ ...seedRules, max_pitches_per_outing: null }).maxPitchesPerOuting).toBe('');
    expect(rulesRowFromForm(form({ maxPitchesPerOuting: '' })).max_pitches_per_outing).toBeNull();
    expect(rulesRowFromForm(form({ maxPitchesPerOuting: '  ' })).max_pitches_per_outing).toBeNull();
  });

  it('trims numbers and keeps unusable mercy values out of the row while mercy is off', () => {
    const row = rulesRowFromForm(
      form({ regulationInnings: ' 7 ', mercyEnabled: false, mercyRunDifferential: '', mercyAfterInning: '0' })
    );
    expect(row.regulation_innings).toBe(7);
    expect(row.mercy_run_differential).toBeNull();
    expect(row.mercy_after_inning).toBeNull();
    // The database caps the run difference at 99 whether mercy is on or off.
    expect(rulesRowFromForm(form({ mercyEnabled: false, mercyRunDifferential: '99' })).mercy_run_differential).toBe(99);
    expect(rulesRowFromForm(form({ mercyEnabled: false, mercyRunDifferential: '100' })).mercy_run_differential).toBeNull();
  });

  it('matches the defaults create_league gives a new ruleset', () => {
    expect(DEFAULT_RULES).toEqual({
      regulation_innings: 6,
      mercy_rule_enabled: false,
      mercy_run_differential: null,
      mercy_after_inning: null,
      dh_allowed: false,
      courtesy_runner_allowed: false,
      continuous_batting_order: false,
      max_pitches_per_outing: null,
      pitch_count_rest_rules: [],
    });
  });
});

describe('parseRestTiers', () => {
  it('reads the stored ladder as it is', () => {
    expect(parseRestTiers(SEED_LADDER)).toEqual(SEED_LADDER);
    expect(parseRestTiers([])).toEqual([]);
  });

  it('treats anything that is not an array of tiers as no tiers', () => {
    expect(parseRestTiers(null)).toEqual([]);
    expect(parseRestTiers({ oops: true })).toEqual([]);
    expect(parseRestTiers('[]')).toEqual([]);
    expect(parseRestTiers([{ min_pitches: 'x', rest_days: 1 }, 3, { min_pitches: 40, rest_days: 2 }])).toEqual([
      { min_pitches: 40, rest_days: 2 },
    ]);
  });
});

describe('validateRules', () => {
  it('is empty for valid rules, the defaults and the seed', () => {
    expect(validateRules(form())).toEqual({});
    expect(validateRules(rulesFormFromRow(DEFAULT_RULES))).toEqual({});
  });

  it('needs regulation innings from 1 to 15', () => {
    expect(validateRules(form({ regulationInnings: '0' }))).toHaveProperty('regulationInnings');
    expect(validateRules(form({ regulationInnings: '1', mercyAfterInning: '1' }))).toEqual({});
    expect(validateRules(form({ regulationInnings: '15' }))).toEqual({});
    expect(validateRules(form({ regulationInnings: '16' }))).toHaveProperty('regulationInnings');
    expect(validateRules(form({ regulationInnings: '' }))).toHaveProperty('regulationInnings');
    expect(validateRules(form({ regulationInnings: '6.5' }))).toHaveProperty('regulationInnings');
    expect(validateRules(form({ regulationInnings: '-3' }))).toHaveProperty('regulationInnings');
    expect(validateRules(form({ regulationInnings: '16' })).regulationInnings).toBe(
      'Enter a whole number of innings from 1 to 15.'
    );
  });

  it('needs a run difference from 1 to 99 when mercy is on', () => {
    expect(validateRules(form({ mercyRunDifferential: '0' })).mercyRunDifferential).toBe(
      'Enter a run difference from 1 to 99.'
    );
    expect(validateRules(form({ mercyRunDifferential: '99' }))).toEqual({});
    expect(validateRules(form({ mercyRunDifferential: '100' })).mercyRunDifferential).toBe(
      'Enter a run difference from 1 to 99.'
    );
    expect(validateRules(form({ mercyRunDifferential: '' }))).toHaveProperty('mercyRunDifferential');
    expect(validateRules(form({ mercyRunDifferential: 'ten' }))).toHaveProperty('mercyRunDifferential');
    expect(validateRules(form({ mercyRunDifferential: '1' }))).toEqual({});
  });

  it('needs the mercy inning from 1 to the regulation innings when mercy is on', () => {
    expect(validateRules(form({ mercyAfterInning: '0' }))).toHaveProperty('mercyAfterInning');
    expect(validateRules(form({ mercyAfterInning: '1' }))).toEqual({});
    expect(validateRules(form({ mercyAfterInning: '6' }))).toEqual({});
    expect(validateRules(form({ mercyAfterInning: '7' })).mercyAfterInning).toBe(
      'Enter an inning from 1 to 6.'
    );
    expect(validateRules(form({ regulationInnings: '9', mercyAfterInning: '7' }))).toEqual({});
    // With the innings themselves invalid, the inning is held to the 15-inning maximum.
    expect(validateRules(form({ regulationInnings: '', mercyAfterInning: '16' })).mercyAfterInning).toBe(
      'Enter an inning from 1 to 15.'
    );
  });

  it('ignores the mercy fields when mercy is off', () => {
    expect(
      validateRules(form({ mercyEnabled: false, mercyRunDifferential: '0', mercyAfterInning: '99' }))
    ).toEqual({});
  });

  it('allows no pitch limit, or a limit from 1 to 200', () => {
    expect(validateRules(form({ maxPitchesPerOuting: '' }))).toEqual({});
    expect(validateRules(form({ maxPitchesPerOuting: '1' }))).toEqual({});
    expect(validateRules(form({ maxPitchesPerOuting: '200' }))).toEqual({});
    expect(validateRules(form({ maxPitchesPerOuting: '0' })).maxPitchesPerOuting).toBe(
      'Enter a pitch limit from 1 to 200, or leave it blank for no limit.'
    );
    expect(validateRules(form({ maxPitchesPerOuting: '201' }))).toHaveProperty('maxPitchesPerOuting');
  });

  it('allows no rest tiers', () => {
    expect(validateRules(form({ restTiers: [] }))).toEqual({});
  });

  it('needs tier pitch counts from 1 to 200 and rest days from 0 to 7', () => {
    const one = (minPitches: string, restDays: string) => form({ restTiers: [{ minPitches, restDays }] });
    expect(validateRules(one('1', '0'))).toEqual({});
    expect(validateRules(one('200', '7'))).toEqual({});
    expect(validateRules(one('0', '1'))['restTiers.0.minPitches']).toBe('Enter 1 to 200 pitches.');
    expect(validateRules(one('201', '1'))).toHaveProperty(['restTiers.0.minPitches']);
    expect(validateRules(one('', '1'))).toHaveProperty(['restTiers.0.minPitches']);
    expect(validateRules(one('50', '8'))['restTiers.0.restDays']).toBe('Enter 0 to 7 rest days.');
    expect(validateRules(one('50', '-1'))).toHaveProperty(['restTiers.0.restDays']);
    expect(validateRules(one('50', '1.5'))).toHaveProperty(['restTiers.0.restDays']);
  });

  it('needs each tier to have fewer pitches than the one above it', () => {
    const equal = form({
      restTiers: [
        { minPitches: '50', restDays: '2' },
        { minPitches: '50', restDays: '1' },
      ],
    });
    expect(validateRules(equal)).toEqual({
      'restTiers.1.minPitches': 'Use fewer pitches than the tier above.',
    });
    const rising = form({
      restTiers: [
        { minPitches: '30', restDays: '1' },
        { minPitches: '60', restDays: '1' },
      ],
    });
    expect(validateRules(rising)).toHaveProperty(['restTiers.1.minPitches']);
  });

  it('never lets a lower tier need more rest than the one above it', () => {
    const more = form({
      restTiers: [
        { minPitches: '60', restDays: '2' },
        { minPitches: '40', restDays: '3' },
      ],
    });
    expect(validateRules(more)).toEqual({
      'restTiers.1.restDays': "Use no more rest days than the tier above.",
    });
    const same = form({
      restTiers: [
        { minPitches: '60', restDays: '2' },
        { minPitches: '40', restDays: '2' },
      ],
    });
    expect(validateRules(same)).toEqual({});
  });
});

describe('summaries', () => {
  it('describes the mercy rule', () => {
    expect(mercySummary(seedRules)).toBe('10 runs after inning 4');
    expect(mercySummary({ ...seedRules, mercy_run_differential: 1 })).toBe('1 run after inning 4');
    expect(mercySummary(DEFAULT_RULES)).toBe('Off');
  });

  it('describes a rest tier', () => {
    expect(restTierSummary({ min_pitches: 66, rest_days: 4 })).toBe('66+ pitches: 4 days of rest');
    expect(restTierSummary({ min_pitches: 21, rest_days: 1 })).toBe('21+ pitches: 1 day of rest');
    expect(restTierSummary({ min_pitches: 1, rest_days: 0 })).toBe('1+ pitches: no rest needed');
  });
});

describe('rulesErrorMessage', () => {
  it("turns the database's refusals into plain text", () => {
    const check = (constraint: string) => ({
      code: '23514',
      message: `new row for relation "rulesets" violates check constraint "${constraint}"`,
    });
    expect(rulesErrorMessage(check('rulesets_regulation_innings_check'))).toBe(
      'Regulation innings must be from 1 to 15.'
    );
    expect(rulesErrorMessage(check('rulesets_mercy_valid'))).toBe(
      'The mercy rule needs a run difference of at least 1 and an inning within regulation.'
    );
    expect(rulesErrorMessage(check('rulesets_mercy_run_differential_range'))).toBe(
      'The mercy run difference must be from 1 to 99.'
    );
    expect(rulesErrorMessage(check('rulesets_max_pitches_range'))).toBe(
      'The pitch limit must be from 1 to 200, or blank for no limit.'
    );
    expect(rulesErrorMessage({ code: '23514', message: 'rest tiers: min_pitches must decrease' })).toBe(
      'Rest-day tiers must go from the most pitches down, 1 to 200 pitches and 0 to 7 days each.'
    );
    expect(rulesErrorMessage({ code: '23514', message: 'something else' })).toBe(RULES_INVALID_MESSAGE);
    expect(rulesErrorMessage({ code: '22023', message: 'raw' })).toBe(RULES_INVALID_MESSAGE);
    expect(rulesErrorMessage({ code: '22003', message: 'smallint out of range' })).toBe(RULES_INVALID_MESSAGE);
    expect(rulesErrorMessage({ code: '42501', message: 'raw' })).toBe(NOT_ALLOWED_MESSAGE);
  });

  it('never shows a raw database message', () => {
    expect(rulesErrorMessage({ code: 'XX000', message: 'internal raw text' })).toBe('Could not save the rules.');
    expect(rulesErrorMessage(new Error('Network request failed'))).toBe('Could not save the rules.');
    expect(rulesErrorMessage({ code: '', message: 'TypeError: Network request failed' })).toBe(
      'Could not save the rules.'
    );
    expect(rulesErrorMessage(null)).toBe('Could not save the rules.');
  });
});
