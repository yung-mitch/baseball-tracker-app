import { Stack } from 'expo-router';
import { backHeaderLeft } from '@/components/BackButton';

/** The Settings tab: a native stack, so the tab gets a header and can push screens. */
export default function SettingsLayout() {
  return (
    // Centered titles on the pine header, as the design system draws it.
    <Stack screenOptions={{ headerTitleAlign: 'center' }}>
      <Stack.Screen name="index" options={{ title: 'Settings' }} />
      <Stack.Screen name="league" options={{ headerLeft: backHeaderLeft, title: 'League' }} />
      <Stack.Screen name="seasons" options={{ headerLeft: backHeaderLeft, title: 'Seasons' }} />
      <Stack.Screen name="rules" options={{ headerLeft: backHeaderLeft, title: 'Rules' }} />
      <Stack.Screen name="members" options={{ headerLeft: backHeaderLeft, title: 'Members' }} />
      <Stack.Screen name="invites" options={{ headerLeft: backHeaderLeft, title: 'Invites' }} />
      <Stack.Screen name="organization/index" options={{ headerLeft: backHeaderLeft, title: 'Organization' }} />
      <Stack.Screen name="organization/members" options={{ headerLeft: backHeaderLeft, title: 'Organization members' }} />
      <Stack.Screen name="organization/invites" options={{ headerLeft: backHeaderLeft, title: 'Organization invites' }} />
      <Stack.Screen name="organization/billing" options={{ headerLeft: backHeaderLeft, title: 'Billing' }} />
      <Stack.Screen name="organization/new-league" options={{ headerLeft: backHeaderLeft, title: 'Add a league' }} />
      <Stack.Screen name="organization/create" options={{ headerLeft: backHeaderLeft, title: 'Create an organization' }} />
    </Stack>
  );
}
