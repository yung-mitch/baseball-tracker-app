import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useSession } from '@/lib/auth';
import { useLeague } from '@/lib/league-context';
import {
  createLeagueInOrganization,
  createOrganization,
  createOrganizationWithLeague,
  orgAccountKey,
  orgInvitesKey,
  orgMembersKey,
  useChangeOrgMember,
  useCreateOrgInvite,
  useOrganizationAccount,
  useOrganizationMembers,
  useOrgInvites,
  useRevokeOrgInvite,
  useUpdateOrganizationAccount,
} from '@/lib/organization-api';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));

const from = supabase.from as jest.Mock;
const rpc = supabase.rpc as jest.Mock;
const refresh = jest.fn();

type Result = { data: unknown; error: { message: string; code?: string } | null };
type Chain = Record<'select' | 'eq' | 'order' | 'update', jest.Mock> & {
  maybeSingle: jest.Mock;
} & PromiseLike<Result>;

function chain(result: Result): Chain {
  const then: PromiseLike<Result>['then'] = (onFulfilled, onRejected) =>
    Promise.resolve(result).then(onFulfilled, onRejected);
  const c = { then } as unknown as Chain;
  for (const m of ['select', 'eq', 'order', 'update'] as const) c[m] = jest.fn(() => c);
  c.maybeSingle = jest.fn(async () => result);
  return c;
}

let queryClient: QueryClient;
function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  jest.resetAllMocks();
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
  refresh.mockResolvedValue(undefined);
  (useLeague as jest.Mock).mockReturnValue({
    activeLeague: { id: 'L1' },
    activeOrganization: { id: 'O1', name: 'Org', role: 'owner' },
    refresh,
  });
  (useSession as jest.Mock).mockReturnValue({ session: { user: { id: 'me' } } });
});

afterEach(() => queryClient.clear());

async function flush() {
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

async function run<T>(fn: () => Promise<T>): Promise<T> {
  let out!: T;
  await act(async () => {
    out = await fn();
  });
  await flush();
  return out;
}

async function runError(fn: () => Promise<unknown>): Promise<unknown> {
  let caught: unknown;
  await act(async () => {
    try {
      await fn();
    } catch (e) {
      caught = e;
    }
  });
  await flush();
  return caught;
}

it('puts the organization id second in its keys', () => {
  expect(orgMembersKey('O1')).toEqual(['org-members', 'O1']);
  expect(orgInvitesKey('O1')).toEqual(['org-invites', 'O1']);
  expect(orgAccountKey('O1')).toEqual(['org-account', 'O1']);
});

describe('creating', () => {
  it('creates an organization and returns its id', async () => {
    rpc.mockResolvedValue({ data: 'O9', error: null });
    await expect(createOrganization('  Sunday Org ')).resolves.toBe('O9');
    expect(rpc).toHaveBeenCalledWith('create_organization', { p_name: 'Sunday Org' });

    rpc.mockResolvedValueOnce({ data: { id: 'O9' }, error: null });
    await expect(createOrganization('A')).rejects.toThrow('Unexpected response from the server.');
    rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'organization name is required' } });
    await expect(createOrganization('')).rejects.toMatchObject({ code: '22023' });
  });

  it('creates an organization and its first league in one call (onboarding)', async () => {
    rpc.mockResolvedValue({ data: { organization_id: 'O1', league_id: 'L9' }, error: null });

    await expect(
      createOrganizationWithLeague({
        organizationName: ' Sunday Org ',
        leagueName: ' Sunday League ',
        timezone: 'America/Chicago',
      })
    ).resolves.toEqual({ organizationId: 'O1', leagueId: 'L9' });

    expect(rpc).toHaveBeenCalledWith('create_organization_with_league', {
      p_org_name: 'Sunday Org',
      p_league_name: 'Sunday League',
      p_timezone: 'America/Chicago',
    });

    rpc.mockResolvedValueOnce({ data: 'L9', error: null });
    await expect(
      createOrganizationWithLeague({ organizationName: 'A', leagueName: 'B', timezone: 'X' })
    ).rejects.toThrow('Unexpected response from the server.');
    rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'unknown timezone: X' } });
    await expect(
      createOrganizationWithLeague({ organizationName: 'A', leagueName: 'B', timezone: 'X' })
    ).rejects.toMatchObject({ code: '22023' });
  });

  it('adds a league to an organization', async () => {
    rpc.mockResolvedValue({ data: 'L7', error: null });
    await expect(
      createLeagueInOrganization({ organizationId: 'O1', name: ' Minors ', timezone: 'America/Denver' })
    ).resolves.toBe('L7');
    expect(rpc).toHaveBeenCalledWith('create_league', {
      p_organization: 'O1',
      p_name: 'Minors',
      p_timezone: 'America/Denver',
    });

    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'only owners' } });
    await expect(
      createLeagueInOrganization({ organizationId: 'O1', name: 'A', timezone: 'X' })
    ).rejects.toMatchObject({ code: '42501' });
  });
});

