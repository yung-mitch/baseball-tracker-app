/** A team's name as compared for "is it the same team": trimmed, case-insensitive (as the database does). */
export function normalizeTeamName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * The league team a typed name stands for, or null. The database reuses a team on the same match
 * (`create_adhoc_game`), so the picker selects it up front instead of letting it surprise anyone.
 */
export function matchTeamByName<T extends { id: string; name: string }>(
  teams: readonly T[],
  typed: string
): T | null {
  const wanted = normalizeTeamName(typed);
  if (!wanted) return null;
  return teams.find((t) => normalizeTeamName(t.name) === wanted) ?? null;
}

/** One side of a new game as the picker holds it: an existing team, or a typed name. */
export type SideChoice = { teamId: string | null; name: string };

/** Whether the side has no roster to build a lineup from: a typed name, or a `name_only` team. */
export function sideIsNameOnly(
  choice: SideChoice,
  teams: readonly { id: string; kind: 'rostered' | 'name_only' }[]
): boolean {
  if (choice.teamId === null) return true;
  return teams.find((t) => t.id === choice.teamId)?.kind === 'name_only';
}

/** The side's team name, or its trimmed typed name; null when neither is set. */
export function sideLabel(choice: SideChoice, teams: readonly { id: string; name: string }[]): string | null {
  if (choice.teamId !== null) return teams.find((t) => t.id === choice.teamId)?.name ?? null;
  return choice.name.trim() || null;
}
