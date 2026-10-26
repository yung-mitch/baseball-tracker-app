import { fireEvent, render, waitFor } from '@testing-library/react-native';

import RulesScreen from '@/app/(tabs)/settings/rules';
import { useLeague } from '@/lib/league-context';
import { useLeagueRuleset, useUpdateRuleset } from '@/lib/rules-api';
import { DEFAULT_RULES, type RulesetRow } from '@/lib/ruleset';
import { leagueContext, type PersonaName } from '@/test/personas';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/rules-api', () => ({ useLeagueRuleset: jest.fn(), useUpdateRuleset: jest.fn() }));

const NOTE =
  "Changes apply to games that haven't started yet. Games already started keep the rules they started with.";

const save = jest.fn();
const refetch = jest.fn();

const ruleset: RulesetRow = {
  id: 'R1',
  name: 'MLLB rules',
  regulation_innings: 6,
  mercy_rule_enabled: true,
  mercy_run_differential: 10,
  mercy_after_inning: 4,
  dh_allowed: false,
  courtesy_runner_allowed: true,
  continuous_batting_order: false,
  max_pitches_per_outing: 85,
  pitch_count_rest_rules: [
    { min_pitches: 66, rest_days: 4 },
    { min_pitches: 51, rest_days: 3 },
  ],
};

type Node = { children?: (Node | string)[] | null } | string | null;

/** Every text string in the rendered tree, in tree order. */
function textsInOrder(node: Node | Node[]): string[] {
  if (node === null) return [];
  if (Array.isArray(node)) return node.flatMap(textsInOrder);
  if (typeof node === 'string') return [node];
  return textsInOrder(node.children ?? []);
}

function as(persona: PersonaName) {
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
}

function rules(data: RulesetRow | null) {
  (useLeagueRuleset as jest.Mock).mockReturnValue({
    data,
    isPending: false,
    isError: false,
    error: null,
    refetch,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  save.mockResolvedValue(undefined);
  (useUpdateRuleset as jest.Mock).mockReturnValue({ mutateAsync: save, isPending: false });
  rules(ruleset);
  as('commissioner');
});

describe.each(['viewer', 'awayManager', 'homeTeamAdmin'] as const)('as %s', (persona) => {
  it('shows the rules read-only, marked View only', async () => {
    as(persona);
    const ui = await render(<RulesScreen />);

    expect(ui.getByLabelText('View only')).toBeTruthy();
    expect(ui.getByText('Regulation innings')).toBeTruthy();
    expect(ui.getByText('6')).toBeTruthy();
    expect(ui.getByText('10 runs after inning 4')).toBeTruthy();
    expect(ui.getByText('85')).toBeTruthy();
    expect(ui.getByText('66+ pitches: 4 days of rest')).toBeTruthy();
    expect(ui.getByText('51+ pitches: 3 days of rest')).toBeTruthy();
    expect(ui.getByText(NOTE)).toBeTruthy();
    expect(ui.queryByLabelText('Regulation innings')).toBeNull();
    expect(ui.queryByLabelText('Save')).toBeNull();
    expect(ui.queryByLabelText('Add tier')).toBeNull();
  });
});

describe.each(['leagueAdmin', 'commissioner'] as const)('as %s', (persona) => {
  it('edits and saves the rules', async () => {
    as(persona);
    const ui = await render(<RulesScreen />);

    expect(ui.queryByLabelText('View only')).toBeNull();
    expect(ui.getByLabelText('Regulation innings').props.value).toBe('6');
    await fireEvent.changeText(ui.getByLabelText('Regulation innings'), '7');
    await fireEvent.press(ui.getByLabelText('Designated hitter On'));
    await fireEvent.changeText(ui.getByLabelText('Max pitches per outing'), '');
    await fireEvent.press(ui.getByLabelText('Remove tier 2'));
    await fireEvent.press(ui.getByLabelText('Add tier'));
    await fireEvent.changeText(ui.getByLabelText('Tier 2 minimum pitches'), '36');
    await fireEvent.changeText(ui.getByLabelText('Tier 2 rest days'), '2');
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        regulation_innings: 7,
        mercy_rule_enabled: true,
        mercy_run_differential: 10,
        mercy_after_inning: 4,
        dh_allowed: true,
        courtesy_runner_allowed: true,
        continuous_batting_order: false,
        max_pitches_per_outing: null,
        pitch_count_rest_rules: [
          { min_pitches: 66, rest_days: 4 },
          { min_pitches: 36, rest_days: 2 },
        ],
      })
    );
    expect(await ui.findByText('Saved.')).toBeTruthy();
  });
});

it('renders the note directly under the save button', async () => {
  const ui = await render(<RulesScreen />);
  const texts = textsInOrder(ui.toJSON() as Node);
  const save = texts.indexOf('Save');
  expect(save).toBeGreaterThan(-1);
  expect(texts[save + 1]).toBe(NOTE);
});

it('keeps Save disabled until something changes', async () => {
  const ui = await render(<RulesScreen />);
  expect(ui.getByLabelText('Save').props.accessibilityState).toMatchObject({ disabled: true });
});

