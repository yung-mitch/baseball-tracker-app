import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { StyleSheet, useColorScheme } from 'react-native';

import { MembershipsError } from '@/components/league/MembershipsError';
import { ThemedView } from '@/components/themed-view';
import { LoadingState } from '@/components/ui';
import { AuthProvider, useSession } from '@/lib/auth';
import { LeagueProvider, useLeague } from '@/lib/league-context';
import { AppQueryClientProvider } from '@/lib/query-client';
import { routeGate } from '@/lib/route-gate';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();

  return (
    <AuthProvider>
      <AppQueryClientProvider>
        <LeagueProvider>
          <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
            <RootNavigator />
          </ThemeProvider>
        </LeagueProvider>
      </AppQueryClientProvider>
    </AuthProvider>
  );
}

function RootNavigator() {
  const { session, loading: authLoading, passwordRecovery } = useSession();
  const { activeLeague, activeOrganization, loading: membershipsLoading, error } = useLeague();

  const gate = routeGate({
    authLoading,
    signedIn: !!session,
    passwordRecovery: !!passwordRecovery,
    membershipsLoading,
    membershipsError: !!error,
    hasActiveLeague: !!activeLeague,
    hasActiveOrganization: !!activeOrganization,
  });

  // Once something other than 'loading' has shown, the splash screen is gone for good.
  const [splashGone, setSplashGone] = useState(false);
  if (gate !== 'loading' && !splashGone) setSplashGone(true);

  useEffect(() => {
    if (gate !== 'loading') {
      SplashScreen.hide();
    }
  }, [gate]);

  // Keep the splash screen up until the stored session and the user's leagues are resolved, so
  // nobody sees a flash of the wrong screen (or of tabs that have no league to show). Loading
  // again later (a Retry on the memberships error, a sign-in) shows a spinner, never a blank.
  if (gate === 'loading') {
    return splashGone ? (
      <ThemedView style={styles.fill}>
        <LoadingState />
      </ThemedView>
    ) : null;
  }

  // Never route silently when the leagues could not be loaded.
  if (gate === 'error') return <MembershipsError />;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      {/* index first: it sends the user to Home, or to the empty-organization screen. */}
      <Stack.Protected guard={gate === 'app' || gate === 'empty-organization'}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="league" />
      </Stack.Protected>
      <Stack.Protected guard={gate === 'app'}>
        <Stack.Screen name="game/[id]" />
        <Stack.Screen name="new-game" options={{ presentation: 'modal' }} />
      </Stack.Protected>
      <Stack.Protected guard={gate === 'empty-organization'}>
        <Stack.Screen name="empty-organization" options={{ headerShown: true, title: 'Organization' }} />
      </Stack.Protected>
      <Stack.Protected guard={gate === 'onboarding'}>
        <Stack.Screen name="onboarding" />
      </Stack.Protected>
      <Stack.Protected guard={gate === 'recovery'}>
        <Stack.Screen name="reset-password" />
      </Stack.Protected>
      <Stack.Protected guard={gate === 'signed-out'}>
        <Stack.Screen name="(auth)/sign-in" />
        <Stack.Screen name="(auth)/sign-up" />
        <Stack.Screen name="(auth)/forgot-password" />
      </Stack.Protected>
    </Stack>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
