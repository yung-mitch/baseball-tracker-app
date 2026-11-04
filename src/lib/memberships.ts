/**
 * Types and pure helpers for "where does the signed-in user belong", as returned by the
 * `public.my_memberships()` RPC (supabase/migrations/20261104000100_simple_roles.sql). The
 * generated types only say `Json` for it, so its shape is typed here.
 *
 * Since the simple leagues rework there is one scope: the league. A person has at most one role
 * per league (owner, scorer or viewer) and an optional default team; nothing sits above or below.
 */

export type LeagueRole = 'owner' | 'scorer' | 'viewer';

/** Highest rank first: the order roles are listed and offered in. */
export const LEAGUE_ROLES: readonly LeagueRole[] = ['owner', 'scorer', 'viewer'];

/** `private.league_role_rank`: viewer 1, scorer 2, owner 3. */
const ROLE_RANK: Record<LeagueRole, number> = { viewer: 1, scorer: 2, owner: 3 };

export function leagueRoleRank(role: LeagueRole): number {
  return ROLE_RANK[role];
}

/**
 * A league the user can reach. `role` is the user's own role, or null for a super admin who has
 * no membership row there (a super admin reaches every league). `isOriginalOwner` is true for
 * the league's creator, who can never be demoted, removed or leave. `myTeamId` is the member's
 * default team; it can name a soft-deleted team (the foreign key only clears it on a hard
 * delete), so resolve it with `resolveMyTeamId` against the league's live teams before using it.
 */
export type LeagueMembership = {
  id: string;
  name: string;
  role: LeagueRole | null;
  isOriginalOwner: boolean;
  myTeamId: string | null;
};

export type Memberships = {
  isSuperAdmin: boolean;
  leagues: LeagueMembership[];
};

/**
 * A row of `public.league_members(p_league)`. The generated types mark every column non-null,
 * but `display_name` can be null (a profile may have none), `email` is returned to owners only
 * and `my_team_id` is null without a default team. Use this type instead of the generated one.
 */
export type LeagueMember = {
  user_id: string;
  display_name: string | null;
  email: string | null;
  role: LeagueRole;
  my_team_id: string | null;
  is_original_owner: boolean;
};

type RawLeague = {
  league_id?: unknown;
  league_name?: unknown;
  role?: unknown;
  is_original_owner?: unknown;
  my_team_id?: unknown;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const isLeagueRole = (v: unknown): v is LeagueRole => LEAGUE_ROLES.includes(v as LeagueRole);

/**
 * Maps the `my_memberships()` payload. A malformed payload reads as "no memberships". A league
 * without a string `league_id` and `league_name` is dropped; an unknown or missing `role` reads
 * as null (what a super admin without a membership row has, never a guess); `is_original_owner`
 * is true only when it is `true`; `my_team_id` is a string or null. The ids are taken as given.
 */
export function parseMemberships(json: unknown): Memberships {
  if (!isObject(json)) return { isSuperAdmin: false, leagues: [] };

  const leagues: LeagueMembership[] = [];
  for (const entry of Array.isArray(json.leagues) ? (json.leagues as unknown[]) : []) {
    if (!isObject(entry)) continue;
    const l: RawLeague = entry;
    if (typeof l.league_id !== 'string' || typeof l.league_name !== 'string') continue;
    leagues.push({
      id: l.league_id,
      name: l.league_name,
      role: isLeagueRole(l.role) ? l.role : null,
      isOriginalOwner: l.is_original_owner === true,
      myTeamId: typeof l.my_team_id === 'string' ? l.my_team_id : null,
    });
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

/**
 * The default team to use: `myTeamId` when it is one of the league's live teams, else null.
 * A soft-deleted team keeps its id in `my_team_id`, so a raw id must not be trusted.
 */
export function resolveMyTeamId(
  myTeamId: string | null,
  liveTeams: readonly { id: string }[]
): string | null {
  return myTeamId !== null && liveTeams.some((t) => t.id === myTeamId) ? myTeamId : null;
}

/** AsyncStorage key of the league the user last used. */
export function activeLeagueStorageKey(userId: string): string {
  return `mllb.activeLeague.${userId}`;
}
