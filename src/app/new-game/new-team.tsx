import { useLocalSearchParams } from 'expo-router';

import { NewTeamForm } from '@/components/NewTeamForm';
import { useNewGame, type Side } from '@/lib/new-game-store';
import { useGoBackOr } from '@/lib/nav';

/**
 * `/new-game/new-team?side=home|away`: a new team from the new-game team picker (D-139). After
 * saving, the team is picked for that side and the picker is back on screen; the lineup step then
 * offers to add its players.
 */
export default function NewGameNewTeamScreen() {
  const { side } = useLocalSearchParams<{ side?: string }>();
  const store = useNewGame();
  const goBack = useGoBackOr('/new-game/teams');
  const pickSide: Side = side === 'away' ? 'away' : 'home';
  return (
    <NewTeamForm
      onCancel={goBack}
      onDone={(teamId) => {
        store.setTeamId(pickSide, teamId);
        goBack();
      }}
    />
  );
}
