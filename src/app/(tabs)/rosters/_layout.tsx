import { Stack } from 'expo-router';

export default function RostersLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Rosters' }} />
      <Stack.Screen name="team/[id]" options={{ title: 'Team' }} />
      <Stack.Screen name="new-team" options={{ title: 'New team', presentation: 'modal' }} />
      <Stack.Screen name="new-player" options={{ title: 'New player', presentation: 'modal' }} />
    </Stack>
  );
}
