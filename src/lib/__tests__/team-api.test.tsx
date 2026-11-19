import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useLeague } from '@/lib/league-context';
import { supabase } from '@/lib/supabase';
import {
  teamStaffKey,
  useCreateNameOnlyTeam,
  useRemoveStaffMember,
  useSaveStaffMember,
  useTeamStaff,
  useUpdateTeam,
} from '@/lib/team-api';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/ids', () => ({ newId: () => 'new-id' }));

const from = supabase.from as jest.Mock;

type Result = { data: unknown; error: { message: string; code?: string } | null };
type Chain = Record<'select' | 'eq' | 'is' | 'order' | 'insert' | 'update', jest.Mock> &
  PromiseLike<Result>;

/** A query builder whose filters return itself; awaiting it gives `result`. */
function chain(result: Result): Chain {
  const then: PromiseLike<Result>['then'] = (onFulfilled, onRejected) =>
    Promise.resolve(result).then(onFulfilled, onRejected);
  const c = { then } as unknown as Chain;
  for (const m of ['select', 'eq', 'is', 'order', 'insert', 'update'] as const) c[m] = jest.fn(() => c);
  return c;
}

let queryClient: QueryClient;
function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  jest.resetAllMocks();
  queryClient = new QueryClient({
    // gcTime Infinity everywhere: no cache-removal timers left running after a test.
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });
  (useLeague as jest.Mock).mockReturnValue({ activeLeague: { id: 'L1' } });
});

afterEach(() => queryClient.clear());

async function run<T>(fn: () => Promise<T>): Promise<{ value?: T; error?: unknown }> {
  let out: { value?: T; error?: unknown } = {};
  await act(async () => {
    try {
      out = { value: await fn() };
    } catch (error) {
      out = { error };
    }
  });
  // React Query tells observers about the result on a zero-delay timer; let it fire inside act.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return out;
}

const TEAM = {
  name: ' Hawks ',
  shortName: '',
  abbreviation: 'haw',
  primaryColor: '#8b1e3f',
  secondaryColor: '',
};

it('keys the staff list by league id second, then team', () => {
  expect(teamStaffKey('L1', 't1')).toEqual(['team-staff', 'L1', 't1']);
});

describe('useUpdateTeam', () => {
  it('saves the checked values and refreshes the teams, games and game teams', async () => {
    const c = chain({ data: [{ id: 't1' }], error: null });
    from.mockReturnValueOnce(c);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useUpdateTeam(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ teamId: 't1', ...TEAM }));

    expect(out.error).toBeUndefined();
    expect(from).toHaveBeenCalledWith('teams');
    expect(c.update).toHaveBeenCalledWith({
      name: 'Hawks',
      short_name: null,
      abbreviation: 'HAW',
      primary_color: '#8B1E3F',
      secondary_color: null,
    });
    expect(c.eq).toHaveBeenCalledWith('id', 't1');
    expect(c.eq).toHaveBeenCalledWith('league_id', 'L1');
    // Teams, games and game teams, plus the eleven game-derived (totals, standings, stats) prefixes.
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(14));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-totals', 'L1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['standings', 'L1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['teams', 'L1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['games', 'L1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-teams'] });
  });

  it('refuses invalid input before writing', async () => {
    const { result } = await renderHook(() => useUpdateTeam(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ teamId: 't1', ...TEAM, primaryColor: '#12345' }));

    expect((out.error as Error).message).toMatch(/^Use a colour like/);
    expect((out.error as { code?: string }).code).toBeUndefined();
    expect(from).not.toHaveBeenCalled();
  });

  it('turns an update that matched no row into 42501', async () => {
    from.mockReturnValueOnce(chain({ data: [], error: null }));
    const { result } = await renderHook(() => useUpdateTeam(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ teamId: 't1', ...TEAM }));
    expect((out.error as { code?: string }).code).toBe('42501');
  });

  it('passes a database refusal on', async () => {
    from.mockReturnValueOnce(chain({ data: null, error: { code: '23514', message: 'check' } }));
    const { result } = await renderHook(() => useUpdateTeam(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ teamId: 't1', ...TEAM }));
    expect(out.error).toEqual({ code: '23514', message: 'check' });
  });
});

