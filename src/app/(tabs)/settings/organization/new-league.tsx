import { useRouter, type Href } from 'expo-router';

import { AddLeagueForm } from '@/components/league/AddLeagueForm';

// The same screen the empty-organization state sends owners and admins to ("Add your first
// league"). Once the league exists it is the active one: go to its Games tab.
export default function NewLeagueScreen() {
  const router = useRouter();
  return <AddLeagueForm onDone={() => router.dismissTo('/games' as Href)} />;
}
