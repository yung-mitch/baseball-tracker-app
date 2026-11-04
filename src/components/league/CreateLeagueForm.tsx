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
import { useCreateLeague } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import {
  createLeagueErrorMessage,
  LEAGUE_RELOAD_FAILED_MESSAGE,
  MAX_LEAGUE_NAME_LENGTH,
  validateLeagueName,
} from '@/lib/league-onboarding';

/**
 * Onboarding: creates a league (`create_league`; the creator becomes its original owner),
 * makes it the active league and calls `onDone`. The root layout's guard then swaps onboarding
 * for the app, which opens on Home.
 */
export function CreateLeagueForm({ onDone }: { onDone: () => void }) {
  const { setActiveLeague, refresh } = useLeague();
  const createLeague = useCreateLeague();
  const [name, setName] = useState('');
  const [zone, setZone] = useState<TimezoneChoice>({ label: DEFAULT_TIMEZONE_LABEL, other: '' });
  const [error, setError] = useState<string | null>(null);
  // The league already created when reloading the memberships afterwards failed.
  const [createdId, setCreatedId] = useState<string | null>(null);
  // The league exists but reloading the memberships failed: a retry only reloads.
  const [reloadOnly, setReloadOnly] = useState(false);
  const [activating, setActivating] = useState(false);
  const submitting = createLeague.isPending || activating;

  async function activate(leagueId: string) {
    setActivating(true);
    try {
      await setActiveLeague(leagueId);
    } finally {
      setActivating(false);
    }
    setCreatedId(null);
    onDone();
  }

  async function onSubmit() {
    if (submitting) return;
    setError(null);
    if (reloadOnly) {
      setActivating(true);
      try {
        await refresh();
      } catch {
        setError(LEAGUE_RELOAD_FAILED_MESSAGE);
        return;
      } finally {
        setActivating(false);
      }
      setReloadOnly(false);
      onDone();
      return;
    }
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
    let leagueId: string;
    try {
      leagueId = await createLeague.mutateAsync({ name, timezone });
    } catch (e) {
      if (e instanceof Error && e.message === LEAGUE_RELOAD_FAILED_MESSAGE) setReloadOnly(true);
      setError(createLeagueErrorMessage(e as { code?: unknown; message?: unknown }));
      return;
    }
    setCreatedId(leagueId);
    await activate(leagueId);
  }

  return (
    <FormScreen>
      <ThemedText themeColor="onSurfaceVariant">
        You will be the league&apos;s owner. Add teams and players afterwards, and invite other
        people as owners, scorers or viewers.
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
        label={createdId || reloadOnly ? 'Try again' : 'Create league'}
        onPress={onSubmit}
        loading={submitting}
      />
    </FormScreen>
  );
}
