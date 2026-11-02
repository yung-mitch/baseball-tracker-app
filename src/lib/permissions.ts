import { useMemo } from 'react';

import { useLeague } from '@/lib/league-context';
import type {
  LeagueMembership,
  LeagueRole,
  OrgRole,
  OrganizationMembership,
  TeamRole,
} from '@/lib/memberships';

/**
 * Client-side mirror of the role matrix in docs/superpowers/specs/2026-10-23-mllb-platform-design.md
 * and of the database helpers that enforce it (`private.is_league_staff`, `is_commissioner`,
 * `is_team_manager`, `is_team_staff`, `can_score_game`, `can_edit_lineup`, `can_issue_invite`).
 *
 * This only decides which controls to show. The database is the authority: RLS and the RPCs
 * still check every write, and some rules are not mirrored here (for example lineups are only
 * editable while the game is scheduled). The per-entry roster rules (current season only for
 * non-staff managers, no poaching, editing a player through an active entry) are mirrored by
 * `canEditRosterEntry` and `canEditPlayer` in `src/lib/roster.ts`, on top of `canManageRoster`.
 *
 * Rights are per scope (G5, D-76): league rights come from the league's EFFECTIVE role (direct
 * role folded with the organization role, as the database computes it), organization rights from
 * the role in the one organization passed in. Nothing here looks across leagues or organizations
 * for a "highest role anywhere".
 */

/**
 * The teams and scorer of a game, as the app's game types carry them. With `leagueId` (a game
 * opened by id, e.g. from a deep link), a game of another league than the active one grants
 * nothing: the roles are the active league's.
 */
export type GameRef = {
  scorerTeamId: string;
  homeTeamId: string;
  awayTeamId: string;
  leagueId?: string;
};

/** What an invite would grant: an organization role, a league role, or a team role on one team. */
export type InviteScope =
  | { kind: 'organization'; role: OrgRole }
  | { kind: 'league'; role: LeagueRole }
  | { kind: 'team'; teamId: string; role: TeamRole };

export type Permissions = {
  /** League settings, rules, seasons, schedule, all teams and rosters, members and invites. */
  canManageLeague: boolean;
  /**
   * Deleting the league and assigning commissioners: a commissioner by effective role (so an
   * organization owner too). Billing is the organization's: see `canManageBilling`.
   */
  canManageAccount: boolean;
  /** The user's role in the active organization (a super admin counts as owner), or null. */
  organizationRole: OrgRole | null;
  /** The Organization screen: its leagues, members and invites. Owners and admins. */
  canManageOrganization: boolean;
  /** Organization members, roles and organization invites. Owners and admins (see `canGrantOrgRole`). */
  canManageOrgMembers: boolean;
  /** Organization account and billing. Owners only. */
  canManageBilling: boolean;
  /** Add a league to the organization (`create_league`). Owners and admins. */
  canAddLeague: boolean;
  /**
   * Grant, change or remove an organization role (G9): owners any role, admins only admin and
   * viewer, never an owner (to grant it or to change an owner's role).
   */
  canGrantOrgRole(role: OrgRole): boolean;
  /** Team details: name, colors, coaching staff. */
  canManageTeam(teamId: string): boolean;
  /** Team roster: players, jerseys, positions. */
  canManageRoster(teamId: string): boolean;
  /** Pitches, plays, undo and substitutions for both teams: league staff or staff of the scorer team. */
  canScoreGame(game: Pick<GameRef, 'scorerTeamId' | 'leagueId'>): boolean;
  /**
   * A team's pre-game lineup in a game it plays in: that team's own manager or team admin, or
   * league staff. Being the scorer team gives no right to the other team's lineup.
   */
  canEditLineup(game: GameRef, teamId: string): boolean;
  /**
   * The invite ladder (D-75, `private.invite_issuer_tier`). Team viewer invites are also open to
   * the team's admins and viewers; whether the team's `viewer_invites_enabled` switch is on is the
   * team's data, not the membership's, so `inviteScopeChoices` checks it.
   */
  canInviteTo(scope: InviteScope): boolean;
  /** In the league but can only read: no staff role in the league or on any team. */
  isViewerOnly: boolean;
};

const NONE: Permissions = {
  canManageLeague: false,
  canManageAccount: false,
  organizationRole: null,
  canManageOrganization: false,
  canManageOrgMembers: false,
  canManageBilling: false,
  canAddLeague: false,
  canGrantOrgRole: () => false,
  canManageTeam: () => false,
  canManageRoster: () => false,
  canScoreGame: () => false,
  canEditLineup: () => false,
  canInviteTo: () => false,
  isViewerOnly: false,
};

