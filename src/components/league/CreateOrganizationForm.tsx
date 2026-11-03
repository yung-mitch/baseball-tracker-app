import { useState } from 'react';

import {
  DEFAULT_TIMEZONE_LABEL,
  TIMEZONE_PROBLEM,
  TimezoneField,
  zoneOf,
  type TimezoneChoice,
} from '@/components/league/TimezoneField';
import { ThemedText } from '@/components/themed-text';
import { ErrorText, FormScreen, PrimaryButton, TextField } from '@/components/ui';
import { useLeague } from '@/lib/league-context';
import {
  createOrganizationErrorMessage,
  LEAGUE_RELOAD_FAILED_MESSAGE,
  MAX_LEAGUE_NAME_LENGTH,
  MAX_ORGANIZATION_NAME_LENGTH,
  validateLeagueName,
  validateOrganizationName,
} from '@/lib/league-onboarding';
import { createOrganizationWithLeague } from '@/lib/organization-api';

/**
 * Onboarding: creates an organization and its first league in one go (G4), reloads the
 * memberships, then calls `onDone`. The new organization and league are the user's only ones, so
 * they become active by themselves once the memberships list them.
 */
export function CreateOrganizationForm({ onDone }: { onDone: () => void }) {
  const { refresh } = useLeague();
  const [organizationName, setOrganizationName] = useState('');
  const [leagueName, setLeagueName] = useState('');
  const [zone, setZone] = useState<TimezoneChoice>({ label: DEFAULT_TIMEZONE_LABEL, other: '' });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Set once the organization exists and reloading the memberships failed: a retry only reloads.
  const [created, setCreated] = useState(false);

  async function onSubmit() {
    if (submitting) return;
    if (created) {
      await reload();
      return;
    }
    const problem = validateOrganizationName(organizationName) ?? validateLeagueName(leagueName);
    const timezone = zoneOf(zone);
    if (problem || !timezone) {
      setError(problem ?? TIMEZONE_PROBLEM);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await createOrganizationWithLeague({ organizationName, leagueName, timezone });
    } catch (e) {
      setError(createOrganizationErrorMessage(e as { code?: unknown; message?: unknown }));
      setSubmitting(false);
      return;
    }
    setCreated(true);
    await reload();
  }

  async function reload() {
    setError(null);
    setSubmitting(true);
    try {
      await refresh();
    } catch {
      setError(LEAGUE_RELOAD_FAILED_MESSAGE);
      setSubmitting(false);
      return;
    }
    setCreated(false);
    setSubmitting(false);
    onDone();
  }

  return (
    <FormScreen>
      <ThemedText themeColor="onSurfaceVariant">
        An organization holds your leagues and the people who run them. You will be its owner and
        the commissioner of its first league. You can add more leagues and invite people afterwards.
      </ThemedText>
      <TextField
        label="Organization name"
        autoCapitalize="words"
        maxLength={MAX_ORGANIZATION_NAME_LENGTH}
        value={organizationName}
        onChangeText={setOrganizationName}
      />
      <TextField
        label="First league name"
        autoCapitalize="words"
        maxLength={MAX_LEAGUE_NAME_LENGTH}
        value={leagueName}
        onChangeText={setLeagueName}
      />
      <TimezoneField value={zone} onChange={setZone} onSubmit={onSubmit} />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <PrimaryButton
        label={created ? 'Try again' : 'Create organization'}
        onPress={onSubmit}
        loading={submitting}
      />
    </FormScreen>
  );
}
