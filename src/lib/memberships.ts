/**
 * Types and pure helpers for "where does the signed-in user belong", as returned by the
 * `public.my_memberships()` RPC (supabase/migrations/20261023000300_league_membership_rpcs.sql).
 * The generated types only say `Json` for it, so its shape is typed here.
 */

export type LeagueRole = 'commissioner' | 'league_admin' | 'viewer';
export type TeamRole = 'manager' | 'team_admin' | 'viewer';

export const LEAGUE_ROLES: readonly LeagueRole[] = ['commissioner', 'league_admin', 'viewer'];
export const TEAM_ROLES: readonly TeamRole[] = ['manager', 'team_admin', 'viewer'];

/** A team the user has a team role on. */
export type TeamMembership = { id: string; name: string; role: TeamRole };

/**
 * A league the user belongs to. `role` is the league role, or null when the user only has
 * team roles there (or is a super admin with no membership row). `teams` lists only the
 * teams the user has a team role on, not every team in the league.
 */
export type LeagueMembership = {
  id: string;
  name: string;
  role: LeagueRole | null;
  teams: TeamMembership[];
};

export type Memberships = { isSuperAdmin: boolean; leagues: LeagueMembership[] };

/**
 * A row of `public.league_members(p_league)`. The generated types mark `display_name`,
 * `email` and `league_role` non-null, but all three can be null: `email` is only returned
 * to league staff, `league_role` is null for team-only members, and a profile may have no
 * display name. Use this type instead of the generated one.
 */
export type LeagueMember = {
  user_id: string;
  display_name: string | null;
  email: string | null;
  league_role: LeagueRole | null;
  team_roles: { team_id: string; team_name: string; role: TeamRole }[];
};

type RawTeam = { id?: unknown; name?: unknown; role?: unknown };
type RawLeague = { id?: unknown; name?: unknown; role?: unknown; teams?: unknown };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isLeagueRole = (v: unknown): v is LeagueRole => LEAGUE_ROLES.includes(v as LeagueRole);
const isTeamRole = (v: unknown): v is TeamRole => TEAM_ROLES.includes(v as TeamRole);

/**
 * Maps the `my_memberships()` payload. A malformed payload reads as "no memberships". A league
 * or team without a string `id` and `name` is dropped; an unknown league role reads as null
 * (a team-only member) and a team with an unknown role is dropped. The shape is checked, not
 * the ids themselves: they are taken as given.
 */
export function parseMemberships(json: unknown): Memberships {
  if (!isObject(json)) return { isSuperAdmin: false, leagues: [] };
  const raw: unknown[] = Array.isArray(json.leagues) ? json.leagues : [];
  const leagues: LeagueMembership[] = [];
  for (const entry of raw) {
    if (!isObject(entry)) continue;
    const l: RawLeague = entry;
    if (typeof l.id !== 'string' || typeof l.name !== 'string') continue;
    const teams: TeamMembership[] = [];
    for (const rawTeam of Array.isArray(l.teams) ? (l.teams as unknown[]) : []) {
      if (!isObject(rawTeam)) continue;
      const t: RawTeam = rawTeam;
      if (typeof t.id !== 'string' || typeof t.name !== 'string' || !isTeamRole(t.role)) continue;
      teams.push({ id: t.id, name: t.name, role: t.role });
    }
    leagues.push({ id: l.id, name: l.name, role: isLeagueRole(l.role) ? l.role : null, teams });
  }
  return { isSuperAdmin: json.is_super_admin === true, leagues };
}

/**
 * The stored league when the user is still in it, otherwise `fallbackId`'s league (the one that
 * was active while a just-picked league is not in the memberships yet), otherwise the first
 * league (or null).
 */
export function pickActiveLeague(
  leagues: readonly LeagueMembership[],
  storedId: string | null,
  fallbackId: string | null = null
): LeagueMembership | null {
  return (
    leagues.find((l) => l.id === storedId) ??
    leagues.find((l) => l.id === fallbackId) ??
    leagues[0] ??
    null
  );
}

/** AsyncStorage key of the user's active league. */
export function activeLeagueStorageKey(userId: string): string {
  return `mllb.activeLeague.${userId}`;
}
