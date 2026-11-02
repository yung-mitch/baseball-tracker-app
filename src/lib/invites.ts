/**
 * Pure helpers for the Invites screen. Rows come from `public.v_invites`
 * (supabase/migrations/20261024000100_phase2_db.sql); invites are created with `create_invite`
 * and revoked with `revoke_invite` (20261023000300_league_membership_rpcs.sql).
 */
import { adminErrorMessage, VIEWER_INVITES_OFF_MESSAGE } from '@/lib/league-settings';
import type { Caller } from '@/lib/members';
import {
  LEAGUE_ROLES,
  ORG_ROLES,
  TEAM_ROLES,
  type LeagueRole,
  type OrgRole,
  type TeamRole,
} from '@/lib/memberships';
import type { Permissions } from '@/lib/permissions';

export type InviteRow = {
  id: string;
  /** Null for an organization invite. */
  league_id: string | null;
  /** Set only for an organization invite. */
  organization_id: string | null;
  code: string;
  role: string;
  team_id: string | null;
  team_name: string | null;
  created_by: string | null;
  created_by_name: string | null;
  expires_at: string;
  max_uses: number;
  use_count: number;
  revoked_at: string | null;
  created_at: string;
};

export type InviteStatus = 'active' | 'expired' | 'used up' | 'revoked';

/** Precedence: revoked, then expired, then used up, else active. */
export function inviteStatus(invite: InviteRow, now: Date): InviteStatus {
  if (invite.revoked_at) return 'revoked';
  if (new Date(invite.expires_at).getTime() <= now.getTime()) return 'expired';
  if (invite.use_count >= invite.max_uses) return 'used up';
  return 'active';
}

/** Expiry choices in days; create_invite allows more than 0 and at most 90 days. */
export const INVITE_EXPIRY_DAYS = [1, 7, 14, 30, 90] as const;
export type ExpiryDays = (typeof INVITE_EXPIRY_DAYS)[number];
/** create_invite's own default. */
export const DEFAULT_EXPIRY_DAYS: ExpiryDays = 14;

/** The `p_expires_in` interval for create_invite. */
export function expiryInterval(days: number): string {
  return `${days} days`;
}

export const MAX_INVITE_USES = 500;

/** `max` is the caller's cap: the database's 500, or less for a team admin's viewer invite. */
export function parseMaxUses(
  text: string,
  max: number = MAX_INVITE_USES
): { value: number } | { error: string } {
  const message = `Max uses must be a whole number from 1 to ${max}.`;
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return { error: message };
  const value = Number.parseInt(trimmed, 10);
  if (value < 1 || value > max) return { error: message };
  return { value };
}

/** The expiry choices (in days) that fit a cap. */
export function expiryChoices(maxDays: number): ExpiryDays[] {
  return INVITE_EXPIRY_DAYS.filter((d) => d <= maxDays);
}

export function inviteShareMessage(leagueName: string, code: string): string {
  return `Join ${leagueName} on MLLB with code ${code}`;
}

export function inviteScopeLabel(
  invite: Pick<InviteRow, 'team_id' | 'team_name'> & { organization_id?: string | null }
): string {
  if (invite.organization_id) return 'Organization';
  if (!invite.team_id) return 'League';
  return invite.team_name ?? 'Team';
}

/**
 * Which part of the invite ladder (D-75) the caller is on for one team: `staff` (the team's
 * manager, league staff: no caps), `team_admin` (viewer invites, up to 10 uses) or `team_viewer`
 * (viewer invites, single use). Both viewer tiers last at most 14 days and stop while the team's
 * "Viewers can invite viewers" switch is off.
 */
export type InviteTier = 'staff' | 'team_admin' | 'team_viewer';

/** A scope offered in the New invite form. */
export type ScopeChoice =
  | { kind: 'league'; label: string }
  | { kind: 'team'; teamId: string; label: string; tier: InviteTier };

/** A stable identity for a scope: kind and team id. Two teams may share a name. */
export function inviteScopeKey(scope: ScopeChoice): string {
  return scope.kind === 'league' ? 'league' : `team:${scope.teamId}`;
}

/** Roles the caller may issue at a scope, in rank order (highest first). */
export function issuableRoles(perms: Pick<Permissions, 'canInviteTo'>, scope: ScopeChoice): (LeagueRole | TeamRole)[] {
  if (scope.kind === 'league') {
    return LEAGUE_ROLES.filter((role) => perms.canInviteTo({ kind: 'league', role }));
  }
  return TEAM_ROLES.filter((role) =>
    perms.canInviteTo({ kind: 'team', teamId: scope.teamId, role })
  );
}

/** A team as the Invites screen knows it: the caller's own team role and the team's switch. */
export type InviteTeam = {
  id: string;
  name: string;
  /** The caller's role on this team, if any. */
  callerRole?: TeamRole | null;
  /** `teams.viewer_invites_enabled`; undefined until the team has loaded (treated as off for the viewer tiers). */
  viewerInvitesEnabled?: boolean;
};

function teamTier(perms: Pick<Permissions, 'canInviteTo'>, team: InviteTeam): InviteTier | null {
  // Staff may issue team admin invites; the viewer tiers only issue team viewer invites.
  if (perms.canInviteTo({ kind: 'team', teamId: team.id, role: 'team_admin' })) return 'staff';
  if (!perms.canInviteTo({ kind: 'team', teamId: team.id, role: 'viewer' })) return null;
  return team.callerRole === 'team_admin' ? 'team_admin' : 'team_viewer';
}

