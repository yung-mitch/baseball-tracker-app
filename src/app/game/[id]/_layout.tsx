import { Stack } from 'expo-router';
import { Platform } from 'react-native';
import { backHeaderLeft } from '@/components/BackButton';

/**
 * Screens for one game. The nested stack shows its own header; the first screen
 * (the overview) gets a back button to wherever the game was opened from.
 */
export default function GameLayout() {
  return (
    <Stack screenOptions={{ headerShown: true }}>
      <Stack.Screen name="index" options={{ headerLeft: backHeaderLeft, title: 'Game' }} />
      <Stack.Screen name="pitch" options={{ headerLeft: backHeaderLeft, title: 'Pitch' }} />
      <Stack.Screen name="box-score" options={{ headerLeft: backHeaderLeft, title: 'Box score' }} />
      {/* The results: reached at the end of a game (no Back, Home leaves it; results.tsx turns it off for `?ended=1`) or from a finished game's overview (normal Back). */}
      <Stack.Screen name="results" options={{ title: 'Final', headerLeft: backHeaderLeft }} />
      <Stack.Screen name="lineup" options={{ headerLeft: backHeaderLeft, title: 'Lineup' }} />
      <Stack.Screen name="substitutions" options={{ headerLeft: backHeaderLeft, title: 'Substitution' }} />
      <Stack.Screen name="schedule" options={{ title: 'Edit game', presentation: 'modal' }} />
      {/* The runner sheet (D-85): a steal, a wild pitch, a balk and the rest, between pitches. A form
          sheet over the pitch screen, so the count and batter stay in view; it draws its own title
          and Close (Android form sheets have no header). Swipe down to dismiss. */}
      <Stack.Screen
        name="runners"
        options={{
          title: 'Runner event',
          // The web build has no form sheet (expo-router keeps it behind an unstable flag), so there
          // the screen is a transparent modal and draws the tray itself (`SheetFrame`).
          presentation: Platform.OS === 'web' ? 'transparentModal' : 'formSheet',
          headerShown: false,
          sheetAllowedDetents: [0.7, 1],
          sheetInitialDetentIndex: 0,
          sheetGrabberVisible: true,
          sheetCornerRadius: 24,
        }}
      />
      {/* The in-play screen draws its own header (batter and Back) to leave the room to the field. */}
      <Stack.Screen name="in-play" options={{ title: 'Ball in play', headerShown: false }} />
    </Stack>
  );
}
