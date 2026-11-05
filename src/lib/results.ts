import type { EndReason } from '@/lib/game-state';
import type { GameListItem } from '@/lib/games-api';
import type { StandingRow } from '@/lib/stats-api';

/** A team's record as "W-L", or "W-L-T" once it has a tie; "0-0" when it has no standings row yet. */
export function recordLabel(row: Pick<StandingRow, 'w' | 'l' | 't'> | undefined): string {
  if (!row) return '0-0';
  return row.t > 0 ? `${row.w}-${row.l}-${row.t}` : `${row.w}-${row.l}`;
}

/**
 * The team's next scheduled game after `after` (an ISO time): the earliest `scheduled` game
 * involving the team that has a time later than `after`. Pass one season's games.
 */
export function nextGameFor<
  T extends Pick<GameListItem, 'id' | 'status' | 'scheduledAt' | 'homeTeamId' | 'awayTeamId'>,
>(games: readonly T[], teamId: string, after: string): T | null {
  const from = Date.parse(after);
  let best: T | null = null;
  let bestAt = Infinity;
  for (const g of games) {
    if (g.status !== 'scheduled' || g.scheduledAt === null) continue;
    if (g.homeTeamId !== teamId && g.awayTeamId !== teamId) continue;
    const at = Date.parse(g.scheduledAt);
    if (!(at > from) || at >= bestAt) continue;
    best = g;
    bestAt = at;
  }
  return best;
}

/** The note under the final score when the game did not run its full length. */
export function summaryLine(endReason: EndReason | null): string | null {
  if (endReason === 'mercy') return 'Ended early: mercy rule';
  return null;
}
