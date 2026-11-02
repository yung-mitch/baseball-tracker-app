/**
 * Types and pure helpers for "where does the signed-in user belong", as returned by the
 * `public.my_memberships()` RPC (supabase/migrations/20261028000500_organization_rpcs.sql).
 * The generated types only say `Json` for it, so its shape is typed here.
 */

export type LeagueRole = 'commissioner' | 'league_admin' | 'viewer';
export type TeamRole = 'manager' | 'team_admin' | 'viewer';
export type OrgRole = 'owner' | 'admin' | 'viewer';
/** Where a league's effective role comes from: the user's own league role, or their organization role. */
export type RoleSource = 'direct' | 'organization';

export const LEAGUE_ROLES: readonly LeagueRole[] = ['commissioner', 'league_admin', 'viewer'];
export const TEAM_ROLES: readonly TeamRole[] = ['manager', 'team_admin', 'viewer'];
export const ORG_ROLES: readonly OrgRole[] = ['owner', 'admin', 'viewer'];

/** A team the user has a team role on. */
export type TeamMembership = { id: string; name: string; role: TeamRole };

/**
 * An organization the user can see. `role` is the user's organization role, or null when they
 * only reach it through a league (or are a super admin without a membership row).
 */
export type OrganizationMembership = { id: string; name: string; role: OrgRole | null };

/**
 * A league the user belongs to. `role` is the DIRECT league role, or null when the user only
 * has team roles or an organization role there. `effectiveRole` is the role the database acts
 * on (`private.effective_league_role`: the higher of the direct role and the organization role
 * mapped owner -> commissioner, admin -> league_admin, viewer -> viewer); permissions use it.
 * `roleSource` says which one it is (null when there is no league role). `teams` lists only the
 * teams the user has a team role on, not every team in the league.
 */
export type LeagueMembership = {
  id: string;
  name: string;
  organizationId: string;
  role: LeagueRole | null;
  effectiveRole: LeagueRole | null;
  roleSource: RoleSource | null;
  teams: TeamMembership[];
};

export type Memberships = {
  isSuperAdmin: boolean;
  organizations: OrganizationMembership[];
  leagues: LeagueMembership[];
};

/**
 * A row of `public.league_members(p_league)`. The generated types mark `display_name`,
 * `email` and `league_role` non-null, but all three can be null: `email` is only returned
 * to league staff, `league_role` (the DIRECT role) is null for team-only members, and a profile
 * may have no display name. `inherited_role` is the league role the member's organization role
 * maps to (owner -> commissioner, admin -> league_admin, viewer -> viewer) and `inherited_from`
 * that organization; both are null without an organization role. Inherited roles are read-only in
 * a league: they change with `set_organization_role`. Use this type instead of the generated one.
 */
export type LeagueMember = {
  user_id: string;
  display_name: string | null;
  email: string | null;
  league_role: LeagueRole | null;
  team_roles: { team_id: string; team_name: string; role: TeamRole }[];
  inherited_role: LeagueRole | null;
  inherited_from: string | null;
};

/**
 * A row of `public.organization_members(p_org)`. `email` is only returned to owners and admins;
 * a profile may have no display name. The generated types mark both non-null: use this type.
 */
export type OrganizationMember = {
  user_id: string;
  display_name: string | null;
  email: string | null;
  role: OrgRole;
};

type RawTeam = { id?: unknown; name?: unknown; role?: unknown };
type RawLeague = {
  id?: unknown;
  name?: unknown;
  organization_id?: unknown;
  role?: unknown;
  effective_role?: unknown;
  role_source?: unknown;
  teams?: unknown;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isLeagueRole = (v: unknown): v is LeagueRole => LEAGUE_ROLES.includes(v as LeagueRole);
const isTeamRole = (v: unknown): v is TeamRole => TEAM_ROLES.includes(v as TeamRole);
const isOrgRole = (v: unknown): v is OrgRole => ORG_ROLES.includes(v as OrgRole);

/**
 * Maps the `my_memberships()` payload. A malformed payload reads as "no memberships". An
 * organization without a string `id` and `name`, a league without a string `id`, `name` and
 * `organization_id`, and a team without a string `id` and `name` are dropped; an unknown
 * organization role reads as null, an unknown league role as null (a team-only member), and a
 * team with an unknown role is dropped. An unknown or missing `effective_role` reads as null
 * (no league role, never a guess from the direct role), and `role_source` is `direct` or
 * `organization`, or null. The shape is checked, not the ids themselves: they are taken as given.
 */
export function parseMemberships(json: unknown): Memberships {
  if (!isObject(json)) return { isSuperAdmin: false, organizations: [], leagues: [] };

  const organizations: OrganizationMembership[] = [];
  for (const entry of Array.isArray(json.organizations) ? (json.organizations as unknown[]) : []) {
    if (!isObject(entry)) continue;
    if (typeof entry.id !== 'string' || typeof entry.name !== 'string') continue;
    organizations.push({
      id: entry.id,
      name: entry.name,
      role: isOrgRole(entry.role) ? entry.role : null,
    });
  }

  const leagues: LeagueMembership[] = [];
  for (const entry of Array.isArray(json.leagues) ? (json.leagues as unknown[]) : []) {
    if (!isObject(entry)) continue;
    const l: RawLeague = entry;
    if (
      typeof l.id !== 'string' ||
      typeof l.name !== 'string' ||
      typeof l.organization_id !== 'string'
    ) {
      continue;
    }
    const teams: TeamMembership[] = [];
    for (const rawTeam of Array.isArray(l.teams) ? (l.teams as unknown[]) : []) {
      if (!isObject(rawTeam)) continue;
      const t: RawTeam = rawTeam;
      if (typeof t.id !== 'string' || typeof t.name !== 'string' || !isTeamRole(t.role)) continue;
      teams.push({ id: t.id, name: t.name, role: t.role });
    }
    const effectiveRole = isLeagueRole(l.effective_role) ? l.effective_role : null;
    leagues.push({
      id: l.id,
      name: l.name,
      organizationId: l.organization_id,
      role: isLeagueRole(l.role) ? l.role : null,
      effectiveRole,
      roleSource:
        effectiveRole && (l.role_source === 'direct' || l.role_source === 'organization')
          ? l.role_source
          : null,
      teams,
    });
  }
  return { isSuperAdmin: json.is_super_admin === true, organizations, leagues };
}

/**
 * The stored organization when the user still has it, otherwise `fallbackId`'s organization
 * (the one that was active while a just-picked organization is not in the memberships yet),
 * otherwise the first organization with a league the user can reach, otherwise the first
 * organization (or null).
 */
export function pickActiveOrganization(
  organizations: readonly OrganizationMembership[],
  leagues: readonly LeagueMembership[],
  storedId: string | null,
  fallbackId: string | null = null
): OrganizationMembership | null {
  return (
    organizations.find((o) => o.id === storedId) ??
    organizations.find((o) => o.id === fallbackId) ??
    organizations.find((o) => leagues.some((l) => l.organizationId === o.id)) ??
    organizations[0] ??
    null
  );
}

/**
 * The stored league when the user is still in it, otherwise `fallbackId`'s league (the one that
 * was active while a just-picked league is not in the memberships yet), otherwise the first
 * league (or null). Pass the leagues of one organization.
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

/** AsyncStorage key of the user's active organization. */
export function activeOrganizationStorageKey(userId: string): string {
  return `mllb.activeOrganization.${userId}`;
}

/** AsyncStorage key of the league the user last used in one organization. */
export function lastLeagueStorageKey(userId: string, organizationId: string): string {
  return `mllb.lastLeague.${userId}.${organizationId}`;
}
