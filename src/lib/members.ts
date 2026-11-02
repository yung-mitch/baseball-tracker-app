/**
 * Pure helpers for the Members screen: grouping `public.league_members(p_league)` rows and
 * deciding which actions the caller may take on each row.
 *
 * The action rules mirror the RPCs in supabase/migrations/20261023000300_league_membership_rpcs.sql
 * (set_league_role, set_team_role, remove_team_member) and remove_league_member as redefined in
 * 20261023000400_phase1_hardening.sql. The database is the authority; this only hides controls.
 */
import {
  LEAGUE_ROLES,
  ORG_ROLES,
  TEAM_ROLES,
  type LeagueMember,
  type LeagueMembership,
  type LeagueRole,
  type OrgRole,
  type OrganizationMember,
  type TeamRole,
} from '@/lib/memberships';
import type { Permissions } from '@/lib/permissions';

/** Who is looking: the signed-in user and their membership entry in the active league. */
export type Caller = { userId: string; isSuperAdmin: boolean; league: LeagueMembership };

export type TeamGroup = {
  teamId: string;
  teamName: string;
  members: { member: LeagueMember; role: TeamRole }[];
};

export type MemberGroups = {
  /** Organization members who act in the league through their organization role: read-only here. */
  inherited: LeagueMember[];
  /** Commissioners and league admins (direct roles). */
  staff: LeagueMember[];
  /** One group per team that has members, by team name. A member is listed under each team. */
  teams: TeamGroup[];
  /** League viewers (a league viewer with team roles also appears under those teams). */
  viewers: LeagueMember[];
};

export type RowActions<R extends string> = {
  /** Roles the caller may change this row to (the current role is left out). */
  roles: R[];
  canRemove: boolean;
};

const ROLE_ORDER = ['commissioner', 'league_admin', 'manager', 'team_admin', 'viewer'];

/** Roles in the order the chips show them (commissioner, league admin, manager, team admin, viewer). */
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

export function groupMembers(members: readonly LeagueMember[]): MemberGroups {
  const inherited: LeagueMember[] = [];
  const staff: LeagueMember[] = [];
  const viewers: LeagueMember[] = [];
  const teams = new Map<string, TeamGroup>();

  for (const member of members) {
    if (member.inherited_role) inherited.push(member);
    if (member.league_role === 'commissioner' || member.league_role === 'league_admin') {
      staff.push(member);
    } else if (member.league_role === 'viewer') {
      viewers.push(member);
    }
    for (const tr of member.team_roles) {
      let group = teams.get(tr.team_id);
      if (!group) {
        group = { teamId: tr.team_id, teamName: tr.team_name, members: [] };
        teams.set(tr.team_id, group);
      }
      group.members.push({ member, role: tr.role });
    }
  }

  return {
    inherited,
    staff,
    teams: [...teams.values()].sort(
      (a, b) => a.teamName.localeCompare(b.teamName) || a.teamId.localeCompare(b.teamId)
    ),
    viewers,
  };
}

const isLeagueStaff = (c: Caller) =>
  c.isSuperAdmin || c.league.effectiveRole === 'commissioner' || c.league.effectiveRole === 'league_admin';
const isCommissioner = (c: Caller) => c.isSuperAdmin || c.league.effectiveRole === 'commissioner';
const managesTeam = (c: Caller, teamId: string) =>
  c.league.teams.some((t) => t.id === teamId && t.role === 'manager');

/** What the caller may see: everything for league staff, their managed teams for a manager. */
export function visibleMemberGroups(groups: MemberGroups, caller: Caller): MemberGroups {
  if (isLeagueStaff(caller)) return groups;
  return {
    inherited: [],
    staff: [],
    teams: groups.teams.filter((g) => managesTeam(caller, g.teamId)),
    viewers: [],
  };
}

/**
 * Actions on a member's league role (set_league_role / remove_league_member). League staff
 * only, except that anyone may remove themselves; only a commissioner (or super admin) may
 * grant, change or remove a commissioner. The last-commissioner rule (55000) is left to the
 * server.
 */
export function leagueRowActions(caller: Caller, member: LeagueMember): RowActions<LeagueRole> {
  const current = member.league_role;
  const self = member.user_id === caller.userId;
  if (!isLeagueStaff(caller)) return { roles: [], canRemove: self };

  const commissioner = isCommissioner(caller);
  if (current === 'commissioner' && !commissioner) return { roles: [], canRemove: self };

  return {
    roles: LEAGUE_ROLES.filter((r) => r !== current && (r !== 'commissioner' || commissioner)),
    canRemove: true,
  };
}

/**
 * Actions on a member's role on one team (set_team_role / remove_team_member). League staff may
 * do anything; the team's manager may grant only team_admin or viewer and may not change or
 * remove another manager (but may change or remove themselves); anyone may remove themselves.
 */
export function teamRowActions(
  caller: Caller,
  member: LeagueMember,
  teamId: string,
  current: TeamRole
): RowActions<TeamRole> {
  const self = member.user_id === caller.userId;
  if (isLeagueStaff(caller)) {
    return { roles: TEAM_ROLES.filter((r) => r !== current), canRemove: true };
  }
  if (!managesTeam(caller, teamId)) return { roles: [], canRemove: self };
  if (current === 'manager' && !self) return { roles: [], canRemove: false };
  return {
    roles: TEAM_ROLES.filter((r) => r !== current && r !== 'manager'),
    canRemove: true,
  };
}

/**
 * Actions on a member's organization role (set_organization_role / remove_organization_member,
 * the G9 ladder). Only owners and admins change roles: an owner may grant any role, an admin only
 * admin and viewer, and an admin never touches an owner. Anyone may remove themselves (leave).
 * The last-owner rule (55000) is left to the server.
 */
export function orgRowActions(
  perms: Pick<Permissions, 'canManageOrgMembers' | 'canGrantOrgRole'>,
  userId: string,
  member: OrganizationMember
): RowActions<OrgRole> {
  const self = member.user_id === userId;
  if (!perms.canManageOrgMembers) return { roles: [], canRemove: self };
  // Changing or removing an owner takes an owner (an owner may always act on themselves).
  if (member.role === 'owner' && !perms.canGrantOrgRole('owner')) {
    return { roles: [], canRemove: self };
  }
  return {
    roles: ORG_ROLES.filter((r) => r !== member.role && perms.canGrantOrgRole(r)),
    canRemove: true,
  };
}
