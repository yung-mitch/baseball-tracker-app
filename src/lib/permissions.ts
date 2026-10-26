import { useMemo } from 'react';

import { useLeague } from '@/lib/league-context';
import type { LeagueMembership, LeagueRole, TeamRole } from '@/lib/memberships';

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

/** What an invite would grant: a league role, or a team role on one team. */
export type InviteScope =
  | { kind: 'league'; role: LeagueRole }
  | { kind: 'team'; teamId: string; role: TeamRole };

export type Permissions = {
  /** League settings, rules, seasons, schedule, all teams and rosters, members and invites. */
  canManageLeague: boolean;
  /** League account and billing, deleting the league, assigning commissioners. */
  canManageAccount: boolean;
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
  canInviteTo(scope: InviteScope): boolean;
  /** In the league but can only read: no staff role in the league or on any team. */
  isViewerOnly: boolean;
};

const NONE: Permissions = {
  canManageLeague: false,
  canManageAccount: false,
  canManageTeam: () => false,
  canManageRoster: () => false,
  canScoreGame: () => false,
  canEditLineup: () => false,
  canInviteTo: () => false,
  isViewerOnly: false,
};

/**
 * Permissions of the user in one league. `league` is the user's membership entry for that
 * league (from `my_memberships`); with no league nothing is allowed, as in the database,
 * where even a super admin has no rights in a league that does not exist.
 *
 * Team ids are assumed to belong to `league`: the screens only show the active league's teams.
 * A game that carries its `leagueId` is checked against `league` (see GameRef).
 */
export function computePermissions(
  league: LeagueMembership | null,
  isSuperAdmin: boolean
): Permissions {
  if (!league) return NONE;

  const teamRole = (teamId: string): TeamRole | null =>
    league.teams.find((t) => t.id === teamId)?.role ?? null;

  // private.is_league_staff / is_commissioner: a super admin counts in every existing league.
  const isLeagueStaff =
    isSuperAdmin || league.role === 'commissioner' || league.role === 'league_admin';
  const isCommissioner = isSuperAdmin || league.role === 'commissioner';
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
      if (isSuperAdmin) return true;
      if (scope.kind === 'league') {
        return scope.role === 'commissioner' ? league.role === 'commissioner' : isLeagueStaff;
      }
      if (scope.role === 'manager') return isLeagueStaff;
      return isTeamManager(scope.teamId);
    },
    isViewerOnly: !isLeagueStaff && !league.teams.some((t) => t.role !== 'viewer'),
  };
}

/** Permissions of the signed-in user in the active league. */
export function usePermissions(): Permissions {
  const { activeLeague, isSuperAdmin } = useLeague();
  return useMemo(() => computePermissions(activeLeague, isSuperAdmin), [activeLeague, isSuperAdmin]);
}
