import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useSession } from '@/lib/auth';
import {
  invitesKey,
  leagueKey,
  membersKey,
  profileKey,
  useChangeMember,
  useCreateInvite,
  useCreateLeague,
  useInvites,
  useLeagueDetails,
  useLeagueMembers,
  useMyProfile,
  useRevokeInvite,
  useSetMyTeam,
  useUpdateLeague,
  useUpdateMyProfile,
} from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { LEAGUE_RELOAD_FAILED_MESSAGE, UNKNOWN_TIMEZONE_MESSAGE } from '@/lib/league-onboarding';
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
    // gcTime Infinity everywhere: a mutation's default 5-minute cache timer would keep the Jest
    // worker alive after the file finishes ("worker process has failed to exit gracefully").
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
  refresh.mockResolvedValue(undefined);
  (useLeague as jest.Mock).mockReturnValue({ activeLeague: { id: 'L1' }, refresh });
  (useSession as jest.Mock).mockReturnValue({ session: { user: { id: 'me' } } });
});

afterEach(() => queryClient.clear());

/** Lets React Query's batched (setTimeout 0) observer notifications land inside act. */
async function flush() {
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

/** Runs a mutation inside act and returns its result. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  let out!: T;
  await act(async () => {
    out = await fn();
  });
  await flush();
  return out;
}

/** Runs a mutation inside act and returns what it threw. */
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

it('uses league-prefixed keys', () => {
  expect(membersKey('L1')).toEqual(['members', 'L1']);
  expect(invitesKey('L1')).toEqual(['invites', 'L1']);
  expect(profileKey('u')).toEqual(['profile', 'u']);
});

describe('profile', () => {
  it('reads the display name of the signed-in user', async () => {
    const c = chain({ data: { display_name: 'Ann' }, error: null });
    from.mockReturnValue(c);

    const { result } = await renderHook(() => useMyProfile(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.data).toEqual({ displayName: 'Ann' }));
    expect(from).toHaveBeenCalledWith('profiles');
    expect(c.eq).toHaveBeenCalledWith('id', 'me');
  });

  it('renames through update_my_profile and refetches profile and members', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useUpdateMyProfile(), { wrapper: Wrapper });
    await run(() => result.current.mutateAsync('  Ann B '));

    expect(rpc).toHaveBeenCalledWith('update_my_profile', { p_display_name: 'Ann B' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['profile', 'me'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['members'] });
  });
});

describe('members', () => {
  it('calls league_members for the active league', async () => {
    const rows = [
      { user_id: 'u', display_name: null, email: null, role: 'viewer', my_team_id: null, is_original_owner: false },
    ];
    rpc.mockResolvedValue({ data: rows, error: null });

    const { result } = await renderHook(() => useLeagueMembers(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.data).toEqual(rows));
    expect(rpc).toHaveBeenCalledWith('league_members', { p_league: 'L1' });
  });

  it.each([
    [{ kind: 'league-role', userId: 'u', role: 'viewer' }, 'set_league_role', { p_league: 'L1', p_user: 'u', p_role: 'viewer' }],
    [{ kind: 'remove-league', userId: 'u' }, 'remove_league_member', { p_league: 'L1', p_user: 'u' }],
  ] as const)('applies %o with the right RPC', async (change, fn, args) => {
    rpc.mockResolvedValue({ data: null, error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useChangeMember(), { wrapper: Wrapper });
    await run(() => result.current.mutateAsync(change));

    expect(rpc).toHaveBeenCalledWith(fn, args);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['members', 'L1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['invites', 'L1'] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes memberships when the change is to the caller', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const { result } = await renderHook(() => useChangeMember(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync({ kind: 'remove-league', userId: 'me' }));

    expect(refresh).toHaveBeenCalled();
  });

  it('rethrows the RPC error with its code', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '55000', message: "original owner: the league's creator cannot be demoted, removed or leave" } });
    const { result } = await renderHook(() => useChangeMember(), { wrapper: Wrapper });

    expect(
      await runError(() => result.current.mutateAsync({ kind: 'league-role', userId: 'u', role: 'viewer' }))
    ).toMatchObject({ code: '55000' });
  });

  it('resyncs the lists and the memberships after a refused change', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'denied' } });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useChangeMember(), { wrapper: Wrapper });

    expect(
      await runError(() => result.current.mutateAsync({ kind: 'remove-league', userId: 'u' }))
    ).toMatchObject({ code: '42501' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['members', 'L1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['invites', 'L1'] });
    expect(refresh).toHaveBeenCalled();
  });

  it('still succeeds when refreshing the memberships afterwards fails', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    refresh.mockRejectedValue(new Error('offline'));
    const { result } = await renderHook(() => useChangeMember(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync({ kind: 'remove-league', userId: 'me' }));

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(result.current.isSuccess).toBe(true);
  });
});

