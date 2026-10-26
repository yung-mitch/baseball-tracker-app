import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useLeague } from '@/lib/league-context';
import { rulesetKey, useLeagueRuleset, useUpdateRuleset } from '@/lib/rules-api';
import { DEFAULT_RULES, type RulesValues } from '@/lib/ruleset';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const from = supabase.from as jest.Mock;

type Result = { data: unknown; error: { message: string; code?: string } | null };
type Chain = Record<'select' | 'eq' | 'insert' | 'update', jest.Mock> & {
  maybeSingle: jest.Mock;
  single: jest.Mock;
} & PromiseLike<Result>;

/** A query builder whose filters return itself; awaiting it (or (maybe)single) gives `result`. */
function chain(result: Result): Chain {
  const then: PromiseLike<Result>['then'] = (onFulfilled, onRejected) =>
    Promise.resolve(result).then(onFulfilled, onRejected);
  const c = { then } as unknown as Chain;
  for (const m of ['select', 'eq', 'insert', 'update'] as const) c[m] = jest.fn(() => c);
  c.maybeSingle = jest.fn(async () => result);
  c.single = jest.fn(async () => result);
  return c;
}

/** `from()` answers with these chains in call order. */
function calls(...chains: Chain[]) {
  for (const c of chains) from.mockReturnValueOnce(c);
  return chains;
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

const LADDER = [
  { min_pitches: 66, rest_days: 4 },
  { min_pitches: 51, rest_days: 3 },
];

const values: RulesValues = {
  ...DEFAULT_RULES,
  regulation_innings: 7,
  mercy_rule_enabled: true,
  mercy_run_differential: 10,
  mercy_after_inning: 4,
  pitch_count_rest_rules: LADDER,
};

it('keys the ruleset by league id, second', () => {
  expect(rulesetKey('L1')).toEqual(['ruleset', 'L1']);
});

describe('useLeagueRuleset', () => {
  it("reads the league's current ruleset", async () => {
    const [league, ruleset] = calls(
      chain({ data: { ruleset_id: 'R1' }, error: null }),
      chain({
        data: { id: 'R1', name: 'MLLB rules', ...values, pitch_count_rest_rules: [...LADDER, { oops: 1 }] },
        error: null,
      })
    );

    const { result } = await renderHook(() => useLeagueRuleset(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.data).toEqual({ id: 'R1', name: 'MLLB rules', ...values }));
    expect(from).toHaveBeenNthCalledWith(1, 'leagues');
    expect(league.eq).toHaveBeenCalledWith('id', 'L1');
    expect(from).toHaveBeenNthCalledWith(2, 'rulesets');
    expect(ruleset.eq).toHaveBeenCalledWith('id', 'R1');
    expect(queryClient.getQueryData(['ruleset', 'L1'])).toEqual(result.current.data);
  });

  it('is null for a league with no current ruleset', async () => {
    calls(chain({ data: { ruleset_id: null }, error: null }));

    const { result } = await renderHook(() => useLeagueRuleset(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(from).toHaveBeenCalledTimes(1);
  });

  it('is an error when the league is not visible', async () => {
    calls(chain({ data: null, error: null }));

    const { result } = await renderHook(() => useLeagueRuleset(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ code: 'P0002' });
  });

  it('is idle with no active league', async () => {
    (useLeague as jest.Mock).mockReturnValue({ activeLeague: null });
    const { result } = await renderHook(() => useLeagueRuleset(), { wrapper: Wrapper });
    await flush();
    expect(result.current.fetchStatus).toBe('idle');
    expect(from).not.toHaveBeenCalled();
  });
});

describe('useUpdateRuleset', () => {
  it('updates the current ruleset in place and refetches the ruleset', async () => {
    const [, update] = calls(
      chain({ data: { ruleset_id: 'R1' }, error: null }),
      chain({ data: [{ id: 'R1' }], error: null })
    );
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useUpdateRuleset(), { wrapper: Wrapper });
    await act(() => result.current.mutateAsync(values));
    await flush();

    expect(from).toHaveBeenNthCalledWith(2, 'rulesets');
    expect(update.update).toHaveBeenCalledWith(values);
    expect(update.eq).toHaveBeenCalledWith('id', 'R1');
    expect(update.insert).not.toHaveBeenCalled();
    expect(from).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ruleset', 'L1'] });
  });

  it('adds a ruleset for a league with none and makes it current', async () => {
    const [, insert, point] = calls(
      chain({ data: { ruleset_id: null }, error: null }),
      chain({ data: { id: 'NEW' }, error: null }),
      chain({ data: [{ id: 'L1' }], error: null })
    );
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useUpdateRuleset(), { wrapper: Wrapper });
    await act(() => result.current.mutateAsync(values));
    await flush();

    expect(from).toHaveBeenNthCalledWith(2, 'rulesets');
    expect(insert.insert).toHaveBeenCalledWith({ league_id: 'L1', name: 'Default rules', ...values });
    expect(from).toHaveBeenNthCalledWith(3, 'leagues');
    expect(point.update).toHaveBeenCalledWith({ ruleset_id: 'NEW' });
    expect(point.eq).toHaveBeenCalledWith('id', 'L1');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ruleset', 'L1'] });
  });

  it('reports an update that RLS hid as not allowed, and still refetches', async () => {
    calls(chain({ data: { ruleset_id: 'R1' }, error: null }), chain({ data: [], error: null }));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useUpdateRuleset(), { wrapper: Wrapper });
    const error = await runError(() => result.current.mutateAsync(values));

    expect(error).toMatchObject({ code: '42501' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ruleset', 'L1'] });
  });

  it('passes on a database refusal', async () => {
    const refusal = { code: '23514', message: 'violates check constraint "rulesets_mercy_valid"' };
    calls(chain({ data: { ruleset_id: 'R1' }, error: null }), chain({ data: null, error: refusal }));

    const { result } = await renderHook(() => useUpdateRuleset(), { wrapper: Wrapper });
    expect(await runError(() => result.current.mutateAsync(values))).toBe(refusal);
  });

  it('reports a new ruleset it could not make current as not allowed', async () => {
    calls(
      chain({ data: { ruleset_id: null }, error: null }),
      chain({ data: { id: 'NEW' }, error: null }),
      chain({ data: [], error: null })
    );

    const { result } = await renderHook(() => useUpdateRuleset(), { wrapper: Wrapper });
    expect(await runError(() => result.current.mutateAsync(values))).toMatchObject({ code: '42501' });
  });

  it('refuses with no active league', async () => {
    (useLeague as jest.Mock).mockReturnValue({ activeLeague: null });
    const { result } = await renderHook(() => useUpdateRuleset(), { wrapper: Wrapper });
    expect(await runError(() => result.current.mutateAsync(values))).toBeInstanceOf(Error);
    expect(from).not.toHaveBeenCalled();
  });
});
