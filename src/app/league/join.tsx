import { useRouter, type Href } from 'expo-router';

import { JoinLeagueForm } from '@/components/league/JoinLeagueForm';

export default function JoinLeagueScreen() {
  const router = useRouter();
  return <JoinLeagueForm onDone={() => router.dismissTo('/games' as Href)} />;
}
