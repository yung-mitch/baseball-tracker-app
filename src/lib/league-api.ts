import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useSession } from '@/lib/auth';
import { FriendlyError } from '@/lib/friendly-error';
import type { InviteRow } from '@/lib/invites';
import { useLeague } from '@/lib/league-context';
import {
  parseRedeemResult,
  validateLeagueSettings,
  type RedeemResult,
} from '@/lib/league-onboarding';
import type { AccountValues } from '@/lib/league-settings';
import type { LeagueMember, LeagueRole, TeamRole } from '@/lib/memberships';
import { NO_LEAGUE_MESSAGE } from '@/lib/season';
import { supabase } from '@/lib/supabase';

/** Creates a league (the caller becomes its commissioner) and returns its id. */
export async function createLeague(name: string, timezone: string): Promise<string> {
  const { data, error } = await supabase.rpc('create_league', {
    p_name: name.trim(),
    p_timezone: timezone,
  });
  if (error) throw error;
  if (typeof data !== 'string') throw new Error('Unexpected response from the server.');
  return data;
}

/** Redeems an invite code. The server matches codes case-insensitively and trims them. */
export async function redeemInvite(code: string): Promise<RedeemResult> {
  const { data, error } = await supabase.rpc('redeem_invite', { p_code: code });
  if (error) throw error;
  return parseRedeemResult(data);
}

// ---------------------------------------------------------------------------
// Settings: profile, members, invites, account, league details.
// League data is keyed `[kind, leagueId]`, so switching league drops it (league-context).
// ---------------------------------------------------------------------------

export const membersKey = (leagueId: string) => ['members', leagueId] as const;
export const invitesKey = (leagueId: string) => ['invites', leagueId] as const;
export const accountKey = (leagueId: string) => ['account', leagueId] as const;
/** The league row itself: name and time zone. */
export const leagueKey = (leagueId: string) => ['league', leagueId] as const;
/** The signed-in user's own profile; not league data. */
export const profileKey = (userId: string) => ['profile', userId] as const;

function useActiveLeagueId(): string | null {
  return useLeague().activeLeague?.id ?? null;
}

function requireLeague(leagueId: string | null): string {
  if (!leagueId) throw new FriendlyError(NO_LEAGUE_MESSAGE);
  return leagueId;
}

export type MyProfile = { displayName: string | null };

/** The signed-in user's profile. Idle while signed out. */
export function useMyProfile() {
  const userId = useSession().session?.user.id ?? null;
  return useQuery({
    queryKey: profileKey(userId ?? ''),
    enabled: userId !== null,
    queryFn: async (): Promise<MyProfile> => {
      const { data, error } = await supabase
        .from('profiles')
        .select('display_name')
        .eq('id', userId ?? '')
        .maybeSingle();
      if (error) throw error;
      return { displayName: data?.display_name ?? null };
    },
  });
}

/** Renames the signed-in user (update_my_profile trims and checks 1-60 characters). */
export function useUpdateMyProfile() {
  const queryClient = useQueryClient();
  const userId = useSession().session?.user.id ?? null;
  return useMutation({
    mutationFn: async (displayName: string) => {
      const { error } = await supabase.rpc('update_my_profile', {
        p_display_name: displayName.trim(),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: profileKey(userId ?? '') }),
        // Display names show up in every league's member list.
        queryClient.invalidateQueries({ queryKey: ['members'] }),
      ]);
    },
  });
}

/** The active league's members (`league_members`; emails only for league staff). */
export function useLeagueMembers() {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: membersKey(leagueId ?? ''),
    enabled: leagueId !== null,
    queryFn: async (): Promise<LeagueMember[]> => {
      const { data, error } = await supabase.rpc('league_members', { p_league: leagueId ?? '' });
      if (error) throw error;
      // The generated row type marks nullable columns non-null; see LeagueMember.
      return (data ?? []) as unknown as LeagueMember[];
    },
  });
}

export type MemberChange =
  | { kind: 'league-role'; userId: string; role: LeagueRole }
  | { kind: 'remove-league'; userId: string }
  | { kind: 'team-role'; teamId: string; userId: string; role: TeamRole }
  | { kind: 'remove-team'; teamId: string; userId: string };

async function applyMemberChange(leagueId: string, change: MemberChange): Promise<void> {
  const { error } =
    change.kind === 'league-role'
      ? await supabase.rpc('set_league_role', {
          p_league: leagueId,
          p_user: change.userId,
          p_role: change.role,
        })
      : change.kind === 'remove-league'
        ? await supabase.rpc('remove_league_member', { p_league: leagueId, p_user: change.userId })
        : change.kind === 'team-role'
          ? await supabase.rpc('set_team_role', {
              p_team: change.teamId,
              p_user: change.userId,
              p_role: change.role,
            })
          : await supabase.rpc('remove_team_member', { p_team: change.teamId, p_user: change.userId });
  if (error) throw error;
}

/**
 * Changes or removes a member's league or team role in the active league. Whether it worked or
 * not, refetches the member and invite lists (which invites are visible follows the caller's
 * roles): a refused change (42501, P0002) usually means the lists were stale. The caller's own
 * memberships are refetched after a change to themselves, and after any failure, since a
 * refusal can mean someone else changed the caller's roles.
 */
export function useChangeMember() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  const { refresh } = useLeague();
  const userId = useSession().session?.user.id ?? null;
  return useMutation({
    mutationFn: (change: MemberChange) => applyMemberChange(requireLeague(leagueId), change),
    onSettled: async (_data, error, change) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: membersKey(leagueId ?? '') }),
        queryClient.invalidateQueries({ queryKey: invitesKey(leagueId ?? '') }),
      ]);
      if (error || change.userId === userId) {
        // A failed refetch shows up as the memberships error; it must not fail this change.
        await refresh().catch(() => undefined);
      }
    },
  });
}

