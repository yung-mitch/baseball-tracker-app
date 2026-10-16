import { useQuery } from '@tanstack/react-query';

import { supabase } from '@/lib/supabase';

export const gamesKey = () => ['games'] as const;

export type GameListItem = {
  id: string;
  status: string;
  scheduledAt: string | null;
  createdAt: string;
  homeName: string;
  awayName: string;
};

export const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  final: 'Final',
  suspended: 'Suspended',
  forfeited: 'Forfeited',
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

export function useGames() {
  return useQuery({
    queryKey: gamesKey(),
    queryFn: async (): Promise<GameListItem[]> => {
      const { data, error } = await supabase
        .from('games')
        .select(
          'id, status, scheduled_at, created_at, home:teams!games_home_team_id_fkey(name), away:teams!games_away_team_id_fkey(name)'
        )
        .is('deleted_at', null);
      if (error) throw error;
      return sortGames(
        data.map((g) => ({
          id: g.id,
          status: g.status,
          scheduledAt: g.scheduled_at,
          createdAt: g.created_at,
          homeName: g.home.name,
          awayName: g.away.name,
        }))
      );
    },
  });
}
