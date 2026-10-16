import { Stack } from 'expo-router';

import { NewGameProvider } from '@/lib/new-game-store';

export default function NewGameLayout() {
  return (
    <NewGameProvider>
      <Stack screenOptions={{ headerShown: true }}>
        <Stack.Screen name="teams" options={{ title: 'New game' }} />
        <Stack.Screen name="lineup-away" options={{ title: 'Away lineup' }} />
        <Stack.Screen name="lineup-home" options={{ title: 'Home lineup' }} />
        <Stack.Screen name="confirm" options={{ title: 'Review' }} />
        <Stack.Screen name="new-player" options={{ title: 'New player', presentation: 'modal' }} />
      </Stack>
    </NewGameProvider>
  );
}
