import { Stack } from 'expo-router';
import { LeagueSwitcher } from '@/components/LeagueSwitcher';

export default function GamesLayout() {
  return (
    // Centered titles on the pine header, as the design system draws it.
    <Stack screenOptions={{ headerTitleAlign: 'center' }}>
      <Stack.Screen name="index" options={{ title: 'Games', headerTitle: () => <LeagueSwitcher fallbackTitle="Games" /> }} />
      <Stack.Screen name="schedule-game" options={{ title: 'Schedule a game', presentation: 'modal' }} />
      <Stack.Screen name="new-team" options={{ title: 'New team', presentation: 'modal' }} />
    </Stack>
  );
}
