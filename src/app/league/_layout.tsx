import { Stack } from 'expo-router';

/** Create/join screens for users who already have a league (opened from Settings). */
export default function LeagueLayout() {
  return (
    <Stack screenOptions={{ headerShown: true }}>
      <Stack.Screen name="create" options={{ title: 'Create a league' }} />
      <Stack.Screen name="join" options={{ title: 'Join another league' }} />
    </Stack>
  );
}