const INVITE_COLUMNS =
  'id, league_id, code, role, team_id, team_name, created_by, created_by_name, expires_at, max_uses, use_count, revoked_at, created_at';

/** Invites in the active league the caller may see (their own, and ones they could issue). */
export function useInvites() {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: invitesKey(leagueId ?? ''),
    enabled: leagueId !== null,
    queryFn: async (): Promise<InviteRow[]> => {
      const { data, error } = await supabase
        .from('v_invites')
        .select(INVITE_COLUMNS)
        .eq('league_id', leagueId ?? '')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as InviteRow[];
    },
  });
}

export type NewInvite = {
  /** null for a league invite. */
  teamId: string | null;
  role: LeagueRole | TeamRole;
  maxUses: number;
  /** A Postgres interval, e.g. "7 days". */
  expiresIn: string;
};

/** Creates an invite in the active league and returns its id and code. */
export function useCreateInvite() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async (input: NewInvite): Promise<{ id: string; code: string }> => {
      const { data, error } = await supabase.rpc('create_invite', {
        p_league: requireLeague(leagueId),
        p_role: input.role,
        ...(input.teamId ? { p_team: input.teamId } : {}),
        p_max_uses: input.maxUses,
        p_expires_in: input.expiresIn,
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : null;
      if (!row) throw new Error('Unexpected response from the server.');
      return { id: row.id, code: row.code };
    },
    // Also after a failure: a refused invite change usually means the list was stale.
    onSettled: () => queryClient.invalidateQueries({ queryKey: invitesKey(leagueId ?? '') }),
  });
}

export function useRevokeInvite() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async (inviteId: string) => {
      const { error } = await supabase.rpc('revoke_invite', { p_invite: inviteId });
      if (error) throw error;
    },
    // Also after a failure: a refused invite change usually means the list was stale.
    onSettled: () => queryClient.invalidateQueries({ queryKey: invitesKey(leagueId ?? '') }),
  });
}

export type LeagueDetails = { id: string; name: string; timezone: string };

/**
 * The active league's own row: its name and time zone (which `my_memberships` does not
 * carry). Idle while there is no active league.
 */
export function useLeagueDetails() {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: leagueKey(leagueId ?? ''),
    enabled: leagueId !== null,
    queryFn: async (): Promise<LeagueDetails> => {
      const { data, error } = await supabase
        .from('leagues')
        .select('id, name, timezone')
        .eq('id', leagueId ?? '')
        .maybeSingle();
      if (error) throw error;
      // RLS hides the row from someone who is no longer a member.
      if (!data) throw Object.assign(new Error('Could not load the league.'), { code: 'P0002' });
      return data;
    },
  });
}

/**
 * Renames the active league and sets its time zone (league staff; RLS `leagues_update`).
 * Refuses an invalid name, or a changed zone that is invalid (22023, with `validateLeagueSettings`'
 * text), before writing; the saved zone is read from the cached league row. `leagues_settings_guard`
 * checks the same on the server. Afterwards the league row and the memberships (league card,
 * switcher) are refetched.
 */
export function useUpdateLeague() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  const { refresh } = useLeague();
  return useMutation({
    mutationFn: async ({ name, timezone }: { name: string; timezone: string }) => {
      const saved = queryClient.getQueryData<LeagueDetails>(leagueKey(leagueId ?? ''));
      const invalid = validateLeagueSettings({ name, timezone }, saved?.timezone ?? null);
      if (invalid) throw Object.assign(new FriendlyError(invalid), { code: '22023' });
      const { data, error } = await supabase
        .from('leagues')
        .update({ name: name.trim(), timezone })
        .eq('id', requireLeague(leagueId))
        .select('id');
      if (error) throw error;
      // RLS hides the row from non-staff, so the update matches nothing.
      if (!data || data.length === 0) {
        throw Object.assign(new Error('Not allowed to edit this league.'), { code: '42501' });
      }
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: leagueKey(leagueId ?? '') }),
        // The save worked; a failed memberships refetch shows up as the memberships error.
        refresh().catch(() => undefined),
      ]);
    },
  });
}

export type LeagueAccount = AccountValues & { plan: string; status: string };

/**
 * The active league's account row. Only a commissioner or super admin can read it (RLS), so
 * pass `enabled: false` for anyone else.
 */
export function useLeagueAccount({ enabled }: { enabled: boolean }) {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: accountKey(leagueId ?? ''),
    enabled: enabled && leagueId !== null,
    queryFn: async (): Promise<LeagueAccount | null> => {
      const { data, error } = await supabase
        .from('league_accounts')
        .select('plan, status, billing_contact_name, billing_email, notes')
        .eq('league_id', leagueId ?? '')
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

/** Saves the billing contact fields. Plan and status are super admin only and never sent. */
export function useUpdateLeagueAccount() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async (values: AccountValues) => {
      const { data, error } = await supabase
        .from('league_accounts')
        .update(values)
        .eq('league_id', requireLeague(leagueId))
        .select('league_id');
      if (error) throw error;
      // RLS hides the row from non-commissioners, so the update matches nothing.
      if (!data || data.length === 0) {
        throw Object.assign(new Error('Not allowed to edit this account.'), { code: '42501' });
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountKey(leagueId ?? '') }),
  });
}
