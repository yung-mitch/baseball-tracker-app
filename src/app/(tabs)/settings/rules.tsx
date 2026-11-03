import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Card, SectionTitle } from '@/components/league/settings-ui';
import { ViewOnlyBadge } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ChipGroup,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { adminErrorMessage } from '@/lib/league-settings';
import { usePermissions } from '@/lib/permissions';
import { useLeagueRuleset, useUpdateRuleset } from '@/lib/rules-api';
import {
  DEFAULT_RULES,
  mercySummary,
  restTierSummary,
  RULES_NOTE,
  rulesErrorMessage,
  rulesFormFromRow,
  rulesRowFromForm,
  validateRules,
  type RulesErrors,
  type RulesField,
  type RulesForm,
  type RulesValues,
} from '@/lib/ruleset';

const ON_OFF = ['On', 'Off'] as const;
type OnOff = (typeof ON_OFF)[number];
const onOff = (value: boolean): OnOff => (value ? 'On' : 'Off');
const allowed = (value: boolean) => (value ? 'Allowed' : 'Not allowed');

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <ThemedText type="smallBold">{label}</ThemedText>
      <ThemedText>{value}</ThemedText>
    </View>
  );
}

function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <ChipGroup
      label={label}
      options={ON_OFF}
      value={onOff(value)}
      onChange={(next) => onChange(next === 'On')}
      allowClear={false}
    />
  );
}

/** The rules as text, for members below league staff. */
function RulesSummary({ rules }: { rules: RulesValues }) {
  return (
    <FormScreen>
      <ViewOnlyBadge />
      <SectionTitle>Game</SectionTitle>
      <Card>
        <Row label="Regulation innings" value={String(rules.regulation_innings)} />
        <Row label="Mercy rule" value={mercySummary(rules)} />
        <Row label="Designated hitter" value={allowed(rules.dh_allowed)} />
        <Row label="Courtesy runners" value={allowed(rules.courtesy_runner_allowed)} />
        <Row label="Continuous batting order" value={onOff(rules.continuous_batting_order)} />
      </Card>
      <SectionTitle>Pitching</SectionTitle>
      <Card>
        <Row
          label="Max pitches per outing"
          value={rules.max_pitches_per_outing === null ? 'No limit' : String(rules.max_pitches_per_outing)}
        />
        <ThemedText type="smallBold">Rest days</ThemedText>
        {rules.pitch_count_rest_rules.length === 0 ? (
          <ThemedText>None</ThemedText>
        ) : (
          rules.pitch_count_rest_rules.map((tier, i) => (
            // A tier is its position in the ladder.
            <ThemedText key={i}>{restTierSummary(tier)}</ThemedText>
          ))
        )}
      </Card>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        Only league staff can change the rules.
      </ThemedText>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        {RULES_NOTE}
      </ThemedText>
    </FormScreen>
  );
}

/**
 * The league's game rules. League staff edit them; every other member sees them read-only. A
 * league with no ruleset shows the defaults, and saving creates its ruleset.
 */
