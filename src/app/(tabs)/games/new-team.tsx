import { NewTeamForm } from '@/components/NewTeamForm';
import { useGoBackOr } from '@/lib/nav';

/**
 * `/games/new-team`: a new team from the Schedule a game screen (D-139). Back to that screen
 * after saving; the team list there refreshes with the new team in it.
 */
export default function GamesNewTeamScreen() {
  const goBack = useGoBackOr('/games/schedule-game');
  return <NewTeamForm onCancel={goBack} onDone={() => goBack()} />;
}
