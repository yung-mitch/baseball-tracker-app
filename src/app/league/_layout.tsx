import { Stack } from 'expo-router';
import { backHeaderLeft } from '@/components/BackButton';

/** Create/join screens for users who already have a league (opened from Settings). */
export default function LeagueLayout() {
  return (
    <Stack screenOptions={{ headerShown: true }}>
      <Stack.Screen name="create" options={{ headerLeft: backHeaderLeft, title: 'Create a league' }} />
      <Stack.Screen name="join" options={{ headerLeft: backHeaderLeft, title: 'Join another league' }} />
    </Stack>
  );
}
