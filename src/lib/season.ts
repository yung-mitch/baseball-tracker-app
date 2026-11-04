import { queryOptions, useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';

import { FriendlyError } from '@/lib/friendly-error';
import { useLeague } from '@/lib/league-context';
import { supabase } from '@/lib/supabase';

export const NO_LEAGUE_MESSAGE =
  "You're not in a league yet. Create a league or ask an owner for an invite.";
export const NO_SEASON_MESSAGE =
  'This league has no current season yet. Ask a league admin to set one up.';

export type Season = { id: string; name: string; leagueId: string };

/** Where new games and roster entries go: the active league and its current season. */
export type SeasonScope = { leagueId: string; seasonId: string };

export const currentSeasonKey = (leagueId: string) => ['season', leagueId] as const;

/** The league's current (live) season, or null when it has none. */
export async function fetchCurrentSeason(leagueId: string): Promise<Season | null> {
  const { data, error } = await supabase
    .from('seasons')
    .select('id, name, league_id')
    .eq('league_id', leagueId)
    .eq('is_current', true)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw new Error(`Could not load the current season. ${error.message}`);
  return data ? { id: data.id, name: data.name, leagueId: data.league_id } : null;
}

export const currentSeasonQuery = (leagueId: string) =>
  queryOptions({
    queryKey: currentSeasonKey(leagueId),
    queryFn: () => fetchCurrentSeason(leagueId),
  });

/**
 * The active league and its current season, from the query cache while it is fresh; a stale
 * entry (a cached "no season" included) is refetched and awaited first, so a write never lands
 * in a season that staff have since replaced. Throws a friendly error when there is no active
 * league or the league has no current season.
 */
export async function requireSeasonScope(
  queryClient: QueryClient,
  leagueId: string | null
): Promise<SeasonScope> {
  if (!leagueId) throw new FriendlyError(NO_LEAGUE_MESSAGE);
  // `query` (not `ensureQueryData` with `revalidateIfStale`, which returns the stale value and
  // refetches in the background) waits for the refetch.
  const season = await queryClient.query(currentSeasonQuery(leagueId));
  if (!season) throw new FriendlyError(NO_SEASON_MESSAGE);
  return { leagueId, seasonId: season.id };
}

/**
 * The current season of the active league. `data` is null (not an error) when the league
 * has no current season; the query is idle while there is no active league.
 */
export function useCurrentSeason(): UseQueryResult<Season | null> {
  const leagueId = useLeague().activeLeague?.id ?? null;
  return useQuery({
    ...currentSeasonQuery(leagueId ?? ''),
    enabled: leagueId !== null,
  });
}
