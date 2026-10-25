import { Stack } from 'expo-router';

export default function GamesLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Games' }} />
      <Stack.Screen name="schedule-game" options={{ title: 'Schedule a game', presentation: 'modal' }} />
    </Stack>
  );
}
