import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useMemo } from 'react';

import type { Advance, SentResult } from '@/lib/advances';
import { buildBoxScore, type BattingStatRow, type PitchingStatRow } from '@/lib/box-score';
import type { FieldPoint } from '@/lib/coords';
import type { FieldingCredit } from '@/lib/fielding';
import { parseGameState, type GameState, type PlayerInfo } from '@/lib/game-state';
import { allGamesKey } from '@/lib/games-api';
import { invalidateGameDerived, invalidateGameTotals } from '@/lib/stats-api';
import type { PlayByPlayRow } from '@/lib/play-by-play';
import { useLeague } from '@/lib/league-context';
import { FriendlyError } from '@/lib/friendly-error';
import { fullName } from '@/lib/format';
import { displayPlayerName, slotWriteErrorMessage, type LightRosterPick } from '@/lib/light-roster';
import {
  createGameErrorMessage,
  SAME_TEAM_MESSAGE,
  saveLineupErrorMessage,
  startGameErrorMessage,
  validateLineup,
  type LineupSlot,
} from '@/lib/lineup';
import type { RunnerEventKind, RunnerMove } from '@/lib/runner-events';
import { requireSeasonScope, type SeasonScope } from '@/lib/season';
import { SCORING_TIMEOUT_MS, ScoringTimeoutError, scoringErrorMessage, STALE_STATE_MESSAGE } from '@/lib/scoring-errors';
import { substitutionErrorMessage, type SubType } from '@/lib/substitution';
import { supabase } from '@/lib/supabase';
import { teamLook, type TeamLook } from '@/lib/team';

/**
 * One side of a new game. `teamId` is an existing team (rostered or name-only); without it `name`
 * is a typed name, which the database matches to a live team or turns into a name-only one.
 */
export type NewGameSide = {
  teamId?: string | null;
  name?: string;
  /** No roster to build from: a typed name, or a `name_only` team. Its lineup is `slots` placeholders. */
  nameOnly: boolean;
  /** The batting order of a rostered side; unused for a name-only one. */
  lineup: LineupSlot[];
  /** Batters of a name-only side (1 to 30). */
  slots: number;
};

export type NewGameDraft = {
  home: NewGameSide;
  away: NewGameSide;
  venue?: string;
  /**
   * A game an earlier attempt already created (see `GameSetupError`): setup resumes from the
   * lineups on it instead of creating a second game.
   */
  resumeGameId?: string;
  /**
   * The season whose rosters the lineups were picked from. When given, the game is created only
   * if that is still the current season, so a season change mid-flow cannot start a game whose
   * lineups come from another season's rosters.
   */
  seasonId?: string;
};

export const ROSTERED_LINEUP_MESSAGE =
  'That team has a roster, so pick its lineup. Go back and choose the team from the list.';

export const MISSING_SIDE_MESSAGE = 'Pick a team or type a name for each side.';

export const SEASON_CHANGED_MESSAGE =
  'The current season changed while you were setting up this game. Check both lineups and try again.';

function messageOf(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'object' && e !== null && 'message' in e) return String((e as { message: unknown }).message);
  return 'Unknown error.';
}

/**
 * A step after `create_adhoc_game` failed. The game exists (scheduled, with whatever lineups were
 * saved), so it is kept and `gameId` handed back: retry with `resumeGameId` instead of creating
 * another. A scorer cannot delete the game anyway (`games_update` is owner only).
 */
export class GameSetupError extends FriendlyError {
  readonly gameId: string;
  constructor(gameId: string, reason: string) {
    super(`${GAME_NOT_STARTED_MESSAGE} ${reason}`);
    this.name = 'GameSetupError';
    this.gameId = gameId;
  }
}

export const GAME_NOT_STARTED_MESSAGE = "The game was set up but couldn't be started.";

/** The side as `create_adhoc_game` takes it: an existing team id, or a trimmed name. */
const sideArgs = (side: NewGameSide) =>
  side.teamId ? { team: side.teamId } : { name: (side.name ?? '').trim() };

const sameSide = (a: NewGameSide, b: NewGameSide): boolean =>
  a.teamId || b.teamId
    ? a.teamId === b.teamId
    : (a.name ?? '').trim().toLowerCase() === (b.name ?? '').trim().toLowerCase();

/**
 * Creates an ad-hoc game in the given season with `create_adhoc_game` (scorers and owners), puts
 * each side's lineup in (`save_lineup` for a rostered side, `prepare_name_only_lineup` with the
 * Batters count for a name-only one) and starts it. Returns the game id. A failure after the
 * game exists throws a `GameSetupError` carrying its id; the game is kept and a retry passes it as
 * `resumeGameId`, so `create_adhoc_game` runs once.
 */