describe('invites', () => {
  it('lists the league invites newest first', async () => {
    const c = chain({ data: [], error: null });
    from.mockReturnValue(c);

    const { result } = await renderHook(() => useInvites(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(from).toHaveBeenCalledWith('v_invites');
    expect(c.eq).toHaveBeenCalledWith('league_id', 'L1');
    expect(c.order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('creates an invite with the role, uses and expiry, and no team', async () => {
    rpc.mockResolvedValue({ data: [{ id: 'i1', code: 'ABCD2345' }], error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useCreateInvite(), { wrapper: Wrapper });

    expect(
      await run(() => result.current.mutateAsync({ role: 'scorer', maxUses: 3, expiresIn: '7 days' }))
    ).toEqual({ id: 'i1', code: 'ABCD2345' });
    expect(rpc).toHaveBeenLastCalledWith('create_invite', {
      p_league: 'L1',
      p_role: 'scorer',
      p_max_uses: 3,
      p_expires_in: '7 days',
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['invites', 'L1'] });
  });

  it('refetches the list even when the invite is refused', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'not allowed to create a owner invite here' } });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useCreateInvite(), { wrapper: Wrapper });

    expect(
      await runError(() => result.current.mutateAsync({ role: 'owner', maxUses: 1, expiresIn: '1 days' }))
    ).toMatchObject({ code: '42501' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['invites', 'L1'] });
  });

  it('revokes and refetches', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useRevokeInvite(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync('i1'));

    expect(rpc).toHaveBeenCalledWith('revoke_invite', { p_invite: 'i1' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['invites', 'L1'] });
  });
});

