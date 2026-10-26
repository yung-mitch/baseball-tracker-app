/**
 * Pure helpers for the Rules settings screen: the form <-> row mapping, the checks (the same
 * rules `20261025000400_ruleset_rules.sql` enforces on `rulesets`), labels and error text.
 *
 * Rest-day tiers keep the order `pitch_count_rest_rules` is stored in: the highest pitch count
 * first (the seed's `[{66,4},{51,3},{36,2},{21,1}]`). Down the list `min_pitches` strictly
 * decreases and `rest_days` never increases, which is "more pitches never means less rest".
 */
import { adminErrorMessage, NOT_ALLOWED_MESSAGE } from '@/lib/league-settings';

/** One tier of the rest ladder as stored: throw at least `min_pitches`, rest `rest_days`. */
export type RestTier = { min_pitches: number; rest_days: number };

/** The editable columns of `rulesets`. */
export type RulesValues = {
  regulation_innings: number;
  mercy_rule_enabled: boolean;
  mercy_run_differential: number | null;
  mercy_after_inning: number | null;
  dh_allowed: boolean;
  courtesy_runner_allowed: boolean;
  continuous_batting_order: boolean;
  max_pitches_per_outing: number | null;
  pitch_count_rest_rules: RestTier[];
};

/** A league's current ruleset row. */
export type RulesetRow = RulesValues & { id: string; name: string };

export type RestTierForm = { minPitches: string; restDays: string };

export type RulesForm = {
  regulationInnings: string;
  mercyEnabled: boolean;
  mercyRunDifferential: string;
  mercyAfterInning: string;
  dhAllowed: boolean;
  courtesyRunnerAllowed: boolean;
  continuousBattingOrder: boolean;
  maxPitchesPerOuting: string;
  restTiers: RestTierForm[];
};

/** A form field an error can belong to; tiers are `restTiers.<index>.<field>`. */
export type RulesField =
  | 'regulationInnings'
  | 'mercyRunDifferential'
  | 'mercyAfterInning'
  | 'maxPitchesPerOuting'
  | `restTiers.${number}.minPitches`
  | `restTiers.${number}.restDays`;

export type RulesErrors = Partial<Record<RulesField, string>>;

export const MAX_REGULATION_INNINGS = 15;
export const MAX_PITCHES = 200;
export const MAX_REST_DAYS = 7;
/** `rulesets_mercy_run_differential_range`: the run difference is 1 to 99, mercy on or off. */
export const MAX_MERCY_RUNS = 99;

/**
 * The column defaults: what `create_league` gives a new league. A league with no ruleset
 * (`leagues.ruleset_id` null) shows these on the Rules screen, but its games get an empty `{}`
 * snapshot (`games_snapshot_ruleset`), not these values.
 */
export const DEFAULT_RULES: RulesValues = {
  regulation_innings: 6,
  mercy_rule_enabled: false,
  mercy_run_differential: null,
  mercy_after_inning: null,
  dh_allowed: false,
  courtesy_runner_allowed: false,
  continuous_batting_order: false,
  max_pitches_per_outing: null,
  pitch_count_rest_rules: [],
};

const isWholeNumber = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

/**
 * The stored ladder, in stored order. `pitch_count_rest_rules` is JSON, so anything that is not
 * a `{min_pitches, rest_days}` pair of whole numbers is dropped (and a non-array is no tiers).
 */
export function parseRestTiers(json: unknown): RestTier[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((tier: unknown) => {
    if (!tier || typeof tier !== 'object') return [];
    const { min_pitches, rest_days } = tier as Record<string, unknown>;
    return isWholeNumber(min_pitches) && isWholeNumber(rest_days) ? [{ min_pitches, rest_days }] : [];
  });
}

/** A whole number typed in a field (surrounding spaces allowed), or null. */
function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  return /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : null;
}

const inRange = (n: number | null, min: number, max: number): n is number =>
  n !== null && n >= min && n <= max;

const numberText = (n: number | null) => (n === null ? '' : String(n));

export function rulesFormFromRow(row: RulesValues): RulesForm {
  return {
    regulationInnings: String(row.regulation_innings),
    mercyEnabled: row.mercy_rule_enabled,
    mercyRunDifferential: numberText(row.mercy_run_differential),
    mercyAfterInning: numberText(row.mercy_after_inning),
    dhAllowed: row.dh_allowed,
    courtesyRunnerAllowed: row.courtesy_runner_allowed,
    continuousBattingOrder: row.continuous_batting_order,
    maxPitchesPerOuting: numberText(row.max_pitches_per_outing),
    restTiers: row.pitch_count_rest_rules.map((t) => ({
      minPitches: String(t.min_pitches),
      restDays: String(t.rest_days),
    })),
  };
}

/**
 * The row to save for a form that `validateRules` passed. While mercy is off its two numbers
 * are kept when the database would accept them (so turning it back on restores them), else
 * saved as null.
 */
export function rulesRowFromForm(form: RulesForm): RulesValues {
  const positiveOrNull = (text: string, max = Infinity) => {
    const n = wholeNumber(text);
    return n !== null && n >= 1 && n <= max ? n : null;
  };
  return {
    regulation_innings: wholeNumber(form.regulationInnings) ?? DEFAULT_RULES.regulation_innings,
    mercy_rule_enabled: form.mercyEnabled,
    mercy_run_differential: positiveOrNull(form.mercyRunDifferential, MAX_MERCY_RUNS),
    mercy_after_inning: positiveOrNull(form.mercyAfterInning),
    dh_allowed: form.dhAllowed,
    courtesy_runner_allowed: form.courtesyRunnerAllowed,
    continuous_batting_order: form.continuousBattingOrder,
    max_pitches_per_outing: wholeNumber(form.maxPitchesPerOuting),
    pitch_count_rest_rules: form.restTiers.map((t) => ({
      min_pitches: wholeNumber(t.minPitches) ?? 0,
      rest_days: wholeNumber(t.restDays) ?? 0,
    })),
  };
}

