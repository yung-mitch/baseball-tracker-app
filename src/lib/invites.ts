/**
 * Pure helpers for the Invites screen. Rows come from `public.v_invites`
 * (supabase/migrations/20261104000200_simple_invites.sql); invites are created with
 * `create_invite(p_league, p_role, p_max_uses, p_expires_in)` and revoked with `revoke_invite`.
 * An invite grants one league role (owner, scorer or viewer); there are no team or organization
 * invites. Who may issue which role is `Permissions.issuableRoles` (the ladder, D-87).
 */
import { adminErrorMessage } from '@/lib/league-settings';
import type { Caller } from '@/lib/members';

export type InviteRow = {
  id: string;
  league_id: string;
  code: string;
  /** `owner`, `scorer` or `viewer`. */
  role: string;
  created_by: string | null;
  created_by_name: string | null;
  expires_at: string;
  max_uses: number;
  use_count: number;
  revoked_at: string | null;
  created_at: string;
  /** Set for an emailed invite: only that address can use it (D-143). */
  email?: string | null;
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
/** create_invite's own default. */
export const DEFAULT_MAX_USES = 1;
/** At most this many open invites (unrevoked, unexpired, not used up) per creator. */
export const MAX_OPEN_INVITES = 20;

export function parseMaxUses(text: string): { value: number } | { error: string } {
  const message = `Max uses must be a whole number from 1 to ${MAX_INVITE_USES}.`;
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return { error: message };
  const value = Number.parseInt(trimmed, 10);
  if (value < 1 || value > MAX_INVITE_USES) return { error: message };
  return { value };
}

export function inviteShareMessage(leagueName: string, code: string): string {
  return `Join ${leagueName} on MLLB with code ${code}`;
}

/**
 * Friendly text for a failed invite creation: the open-invite limit (22023) says what to change;
 * everything else follows `adminErrorMessage` (not allowed, gone, then the fallback).
 */
export function inviteErrorMessage(error: unknown, fallback: string): string {
  const e = error as { code?: unknown; message?: unknown } | null | undefined;
  const message = e && typeof e.message === 'string' ? e.message : '';
  if (e && e.code === '22023' && message.startsWith('you may have at most')) {
    return `You can have at most ${MAX_OPEN_INVITES} open invites. Revoke one you no longer need first.`;
  }
  return adminErrorMessage(error, fallback);
}

/** revoke_invite: the invite's creator, or an owner of the league (a super admin counts as one). */
export function canRevokeInvite(caller: Caller, invite: Pick<InviteRow, 'created_by'>): boolean {
  if (invite.created_by !== null && invite.created_by === caller.userId) return true;
  return caller.isSuperAdmin || caller.league.role === 'owner';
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
