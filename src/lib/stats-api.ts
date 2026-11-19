import { useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from '@tanstack/react-query';

import { fullName } from '@/lib/format';
import { displayPlayerName } from '@/lib/light-roster';
import { useLeague } from '@/lib/league-context';
import { useCurrentSeason } from '@/lib/season';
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

/**
 * The most recent jersey of each given light player, from their roster entries (a light player may
 * have no name at all, and then the jersey is all there is to call them by; "#7").
 */
async function lightJerseys(lightIds: ReadonlySet<string>): Promise<Map<string, string>> {
  const latest = new Map<string, { jersey: string; at: string }>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('roster_entries')
      .select('player_id, jersey_number, updated_at')
      .is('deleted_at', null)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    for (const r of data) {
      if (!lightIds.has(r.player_id) || !r.jersey_number) continue;
      const have = latest.get(r.player_id);
      if (!have || r.updated_at > have.at) latest.set(r.player_id, { jersey: r.jersey_number, at: r.updated_at });
    }
    if (data.length < PAGE) break;
  }
  return new Map([...latest].map(([id, v]) => [id, v.jersey]));
}

/**
 * Every live-or-not player's name in the league, one paged query shared by batting and pitching.
 * A name-only side's placeholders are left out (the player views do too, D-96). A light player is
 * named by `displayPlayerName` with their jersey ("Jake #12", "#7").
 */