it('blocks saving an invalid value and shows the field error', async () => {
  const ui = await render(<RulesScreen />);

  await fireEvent.changeText(ui.getByLabelText('Regulation innings'), '16');
  await fireEvent.press(ui.getByLabelText('Save'));

  expect(ui.getByText('Enter a whole number of innings from 1 to 15.')).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

it('clears a field error and the save error when that field is edited', async () => {
  const ui = await render(<RulesScreen />);

  await fireEvent.changeText(ui.getByLabelText('Regulation innings'), '16');
  await fireEvent.changeText(ui.getByLabelText('Max pitches per outing'), '0');
  await fireEvent.press(ui.getByLabelText('Save'));
  expect(ui.getByText('Fix the highlighted values to save.')).toBeTruthy();

  await fireEvent.changeText(ui.getByLabelText('Regulation innings'), '7');
  expect(ui.queryByText('Enter a whole number of innings from 1 to 15.')).toBeNull();
  expect(ui.queryByText('Fix the highlighted values to save.')).toBeNull();
  // The other field keeps its error until it is edited too.
  expect(ui.getByText('Enter a pitch limit from 1 to 200, or leave it blank for no limit.')).toBeTruthy();

  await fireEvent.changeText(ui.getByLabelText('Tier 2 minimum pitches'), '70');
  await fireEvent.press(ui.getByLabelText('Save'));
  expect(ui.getByText('Use fewer pitches than the tier above.')).toBeTruthy();
  await fireEvent.changeText(ui.getByLabelText('Tier 2 minimum pitches'), '40');
  expect(ui.queryByText('Use fewer pitches than the tier above.')).toBeNull();
});

it('clears a refused save message when the user edits', async () => {
  save.mockRejectedValue({ code: '42501', message: 'raw' });
  const ui = await render(<RulesScreen />);

  await fireEvent.changeText(ui.getByLabelText('Regulation innings'), '7');
  await fireEvent.press(ui.getByLabelText('Save'));
  expect(await ui.findByText("You don't have permission to do that.")).toBeTruthy();

  await fireEvent.press(ui.getByLabelText('Designated hitter On'));
  expect(ui.queryByText("You don't have permission to do that.")).toBeNull();
});

it('blocks a tier with more pitches than the one above it', async () => {
  const ui = await render(<RulesScreen />);

  await fireEvent.changeText(ui.getByLabelText('Tier 2 minimum pitches'), '70');
  await fireEvent.press(ui.getByLabelText('Save'));

  expect(ui.getByText('Use fewer pitches than the tier above.')).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

it('hides the mercy numbers while mercy is off', async () => {
  const ui = await render(<RulesScreen />);

  expect(ui.getByLabelText('Mercy run difference').props.value).toBe('10');
  await fireEvent.press(ui.getByLabelText('Mercy rule Off'));
  expect(ui.queryByLabelText('Mercy run difference')).toBeNull();
  expect(ui.queryByLabelText('Mercy after inning')).toBeNull();
});

it('shows the defaults for a league with no ruleset, and saves them as its first', async () => {
  rules(null);
  const ui = await render(<RulesScreen />);

  expect(ui.getByLabelText('Regulation innings').props.value).toBe('6');
  expect(ui.getByLabelText('Mercy rule Off').props.accessibilityState).toMatchObject({ selected: true });
  expect(ui.getByLabelText('Max pitches per outing').props.value).toBe('');
  expect(ui.getByText('No rest-day tiers.')).toBeTruthy();

  await fireEvent.changeText(ui.getByLabelText('Regulation innings'), '5');
  await fireEvent.press(ui.getByLabelText('Save'));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ ...DEFAULT_RULES, regulation_innings: 5 }));
});

it('shows the defaults read-only for a league with no ruleset', async () => {
  rules(null);
  as('viewer');
  const ui = await render(<RulesScreen />);

  expect(ui.getByText('6')).toBeTruthy();
  expect(ui.getAllByText('Off').length).toBeGreaterThan(0);
  expect(ui.getByText('No limit')).toBeTruthy();
  expect(ui.getByText('None')).toBeTruthy();
});

it.each([
  [
    { code: '23514', message: 'new row for relation "rulesets" violates check constraint "rulesets_mercy_valid"' },
    'The mercy rule needs a run difference of at least 1 and an inning within regulation.',
  ],
  [{ code: '23514', message: 'rest tiers: must be a JSON array' }, /^Rest-day tiers must go/],
  [{ code: '22023', message: 'raw invalid' }, "Those rules aren't valid. Check the values and try again."],
  [{ code: '42501', message: 'raw denied' }, "You don't have permission to do that."],
])('maps a refused save to plain text (%o)', async (refusal, text) => {
  save.mockRejectedValue(refusal);
  const ui = await render(<RulesScreen />);

  await fireEvent.changeText(ui.getByLabelText('Regulation innings'), '7');
  await fireEvent.press(ui.getByLabelText('Save'));

  expect(await ui.findByText(text)).toBeTruthy();
  expect(ui.queryByText(refusal.message)).toBeNull();
});

it('shows a load error with a retry', async () => {
  (useLeagueRuleset as jest.Mock).mockReturnValue({
    isPending: false,
    isError: true,
    error: { code: '42501', message: 'raw' },
    refetch,
  });
  const ui = await render(<RulesScreen />);

  expect(ui.getByText("You don't have permission to do that.")).toBeTruthy();
  await fireEvent.press(ui.getByLabelText('Try again'));
  expect(refetch).toHaveBeenCalled();
});
