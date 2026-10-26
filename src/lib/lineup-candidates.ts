import { emptyDraft, MIN_LINEUP_SLOTS, validateLineup, type DraftSlot, type LineupSlot } from '@/lib/lineup';
import { sortRoster, type RosterPlayer } from '@/lib/roster-api';

/**
 * A roster entry as a lineup picker reads it: `usePlayers` and `useTeamRoster` rows carry the
 * season and `active`; `deletedAt` is optional because those hooks only load live entries.
 */
export type CandidateEntry = RosterPlayer & {
  seasonId: string;
  active: boolean;
  activeElsewhere?: boolean;
  deletedAt?: string | null;
};

/**
 * The players a lineup or substitution may use: the team's active, live entries in the game's
 * own season, sorted like the roster (`sortRoster`). A transfer deactivates the old team's entry,
 * so a transferred player drops out at once. With no roster or no season, nobody.
 */
export function lineupCandidates<T extends CandidateEntry>(
  roster: readonly T[] | undefined,
  seasonId: string | null
): T[] {
  if (!roster || !seasonId) return [];
  return sortRoster(roster.filter((e) => e.active && !e.deletedAt && e.seasonId === seasonId));
}

export type LineupStatus = 'none' | 'stale' | 'invalid' | 'ready';

/**
 * A saved lineup: none at all; `stale` when it holds a player who may no longer play in it (not in
 * `eligible`, so `draftFromSlots` drops them), which `start_game` refuses; saved but failing the
 * `lineup.ts` rules; or ready to start. Without `eligible` the players are not checked.
 */
export function lineupStatus(
  slots: readonly LineupSlot[] | undefined,
  eligible?: ReadonlySet<string>
): LineupStatus {
  if (!slots || slots.length === 0) return 'none';
  if (eligible && draftFromSlots(slots, eligible).dropped > 0) return 'stale';
  return validateLineup([...slots]).ok ? 'ready' : 'invalid';
}

/**
 * The players a team's saved lineup may hold, as `save_lineup` and `start_game` check them: its
 * lineup candidates (`lineupCandidates`, active on the team in the game's season) less anyone in
 * the other team's lineup for the game.
 */
export function eligiblePlayerIds(
  candidates: readonly { playerId: string }[],
  otherLineup: readonly LineupSlot[] | undefined
): Set<string> {
  const taken = new Set((otherLineup ?? []).map((s) => s.player_id));
  return new Set(candidates.map((c) => c.playerId).filter((id) => !taken.has(id)));
}

/**
 * The editor's starting draft for a saved lineup: its slots in batting order, padded to the
 * minimum. A player who is no longer offered (transferred, deactivated) leaves the slot empty but
 * keeps its position, so the editor picks again; `dropped` counts those slots.
 */
export function draftFromSlots(
  saved: readonly LineupSlot[],
  offered: ReadonlySet<string>
): { draft: DraftSlot[]; dropped: number } {
  let dropped = 0;
  const draft: DraftSlot[] = [...saved]
    .sort((a, b) => a.batting_order - b.batting_order)
    .map((slot) => {
      const keep = offered.has(slot.player_id);
      if (!keep) dropped += 1;
      return { player_id: keep ? slot.player_id : null, fielding_position: slot.fielding_position };
    });
  if (draft.length < MIN_LINEUP_SLOTS) draft.push(...emptyDraft(MIN_LINEUP_SLOTS - draft.length));
  return { draft, dropped };
}
