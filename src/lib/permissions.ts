import { useMemo } from 'react';

import { useLeague } from '@/lib/league-context';
import { LEAGUE_ROLES, leagueRoleRank, type LeagueMembership, type LeagueRole } from '@/lib/memberships';

/**
 * Client-side mirror of the role matrix in docs/superpowers/specs/2026-11-04-simple-leagues-design.md
 * and of the database helpers that enforce it (`private.is_league_owner` and its old names
 * `is_league_staff`, `is_commissioner`, `is_team_manager`; `private.is_league_scorer` and its old
 * names `is_team_staff`, `can_score_game`, `can_edit_lineup`; `private.can_issue_invite`).
 *
 * This only decides which controls to show. The database is the authority: RLS and the RPCs
 * still check every write, and some rules are not mirrored here (for example lineups are only
 * editable while the game is scheduled).
 *
 * Rights are per league (D-86): the role in the one league passed in, with a super admin counting
 * as an owner of every league. Nothing here looks across leagues for a "highest role anywhere".
 */

/**
 * The teams of a game, as the app's game types carry them. With `leagueId` (a game opened by id,
 * e.g. from a deep link), a game of another league than the active one grants nothing.
 * Any scorer or owner scores any game of the league (D-91), so there is no scoring team.
 */
export type GameRef = {
  homeTeamId: string;
  awayTeamId: string;
  leagueId?: string;
};

export type Permissions = {
  /** The user's role in the active league; a super admin counts as `owner`. Null without a league. */
  role: LeagueRole | null;
  /** Owner of the league, or a super admin. */
  isOwner: boolean;
  /** The league's creator: cannot be demoted, removed or leave. Never true for a bare super admin. */
  isOriginalOwner: boolean;
  /** League settings, rules, seasons, schedule, all teams and rosters, members and invites. Owners. */
  canManageLeague: boolean;
  /** Team details and coaching staff. Owners (no team managers any more). */
  canManageTeam(teamId: string): boolean;
  /** A team's players, jerseys and positions. Owners. */
  canManageRoster(teamId: string): boolean;
  /** Pitches, plays, undo, substitutions, start and end of any game of the league. Scorers and owners. */
  canScoreGame(game: Partial<GameRef>): boolean;
  /** Either team's pre-game lineup, for a team that plays in the game. Scorers and owners. */
  canEditLineup(game: GameRef, teamId: string): boolean;
  /** Start a game with no schedule (`create_adhoc_game`). Scorers and owners. */
  canStartAdHocGame: boolean;
  /** Set or clear a team's default lineup (`save_default_lineup`, `clear_default_lineup`). Scorers and owners. */
  canEditDefaultLineup: boolean;
  /** Schedule, reschedule and change the status of games. Owners. */
  canScheduleGames: boolean;
  /** Override a pitcher's rest. Owners. */
  canOverrideRest: boolean;
  /** Delete or restore the league: the original owner or a super admin. */
  canDeleteLeague: boolean;
  /** Roles the user may put in an invite, highest first: their own level and below (D-87). */
  issuableRoles: LeagueRole[];
  /** In the league but can only read. */
  isViewerOnly: boolean;
  /**
   * The member's default team as stored. It can name a soft-deleted team: resolve it with
   * `resolveMyTeamId(myTeamId, liveTeams)` before use.
   */
  myTeamId: string | null;
};

const NONE: Permissions = {
  role: null,
  isOwner: false,
  isOriginalOwner: false,
  canManageLeague: false,
  canManageTeam: () => false,
  canManageRoster: () => false,
  canScoreGame: () => false,
  canEditLineup: () => false,
  canStartAdHocGame: false,
  canEditDefaultLineup: false,
  canScheduleGames: false,
  canOverrideRest: false,
  canDeleteLeague: false,
  issuableRoles: [],
  isViewerOnly: false,
  myTeamId: null,
};

type LeagueInput = Pick<LeagueMembership, 'role' | 'isOriginalOwner' | 'myTeamId'>;

/**
 * Permissions of the user in one league. `league` is the user's entry for the active league from
 * `my_memberships`. With no league nothing is allowed, as in the database, where even a super
 * admin has no rights in a league that does not exist.
 *
 * Team ids are assumed to belong to `league`: the screens only show the active league's teams.
 * A game that carries its `leagueId` is checked against `leagueId` of the entry when the entry is
 * a full `LeagueMembership` (see GameRef).
 */
export function computePermissions(
  league: (LeagueInput & { id?: string }) | null,
  isSuperAdmin: boolean
): Permissions {
  if (!league) return NONE;

  // private.is_league_owner: an owner, or a super admin in every existing league.
  const isOwner = isSuperAdmin || league.role === 'owner';
  // private.is_league_scorer: a scorer or owner.
  const isScorerOrOwner = isOwner || league.role === 'scorer';
  const role: LeagueRole | null = isOwner ? 'owner' : league.role;
  const inThisLeague = (game: { leagueId?: string }) =>
    game.leagueId === undefined || league.id === undefined || game.leagueId === league.id;

  // private.can_issue_invite: at your own level or below; a super admin issues as an owner.
  const issuableRoles = role ? LEAGUE_ROLES.filter((r) => leagueRoleRank(r) <= leagueRoleRank(role)) : [];

  return {
    role,
    isOwner,
    isOriginalOwner: league.isOriginalOwner,
    canManageLeague: isOwner,
    canManageTeam: () => isOwner,
    canManageRoster: () => isOwner,
    canScoreGame: (game) => isScorerOrOwner && inThisLeague(game),
    // private.can_edit_lineup: the team plays in the game, and the caller is a scorer or owner.
    canEditLineup: (game, teamId) =>
      isScorerOrOwner &&
      inThisLeague(game) &&
      (teamId === game.homeTeamId || teamId === game.awayTeamId),
    canStartAdHocGame: isScorerOrOwner,
    // private.is_league_scorer, as save_default_lineup and clear_default_lineup check it.
    canEditDefaultLineup: isScorerOrOwner,
    canScheduleGames: isOwner,
    canOverrideRest: isOwner,
    // leagues_soft_delete_guard: the original owner or a super admin.
    canDeleteLeague: isSuperAdmin || league.isOriginalOwner,
    issuableRoles,
    isViewerOnly: !isOwner && league.role === 'viewer',
    myTeamId: league.myTeamId,
  };
}

/** Permissions of the signed-in user in the active league. */
export function usePermissions(): Permissions {
  const { activeLeague, isSuperAdmin } = useLeague();
  return useMemo(() => computePermissions(activeLeague, isSuperAdmin), [activeLeague, isSuperAdmin]);
}
