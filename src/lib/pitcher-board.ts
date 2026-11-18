import type { PitcherEligibilityRow } from '@/lib/stats-api';

export type PitcherBoard = { available: PitcherEligibilityRow[]; resting: PitcherEligibilityRow[] };

export type BoardFilter = {
  /** Only this team's players. */
  teamId: string | null;
  /** The players this member starred (D-142). */
  watched?: ReadonlySet<string>;
  /** Only the starred players. */
  watchlistOnly?: boolean;
};

const byName = (a: PitcherEligibilityRow, b: PitcherEligibilityRow) => a.name.localeCompare(b.name);

/**
 * Splits the eligibility rows into "Available today" and "Resting" (D-142). Every active rostered
 * player is listed, not only those who have pitched or are rostered as P; the filters narrow it to
 * a team and/or the member's watchlist. Starred players come first in each group. Within that,
 * available players are by name and resting ones by when they return, soonest first.
 */
export function pitcherBoard(rows: readonly PitcherEligibilityRow[], filter: BoardFilter): PitcherBoard {
  const watched = filter.watched ?? new Set<string>();
  const starredFirst = (a: PitcherEligibilityRow, b: PitcherEligibilityRow) =>
    Number(watched.has(b.playerId)) - Number(watched.has(a.playerId));
  const listed = rows.filter(
    (r) =>
      (filter.teamId === null || r.teamId === filter.teamId) &&
      (!filter.watchlistOnly || watched.has(r.playerId))
  );
  return {
    available: listed.filter((r) => r.availableToday).sort((a, b) => starredFirst(a, b) || byName(a, b)),
    resting: listed
      .filter((r) => !r.availableToday)
      .sort(
        (a, b) =>
          starredFirst(a, b) || (a.eligibleOn ?? '').localeCompare(b.eligibleOn ?? '') || byName(a, b)
      ),
  };
}
