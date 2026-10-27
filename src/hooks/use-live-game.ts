import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId } from 'react';

import { boxScoreKey, gameStateKey, playByPlayKey } from '@/lib/game-api';
import { supabase } from '@/lib/supabase';

/**
 * While `enabled`, listens to the game's events over Realtime and invalidates the game state, box
 * score and play-by-play on every change (D-64). Removes the channel on unmount or when disabled.
 */
export function useLiveGame(gameId: string, enabled: boolean): void {
  const queryClient = useQueryClient();
  // One topic per hook instance: realtime-js returns the existing channel for a repeated topic,
  // so a shared one would throw on the second `.on` and be removed under the first screen.
  const instance = useId();
  useEffect(() => {
    if (!enabled) return;
    const channel = supabase
      .channel('game:' + gameId + ':' + instance)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'game_events', filter: 'game_id=eq.' + gameId },
        () => {
          for (const queryKey of [gameStateKey(gameId), boxScoreKey(gameId), playByPlayKey(gameId)]) {
            void queryClient.invalidateQueries({ queryKey });
          }
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel).catch(() => {});
    };
  }, [gameId, enabled, instance, queryClient]);
}
