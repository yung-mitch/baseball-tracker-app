import { Stack } from 'expo-router';
import { LeagueSwitcher } from '@/components/LeagueSwitcher';
import { backHeaderLeft } from '@/components/BackButton';

export default function StatsLayout() {
  return (
    // Centered titles on the pine header, as the design system draws it.
    <Stack screenOptions={{ headerTitleAlign: 'center' }}>
      <Stack.Screen name="index" options={{ title: 'Stats', headerTitle: () => <LeagueSwitcher fallbackTitle="Stats" /> }} />
      <Stack.Screen name="team/[id]" options={{ headerLeft: backHeaderLeft, title: 'Team' }} />
      <Stack.Screen name="player/[id]" options={{ headerLeft: backHeaderLeft, title: 'Player' }} />
      <Stack.Screen name="pitchers" options={{ headerLeft: backHeaderLeft, title: 'Pitcher availability' }} />
      <Stack.Screen name="player-game/[playerId]/[gameId]" options={{ headerLeft: backHeaderLeft, title: 'Game' }} />
    </Stack>
  );
}
