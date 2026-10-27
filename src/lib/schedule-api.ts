import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { FriendlyError } from '@/lib/friendly-error';
import { gamePlayersKey, gameStateKey, gameTeamsKey, lineupsKey } from '@/lib/game-api';
import { gamesKey } from '@/lib/games-api';
import { invalidateGameDerived } from '@/lib/stats-api';
import { useLeague } from '@/lib/league-context';
import {
  allowedStatusActions,
  canChangeTeams,
  STATUS_ACTION_TARGET,
  toUtcIso,
  validateScheduleInput,
  type ScheduleInput,
  type ScheduleValues,
  type StatusAction,
} from '@/lib/schedule';
import { currentSeasonKey, NO_LEAGUE_MESSAGE, requireSeasonScope } from '@/lib/season';
import { seasonsKey } from '@/lib/seasons-api';
import { supabase } from '@/lib/supabase';

export const GAME_CHANGED_MESSAGE =
  "This game was changed somewhere else, or you can't change it. Refresh and try again.";
export const FORFEIT_NEEDS_WINNER_MESSAGE = 'Pick the team that wins by forfeit.';
export const TIME_ZONE_MESSAGE =
  "Couldn't work out the time in the league's time zone. Check the zone in League settings.";

function useActiveLeagueId(): string | null {
  return useLeague().activeLeague?.id ?? null;
}

function requireLeague(leagueId: string | null): string {
  if (!leagueId) throw new FriendlyError(NO_LEAGUE_MESSAGE);
  return leagueId;
}

/**
 * The checked form, with its UTC instant (null for a game left unscheduled, which only
 * `allowUnscheduled` allows). Throws a `FriendlyError` before anything is written.
 */
function checkedSchedule(
  input: ScheduleInput & { timeZone: string },
  allowUnscheduled = false
): ScheduleValues & { scheduledAt: string | null } {
  const checked = validateScheduleInput(input, { allowUnscheduled });
  if (checked.errors) {
    throw new FriendlyError(Object.values(checked.errors).find(Boolean) ?? "Those details aren't valid.");
  }
  const { date, time } = checked.values;
  if (date === null || time === null) return { ...checked.values, scheduledAt: null };
  let scheduledAt: string;
  try {
    scheduledAt = toUtcIso(date, time, input.timeZone);
  } catch {
    throw new FriendlyError(TIME_ZONE_MESSAGE);
  }
  return { ...checked.values, scheduledAt };
}

/** A game's list entry, its overview (teams, status, time) and its state all change together. */
function invalidateGame(queryClient: QueryClient, leagueId: string, gameId: string) {
  return Promise.all([
    ...[gamesKey(leagueId), gameTeamsKey(gameId), gameStateKey(gameId)].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey })
    ),
    invalidateGameDerived(queryClient, leagueId),
  ]);
}

export type ScheduleGameInput = ScheduleInput & {
  /** Client-generated (`newId`), once per form, so a retried insert cannot add a second game. */
  id: string;
  /** The league's zone (`leagues.timezone`): the date and time are read in it. */
  timeZone: string;
  /** Absent: the league's current season, re-checked with `requireSeasonScope` first. */
  seasonId?: string | null;
};

/**
 * Schedules a game (league staff; RLS `games_insert`). The form is checked with
 * `validateScheduleInput` and the local date and time turned into a UTC instant with `toUtcIso`
 * before anything is written. The game is inserted as `scheduled` with no `ruleset_snapshot`, so
 * `games_snapshot_ruleset` freezes the league's rules on it. A `23505` on the game's own key means
 * an earlier attempt with the same id went in (its response was lost), so it counts as done.
 * Resolves to the game id. A `55000` (the season was archived meanwhile) also refreshes the
 * seasons, so the picker stops offering it.
 */
export function useScheduleGame() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async ({ id, timeZone, seasonId, ...form }: ScheduleGameInput): Promise<string> => {
      const league = requireLeague(leagueId);
      const values = checkedSchedule({ ...form, timeZone });
      const season = seasonId || (await requireSeasonScope(queryClient, league)).seasonId;
      const { error } = await supabase.from('games').insert({
        id,
        league_id: league,
        season_id: season,
        home_team_id: values.homeTeamId,
        away_team_id: values.awayTeamId,
        scorer_team_id: values.scorerTeamId,
        scheduled_at: values.scheduledAt,
        venue: values.venue,
        status: 'scheduled',
      });
      if (error && !(error.code === '23505' && error.message.includes('games_pkey'))) throw error;
      return id;
    },
    onSuccess: (gameId) => invalidateGame(queryClient, leagueId ?? '', gameId),
    onError: (error) => {
      if ((error as { code?: unknown }).code !== '55000') return;
      return Promise.all(
        [seasonsKey(leagueId ?? ''), currentSeasonKey(leagueId ?? '')].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey })
        )
      );
    },
  });
}

