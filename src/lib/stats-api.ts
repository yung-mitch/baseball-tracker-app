import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { useLeague } from '@/lib/league-context';
import { supabase } from '@/lib/supabase';

export const standingsKey = (leagueId: string, seasonId: string) => ['standings', leagueId, seasonId] as const;
export const seasonBattingKey = (leagueId: string, seasonId: string) =>
  ['season-batting', leagueId, seasonId] as const;
export const seasonPitchingKey = (leagueId: string, seasonId: string) =>
  ['season-pitching', leagueId, seasonId] as const;

const n = (v: number | null): number => v ?? 0;

export type StandingRow = {
  teamId: string;
  rank: number;
  gp: number;
  w: number;
  l: number;
  t: number;
  pct: number | null;
  gb: number | null;
  rs: number;
  ra: number;
  runDiff: number;
  streak: string | null;
  homeW: number;
  homeL: number;
  homeT: number;
  awayW: number;
  awayL: number;
  awayT: number;
};

export type BattingLine = {
  playerId: string;
  teamId: string | null;
  name: string;
  qualified: boolean;
  g: number;
  pa: number;
  ab: number;
  h: number;
  hr: number;
  rbi: number;
  sb: number;
  bb: number;
  k: number;
  avg: number | null;
  obp: number | null;
  slg: number | null;
  ops: number | null;
};

export type PitchingLine = {
  playerId: string;
  teamId: string | null;
  name: string;
  qualified: boolean;
  g: number;
  outsRecorded: number;
  h: number;
  er: number;
  bb: number;
  k: number;
  era: number | null;
  whip: number | null;
};

export const statPlayersKey = (leagueId: string) => ['stat-players', leagueId] as const;

const PAGE = 1000;

/** Every live-or-not player's name in the league, one paged query shared by batting and pitching. */
async function leaguePlayerNames(queryClient: QueryClient, leagueId: string): Promise<Map<string, string>> {
  return queryClient.fetchQuery({
    queryKey: statPlayersKey(leagueId),
    staleTime: 60_000,
    queryFn: async () => {
      const names = new Map<string, string>();
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('players')
          .select('id, first_name, last_name')
          .eq('league_id', leagueId)
          .order('id', { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        for (const p of data) names.set(p.id, `${p.first_name} ${p.last_name}`.trim());
        if (data.length < PAGE) break;
      }
      return names;
    },
  });
}

function useActiveLeagueId(): string | null {
  return useLeague().activeLeague?.id ?? null;
}

/** The season's standings, rank order. Idle without a league or season. */
export function useStandings(seasonId: string | null) {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: standingsKey(leagueId ?? '', seasonId ?? ''),
    enabled: leagueId !== null && seasonId !== null,
    queryFn: async (): Promise<StandingRow[]> => {
      const { data, error } = await supabase
        .from('v_standings')
        .select('*')
        .eq('league_id', leagueId ?? '')
        .eq('season_id', seasonId ?? '')
        .order('rank', { ascending: true });
      if (error) throw error;
      return data.map((r) => ({
        teamId: r.team_id,
        rank: n(r.rank),
        gp: n(r.gp),
        w: n(r.w),
        l: n(r.l),
        t: n(r.t),
        pct: r.pct,
        gb: r.gb,
        rs: n(r.rs),
        ra: n(r.ra),
        runDiff: n(r.run_diff),
        streak: r.streak,
        homeW: n(r.home_w),
        homeL: n(r.home_l),
        homeT: n(r.home_t),
        awayW: n(r.away_w),
        awayL: n(r.away_l),
        awayT: n(r.away_t),
      }));
    },
  });
}

/** Every batter's counted season line, with names. Idle without a league or season. */
export function useSeasonBatting(seasonId: string | null) {
  const leagueId = useActiveLeagueId();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: seasonBattingKey(leagueId ?? '', seasonId ?? ''),
    enabled: leagueId !== null && seasonId !== null,
    queryFn: async (): Promise<BattingLine[]> => {
      const { data, error } = await supabase
        .from('v_season_batting')
        .select('*')
        .eq('league_id', leagueId ?? '')
        .eq('season_id', seasonId ?? '');
      if (error) throw error;
      const rows = data.filter((r) => r.player_id !== null);
      const names = await leaguePlayerNames(queryClient, leagueId ?? '');
      return rows.map((r) => ({
        playerId: r.player_id as string,
        teamId: r.team_id,
        name: names.get(r.player_id as string) ?? 'Unknown player',
        qualified: r.qualified === true,
        g: n(r.g),
        pa: n(r.pa),
        ab: n(r.ab),
        h: n(r.h),
        hr: n(r.hr),
        rbi: n(r.rbi),
        sb: n(r.sb),
        bb: n(r.bb),
        k: n(r.k),
        avg: r.avg,
        obp: r.obp,
        slg: r.slg,
        ops: r.ops,
      }));
    },
  });
}

/** Every pitcher's counted season line, with names. Idle without a league or season. */
export function useSeasonPitching(seasonId: string | null) {
  const leagueId = useActiveLeagueId();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: seasonPitchingKey(leagueId ?? '', seasonId ?? ''),
    enabled: leagueId !== null && seasonId !== null,
    queryFn: async (): Promise<PitchingLine[]> => {
      const { data, error } = await supabase
        .from('v_season_pitching')
        .select('*')
        .eq('league_id', leagueId ?? '')
        .eq('season_id', seasonId ?? '');
      if (error) throw error;
      const rows = data.filter((r) => r.player_id !== null);
      const names = await leaguePlayerNames(queryClient, leagueId ?? '');
      return rows.map((r) => ({
        playerId: r.player_id as string,
        teamId: r.team_id,
        name: names.get(r.player_id as string) ?? 'Unknown player',
        qualified: r.qualified === true,
        g: n(r.g),
        outsRecorded: n(r.outs_recorded),
        h: n(r.h),
        er: n(r.er),
        bb: n(r.bb),
        k: n(r.k),
        era: r.era,
        whip: r.whip,
      }));
    },
  });
}