async function leaguePlayerNames(queryClient: QueryClient, leagueId: string): Promise<Map<string, string>> {
  return queryClient.fetchQuery({
    queryKey: statPlayersKey(leagueId),
    staleTime: 60_000,
    queryFn: async () => {
      const names = new Map<string, string>();
      const light = new Map<string, { firstName: string | null; lastName: string | null }>();
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('players')
          .select('id, first_name, last_name, light')
          .eq('league_id', leagueId)
          .is('placeholder_team_id', null)
          .order('id', { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        for (const p of data) {
          if (p.light) light.set(p.id, { firstName: p.first_name, lastName: p.last_name });
          else names.set(p.id, fullName(p.first_name, p.last_name));
        }
        if (data.length < PAGE) break;
      }
      if (light.size > 0) {
        const jerseys = await lightJerseys(new Set(light.keys()));
        for (const [id, p] of light) {
          names.set(id, displayPlayerName({ ...p, jersey: jerseys.get(id) ?? null, placeholderSlot: null }));
        }
      }
      return names;
    },
  });
}

function useActiveLeagueId(): string | null {
  return useLeague().activeLeague?.id ?? null;
}

/** Under the roster prefix (`['players', L]`), so every roster write that invalidates it refreshes search too. */
export const searchPlayersKey = (leagueId: string, seasonId: string) =>
  ['players', leagueId, 'search', seasonId] as const;

/** A league player with the current season's roster entry (no entry: no team, not active). */
export type LeaguePlayer = {
  id: string;
  name: string;
  teamId: string | null;
  jersey: string | null;
  position: string | null;
  active: boolean;
};

/**
 * Every (not deleted) player of the league with the current season's roster entry, for search.
 * A player with several entries shows the active one. Idle until the league and its current
 * season are known; a league with no current season lists its players with no team.
 */
export function useSearchPlayers({ enabled = true }: { enabled?: boolean } = {}): UseQueryResult<LeaguePlayer[]> {
  const leagueId = useActiveLeagueId();
  const season = useCurrentSeason();
  const seasonId = season.data?.id ?? null;
  return useQuery({
    queryKey: searchPlayersKey(leagueId ?? '', seasonId ?? ''),
    enabled: enabled && leagueId !== null && season.isSuccess,
    queryFn: async (): Promise<LeaguePlayer[]> => {
      const entries = new Map<
        string,
        { teamId: string; jersey: string | null; position: string | null; active: boolean }
      >();
      if (seasonId !== null) {
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await supabase
            .from('roster_entries')
            .select('player_id, team_id, jersey_number, primary_position, active')
            .eq('season_id', seasonId)
            .is('deleted_at', null)
            .order('id', { ascending: true })
            .range(from, from + PAGE - 1);
          if (error) throw error;
          for (const r of data) {
            const have = entries.get(r.player_id);
            if (have && (have.active || !r.active)) continue;
            entries.set(r.player_id, {
              teamId: r.team_id,
              jersey: r.jersey_number,
              position: r.primary_position,
              active: r.active,
            });
          }
          if (data.length < PAGE) break;
        }
      }
      const players: LeaguePlayer[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('players')
          .select('id, first_name, last_name, light')
          .eq('league_id', leagueId ?? '')
          .is('deleted_at', null)
          // A name-only side's batting-slot placeholder is not a person (D-96).
          .is('placeholder_team_id', null)
          .order('id', { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        for (const p of data) {
          const e = entries.get(p.id);
          players.push({
            id: p.id,
            name: p.light
              ? displayPlayerName({ firstName: p.first_name, lastName: p.last_name, jersey: e?.jersey ?? null, placeholderSlot: null })
              : fullName(p.first_name, p.last_name),
            teamId: e?.teamId ?? null,
            jersey: e?.jersey ?? null,
            position: e?.position ?? null,
            active: e?.active ?? false,
          });
        }
        if (data.length < PAGE) break;
      }
      return players;
    },
  });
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

// ---------------------------------------------------------------------------------------------
// Team, player and pitcher-eligibility pages (Task 7)
// ---------------------------------------------------------------------------------------------

export const teamSeasonStatsKey = (leagueId: string, seasonId: string, teamId: string) =>
  ['team-season-stats', leagueId, seasonId, teamId] as const;
export const playerSeasonLinesKey = (leagueId: string, playerId: string) =>
  ['player-season-lines', leagueId, playerId] as const;
export const playerGameLogKey = (leagueId: string, playerId: string, seasonId: string) =>
  ['player-game-log', leagueId, playerId, seasonId] as const;
export const careerKey = (leagueId: string, playerId: string) => ['career', leagueId, playerId] as const;
export const pitcherEligibilityKey = (leagueId: string, seasonId: string, teamId: string) =>
  ['pitcher-eligibility', leagueId, seasonId, teamId] as const;

/** The counted-game stat columns a batting line carries (D-148 adds 2B, 3B, HBP and CS). */
export type BatTotals = Pick<
  BattingLine,
  'g' | 'pa' | 'ab' | 'h' | 'hr' | 'rbi' | 'sb' | 'bb' | 'k' | 'avg' | 'obp' | 'slg' | 'ops'
> & { doubles: number; triples: number; hbp: number; cs: number };
/** The counted-game stat columns a pitching line carries (D-148 adds BF, R, WP, BK and pitches). */
export type PitTotals = Pick<PitchingLine, 'g' | 'outsRecorded' | 'h' | 'er' | 'bb' | 'k' | 'era' | 'whip'> & {
  bf: number;
  r: number;
  wp: number;
  bk: number;
  pitches: number;
};
/** A season's fielding: putouts, assists, errors and (as catcher) passed balls (D-148). */
export type FieldTotals = { po: number; a: number; e: number; pb: number };

type BatRow = {
  g: number | null;
  pa: number | null;
  ab: number | null;
  h: number | null;
  hr: number | null;
  rbi: number | null;
  sb: number | null;
  bb: number | null;
  k: number | null;
  avg: number | null;
  obp: number | null;
  slg: number | null;
  ops: number | null;
  doubles: number | null;
  triples: number | null;
  hbp: number | null;
  cs: number | null;
};
type PitRow = {
  g: number | null;
  outs_recorded: number | null;
  h: number | null;
  er: number | null;
  bb: number | null;
  k: number | null;
  era: number | null;
  whip: number | null;
  bf: number | null;
  r: number | null;
  wp: number | null;
  bk: number | null;
  pitches: number | null;
};

const batTotals = (r: BatRow): BatTotals => ({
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
  doubles: n(r.doubles),
  triples: n(r.triples),
  hbp: n(r.hbp),
  cs: n(r.cs),
});
const pitTotals = (r: PitRow): PitTotals => ({
  g: n(r.g),
  outsRecorded: n(r.outs_recorded),
  h: n(r.h),
  er: n(r.er),
  bb: n(r.bb),
  k: n(r.k),
  era: r.era,
  whip: r.whip,
  bf: n(r.bf),
  r: n(r.r),
  wp: n(r.wp),
  bk: n(r.bk),
  pitches: n(r.pitches),
});

export type TeamSeasonStats = {
  teamId: string;
  gp: number;
  rs: number;
  ra: number;
  ab: number;
  h: number;
  hr: number;
  bb: number;
  k: number;
  sb: number;
  avg: number | null;
  obp: number | null;
  slg: number | null;
  outsPitched: number;
  er: number;
  era: number | null;
  whip: number | null;
  errors: number;
};

/** A team's counted season totals, or null when it has no finished game. */
export function useTeamSeasonStats(seasonId: string | null, teamId: string) {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: teamSeasonStatsKey(leagueId ?? '', seasonId ?? '', teamId),
    enabled: leagueId !== null && seasonId !== null,
    queryFn: async (): Promise<TeamSeasonStats | null> => {
      const { data, error } = await supabase
        .from('v_team_season_stats')
        .select('*')
        .eq('season_id', seasonId ?? '')
        .eq('team_id', teamId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        teamId: data.team_id,
        gp: n(data.gp),
        rs: n(data.rs),
        ra: n(data.ra),
        ab: n(data.ab),
        h: n(data.h),
        hr: n(data.hr),
        bb: n(data.bb),
        k: n(data.k),
        sb: n(data.sb),
        avg: data.avg,
        obp: data.obp,
        slg: data.slg,
        outsPitched: n(data.team_outs_pitched),
        er: n(data.team_er),
        era: data.team_era,
        whip: data.team_whip,
        errors: n(data.team_e),
      };
    },
  });
}

export type PlayerSeasonBatting = BatTotals & { seasonId: string; teamId: string | null };
export type PlayerSeasonPitching = PitTotals & { seasonId: string; teamId: string | null };
export type PlayerSeasonFielding = FieldTotals & { seasonId: string; teamId: string | null };

/** Fielding lines and catcher passed balls, merged per season and team. */
function fieldingLines(
  fielding: { season_id: string; team_id: string | null; po: number | null; a: number | null; e: number | null }[],
  passed: { season_id: string; team_id: string | null; pb: number | null }[]
): PlayerSeasonFielding[] {
  const lines = new Map<string, PlayerSeasonFielding>();
  const line = (seasonId: string, teamId: string | null) => {
    const key = `${seasonId}:${teamId ?? ''}`;
    let l = lines.get(key);
    if (!l) {
      l = { seasonId, teamId, po: 0, a: 0, e: 0, pb: 0 };
      lines.set(key, l);
    }
    return l;
  };
  for (const f of fielding) {
    const l = line(f.season_id, f.team_id);
    l.po += n(f.po);
    l.a += n(f.a);
    l.e += n(f.e);
  }
  for (const p of passed) line(p.season_id, p.team_id).pb += n(p.pb);
  return [...lines.values()];
}

/** All of a player's counted season lines, batting and pitching, every season. */
export function usePlayerSeasonLines(playerId: string) {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: playerSeasonLinesKey(leagueId ?? '', playerId),
    enabled: leagueId !== null,
    queryFn: async (): Promise<{
      batting: PlayerSeasonBatting[];
      pitching: PlayerSeasonPitching[];
      fielding: PlayerSeasonFielding[];
    }> => {
      const [bat, pit, fld, pb] = await Promise.all([
        supabase.from('v_season_batting').select('*').eq('league_id', leagueId ?? '').eq('player_id', playerId),
        supabase.from('v_season_pitching').select('*').eq('league_id', leagueId ?? '').eq('player_id', playerId),
        supabase
          .from('v_season_fielding')
          .select('season_id, team_id, po, a, e')
          .eq('league_id', leagueId ?? '')
          .eq('player_id', playerId),
        supabase
          .from('v_season_passed_balls')
          .select('season_id, team_id, pb')
          .eq('league_id', leagueId ?? '')
          .eq('player_id', playerId),
      ]);
      if (bat.error) throw bat.error;
      if (pit.error) throw pit.error;
      if (fld.error) throw fld.error;
      if (pb.error) throw pb.error;
      return {
        batting: bat.data
          .filter((r) => r.season_id !== null)
          .map((r) => ({ ...batTotals(r), seasonId: r.season_id as string, teamId: r.team_id })),
        pitching: pit.data
          .filter((r) => r.season_id !== null)
          .map((r) => ({ ...pitTotals(r), seasonId: r.season_id as string, teamId: r.team_id })),
        fielding: fieldingLines(fld.data, pb.data),
      };
    },
  });
}

