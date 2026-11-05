import { useRouter, type Href } from 'expo-router';

import type { GameState } from '@/lib/game-state';
import { useGoToOverview } from '@/lib/nav';

/** Where the scorer goes once a scoring write has landed. */
export type AfterPlay = 'stay' | 'overview' | 'results';

/**
 * Where to go after a write that moved the game from `before` to `after` (D-109). The pitch screen
 * stays for the next batter; a side change or the end-of-game prompt (`end_reason` newly set, including a
 * walk-off that leaves the game in progress) returns to the overview, where the scorer decides.
 * Once the scorer has declined the prompt, `end_reason` stays set and play goes on;
 * a finished game shows its results.
 */
export function afterPlay(before: GameState, after: GameState): AfterPlay {
  if (after.status === 'final') return 'results';
  if (
    after.inning !== before.inning ||
    after.half !== before.half ||
    (before.end_reason === null && after.end_reason !== null)
  ) {
    return 'overview';
  }
  return 'stay';
}

/**
 * Applies `afterPlay` for a screen of the game stack: the overview and results are handled here,
 * `onStay` is whatever "stay" means for the calling screen.
 */
export function useLeaveAfterPlay(gameId: string) {
  const router = useRouter();
  const toOverview = useGoToOverview(gameId);
  return (before: GameState, after: GameState, onStay: () => void) => {
    const next = afterPlay(before, after);
    if (next === 'stay') onStay();
    else if (next === 'overview') toOverview();
    // The game is over: replace so Back does not reopen the scoring screens.
    else router.replace(`/game/${gameId}/results?ended=1` as Href);
  };
}
