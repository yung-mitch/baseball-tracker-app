export type LineupSlot = {
  batting_order: number;
  player_id: string;
  fielding_position: string;
};

export type LineupValidation = { ok: true } | { ok: false; errors: string[] };

/** Minimum batting slots for this pass; a ruleset may relax it later. There is no maximum. */
export const MIN_LINEUP_SLOTS = 9;

/** Extra hitters may repeat freely; every other position (including DH) appears once. */
const REPEATABLE_POSITIONS = new Set(['EH']);

/**
 * Checks a batting order and reports every problem found, in a stable order.
 * Each failure kind has its own message so the UI can show them as a list.
 */
export function validateLineup(slots: LineupSlot[]): LineupValidation {
  const errors: string[] = [];

  if (slots.length < MIN_LINEUP_SLOTS) {
    errors.push(`The lineup needs at least ${MIN_LINEUP_SLOTS} players.`);
  }

  const playerIds = slots.map((s) => s.player_id);
  if (new Set(playerIds).size !== playerIds.length) {
    errors.push('A player is in the lineup more than once.');
  }

  const seen = new Set<string>();
  const repeated: string[] = [];
  for (const { fielding_position: position } of slots) {
    if (REPEATABLE_POSITIONS.has(position)) continue;
    if (seen.has(position) && !repeated.includes(position)) repeated.push(position);
    seen.add(position);
  }
  if (repeated.length > 0) {
    errors.push(`A fielding position is used more than once: ${repeated.join(', ')}.`);
  }

  if (!slots.some((s) => s.fielding_position === 'P')) {
    errors.push('The lineup needs a pitcher (P).');
  }

  const orders = slots.map((s) => s.batting_order).sort((a, b) => a - b);
  if (orders.some((order, index) => order !== index + 1)) {
    errors.push('The batting order must run 1, 2, 3 with no gaps or repeats.');
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/** A batting slot while the lineup is being built; either field may still be unchosen. */
export type DraftSlot = { player_id: string | null; fielding_position: string | null };

export function emptyDraft(count = MIN_LINEUP_SLOTS): DraftSlot[] {
  return Array.from({ length: count }, () => ({ player_id: null, fielding_position: null }));
}

/**
 * Validates an in-progress lineup. Complete slots become `LineupSlot`s numbered
 * from 1 in order; slots missing a player or position are reported as one error
 * and left out before `validateLineup` runs on the rest.
 */
export function validateDraft(draft: DraftSlot[]): { slots: LineupSlot[]; errors: string[] } {
  const slots: LineupSlot[] = [];
  let incomplete = 0;
  for (const slot of draft) {
    if (slot.player_id && slot.fielding_position) {
      slots.push({
        batting_order: slots.length + 1,
        player_id: slot.player_id,
        fielding_position: slot.fielding_position,
      });
    } else {
      incomplete += 1;
    }
  }

  const errors: string[] = [];
  if (incomplete > 0) {
    errors.push(
      incomplete === 1
        ? '1 slot still needs a player and a position. Fill or remove it.'
        : `${incomplete} slots still need a player and a position. Fill or remove them.`
    );
  }
  const result = validateLineup(slots);
  if (!result.ok) errors.push(...result.errors);
  return { slots, errors };
}
