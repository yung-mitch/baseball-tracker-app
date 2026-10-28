import { Stack } from 'expo-router';
import { backHeaderLeft } from '@/components/BackButton';

export default function StatsLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Stats' }} />
      <Stack.Screen name="team/[id]" options={{ headerLeft: backHeaderLeft, title: 'Team' }} />
      <Stack.Screen name="player/[id]" options={{ headerLeft: backHeaderLeft, title: 'Player' }} />
      <Stack.Screen name="pitchers" options={{ headerLeft: backHeaderLeft, title: 'Pitcher availability' }} />
    </Stack>
  );
}
