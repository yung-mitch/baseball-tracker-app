import { useRouter, type Href } from 'expo-router';

import { JoinLeagueForm } from '@/components/league/JoinLeagueForm';

export default function JoinLeagueScreen() {
  const router = useRouter();
  // After joining a league the form is done: dismiss to the Games tab, not back into the form.
  return <JoinLeagueForm onDone={() => router.dismissTo('/games' as Href)} />;
}
