/**
 * Turning a name-only team into a rostered one (D-155): what the owner picks for each placeholder,
 * checked here first, and the database's refusals as plain sentences.
 */

export type NameOnlyPlaceholder = { playerId: string; slot: number; games: number };

/** What the owner picked for one placeholder. */
export type ConvertChoice =
  | { kind: 'keep' }
  | { kind: 'player'; playerId: string }
  | { kind: 'new'; firstName: string; lastName: string };

export type ConvertMapping =
  | { placeholder_id: string; player_id: string }
  | { placeholder_id: string; first_name: string; last_name: string };

/** "Batter 3", or "Pitcher" for slot 0. */
export function placeholderLabel(slot: number): string {
  return slot === 0 ? 'Pitcher' : `Batter ${slot}`;
}

export const NEW_PLAYER_NAME_MESSAGE = 'Give each new player a first or last name.';
export const TWO_SLOTS_MESSAGE = 'Pick a different player for each batter.';

/**
 * The mappings to send, or the first problem. A kept placeholder is left out (its rows stay as
 * they are). The pitcher may be the same player as one batter (a pitcher who also bats).
 */
export function buildConvertMappings(
  placeholders: readonly NameOnlyPlaceholder[],
  choices: ReadonlyMap<string, ConvertChoice>
): { mappings: ConvertMapping[]; error: string | null } {
  const mappings: ConvertMapping[] = [];
  const batters = new Set<string>();
  for (const ph of placeholders) {
    const choice = choices.get(ph.playerId) ?? { kind: 'keep' };
    if (choice.kind === 'keep') continue;
    if (choice.kind === 'new') {
      const first = choice.firstName.trim();
      const last = choice.lastName.trim();
      if (!first && !last) return { mappings: [], error: NEW_PLAYER_NAME_MESSAGE };
      mappings.push({ placeholder_id: ph.playerId, first_name: first, last_name: last });
      continue;
    }
    if (ph.slot > 0) {
      if (batters.has(choice.playerId)) return { mappings: [], error: TWO_SLOTS_MESSAGE };
      batters.add(choice.playerId);
    }
    mappings.push({ placeholder_id: ph.playerId, player_id: choice.playerId });
  }
  return { mappings, error: null };
}

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

export const CONVERT_FAILED_MESSAGE = "Couldn't convert the team. Check your connection and try again.";

/** A refusal of `convert_name_only_team` as a sentence; never the server's raw text. */
export function convertErrorMessage(error: unknown): string {
  const e = error as ErrorLike;
  const code = e && typeof e.code === 'string' ? e.code : null;
  const message = e && typeof e.message === 'string' ? e.message : '';
  switch (code) {
    case '42501':
      return 'Only owners can convert a team.';
    case '55000':
      return "This team has a game that is scheduled, under way or suspended. Finish or delete it, then convert the team.";
    case 'P0002':
      return "This team wasn't found. It may have been deleted.";
    case '22023':
      if (message.includes('two batting slots')) return TWO_SLOTS_MESSAGE;
      if (message.includes('already played')) {
        return 'One of the players you picked already played in a game this team played. Pick someone else for that spot.';
      }
      if (message.includes('not a name-only team')) return 'This team already has a full roster.';
      if (message.includes('give a name')) return NEW_PLAYER_NAME_MESSAGE;
      return 'Check the players you picked and try again.';
    default:
      return CONVERT_FAILED_MESSAGE;
  }
}
