import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import type { Advance, SentResult } from '@/lib/advances';
import type { FieldPoint } from '@/lib/coords';
import { parseGameState, type GameState, type PlayerInfo } from '@/lib/game-state';
import { gamesKey } from '@/lib/games-api';
import { newId } from '@/lib/ids';
import { validateLineup, type LineupSlot } from '@/lib/lineup';
import { supabase } from '@/lib/supabase';

export type NewGameDraft = {
  homeTeamId: string;
  awayTeamId: string;
  homeLineup: LineupSlot[];
  awayLineup: LineupSlot[];
};

async function currentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const userId = data.session?.user.id;
  if (!userId) throw new Error('You must be signed in to start a game.');
  return userId;
}

function messageOf(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null && 'message' in e) return String((e as { message: unknown }).message);
  return 'Unknown error.';
}

/**
 * Best-effort undo for a half-created game: the API has no multi-statement
 * transaction, so remove the lineup slots (deletes are allowed there) and
 * soft-delete the game. Failures here are swallowed; the caller reports the
 * original error.
 */
async function rollbackGame(gameId: string): Promise<void> {
  try {
    await supabase.from('lineup_slots').delete().eq('game_id', gameId);
  } catch {
    // ignore
  }
  try {
    await supabase
      .from('games')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', gameId);
  } catch {
    // ignore
  }
}

/**
 * Creates a game with both lineups and starts it. Returns the new game id.
 * The id is generated on the client so the inserts are idempotent per attempt.
 */
export async function createGameAndStart(draft: NewGameDraft): Promise<string> {
  if (draft.homeTeamId === draft.awayTeamId) {
    throw new Error('Pick two different teams.');
  }
  const problems: string[] = [];
  for (const [label, lineup] of [
    ['Away', draft.awayLineup],
    ['Home', draft.homeLineup],
  ] as const) {
    const result = validateLineup(lineup);
    if (!result.ok) problems.push(...result.errors.map((e) => `${label}: ${e}`));
  }
  if (problems.length > 0) throw new Error(problems.join(' '));

  const ownerId = await currentUserId();
  const gameId = newId();

  const { error: gameError } = await supabase.from('games').insert({
    id: gameId,
    owner_id: ownerId,
    home_team_id: draft.homeTeamId,
    away_team_id: draft.awayTeamId,
    scheduled_at: new Date().toISOString(),
    ruleset_snapshot: {},
  });
  if (gameError) throw new Error(`Could not create the game. ${messageOf(gameError)}`);

  const rows = [
    ...draft.awayLineup.map((slot) => ({ ...slot, team_id: draft.awayTeamId })),
    ...draft.homeLineup.map((slot) => ({ ...slot, team_id: draft.homeTeamId })),
  ].map((slot) => ({
    id: newId(),
    owner_id: ownerId,
    game_id: gameId,
    team_id: slot.team_id,
    batting_order: slot.batting_order,
    player_id: slot.player_id,
    fielding_position: slot.fielding_position,
  }));

  const { error: slotsError } = await supabase.from('lineup_slots').insert(rows);
  if (slotsError) {
    await rollbackGame(gameId);
    throw new Error(`Could not save the lineups, so the game was not created. ${messageOf(slotsError)}`);
  }

  const { error: startError } = await supabase.rpc('start_game', { p_game_id: gameId });
  if (startError) {
    await rollbackGame(gameId);
    throw new Error(`Could not start the game, so it was not created. ${messageOf(startError)}`);
  }

  return gameId;
}

export function useStartGame() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createGameAndStart,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: gamesKey() }),
  });
}

// ---------------------------------------------------------------------------
// Reading a game
// ---------------------------------------------------------------------------

export const gameStateKey = (gameId: string) => ['game-state', gameId] as const;
export const gameTeamsKey = (gameId: string) => ['game-teams', gameId] as const;
/** Invalidate after a substitution so a new player's name resolves. */
export const gamePlayersKey = (gameId: string) => ['game-players', gameId] as const;

export async function fetchGameState(gameId: string): Promise<GameState> {
  const { data, error } = await supabase.rpc('get_game_state', { p_game_id: gameId });
  if (error) throw new Error(`Could not load the game. ${messageOf(error)}`);
  return parseGameState(data);
}

export function useGameState(gameId: string): UseQueryResult<GameState> {
  return useQuery({
    queryKey: gameStateKey(gameId),
    queryFn: () => fetchGameState(gameId),
  });
}

