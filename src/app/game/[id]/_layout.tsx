import { Stack } from 'expo-router';

/**
 * Screens for one game. The nested stack shows its own header; the first screen
 * (the overview) gets a back button to wherever the game was opened from.
 */
export default function GameLayout() {
  return (
    <Stack screenOptions={{ headerShown: true }}>
      <Stack.Screen name="index" options={{ title: 'Game', headerBackTitle: 'Games' }} />
      <Stack.Screen name="pitch" options={{ title: 'Pitch', headerBackTitle: 'Game' }} />
      <Stack.Screen name="box-score" options={{ title: 'Box score', headerBackTitle: 'Game' }} />
      <Stack.Screen name="lineup" options={{ title: 'Lineup', headerBackTitle: 'Game' }} />
      <Stack.Screen name="substitutions" options={{ title: 'Substitution', headerBackTitle: 'Game' }} />
      <Stack.Screen name="schedule" options={{ title: 'Edit game', presentation: 'modal' }} />
      {/* The runner sheet: a steal, a wild pitch, a balk and the rest, between pitches. */}
      <Stack.Screen name="runners" options={{ title: 'Runners', presentation: 'modal' }} />
      {/* The in-play screen draws its own header (batter and Back) to leave the room to the field. */}
      <Stack.Screen name="in-play" options={{ title: 'Ball in play', headerShown: false }} />
    </Stack>
  );
}