export type GameLogBase = { gameId: string; date: string | null; opponentTeamId: string | null; isHome: boolean };
export type BattingGameRow = GameLogBase & { ab: number; h: number; hr: number; rbi: number };
export type PitchingGameRow = GameLogBase & { outsRecorded: number; k: number; er: number };

const COUNTED = ['final', 'forfeited'];

/** A player's counted games in a season (final or forfeited only), newest first. */
export function usePlayerGameLog(playerId: string, seasonId: string | null) {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: playerGameLogKey(leagueId ?? '', playerId, seasonId ?? ''),
    enabled: leagueId !== null && seasonId !== null,
    queryFn: async (): Promise<{ batting: BattingGameRow[]; pitching: PitchingGameRow[] }> => {
      const [bat, pit] = await Promise.all([
        supabase
          .from('v_game_batting_log')
          .select('*')
          .eq('league_id', leagueId ?? '')
          .eq('player_id', playerId)
          .eq('season_id', seasonId ?? '')
          .in('status', COUNTED)
          .order('game_date', { ascending: false }),
        supabase
          .from('v_game_pitching_log')
          .select('*')
          .eq('league_id', leagueId ?? '')
          .eq('player_id', playerId)
          .eq('season_id', seasonId ?? '')
          .in('status', COUNTED)
          .order('game_date', { ascending: false }),
      ]);
      if (bat.error) throw bat.error;
      if (pit.error) throw pit.error;
      const base = (r: {
        game_id: string | null;
        game_date: string | null;
        opponent_team_id: string | null;
        is_home: boolean | null;
      }): GameLogBase => ({
        gameId: r.game_id as string,
        date: r.game_date,
        opponentTeamId: r.opponent_team_id,
        isHome: r.is_home === true,
      });
      const newestFirst = <T extends GameLogBase>(rows: T[]): T[] =>
        [...rows].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.gameId.localeCompare(b.gameId));
      return {
        batting: newestFirst(
          bat.data
            .filter((r) => r.game_id !== null)
            .map((r) => ({ ...base(r), ab: n(r.ab), h: n(r.h), hr: n(r.hr), rbi: n(r.rbi) }))
        ),
        pitching: newestFirst(
          pit.data
            .filter((r) => r.game_id !== null)
            .map((r) => ({ ...base(r), outsRecorded: n(r.outs_recorded), k: n(r.k), er: n(r.er) }))
        ),
      };
    },
  });
}

