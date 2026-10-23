import { Stack } from 'expo-router';

import { NoAccess } from '@/components/role-ui';
import { NewGameProvider } from '@/lib/new-game-store';
import { usePermissions } from '@/lib/permissions';

export default function NewGameLayout() {
  // Only league staff can insert games (RLS `games_insert`), so the whole flow is for them. A
  // team's own staff may edit lineups of a game that exists, but cannot start one from here.
  const { canManageLeague } = usePermissions();
  if (!canManageLeague) {
    return (
      <NoAccess
        title="You can't start games"
        body="Only league staff can set up a new game."
        fallbackHref="/games"
      />
    );
  }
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
