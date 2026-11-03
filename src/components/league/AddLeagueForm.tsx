import { useState } from 'react';

import {
  DEFAULT_TIMEZONE_LABEL,
  TIMEZONE_PROBLEM,
  TimezoneField,
  zoneOf,
  type TimezoneChoice,
} from '@/components/league/TimezoneField';
import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import { ErrorText, FormScreen, PrimaryButton, TextField } from '@/components/ui';
import { useLeague } from '@/lib/league-context';
import {
  createLeagueErrorMessage,
  LEAGUE_RELOAD_FAILED_MESSAGE,
  MAX_LEAGUE_NAME_LENGTH,
  validateLeagueName,
} from '@/lib/league-onboarding';
import { createLeagueInOrganization } from '@/lib/organization-api';
import { usePermissions } from '@/lib/permissions';

/**
 * Adds a league to the active organization (owners and admins; `create_league`), makes it the
 * active league, then calls `onDone`.
 */
export function AddLeagueForm({ onDone }: { onDone: () => void }) {
  const { activeOrganization, refresh, setActiveLeague } = useLeague();
  const { canAddLeague } = usePermissions();
  const [name, setName] = useState('');
  const [zone, setZone] = useState<TimezoneChoice>({ label: DEFAULT_TIMEZONE_LABEL, other: '' });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The league already created when reloading the memberships afterwards failed.
  const [createdId, setCreatedId] = useState<string | null>(null);

  if (!activeOrganization || !canAddLeague) {
    return (
      <NoAccess
        title="You can't add a league"
        body="Only an organization's owners and admins can add leagues."
        backLabel="Back to settings"
        fallbackHref="/settings"
      />
    );
  }
  const organizationId = activeOrganization.id;

  async function onSubmit() {
    if (submitting) return;
    if (createdId) {
      await activate(createdId);
      return;
    }
    const problem = validateLeagueName(name);
    const timezone = zoneOf(zone);
    if (problem || !timezone) {
      setError(problem ?? TIMEZONE_PROBLEM);
      return;
    }
    setError(null);
    setSubmitting(true);
    let leagueId: string;
    try {
      leagueId = await createLeagueInOrganization({ organizationId, name, timezone });
    } catch (e) {
      setError(createLeagueErrorMessage(e as { code?: unknown; message?: unknown }));
      setSubmitting(false);
      return;
    }
    setCreatedId(leagueId);
    await activate(leagueId);
  }

  // Opens the new league once the memberships list it. A failed reload stops here and a retry
  // only reloads, so a league is never created twice.
  async function activate(leagueId: string) {
    setError(null);
    setSubmitting(true);
    try {
      await refresh();
    } catch {
      setError(LEAGUE_RELOAD_FAILED_MESSAGE);
      setSubmitting(false);
      return;
    }
    await setActiveLeague(leagueId);
    setCreatedId(null);
    setSubmitting(false);
    onDone();
  }

  return (
    <FormScreen>
      <ThemedText themeColor="onSurfaceVariant">
        {`The league is added to ${activeOrganization.name}. You will be its commissioner, and the organization's owners and admins run it with you.`}
      </ThemedText>
      <TextField
        label="League name"
        autoCapitalize="words"
        maxLength={MAX_LEAGUE_NAME_LENGTH}
        value={name}
        onChangeText={setName}
      />
      <TimezoneField value={zone} onChange={setZone} onSubmit={onSubmit} />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <PrimaryButton
        label={createdId ? 'Try again' : 'Add league'}
        onPress={onSubmit}
        loading={submitting}
      />
    </FormScreen>
  );
}
