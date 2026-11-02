import { useRouter, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ErrorText, PrimaryButton, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useSignOut } from '@/hooks/use-sign-out';

export default function OnboardingScreen() {
  const router = useRouter();
  const { signOut, signingOut, error } = useSignOut();

  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.body}>
          <ThemedText type="title">Welcome to MLLB</ThemedText>
          <ThemedText themeColor="textSecondary">
            You are not in a league yet. Start your own organization with its first league, or join one
            with an invite code from an organization, league or team admin.
          </ThemedText>
          <PrimaryButton
            label="Create your organization"
            onPress={() => router.push('/onboarding/create-league' as Href)}
          />
          <SecondaryButton
            label="Join with an invite code"
            onPress={() => router.push('/onboarding/join' as Href)}
          />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <SecondaryButton label="Sign out" onPress={signOut} loading={signingOut} />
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
