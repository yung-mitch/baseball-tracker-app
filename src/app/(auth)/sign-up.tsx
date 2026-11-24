import { useRouter, type Href } from 'expo-router';
import { useState, type PropsWithChildren } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OAuthButtons } from '@/components/OAuthButtons';
import { BrandLogo } from '@/components/BrandLogo';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ErrorText, FormScreen, PrimaryButton, SecondaryButton, TextField } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useResendConfirmation } from '@/hooks/use-resend-confirmation';
import { useSession } from '@/lib/auth';
import { MAX_DISPLAY_NAME_LENGTH, validateSignUp } from '@/lib/auth-validation';
import { goBackOr } from '@/lib/nav';

const SIGN_IN = '/sign-in' as Href;

export default function SignUpScreen() {
  const { signUp } = useSession();
  const router = useRouter();
  const resend = useResendConfirmation();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState(false);

  // Sign in is the screen that opened this one, so go back to it rather than stacking another.
  function backToSignIn() {
    goBackOr(router, SIGN_IN);
  }

  async function onSubmit() {
    if (submitting) return;
    const problem = validateSignUp({ displayName, email, password, confirmPassword });
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const { needsEmailConfirmation } = await signUp(email, password, displayName);
      // With a session the auth guard in the root layout takes over; nothing to navigate to here.
      if (needsEmailConfirmation) setConfirmEmail(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign up failed');
    } finally {
      setSubmitting(false);
    }
  }

  if (confirmEmail) {
    return (
      <Shell>
        <ThemedText type="title">Check your email</ThemedText>
        <ThemedText themeColor="onSurfaceVariant">
          We sent a confirmation link to {email.trim()}. Open it to finish creating your account,
          then sign in.
        </ThemedText>
        {resend.failed ? <ErrorText>{resend.message}</ErrorText> : null}
        {resend.sent ? (
          <ThemedText accessibilityLiveRegion="polite">{resend.message}</ThemedText>
        ) : null}
        <PrimaryButton label="Back to sign in" onPress={backToSignIn} />
        <SecondaryButton
          label="Resend email"
          onPress={() => resend.resend(email.trim())}
          loading={resend.resending}
        />
      </Shell>
    );
  }

  return (
    <Shell>
      <BrandLogo />
      <ThemedText type="title">Create account</ThemedText>
      <TextField
        label="Name"
        autoCapitalize="words"
        autoComplete="name"
        maxLength={MAX_DISPLAY_NAME_LENGTH}
        textContentType="name"
        value={displayName}
        onChangeText={setDisplayName}
      />
      <TextField
        label="Email"
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="emailAddress"
        value={email}
        onChangeText={setEmail}
      />
      <TextField
        label="Password"
        autoCapitalize="none"
        autoComplete="new-password"
        secureTextEntry
        textContentType="newPassword"
        value={password}
        onChangeText={setPassword}
      />
      <TextField
        label="Confirm password"
        autoCapitalize="none"
        autoComplete="new-password"
        secureTextEntry
        textContentType="newPassword"
        value={confirmPassword}
        onChangeText={setConfirmPassword}
        onSubmitEditing={onSubmit}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <PrimaryButton label="Create account" onPress={onSubmit} loading={submitting} />
      <OAuthButtons disabled={submitting} />
      <SecondaryButton
        label="I already have an account"
        onPress={backToSignIn}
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
