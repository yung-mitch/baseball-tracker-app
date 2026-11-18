import { useState } from 'react';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, FormScreen, PrimaryButton, TextField } from '@/components/ui';
import { useJoinLeague } from '@/hooks/use-join-league';

/**
 * Redeems an invite code, makes what it granted active, then calls `onDone`. Shared by the
 * onboarding route and the signed-in route reachable from Settings. An invite always names a
 * league, which becomes the active one. The redeem itself is `useJoinLeague` (also behind the
 * join-link screen, D-143).
 */
export function JoinLeagueForm({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const { join, error, submitting, retrying } = useJoinLeague();

  async function onSubmit() {
    if (await join(code)) onDone();
  }

  return (
    <FormScreen>
      <ThemedText themeColor="onSurfaceVariant">
        Ask a league owner or scorer for an invite code, then enter it below.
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
      <PrimaryButton label={retrying ? 'Try again' : 'Join league'} onPress={onSubmit} loading={submitting} />
    </FormScreen>
  );
}
