import { useQuery } from '@tanstack/react-query';

import { useLeague } from '@/lib/league-context';
import { supabase } from '@/lib/supabase';
import { teamLook, type TeamLook } from '@/lib/team';

/** Prefix of every games list of a league (each season's and every season's): invalidate it after a change. */
export const gamesKey = (leagueId: string) => ['games', leagueId] as const;
/** One games list: a season's, or every season's (`'all'`). League id second, as everywhere. */
export const seasonGamesKey = (leagueId: string, seasonId: string | null) =>
  ['games', leagueId, seasonId ?? 'all'] as const;
/** Prefix of every league's games list: invalidate it after a game changes. */
export const allGamesKey = ['games'] as const;

export type GameListItem = {
  id: string;
  status: string;
  scheduledAt: string | null;
  createdAt: string;
  homeTeamId: string;
  awayTeamId: string;
  /** The team whose staff may score the game (see `canScoreGame` in src/lib/permissions.ts). */
  scorerTeamId: string;
  homeName: string;
  awayName: string;
  /** Names, abbreviations and colours, for the team badges. */
  homeTeam: TeamLook;
  awayTeam: TeamLook;
  /** Where it is played; null when not set. */
  venue: string | null;
  /** The team that wins a forfeited game; null for every other status. */
  forfeitWinnerTeamId: string | null;
  seasonId: string;
};

export const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  final: 'Final',
  suspended: 'Suspended',
  forfeited: 'Forfeited',
  postponed: 'Postponed',
  cancelled: 'Cancelled',
};

function gameTime(g: GameListItem): number {
  return new Date(g.scheduledAt ?? g.createdAt).getTime();
}

/** In-progress games first, then everything else by scheduled time, newest first. */
export function sortGames(games: GameListItem[]): GameListItem[] {
  return [...games].sort((a, b) => {
    const aLive = a.status === 'in_progress' ? 0 : 1;
    const bLive = b.status === 'in_progress' ? 0 : 1;
    return aLive - bLive || gameTime(b) - gameTime(a);
  });
}

/**
 * The active league's live games in one season, or in every season when `seasonId` is null.
 * Idle while there is no active league, or while `enabled` is false (the caller is still working
 * out which season to show).
 */
export function useGames(seasonId: string | null, { enabled = true }: { enabled?: boolean } = {}) {
  const leagueId = useLeague().activeLeague?.id ?? null;
  return useQuery({
    queryKey: seasonGamesKey(leagueId ?? '', seasonId),
    enabled: enabled && leagueId !== null,
    queryFn: async (): Promise<GameListItem[]> => {
      let query = supabase
        .from('games')
        .select(
          'id, status, scheduled_at, created_at, home_team_id, away_team_id, scorer_team_id, venue, forfeit_winner_team_id, season_id, home:teams!games_home_team_id_fkey(name, abbreviation, primary_color, secondary_color), away:teams!games_away_team_id_fkey(name, abbreviation, primary_color, secondary_color)'
        )
        .eq('league_id', leagueId ?? '')
        .is('deleted_at', null);
      if (seasonId) query = query.eq('season_id', seasonId);
      const { data, error } = await query;
      if (error) throw error;
      return sortGames(
        data.map((g) => ({
          id: g.id,
          status: g.status,
          scheduledAt: g.scheduled_at,
          createdAt: g.created_at,
          homeTeamId: g.home_team_id,
          awayTeamId: g.away_team_id,
          scorerTeamId: g.scorer_team_id,
          homeName: g.home.name,
          awayName: g.away.name,
          homeTeam: teamLook(g.home),
          awayTeam: teamLook(g.away),
          venue: g.venue,
          forfeitWinnerTeamId: g.forfeit_winner_team_id,
          seasonId: g.season_id,
        }))
      );
    },
  });
}

export const gameTotalsKey = (leagueId: string, seasonId: string | null) =>
  ['game-totals', leagueId, seasonId ?? 'all'] as const;

/** A game's runs, hits and errors by side (`v_game_totals`). */
export type GameTotals = {
  gameId: string;
  status: string;
  homeTeamId: string;
  awayTeamId: string;
  homeRuns: number;
  awayRuns: number;
  homeHits: number;
  awayHits: number;
  homeErrors: number;
  awayErrors: number;
  forfeitWinnerTeamId: string | null;
  innings: number;
};

/**
 * The totals of the active league's games in one season, or in every season when `seasonId` is
 * null. Idle while there is no active league, or while `enabled` is false.
 */
export function useGameTotals(seasonId: string | null, { enabled = true }: { enabled?: boolean } = {}) {
  const leagueId = useLeague().activeLeague?.id ?? null;
  return useQuery({
    queryKey: gameTotalsKey(leagueId ?? '', seasonId),
    enabled: enabled && leagueId !== null,
    queryFn: async (): Promise<GameTotals[]> => {
      let query = supabase.from('v_game_totals').select('*').eq('league_id', leagueId ?? '');
      if (seasonId) query = query.eq('season_id', seasonId);
      const { data, error } = await query;
      if (error) throw error;
      return data.map((r) => ({
        gameId: r.game_id,
        status: r.status,
        homeTeamId: r.home_team_id,
        awayTeamId: r.away_team_id,
        homeRuns: r.home_runs ?? 0,
        awayRuns: r.away_runs ?? 0,
        homeHits: r.home_hits ?? 0,
        awayHits: r.away_hits ?? 0,
        homeErrors: r.home_errors ?? 0,
        awayErrors: r.away_errors ?? 0,
        forfeitWinnerTeamId: r.forfeit_winner_team_id,
        innings: r.innings ?? 0,
      }));
    },
  });
}
