import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { FriendlyError } from '@/lib/friendly-error';
import { gamesKey } from '@/lib/games-api';
import { invalidateGameDerived } from '@/lib/stats-api';
import { useLeague } from '@/lib/league-context';
import { playersPrefix, teamsKey } from '@/lib/roster-api';
import { currentSeasonKey, NO_LEAGUE_MESSAGE } from '@/lib/season';
import { blankToNull, sortSeasons, type SeasonInput, type SeasonRow } from '@/lib/seasons';
import { supabase } from '@/lib/supabase';

/** Every live season of a league (archived ones included), for the Seasons screen. */
export const seasonsKey = (leagueId: string) => ['seasons', leagueId] as const;

function useActiveLeagueId(): string | null {
  return useLeague().activeLeague?.id ?? null;
}

function requireLeague(leagueId: string | null): string {
  if (!leagueId) throw new FriendlyError(NO_LEAGUE_MESSAGE);
  return leagueId;
}

/** The live seasons of the active league, current first (`sortSeasons`). Idle with no league. */
export function useSeasons(): UseQueryResult<SeasonRow[]> {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: seasonsKey(leagueId ?? ''),
    enabled: leagueId !== null,
    queryFn: async (): Promise<SeasonRow[]> => {
      const { data, error } = await supabase
        .from('seasons')
        .select('id, name, starts_on, ends_on, is_current, archived_at')
        .eq('league_id', leagueId ?? '')
        .is('deleted_at', null);
      if (error) throw error;
      return sortSeasons(
        (data ?? []).map((s) => ({
          id: s.id,
          name: s.name,
          startsOn: s.starts_on,
          endsOn: s.ends_on,
          isCurrent: s.is_current,
          archivedAt: s.archived_at,
        }))
      );
    },
  });
}

/**
 * A season change can move the current season, and with it the rosters (every team's, through
 * `playersPrefix`), the new-game defaults and which teams and games read as this season's.
 */
function invalidateSeasonData(queryClient: QueryClient, leagueId: string) {
  return Promise.all(
    [
      seasonsKey(leagueId),
      currentSeasonKey(leagueId),
      playersPrefix(leagueId),
      gamesKey(leagueId),
      teamsKey(leagueId),
    ]
      .map((queryKey) => queryClient.invalidateQueries({ queryKey }))
      .concat(invalidateGameDerived(queryClient, leagueId) as Promise<void>)
  );
}

/**
 * Shared settle step. After success, or a wrong-state refusal (55000: the season was made
 * current or archived on another device, so the current season and rosters here are stale
 * too), every season-dependent key is refetched. After any other refusal only the season
 * list, which was probably stale.
 */
function useSeasonMutationCallbacks() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return {
    leagueId,
    onSettled: (_data: unknown, error: unknown) =>
      error && (error as { code?: unknown }).code !== '55000'
        ? queryClient.invalidateQueries({ queryKey: seasonsKey(leagueId ?? '') })
        : invalidateSeasonData(queryClient, leagueId ?? ''),
  };
}

/** Adds a season to the active league (league staff; RLS `seasons_insert`). It starts not current. */
export function useCreateSeason() {
  const { leagueId, onSettled } = useSeasonMutationCallbacks();
  return useMutation({
    mutationFn: async (input: SeasonInput) => {
      const { error } = await supabase.from('seasons').insert({
        league_id: requireLeague(leagueId),
        name: input.name.trim(),
        starts_on: blankToNull(input.startsOn),
        ends_on: blankToNull(input.endsOn),
      });
      if (error) throw error;
    },
    onSettled,
  });
}

/** Makes a season the league's current one (`set_current_season`; 55000 when archived). */
export function useSetCurrentSeason() {
  const { onSettled } = useSeasonMutationCallbacks();
  return useMutation({
    mutationFn: async (seasonId: string) => {
      const { error } = await supabase.rpc('set_current_season', { p_season: seasonId });
      if (error) throw error;
    },
    onSettled,
  });
}

/** Archives or unarchives a season (`archive_season`; 55000 for the current season). */
export function useArchiveSeason() {
  const { onSettled } = useSeasonMutationCallbacks();
  return useMutation({
    mutationFn: async ({ seasonId, archived }: { seasonId: string; archived: boolean }) => {
      const { error } = await supabase.rpc('archive_season', {
        p_season: seasonId,
        p_archived: archived,
      });
      if (error) throw error;
    },
    onSettled,
  });
}
