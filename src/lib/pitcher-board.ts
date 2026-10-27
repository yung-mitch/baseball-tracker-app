import type { PitcherEligibilityRow } from '@/lib/stats-api';

export type PitcherBoard = { available: PitcherEligibilityRow[]; resting: PitcherEligibilityRow[] };

const byName = (a: PitcherEligibilityRow, b: PitcherEligibilityRow) => a.name.localeCompare(b.name);

/**
 * Splits the eligibility rows into "Available today" and "Resting". By default only players who
 * have pitched or are rostered as P are listed; with a team filter set, every active player of
 * that team is. Resting players are ordered by when they return, soonest first.
 */
export function pitcherBoard(rows: readonly PitcherEligibilityRow[], teamId: string | null): PitcherBoard {
  const listed = rows.filter((r) =>
    teamId !== null ? r.teamId === teamId : r.lastPitchedOn !== null || r.position === 'P'
  );
  return {
    available: listed.filter((r) => r.availableToday).sort(byName),
    resting: listed
      .filter((r) => !r.availableToday)
      .sort((a, b) => (a.eligibleOn ?? '').localeCompare(b.eligibleOn ?? '') || byName(a, b)),
  };
}