export async function createGameAndStart(
  draft: NewGameDraft,
  { seasonId }: SeasonScope
): Promise<string> {
  for (const side of [draft.home, draft.away]) {
    if (!side.teamId && !(side.name ?? '').trim()) throw new FriendlyError(MISSING_SIDE_MESSAGE);
  }
  if (sameSide(draft.home, draft.away)) throw new FriendlyError(SAME_TEAM_MESSAGE);
  const problems: string[] = [];
  for (const [label, side] of [
    ['Away', draft.away],
    ['Home', draft.home],
  ] as const) {
    if (side.nameOnly) continue;
    const result = validateLineup(side.lineup);
    if (!result.ok) problems.push(...result.errors.map((e) => `${label}: ${e}`));
  }
  if (problems.length > 0) throw new FriendlyError(problems.join(' '));
  if (!draft.resumeGameId && draft.seasonId !== undefined && draft.seasonId !== seasonId) {
    throw new FriendlyError(SEASON_CHANGED_MESSAGE);
  }

  let gameId = draft.resumeGameId ?? null;
  if (!gameId) {
    const home = sideArgs(draft.home);
    const away = sideArgs(draft.away);
    const venue = draft.venue?.trim();
    const { data: created, error: gameError } = await supabase.rpc('create_adhoc_game', {
      p_season: seasonId,
      ...('team' in home ? { p_home_team: home.team } : { p_home_name: home.name }),
      ...('team' in away ? { p_away_team: away.team } : { p_away_name: away.name }),
      ...(venue ? { p_venue: venue } : {}),
    });
    if (gameError || typeof created !== 'string') {
      throw new FriendlyError(createGameErrorMessage(gameError));
    }
    gameId = created;
  }
  const id = gameId;
  const fail = (reason: string): never => {
    throw new GameSetupError(id, reason);
  };

  // The created game says who plays and what kind each team is: a typed name has no id until the
  // database has made (or found) the team, and may resolve to a rostered team the cached list did
  // not know. The lineup call follows the stored kind, never the draft's guess.
  const { data: game, error: readError } = await supabase
    .from('games')
    .select(
      'home_team_id, away_team_id, home:teams!games_home_team_id_fkey(kind), away:teams!games_away_team_id_fkey(kind)'
    )
    .eq('id', id)
    .single();
  if (readError || !game) {
    return fail(saveLineupErrorMessage(readError));
  }

  for (const [side, teamId, kind] of [
    [draft.away, game.away_team_id, game.away?.kind],
    [draft.home, game.home_team_id, game.home?.kind],
  ] as const) {
    if (kind === 'name_only') {
      const { error } = await supabase.rpc('prepare_name_only_lineup', {
        p_game_id: id,
        p_team_id: teamId,
        p_slots: side.slots,
      });
      if (error) return fail(saveLineupErrorMessage(error));
      continue;
    }
    // A rostered team needs a real lineup; a side the app took for name-only has none to save.
    const result = validateLineup(side.lineup);
    if (!result.ok) {
      throw new FriendlyError(ROSTERED_LINEUP_MESSAGE);
    }
    const { error } = await supabase.rpc('save_lineup', { p_game_id: id, p_team_id: teamId, p_slots: side.lineup });
    if (error) return fail(saveLineupErrorMessage(error));
  }

  const { error: startError } = await supabase.rpc('start_game', { p_game_id: id });
  if (startError) {
    return fail(startGameErrorMessage(startError));
  }

  return id;
}

/**
 * Creates and starts an ad-hoc game (league staff) in the current season of the active league,
 * re-read with `requireSeasonScope` at the moment of writing, never taken from a cached id.
 */
export function useStartGame() {
  const queryClient = useQueryClient();
  const leagueId = useLeague().activeLeague?.id ?? null;
  return useMutation({
    mutationFn: async (draft: NewGameDraft) =>
      createGameAndStart(draft, await requireSeasonScope(queryClient, leagueId)),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: allGamesKey }), invalidateGameDerived(queryClient)]),
  });
}

// ---------------------------------------------------------------------------
// Reading a game
// ---------------------------------------------------------------------------

export const gameStateKey = (gameId: string) => ['game-state', gameId] as const;
/** Invalidate after scoring or a substitution so the box score refetches. */
export const boxScoreKey = (gameId: string) => ['box-score', gameId] as const;
/** Every lineup query of a game, and the current-pitcher queries under it: invalidate after a lineup change. */
export const lineupsKey = (gameId: string) => ['lineup', gameId] as const;
export const lineupKey = (gameId: string, teamId: string) => ['lineup', gameId, teamId] as const;
export const currentPitcherKey = (gameId: string, teamId: string) =>
  ['lineup', gameId, teamId, 'pitcher'] as const;
export const gameTeamsKey = (gameId: string) => ['game-teams', gameId] as const;
/** Invalidate after a substitution so a new player's name resolves. */
export const gamePlayersKey = (gameId: string) => ['game-players', gameId] as const;
/** Who may not pitch in this game yet; invalidate after a start, a substitution or an undo. */
export const pitcherRestKey = (gameId: string) => ['pitcher-rest', gameId] as const;
/** The rest overrides league staff recorded in this game; invalidate with the rest key. */
export const restOverridesKey = (gameId: string) => ['rest-overrides', gameId] as const;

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
  /** The game's league. Permissions only hold for a game of the active league. */
  leagueId: string;
  homeTeamId: string;
  awayTeamId: string;
  homeName: string;
  awayName: string;
  /** A name-only side: names its players slot by slot instead of keeping a roster. */
  homeNameOnly: boolean;
  awayNameOnly: boolean;
  /** Names, abbreviations and colours, for the scoreboard badges. */
  homeTeam: TeamLook;
  awayTeam: TeamLook;
  /** The schedule, for the overview's when-and-where line and the staff's status actions. */
  seasonId: string;
  /** The game's season is archived: its lineups and status can no longer be changed. */
  seasonArchived: boolean;
  status: string;
  scheduledAt: string | null;
  venue: string | null;
  /** The team that wins a forfeited game; null for every other status. */
  forfeitWinnerTeamId: string | null;
};

