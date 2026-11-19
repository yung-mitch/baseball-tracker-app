import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { fetchPlayByPlay } from '@/lib/game-api';
import { useLeague } from '@/lib/league-context';
import type { PlayByPlayRow } from '@/lib/play-by-play';
import type { FieldingMove, RunnerMove } from '@/lib/player-game';
import { supabase } from '@/lib/supabase';

export type PlayerGameLine = {
  batting: { pa: number; ab: number; h: number; hr: number; rbi: number; bb: number; k: number; sb: number } | null;
  pitching: {
    outsRecorded: number;
    bf: number;
    h: number;
    r: number;
    er: number;
    bb: number;
    k: number;
    pitches: number;
    wp: number;
    bk: number;
  } | null;
};

export type PlayerGameData = {
  feed: PlayByPlayRow[];
  rbiByEvent: Map<string, number>;
  runnerMoves: RunnerMove[];
  fieldingMoves: FieldingMove[];
  line: PlayerGameLine;
};

/** Under the league, so a game ending or changing refreshes it with the other stats (`invalidateGameDerived`). */
export const playerGameKey = (leagueId: string, gameId: string, playerId: string) =>
  ['player-game', leagueId, gameId, playerId] as const;

const n = (v: number | null | undefined) => v ?? 0;

/**
 * Everything one player did in one game (D-147): the game's live feed, their plate appearances'
 * RBI, their runner rows, their fielding credits and their batting and pitching lines. Undone
 * plays are dropped when the screen matches rows to the live feed.
 */
export async function fetchPlayerGame(gameId: string, playerId: string): Promise<PlayerGameData> {
  const [feed, pas, runs, credits, bat, pit] = await Promise.all([
    fetchPlayByPlay(gameId),
    supabase
      .from('plate_appearances')
      .select('result_event_id, rbi')
      .eq('game_id', gameId)
      .eq('batter_id', playerId),
    supabase
      .from('runner_advances')
      .select('from_base, to_base, is_out, advance_reason, play:plays!runner_advances_play_id_fkey!inner(event_id, game_id)')
      .eq('runner_id', playerId)
      .eq('play.game_id', gameId),
    supabase
      .from('fielding_credits')
      .select('position, credit_type, play:plays!fielding_credits_play_id_fkey!inner(event_id, game_id)')
      .eq('player_id', playerId)
      .eq('play.game_id', gameId),
    supabase
      .from('v_game_batting_log')
      .select('pa, ab, h, hr, rbi, bb, k, sb')
      .eq('game_id', gameId)
      .eq('player_id', playerId),
    supabase
      .from('v_game_pitching_log')
      .select('outs_recorded, bf, h, r, er, bb, k, pitches, wp, bk')
      .eq('game_id', gameId)
      .eq('player_id', playerId),
  ]);
  for (const res of [pas, runs, credits, bat, pit]) if (res.error) throw res.error;

  const rbiByEvent = new Map<string, number>();
  for (const pa of pas.data ?? []) if (pa.result_event_id) rbiByEvent.set(pa.result_event_id, pa.rbi ?? 0);

  const b = bat.data?.[0];
  const p = pit.data?.[0];
  return {
    feed,
    rbiByEvent,
    runnerMoves: (runs.data ?? []).map((r) => ({
      eventId: r.play.event_id,
      fromBase: r.from_base,
      toBase: r.to_base,
      isOut: r.is_out,
      reason: r.advance_reason,
    })),
    fieldingMoves: (credits.data ?? []).map((c) => ({
      eventId: c.play.event_id,
      position: c.position,
      creditType: c.credit_type,
    })),
    line: {
      batting: b
        ? { pa: n(b.pa), ab: n(b.ab), h: n(b.h), hr: n(b.hr), rbi: n(b.rbi), bb: n(b.bb), k: n(b.k), sb: n(b.sb) }
        : null,
      pitching: p
        ? {
            outsRecorded: n(p.outs_recorded),
            bf: n(p.bf),
            h: n(p.h),
            r: n(p.r),
            er: n(p.er),
            bb: n(p.bb),
            k: n(p.k),
            pitches: n(p.pitches),
            wp: n(p.wp),
            bk: n(p.bk),
          }
        : null,
    },
  };
}

export function usePlayerGame(gameId: string, playerId: string): UseQueryResult<PlayerGameData> {
  const leagueId = useLeague().activeLeague?.id ?? null;
  return useQuery({
    queryKey: playerGameKey(leagueId ?? '', gameId, playerId),
    queryFn: () => fetchPlayerGame(gameId, playerId),
  });
}
