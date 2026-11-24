import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { DismissKeyboard } from '@/components/DismissKeyboard';
import { OAuthButtons } from '@/components/OAuthButtons';
import { BrandLogo } from '@/components/BrandLogo';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { inputFont, MIN_TOUCH, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useResendConfirmation } from '@/hooks/use-resend-confirmation';
import { useTheme } from '@/hooks/use-theme';
import { useSession } from '@/lib/auth';

const SIGN_UP = '/sign-up' as Href;
const FORGOT_PASSWORD = '/forgot-password' as Href;

export default function SignInScreen() {
  const { signIn } = useSession();
  const router = useRouter();
  const theme = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const resend = useResendConfirmation();

  async function onSubmit() {
    setError(null);
    setUnconfirmed(false);
    setSubmitting(true);
    try {
      await signIn(email.trim(), password);
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code === 'email_not_confirmed') {
        setUnconfirmed(true);
      } else {
        setError(e instanceof Error ? e.message : 'Sign in failed');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const inputStyle = [
    styles.input,
    inputFont,
    { backgroundColor: theme.surfaceContainerLowest, color: theme.onSurface, borderColor: theme.outline },
  ];

  return (
    <ThemedView style={styles.root}>
      <DismissKeyboard style={styles.dismiss}>
      <SafeAreaView style={styles.safeArea}>
        <BrandLogo />
        <ThemedText type="title">Sign in</ThemedText>
        <TextInput
          style={inputStyle}
          placeholder="Email"
          placeholderTextColor={theme.onSurfaceVariant}
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
          value={email}
          onChangeText={setEmail}
        />
        <TextInput
          style={inputStyle}
          placeholder="Password"
          placeholderTextColor={theme.onSurfaceVariant}
          autoCapitalize="none"
          autoComplete="current-password"
          secureTextEntry
          textContentType="password"
          value={password}
          onChangeText={setPassword}
          onSubmitEditing={onSubmit}
        />
        {error ? (
          <ThemedText style={{ color: theme.error }} accessibilityRole="alert">
            {error}
          </ThemedText>
        ) : null}
        {unconfirmed ? (
          <>
            <ThemedText style={{ color: theme.error }} accessibilityRole="alert">
              Confirm your email first. Check your inbox for the link.
            </ThemedText>
            {resend.message ? (
              <ThemedText
                style={resend.failed ? { color: theme.error } : undefined}
                accessibilityRole={resend.failed ? 'alert' : undefined}
                accessibilityLiveRegion={resend.failed ? undefined : 'polite'}>
                {resend.message}
              </ThemedText>
            ) : null}
            <SecondaryButton
              label="Resend confirmation email"
              loading={resend.resending}
              disabled={submitting}
              onPress={() => resend.resend(email.trim())}
            />
          </>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={submitting || !email || !password}
          onPress={onSubmit}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: theme.primaryContainer },
            (pressed || submitting || !email || !password) && styles.buttonDim,
          ]}>
          {submitting ? (
            <ActivityIndicator color={theme.onPrimaryFill} />
          ) : (
            <ThemedText style={[styles.buttonText, { color: theme.onPrimaryFill }]}>Sign in</ThemedText>
          )}
        </Pressable>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Forgot password?"
          disabled={submitting}
          onPress={() => router.push(FORGOT_PASSWORD)}
          style={styles.link}>
          <ThemedText style={{ color: theme.primary, fontWeight: '600' }}>Forgot password?</ThemedText>
        </Pressable>
        <OAuthButtons disabled={submitting} />
        <SecondaryButton
          label="Create account"
          disabled={submitting}
          onPress={() => router.push(SIGN_UP)}
        />
      </SafeAreaView>
      </DismissKeyboard>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center' },
  dismiss: { alignItems: 'center' },
  safeArea: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    justifyContent: 'center',
    paddingHorizontal: Spacing.lg,
    gap: Spacing.md,
  },
  input: {
    minHeight: MIN_TOUCH,
    borderRadius: Radius.default,
    borderWidth: 1.5,
    paddingHorizontal: 12,
    paddingVertical: Spacing.sm,
  },
  button: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    borderRadius: Radius.default,
    paddingVertical: Spacing.sm,
    alignItems: 'center',
  },
  buttonDim: { opacity: 0.6 },
  link: { minHeight: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontWeight: '700' },
});
