import { useLocalSearchParams } from 'expo-router';

import { ScheduleGameScreen } from '@/components/ScheduleGameScreen';

/** `/games/schedule-game`: schedule a game; `?gameId=` edits one, `&reschedule=1` reschedules it. */
export default function ScheduleGameRoute() {
  const { gameId, reschedule } = useLocalSearchParams<{ gameId?: string; reschedule?: string }>();
  return <ScheduleGameScreen gameId={gameId || undefined} reschedule={reschedule === '1'} />;
}