export type UpdateScheduledGameInput = ScheduleInput & {
  gameId: string;
  /** The status the screen showed. The update applies only while the game still has it. */
  status: string;
  timeZone: string;
  seasonId: string;
  /** A postponed game goes back to `scheduled` in the same update. */
  reschedule?: boolean;
};

/** What an edit wrote: the game, and whether it sent the teams (so its lineups and roster may have changed). */
type UpdateResult = { gameId: string; teamsSent: boolean };

/**
 * Edits a game's schedule (league staff; `games_update_guard` refuses anyone else). Checked like
 * a new game first, except that a blank date and time leave the game unscheduled (not when
 * rescheduling). Before the game is under way (`canChangeTeams`) the teams, scorer and season
 * change too, and the game's lineups and roster (`['lineup', gameId]`, `['game-players', gameId]`)
 * are refetched as well; `games_team_change_guard` refuses a team change while lineups exist
 * (`55000`, `LINEUPS_TEAM_CHANGE_MESSAGE`). Afterwards only the time and venue change.
 * `reschedule` also moves a postponed game back to `scheduled`. The update is filtered on the
 * status the screen showed, so a game changed on another device matches no row, which is reported
 * (`GAME_CHANGED_MESSAGE`) rather than written.
 */
export function useUpdateScheduledGame() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async ({
      gameId,
      status,
      timeZone,
      seasonId,
      reschedule,
      ...form
    }: UpdateScheduledGameInput): Promise<UpdateResult> => {
      const league = requireLeague(leagueId);
      if (reschedule && status !== 'postponed') throw new FriendlyError(GAME_CHANGED_MESSAGE);
      const values = checkedSchedule({ ...form, timeZone }, !reschedule);
      const teamsSent = canChangeTeams(status);
      const { data, error } = await supabase
        .from('games')
        .update({
          scheduled_at: values.scheduledAt,
          venue: values.venue,
          ...(teamsSent
            ? {
                home_team_id: values.homeTeamId,
                away_team_id: values.awayTeamId,
                scorer_team_id: values.scorerTeamId,
                season_id: seasonId,
              }
            : {}),
          ...(reschedule ? { status: 'scheduled' } : {}),
        })
        .eq('id', gameId)
        .eq('league_id', league)
        .eq('status', status)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new FriendlyError(GAME_CHANGED_MESSAGE);
      return { gameId, teamsSent };
    },
    onSuccess: ({ gameId, teamsSent }) =>
      Promise.all([
        invalidateGame(queryClient, leagueId ?? '', gameId),
        ...(teamsSent
          ? [gamePlayersKey(gameId), lineupsKey(gameId)].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
          : []),
      ]),
  });
}

export type SetGameStatusInput = {
  gameId: string;
  status: string;
  /** Required for `forfeited`, and only then. */
  forfeitWinnerTeamId?: string | null;
  /** The status the screen showed. When given, the move must be one staff are offered from it, and applies only while the game still has it. */
  from?: string;
};

/** Whether league staff are offered a move from `from` to `to` (`allowedStatusActions`). */
function isOfferedMove(from: string, to: string): boolean {
  return allowedStatusActions({ status: from }, { canManageLeague: true }).some(
    (action: StatusAction) => action !== 'edit' && STATUS_ACTION_TARGET[action] === to
  );
}

/**
 * Moves a game to another status (league staff): postpone, cancel, forfeit, restore, reopen.
 * A forfeit sets `forfeit_winner_team_id` in the same update, as the database requires. Checked
 * first: a forfeit needs a winner, no other move takes one, and a move outside the transition
 * table is refused before writing. `games_update_guard` decides in the end (`23514`, `42501`).
 */
export function useSetGameStatus() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async ({ gameId, status, forfeitWinnerTeamId, from }: SetGameStatusInput) => {
      const league = requireLeague(leagueId);
      if (status === 'forfeited' && !forfeitWinnerTeamId) throw new FriendlyError(FORFEIT_NEEDS_WINNER_MESSAGE);
      if (status !== 'forfeited' && forfeitWinnerTeamId) {
        throw new FriendlyError('Only a forfeited game has a winner by forfeit.');
      }
      if (from !== undefined && !isOfferedMove(from, status)) throw new FriendlyError(GAME_CHANGED_MESSAGE);
      let query = supabase
        .from('games')
        .update({
          status,
          ...(status === 'forfeited' ? { forfeit_winner_team_id: forfeitWinnerTeamId } : {}),
        })
        .eq('id', gameId)
        .eq('league_id', league);
      if (from !== undefined) query = query.eq('status', from);
      const { data, error } = await query.select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new FriendlyError(GAME_CHANGED_MESSAGE);
      return gameId;
    },
    onSuccess: (gameId) => invalidateGame(queryClient, leagueId ?? '', gameId),
  });
}
