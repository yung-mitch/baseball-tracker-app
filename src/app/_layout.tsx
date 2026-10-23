import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { MembershipsError } from '@/components/league/MembershipsError';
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
  const { session, loading: authLoading } = useSession();
  const { activeLeague, loading: membershipsLoading, error } = useLeague();

  const gate = routeGate({
    authLoading,
    signedIn: !!session,
    membershipsLoading,
    membershipsError: !!error,
    hasActiveLeague: !!activeLeague,
  });

  useEffect(() => {
    if (gate !== 'loading') {
      SplashScreen.hide();
    }
  }, [gate]);

  // Keep the splash screen up until the stored session and the user's leagues are resolved, so
  // nobody sees a flash of the wrong screen (or of tabs that have no league to show).
  if (gate === 'loading') return null;

  // Never route silently when the leagues could not be loaded.
  if (gate === 'error') return <MembershipsError />;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={gate === 'app'}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="game/[id]" />
        <Stack.Screen name="new-game" options={{ presentation: 'modal' }} />
        <Stack.Screen name="league" />
      </Stack.Protected>
      <Stack.Protected guard={gate === 'onboarding'}>
        <Stack.Screen name="onboarding" />
      </Stack.Protected>
      <Stack.Protected guard={gate === 'signed-out'}>
        <Stack.Screen name="(auth)/sign-in" />
        <Stack.Screen name="(auth)/sign-up" />
        <Stack.Screen name="(auth)/forgot-password" />
      </Stack.Protected>
    </Stack>
  );
}
