import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import { useLeague } from '@/lib/league-context';
import {
  currentSeasonKey,
  fetchCurrentSeason,
  NO_LEAGUE_MESSAGE,
  NO_SEASON_MESSAGE,
  requireSeasonScope,
  useCurrentSeason,
} from '@/lib/season';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const from = supabase.from as jest.Mock;
const league = useLeague as jest.Mock;

type Result = { data: unknown; error: { message: string } | null };

/** A `seasons` select chain whose filters return itself; `maybeSingle` resolves with `result`. */
function fakeSeasons(result: Result) {
  const chain: Record<string, jest.Mock> = {
    select: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    is: jest.fn(() => chain),
    maybeSingle: jest.fn(async () => result),
  };
  from.mockReturnValue(chain);
  return chain;
}

const SEASON_ROW = { id: 'season-1', name: '2026 Season', league_id: 'league-1' };

let queryClient: QueryClient;

function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  jest.resetAllMocks();
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
});

afterEach(() => queryClient.clear());

describe('fetchCurrentSeason', () => {
  it("returns the league's current, live season", async () => {
    const chain = fakeSeasons({ data: SEASON_ROW, error: null });

    await expect(fetchCurrentSeason('league-1')).resolves.toEqual({
      id: 'season-1',
      name: '2026 Season',
      leagueId: 'league-1',
    });
    expect(from).toHaveBeenCalledWith('seasons');
    expect(chain.eq).toHaveBeenCalledWith('league_id', 'league-1');
    expect(chain.eq).toHaveBeenCalledWith('is_current', true);
    expect(chain.is).toHaveBeenCalledWith('deleted_at', null);
  });

  it('returns null when the league has no current season', async () => {
    fakeSeasons({ data: null, error: null });
    await expect(fetchCurrentSeason('league-1')).resolves.toBeNull();
  });

  it('throws the query error', async () => {
    fakeSeasons({ data: null, error: { message: 'db down' } });
    await expect(fetchCurrentSeason('league-1')).rejects.toThrow('db down');
  });
});

describe('currentSeasonKey', () => {
  it('is keyed by league', () => {
    expect(currentSeasonKey('league-1')).toEqual(['season', 'league-1']);
  });
});

describe('requireSeasonScope', () => {
  it('returns the league and its current season', async () => {
    fakeSeasons({ data: SEASON_ROW, error: null });
    await expect(requireSeasonScope(queryClient, 'league-1')).resolves.toEqual({
      leagueId: 'league-1',
      seasonId: 'season-1',
    });
  });

  it('reuses the cached season while it is fresh', async () => {
    queryClient.setQueryDefaults(['season'], { staleTime: 30_000 });
    const chain = fakeSeasons({ data: SEASON_ROW, error: null });
    await requireSeasonScope(queryClient, 'league-1');
    await requireSeasonScope(queryClient, 'league-1');
    expect(chain.maybeSingle).toHaveBeenCalledTimes(1);
  });

  it('fails with the no-league message without an active league', async () => {
    await expect(requireSeasonScope(queryClient, null)).rejects.toThrow(NO_LEAGUE_MESSAGE);
    expect(from).not.toHaveBeenCalled();
    expect(NO_LEAGUE_MESSAGE).toContain('not in a league');
  });

  it('fails with the no-season message when the league has no current season', async () => {
    fakeSeasons({ data: null, error: null });
    await expect(requireSeasonScope(queryClient, 'league-1')).rejects.toThrow(NO_SEASON_MESSAGE);
    expect(NO_SEASON_MESSAGE).toContain('no current season');
  });
});

describe('useCurrentSeason', () => {
  it('returns the current season of the active league', async () => {
    league.mockReturnValue({ activeLeague: { id: 'league-1' } });
    fakeSeasons({ data: SEASON_ROW, error: null });

    const { result } = await renderHook(() => useCurrentSeason(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.id).toBe('season-1');
    expect(queryClient.getQueryData(['season', 'league-1'])).toEqual(result.current.data);
  });

  it('returns null, not an error, when the league has no current season', async () => {
    league.mockReturnValue({ activeLeague: { id: 'league-1' } });
    fakeSeasons({ data: null, error: null });

    const { result } = await renderHook(() => useCurrentSeason(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it('does not query without an active league', async () => {
    league.mockReturnValue({ activeLeague: null });

    const { result } = await renderHook(() => useCurrentSeason(), { wrapper: Wrapper });

    expect(result.current.fetchStatus).toBe('idle');
    expect(from).not.toHaveBeenCalled();
  });
});
