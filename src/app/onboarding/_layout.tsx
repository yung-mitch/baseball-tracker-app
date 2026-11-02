import { Stack } from 'expo-router';

export default function OnboardingLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="create-league" options={{ title: 'Create your organization' }} />
      <Stack.Screen name="join" options={{ title: 'Join with an invite code' }} />
    </Stack>
  );
}
