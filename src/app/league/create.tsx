import { useRouter, type Href } from 'expo-router';

import { CreateLeagueForm } from '@/components/league/CreateLeagueForm';

export default function CreateLeagueScreen() {
  const router = useRouter();
  // After creating a league the form is done: dismiss to the Games tab, not back into the form.
  return <CreateLeagueForm onDone={() => router.dismissTo('/games' as Href)} />;
}
