import { Stack } from 'expo-router';

export default function StatsLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Stats' }} />
      <Stack.Screen name="team/[id]" options={{ title: 'Team' }} />
      <Stack.Screen name="player/[id]" options={{ title: 'Player' }} />
      <Stack.Screen name="pitchers" options={{ title: 'Pitcher availability' }} />
    </Stack>
  );
}
