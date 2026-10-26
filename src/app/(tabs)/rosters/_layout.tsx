import { Stack } from 'expo-router';

export default function RostersLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Rosters' }} />
      <Stack.Screen name="team/[id]" options={{ title: 'Team' }} />
      {/* Beside team/[id].tsx, with no layout of their own: one stack for the whole tab. */}
      <Stack.Screen name="team/[id]/edit" options={{ title: 'Edit team' }} />
      <Stack.Screen name="team/[id]/staff" options={{ title: 'Coaching staff' }} />
      <Stack.Screen name="players" options={{ title: 'Players' }} />
      <Stack.Screen name="player/[id]" options={{ title: 'Player' }} />
      <Stack.Screen name="new-team" options={{ title: 'New team', presentation: 'modal' }} />
      <Stack.Screen name="new-player" options={{ title: 'New player', presentation: 'modal' }} />
      <Stack.Screen name="add-to-roster" options={{ title: 'Add existing player', presentation: 'modal' }} />
      <Stack.Screen name="transfer" options={{ title: 'Transfer player', presentation: 'modal' }} />
    </Stack>
  );
}
