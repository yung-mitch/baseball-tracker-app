import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { FriendlyError } from '@/lib/friendly-error';
import { useLeague } from '@/lib/league-context';
import { useScheduleGame, useSetGameStatus, useUpdateScheduledGame } from '@/lib/schedule-api';
import { requireSeasonScope } from '@/lib/season';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), requireSeasonScope: jest.fn() }));

const from = supabase.from as jest.Mock;
const scope = requireSeasonScope as jest.Mock;

type Result = { data: unknown; error: { message: string; code?: string } | null };
type Chain = Record<'select' | 'eq' | 'insert' | 'update', jest.Mock> & PromiseLike<Result>;

/** A query builder whose filters return itself; awaiting it gives `result`. */
function chain(result: Result): Chain {
  const then: PromiseLike<Result>['then'] = (onFulfilled, onRejected) =>
    Promise.resolve(result).then(onFulfilled, onRejected);
  const c = { then } as unknown as Chain;
  for (const m of ['select', 'eq', 'insert', 'update'] as const) c[m] = jest.fn(() => c);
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
  scope.mockResolvedValue({ leagueId: 'L1', seasonId: 'current' });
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
    // React Query delivers observer updates on a setTimeout(0) batch; let it land inside act().
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  return out;
}

const FORM = {
  date: '2026-03-08',
  time: '19:00',
  homeTeamId: 'bears',
  awayTeamId: 'tigers',
  scorerTeamId: '',
  venue: ' Memorial Field ',
  timeZone: 'America/Chicago',
};

describe('useScheduleGame', () => {
  it("inserts a scheduled game at the league-local time's UTC instant, with no snapshot", async () => {
    const c = chain({ data: null, error: null });
    from.mockReturnValueOnce(c);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useScheduleGame(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ id: 'g-new', ...FORM }));

    expect(out).toEqual({ value: 'g-new' });
    expect(scope).toHaveBeenCalledWith(queryClient, 'L1');
    expect(from).toHaveBeenCalledWith('games');
    expect(c.insert).toHaveBeenCalledWith({
      id: 'g-new',
      league_id: 'L1',
      season_id: 'current',
      home_team_id: 'bears',
      away_team_id: 'tigers',
      scorer_team_id: 'bears',
      // 19:00 CDT on the spring-forward Sunday.
      scheduled_at: '2026-03-09T00:00:00.000Z',
      venue: 'Memorial Field',
      status: 'scheduled',
    });
    expect(c.insert.mock.calls[0][0]).not.toHaveProperty('ruleset_snapshot');
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['games', 'L1'] }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-teams', 'g-new'] });
  });

  it('uses a season staff picked instead of the current one, and stores a blank venue as null', async () => {
    const c = chain({ data: null, error: null });
    from.mockReturnValueOnce(c);
    const { result } = await renderHook(() => useScheduleGame(), { wrapper: Wrapper });
    await run(() =>
      result.current.mutateAsync({ id: 'g2', ...FORM, venue: '  ', seasonId: 'past', scorerTeamId: 'tigers' })
    );

    expect(scope).not.toHaveBeenCalled();
    expect(c.insert).toHaveBeenCalledWith(
      expect.objectContaining({ season_id: 'past', venue: null, scorer_team_id: 'tigers' })
    );
  });

  it('refuses invalid input before writing', async () => {
    const { result } = await renderHook(() => useScheduleGame(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ id: 'g3', ...FORM, awayTeamId: 'bears' }));

    expect(out.error).toBeInstanceOf(FriendlyError);
    expect((out.error as Error).message).toBe('Pick two different teams.');
    expect(from).not.toHaveBeenCalled();
    expect(scope).not.toHaveBeenCalled();
  });

  it('refuses a time zone it cannot use before writing', async () => {
    const { result } = await renderHook(() => useScheduleGame(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ id: 'g3', ...FORM, timeZone: 'Mars/Olympus' }));
    expect(out.error).toBeInstanceOf(FriendlyError);
    expect(from).not.toHaveBeenCalled();
  });

  it('treats a retry of an insert that already went in as done', async () => {
    from.mockReturnValueOnce(
      chain({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "games_pkey"' } })
    );
    const { result } = await renderHook(() => useScheduleGame(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ id: 'g4', ...FORM }));
    expect(out).toEqual({ value: 'g4' });
  });

  it('passes a database refusal on, and refreshes the seasons after an archived-season one', async () => {
    from.mockReturnValueOnce(chain({ data: null, error: { code: '55000', message: 'archived' } }));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useScheduleGame(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ id: 'g5', ...FORM }));

    expect(out.error).toEqual({ code: '55000', message: 'archived' });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['seasons', 'L1'] }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['season', 'L1'] });
  });
});