export async function fetchGameTeams(gameId: string): Promise<GameTeams> {
  const { data, error } = await supabase
    .from('games')
    .select(
      'league_id, home_team_id, away_team_id, season_id, status, scheduled_at, venue, forfeit_winner_team_id, season:seasons!games_season_id_fkey(archived_at), home:teams!games_home_team_id_fkey(name, kind, abbreviation, primary_color, secondary_color), away:teams!games_away_team_id_fkey(name, kind, abbreviation, primary_color, secondary_color)'
    )
    .eq('id', gameId)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw new Error(`Could not load the teams. ${messageOf(error)}`);
  if (!data) throw new Error('This game was not found.');
  return {
    leagueId: data.league_id,
    homeTeamId: data.home_team_id,
    awayTeamId: data.away_team_id,
    homeName: data.home.name,
    awayName: data.away.name,
    homeNameOnly: data.home.kind === 'name_only',
    awayNameOnly: data.away.kind === 'name_only',
    homeTeam: teamLook(data.home),
    awayTeam: teamLook(data.away),
    seasonId: data.season_id,
    seasonArchived: data.season?.archived_at != null,
    status: data.status,
    scheduledAt: data.scheduled_at,
    venue: data.venue,
    forfeitWinnerTeamId: data.forfeit_winner_team_id,
  };
}

export function useGameTeams(gameId: string): UseQueryResult<GameTeams> {
  return useQuery({
    queryKey: gameTeamsKey(gameId),
    queryFn: () => fetchGameTeams(gameId),
  });
}

export type PlayerMap = ReadonlyMap<string, PlayerInfo>;

/** Who is in a game, which team each plays for, and where they bat and field. */
export type GameRoster = {
  players: PlayerMap;
  /** Player id to the team they play for in this game. */
  teamOf: ReadonlyMap<string, string>;
  /** Player id to batting order slot (courtesy runners have none). */
  orderOf: ReadonlyMap<string, number>;
  /** Player id to the fielding position they were last given, when known. */
  positionOf: ReadonlyMap<string, string>;
  /** Players who have re-entered the game (a live `re_entry` substitution); each may do so once. */
  reEntered: ReadonlySet<string>;
};

/**
 * Every player who is in the game, by id: the starting lineups plus anyone brought
 * in by a substitution. Jersey numbers come from the team's roster entries in the game's season.
 */