describe('members', () => {
  it("lists the active organization's members under its organization key", async () => {
    const rows = [{ user_id: 'u1', display_name: 'Ann', email: null, role: 'owner' }];
    rpc.mockResolvedValue({ data: rows, error: null });

    const { result } = await renderHook(() => useOrganizationMembers(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.data).toEqual(rows));
    expect(rpc).toHaveBeenCalledWith('organization_members', { p_org: 'O1' });
    expect(queryClient.getQueryData(['org-members', 'O1'])).toEqual(rows);
  });

  it('stays idle without an active organization', async () => {
    (useLeague as jest.Mock).mockReturnValue({ activeLeague: null, activeOrganization: null, refresh });
    const { result } = await renderHook(() => useOrganizationMembers(), { wrapper: Wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    [
      { kind: 'role', userId: 'u', role: 'admin' } as const,
      'set_organization_role',
      { p_org: 'O1', p_user: 'u', p_role: 'admin' },
    ],
    [
      { kind: 'remove', userId: 'u' } as const,
      'remove_organization_member',
      { p_org: 'O1', p_user: 'u' },
    ],
  ])('calls the right RPC for %j and refreshes the lists', async (change, fn, args) => {
    rpc.mockResolvedValue({ data: null, error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useChangeOrgMember(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync(change));

    expect(rpc).toHaveBeenCalledWith(fn, args);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['org-members', 'O1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['org-invites', 'O1'] });
    // Organization roles show as inherited rows in the leagues' member lists.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['members'] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes the memberships when the change is to the caller', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const { result } = await renderHook(() => useChangeOrgMember(), { wrapper: Wrapper });
    await run(() => result.current.mutateAsync({ kind: 'remove', userId: 'me' }));
    expect(refresh).toHaveBeenCalled();
  });

  it('rethrows the last-owner refusal with its code, and resyncs', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '55000', message: 'last owner: an organization must keep at least one owner' },
    });
    const { result } = await renderHook(() => useChangeOrgMember(), { wrapper: Wrapper });

    expect(
      await runError(() => result.current.mutateAsync({ kind: 'role', userId: 'u', role: 'viewer' }))
    ).toMatchObject({ code: '55000' });
    expect(refresh).toHaveBeenCalled();
  });

  it('refuses without an active organization, before calling the server', async () => {
    (useLeague as jest.Mock).mockReturnValue({ activeLeague: null, activeOrganization: null, refresh });
    const { result } = await renderHook(() => useChangeOrgMember(), { wrapper: Wrapper });
    const error = await runError(() => result.current.mutateAsync({ kind: 'remove', userId: 'u' }));
    expect((error as Error).message).toMatch(/not in an organization/);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('organization invites', () => {
  it('lists the organization-scoped invites', async () => {
    const c = chain({ data: [{ id: 'i1' }], error: null });
    from.mockReturnValue(c);

    const { result } = await renderHook(() => useOrgInvites(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.data).toEqual([{ id: 'i1' }]));
    expect(from).toHaveBeenCalledWith('v_invites');
    expect(c.eq).toHaveBeenCalledWith('organization_id', 'O1');
    expect(c.order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('creates an organization invite with p_scope_org and returns the code', async () => {
    rpc.mockResolvedValue({ data: [{ id: 'i1', code: 'ABCD2345' }], error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useCreateOrgInvite(), { wrapper: Wrapper });

    const out = await run(() =>
      result.current.mutateAsync({ role: 'admin', maxUses: 3, expiresIn: '7 days' })
    );

    expect(out).toEqual({ id: 'i1', code: 'ABCD2345' });
    expect(rpc).toHaveBeenCalledWith('create_invite', {
      p_scope_org: 'O1',
      p_role: 'admin',
      p_max_uses: 3,
      p_expires_in: '7 days',
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['org-invites', 'O1'] });
  });

  it('rethrows a refusal and refetches the list anyway', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'not allowed' } });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useCreateOrgInvite(), { wrapper: Wrapper });

    expect(
      await runError(() => result.current.mutateAsync({ role: 'owner', maxUses: 1, expiresIn: '1 days' }))
    ).toMatchObject({ code: '42501' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['org-invites', 'O1'] });
  });

  it('revokes an invite and refetches the organization list', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useRevokeOrgInvite(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync('i1'));

    expect(rpc).toHaveBeenCalledWith('revoke_invite', { p_invite: 'i1' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['org-invites', 'O1'] });
  });
});

describe('account and billing', () => {
  it('reads the organization account', async () => {
    const c = chain({
      data: { billing_contact_name: 'Pat', billing_email: null, notes: null, plan: 'free', status: 'active' },
      error: null,
    });
    from.mockReturnValue(c);

    const { result } = await renderHook(() => useOrganizationAccount(), { wrapper: Wrapper });

    await waitFor(() =>
      expect(result.current.data).toEqual({
        contactName: 'Pat',
        email: null,
        notes: null,
        plan: 'free',
        status: 'active',
      })
    );
    expect(from).toHaveBeenCalledWith('organization_accounts');
    expect(c.eq).toHaveBeenCalledWith('organization_id', 'O1');
  });

  it('is never requested for someone who may not read it', async () => {
    const { result } = await renderHook(() => useOrganizationAccount({ enabled: false }), { wrapper: Wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(from).not.toHaveBeenCalled();
  });

  it('reports a hidden row as not found', async () => {
    from.mockReturnValue(chain({ data: null, error: null }));
    const { result } = await renderHook(() => useOrganizationAccount(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ code: 'P0002' });
  });

  it('saves the billing fields and refetches the account', async () => {
    const c = chain({ data: [{ organization_id: 'O1' }], error: null });
    from.mockReturnValue(c);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useUpdateOrganizationAccount(), { wrapper: Wrapper });

    const values = { billing_contact_name: 'Pat', billing_email: null, notes: null };
    await run(() => result.current.mutateAsync(values));

    expect(c.update).toHaveBeenCalledWith(values);
    expect(c.eq).toHaveBeenCalledWith('organization_id', 'O1');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['org-account', 'O1'] });
  });

  it('turns an update that matched no row into 42501', async () => {
    from.mockReturnValue(chain({ data: [], error: null }));
    const { result } = await renderHook(() => useUpdateOrganizationAccount(), { wrapper: Wrapper });
    const error = await runError(() =>
      result.current.mutateAsync({ billing_contact_name: null, billing_email: null, notes: null })
    );
    expect(error).toMatchObject({ code: '42501' });
  });
});
