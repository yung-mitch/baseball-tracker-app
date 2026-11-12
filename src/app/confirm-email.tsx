import { type PropsWithChildren } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ErrorText, FormScreen, LoadingState, PrimaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useSession } from '@/lib/auth';
import { CONFIRMED_MESSAGE } from '@/lib/confirmation-links';

/**
 * Where the sign-up confirmation email lands. The root layout shows only this screen while a
 * confirmation link is handled (`emailConfirmation` in src/lib/auth.tsx): a spinner while the
 * link's one-time code is exchanged, then either "confirmed" (the link was opened on another
 * device, or its code had expired, so the user signs in) or why the link did not work. When the
 * exchange signs the user in, the state clears and the layout moves on to the app instead.
 */
export default function ConfirmEmailScreen() {
  const { emailConfirmation, endEmailConfirmation, session } = useSession();

  if (!emailConfirmation || emailConfirmation.status === 'verifying') {
    return (
      <Shell>
        <LoadingState />
      </Shell>
    );
  }

  if (emailConfirmation.status === 'confirmed') {
    return (
      <Shell>
        <ThemedText type="title">Email confirmed</ThemedText>
        <ThemedText themeColor="onSurfaceVariant">{CONFIRMED_MESSAGE}</ThemedText>
        <PrimaryButton
          label={session ? 'Continue' : 'Sign in'}
          onPress={endEmailConfirmation}
        />
      </Shell>
    );
  }

  return (
    <Shell>
      <ThemedText type="title">Confirm email</ThemedText>
      <ErrorText>{emailConfirmation.message}</ErrorText>
      <PrimaryButton
        label={session ? 'Continue' : 'Back to sign in'}
        onPress={endEmailConfirmation}
      />
    </Shell>
  );
}

function Shell({ children }: PropsWithChildren) {
  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.safeArea}>
        <FormScreen>{children}</FormScreen>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center' },
  safeArea: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.sm,
  },
});
