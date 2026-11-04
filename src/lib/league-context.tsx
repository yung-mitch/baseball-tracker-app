import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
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
  /** Every league the user belongs to (every league, for a super admin), by name. Empty while loading or signed out. */
  memberships: LeagueMembership[];
  /**
   * The league the app is working in: `{ id, name, role, isOriginalOwner, myTeamId }`. Null when
   * the user belongs to no league.
   */
  activeLeague: LeagueMembership | null;
  isSuperAdmin: boolean;
  /**
   * Makes a league active and remembers it for this user. Queries of the previous league are
   * removed from the cache once the switch takes effect. An id that is not (yet) in
   * `memberships` is remembered anyway and takes effect once it is; until then the current
   * league stays active. So `await refresh(); setActiveLeague(newId)` works after a join.
   */
  setActiveLeague(leagueId: string): Promise<void>;
  /**
   * Refetches the memberships, e.g. after creating or joining a league or changing the default
   * team. Rejects when the refetch fails, so a caller never goes on with the old list.
   */
  refresh(): Promise<void>;
  /**
   * True while a signed-in user's memberships (or stored active league) are still loading. When
   * false with an empty `memberships` and no `error`, the user is in no league.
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
 * reaches it. Failures are swallowed: losing the remembered league only means starting on the
 * first one.
 */
async function readItem(key: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

async function writeItem(key: string, value: string): Promise<void> {
  try {
    await AsyncStorage.setItem(key, value);
  } catch {
    // Best effort.
  }
}

/**
 * The picked league of a user, with the league that was active while it is not listed yet
 * (`fallbackId`).
 */
type LeaguePick = { userId: string; leagueId: string | null; fallbackId: string | null };

/**
 * The active-league context (D-86). Mount inside the AuthProvider and the QueryClientProvider.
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

  const [pick, setPick] = useState<LeaguePick | null>(null);

  // The stored active league.
  useEffect(() => {
    if (!userId) return;
    let active = true;
    void readItem(activeLeagueStorageKey(userId)).then((leagueId) => {
      if (!active) return;
      // A league picked while storage was being read wins over the stored one.
      setPick((current) =>
        current?.userId === userId ? current : { userId, leagueId, fallbackId: null }
      );
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const pickReady = userId !== null && pick?.userId === userId;

  const leagues = useMemo(() => (userId ? (query.data?.leagues ?? []) : []), [userId, query.data]);
  const isSuperAdmin = userId !== null && (query.data?.isSuperAdmin ?? false);

  const activeLeague = useMemo(
    () =>
      pickReady
        ? pickActiveLeague(leagues, pick.leagueId, pick.fallbackId)
        : pickActiveLeague(leagues, null),
    [leagues, pickReady, pick]
  );
  const activeLeagueId = activeLeague?.id ?? null;

  // When the active league changes (a switch, or the league dropping out of the memberships),
  // drop the previous league's queries. League-scoped query keys are ['<name>', leagueId, ...];
  // keys without a league (memberships, per-game keys) do not depend on the active league.
  const previousLeagueId = useRef(activeLeagueId);
  useEffect(() => {
    const previous = previousLeagueId.current;
    previousLeagueId.current = activeLeagueId;
    if (previous && previous !== activeLeagueId) {
      queryClient.removeQueries({ predicate: (q) => q.queryKey[1] === previous });
    }
  }, [activeLeagueId, queryClient]);

  const setActiveLeague = useCallback(
    async (leagueId: string) => {
      if (!userId || leagueId === activeLeagueId) return;
      setPick({ userId, leagueId, fallbackId: activeLeagueId });
      await writeItem(activeLeagueStorageKey(userId), leagueId);
    },
    [userId, activeLeagueId]
  );

  const refresh = useCallback(async () => {
    if (!userId) return;
    const result = await refetch();
    if (result.error) throw result.error;
  }, [userId, refetch]);

  const loading = userId !== null && (query.isPending || !pickReady);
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
