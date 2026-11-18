import { Stack } from 'expo-router';

import { NoAccess } from '@/components/role-ui';
import { NewGameProvider } from '@/lib/new-game-store';
import { usePermissions } from '@/lib/permissions';

export default function NewGameLayout() {
  // Owners and scorers start ad-hoc games (`create_adhoc_game`); a viewer cannot.
  const { canStartAdHocGame } = usePermissions();
  if (!canStartAdHocGame) {
    return (
      <NoAccess
        title="You can't start games"
        body="Only owners and scorers can set up a new game."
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
        <Stack.Screen name="new-team" options={{ title: 'New team', presentation: 'modal' }} />
      </Stack>
    </NewGameProvider>
  );
}