/** League first, then the given teams, keeping only scopes where the caller may issue a role. */
export function inviteScopeChoices(
  perms: Pick<Permissions, 'canInviteTo'>,
  teams: readonly InviteTeam[]
): ScopeChoice[] {
  const choices: ScopeChoice[] = [];
  if (issuableRoles(perms, { kind: 'league', label: 'League' }).length > 0) {
    choices.push({ kind: 'league', label: 'League' });
  }
  for (const team of teams) {
    const tier = teamTier(perms, team);
    if (!tier) continue;
    // The viewer tiers lose their right while the team's switch is off.
    if (tier !== 'staff' && team.viewerInvitesEnabled !== true) continue;
    choices.push({ kind: 'team', teamId: team.id, label: team.name, tier });
  }
  return choices;
}

/** Teams whose viewer invites are switched off, for a caller who is on a viewer tier there. */
export function teamsWithViewerInvitesOff(
  perms: Pick<Permissions, 'canInviteTo'>,
  teams: readonly InviteTeam[]
): InviteTeam[] {
  return teams.filter((t) => {
    const tier = teamTier(perms, t);
    return tier !== null && tier !== 'staff' && t.viewerInvitesEnabled === false;
  });
}

export { VIEWER_INVITES_OFF_MESSAGE };

export const MAX_VIEWER_INVITE_DAYS = 14;
export const MAX_OPEN_INVITES = 20;

/** The limits an invite form enforces for a scope; the database enforces them again. */
export type InviteLimits = {
  maxUses: number;
  maxDays: number;
  /** Plain-language explanation of the caps, or null when there are none. */
  note: string | null;
};

export function inviteLimits(scope: ScopeChoice | null): InviteLimits {
  const free: InviteLimits = {
    maxUses: MAX_INVITE_USES,
    maxDays: INVITE_EXPIRY_DAYS[INVITE_EXPIRY_DAYS.length - 1],
    note: null,
  };
  if (!scope || scope.kind === 'league' || scope.tier === 'staff') return free;
  const open = `You can have at most ${MAX_OPEN_INVITES} open invites.`;
  if (scope.tier === 'team_admin') {
    return {
      maxUses: 10,
      maxDays: MAX_VIEWER_INVITE_DAYS,
      note: `As a team admin you can invite viewers: a code works up to 10 times and lasts up to ${MAX_VIEWER_INVITE_DAYS} days. ${open}`,
    };
  }
  return {
    maxUses: 1,
    maxDays: MAX_VIEWER_INVITE_DAYS,
    note: `As a team viewer you can invite viewers: each code works once and lasts up to ${MAX_VIEWER_INVITE_DAYS} days. ${open}`,
  };
}

/** Roles the caller may put in an organization invite, in rank order (G9: owners any, admins admin and viewer). */
export function issuableOrgRoles(perms: Pick<Permissions, 'canInviteTo'>): OrgRole[] {
  return ORG_ROLES.filter((role) => perms.canInviteTo({ kind: 'organization', role }));
}

/** revoke_invite on an organization invite: its creator, or the organization's owners and admins. */
export function canRevokeOrgInvite(
  perms: Pick<Permissions, 'canManageOrgMembers'>,
  userId: string,
  invite: Pick<InviteRow, 'created_by'>
): boolean {
  return perms.canManageOrgMembers || (invite.created_by !== null && invite.created_by === userId);
}

/**
 * Friendly text for a failed invite creation: the viewer caps and the open-invite limit (22023)
 * say what to change; everything else follows `adminErrorMessage` (`55000` "viewer invites are
 * turned off", not allowed, gone, then the fallback).
 */
export function inviteErrorMessage(error: unknown, fallback: string): string {
  const e = error as { code?: unknown; message?: unknown } | null | undefined;
  const message = e && typeof e.message === 'string' ? e.message : '';
  if (e && e.code === '22023') {
    if (message.startsWith('you may have at most')) {
      return `You can have at most ${MAX_OPEN_INVITES} open invites. Revoke one you no longer need first.`;
    }
    if (/^a team viewer|^a team admin|^a viewer-issued/.test(message)) {
      return 'That is more than your role allows for an invite. Use fewer uses or a shorter time.';
    }
  }
  return adminErrorMessage(error, fallback);
}

/** revoke_invite: the invite's creator, league staff, or (team invites) the team's manager. */
export function canRevokeInvite(caller: Caller, invite: Pick<InviteRow, 'created_by' | 'team_id'>): boolean {
  if (invite.created_by !== null && invite.created_by === caller.userId) return true;
  const role = caller.league.effectiveRole;
  if (caller.isSuperAdmin || role === 'commissioner' || role === 'league_admin') return true;
  return (
    invite.team_id !== null &&
    caller.league.teams.some((t) => t.id === invite.team_id && t.role === 'manager')
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Expires in 3 days", "Expires in under a day", or "Expired". */
export function inviteExpiryText(invite: Pick<InviteRow, 'expires_at'>, now: Date): string {
  const left = new Date(invite.expires_at).getTime() - now.getTime();
  if (left <= 0) return 'Expired';
  if (left < DAY_MS) return 'Expires in under a day';
  const days = Math.floor(left / DAY_MS);
  return `Expires in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** "0 of 5 uses". */
export function inviteUsesText(invite: Pick<InviteRow, 'use_count' | 'max_uses'>): string {
  return `${invite.use_count} of ${invite.max_uses} ${invite.max_uses === 1 ? 'use' : 'uses'}`;
}