export type GameTeams = {
  homeTeamId: string;
  awayTeamId: string;
  homeName: string;
  awayName: string;
};

export async function fetchGameTeams(gameId: string): Promise<GameTeams> {
  const { data, error } = await supabase
    .from('games')
    .select(
      'home_team_id, away_team_id, home:teams!games_home_team_id_fkey(name), away:teams!games_away_team_id_fkey(name)'
    )
    .eq('id', gameId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw new Error(`Could not load the teams. ${messageOf(error)}`);
  if (!data) throw new Error('This game was not found.');
  return {
    homeTeamId: data.home_team_id,
    awayTeamId: data.away_team_id,
    homeName: data.home.name,
    awayName: data.away.name,
  };
}

export function useGameTeams(gameId: string): UseQueryResult<GameTeams> {
  return useQuery({
    queryKey: gameTeamsKey(gameId),
    queryFn: () => fetchGameTeams(gameId),
  });
}

export type PlayerMap = ReadonlyMap<string, PlayerInfo>;

/**
 * Every player who is in the game, by id: the starting lineups plus anyone brought
 * in by a substitution. Jersey numbers come from the team's roster entries.
 */
export async function fetchPlayerMap(gameId: string): Promise<PlayerMap> {
  const [slots, subs] = await Promise.all([
    supabase
      .from('lineup_slots')
      .select('team_id, player:players!lineup_slots_player_id_fkey(id, first_name, last_name)')
      .eq('game_id', gameId),
    supabase.from('substitutions').select('team_id, player_in_id').eq('game_id', gameId),
  ]);
  if (slots.error) throw new Error(`Could not load the lineups. ${messageOf(slots.error)}`);
  if (subs.error) throw new Error(`Could not load the substitutions. ${messageOf(subs.error)}`);

  const names = new Map<string, string>();
  const teamOf = new Map<string, string>();
  for (const slot of slots.data) {
    names.set(slot.player.id, `${slot.player.first_name} ${slot.player.last_name}`);
    teamOf.set(slot.player.id, slot.team_id);
  }

  const missingIds = [...new Set(subs.data.map((s) => s.player_in_id))].filter(
    (id) => !names.has(id)
  );
  for (const sub of subs.data) teamOf.set(sub.player_in_id, sub.team_id);
  if (missingIds.length > 0) {
    const extra = await supabase
      .from('players')
      .select('id, first_name, last_name')
      .in('id', missingIds);
    if (extra.error) throw new Error(`Could not load the players. ${messageOf(extra.error)}`);
    for (const p of extra.data) names.set(p.id, `${p.first_name} ${p.last_name}`);
  }

  const jerseys = new Map<string, string | null>();
  if (names.size > 0) {
    const entries = await supabase
      .from('roster_entries')
      .select('player_id, team_id, jersey_number')
      .in('player_id', [...names.keys()])
      .in('team_id', [...new Set(teamOf.values())])
      .is('deleted_at', null);
    if (entries.error) throw new Error(`Could not load jersey numbers. ${messageOf(entries.error)}`);
    for (const entry of entries.data) {
      // Only the roster of the team the player is playing for in this game counts.
      if (teamOf.get(entry.player_id) !== entry.team_id) continue;
      if (entry.jersey_number && !jerseys.get(entry.player_id)) {
        jerseys.set(entry.player_id, entry.jersey_number);
      }
    }
  }

  return new Map(
    [...names].map(([id, name]) => [id, { name, jersey: jerseys.get(id) ?? null }] as const)
  );
}

export function usePlayerMap(gameId: string): UseQueryResult<PlayerMap> {
  return useQuery({
    queryKey: gamePlayersKey(gameId),
    queryFn: () => fetchPlayerMap(gameId),
  });
}

// ---------------------------------------------------------------------------
// Ending a game
// ---------------------------------------------------------------------------

export async function endGame(gameId: string): Promise<void> {
  const { error } = await supabase.rpc('end_game', { p_game_id: gameId });
  if (error) throw new Error(`Could not end the game. ${messageOf(error)}`);
}

export function useEndGame() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: endGame,
    onSuccess: (_data, gameId) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: gameStateKey(gameId) }),
        queryClient.invalidateQueries({ queryKey: gamesKey() }),
      ]),
  });
}

// ---------------------------------------------------------------------------
// Scoring: pitches, free bases, undo
// ---------------------------------------------------------------------------

