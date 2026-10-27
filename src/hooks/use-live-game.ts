import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { boxScoreKey, gameStateKey, playByPlayKey } from '@/lib/game-api';
import { allGamesKey } from '@/lib/games-api';
import { useLeague } from '@/lib/league-context';
import { invalidateGameDerived, invalidateGameTotals } from '@/lib/stats-api';
import { supabase } from '@/lib/supabase';

/** Counts effect runs across all hook instances, so every subscription gets its own topic. */
let topicSeq = 0;

/**
 * While `enabled`, listens to the game's events over Realtime and invalidates the game state, box
 * score, play-by-play and game totals on every change (D-64). When the event is the game's end
 * (`event_type` `game_end`; only that field is read, never patched into state), the games list,
 * standings and stats are refreshed too. Removes the channel on unmount or when disabled.
 */
export function useLiveGame(gameId: string, enabled: boolean): void {
  const queryClient = useQueryClient();
  const leagueId = useLeague().activeLeague?.id;
  useEffect(() => {
    if (!enabled) return;
    // A new topic on every effect run, not every mount: realtime-js returns the existing channel for
    // a repeated topic, and one still leaving (a StrictMode or Fast Refresh re-run, `enabled` flipping
    // back) would swallow the new `.subscribe()`. It also keeps two hooks for one game apart.
    topicSeq += 1;
    const topic = 'game:' + gameId + ':' + topicSeq;
    const channel = supabase
      .channel(topic)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'game_events', filter: 'game_id=eq.' + gameId },
        (payload?: { new?: { event_type?: unknown } }) => {
          for (const queryKey of [gameStateKey(gameId), boxScoreKey(gameId), playByPlayKey(gameId)]) {
            void queryClient.invalidateQueries({ queryKey });
          }
          void invalidateGameTotals(queryClient);
          if (payload?.new?.event_type === 'game_end') {
            void queryClient.invalidateQueries({ queryKey: allGamesKey });
            void invalidateGameDerived(queryClient, leagueId);
          }
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel).catch(() => {});
    };
  }, [gameId, enabled, leagueId, queryClient]);
}
