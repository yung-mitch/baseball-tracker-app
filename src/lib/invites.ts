/**
 * Pure helpers for the Invites screen. Rows come from `public.v_invites`
 * (supabase/migrations/20261024000100_phase2_db.sql); invites are created with `create_invite`
 * and revoked with `revoke_invite` (20261023000300_league_membership_rpcs.sql).
 */
import type { Caller } from '@/lib/members';
import { LEAGUE_ROLES, TEAM_ROLES, type LeagueRole, type TeamRole } from '@/lib/memberships';
import type { Permissions } from '@/lib/permissions';

export type InviteRow = {
  id: string;
  league_id: string;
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
const MAX_USES_MESSAGE = `Max uses must be a whole number from 1 to ${MAX_INVITE_USES}.`;

export function parseMaxUses(text: string): { value: number } | { error: string } {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return { error: MAX_USES_MESSAGE };
  const value = Number.parseInt(trimmed, 10);
  if (value < 1 || value > MAX_INVITE_USES) return { error: MAX_USES_MESSAGE };
  return { value };
}

export function inviteShareMessage(leagueName: string, code: string): string {
  return `Join ${leagueName} on MLLB with code ${code}`;
}

export function inviteScopeLabel(invite: Pick<InviteRow, 'team_id' | 'team_name'>): string {
  if (!invite.team_id) return 'League';
  return invite.team_name ?? 'Team';
}

/** A scope offered in the New invite form. */
export type ScopeChoice =
  | { kind: 'league'; label: string }
  | { kind: 'team'; teamId: string; label: string };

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

/** League first, then the given teams, keeping only scopes where the caller may issue a role. */
export function inviteScopeChoices(
  perms: Pick<Permissions, 'canInviteTo'>,
  teams: readonly { id: string; name: string }[]
): ScopeChoice[] {
  const all: ScopeChoice[] = [
    { kind: 'league', label: 'League' },
    ...teams.map((t): ScopeChoice => ({ kind: 'team', teamId: t.id, label: t.name })),
  ];
  return all.filter((scope) => issuableRoles(perms, scope).length > 0);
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
