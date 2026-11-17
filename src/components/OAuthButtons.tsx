import { useGlobalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, LoadingState, SecondaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/lib/auth';
import { OAUTH_PROVIDER_LABELS, type OAuthProvider } from '@/lib/oauth-links';

const PROVIDERS: OAuthProvider[] = ['google', 'github'];
const AUTH_PARAMS = ['code', 'error', 'error_code', 'error_description'] as const;
const SIGN_IN = '/sign-in' as Href;

/**
 * "Continue with Google / GitHub" on the sign-in and sign-up screens. The first use creates the
 * account, so both screens show the same buttons. Web only: native apps would need an in-app
 * browser and deep-link return, deferred (docs/handbook/decisions.md). Shows the returning
 * sign-in's spinner or failure (`oauthSignIn` in src/lib/auth.tsx).
 */
export function OAuthButtons({ disabled }: { disabled?: boolean }) {
  const { signInWithProvider, oauthSignIn } = useSession();
  const [starting, setStarting] = useState<OAuthProvider | null>(null);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const params = useGlobalSearchParams();
  const hasAuthParams = AUTH_PARAMS.some((key) => params[key] !== undefined);

  // The provider's return leaves `?code=` or `?error=` on /sign-in. AuthProvider clears the address
  // bar, but on the first load Expo Router writes its own URL afterwards, so drop them through the
  // router too: a refresh must not replay a spent code or an old error.
  useEffect(() => {
    if (Platform.OS === 'web' && hasAuthParams && oauthSignIn) {
      router.replace(SIGN_IN);
    }
  }, [hasAuthParams, oauthSignIn, router]);

  if (Platform.OS !== 'web') return null;
  if (oauthSignIn?.status === 'verifying') return <LoadingState />;

  async function start(provider: OAuthProvider) {
    setError(null);
    setStarting(provider);
    try {
      // On success the browser leaves the page; `starting` stays set until it does.
      await signInWithProvider(provider);
    } catch {
      setError(`Could not reach ${OAUTH_PROVIDER_LABELS[provider]}. Please try again.`);
      setStarting(null);
    }
  }

  const message = error ?? (oauthSignIn?.status === 'failed' ? oauthSignIn.message : null);

  return (
    <View style={styles.root}>
      <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.or}>
        or
      </ThemedText>
      {message ? <ErrorText>{message}</ErrorText> : null}
      {PROVIDERS.map((provider) => (
        <SecondaryButton
          key={provider}
          label={`Continue with ${OAUTH_PROVIDER_LABELS[provider]}`}
          loading={starting === provider}
          disabled={disabled || starting !== null}
          onPress={() => void start(provider)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.md },
  or: { textAlign: 'center' },
});
