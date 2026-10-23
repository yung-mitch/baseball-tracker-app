import { useState } from 'react';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, FormScreen, PrimaryButton, TextField } from '@/components/ui';
import { redeemInvite } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { normalizeInviteCode, redeemErrorMessage } from '@/lib/league-onboarding';

/**
 * Redeems an invite code, makes that league the active one, then calls `onDone`. Shared by the
 * onboarding route and the signed-in route reachable from Settings.
 */
export function JoinLeagueForm({ onDone }: { onDone: () => void }) {
  const { refresh, setActiveLeague } = useLeague();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit() {
    if (submitting) return;
    const normalized = normalizeInviteCode(code);
    if (!normalized) {
      setError('Enter the invite code.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const { leagueId } = await redeemInvite(normalized);
      await refresh();
      await setActiveLeague(leagueId);
      onDone();
    } catch (e) {
      setError(redeemErrorMessage(e as { code?: unknown; message?: unknown }));
    } finally {
      setSubmitting(false);
    }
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
      <PrimaryButton label="Join league" onPress={onSubmit} loading={submitting} />
    </FormScreen>
  );
}