/** Field errors for the form; empty when it can be saved. */
export function validateRules(form: RulesForm): RulesErrors {
  const errors: RulesErrors = {};

  const innings = wholeNumber(form.regulationInnings);
  const inningsOk = inRange(innings, 1, MAX_REGULATION_INNINGS);
  if (!inningsOk) {
    errors.regulationInnings = `Enter a whole number of innings from 1 to ${MAX_REGULATION_INNINGS}.`;
  }

  if (form.mercyEnabled) {
    if (!inRange(wholeNumber(form.mercyRunDifferential), 1, MAX_MERCY_RUNS)) {
      errors.mercyRunDifferential = `Enter a run difference from 1 to ${MAX_MERCY_RUNS}.`;
    }
    const lastInning = inningsOk ? innings : MAX_REGULATION_INNINGS;
    if (!inRange(wholeNumber(form.mercyAfterInning), 1, lastInning)) {
      errors.mercyAfterInning = `Enter an inning from 1 to ${lastInning}.`;
    }
  }

  if (form.maxPitchesPerOuting.trim() && !inRange(wholeNumber(form.maxPitchesPerOuting), 1, MAX_PITCHES)) {
    errors.maxPitchesPerOuting = `Enter a pitch limit from 1 to ${MAX_PITCHES}, or leave it blank for no limit.`;
  }

  // The previous tier's values, when they were valid (an invalid one is reported on its own).
  let above: { pitches: number | null; days: number | null } = { pitches: null, days: null };
  form.restTiers.forEach((tier, i) => {
    const pitches = wholeNumber(tier.minPitches);
    const days = wholeNumber(tier.restDays);
    const pitchesOk = inRange(pitches, 1, MAX_PITCHES);
    const daysOk = inRange(days, 0, MAX_REST_DAYS);
    if (!pitchesOk) {
      errors[`restTiers.${i}.minPitches`] = `Enter 1 to ${MAX_PITCHES} pitches.`;
    } else if (above.pitches !== null && pitches >= above.pitches) {
      errors[`restTiers.${i}.minPitches`] = 'Use fewer pitches than the tier above.';
    }
    if (!daysOk) {
      errors[`restTiers.${i}.restDays`] = `Enter 0 to ${MAX_REST_DAYS} rest days.`;
    } else if (above.days !== null && days > above.days) {
      errors[`restTiers.${i}.restDays`] = 'Use no more rest days than the tier above.';
    }
    above = { pitches: pitchesOk ? pitches : null, days: daysOk ? days : null };
  });

  return errors;
}

/** "10 runs after inning 4", or "Off". */
export function mercySummary(rules: RulesValues): string {
  if (!rules.mercy_rule_enabled) return 'Off';
  const runs = rules.mercy_run_differential ?? 0;
  return `${runs} ${runs === 1 ? 'run' : 'runs'} after inning ${rules.mercy_after_inning ?? '?'}`;
}

/** "66+ pitches: 4 days of rest". */
export function restTierSummary(tier: RestTier): string {
  const rest =
    tier.rest_days === 0
      ? 'no rest needed'
      : `${tier.rest_days} ${tier.rest_days === 1 ? 'day' : 'days'} of rest`;
  return `${tier.min_pitches}+ pitches: ${rest}`;
}

/**
 * Shown on the Rules screen: rules are snapshotted onto each game when it is created and taken
 * again when it starts (`games_update_snapshot_ruleset`), so an edit reaches every game not yet
 * started.
 */
export const RULES_NOTE =
  "Changes apply to games that haven't started yet. Games already started keep the rules they started with.";

export const RULES_INVALID_MESSAGE = "Those rules aren't valid. Check the values and try again.";

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

/**
 * Plain text for a failed rules save. The database refuses bad values with 23514 (the
 * `rulesets` CHECK constraints, named in the message, and `rulesets_rest_rules_guard`, whose
 * messages start "rest tiers:"); other invalid input is 22023 or 22003. Raw database text is
 * never shown: an unknown database code gets the fallback.
 */
export function rulesErrorMessage(error: unknown): string {
  const e = error as ErrorLike;
  const code = e && typeof e.code === 'string' ? e.code : null;
  const message = e && typeof e.message === 'string' ? e.message : '';
  if (code === '23514') {
    if (message.includes('rulesets_regulation_innings_check')) {
      return `Regulation innings must be from 1 to ${MAX_REGULATION_INNINGS}.`;
    }
    if (message.includes('rulesets_mercy_run_differential_range')) {
      return `The mercy run difference must be from 1 to ${MAX_MERCY_RUNS}.`;
    }
    if (message.includes('rulesets_mercy_valid')) {
      return 'The mercy rule needs a run difference of at least 1 and an inning within regulation.';
    }
    if (message.includes('rulesets_max_pitches_range')) {
      return `The pitch limit must be from 1 to ${MAX_PITCHES}, or blank for no limit.`;
    }
    if (message.startsWith('rest tiers')) {
      return `Rest-day tiers must go from the most pitches down, 1 to ${MAX_PITCHES} pitches and 0 to ${MAX_REST_DAYS} days each.`;
    }
    return RULES_INVALID_MESSAGE;
  }
  if (code === '22023' || code === '22003') return RULES_INVALID_MESSAGE;
  if (code === '42501') return NOT_ALLOWED_MESSAGE;
  if (code !== null && code !== 'P0002') return 'Could not save the rules.';
  return adminErrorMessage(error, 'Could not save the rules.');
}
