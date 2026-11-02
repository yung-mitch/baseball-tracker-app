import { Stack } from 'expo-router';
import { LeagueSwitcher } from '@/components/LeagueSwitcher';

export default function GamesLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Games', headerTitle: () => <LeagueSwitcher fallbackTitle="Games" /> }} />
      <Stack.Screen name="schedule-game" options={{ title: 'Schedule a game', presentation: 'modal' }} />
    </Stack>
  );
}
