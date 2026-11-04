/**
 * Pure helpers for the Members screen: grouping `public.league_members(p_league)` rows by role
 * and deciding which actions the caller may take on each row.
 *
 * The action rules mirror `set_league_role` and `remove_league_member` in
 * supabase/migrations/20261104000100_simple_roles.sql: owners and super admins change and
 * remove every role, anyone may remove themselves, and the league's original owner can be
 * neither demoted, removed nor leave. The database is the authority; this only hides controls.
 */
import {
  LEAGUE_ROLES,
  type LeagueMember,
  type LeagueMembership,
  type LeagueRole,
} from '@/lib/memberships';

/** Who is looking: the signed-in user and their membership entry in the active league. */
export type Caller = { userId: string; isSuperAdmin: boolean; league: LeagueMembership };

export type MemberGroups = {
  owners: LeagueMember[];
  scorers: LeagueMember[];
  viewers: LeagueMember[];
};

export type RowActions = {
  /** Roles the caller may change this row to (the current role is left out). */
  roles: LeagueRole[];
  canRemove: boolean;
};

const ROLE_ORDER: readonly string[] = LEAGUE_ROLES;

/** Roles in the order the chips show them (owner, scorer, viewer). */
export function sortRoles<R extends string>(roles: readonly R[]): R[] {
  const rank = (r: string) => {
    const i = ROLE_ORDER.indexOf(r);
    return i === -1 ? ROLE_ORDER.length : i;
  };
  return [...roles].sort((a, b) => rank(a) - rank(b));
}

export function memberName(member: Pick<LeagueMember, 'display_name' | 'email'>): string {
  return member.display_name || member.email || 'Unnamed member';
}

/** Members grouped by role, each group keeping the server's order (by name). Everyone sees the whole directory. */
export function groupMembers(members: readonly LeagueMember[]): MemberGroups {
  return {
    owners: members.filter((m) => m.role === 'owner'),
    scorers: members.filter((m) => m.role === 'scorer'),
    viewers: members.filter((m) => m.role === 'viewer'),
  };
}

const isOwner = (c: Caller) => c.isSuperAdmin || c.league.role === 'owner';

/**
 * Actions on a member's league role (`set_league_role` / `remove_league_member`). Owners (and
 * super admins) may change any role to any other, owners included, and remove anyone; anyone may
 * remove themselves. The original owner has no actions at all: they cannot be demoted, removed
 * or leave (55000 for every caller).
 */
export function leagueRowActions(caller: Caller, member: LeagueMember): RowActions {
  if (member.is_original_owner) return { roles: [], canRemove: false };
  const self = member.user_id === caller.userId;
  if (!isOwner(caller)) return { roles: [], canRemove: self };
  return { roles: LEAGUE_ROLES.filter((r) => r !== member.role), canRemove: true };
}
