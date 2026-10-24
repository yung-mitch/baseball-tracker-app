import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ErrorText, FormScreen, PrimaryButton, SecondaryButton, TextField } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useSession } from '@/lib/auth';
import { validateEmail } from '@/lib/auth-validation';

const SIGN_IN = '/sign-in' as Href;

// The emailed link opens the app's reset-password screen (see requestPasswordReset and the
// recovery-link handling in src/lib/auth.tsx). It is a PKCE link: it only works on the device
// that asked for it, and only the newest request's link works (see src/lib/recovery-links.ts),
// so the confirmation says both.
export default function ForgotPasswordScreen() {
  const { requestPasswordReset } = useSession();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  // Sign in is the screen that opened this one, so go back to it rather than stacking another.
  function backToSignIn() {
    if (router.canGoBack()) router.back();
    else router.replace(SIGN_IN);
  }

  async function onSubmit() {
    if (submitting) return;
    const problem = validateEmail(email);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await requestPasswordReset(email);
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the reset email');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.safeArea}>
        <FormScreen>
          <ThemedText type="title">Reset password</ThemedText>
          {sent ? (
            <>
              <ThemedText themeColor="textSecondary">
                If an account exists for {email.trim()}, we sent a link to reset the password.
                Check your email. If you asked more than once, only the most recent email works,
                and you need to open it on this device.
              </ThemedText>
              <PrimaryButton label="Back to sign in" onPress={backToSignIn} />
            </>
          ) : (
            <>
              <ThemedText themeColor="textSecondary">
                Enter your email and we will send you a link to reset your password.
              </ThemedText>
              <TextField
                label="Email"
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="emailAddress"
                value={email}
                onChangeText={setEmail}
                onSubmitEditing={onSubmit}
              />
              {error ? <ErrorText>{error}</ErrorText> : null}
              <PrimaryButton label="Send reset link" onPress={onSubmit} loading={submitting} />
              <SecondaryButton
                label="Back to sign in"
                onPress={backToSignIn}
                disabled={submitting}
              />
            </>
          )}
        </FormScreen>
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
    paddingHorizontal: Spacing.two,
  },
});