export type PitchOutcome = 'ball' | 'called_strike' | 'swinging_strike' | 'foul' | 'foul_tip';
export type FreeBaseKind = 'intentional_walk' | 'hbp';
/** Zone-relative pitch location (see src/lib/coords.ts); null when it was not marked. */
export type PitchZone = { zone_x: number; zone_y: number };

/**
 * The generated RPC types model the optional zone params as `number | undefined`, but
 * the functions take SQL nulls, which is what "no location" must send.
 */
function zoneParams(zone: PitchZone | null) {
  return { p_zone_x: zone?.zone_x ?? null, p_zone_y: zone?.zone_y ?? null };
}

export async function recordPitch(
  gameId: string,
  outcome: PitchOutcome,
  zone: PitchZone | null
): Promise<GameState> {
  const args = { p_game_id: gameId, p_outcome: outcome, ...zoneParams(zone) };
  const { data, error } = await supabase.rpc(
    'record_pitch',
    args as unknown as Parameters<typeof supabase.rpc<'record_pitch'>>[1]
  );
  if (error) throw new Error(`Could not record the pitch. ${messageOf(error)}`);
  return parseGameState(data);
}

export async function recordFreeBase(
  gameId: string,
  kind: FreeBaseKind,
  zone: PitchZone | null
): Promise<GameState> {
  const args = { p_game_id: gameId, p_kind: kind, ...zoneParams(zone) };
  const { data, error } = await supabase.rpc(
    'record_free_base',
    args as unknown as Parameters<typeof supabase.rpc<'record_free_base'>>[1]
  );
  if (error) throw new Error(`Could not record that. ${messageOf(error)}`);
  return parseGameState(data);
}

export type BattedBallType = 'ground' | 'line' | 'fly' | 'popup' | 'bunt';

export type BallInPlayArgs = {
  /** The result as sent: a groundout that retires two or three is already double_play / triple_play. */
  result: SentResult;
  battedBallType: BattedBallType;
  /** Where the pitch crossed the plate, from the pitch screen; null when it was not marked. */
  zone: PitchZone | null;
  /** Where the ball landed, 0..1 over the field drawing; null when the scorer skipped it. */
  landing: FieldPoint | null;
  advances: Advance[];
  rbi: number;
};

export async function recordBallInPlay(gameId: string, play: BallInPlayArgs): Promise<GameState> {
  const args = {
    p_game_id: gameId,
    p_result: play.result,
    p_batted_ball_type: play.battedBallType,
    ...zoneParams(play.zone),
    p_landing_x: play.landing?.landing_x ?? null,
    p_landing_y: play.landing?.landing_y ?? null,
    p_advances: play.advances,
    p_rbi: play.rbi,
  };
  const { data, error } = await supabase.rpc(
    'record_ball_in_play',
    args as unknown as Parameters<typeof supabase.rpc<'record_ball_in_play'>>[1]
  );
  if (error) throw new Error(`Could not record the at-bat. ${messageOf(error)}`);
  return parseGameState(data);
}

export async function undoLast(gameId: string): Promise<GameState> {
  const { data, error } = await supabase.rpc('undo_last', { p_game_id: gameId });
  if (error) throw new Error(`Could not undo. ${messageOf(error)}`);
  return parseGameState(data);
}

/** Puts the new state in the cache straight away, then refetches the game queries. */
function useStateMutation<TVars>(gameId: string, mutationFn: (vars: TVars) => Promise<GameState>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (state) => {
      queryClient.setQueryData(gameStateKey(gameId), state);
      // Background refetches: the cache already holds the new state, so do not wait on them.
      void queryClient.invalidateQueries({ queryKey: gameStateKey(gameId) });
      void queryClient.invalidateQueries({ queryKey: gamesKey() });
    },
  });
}

export function useRecordPitch(gameId: string) {
  return useStateMutation(gameId, (vars: { outcome: PitchOutcome; zone: PitchZone | null }) =>
    recordPitch(gameId, vars.outcome, vars.zone)
  );
}

export function useRecordFreeBase(gameId: string) {
  return useStateMutation(gameId, (vars: { kind: FreeBaseKind; zone: PitchZone | null }) =>
    recordFreeBase(gameId, vars.kind, vars.zone)
  );
}

export function useRecordBallInPlay(gameId: string) {
  return useStateMutation(gameId, (play: BallInPlayArgs) => recordBallInPlay(gameId, play));
}

export function useUndoLast(gameId: string) {
  return useStateMutation(gameId, () => undoLast(gameId));
}
