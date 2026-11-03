import { useState, type PropsWithChildren } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  ErrorText,
  FormScreen,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useSignOut } from '@/hooks/use-sign-out';
import { useSession } from '@/lib/auth';
import { validateNewPassword } from '@/lib/auth-validation';

/**
 * Where the password-reset email lands. The root layout shows only this screen while a reset
 * link is handled (`passwordRecovery` in src/lib/auth.tsx): first while the link's one-time code
 * is exchanged for a recovery session (with a way back, in case that hangs), then the
 * new-password form. Saving ends the reset, and the layout moves on to the app (or onboarding)
 * as the user is now signed in.
 */
export default function ResetPasswordScreen() {
  const { passwordRecovery, endPasswordRecovery, session } = useSession();

  if (!passwordRecovery || passwordRecovery.status === 'verifying') {
    return (
      <Shell>
        <LoadingState />
        {passwordRecovery ? (
          <SecondaryButton label="Back to sign in" onPress={endPasswordRecovery} />
        ) : null}
      </Shell>
    );
  }

  if (passwordRecovery.status === 'failed') {
    return (
      <Shell>
        <ThemedText type="title">Reset password</ThemedText>
        <ErrorText>{passwordRecovery.message}</ErrorText>
        <PrimaryButton
          label={session ? 'Continue' : 'Back to sign in'}
          onPress={endPasswordRecovery}
        />
      </Shell>
    );
  }

  return <NewPasswordForm />;
}

function NewPasswordForm() {
  const { updatePassword } = useSession();
  const { signOut, signingOut, error: signOutError } = useSignOut();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit() {
    if (submitting) return;
    const problem = validateNewPassword({ password, confirmPassword });
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      // On success the reset ends and the root layout takes over; nothing to navigate to here.
      await updatePassword(password);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the new password.');
      setSubmitting(false);
    }
  }

  return (
    <Shell>
      <ThemedText type="title">Choose a new password</ThemedText>
      <ThemedText themeColor="onSurfaceVariant">
        Enter a new password for your account. You will stay signed in on this device.
      </ThemedText>
      <TextField
        label="New password"
        autoCapitalize="none"
        autoComplete="new-password"
        secureTextEntry
        textContentType="newPassword"
        value={password}
        onChangeText={setPassword}
      />
      <TextField
        label="Confirm new password"
        autoCapitalize="none"
        autoComplete="new-password"
        secureTextEntry
        textContentType="newPassword"
        value={confirmPassword}
        onChangeText={setConfirmPassword}
        onSubmitEditing={onSubmit}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
      {signOutError ? <ErrorText>{signOutError}</ErrorText> : null}
      <PrimaryButton label="Save password" onPress={onSubmit} loading={submitting} />
      <SecondaryButton
        label="Cancel and sign out"
        onPress={signOut}
        loading={signingOut}
        disabled={submitting}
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
