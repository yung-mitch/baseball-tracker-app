import { Stack } from 'expo-router';
import { backHeaderLeft } from '@/components/BackButton';

export default function RostersLayout() {
  return (
    // Centered titles on the pine header, as the design system draws it.
    <Stack screenOptions={{ headerTitleAlign: 'center' }}>
      <Stack.Screen name="index" options={{ title: 'Rosters' }} />
      <Stack.Screen name="team/[id]" options={{ headerLeft: backHeaderLeft, title: 'Team' }} />
      {/* Beside team/[id].tsx, with no layout of their own: one stack for the whole tab. */}
      <Stack.Screen name="team/[id]/edit" options={{ headerLeft: backHeaderLeft, title: 'Edit team' }} />
      <Stack.Screen name="team/[id]/staff" options={{ headerLeft: backHeaderLeft, title: 'Coaching staff' }} />
      <Stack.Screen name="team/[id]/default-lineup" options={{ headerLeft: backHeaderLeft, title: 'Default lineup' }} />
      <Stack.Screen name="team/[id]/convert" options={{ headerLeft: backHeaderLeft, title: 'Convert to full roster' }} />
      <Stack.Screen name="players" options={{ headerLeft: backHeaderLeft, title: 'Players' }} />
      <Stack.Screen name="player/[id]" options={{ headerLeft: backHeaderLeft, title: 'Player' }} />
      <Stack.Screen name="new-team" options={{ title: 'New team', presentation: 'modal' }} />
      <Stack.Screen name="new-player" options={{ title: 'New player', presentation: 'modal' }} />
      <Stack.Screen name="add-to-roster" options={{ title: 'Add existing player', presentation: 'modal' }} />
    </Stack>
  );
}
