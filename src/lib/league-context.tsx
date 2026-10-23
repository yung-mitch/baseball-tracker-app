import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';

import { useSession } from '@/lib/auth';
import {
  activeLeagueStorageKey,
  parseMemberships,
  pickActiveLeague,
  type LeagueMembership,
  type Memberships,
} from '@/lib/memberships';
import { supabase } from '@/lib/supabase';

export const membershipsKey = ['memberships'] as const;

type LeagueContextValue = {
  /** Every league the user belongs to, by name. Empty while loading or signed out. */
  memberships: LeagueMembership[];
  /** The league the app is working in: `{ id, name, role, teams }`, or null with no leagues. */
  activeLeague: LeagueMembership | null;
  isSuperAdmin: boolean;
  /**
   * Makes a league active and remembers it for this user. Queries of the previous league are
   * removed from the cache. An id that is not (yet) in `memberships` is remembered anyway and
   * takes effect once it is, so `await refresh(); setActiveLeague(newId)` works after a join.
   */
  setActiveLeague(leagueId: string): Promise<void>;
  /** Refetches the memberships, e.g. after creating or joining a league. */
  refresh(): Promise<void>;
  /**
   * True while a signed-in user's memberships (or stored active league) are still loading.
   * When false with an empty `memberships` and no `error`, the user is in no league.
   */
  loading: boolean;
  error: Error | null;
};

const LeagueContext = createContext<LeagueContextValue | null>(null);

async function fetchMemberships(): Promise<Memberships> {
  const { data, error } = await supabase.rpc('my_memberships');
  if (error) throw new Error(`Could not load your leagues. ${error.message}`);
  return parseMemberships(data);
}

/*
 * AsyncStorage is only touched from effects and event handlers, never while rendering, so the
 * statically rendered web build (no `window` on the server; see src/lib/supabase.ts) never
 * reaches it. Failures are swallowed: losing the remembered league only means starting on
 * the first one.
 */
async function readStoredLeague(userId: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(activeLeagueStorageKey(userId));
  } catch {
    return null;
  }
}

async function writeStoredLeague(userId: string, leagueId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(activeLeagueStorageKey(userId), leagueId);
  } catch {
    // Best effort.
  }
}

type Selection = { userId: string; leagueId: string | null };

/**
 * The active-league context. Mount inside the AuthProvider and the QueryClientProvider.
 * Memberships are only fetched while signed in.
 */
export function LeagueProvider({ children }: PropsWithChildren) {
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: membershipsKey,
    queryFn: fetchMemberships,
    enabled: userId !== null,
  });
  const { refetch } = query;

  // The stored active league, tagged with the user it was read for.
  const [selection, setSelection] = useState<Selection | null>(null);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void readStoredLeague(userId).then((leagueId) => {
      if (!active) return;
      // A league picked while storage was being read wins over the stored one.
      setSelection((current) => (current?.userId === userId ? current : { userId, leagueId }));
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const storageReady = userId !== null && selection?.userId === userId;
  const leagues = useMemo(() => (userId ? (query.data?.leagues ?? []) : []), [userId, query.data]);
  const isSuperAdmin = userId !== null && (query.data?.isSuperAdmin ?? false);
  const activeLeague = useMemo(
    () => pickActiveLeague(leagues, storageReady ? selection.leagueId : null),
    [leagues, storageReady, selection]
  );
  const activeLeagueId = activeLeague?.id ?? null;

  const setActiveLeague = useCallback(
    async (leagueId: string) => {
      if (!userId || leagueId === activeLeagueId) return;
      setSelection({ userId, leagueId });
      // League-scoped query keys are ['<name>', leagueId, ...]: drop the previous league's.
      // Keys without a league (memberships, per-game keys) do not depend on the active league.
      if (activeLeagueId) {
        queryClient.removeQueries({ predicate: (q) => q.queryKey[1] === activeLeagueId });
      }
      await writeStoredLeague(userId, leagueId);
    },
    [userId, activeLeagueId, queryClient]
  );

  const refresh = useCallback(async () => {
    if (!userId) return;
    await refetch();
  }, [userId, refetch]);

  const loading = userId !== null && (query.isPending || !storageReady);
  const error = userId !== null ? query.error : null;

  const value = useMemo(
    () => ({
      memberships: leagues,
      activeLeague,
      isSuperAdmin,
      setActiveLeague,
      refresh,
      loading,
      error,
    }),
    [leagues, activeLeague, isSuperAdmin, setActiveLeague, refresh, loading, error]
  );

  return <LeagueContext.Provider value={value}>{children}</LeagueContext.Provider>;
}

export function useLeague(): LeagueContextValue {
  const value = use(LeagueContext);
  if (!value) {
    throw new Error('useLeague must be used within a <LeagueProvider />');
  }
  return value;
}