describe('useTeamStaff', () => {
  it("lists the team's live staff by name", async () => {
    const c = chain({
      data: [{ id: 's1', name: 'Coach Ruiz', title: 'Head Coach', email: null, phone: '555 0100' }],
      error: null,
    });
    from.mockReturnValueOnce(c);

    const { result } = await renderHook(() => useTeamStaff('t1'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([
      { id: 's1', name: 'Coach Ruiz', title: 'Head Coach', email: null, phone: '555 0100' },
    ]);
    expect(from).toHaveBeenCalledWith('team_staff');
    expect(c.eq).toHaveBeenCalledWith('team_id', 't1');
    expect(c.eq).toHaveBeenCalledWith('team.league_id', 'L1');
    expect(c.is).toHaveBeenCalledWith('deleted_at', null);
    expect(queryClient.getQueryData(['team-staff', 'L1', 't1'])).toEqual(result.current.data);
  });

  it('does not query without an active league', async () => {
    (useLeague as jest.Mock).mockReturnValue({ activeLeague: null });
    const { result } = await renderHook(() => useTeamStaff('t1'), { wrapper: Wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(from).not.toHaveBeenCalled();
  });
});

describe('useSaveStaffMember', () => {
  it('inserts a new member with a client id and refreshes the list', async () => {
    const c = chain({ data: null, error: null });
    from.mockReturnValueOnce(c);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useSaveStaffMember(), { wrapper: Wrapper });
    const out = await run(() =>
      result.current.mutateAsync({ teamId: 't1', name: ' Coach Ruiz ', title: '', email: '', phone: '' })
    );

    expect(out.error).toBeUndefined();
    expect(c.insert).toHaveBeenCalledWith({
      id: 'new-id',
      team_id: 't1',
      name: 'Coach Ruiz',
      title: null,
      email: null,
      phone: null,
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['team-staff', 'L1', 't1'] }));
  });

  it('updates an existing member', async () => {
    const c = chain({ data: [{ id: 's1' }], error: null });
    from.mockReturnValueOnce(c);
    const { result } = await renderHook(() => useSaveStaffMember(), { wrapper: Wrapper });
    const out = await run(() =>
      result.current.mutateAsync({ teamId: 't1', id: 's1', name: 'Coach', title: 'Bench', phone: '555' })
    );

    expect(out.error).toBeUndefined();
    expect(c.update).toHaveBeenCalledWith({ name: 'Coach', title: 'Bench', email: null, phone: '555' });
    expect(c.eq).toHaveBeenCalledWith('id', 's1');
    expect(c.eq).toHaveBeenCalledWith('team_id', 't1');
  });

  it('turns an update that matched no row into 42501', async () => {
    from.mockReturnValueOnce(chain({ data: [], error: null }));
    const { result } = await renderHook(() => useSaveStaffMember(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ teamId: 't1', id: 's1', name: 'Coach', title: '' }));
    expect((out.error as { code?: string }).code).toBe('42501');
  });

  it('refuses invalid input before writing', async () => {
    const { result } = await renderHook(() => useSaveStaffMember(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ teamId: 't1', name: '  ', title: '' }));
    expect((out.error as Error).message).toMatch(/^Enter a name/);
    expect(from).not.toHaveBeenCalled();
  });
});

describe('useRemoveStaffMember', () => {
  it('soft deletes the member and refreshes the list', async () => {
    const c = chain({ data: [{ id: 's1' }], error: null });
    from.mockReturnValueOnce(c);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useRemoveStaffMember(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ teamId: 't1', id: 's1' }));

    expect(out.error).toBeUndefined();
    expect(c.update).toHaveBeenCalledWith({ deleted_at: expect.any(String) });
    expect(c.eq).toHaveBeenCalledWith('id', 's1');
    expect(c.eq).toHaveBeenCalledWith('team_id', 't1');
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['team-staff', 'L1', 't1'] }));
  });

  it('turns a removal that matched no row into 42501', async () => {
    from.mockReturnValueOnce(chain({ data: [], error: null }));
    const { result } = await renderHook(() => useRemoveStaffMember(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ teamId: 't1', id: 's1' }));
    expect((out.error as { code?: string }).code).toBe('42501');
  });
});

describe('useCreateNameOnlyTeam', () => {
  it('inserts a trimmed name-only team in the active league and refreshes the teams', async () => {
    const c = chain({ data: null, error: null });
    from.mockReturnValueOnce(c);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useCreateNameOnlyTeam(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ name: '  Visitors ' }));

    expect(out.value).toBe('new-id');
    expect(c.insert).toHaveBeenCalledWith({ id: 'new-id', league_id: 'L1', name: 'Visitors', kind: 'name_only' });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['teams', 'L1'] }));
  });

  it('refuses a blank or too long name without calling the database', async () => {
    const { result } = await renderHook(() => useCreateNameOnlyTeam(), { wrapper: Wrapper });
    const blank = await run(() => result.current.mutateAsync({ name: '   ' }));
    const long = await run(() => result.current.mutateAsync({ name: 'x'.repeat(61) }));
    expect((blank.error as Error).message).toBe('A team name must be 1 to 60 characters.');
    expect((long.error as Error).message).toBe('A team name must be 1 to 60 characters.');
    expect(from).not.toHaveBeenCalled();
  });

  it('says in plain words that the name is taken, never the database message', async () => {
    from.mockReturnValueOnce(chain({ data: null, error: { code: '23505', message: 'duplicate key teams_league_name_unique' } }));
    const { result } = await renderHook(() => useCreateNameOnlyTeam(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ name: 'Tigers' }));
    expect((out.error as Error).message).toBe('A team with that name already exists.');
  });
});
