import { useRouter, type Href } from 'expo-router';

import { CreateLeagueForm } from '@/components/league/CreateLeagueForm';

export default function CreateLeagueScreen() {
  const router = useRouter();
  // The form makes the new league active; then leave the form for Home.
  return <CreateLeagueForm onDone={() => router.dismissTo('/home' as Href)} />;
}