export async function fetchGameRoster(gameId: string): Promise<GameRoster> {
  const [slots, subs, game] = await Promise.all([
    supabase
      .from('lineup_slots')
      .select(
        'team_id, batting_order, fielding_position, player:players!lineup_slots_player_id_fkey(id, first_name, last_name, bats, light, placeholder_slot)'
      )
      .eq('game_id', gameId),
    // Only live substitutions: an undone one changes nobody's slot, position or team.
    supabase
      .from('substitutions')
      .select(
        'team_id, player_in_id, player_out_id, batting_order, new_position, sub_type, created_at, event:game_events!substitutions_event_id_game_id_fkey!inner(undone_at)'
      )
      .eq('game_id', gameId)
      .is('event.undone_at', null),
    // The game's season: a jersey belongs to the roster entry of that season.
    supabase.from('games').select('season_id').eq('id', gameId).maybeSingle(),
  ]);
  if (slots.error) throw new Error(`Could not load the lineups. ${messageOf(slots.error)}`);
  if (subs.error) throw new Error(`Could not load the substitutions. ${messageOf(subs.error)}`);
  if (game.error) throw new Error(`Could not load the game. ${messageOf(game.error)}`);
  const seasonId = game.data?.season_id ?? null;

  const names = new Map<string, string>();
  // Light players (name-only sides) are named at the end, when their jersey is known.
  const lightOf = new Map<string, { firstName: string | null; lastName: string | null; placeholderSlot: number | null }>();
  const noteLight = (p: { id: string; first_name: string | null; last_name: string | null; light?: boolean; placeholder_slot?: number | null }) => {
    const placeholderSlot = p.placeholder_slot ?? null;
    if (p.light || placeholderSlot !== null) {
      lightOf.set(p.id, { firstName: p.first_name, lastName: p.last_name, placeholderSlot });
    }
  };
  const batsOf = new Map<string, string | null>();
  const teamOf = new Map<string, string>();
  const orderOf = new Map<string, number>();
  const positionOf = new Map<string, string>();
  const reEntered = new Set<string>();
  for (const slot of slots.data) {
    names.set(slot.player.id, fullName(slot.player.first_name, slot.player.last_name));
    noteLight(slot.player);
    batsOf.set(slot.player.id, slot.player.bats ?? null);
    teamOf.set(slot.player.id, slot.team_id);
    orderOf.set(slot.player.id, slot.batting_order);
    if (slot.fielding_position) positionOf.set(slot.player.id, slot.fielding_position);
  }

  const missingIds = [...new Set(subs.data.map((s) => s.player_in_id))].filter(
    (id) => !names.has(id)
  );
  // Oldest first, so a later substitution overrides an earlier one.
  const chronological = [...subs.data].sort((a, b) =>
    a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0
  );
  for (const sub of chronological) {
    teamOf.set(sub.player_in_id, sub.team_id);
    if (sub.sub_type === 're_entry') reEntered.add(sub.player_in_id);
    if (sub.sub_type === 'courtesy_runner') continue;
    if (sub.batting_order !== null && !orderOf.has(sub.player_in_id)) {
      orderOf.set(sub.player_in_id, sub.batting_order);
    }
    const position =
      sub.new_position ?? (sub.player_out_id ? positionOf.get(sub.player_out_id) : undefined);
    if (position) positionOf.set(sub.player_in_id, position);
  }
  if (missingIds.length > 0) {
    const extra = await supabase
      .from('players')
      .select('id, first_name, last_name, bats, light, placeholder_slot')
      .in('id', missingIds);
    if (extra.error) throw new Error(`Could not load the players. ${messageOf(extra.error)}`);
    for (const p of extra.data) {
      names.set(p.id, fullName(p.first_name, p.last_name));
      noteLight(p);
      batsOf.set(p.id, p.bats ?? null);
    }
  }

  const jerseys = new Map<string, string | null>();
  if (names.size > 0 && seasonId) {
    const entries = await supabase
      .from('roster_entries')
      .select('player_id, team_id, jersey_number')
      .in('player_id', [...names.keys()])
      .in('team_id', [...new Set(teamOf.values())])
      .eq('season_id', seasonId)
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

  const players: PlayerMap = new Map(
    [...names].map(([id, name]) => {
      const bats = batsOf.get(id);
      const jersey = jerseys.get(id) ?? null;
      const light = lightOf.get(id);
      const info: PlayerInfo = light
        ? { name: displayPlayerName({ ...light, jersey }), jersey, light: true }
        : { name, jersey };
      // Only a known side is kept, so a player with none reads as before.
      if (bats === 'L' || bats === 'R' || bats === 'S') info.bats = bats;
      return [id, info] as const;
    })
  );
  return { players, teamOf, orderOf, positionOf, reEntered };
}

export async function fetchPlayerMap(gameId: string): Promise<PlayerMap> {
  return (await fetchGameRoster(gameId)).players;
}

/** One cached fetch under `gamePlayersKey` serves both hooks below. */
export function useGameRoster(gameId: string): UseQueryResult<GameRoster> {
  return useQuery({
    queryKey: gamePlayersKey(gameId),
    queryFn: () => fetchGameRoster(gameId),
  });
}

const playersOfRoster = (roster: GameRoster): PlayerMap => roster.players;

export function usePlayerMap(gameId: string): UseQueryResult<PlayerMap> {
  return useQuery({
    queryKey: gamePlayersKey(gameId),
    queryFn: () => fetchGameRoster(gameId),
    select: playersOfRoster,
  });
}

// ---------------------------------------------------------------------------
// Ending a game
// ---------------------------------------------------------------------------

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

/**
 * Sends a scoring RPC, giving up after SCORING_TIMEOUT_MS: the request is aborted and a
 * ScoringTimeoutError is thrown, so a hung request cannot keep the screen locked. The
 * write may still have reached the server, which is why the caller refetches the state.
 */
async function withTimeout<B extends PromiseLike<unknown> & { abortSignal(signal: AbortSignal): B }>(
  builder: B
): Promise<Awaited<B>> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ScoringTimeoutError());
    }, SCORING_TIMEOUT_MS);
  });
  try {
    return await Promise.race([builder.abortSignal(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Resolves when `work` settles or after `ms`, whichever comes first; never rejects. */
function settleWithin(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work.then(
      () => undefined,
      () => undefined
    ),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Every scoring write names the state version its screen was showing; the database refuses
 * a stale one (40001) and writes nothing, so a second device or a repeated tap cannot double-score.
 */
export async function recordPitch(
  gameId: string,
  outcome: PitchOutcome,
  zone: PitchZone | null,
  expectedVersion: number
): Promise<GameState> {
  const args = {
    p_game_id: gameId,
    p_outcome: outcome,
    ...zoneParams(zone),
    p_expected_version: expectedVersion,
  };
  const { data, error } = await withTimeout(
    supabase.rpc(
      'record_pitch',
      args as unknown as Parameters<typeof supabase.rpc<'record_pitch'>>[1]
    )
  );
  if (error) throw new FriendlyError(scoringErrorMessage(error));
  return parseGameState(data);
}

export async function recordFreeBase(
  gameId: string,
  kind: FreeBaseKind,
  zone: PitchZone | null,
  expectedVersion: number
): Promise<GameState> {
  const args = {
    p_game_id: gameId,
    p_kind: kind,
    ...zoneParams(zone),
    p_expected_version: expectedVersion,
  };
  const { data, error } = await withTimeout(
    supabase.rpc(
      'record_free_base',
      args as unknown as Parameters<typeof supabase.rpc<'record_free_base'>>[1]
    )
  );
  if (error) throw new FriendlyError(scoringErrorMessage(error));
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
  /** Fielders on the play, in order; null or omitted writes no credits. */
  fielding?: FieldingCredit[] | null;
};

export async function recordBallInPlay(
  gameId: string,
  play: BallInPlayArgs,
  expectedVersion: number
): Promise<GameState> {
  const args = {
    p_game_id: gameId,
    p_result: play.result,
    p_batted_ball_type: play.battedBallType,
    ...zoneParams(play.zone),
    p_landing_x: play.landing?.landing_x ?? null,
    p_landing_y: play.landing?.landing_y ?? null,
    p_advances: play.advances,
    p_rbi: play.rbi,
    p_fielding: play.fielding ?? null,
    p_expected_version: expectedVersion,
  };
  const { data, error } = await withTimeout(
    supabase.rpc(
      'record_ball_in_play',
      args as unknown as Parameters<typeof supabase.rpc<'record_ball_in_play'>>[1]
    )
  );
  if (error) throw new FriendlyError(scoringErrorMessage(error));
  return parseGameState(data);
}

/**
 * A baserunning event between pitches (a steal, a wild pitch, a balk...): one `kind` and the
 * runners who moved or were put out. A third out on the bases ends the at-bat unfinished; the
 * returned state already shows the next half inning.
 */
export async function recordRunnerEvent(
  gameId: string,
  kind: RunnerEventKind,
  moves: readonly RunnerMove[],
  expectedVersion: number,
  fielding: FieldingCredit[] | null = null
): Promise<GameState> {
  const args = {
    p_game_id: gameId,
    p_kind: kind,
    p_advances: moves,
    p_fielding: fielding,
    p_expected_version: expectedVersion,
  };
  const { data, error } = await withTimeout(
    supabase.rpc(
      'record_runner_event',
      args as unknown as Parameters<typeof supabase.rpc<'record_runner_event'>>[1]
    )
  );
  if (error) throw new FriendlyError(scoringErrorMessage(error));
  return parseGameState(data);
}

export async function undoLast(gameId: string, expectedVersion: number): Promise<GameState> {
  const { data, error } = await withTimeout(
    supabase.rpc('undo_last', { p_game_id: gameId, p_expected_version: expectedVersion })
  );
  if (error) throw new FriendlyError(scoringErrorMessage(error));
  return parseGameState(data);
}

export async function endGame(gameId: string, expectedVersion: number): Promise<GameState> {
  const { data, error } = await withTimeout(
    supabase.rpc('end_game', { p_game_id: gameId, p_expected_version: expectedVersion })
  );
  if (error) throw new FriendlyError(scoringErrorMessage(error));
  return parseGameState(data);
}

/**
 * Puts the new state in the cache straight away, then refetches the game queries.
 *
 * On failure the write may still have been recorded (a lost response, a timeout), so the
 * mutation does not settle until the game state has been refetched: the screen stays locked
 * until it shows what the server really has, and a retry is made against the true count.
 * The wait is capped so a dead connection cannot hold the screen forever.
 */
function useStateMutation<TVars>(
  gameId: string,
  mutationFn: (vars: TVars) => Promise<GameState>,
  extraKeys: readonly (readonly unknown[])[] = [],
  /** `totals`: a play in a game still going, which only moves the score. `all`: the game ended, so standings and stats move too. */
  refresh: 'totals' | 'all' = 'totals'
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (state) => {
      queryClient.setQueryData(gameStateKey(gameId), state);
      // Background refetches: the cache already holds the new state, so do not wait on them.
      // The play-by-play too: the Realtime echo may arrive after the screen stopped listening
      // (the game just ended) or never (no connection).
      for (const queryKey of [
        gameStateKey(gameId),
        allGamesKey,
        boxScoreKey(gameId),
        playByPlayKey(gameId),
        ...extraKeys,
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
      // Season stats count only final and forfeited games, so play in a live game moves just the totals.
      void (refresh === 'all' ? invalidateGameDerived(queryClient) : invalidateGameTotals(queryClient));
    },
    onError: () => {
      // The write may have gone through, so what hangs off it (the lineups after a substitution)
      // refreshes too; only the game state is waited for.
      for (const queryKey of extraKeys) void queryClient.invalidateQueries({ queryKey });
      return settleWithin(
        queryClient.refetchQueries({ queryKey: gameStateKey(gameId) }),
        SCORING_TIMEOUT_MS
      );
    },
  });
}

/** `expectedVersion` is the version the screen's input began from, not whatever the cache holds now. */
export function useRecordPitch(gameId: string) {
  return useStateMutation(
    gameId,
    (vars: { outcome: PitchOutcome; zone: PitchZone | null; expectedVersion: number }) =>
      recordPitch(gameId, vars.outcome, vars.zone, vars.expectedVersion)
  );
}

export function useRecordFreeBase(gameId: string) {
  return useStateMutation(
    gameId,
    (vars: { kind: FreeBaseKind; zone: PitchZone | null; expectedVersion: number }) =>
      recordFreeBase(gameId, vars.kind, vars.zone, vars.expectedVersion)
  );
}

export function useRecordBallInPlay(gameId: string) {
  return useStateMutation(
    gameId,
    (vars: { play: BallInPlayArgs; expectedVersion: number }) =>
      recordBallInPlay(gameId, vars.play, vars.expectedVersion)
  );
}

export function useRecordRunnerEvent(gameId: string) {
  return useStateMutation(
    gameId,
    (vars: {
      kind: RunnerEventKind;
      moves: readonly RunnerMove[];
      expectedVersion: number;
      fielding?: FieldingCredit[] | null;
    }) => recordRunnerEvent(gameId, vars.kind, vars.moves, vars.expectedVersion, vars.fielding ?? null)
  );
}

/** Undo can take back a substitution, so the lineups and the game roster refresh too. */
export function useUndoLast(gameId: string) {
  return useStateMutation(
    gameId,
    (vars: { expectedVersion: number }) => undoLast(gameId, vars.expectedVersion),
    [lineupsKey(gameId), gamePlayersKey(gameId), pitcherRestKey(gameId), restOverridesKey(gameId)]
  );
}

/** Ending the game refreshes the games list too (its status changes). */
export function useEndGame(gameId: string) {
  return useStateMutation(gameId, (vars: { expectedVersion: number }) =>
    endGame(gameId, vars.expectedVersion),
    [],
    'all'
  );
}

// ---------------------------------------------------------------------------
// Box score
// ---------------------------------------------------------------------------

export type BoxScoreStats = { batting: BattingStatRow[]; pitching: PitchingStatRow[] };

export async function fetchBoxScoreStats(gameId: string): Promise<BoxScoreStats> {
  const [batting, pitching] = await Promise.all([
    supabase
      .from('v_batting_stats')
      .select('player_id, ab, h, rbi, bb, k, sb, cs')
      .eq('game_id', gameId),
    supabase
      .from('v_pitching_stats')
      .select('player_id, outs_recorded, h, r, er, bb, k, pitches, wp, bk')
      .eq('game_id', gameId),
  ]);
  if (batting.error) throw new Error(`Could not load batting stats. ${messageOf(batting.error)}`);
  if (pitching.error) throw new Error(`Could not load pitching stats. ${messageOf(pitching.error)}`);
  return { batting: batting.data, pitching: pitching.data };
}

type BoxScoreSources = [
  UseQueryResult<BoxScoreStats>,
  UseQueryResult<GameRoster>,
  UseQueryResult<GameTeams>,
];

/** The box score grouped by team, with the loading and error state of everything behind it. */
export function useBoxScore(gameId: string) {
  const stats = useQuery({
    queryKey: boxScoreKey(gameId),
    queryFn: () => fetchBoxScoreStats(gameId),
  });
  const roster = useGameRoster(gameId);
  const teams = useGameTeams(gameId);

  const data = useMemo(
    () =>
      stats.data && roster.data && teams.data
        ? buildBoxScore({
            batting: stats.data.batting,
            pitching: stats.data.pitching,
            teams: teams.data,
            players: roster.data.players,
            teamOf: roster.data.teamOf,
            orderOf: roster.data.orderOf,
          })
        : undefined,
    [stats.data, roster.data, teams.data]
  );

  const sources: BoxScoreSources = [stats, roster, teams];
  const failed = sources.filter((q) => q.isError);
  return {
    data,
    isPending: sources.some((q) => q.isPending),
    isError: failed.length > 0,
    error: failed.find((q) => q.error)?.error ?? null,
    refetch: () => failed.forEach((q) => void q.refetch()),
  };
}

/** The play-by-play feed of a game (`v_play_by_play`); the live view invalidates it on every event. */
export const playByPlayKey = (gameId: string) => ['play-by-play', gameId] as const;

export async function fetchPlayByPlay(gameId: string): Promise<PlayByPlayRow[]> {
  const { data, error } = await supabase
    .from('v_play_by_play')
    .select('*')
    .eq('game_id', gameId)
    .order('seq', { ascending: false });
  if (error) throw new Error(`Could not load the play-by-play. ${messageOf(error)}`);
  return data ?? [];
}

export function usePlayByPlay(gameId: string): UseQueryResult<PlayByPlayRow[]> {
  return useQuery({ queryKey: playByPlayKey(gameId), queryFn: () => fetchPlayByPlay(gameId) });
}

// ---------------------------------------------------------------------------
// Substitutions
// ---------------------------------------------------------------------------

export type LineupEntry = { batting_order: number; player_id: string };

/** The team's current batting order, with substitutions applied (the `_lineup` RPC). */
export async function fetchLineup(gameId: string, teamId: string): Promise<LineupEntry[]> {
  const { data, error } = await supabase.rpc('_lineup', { p_game_id: gameId, p_team_id: teamId });
  if (error) throw new Error(`Could not load the lineup. ${messageOf(error)}`);
  return [...data].sort((a, b) => a.batting_order - b.batting_order);
}

export function useLineup(gameId: string, teamId: string | null): UseQueryResult<LineupEntry[]> {
  return useQuery({
    queryKey: lineupKey(gameId, teamId ?? ''),
    queryFn: () => fetchLineup(gameId, teamId ?? ''),
    enabled: teamId !== null,
  });
}

/**
 * The team's pitcher in the game right now: the player with the open pitching appearance.
 * He need not be in the batting order (he was pinch-hit for, or the team uses a DH), so a
 * pitching change reads him from here rather than from the lineup. Null when nobody is.
 */
export async function fetchCurrentPitcher(gameId: string, teamId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('pitching_appearances')
    .select('pitcher_id')
    .eq('game_id', gameId)
    .eq('team_id', teamId)
    .is('exited_event_id', null)
    .maybeSingle();
  if (error) throw new Error(`Could not load the current pitcher. ${messageOf(error)}`);
  return data?.pitcher_id ?? null;
}

export function useCurrentPitcher(
  gameId: string,
  teamId: string | null,
  enabled = true
): UseQueryResult<string | null> {
  return useQuery({
    queryKey: currentPitcherKey(gameId, teamId ?? ''),
    queryFn: () => fetchCurrentPitcher(gameId, teamId ?? ''),
    enabled: enabled && teamId !== null,
  });
}

export type SubstituteArgs = {
  teamId: string;
  playerOut: string;
  playerIn: string;
  subType: SubType;
  /** Null when the substitution does not change the position. */
  newPosition: string | null;
  /**
   * League staff only, and for a pitching change that brings in a pitcher who must rest: why he
   * pitches anyway. The database trims it and keeps 1 to 200 characters; it refuses anyone else.
   */
  restOverrideReason?: string;
};

export async function substitute(
  gameId: string,
  sub: SubstituteArgs,
  expectedVersion: number
): Promise<GameState> {
  const args = {
    p_expected_version: expectedVersion,
    p_game_id: gameId,
    p_team_id: sub.teamId,
    p_player_out: sub.playerOut,
    p_player_in: sub.playerIn,
    p_sub_type: sub.subType,
    p_new_position: sub.newPosition,
    ...(sub.restOverrideReason === undefined ? {} : { p_rest_override_reason: sub.restOverrideReason }),
  };
  const { data, error } = await withTimeout(
    supabase.rpc(
      'substitute',
      args as unknown as Parameters<typeof supabase.rpc<'substitute'>>[1]
    )
  );
  if (error) throw new FriendlyError(substitutionErrorMessage(error));
  return parseGameState(data);
}

/** Like the other writes: versioned, time-limited, and it settles only after the state is refetched. */
export function useSubstitute(gameId: string) {
  return useStateMutation(
    gameId,
    (vars: { sub: SubstituteArgs; expectedVersion: number }) =>
      substitute(gameId, vars.sub, vars.expectedVersion),
    [gamePlayersKey(gameId), lineupsKey(gameId), pitcherRestKey(gameId), restOverridesKey(gameId)]
  );
}

// ---------------------------------------------------------------------------
// Pitcher rest
// ---------------------------------------------------------------------------

/** Player id to the first league-local date (`YYYY-MM-DD`) he may pitch again. Only resting players are in it. */
export type PitcherRestMap = ReadonlyMap<string, string>;

export async function fetchPitcherRest(gameId: string): Promise<PitcherRestMap> {
  const { data, error } = await supabase.rpc('game_pitcher_rest', { p_game_id: gameId });
  if (error) throw new Error(`Could not load pitcher rest. ${messageOf(error)}`);
  return new Map(data.map((row) => [row.player_id, row.eligible_on] as const));
}

/**
 * Who on either roster must still rest in this game (`game_pitcher_rest`: the Task 4 rule, which
 * applies only to a game with pitch rules and only to a pitcher who threw a pitch in the earlier
 * game). The database refuses such a pitcher anyway; this lets the screens say so first.
 */
export function useGamePitcherRest(gameId: string): UseQueryResult<PitcherRestMap> {
  return useQuery({ queryKey: pitcherRestKey(gameId), queryFn: () => fetchPitcherRest(gameId) });
}

export type RestOverride = { pitcherId: string; reason: string; createdAt: string };

export async function fetchRestOverrides(gameId: string): Promise<RestOverride[]> {
  const { data, error } = await supabase
    .from('pitcher_rest_overrides')
    .select('pitcher_id, reason, created_at')
    .eq('game_id', gameId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(`Could not load rest overrides. ${messageOf(error)}`);
  return data.map((row) => ({ pitcherId: row.pitcher_id, reason: row.reason, createdAt: row.created_at }));
}

/** Every rest override league staff recorded in the game: visible to all league members. */
export function useRestOverrides(gameId: string): UseQueryResult<RestOverride[]> {
  return useQuery({ queryKey: restOverridesKey(gameId), queryFn: () => fetchRestOverrides(gameId) });
}

// ---------------------------------------------------------------------------
// Lineups of a scheduled game, and starting it
// ---------------------------------------------------------------------------

/** Both teams' starting lineups, under `['lineup', gameId]` so a save or a team change refreshes it. */
export const lineupSlotsKey = (gameId: string) => ['lineup', gameId, 'slots'] as const;

/** Team id to its starting slots, in batting order. A team with no lineup has no key. */
export type LineupSlotsByTeam = Readonly<Record<string, LineupSlot[]>>;

/** The game's starting lineup slots (not substitutions), grouped by team. */
export async function fetchLineupSlots(gameId: string): Promise<LineupSlotsByTeam> {
  const { data, error } = await supabase
    .from('lineup_slots')
    .select('team_id, batting_order, player_id, fielding_position')
    .eq('game_id', gameId);
  if (error) throw new Error(`Could not load the lineups. ${messageOf(error)}`);
  const byTeam: Record<string, LineupSlot[]> = {};
  for (const row of [...data].sort((a, b) => a.batting_order - b.batting_order)) {
    (byTeam[row.team_id] ??= []).push({
      batting_order: row.batting_order,
      player_id: row.player_id,
      fielding_position: row.fielding_position,
    });
  }
  return byTeam;
}

export function useLineupSlots(gameId: string): UseQueryResult<LineupSlotsByTeam> {
  return useQuery({ queryKey: lineupSlotsKey(gameId), queryFn: () => fetchLineupSlots(gameId) });
}

/**
 * Replaces one team's starting lineup with `save_lineup` (one transaction; an empty array clears
 * it). A refusal rejects with the database error itself, so the screen can map its code with
 * `saveLineupErrorMessage`. Either way the lineups and the game roster refetch: a refusal usually
 * means the screen was stale.
 */
export function useSaveLineup(gameId: string, teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // `expectedSlots` is the lineup the edit began from; the database refuses (40001) if it changed since.
    mutationFn: async (vars: { slots: LineupSlot[]; expectedSlots: LineupSlot[] }) => {
      const { error } = await supabase.rpc('save_lineup', {
        p_game_id: gameId,
        p_team_id: teamId,
        p_slots: vars.slots,
        p_expected_slots: vars.expectedSlots,
      });
      if (error) throw error;
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: lineupsKey(gameId) }),
        queryClient.invalidateQueries({ queryKey: gamePlayersKey(gameId) }),
      ]),
  });
}

export type StartScheduledGameVars = { restOverrideReason?: string };

/**
 * Starts a scheduled game with `start_game` (the scorer: league staff or the scorer team's
 * staff). On success the returned state goes into the cache; the games list, the state and the
 * game row (its status) refetch, after a refusal too. A refusal rejects with the database error,
 * for `startGameErrorMessage`. League staff may pass `restOverrideReason` to start a game whose
 * starting pitcher must rest; the database refuses it from anyone else.
 */
export function useStartScheduledGame(gameId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars: StartScheduledGameVars | void) => {
      const reason = vars?.restOverrideReason;
      const { data, error } = await supabase.rpc(
        'start_game',
        reason === undefined ? { p_game_id: gameId } : { p_game_id: gameId, p_rest_override_reason: reason }
      );
      if (error) throw error;
      return parseGameState(data);
    },
    onSuccess: (state) => queryClient.setQueryData(gameStateKey(gameId), state),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: allGamesKey }),
        invalidateGameDerived(queryClient),
        queryClient.invalidateQueries({ queryKey: gameStateKey(gameId) }),
        queryClient.invalidateQueries({ queryKey: gameTeamsKey(gameId) }),
        queryClient.invalidateQueries({ queryKey: pitcherRestKey(gameId) }),
        queryClient.invalidateQueries({ queryKey: restOverridesKey(gameId) }),
      ]),
  });
}