describe('league details', () => {
  it('reads the name and time zone of the active league under its league key', async () => {
    const row = { id: 'L1', name: 'Sunday League', timezone: 'America/Chicago' };
    const c = chain({ data: row, error: null });
    from.mockReturnValue(c);

    const { result } = await renderHook(() => useLeagueDetails(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.data).toEqual(row));
    expect(leagueKey('L1')).toEqual(['league', 'L1']);
    expect(queryClient.getQueryData(['league', 'L1'])).toEqual(row);
    expect(from).toHaveBeenCalledWith('leagues');
    expect(c.select).toHaveBeenCalledWith('id, name, timezone');
    expect(c.eq).toHaveBeenCalledWith('id', 'L1');
  });

  it('stays idle without an active league', async () => {
    (useLeague as jest.Mock).mockReturnValue({ activeLeague: null, refresh });
    const { result } = await renderHook(() => useLeagueDetails(), { wrapper: Wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(from).not.toHaveBeenCalled();
  });

  it('saves the trimmed name and time zone, then refetches the league and the memberships', async () => {
    const c = chain({ data: [{ id: 'L1' }], error: null });
    from.mockReturnValue(c);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useUpdateLeague(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync({ name: '  Monday League ', timezone: 'America/Denver' }));

    expect(from).toHaveBeenCalledWith('leagues');
    expect(c.update).toHaveBeenCalledWith({ name: 'Monday League', timezone: 'America/Denver' });
    expect(c.eq).toHaveBeenCalledWith('id', 'L1');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['league', 'L1'] });
    expect(refresh).toHaveBeenCalled();
  });

  it('still succeeds when refreshing the memberships afterwards fails', async () => {
    from.mockReturnValue(chain({ data: [{ id: 'L1' }], error: null }));
    refresh.mockRejectedValue(new Error('offline'));
    const { result } = await renderHook(() => useUpdateLeague(), { wrapper: Wrapper });

    expect(
      await runError(() => result.current.mutateAsync({ name: 'X', timezone: 'America/Denver' }))
    ).toBeUndefined();
  });

  it.each([
    ['a blank name', { name: '  ', timezone: 'America/Denver' }, 'Enter a league name.'],
    ['a POSIX offset', { name: 'X', timezone: '+05:00' }, UNKNOWN_TIMEZONE_MESSAGE],
    ['a lower-case zone', { name: 'X', timezone: 'america/denver' }, UNKNOWN_TIMEZONE_MESSAGE],
  ])('refuses %s before writing', async (_case, input, message) => {
    const { result } = await renderHook(() => useUpdateLeague(), { wrapper: Wrapper });

    expect(await runError(() => result.current.mutateAsync(input))).toMatchObject({
      code: '22023',
      message,
    });
    expect(from).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('does not re-check the saved zone when only the name changes', async () => {
    // A league stored with a zone the app would refuse can still be renamed.
    queryClient.setQueryData(['league', 'L1'], { id: 'L1', name: 'Old', timezone: 'Legacy/Zone' });
    const c = chain({ data: [{ id: 'L1' }], error: null });
    from.mockReturnValue(c);
    const { result } = await renderHook(() => useUpdateLeague(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync({ name: 'New', timezone: 'Legacy/Zone' }));

    expect(c.update).toHaveBeenCalledWith({ name: 'New', timezone: 'Legacy/Zone' });
  });

  it('accepts a current IANA name that Intl reports under an older alias', async () => {
    const c = chain({ data: [{ id: 'L1' }], error: null });
    from.mockReturnValue(c);
    const { result } = await renderHook(() => useUpdateLeague(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync({ name: 'Mumbai', timezone: 'Asia/Kolkata' }));

    expect(c.update).toHaveBeenCalledWith({ name: 'Mumbai', timezone: 'Asia/Kolkata' });
  });

  it('reports a row hidden by RLS as not allowed', async () => {
    from.mockReturnValue(chain({ data: [], error: null }));
    const { result } = await renderHook(() => useUpdateLeague(), { wrapper: Wrapper });

    expect(
      await runError(() => result.current.mutateAsync({ name: 'X', timezone: 'America/Denver' }))
    ).toMatchObject({ code: '42501' });
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('default team', () => {
  it('sets it with set_my_team and refreshes the memberships', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const { result } = await renderHook(() => useSetMyTeam(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync('t1'));

    expect(rpc).toHaveBeenCalledWith('set_my_team', { p_league: 'L1', p_team: 't1' });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('clears it with null', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const { result } = await renderHook(() => useSetMyTeam(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync(null));

    expect(rpc).toHaveBeenCalledWith('set_my_team', { p_league: 'L1', p_team: null });
  });

  it('rethrows a refusal (22023 for a team that is not live) and resyncs', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'team x is not a team in league L1' } });
    const { result } = await renderHook(() => useSetMyTeam(), { wrapper: Wrapper });

    expect(await runError(() => result.current.mutateAsync('x'))).toMatchObject({ code: '22023' });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('still succeeds when refreshing the memberships fails', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    refresh.mockRejectedValue(new Error('offline'));
    const { result } = await renderHook(() => useSetMyTeam(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync('t1'));

    expect(result.current.isSuccess).toBe(true);
  });
});

describe('create league', () => {
  it('creates with create_league (trimmed name), refreshes, and resolves to the new id', async () => {
    rpc.mockResolvedValue({ data: 'new-league', error: null });
    const { result } = await renderHook(() => useCreateLeague(), { wrapper: Wrapper });

    expect(
      await run(() => result.current.mutateAsync({ name: '  Hawks  ', timezone: 'America/Chicago' }))
    ).toBe('new-league');
    expect(rpc).toHaveBeenCalledWith('create_league', { p_name: 'Hawks', p_timezone: 'America/Chicago' });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('checks the name and zone before calling the server', async () => {
    const { result } = await renderHook(() => useCreateLeague(), { wrapper: Wrapper });

    const error = await runError(() => result.current.mutateAsync({ name: '  ', timezone: 'America/Chicago' }));

    expect((error as Error).message).toBe('Enter a league name.');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('says so when the league was made but the memberships could not be reloaded', async () => {
    rpc.mockResolvedValue({ data: 'new-league', error: null });
    refresh.mockRejectedValue(new Error('offline'));
    const { result } = await renderHook(() => useCreateLeague(), { wrapper: Wrapper });

    const error = await runError(() => result.current.mutateAsync({ name: 'Hawks', timezone: 'America/Chicago' }));

    expect((error as Error).message).toBe(LEAGUE_RELOAD_FAILED_MESSAGE);
  });
});
