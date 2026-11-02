import { Stack } from 'expo-router';
import { LeagueSwitcher } from '@/components/LeagueSwitcher';

export default function HomeLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Home', headerTitle: () => <LeagueSwitcher fallbackTitle="Home" /> }} />
    </Stack>
  );
}
