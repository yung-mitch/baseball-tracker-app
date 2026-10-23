import { useRouter, type Href } from 'expo-router';

import { CreateLeagueForm } from '@/components/league/CreateLeagueForm';

export default function CreateLeagueScreen() {
  const router = useRouter();
  return <CreateLeagueForm onDone={() => router.dismissTo('/games' as Href)} />;
}
