import { useState } from 'react';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, FormScreen, PrimaryButton, TextField } from '@/components/ui';
import { redeemInvite } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import {
  LEAGUE_RELOAD_FAILED_MESSAGE,
  normalizeInviteCode,
  redeemErrorMessage,
} from '@/lib/league-onboarding';

/**
 * Redeems an invite code, makes that league the active one, then calls `onDone`. Shared by the
 * onboarding route and the signed-in route reachable from Settings.
 */
export function JoinLeagueForm({ onDone }: { onDone: () => void }) {
  const { refresh, setActiveLeague } = useLeague();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The league already joined when reloading the memberships afterwards failed.
  const [joinedId, setJoinedId] = useState<string | null>(null);

  async function onSubmit() {
    if (submitting) return;
    if (joinedId) {
      await activate(joinedId);
      return;
    }
    const normalized = normalizeInviteCode(code);
    if (!normalized) {
      setError('Enter the invite code.');
      return;
    }
    setError(null);
    setSubmitting(true);
    let leagueId: string;
    try {
      ({ leagueId } = await redeemInvite(normalized));
    } catch (e) {
      setError(redeemErrorMessage(e as { code?: unknown; message?: unknown }));
      setSubmitting(false);
      return;
    }
    setJoinedId(leagueId);
    await activate(leagueId);
  }

  // Opens the joined league once the memberships list it. A failed reload stops here (never
  // switching to another league) and a retry only reloads: the code may be single-use.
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
    setJoinedId(null);
    setSubmitting(false);
    onDone();
  }

  return (
    <FormScreen>
      <ThemedText themeColor="textSecondary">
        Ask a league or team admin for an invite code, then enter it below.
      </ThemedText>
      <TextField
        label="Invite code"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect={false}
        value={code}
        onChangeText={(text) => setCode(text.toUpperCase())}
        onSubmitEditing={onSubmit}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <PrimaryButton
        label={joinedId ? 'Try again' : 'Join league'}
        onPress={onSubmit}
        loading={submitting}
      />
    </FormScreen>
  );
}
