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
  activeOrganizationStorageKey,
  lastLeagueStorageKey,
  parseMemberships,
  pickActiveLeague,
  pickActiveOrganization,
  type LeagueMembership,
  type Memberships,
  type OrgRole,
} from '@/lib/memberships';
import { supabase } from '@/lib/supabase';

export const membershipsKey = ['memberships'] as const;

/** The organization the app is working in, with the user's role in it (null: reached only through a league). */
export type ActiveOrganization = { id: string; name: string; role: OrgRole | null };

type LeagueContextValue = {
  /** Every league the user belongs to, in every organization, by name. Empty while loading or signed out. */
  memberships: LeagueMembership[];
  /**
   * The league the app is working in: `{ id, name, organizationId, role, effectiveRole,
   * roleSource, teams }`. Always a league of `activeOrganization`; null when that organization
   * has no league the user can reach (or the user belongs to nothing).
   */
  activeLeague: LeagueMembership | null;
  /** The organization the app is working in, or null when the user belongs to none. */
  activeOrganization: ActiveOrganization | null;
  /** Every organization the user can see, by name. */
  organizations: ActiveOrganization[];
  /** The leagues of the active organization the user can reach: what a league switcher lists. */
  leaguesInActiveOrg: LeagueMembership[];
  isSuperAdmin: boolean;
  /**
   * Makes a league of the active organization active and remembers it, for this user, as that
   * organization's last league. Queries of the previous league are removed from the cache once
   * the switch takes effect. A league of ANOTHER organization is refused (the promise rejects
   * and nothing changes): switch organization first. An id that is not (yet) in `memberships`
   * is remembered anyway and takes effect once it is; until then the current league stays
   * active. So `await refresh(); setActiveLeague(newId)` works after a join.
   */
  setActiveLeague(leagueId: string): Promise<void>;
  /**
   * Makes an organization active and remembers it for this user. The active league becomes the
   * organization's remembered league if the user can still reach it, else its first reachable
   * league, else none. Queries of the previous organization and league are removed from the
   * cache. An id that is not (yet) in `organizations` is remembered anyway and takes effect
   * once it is; until then the current organization stays active. With `leagueId` (e.g. a league
   * just joined), that league becomes the organization's remembered league first.
   */
  setActiveOrganization(organizationId: string, leagueId?: string): Promise<void>;
  /**
   * Refetches the memberships, e.g. after creating or joining a league. Rejects when the
   * refetch fails, so a caller never goes on with the old list.
   */
  refresh(): Promise<void>;
  /**
   * True while a signed-in user's memberships (or stored active organization and leagues) are
   * still loading. When false with an empty `memberships` and no `error`, the user is in no
   * league.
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
 * reaches it. Failures are swallowed: losing the remembered organization or league only means
 * starting on the first one.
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
 * The picked organization of a user. `fallbackId` is the organization that was active when it
 * was picked; it stays active while `organizationId` is not in the memberships yet.
 */
type OrgSelection = { userId: string; organizationId: string | null; fallbackId: string | null };

/** The picked league of one organization, with the league that was active while it is not listed yet. */
type LeaguePick = { leagueId: string; fallbackId: string | null };
/** The remembered league of each organization, tagged with the user they were read for. */
type LeaguePicks = { userId: string; byOrg: Record<string, LeaguePick> };

/**
 * The active-organization-and-league context (D-76). Mount inside the AuthProvider and the
 * QueryClientProvider. Memberships are only fetched while signed in.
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

  const [orgSelection, setOrgSelection] = useState<OrgSelection | null>(null);
  const [picks, setPicks] = useState<LeaguePicks | null>(null);

  // The stored active organization.
  useEffect(() => {
    if (!userId) return;
    let active = true;
    void readItem(activeOrganizationStorageKey(userId)).then((organizationId) => {
      if (!active) return;
      // An organization picked while storage was being read wins over the stored one.
      setOrgSelection((current) =>
        current?.userId === userId ? current : { userId, organizationId, fallbackId: null }
      );
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const orgIdsKey = useMemo(
    () => (query.data ? query.data.organizations.map((o) => o.id).join(',') : null),
    [query.data]
  );

  // The remembered last league of each organization, once the organizations are known.
  useEffect(() => {
    if (!userId || orgIdsKey === null) return;
    const orgIds = orgIdsKey === '' ? [] : orgIdsKey.split(',');
    let active = true;
    void Promise.all(orgIds.map((id) => readItem(lastLeagueStorageKey(userId, id)))).then(
      (leagueIds) => {
        if (!active) return;
        const stored: Record<string, LeaguePick> = {};
        orgIds.forEach((id, i) => {
          const leagueId = leagueIds[i];
          if (leagueId) stored[id] = { leagueId, fallbackId: null };
        });
        // A league picked while storage was being read wins over the stored one.
        setPicks((current) => ({
          userId,
          byOrg: { ...stored, ...(current?.userId === userId ? current.byOrg : {}) },
        }));
      }
    );
    return () => {
      active = false;
    };
  }, [userId, orgIdsKey]);

  const orgReady = userId !== null && orgSelection?.userId === userId;
  const picksReady = userId !== null && picks?.userId === userId;

  const leagues = useMemo(() => (userId ? (query.data?.leagues ?? []) : []), [userId, query.data]);
  const organizations = useMemo(
    () => (userId ? (query.data?.organizations ?? []) : []),
    [userId, query.data]
  );
  const isSuperAdmin = userId !== null && (query.data?.isSuperAdmin ?? false);

  const activeOrganization = useMemo(
    () =>
      orgReady
        ? pickActiveOrganization(
            organizations,
            leagues,
            orgSelection.organizationId,
            orgSelection.fallbackId
          )
        : pickActiveOrganization(organizations, leagues, null),
    [organizations, leagues, orgReady, orgSelection]
  );
  const activeOrganizationId = activeOrganization?.id ?? null;

  const leaguesInActiveOrg = useMemo(
    () => leagues.filter((l) => l.organizationId === activeOrganizationId),
    [leagues, activeOrganizationId]
  );

  const activePick =
    picksReady && activeOrganizationId ? (picks.byOrg[activeOrganizationId] ?? null) : null;
  const activeLeague = useMemo(
    () =>
      pickActiveLeague(leaguesInActiveOrg, activePick?.leagueId ?? null, activePick?.fallbackId ?? null),
    [leaguesInActiveOrg, activePick]
  );
  const activeLeagueId = activeLeague?.id ?? null;

  // When the active league changes (a switch, an organization switch, or the league dropping out
  // of the memberships), drop the previous league's queries. League-scoped query keys are
  // ['<name>', leagueId, ...]; keys without a league (memberships, per-game keys) do not depend
  // on the active league.
  const previousLeagueId = useRef(activeLeagueId);
  useEffect(() => {
    const previous = previousLeagueId.current;
    previousLeagueId.current = activeLeagueId;
    if (previous && previous !== activeLeagueId) {
      queryClient.removeQueries({ predicate: (q) => q.queryKey[1] === previous });
    }
  }, [activeLeagueId, queryClient]);

  // The same for the active organization: organization-scoped keys are ['<name>', orgId, ...].
  const previousOrganizationId = useRef(activeOrganizationId);
  useEffect(() => {
    const previous = previousOrganizationId.current;
    previousOrganizationId.current = activeOrganizationId;
    if (previous && previous !== activeOrganizationId) {
      queryClient.removeQueries({ predicate: (q) => q.queryKey[1] === previous });
    }
  }, [activeOrganizationId, queryClient]);

  const setActiveOrganization = useCallback(
    async (organizationId: string, leagueId?: string) => {
      if (!userId || organizationId === activeOrganizationId) return;
      if (leagueId) {
        setPicks((current) => ({
          userId,
          byOrg: {
            ...(current?.userId === userId ? current.byOrg : {}),
            [organizationId]: { leagueId, fallbackId: null },
          },
        }));
      }
      setOrgSelection({ userId, organizationId, fallbackId: activeOrganizationId });
      await Promise.all([
        writeItem(activeOrganizationStorageKey(userId), organizationId),
        ...(leagueId ? [writeItem(lastLeagueStorageKey(userId, organizationId), leagueId)] : []),
      ]);
    },
    [userId, activeOrganizationId]
  );

  const setActiveLeague = useCallback(
    async (leagueId: string) => {
      if (!userId || !activeOrganizationId || leagueId === activeLeagueId) return;
      const known = leagues.find((l) => l.id === leagueId);
      if (known && known.organizationId !== activeOrganizationId) {
        throw new Error(
          'That league is in another organization. Switch organization first, then pick the league.'
        );
      }
      const organizationId = activeOrganizationId;
      setPicks((current) => ({
        userId,
        byOrg: {
          ...(current?.userId === userId ? current.byOrg : {}),
          [organizationId]: { leagueId, fallbackId: activeLeagueId },
        },
      }));
      await writeItem(lastLeagueStorageKey(userId, organizationId), leagueId);
    },
    [userId, activeOrganizationId, activeLeagueId, leagues]
  );

  const refresh = useCallback(async () => {
    if (!userId) return;
    const result = await refetch();
    if (result.error) throw result.error;
  }, [userId, refetch]);

  const loading =
    userId !== null && (query.isPending || !orgReady || (query.data !== undefined && !picksReady));
  const error = userId !== null ? query.error : null;

  const value = useMemo(
    () => ({
      memberships: leagues,
      activeLeague,
      activeOrganization,
      organizations,
      leaguesInActiveOrg,
      isSuperAdmin,
      setActiveLeague,
      setActiveOrganization,
      refresh,
      loading,
      error,
    }),
    [
      leagues,
      activeLeague,
      activeOrganization,
      organizations,
      leaguesInActiveOrg,
      isSuperAdmin,
      setActiveLeague,
      setActiveOrganization,
      refresh,
      loading,
      error,
    ]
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