/** Organization rights of one organization role; a super admin counts as owner of every organization. */
function organizationPermissions(
  org: OrganizationMembership | null,
  isSuperAdmin: boolean
): Pick<
  Permissions,
  | 'organizationRole'
  | 'canManageOrganization'
  | 'canManageOrgMembers'
  | 'canManageBilling'
  | 'canAddLeague'
  | 'canGrantOrgRole'
> {
  const role: OrgRole | null = !org ? null : isSuperAdmin ? 'owner' : org.role;
  const isOwner = role === 'owner';
  const isOwnerOrAdmin = isOwner || role === 'admin';
  return {
    organizationRole: role,
    canManageOrganization: isOwnerOrAdmin,
    canManageOrgMembers: isOwnerOrAdmin,
    canManageBilling: isOwner,
    canAddLeague: isOwnerOrAdmin,
    canGrantOrgRole: (target) => (target === 'owner' ? isOwner : isOwnerOrAdmin),
  };
}

/**
 * Permissions of the user in one league of one organization. `league` is the user's membership
 * entry for the active league and `org` the membership entry for the active organization (both
 * from `my_memberships`; pass the league's own organization). With no league nothing league-
 * specific is allowed, and with no organization nothing organization-wide, as in the database,
 * where even a super admin has no rights in a league or organization that does not exist.
 *
 * Team ids are assumed to belong to `league`: the screens only show the active league's teams.
 * A game that carries its `leagueId` is checked against `league` (see GameRef).
 */
export function computePermissions(
  league: LeagueMembership | null,
  org: OrganizationMembership | null,
  isSuperAdmin: boolean
): Permissions {
  const orgPerms = organizationPermissions(org, isSuperAdmin);
  // Organization invites follow the organization ladder (G9): owners any role, admins admin and viewer.
  const canInviteOrg = (scope: InviteScope) =>
    scope.kind === 'organization' && orgPerms.canGrantOrgRole(scope.role);
  if (!league) return { ...NONE, ...orgPerms, canInviteTo: canInviteOrg };

  const teamRole = (teamId: string): TeamRole | null =>
    league.teams.find((t) => t.id === teamId)?.role ?? null;

  // private.is_league_staff / is_commissioner on the effective role: a super admin counts in every
  // existing league.
  const isLeagueStaff =
    isSuperAdmin || league.effectiveRole === 'commissioner' || league.effectiveRole === 'league_admin';
  const isCommissioner = isSuperAdmin || league.effectiveRole === 'commissioner';
  // private.is_team_manager / is_team_staff: league staff count on every team of the league.
  const isTeamManager = (teamId: string) => isLeagueStaff || teamRole(teamId) === 'manager';
  const isTeamStaff = (teamId: string) => {
    const role = teamRole(teamId);
    return isLeagueStaff || role === 'manager' || role === 'team_admin';
  };
  const inThisLeague = (game: Pick<GameRef, 'leagueId'>) =>
    game.leagueId === undefined || game.leagueId === league.id;
  const canScoreGame = (game: Pick<GameRef, 'scorerTeamId' | 'leagueId'>) =>
    inThisLeague(game) && (isLeagueStaff || isTeamStaff(game.scorerTeamId));

  return {
    ...orgPerms,
    canManageLeague: isLeagueStaff,
    canManageAccount: isCommissioner,
    canManageTeam: isTeamManager,
    canManageRoster: isTeamManager,
    canScoreGame,
    // private.can_edit_lineup (20261025000900): the team plays in the game, and the caller is its
    // staff (league staff count on every team).
    canEditLineup: (game, teamId) =>
      inThisLeague(game) &&
      (teamId === game.homeTeamId || teamId === game.awayTeamId) &&
      isTeamStaff(teamId),
    // private.can_issue_invite
    canInviteTo: (scope) => {
      if (scope.kind === 'organization') return canInviteOrg(scope);
      if (isSuperAdmin) return true;
      if (scope.kind === 'league') {
        return scope.role === 'commissioner' ? league.effectiveRole === 'commissioner' : isLeagueStaff;
      }
      if (scope.role === 'manager') return isLeagueStaff;
      if (isTeamManager(scope.teamId)) return true;
      // Team admins and team viewers may issue team viewer invites, within the caps.
      return scope.role === 'viewer' && teamRole(scope.teamId) !== null;
    },
    isViewerOnly: !isLeagueStaff && !league.teams.some((t) => t.role !== 'viewer'),
  };
}

/** Permissions of the signed-in user in the active organization and league. */
export function usePermissions(): Permissions {
  const { activeLeague, activeOrganization, isSuperAdmin } = useLeague();
  return useMemo(
    () => computePermissions(activeLeague, activeOrganization, isSuperAdmin),
    [activeLeague, activeOrganization, isSuperAdmin]
  );
}