describe('useUpdateScheduledGame', () => {
  const EDIT = { ...FORM, gameId: 'g1', status: 'scheduled', seasonId: 's1', date: '2026-11-01' };

  it('updates the time, venue, teams, scorer and season of a game not yet under way', async () => {
    const c = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValueOnce(c);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useUpdateScheduledGame(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync(EDIT));

    expect(out.error).toBeUndefined();
    expect(c.update).toHaveBeenCalledWith({
      // 19:00 CST on the fall-back Sunday.
      scheduled_at: '2026-11-02T01:00:00.000Z',
      venue: 'Memorial Field',
      home_team_id: 'bears',
      away_team_id: 'tigers',
      scorer_team_id: 'bears',
      season_id: 's1',
    });
    expect(c.eq).toHaveBeenCalledWith('id', 'g1');
    expect(c.eq).toHaveBeenCalledWith('league_id', 'L1');
    // Only while the game still has the status the screen showed.
    expect(c.eq).toHaveBeenCalledWith('status', 'scheduled');
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['games', 'L1'] }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-teams', 'g1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-state', 'g1'] });
  });

  it('only corrects the time and venue of a game under way or over', async () => {
    const c = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValueOnce(c);
    const { result } = await renderHook(() => useUpdateScheduledGame(), { wrapper: Wrapper });
    await run(() => result.current.mutateAsync({ ...EDIT, status: 'final', homeTeamId: 'tigers', awayTeamId: 'bears' }));

    expect(c.update).toHaveBeenCalledWith({ scheduled_at: '2026-11-02T01:00:00.000Z', venue: 'Memorial Field' });
    expect(c.eq).toHaveBeenCalledWith('status', 'final');
  });

  it("refreshes the game's players and lineups when its teams may have changed", async () => {
    from.mockReturnValueOnce(chain({ data: [{ id: 'g1' }], error: null }));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useUpdateScheduledGame(), { wrapper: Wrapper });
    await run(() => result.current.mutateAsync({ ...EDIT, awayTeamId: 'hawks' }));

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-players', 'g1'] }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['lineup', 'g1'] });
  });

  it('leaves the lineups alone for a time-only correction', async () => {
    from.mockReturnValueOnce(chain({ data: [{ id: 'g1' }], error: null }));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = await renderHook(() => useUpdateScheduledGame(), { wrapper: Wrapper });
    await run(() => result.current.mutateAsync({ ...EDIT, status: 'final' }));

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['games', 'L1'] }));
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['lineup', 'g1'] });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['game-players', 'g1'] });
  });

  it('keeps a game unscheduled when its date and time are left blank', async () => {
    const c = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValueOnce(c);
    const { result } = await renderHook(() => useUpdateScheduledGame(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ ...EDIT, date: '', time: '' }));

    expect(out.error).toBeUndefined();
    expect(c.update).toHaveBeenCalledWith(expect.objectContaining({ scheduled_at: null }));
  });

  it('needs a date and time to reschedule, and to schedule a new game', async () => {
    const { result } = await renderHook(() => useUpdateScheduledGame(), { wrapper: Wrapper });
    const out = await run(() =>
      result.current.mutateAsync({ ...EDIT, status: 'postponed', reschedule: true, date: '', time: '' })
    );
    expect(out.error).toBeInstanceOf(FriendlyError);
    const create = await renderHook(() => useScheduleGame(), { wrapper: Wrapper });
    const created = await run(() => create.result.current.mutateAsync({ id: 'gx', ...FORM, date: '', time: '' }));
    expect(created.error).toBeInstanceOf(FriendlyError);
    expect(from).not.toHaveBeenCalled();
  });

  it('reschedules a postponed game, status and time in one update', async () => {
    const c = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValueOnce(c);
    const { result } = await renderHook(() => useUpdateScheduledGame(), { wrapper: Wrapper });
    await run(() => result.current.mutateAsync({ ...EDIT, status: 'postponed', reschedule: true }));

    expect(c.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'scheduled', scheduled_at: '2026-11-02T01:00:00.000Z' }));
    expect(c.eq).toHaveBeenCalledWith('status', 'postponed');
  });

  it('refuses to reschedule a game that is not postponed', async () => {
    const { result } = await renderHook(() => useUpdateScheduledGame(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ ...EDIT, reschedule: true }));
    expect(out.error).toBeInstanceOf(FriendlyError);
    expect(from).not.toHaveBeenCalled();
  });

  it('refuses invalid input before writing', async () => {
    const { result } = await renderHook(() => useUpdateScheduledGame(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ ...EDIT, venue: 'v'.repeat(81) }));
    expect((out.error as Error).message).toBe('Use 80 characters or fewer.');
    expect(from).not.toHaveBeenCalled();
  });

  it('reports an update that matched no row (status changed, or not allowed)', async () => {
    from.mockReturnValueOnce(chain({ data: [], error: null }));
    const { result } = await renderHook(() => useUpdateScheduledGame(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync(EDIT));
    expect(out.error).toBeInstanceOf(FriendlyError);
    expect((out.error as Error).message).toMatch(/Refresh and try again/);
  });
});

