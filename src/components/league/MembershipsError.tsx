import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ErrorText, PrimaryButton, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useSession } from '@/lib/auth';
import { useLeague } from '@/lib/league-context';

/** Shown instead of the app when the user's leagues could not be loaded. */
export function MembershipsError() {
  const { error, refresh } = useLeague();
  const { signOut } = useSession();
  const [retrying, setRetrying] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  async function onRetry() {
    setRetrying(true);
    try {
      await refresh();
    } finally {
      setRetrying(false);
    }
  }

  async function onSignOut() {
    setSigningOut(true);
    setSignOutError(null);
    try {
      await signOut();
    } catch (e) {
      setSignOutError(e instanceof Error ? e.message : 'Could not sign out.');
      setSigningOut(false);
    }
  }

  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.body}>
          <ThemedText type="subtitle">Could not load your leagues</ThemedText>
          <ErrorText>{error?.message ?? 'Something went wrong.'}</ErrorText>
          {signOutError ? <ErrorText>{signOutError}</ErrorText> : null}
          <PrimaryButton label="Retry" onPress={() => void onRetry()} loading={retrying} />
          <SecondaryButton
            label="Sign out"
            onPress={() => void onSignOut()}
            loading={signingOut}
            disabled={retrying}
          />
        </View>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center' },
  safeArea: { flex: 1, width: '100%', maxWidth: MaxContentWidth, padding: Spacing.three },
  body: { flex: 1, justifyContent: 'center', gap: Spacing.three },
});