export type Career = { batting: BatTotals | null; pitching: PitTotals | null };

/** A player's career totals in the active league (a null side: never batted or pitched in a counted game). */
export function useCareer(playerId: string) {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: careerKey(leagueId ?? '', playerId),
    enabled: leagueId !== null,
    queryFn: async (): Promise<Career> => {
      const [bat, pit] = await Promise.all([
        supabase
          .from('v_career_batting')
          .select('*')
          .eq('league_id', leagueId ?? '')
          .eq('player_id', playerId)
          .maybeSingle(),
        supabase
          .from('v_career_pitching')
          .select('*')
          .eq('league_id', leagueId ?? '')
          .eq('player_id', playerId)
          .maybeSingle(),
      ]);
      if (bat.error) throw bat.error;
      if (pit.error) throw pit.error;
      return { batting: bat.data ? batTotals(bat.data) : null, pitching: pit.data ? pitTotals(pit.data) : null };
    },
  });
}

export type PitchLocation = {
  pitchId: string;
  gameId: string;
  seasonId: string;
  batterId: string;
  outcome: string;
  zoneX: number;
  zoneY: number;
  ballsBefore: number;
  strikesBefore: number;
};

export const pitchLocationsKey = (leagueId: string, pitcherId: string, scope: string) =>
  ['pitch-locations', leagueId, pitcherId, scope] as const;