describe('useSetGameStatus', () => {
  it('postpones a game, only while it is still scheduled', async () => {
    const c = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValueOnce(c);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = await renderHook(() => useSetGameStatus(), { wrapper: Wrapper });
    const out = await run(() => result.current.mutateAsync({ gameId: 'g1', status: 'postponed', from: 'scheduled' }));

    expect(out.error).toBeUndefined();
    expect(c.update).toHaveBeenCalledWith({ status: 'postponed' });
    expect(c.eq).toHaveBeenCalledWith('id', 'g1');
    expect(c.eq).toHaveBeenCalledWith('league_id', 'L1');
    expect(c.eq).toHaveBeenCalledWith('status', 'scheduled');
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['games', 'L1'] }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-teams', 'g1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-state', 'g1'] });
  });

  it('forfeits a game with its winner in the same update', async () => {
    const c = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValueOnce(c);
    const { result } = await renderHook(() => useSetGameStatus(), { wrapper: Wrapper });
    await run(() =>
      result.current.mutateAsync({ gameId: 'g1', status: 'forfeited', forfeitWinnerTeamId: 'tigers', from: 'scheduled' })
    );
    expect(c.update).toHaveBeenCalledWith({ status: 'forfeited', forfeit_winner_team_id: 'tigers' });
  });

  it('refuses a forfeit without a winner, and a winner without a forfeit, before writing', async () => {
    const { result } = await renderHook(() => useSetGameStatus(), { wrapper: Wrapper });
    const noWinner = await run(() => result.current.mutateAsync({ gameId: 'g1', status: 'forfeited' }));
    expect((noWinner.error as Error).message).toBe('Pick the team that wins by forfeit.');
    const stray = await run(() =>
      result.current.mutateAsync({ gameId: 'g1', status: 'cancelled', forfeitWinnerTeamId: 'tigers' })
    );
    expect(stray.error).toBeInstanceOf(FriendlyError);
    expect(from).not.toHaveBeenCalled();
  });

  it('refuses a move outside the transition table before writing', async () => {
    const { result } = await renderHook(() => useSetGameStatus(), { wrapper: Wrapper });
    for (const [fromStatus, status] of [
      ['cancelled', 'postponed'],
      ['forfeited', 'scheduled'],
      ['final', 'scheduled'],
      ['scheduled', 'final'],
    ]) {
      const out = await run(() => result.current.mutateAsync({ gameId: 'g1', status, from: fromStatus }));
      expect(out.error).toBeInstanceOf(FriendlyError);
    }
    expect(from).not.toHaveBeenCalled();
  });

  it('restores a cancelled game and reopens a final one', async () => {
    const restore = chain({ data: [{ id: 'g1' }], error: null });
    const reopen = chain({ data: [{ id: 'g2' }], error: null });
    from.mockReturnValueOnce(restore).mockReturnValueOnce(reopen);
    const { result } = await renderHook(() => useSetGameStatus(), { wrapper: Wrapper });
    await run(() => result.current.mutateAsync({ gameId: 'g1', status: 'scheduled', from: 'cancelled' }));
    await run(() => result.current.mutateAsync({ gameId: 'g2', status: 'in_progress', from: 'final' }));
    expect(restore.update).toHaveBeenCalledWith({ status: 'scheduled' });
    expect(reopen.update).toHaveBeenCalledWith({ status: 'in_progress' });
  });

  it('reports a move that matched no row, and passes a database refusal on', async () => {
    from
      .mockReturnValueOnce(chain({ data: [], error: null }))
      .mockReturnValueOnce(chain({ data: null, error: { code: '23514', message: 'a game cannot move from x to y' } }));
    const { result } = await renderHook(() => useSetGameStatus(), { wrapper: Wrapper });
    const none = await run(() => result.current.mutateAsync({ gameId: 'g1', status: 'cancelled', from: 'scheduled' }));
    expect(none.error).toBeInstanceOf(FriendlyError);
    const refused = await run(() => result.current.mutateAsync({ gameId: 'g1', status: 'cancelled', from: 'scheduled' }));
    expect(refused.error).toEqual({ code: '23514', message: 'a game cannot move from x to y' });
  });
});
