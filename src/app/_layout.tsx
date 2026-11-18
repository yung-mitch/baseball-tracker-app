import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet } from 'react-native';

import { ConfirmHost } from '@/components/ConfirmHost';
import { MembershipsError } from '@/components/league/MembershipsError';
import { PendingInviteRedirect } from '@/components/PendingInviteRedirect';
import { ThemedView } from '@/components/themed-view';
import { LoadingState } from '@/components/ui';
import { APP_FONTS } from '@/constants/fonts';
import { Colors, fontFor, FontFamily, type ThemeName } from '@/constants/theme';
import { AppThemeProvider, useThemeName } from '@/hooks/use-theme';
import { AuthProvider, useSession } from '@/lib/auth';
import { LeagueProvider, useLeague } from '@/lib/league-context';
import { AppQueryClientProvider } from '@/lib/query-client';
import { routeGate } from '@/lib/route-gate';

SplashScreen.preventAutoHideAsync();

/**
 * The navigation theme from the design system: pine headers (`primary-container`) with their
 * label color, the cream page behind every screen, chalk-line borders, Outfit header titles.
 */
function navigationTheme(name: ThemeName) {
  const c = Colors[name];
  const base = name === 'dark' ? DarkTheme : DefaultTheme;
  // Each weight is its own font file; native platforms must not ask that file for a weight.
  const face = (family: string, weight: '400' | '600' | '700' | '800') => ({
    fontFamily: fontFor(family, weight),
    fontWeight: Platform.OS === 'web' ? weight : ('normal' as const),
  });
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: c.onPrimaryFill,
      background: c.surface,
      card: c.primaryContainer,
      text: c.onPrimaryFill,
      border: c.chalkLine,
      notification: c.secondary,
    },
    fonts: {
      regular: face(FontFamily.body, '400'),
      medium: face(FontFamily.body, '600'),
      bold: face(FontFamily.display, '700'),
      heavy: face(FontFamily.display, '800'),
    },
  };
}

export default function RootLayout() {
  return (
    <AppThemeProvider>
      <ThemedRoot />
    </AppThemeProvider>
  );
}

function ThemedRoot() {
  const themeName = useThemeName();

  return (
    <AuthProvider>
      <AppQueryClientProvider>
        <LeagueProvider>
          <ThemeProvider value={navigationTheme(themeName)}>
            {/* Pine headers in every theme: light status-bar content. */}
            <StatusBar style="light" />
            <RootNavigator />
            <ConfirmHost />
          </ThemeProvider>
        </LeagueProvider>
      </AppQueryClientProvider>
    </AuthProvider>
  );
}

function RootNavigator() {
  const { session, loading: authLoading, passwordRecovery, emailConfirmation } = useSession();
  const { activeLeague, loading: membershipsLoading, error } = useLeague();
  // Outfit and Public Sans. A font that fails to load falls back to the system font, never a hang.
  const [fontsLoaded, fontError] = useFonts(APP_FONTS);
  const fontsReady = fontsLoaded || !!fontError;

  const gate = routeGate({
    authLoading: authLoading || !fontsReady,
    signedIn: !!session,
    passwordRecovery: !!passwordRecovery,
    emailConfirmation: !!emailConfirmation,
    membershipsLoading,
    membershipsError: !!error,
    hasActiveLeague: !!activeLeague,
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

  const signedIn = gate === 'app' || gate === 'onboarding';
  return (
    <>
      {/* Back to a join link opened while signed out (D-143). */}
      {signedIn ? <PendingInviteRedirect /> : null}
      <Stack screenOptions={{ headerShown: false }}>
        {/* index first: it sends the user to Home. */}
        <Stack.Protected guard={gate === 'app'}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="league" />
        </Stack.Protected>
        <Stack.Protected guard={gate === 'app'}>
          <Stack.Screen name="game/[id]" />
          <Stack.Screen name="new-game" options={{ presentation: 'modal' }} />
        </Stack.Protected>
        <Stack.Protected guard={gate === 'onboarding'}>
          <Stack.Screen name="onboarding" />
        </Stack.Protected>
        <Stack.Protected guard={gate === 'recovery'}>
          <Stack.Screen name="reset-password" />
        </Stack.Protected>
        <Stack.Protected guard={gate === 'confirmation'}>
          <Stack.Screen name="confirm-email" />
        </Stack.Protected>
        <Stack.Protected guard={gate === 'signed-out'}>
          <Stack.Screen name="(auth)/sign-in" />
          <Stack.Screen name="(auth)/sign-up" />
          <Stack.Screen name="(auth)/forgot-password" />
        </Stack.Protected>
        {/* A join link (D-143): open whether signed in or not. Last, so it is never the first screen. */}
        <Stack.Screen name="join" />
      </Stack>
    </>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
