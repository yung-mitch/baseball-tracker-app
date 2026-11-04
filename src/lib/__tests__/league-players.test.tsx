import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useLeague } from '@/lib/league-context';
import { useCurrentSeason } from '@/lib/season';
import { playersPrefix } from '@/lib/roster-api';
import { searchPlayersKey, useSearchPlayers } from '@/lib/stats-api';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/season', () => ({ useCurrentSeason: jest.fn() }));

const from = supabase.from as jest.Mock;

let queryClient: QueryClient;
function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function fakeTables(pages: Record<string, unknown[][]>) {
  from.mockImplementation((table: string) => {
    const c: Record<string, unknown> = {
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve({ data: pages[table]?.shift() ?? [], error: null }).then(resolve, reject),
    };
    for (const m of ['select', 'eq', 'is', 'order', 'range']) c[m] = jest.fn(() => c);
    return c;
  });
}

beforeEach(() => {
  from.mockReset();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  (useLeague as jest.Mock).mockReturnValue({ activeLeague: { id: 'L1' } });
  (useCurrentSeason as jest.Mock).mockReturnValue({ data: { id: 'S1' }, isSuccess: true });
});

it('maps roster entries to team, jersey, position and active', async () => {
  fakeTables({
    roster_entries: [[
      { player_id: 'a', team_id: 't1', jersey_number: '00', primary_position: 'SS', active: true },
      { player_id: 'b', team_id: 't1', jersey_number: '7', primary_position: null, active: false },
      { player_id: 'b', team_id: 't2', jersey_number: '9', primary_position: 'P', active: true },
    ]],
    players: [[
      { id: 'a', first_name: 'Ann', last_name: 'Lee' },
      { id: 'b', first_name: 'Bo', last_name: 'Kay' },
      { id: 'c', first_name: 'Cy', last_name: 'Day' },
    ]],
  });
  const { result } = await renderHook(() => useSearchPlayers(), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data).toEqual([
    { id: 'a', name: 'Ann Lee', teamId: 't1', jersey: '00', position: 'SS', active: true },
    { id: 'b', name: 'Bo Kay', teamId: 't2', jersey: '9', position: 'P', active: true },
    { id: 'c', name: 'Cy Day', teamId: null, jersey: null, position: null, active: false },
  ]);
  expect(queryClient.getQueryState(['players', 'L1', 'search', 'S1'])).toBeDefined();
});

it('lists players with no team when the league has no current season', async () => {
  (useCurrentSeason as jest.Mock).mockReturnValue({ data: null, isSuccess: true });
  fakeTables({ players: [[{ id: 'a', first_name: 'Ann', last_name: 'Lee' }]] });
  const { result } = await renderHook(() => useSearchPlayers(), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data?.[0]).toMatchObject({ id: 'a', teamId: null, active: false });
  expect(from).not.toHaveBeenCalledWith('roster_entries');
});

it('is under the roster prefix, so a roster write that invalidates it refreshes the list', async () => {
  expect(searchPlayersKey('L1', 'S1').slice(0, 2)).toEqual(playersPrefix('L1'));
  fakeTables({ players: [[{ id: 'a', first_name: 'Ann', last_name: 'Lee' }], [{ id: 'a', first_name: 'Ann', last_name: 'Lee' }, { id: 'n', first_name: 'New', last_name: 'Kid' }]] });
  const { result } = await renderHook(() => useSearchPlayers(), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.data).toHaveLength(1));
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: playersPrefix('L1') });
  });
  await waitFor(() => expect(result.current.data).toHaveLength(2));
});

it('leaves placeholder players out of search', async () => {
  fakeTables({ roster_entries: [[]], players: [[]] });
  const { result } = await renderHook(() => useSearchPlayers(), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  const playerCalls = from.mock.results[from.mock.calls.findIndex((c) => c[0] === 'players')].value;
  expect(playerCalls.is).toHaveBeenCalledWith('placeholder_team_id', null);
});

it('names a light player by jersey when no name is set', async () => {
  fakeTables({
    roster_entries: [[{ player_id: 'l1', team_id: 't9', jersey_number: '7', primary_position: null, active: true }]],
    players: [[
      { id: 'l1', first_name: null, last_name: null, light: true },
      { id: 'l2', first_name: 'Jake', last_name: null, light: true },
    ]],
  });
  const { result } = await renderHook(() => useSearchPlayers(), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data?.map((p) => p.name)).toEqual(['#7', 'Jake']);
});
