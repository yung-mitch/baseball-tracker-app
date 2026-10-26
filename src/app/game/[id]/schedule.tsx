import { useLocalSearchParams } from 'expo-router';

import { ScheduleGameScreen } from '@/components/ScheduleGameScreen';

/**
 * `/game/<id>/schedule`: edit a game's schedule from its overview (`?reschedule=1` reschedules a
 * postponed game). The same screen as `/games/schedule-game?gameId=`, inside the game's own
 * stack, so Back returns to the overview.
 */
export default function GameScheduleRoute() {
  const { id, reschedule } = useLocalSearchParams<{ id: string; reschedule?: string }>();
  return <ScheduleGameScreen gameId={id} reschedule={reschedule === '1'} />;
}
