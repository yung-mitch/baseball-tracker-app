import { useRouter, type Href } from 'expo-router';

import { NewTeamForm } from '@/components/NewTeamForm';
import { useGoBackOr } from '@/lib/nav';

/** `/rosters/new-team`: a new team, then its roster page so players can be added straight away. */
export default function NewTeamScreen() {
  const router = useRouter();
  const goBack = useGoBackOr('/rosters');
  return (
    <NewTeamForm
      onCancel={goBack}
      onDone={(teamId) => router.replace(`/rosters/team/${teamId}` as Href)}
    />
  );
}
