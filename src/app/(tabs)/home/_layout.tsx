import { Stack } from 'expo-router';
import { LeagueSwitcher } from '@/components/LeagueSwitcher';

export default function HomeLayout() {
  return (
    // Centered titles on the pine header, as the design system draws it.
    <Stack screenOptions={{ headerTitleAlign: 'center' }}>
      <Stack.Screen name="index" options={{ title: 'Home', headerTitle: () => <LeagueSwitcher fallbackTitle="Home" /> }} />
    </Stack>
  );
}