export default function RulesScreen() {
  const { canManageLeague } = usePermissions();
  const ruleset = useLeagueRuleset();
  const update = useUpdateRuleset();
  // null until the user edits a field; until then the form shows the saved rules.
  const [draft, setDraft] = useState<RulesForm | null>(null);
  const [errors, setErrors] = useState<RulesErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (ruleset.isPending) return <LoadingState />;
  if (ruleset.isError) {
    return (
      <ListError
        message={adminErrorMessage(ruleset.error, 'Could not load the rules.')}
        onRetry={() => void ruleset.refetch()}
      />
    );
  }

  const savedRules = ruleset.data ?? DEFAULT_RULES;
  if (!canManageLeague) return <RulesSummary rules={savedRules} />;

  const form = draft ?? rulesFormFromRow(savedRules);
  // Any edit clears the save message; the edited fields' own errors go too, the others stay
  // until the next save checks them again.
  const edit = (patch: Partial<RulesForm>, cleared: readonly RulesField[] = []) => {
    setDraft({ ...form, ...patch });
    setSaved(false);
    setSaveError(null);
    if (cleared.length > 0) {
      setErrors((prev) => {
        const next = { ...prev };
        for (const field of cleared) delete next[field];
        return next;
      });
    }
  };
  const editTier = (index: number, patch: Partial<RulesForm['restTiers'][number]>) =>
    edit(
      { restTiers: form.restTiers.map((t, i) => (i === index ? { ...t, ...patch } : t)) },
      Object.keys(patch).map((key) => `restTiers.${index}.${key}` as RulesField)
    );
  // Adding or removing a tier renumbers the ones below it, so their errors no longer line up.
  const setTiers = (restTiers: RulesForm['restTiers']) =>
    edit(
      { restTiers },
      Object.keys(errors).filter((key) => key.startsWith('restTiers.')) as RulesField[]
    );

  async function onSave() {
    const invalid = validateRules(form);
    setErrors(invalid);
    if (Object.keys(invalid).length > 0) {
      setSaveError('Fix the highlighted values to save.');
      return;
    }
    setSaveError(null);
    try {
      await update.mutateAsync(rulesRowFromForm(form));
      setDraft(null);
      setSaved(true);
    } catch (e) {
      setSaveError(rulesErrorMessage(e));
    }
  }

  const numberField = {
    keyboardType: 'number-pad',
    autoCorrect: false,
    autoCapitalize: 'none',
  } as const;

  return (
    <FormScreen>
      <SectionTitle>Game</SectionTitle>
      <TextField
        label="Regulation innings"
        value={form.regulationInnings}
        onChangeText={(regulationInnings) => edit({ regulationInnings }, ['regulationInnings'])}
        maxLength={2}
        error={errors.regulationInnings}
        {...numberField}
      />
      <Toggle
        label="Mercy rule"
        value={form.mercyEnabled}
        onChange={(mercyEnabled) =>
          edit({ mercyEnabled }, ['mercyRunDifferential', 'mercyAfterInning'])
        }
      />
      {form.mercyEnabled ? (
        <>
          <TextField
            label="Mercy run difference"
            value={form.mercyRunDifferential}
            onChangeText={(mercyRunDifferential) =>
              edit({ mercyRunDifferential }, ['mercyRunDifferential'])
            }
            maxLength={2}
            error={errors.mercyRunDifferential}
            {...numberField}
          />
          <TextField
            label="Mercy after inning"
            value={form.mercyAfterInning}
            onChangeText={(mercyAfterInning) => edit({ mercyAfterInning }, ['mercyAfterInning'])}
            maxLength={2}
            error={errors.mercyAfterInning}
            {...numberField}
          />
        </>
      ) : null}
      <Toggle label="Designated hitter" value={form.dhAllowed} onChange={(dhAllowed) => edit({ dhAllowed })} />
      <Toggle
        label="Courtesy runners"
        value={form.courtesyRunnerAllowed}
        onChange={(courtesyRunnerAllowed) => edit({ courtesyRunnerAllowed })}
      />
      <Toggle
        label="Continuous batting order"
        value={form.continuousBattingOrder}
        onChange={(continuousBattingOrder) => edit({ continuousBattingOrder })}
      />

      <SectionTitle>Pitching</SectionTitle>
      <TextField
        label="Max pitches per outing"
        value={form.maxPitchesPerOuting}
        onChangeText={(maxPitchesPerOuting) => edit({ maxPitchesPerOuting }, ['maxPitchesPerOuting'])}
        placeholder="No limit"
        maxLength={3}
        error={errors.maxPitchesPerOuting}
        {...numberField}
      />
      <ThemedText type="smallBold">Rest-day tiers</ThemedText>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        A pitcher who throws at least this many pitches in a day rests this many days. List the
        highest pitch count first.
      </ThemedText>
      {form.restTiers.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">No rest-day tiers.</ThemedText>
      ) : null}
      {form.restTiers.map((tier, i) => {
        const n = i + 1;
        return (
          // Tiers have no id; a tier is its position in the ladder.
          <Card key={i}>
            <TextField
              label={`Tier ${n} minimum pitches`}
              value={tier.minPitches}
              onChangeText={(minPitches) => editTier(i, { minPitches })}
              maxLength={3}
              error={errors[`restTiers.${i}.minPitches`]}
              {...numberField}
            />
            <TextField
              label={`Tier ${n} rest days`}
              value={tier.restDays}
              onChangeText={(restDays) => editTier(i, { restDays })}
              maxLength={1}
              error={errors[`restTiers.${i}.restDays`]}
              {...numberField}
            />
            <SecondaryButton
              label="Remove"
              accessibilityLabel={`Remove tier ${n}`}
              destructive
              onPress={() => setTiers(form.restTiers.filter((_, j) => j !== i))}
            />
          </Card>
        );
      })}
      <SecondaryButton
        label="Add tier"
        onPress={() => setTiers([...form.restTiers, { minPitches: '', restDays: '' }])}
      />

      {saveError ? <ErrorText>{saveError}</ErrorText> : null}
      {saved ? (
        <ThemedText type="small" themeColor="onSurfaceVariant" accessibilityLiveRegion="polite">
          Saved.
        </ThemedText>
      ) : null}
      <PrimaryButton
        label="Save"
        loading={update.isPending}
        disabled={draft === null}
        onPress={() => void onSave()}
      />
      <ThemedText type="small" themeColor="onSurfaceVariant">
        {RULES_NOTE}
      </ThemedText>
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  row: { gap: Spacing.xxs },
});
