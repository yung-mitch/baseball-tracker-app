import { useState } from 'react';

import { QrScanner } from '@/components/QrScanner';
import { ThemedText } from '@/components/themed-text';
import { ErrorText, FormScreen, PrimaryButton, SecondaryButton, TextField } from '@/components/ui';
import { useJoinLeague } from '@/hooks/use-join-league';

/**
 * Redeems an invite code, makes what it granted active, then calls `onDone`. Shared by the
 * onboarding route and the signed-in route reachable from Settings. An invite always names a
 * league, which becomes the active one. The redeem itself is `useJoinLeague` (also behind the
 * join-link screen, D-143).
 */
export function JoinLeagueForm({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState<string | null>(null);
  const { join, error, submitting, retrying } = useJoinLeague();

  async function onSubmit() {
    if (await join(code)) onDone();
  }

  return (
    <FormScreen>
      <ThemedText themeColor="onSurfaceVariant">
        Ask a league member for an invite code and enter it below, or scan their invite&apos;s QR code.
      </ThemedText>
      <TextField
        label="Invite code"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect={false}
        value={code}
        onChangeText={(text) => {
          setScanned(null);
          setCode(text.toUpperCase());
        }}
        onSubmitEditing={onSubmit}
      />
      <SecondaryButton label="Scan QR code" onPress={() => setScanning(true)} />
      {scanned ? (
        <ThemedText type="small" themeColor="onSurfaceVariant" accessibilityLiveRegion="polite">
          Scanned code {scanned}. Tap Join league to join.
        </ThemedText>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <PrimaryButton label={retrying ? 'Try again' : 'Join league'} onPress={onSubmit} loading={submitting} />
      {scanning ? (
        <QrScanner
          visible
          onClose={() => setScanning(false)}
          onCode={(next) => {
            setScanning(false);
            setCode(next);
            setScanned(next);
          }}
        />
      ) : null}
    </FormScreen>
  );
}