// ---------------------------------------------------------------------------
// Name-only sides: naming a slot, adding a batter
// ---------------------------------------------------------------------------

export const lightRosterKey = (teamId: string) => ['light-roster', teamId] as const;

export async function fetchLightRoster(teamId: string): Promise<LightRosterPick[]> {
  const { data, error } = await supabase.rpc('light_roster', { p_team: teamId });
  if (error) throw new Error(`Could not load the players. ${messageOf(error)}`);
  return (data ?? []).map((row) => ({
    playerId: row.player_id,
    firstName: row.first_name,
    lastName: row.last_name,
    jersey: row.jersey_number,
    lastSeen: row.last_seen,
  }));
}

/** Players a name-only team has used before, newest first: the naming sheet's quick picks. */
export function useLightRoster(teamId: string | null): UseQueryResult<LightRosterPick[]> {
  return useQuery({
    queryKey: lightRosterKey(teamId ?? ''),
    queryFn: () => fetchLightRoster(teamId ?? ''),
    enabled: teamId !== null,
  });
}

export type NameSlotVars = {
  teamId: string;
  /** 1 and up bat; 0 is the pitcher, allowed once the game has started. */
  slot: number;
  expectedVersion: number;
  /** A player the team has used before (a quick pick). Typing instead always makes a new player. */
  playerId?: string;
  firstName?: string;
  lastName?: string;
  jersey?: string;
};

