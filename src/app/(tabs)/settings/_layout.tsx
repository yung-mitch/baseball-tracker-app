import { Stack } from 'expo-router';

/** The Settings tab: a native stack, so the tab gets a header and can push screens. */
export default function SettingsLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Settings' }} />
      <Stack.Screen name="league" options={{ title: 'League' }} />
      <Stack.Screen name="seasons" options={{ title: 'Seasons' }} />
      <Stack.Screen name="rules" options={{ title: 'Rules' }} />
      <Stack.Screen name="members" options={{ title: 'Members' }} />
      <Stack.Screen name="invites" options={{ title: 'Invites' }} />
      <Stack.Screen name="account" options={{ title: 'League account' }} />
    </Stack>
  );
}
