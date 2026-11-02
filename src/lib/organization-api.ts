import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useSession } from '@/lib/auth';
import { FriendlyError } from '@/lib/friendly-error';
import type { InviteRow } from '@/lib/invites';
import { useLeague } from '@/lib/league-context';
import type { AccountValues } from '@/lib/league-settings';
import type { OrgRole, OrganizationMember } from '@/lib/memberships';
import { supabase } from '@/lib/supabase';

/*
 * Organization data is keyed `[kind, organizationId]` (the id second, like league data), so
 * switching organization drops it (league-context). Creating things is plain async functions, as
 * in league-api: the forms own the sequence "create, reload memberships, make it active".
 */

export const orgMembersKey = (orgId: string) => ['org-members', orgId] as const;
export const orgInvitesKey = (orgId: string) => ['org-invites', orgId] as const;
export const orgAccountKey = (orgId: string) => ['org-account', orgId] as const;

export const NO_ORGANIZATION_MESSAGE = "You're not in an organization yet.";

function useActiveOrganizationId(): string | null {
  return useLeague().activeOrganization?.id ?? null;
}

function requireOrganization(orgId: string | null): string {
  if (!orgId) throw new FriendlyError(NO_ORGANIZATION_MESSAGE);
  return orgId;
}

// ---------------------------------------------------------------------------
// Creating organizations and leagues
// ---------------------------------------------------------------------------

/** Creates an organization and returns its id. The caller becomes its owner (`create_organization`). */
export async function createOrganization(name: string): Promise<string> {
  const { data, error } = await supabase.rpc('create_organization', { p_name: name.trim() });
  if (error) throw error;
  if (typeof data !== 'string') throw new Error('Unexpected response from the server.');
  return data;
}

/**
 * Onboarding: one transaction creates an organization (the caller owns it) and its first league
 * (the caller commissions it).
 */
export async function createOrganizationWithLeague(input: {
  organizationName: string;
  leagueName: string;
  timezone: string;
}): Promise<{ organizationId: string; leagueId: string }> {
  const { data, error } = await supabase.rpc('create_organization_with_league', {
    p_org_name: input.organizationName.trim(),
    p_league_name: input.leagueName.trim(),
    p_timezone: input.timezone,
  });
  if (error) throw error;
  const value = data as { organization_id?: unknown; league_id?: unknown } | null;
  if (typeof value?.organization_id !== 'string' || typeof value.league_id !== 'string') {
    throw new Error('Unexpected response from the server.');
  }
  return { organizationId: value.organization_id, leagueId: value.league_id };
}

/** Adds a league to an organization (owners and admins only; `create_league`) and returns its id. */
export async function createLeagueInOrganization(input: {
  organizationId: string;
  name: string;
  timezone: string;
}): Promise<string> {
  const { data, error } = await supabase.rpc('create_league', {
    p_organization: input.organizationId,
    p_name: input.name.trim(),
    p_timezone: input.timezone,
  });
  if (error) throw error;
  if (typeof data !== 'string') throw new Error('Unexpected response from the server.');
  return data;
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

/** The active organization's members (`organization_members`; emails only for owners and admins). */
export function useOrganizationMembers() {
  const orgId = useActiveOrganizationId();
  return useQuery({
    queryKey: orgMembersKey(orgId ?? ''),
    enabled: orgId !== null,
    queryFn: async (): Promise<OrganizationMember[]> => {
      const { data, error } = await supabase.rpc('organization_members', { p_org: orgId ?? '' });
      if (error) throw error;
      // The generated row type marks nullable columns non-null; see OrganizationMember.
      return (data ?? []) as unknown as OrganizationMember[];
    },
  });
}

export type OrgMemberChange =
  | { kind: 'role'; userId: string; role: OrgRole }
  | { kind: 'remove'; userId: string };

/**
 * Changes or removes a member's role in the active organization (`set_organization_role`,
 * `remove_organization_member`: the G9 ladder and the last-owner guard are the database's).
 * Whether it worked or not, refetches the organization's member and invite lists and the leagues'
 * member lists (organization roles show up there as inherited rows). The caller's own memberships
 * are refetched after a change to themselves, and after any failure, since a refusal can mean
 * someone else changed the caller's roles.
 */
export function useChangeOrgMember() {
  const queryClient = useQueryClient();
  const orgId = useActiveOrganizationId();
  const { refresh } = useLeague();
  const userId = useSession().session?.user.id ?? null;
  return useMutation({
    mutationFn: async (change: OrgMemberChange) => {
      const org = requireOrganization(orgId);
      const { error } =
        change.kind === 'role'
          ? await supabase.rpc('set_organization_role', {
              p_org: org,
              p_user: change.userId,
              p_role: change.role,
            })
          : await supabase.rpc('remove_organization_member', { p_org: org, p_user: change.userId });
      if (error) throw error;
    },
    onSettled: async (_data, error, change) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: orgMembersKey(orgId ?? '') }),
        queryClient.invalidateQueries({ queryKey: orgInvitesKey(orgId ?? '') }),
        queryClient.invalidateQueries({ queryKey: ['members'] }),
        queryClient.invalidateQueries({ queryKey: ['invites'] }),
      ]);
      if (error || change.userId === userId) {
        // A failed refetch shows up as the memberships error; it must not fail this change.
        await refresh().catch(() => undefined);
      }
    },
  });
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

