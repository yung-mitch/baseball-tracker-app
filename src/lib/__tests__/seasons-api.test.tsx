import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useLeague } from '@/lib/league-context';
import { currentSeasonKey, requireSeasonScope } from '@/lib/season';
import {
  seasonsKey,
  useArchiveSeason,
  useCreateSeason,
  useSeasons,
  useSetCurrentSeason,
} from '@/lib/seasons-api';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const from = supabase.from as jest.Mock;
const rpc = supabase.rpc as jest.Mock;

type Result = { data: unknown; error: { message: string; code?: string } | null };
type Chain = Record<'select' | 'eq' | 'is' | 'insert', jest.Mock> & {
  maybeSingle: jest.Mock;
} & PromiseLike<Result>;

/** A query builder whose filters return itself; awaiting it (or maybeSingle) gives `result`. */
function chain(result: Result): Chain {
  const then: PromiseLike<Result>['then'] = (onFulfilled, onRejected) =>
    Promise.resolve(result).then(onFulfilled, onRejected);
  const c = { then } as unknown as Chain;
  for (const m of ['select', 'eq', 'is', 'insert'] as const) c[m] = jest.fn(() => c);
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
  (useLeague as jest.Mock).mockReturnValue({ activeLeague: { id: 'L1' } });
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

/** Every key a season change can make stale. */
const SEASON_DEPENDENT_KEYS = [
  ['seasons', 'L1'],
  ['season', 'L1'],
  ['players', 'L1'],
  ['games', 'L1'],
  ['teams', 'L1'],
];

function expectAllInvalidated(invalidate: jest.SpyInstance) {
  for (const queryKey of SEASON_DEPENDENT_KEYS) {
    expect(invalidate).toHaveBeenCalledWith({ queryKey });
  }
}

const dbRow = (overrides: object) => ({
  id: 's',
  name: 'Season',
  starts_on: null,
  ends_on: null,
  is_current: false,
  archived_at: null,
  ...overrides,
});

it('keys the season list by league', () => {
  expect(seasonsKey('L1')).toEqual(['seasons', 'L1']);
});

describe('useSeasons', () => {
  it('lists the live seasons of the active league, current first', async () => {
    const c = chain({
      data: [
        dbRow({ id: 'old', name: '2025 Season', starts_on: '2025-04-01', archived_at: '2025-10-01T00:00:00Z' }),
        dbRow({ id: 'cur', name: '2026 Season', starts_on: '2026-04-01', ends_on: '2026-08-31', is_current: true }),
      ],
      error: null,
    });
    from.mockReturnValue(c);

    const { result } = await renderHook(() => useSeasons(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([
      {
        id: 'cur',
        name: '2026 Season',
        startsOn: '2026-04-01',
        endsOn: '2026-08-31',
        isCurrent: true,
        archivedAt: null,
      },
      {
        id: 'old',
        name: '2025 Season',
        startsOn: '2025-04-01',
        endsOn: null,
        isCurrent: false,
        archivedAt: '2025-10-01T00:00:00Z',
      },
    ]);
    expect(queryClient.getQueryData(['seasons', 'L1'])).toEqual(result.current.data);
    expect(from).toHaveBeenCalledWith('seasons');
    expect(c.eq).toHaveBeenCalledWith('league_id', 'L1');
  });

  it('excludes soft-deleted seasons', async () => {
    const c = chain({ data: [], error: null });
    from.mockReturnValue(c);

    const { result } = await renderHook(() => useSeasons(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(c.is).toHaveBeenCalledWith('deleted_at', null);
  });

  it('stays idle without an active league', async () => {
    (useLeague as jest.Mock).mockReturnValue({ activeLeague: null });
    const { result } = await renderHook(() => useSeasons(), { wrapper: Wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(from).not.toHaveBeenCalled();
  });
});

describe('season mutations', () => {
  it('creates a season in the active league with blank dates as null', async () => {
    const c = chain({ data: null, error: null });
    from.mockReturnValue(c);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useCreateSeason(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync({ name: ' 2027 Season ', startsOn: '2027-04-01', endsOn: ' ' }));

    expect(from).toHaveBeenCalledWith('seasons');
    expect(c.insert).toHaveBeenCalledWith({
      league_id: 'L1',
      name: '2027 Season',
      starts_on: '2027-04-01',
      ends_on: null,
    });
    expectAllInvalidated(invalidate);
  });

  it('set current invalidates season and players keys', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useSetCurrentSeason(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync('s2'));

    expect(rpc).toHaveBeenCalledWith('set_current_season', { p_season: 's2' });
    expectAllInvalidated(invalidate);
  });

  it('archives and unarchives through archive_season', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useArchiveSeason(), { wrapper: Wrapper });

    await run(() => result.current.mutateAsync({ seasonId: 's2', archived: true }));
    await run(() => result.current.mutateAsync({ seasonId: 's2', archived: false }));

    expect(rpc).toHaveBeenNthCalledWith(1, 'archive_season', { p_season: 's2', p_archived: true });
    expect(rpc).toHaveBeenNthCalledWith(2, 'archive_season', { p_season: 's2', p_archived: false });
    expectAllInvalidated(invalidate);
  });

  it('rethrows a refusal with its code and refetches only the season list', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'denied', code: '42501' } });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useSetCurrentSeason(), { wrapper: Wrapper });

    expect(await runError(() => result.current.mutateAsync('s2'))).toMatchObject({ code: '42501' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['seasons', 'L1'] });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['players', 'L1'] });
  });

  it('refetches every season-dependent key after a wrong-state refusal', async () => {
    // A 55000 on Archive means the season was made current elsewhere, so this device's
    // current season and rosters are stale too.
    rpc.mockResolvedValue({ data: null, error: { message: 'current', code: '55000' } });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useArchiveSeason(), { wrapper: Wrapper });

    expect(
      await runError(() => result.current.mutateAsync({ seasonId: 's2', archived: true }))
    ).toMatchObject({ code: '55000' });
    expectAllInvalidated(invalidate);
  });
});

describe('requireSeasonScope', () => {
  it('requireSeasonScope revalidates a stale cached null', async () => {
    // The league had no current season when it was last fetched; staff have since set one.
    queryClient.setQueryData(currentSeasonKey('L1'), null, { updatedAt: Date.now() - 60_000 });
    queryClient.setQueryDefaults(['season'], { staleTime: 30_000 });
    const c = chain({ data: { id: 'new-season', name: '2027 Season', league_id: 'L1' }, error: null });
    from.mockReturnValue(c);

    await expect(requireSeasonScope(queryClient, 'L1')).resolves.toEqual({
      leagueId: 'L1',
      seasonId: 'new-season',
    });
    expect(c.maybeSingle).toHaveBeenCalledTimes(1);
  });
});