const NAME_SLOT_FALLBACK = "Couldn't save that name. Check the connection and try again.";
const ADD_SLOT_FALLBACK = "Couldn't add a batter. Check the connection and try again.";

export async function nameLineupSlot(gameId: string, vars: NameSlotVars): Promise<string> {
  const { data, error } = await withTimeout(
    supabase.rpc('name_lineup_slot', {
      p_game_id: gameId,
      p_team_id: vars.teamId,
      p_slot: vars.slot,
      p_expected_version: vars.expectedVersion,
      p_player_id: vars.playerId,
      p_first_name: vars.firstName,
      p_last_name: vars.lastName,
      p_jersey: vars.jersey,
    })
  );
  if (error) throw new FriendlyError(slotWriteErrorMessage(error, STALE_STATE_MESSAGE, NAME_SLOT_FALLBACK));
  return data;
}

export async function addLineupSlot(
  gameId: string,
  vars: { teamId: string; expectedVersion: number }
): Promise<number> {
  const { data, error } = await withTimeout(
    supabase.rpc('add_lineup_slot', {
      p_game_id: gameId,
      p_team_id: vars.teamId,
      p_expected_version: vars.expectedVersion,
    })
  );
  if (error) throw new FriendlyError(slotWriteErrorMessage(error, STALE_STATE_MESSAGE, ADD_SLOT_FALLBACK));
  return data;
}

/**
 * A rename writes no game event, so Realtime does not announce it (D-93): after either write the
 * game state, the names and the feeds are refetched here. A stale write (40001) wrote nothing, and
 * the game state is refetched so the screen shows what the server has.
 */
function useSlotMutation<TVars>(gameId: string, mutationFn: (vars: TVars) => Promise<unknown>) {
  const queryClient = useQueryClient();
  const refresh = () => {
    for (const queryKey of [
      gameStateKey(gameId),
      gamePlayersKey(gameId),
      lineupsKey(gameId),
      boxScoreKey(gameId),
      playByPlayKey(gameId),
      ['light-roster'],
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
  return useMutation({
    mutationFn,
    onSuccess: refresh,
    onError: (error) => {
      if (error instanceof FriendlyError && error.message === STALE_STATE_MESSAGE) refresh();
    },
  });
}

export function useNameSlot(gameId: string) {
  return useSlotMutation(gameId, (vars: NameSlotVars) => nameLineupSlot(gameId, vars));
}

export function useAddSlot(gameId: string) {
  return useSlotMutation(gameId, (vars: { teamId: string; expectedVersion: number }) =>
    addLineupSlot(gameId, vars)
  );
}
