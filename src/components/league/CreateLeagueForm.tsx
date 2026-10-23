import { useState } from 'react';

import { ThemedText } from '@/components/themed-text';
import { ChipGroup, ErrorText, FormScreen, PrimaryButton, TextField } from '@/components/ui';
import { createLeague } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import {
  MAX_LEAGUE_NAME_LENGTH,
  OTHER_TIMEZONE,
  TIMEZONE_CHOICES,
  TIMEZONE_LABELS,
  createLeagueErrorMessage,
  resolveTimezone,
  validateLeagueName,
} from '@/lib/league-onboarding';

const DEFAULT_LABEL: string = TIMEZONE_CHOICES[0].label;

/**
 * Creates a league, makes it the active one, then calls `onDone`. Shared by the onboarding
 * route and the signed-in route reachable from Settings.
 */
export function CreateLeagueForm({ onDone }: { onDone: () => void }) {
  const { refresh, setActiveLeague } = useLeague();
  const [name, setName] = useState('');
  const [zoneLabel, setZoneLabel] = useState<string>(DEFAULT_LABEL);
  const [otherZone, setOtherZone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit() {
    if (submitting) return;
    const problem = validateLeagueName(name);
    const timezone = resolveTimezone(zoneLabel, otherZone);
    if (problem || !timezone) {
      setError(problem ?? 'Enter a timezone, for example America/Chicago.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const leagueId = await createLeague(name, timezone);
      await refresh();
      await setActiveLeague(leagueId);
      onDone();
    } catch (e) {
      setError(createLeagueErrorMessage(e as { code?: unknown; message?: unknown }));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FormScreen>
      <ThemedText themeColor="textSecondary">
        You will be the commissioner. You can invite coaches and scorers afterwards.
      </ThemedText>
      <TextField
        label="League name"
        autoCapitalize="words"
        maxLength={MAX_LEAGUE_NAME_LENGTH}
        value={name}
        onChangeText={setName}
      />
      <ChipGroup
        label="Timezone"
        options={TIMEZONE_LABELS}
        value={zoneLabel}
        onChange={(next) => setZoneLabel(next ?? DEFAULT_LABEL)}
        allowClear={false}
      />
      {zoneLabel === OTHER_TIMEZONE ? (
        <TextField
          label="Timezone name"
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Europe/London"
          value={otherZone}
          onChangeText={setOtherZone}
          onSubmitEditing={onSubmit}
        />
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <PrimaryButton label="Create league" onPress={onSubmit} loading={submitting} />
    </FormScreen>
  );
}