/**
 * Every marked pitch this pitcher threw, any game status (D-148): in one season, or one game, or
 * (with neither) every season.
 */
export function usePitchLocations(
  pitcherId: string,
  { seasonId = null, gameId = null, enabled = true }: { seasonId?: string | null; gameId?: string | null; enabled?: boolean }
) {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: pitchLocationsKey(leagueId ?? '', pitcherId, gameId ? `game:${gameId}` : (seasonId ?? 'all')),
    enabled: enabled && leagueId !== null,
    queryFn: async (): Promise<PitchLocation[]> => {
      const rows: PitchLocation[] = [];
      for (let from = 0; ; from += PAGE) {
        let q = supabase
          .from('v_pitch_locations')
          .select('pitch_id, game_id, season_id, batter_id, outcome, zone_x, zone_y, balls_before, strikes_before')
          .eq('league_id', leagueId ?? '')
          .eq('pitcher_id', pitcherId);
        if (seasonId) q = q.eq('season_id', seasonId);
        if (gameId) q = q.eq('game_id', gameId);
        const { data, error } = await q.order('pitch_id').range(from, from + PAGE - 1);
        if (error) throw error;
        for (const r of data) {
          if (r.zone_x === null || r.zone_y === null) continue;
          rows.push({
            pitchId: r.pitch_id,
            gameId: r.game_id,
            seasonId: r.season_id,
            batterId: r.batter_id,
            outcome: r.outcome,
            zoneX: r.zone_x,
            zoneY: r.zone_y,
            ballsBefore: r.balls_before,
            strikesBefore: r.strikes_before,
          });
        }
        if (data.length < PAGE) break;
      }
      return rows;
    },
  });
}

export type PitcherEligibilityRow = {
  playerId: string;
  teamId: string;
  name: string;
  position: string | null;
  lastPitchedOn: string | null;
  lastPitches: number | null;
  eligibleOn: string | null;
  availableToday: boolean;
};

/**
 * Pitcher availability for the active roster entries of a season (all teams, or one), with names
 * and each player's roster position. Which rows the board lists is `pitcherBoard`'s job.
 */