const ORG_INVITE_COLUMNS =
  'id, league_id, organization_id, code, role, team_id, team_name, created_by, created_by_name, expires_at, max_uses, use_count, revoked_at, created_at';

/** Organization-scoped invites in the active organization the caller may see (`v_invites`). */
export function useOrgInvites() {
  const orgId = useActiveOrganizationId();
  return useQuery({
    queryKey: orgInvitesKey(orgId ?? ''),
    enabled: orgId !== null,
    queryFn: async (): Promise<InviteRow[]> => {
      const { data, error } = await supabase
        .from('v_invites')
        .select(ORG_INVITE_COLUMNS)
        .eq('organization_id', orgId ?? '')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data as InviteRow[];
    },
  });
}

export type NewOrgInvite = {
  role: OrgRole;
  maxUses: number;
  /** A Postgres interval, e.g. "7 days". */
  expiresIn: string;
};

/** Creates an organization invite (`create_invite` with `p_scope_org`) and returns its id and code. */
export function useCreateOrgInvite() {
  const queryClient = useQueryClient();
  const orgId = useActiveOrganizationId();
  return useMutation({
    mutationFn: async (input: NewOrgInvite): Promise<{ id: string; code: string }> => {
      const { data, error } = await supabase.rpc('create_invite', {
        p_scope_org: requireOrganization(orgId),
        p_role: input.role,
        p_max_uses: input.maxUses,
        p_expires_in: input.expiresIn,
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : null;
      if (!row) throw new Error('Unexpected response from the server.');
      return { id: row.id, code: row.code };
    },
    // Also after a failure: a refused invite change usually means the list was stale.
    onSettled: () => queryClient.invalidateQueries({ queryKey: orgInvitesKey(orgId ?? '') }),
  });
}

export function useRevokeOrgInvite() {
  const queryClient = useQueryClient();
  const orgId = useActiveOrganizationId();
  return useMutation({
    mutationFn: async (inviteId: string) => {
      const { error } = await supabase.rpc('revoke_invite', { p_invite: inviteId });
      if (error) throw error;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: orgInvitesKey(orgId ?? '') }),
  });
}

// ---------------------------------------------------------------------------
// Account and billing (owners only)
// ---------------------------------------------------------------------------

export type OrganizationAccount = {
  contactName: string | null;
  email: string | null;
  notes: string | null;
  /** Read-only here: only a super admin changes the plan and status. */
  plan: string;
  status: string;
};

/**
 * The active organization's account row (RLS: owners and super admins only). Pass
 * `enabled: false` for someone who may not read it, so it is never requested.
 */
export function useOrganizationAccount({ enabled = true }: { enabled?: boolean } = {}) {
  const orgId = useActiveOrganizationId();
  return useQuery({
    queryKey: orgAccountKey(orgId ?? ''),
    enabled: enabled && orgId !== null,
    queryFn: async (): Promise<OrganizationAccount> => {
      const { data, error } = await supabase
        .from('organization_accounts')
        .select('billing_contact_name, billing_email, notes, plan, status')
        .eq('organization_id', orgId ?? '')
        .maybeSingle();
      if (error) throw error;
      // RLS hides the row from anyone who is not an owner.
      if (!data) throw Object.assign(new Error('Could not load the account.'), { code: 'P0002' });
      return {
        contactName: data.billing_contact_name,
        email: data.billing_email,
        notes: data.notes,
        plan: data.plan,
        status: data.status,
      };
    },
  });
}

/** Saves the billing contact, email and notes (owners; RLS `organization_accounts_update`). */
export function useUpdateOrganizationAccount() {
  const queryClient = useQueryClient();
  const orgId = useActiveOrganizationId();
  return useMutation({
    mutationFn: async (values: AccountValues) => {
      const { data, error } = await supabase
        .from('organization_accounts')
        .update(values)
        .eq('organization_id', requireOrganization(orgId))
        .select('organization_id');
      if (error) throw error;
      // RLS hides the row from non-owners, so the update matches nothing.
      if (!data || data.length === 0) {
        throw Object.assign(new Error('Not allowed to edit this account.'), { code: '42501' });
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orgAccountKey(orgId ?? '') }),
  });
}
