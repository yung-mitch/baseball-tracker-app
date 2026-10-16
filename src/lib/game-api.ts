import { useMutation, useQueryClient } from '@tanstack/react-query';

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