export function usePitcherEligibility(seasonId: string | null, teamId?: string | null) {
  const leagueId = useActiveLeagueId();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: pitcherEligibilityKey(leagueId ?? '', seasonId ?? '', teamId ?? ''),
    enabled: leagueId !== null && seasonId !== null,
    queryFn: async (): Promise<PitcherEligibilityRow[]> => {
      let elig = supabase
        .from('v_pitcher_eligibility')
        .select('*')
        .eq('league_id', leagueId ?? '')
        .eq('season_id', seasonId ?? '');
      let positions = supabase
        .from('roster_entries')
        .select('player_id, team_id, primary_position')
        .eq('season_id', seasonId ?? '')
        .eq('active', true)
        .is('deleted_at', null);
      if (teamId) {
        elig = elig.eq('team_id', teamId);
        positions = positions.eq('team_id', teamId);
      }
      const [e, p] = await Promise.all([elig, positions]);
      if (e.error) throw e.error;
      if (p.error) throw p.error;
      const names = await leaguePlayerNames(queryClient, leagueId ?? '');
      const position = new Map(p.data.map((r) => [`${r.team_id}:${r.player_id}`, r.primary_position]));
      return e.data.map((r) => ({
        playerId: r.player_id,
        teamId: r.team_id,
        name: names.get(r.player_id) ?? 'Unknown player',
        position: position.get(`${r.team_id}:${r.player_id}`) ?? null,
        lastPitchedOn: r.last_pitched_on,
        lastPitches: r.last_pitches,
        eligibleOn: r.eligible_on,
        availableToday: r.available_today === true,
      }));
    },
  });
}

export const pitcherWatchlistKey = (leagueId: string) => ['pitcher-watchlist', leagueId] as const;

/** The players this member starred in the active league (D-142), as a set of player ids. */
export function usePitcherWatchlist() {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: pitcherWatchlistKey(leagueId ?? ''),
    enabled: leagueId !== null,
    queryFn: async (): Promise<Set<string>> => {
      const { data, error } = await supabase
        .from('pitcher_watchlist')
        .select('player_id')
        .eq('league_id', leagueId ?? '');
      if (error) throw error;
      return new Set(data.map((r) => r.player_id as string));
    },
  });
}

/**
 * Stars or unstars a player for this member (D-142). The star shows at once and is put back if
 * the server refuses.
 */
export function useToggleWatch() {
  const leagueId = useActiveLeagueId();
  const queryClient = useQueryClient();
  const key = pitcherWatchlistKey(leagueId ?? '');
  return useMutation({
    mutationFn: async ({ playerId, watch }: { playerId: string; watch: boolean }) => {
      if (!leagueId) throw new Error('No active league.');
      const { error } = watch
        ? await supabase.from('pitcher_watchlist').insert({ league_id: leagueId, player_id: playerId })
        : await supabase.from('pitcher_watchlist').delete().eq('league_id', leagueId).eq('player_id', playerId);
      // A second tap racing the first: the star is already there.
      if (error && error.code !== '23505') throw error;
    },
    onMutate: async ({ playerId, watch }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData<Set<string>>(key);
      const next = new Set(before ?? []);
      if (watch) next.add(playerId);
      else next.delete(playerId);
      queryClient.setQueryData(key, next);
      return { before };
    },
    onError: (_e, _v, context) => queryClient.setQueryData(key, context?.before),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

/** The first part of every query key that is worked out from games: game totals, standings and all stats. */
const GAME_DERIVED_KEYS = [
  'game-totals',
  'standings',
  'season-batting',
  'season-pitching',
  'team-season-stats',
  'player-season-lines',
  'career',
  'player-game-log',
  'player-game',
  'pitch-locations',
  'pitcher-eligibility',
] as const;

/**
 * Marks everything worked out from games as stale (and refetches what is on screen): call it
 * wherever the games list is invalidated, since a game ending, being forfeited or scoring a run
 * changes totals, standings and stats too. With no `leagueId` (a caller that only has the games
 * prefix) every league's entries are marked.
 */
export function invalidateGameDerived(queryClient: QueryClient, leagueId?: string): Promise<unknown> {
  return Promise.all(
    GAME_DERIVED_KEYS.map((name) =>
      queryClient.invalidateQueries({ queryKey: leagueId ? [name, leagueId] : [name] })
    )
  );
}

/** Play in a game that is still going moves only its score: season stats count final and forfeited games. */
export function invalidateGameTotals(queryClient: QueryClient): Promise<unknown> {
  return queryClient.invalidateQueries({ queryKey: ['game-totals'] });
}
