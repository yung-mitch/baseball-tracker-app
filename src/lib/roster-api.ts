import {
  useMutation,
  useQuery,
  useQueryClient,
  type Query,
  type UseQueryResult,
} from '@tanstack/react-query';

import { newId } from '@/lib/ids';
import { useLeague } from '@/lib/league-context';
import { FriendlyError } from '@/lib/friendly-error';
import {
  PlayerNotRosteredError,
  rosterErrorMessage,
  SEASON_CHANGED_MESSAGE,
  validatePlayerInput,
  validateRosterEntry,
  type Bats,
  type LeaguePlayer,
  type PlayerHistoryEntry,
  type PlayerInput,
  type Position,
  type RosterEntryInput,
  type RosterEntryRef,
  type Throws,
} from '@/lib/roster';
import { NO_LEAGUE_MESSAGE, requireSeasonScope, useCurrentSeason, type Season } from '@/lib/season';
import { supabase } from '@/lib/supabase';

export { POSITIONS, type Bats, type Position, type Throws } from '@/lib/roster';

/** The active league's teams. */
export const teamsKey = (leagueId: string) => ['teams', leagueId] as const;
/**
 * A team's roster in one season of the league. `seasonId` is `''` when the roster was asked for
 * the current season and the league has none (the roster is then empty).
 */
export const playersKey = (leagueId: string, teamId: string, seasonId: string) =>
  ['players', leagueId, teamId, seasonId] as const;
/** The league's player directory, with each player's teams in the current season (`''`: none). */
export const leaguePlayersKey = (leagueId: string, seasonId: string) =>
  ['players', leagueId, 'directory', seasonId] as const;
/** One player's details and roster history. */
export const playerKey = (leagueId: string, playerId: string) =>
  ['players', leagueId, 'player', playerId] as const;
/**
 * The prefix of every player and roster query in a league (every team's roster in every season,
 * the directory and each player's page): invalidating it refetches them all.
 */
export const playersPrefix = (leagueId: string) => ['players', leagueId] as const;

/** Prefix of every game's roster (`['game-players', gameId]`): names and jerseys show there. */
const ALL_GAME_PLAYERS_KEY = ['game-players'] as const;

/** The active league's id, or null when the user is in no league. */
function useActiveLeagueId(): string | null {
  return useLeague().activeLeague?.id ?? null;
}

function requireLeague(leagueId: string | null): string {
  if (!leagueId) throw new FriendlyError(NO_LEAGUE_MESSAGE);
  return leagueId;
}

const notAllowed = (message: string) => Object.assign(new Error(message), { code: '42501' });

/** The first message of a failed form check, as a plain error (no code: the text is already friendly). */
function invalid(errors: Record<string, string | undefined>): Error {
  return new FriendlyError(Object.values(errors).find(Boolean) ?? "Those details aren't valid.");
}

export type Team = {
  id: string;
  name: string;
  shortName: string | null;
  /** 1 to 4 of A-Z and 0-9, or null (badges then show `defaultAbbreviation`). */
  abbreviation: string | null;
  /** `#RRGGBB`, or null (badges then use the theme accent). */
  primaryColor: string | null;
  secondaryColor: string | null;
  /** Whether team admins and viewers may invite viewers (`teams.viewer_invites_enabled`, G6). */
  viewerInvitesEnabled: boolean;
};

/** The `teams` columns behind `Team`. */
export const TEAM_COLUMNS =
  'id, name, short_name, abbreviation, primary_color, secondary_color, viewer_invites_enabled';

export type RosterPlayer = {
  entryId: string;
  playerId: string;
  firstName: string;
  lastName: string;
  jerseyNumber: string | null;
  primaryPosition: string | null;
  bats: string | null;
  throws: string | null;
};

/** A live roster entry with its team, season and whether it is active (`canEditRosterEntry`). */
export type RosterEntry = RosterPlayer & RosterEntryRef;

/** The active league's live teams, by name. Idle while there is no active league. */
export function useTeams() {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: teamsKey(leagueId ?? ''),
    enabled: leagueId !== null,
    queryFn: async (): Promise<Team[]> => {
      const { data, error } = await supabase
        .from('teams')
        .select(TEAM_COLUMNS)
        .eq('league_id', leagueId ?? '')
        .is('deleted_at', null)
        .order('name', { ascending: true });
      if (error) throw error;
      return data.map((t) => ({
        id: t.id,
        name: t.name,
        shortName: t.short_name,
        abbreviation: t.abbreviation,
        primaryColor: t.primary_color,
        secondaryColor: t.secondary_color,
        viewerInvitesEnabled: t.viewer_invites_enabled,
      }));
    },
  });
}

/** Sorts numerically by jersey number (numberless players last), then by name. */
export function sortRoster<T extends RosterPlayer>(players: T[]): T[] {
  const jersey = (p: RosterPlayer) => {
    const n = p.jerseyNumber === null ? NaN : Number.parseInt(p.jerseyNumber, 10);
    return Number.isNaN(n) ? Number.POSITIVE_INFINITY : n;
  };
  return [...players].sort((a, b) => {
    const ja = jersey(a);
    const jb = jersey(b);
    if (ja !== jb) return ja < jb ? -1 : 1;
    return a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);
  });
}

/**
 * The season a roster or directory query is for: `seasonId` when given, otherwise the league's
 * current season from `useCurrentSeason` (null when it has none). `ready` once that is known.
 */
type SeasonChoice = {
  seasonId: string | null;
  ready: boolean;
  current: UseQueryResult<Season | null>;
  /** The current season could not be loaded (only when no `seasonId` was given). */
  failed: boolean;
};

function useSeasonChoice(seasonId: string | undefined): SeasonChoice {
  const current = useCurrentSeason();
  if (seasonId !== undefined) return { seasonId, ready: true, current, failed: false };
  // A season already loaded stays usable when a later refetch of it fails.
  const known = current.data !== undefined;
  return {
    seasonId: current.data?.id ?? null,
    ready: known,
    current,
    failed: !known && current.isError,
  };
}

/**
 * While the current season cannot be loaded, a query that waits for it reports that failure
 * (instead of loading forever), and its retry refetches the season.
 */
function withSeasonError<T>(query: UseQueryResult<T>, season: SeasonChoice): UseQueryResult<T> {
  if (!season.failed) return query;
  return {
    ...query,
    status: 'error',
    isPending: false,
    isError: true,
    isLoadingError: true,
    error: season.current.error,
    refetch: season.current.refetch,
  } as unknown as UseQueryResult<T>;
}

/** A team's live entries in a season (active or not), joined to their live players. */
async function fetchRoster(teamId: string, seasonId: string): Promise<RosterEntry[]> {
  const { data, error } = await supabase
    .from('roster_entries')
    .select(
      'id, team_id, season_id, jersey_number, primary_position, active, player:players!roster_entries_player_id_fkey!inner(id, first_name, last_name, bats, throws, entries:roster_entries!roster_entries_player_id_fkey(team_id))'
    )
    .eq('team_id', teamId)
    .eq('season_id', seasonId)
    .is('deleted_at', null)
    .is('player.deleted_at', null)
    // The player's live, active entries in this season, for `activeElsewhere`.
    .eq('player.entries.season_id', seasonId)
    .eq('player.entries.active', true)
    .is('player.entries.deleted_at', null);
  if (error) throw error;
  return sortRoster(
    data.map((row) => ({
      entryId: row.id,
      playerId: row.player.id,
      firstName: row.player.first_name,
      lastName: row.player.last_name,
      jerseyNumber: row.jersey_number,
      primaryPosition: row.primary_position,
      bats: row.player.bats,
      throws: row.player.throws,
      teamId: row.team_id,
      seasonId: row.season_id,
      active: row.active,
      activeElsewhere: row.player.entries.some((e) => e.team_id !== row.team_id),
    }))
  );
}

const activeOnly = (rows: RosterEntry[]) => rows.filter((r) => r.active);
const everyEntry = (rows: RosterEntry[]) => rows;

/**
 * While another season of the same team loads, keep showing the season already on screen, so the
 * team screen's season picker doesn't flash. Never across teams, and used only by
 * `useTeamRoster`: a lineup, substitution or new-game picker (`usePlayers`) must never offer
 * another team's players, or last season's, even for a moment.
 */
function sameTeamPlaceholder(teamId: string) {
  return (
    previous: RosterEntry[] | undefined,
    previousQuery: Query<RosterEntry[], Error, RosterEntry[], readonly unknown[]> | undefined
  ) => (previousQuery?.queryKey[2] === teamId ? previous : undefined);
}

function useRoster(
  teamId: string,
  seasonId: string | undefined,
  select: (rows: RosterEntry[]) => RosterEntry[],
  keepPreviousSeason: boolean
): UseQueryResult<RosterEntry[]> {
  const leagueId = useActiveLeagueId();
  const season = useSeasonChoice(seasonId);
  const query = useQuery({
    queryKey: playersKey(leagueId ?? '', teamId, season.seasonId ?? ''),
    enabled: leagueId !== null && season.ready,
    queryFn: () => (season.seasonId ? fetchRoster(teamId, season.seasonId) : Promise.resolve([])),
    placeholderData: keepPreviousSeason ? sameTeamPlaceholder(teamId) : undefined,
    select,
  });
  return withSeasonError(query, season);
}

/**
 * A team's active roster in a season of the active league (the current season by default, from
 * `useCurrentSeason`), as lineups and substitutions pick from it. Empty when the league has no
 * current season. Idle while there is no active league.
 */
export function usePlayers(teamId: string, seasonId?: string): UseQueryResult<RosterEntry[]> {
  return useRoster(teamId, seasonId, activeOnly, false);
}

/**
 * Every live entry of a team's roster in a season, inactive ones included, for the team screen.
 * The same query (and cache entry) as `usePlayers`, but while another season of the team loads it
 * keeps showing the previous one (`sameTeamPlaceholder`).
 */
export function useTeamRoster(teamId: string, seasonId?: string): UseQueryResult<RosterEntry[]> {
  return useRoster(teamId, seasonId, everyEntry, true);
}

/**
 * The live players of the active league, by last then first name, each with their live entries
 * in the current season (`currentTeams`). Every member reads it (RLS `players_select`). Entries
 * on a soft-deleted team count too, as they do for `roster_entries_no_poach` and for
 * `fetchRoster`'s `activeElsewhere`, so `addToRosterCandidates` never offers a player the
 * database would refuse as a poach.
 */
export function useLeaguePlayers(): UseQueryResult<LeaguePlayer[]> {
  const leagueId = useActiveLeagueId();
  const season = useSeasonChoice(undefined);
  const query = useQuery({
    queryKey: leaguePlayersKey(leagueId ?? '', season.seasonId ?? ''),
    enabled: leagueId !== null && season.ready,
    queryFn: async (): Promise<LeaguePlayer[]> => {
      const { data, error } = await supabase
        .from('players')
        .select(
          'id, first_name, last_name, bats, throws, birthdate, entries:roster_entries!roster_entries_player_id_fkey(team_id, season_id, jersey_number, active, deleted_at, team:teams!roster_entries_team_id_fkey(name))'
        )
        .eq('league_id', leagueId ?? '')
        .is('deleted_at', null)
        .order('last_name', { ascending: true })
        .order('first_name', { ascending: true });
      if (error) throw error;
      return data.map((p) => ({
        id: p.id,
        firstName: p.first_name,
        lastName: p.last_name,
        bats: p.bats as Bats | null,
        throws: p.throws as Throws | null,
        birthdate: p.birthdate,
        currentTeams: p.entries
          .filter((e) => season.seasonId !== null && e.season_id === season.seasonId && e.deleted_at === null)
          .map((e) => ({
            teamId: e.team_id,
            teamName: e.team.name,
            jerseyNumber: e.jersey_number,
            active: e.active,
          })),
      }));
    },
  });
  return withSeasonError(query, season);
}

/** A player's details and every live roster entry they have had, with team and season. */
export type PlayerDetails = Omit<LeaguePlayer, 'currentTeams'> & { history: PlayerHistoryEntry[] };

/** One live player of the active league, or null when there is none with that id. */
export function usePlayer(playerId: string): UseQueryResult<PlayerDetails | null> {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: playerKey(leagueId ?? '', playerId),
    enabled: leagueId !== null,
    queryFn: async (): Promise<PlayerDetails | null> => {
      const { data, error } = await supabase
        .from('players')
        .select(
          'id, first_name, last_name, bats, throws, birthdate, entries:roster_entries!roster_entries_player_id_fkey(id, team_id, season_id, jersey_number, primary_position, active, deleted_at, team:teams!roster_entries_team_id_fkey(name), season:seasons!roster_entries_season_id_fkey(name, starts_on, is_current, archived_at, deleted_at))'
        )
        .eq('id', playerId)
        .eq('league_id', leagueId ?? '')
        .is('deleted_at', null)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        id: data.id,
        firstName: data.first_name,
        lastName: data.last_name,
        bats: data.bats as Bats | null,
        throws: data.throws as Throws | null,
        birthdate: data.birthdate,
        history: data.entries
          .filter((e) => e.deleted_at === null && e.season.deleted_at === null)
          .map((e) => ({
            entryId: e.id,
            teamId: e.team_id,
            teamName: e.team.name,
            seasonId: e.season_id,
            seasonName: e.season.name,
            seasonStartsOn: e.season.starts_on,
            isCurrent: e.season.is_current,
            archived: e.season.archived_at !== null,
            jerseyNumber: e.jersey_number,
            primaryPosition: e.primary_position,
            active: e.active,
          })),
      };
    },
  });
}

export type CreateTeamInput = { name: string; shortName?: string };

/** Creates a team in the active league. */
export function useCreateTeam() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();

  return useMutation({
    mutationFn: async ({ name, shortName }: CreateTeamInput) => {
      if (!leagueId) throw new FriendlyError(NO_LEAGUE_MESSAGE);
      const id = newId();
      const { error } = await supabase.from('teams').insert({
        id,
        league_id: leagueId,
        name: name.trim(),
        short_name: shortName?.trim() || null,
      });
      if (error) throw error;
      return id;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: teamsKey(leagueId ?? '') }),
  });
}

export type CreatePlayerInput = {
  teamId: string;
  firstName: string;
  lastName: string;
  jerseyNumber?: string;
  primaryPosition?: Position | null;
  bats?: Bats | null;
  throws?: Throws | null;
};

/**
 * Creates a player in the active league and puts them on a team's current-season roster. Two
 * inserts with no transaction: when the roster entry fails, the new player is soft deleted so a
 * retry does not leave a duplicate. That cleanup is checked: a manager can never do it
 * (`players_soft_delete_guard` is league staff only, and `can_edit_player` needs the entry that
 * just failed, so the update matches no row), and then it throws `PlayerNotRosteredError`: the
 * player was created but not rostered, and how to roster them, instead of "nothing was saved".
 * The form must then stop offering Save, which would create a second player.
 */
export function useCreatePlayer() {
  const queryClient = useQueryClient();
  const activeLeagueId = useActiveLeagueId();

  return useMutation({
    mutationFn: async (input: CreatePlayerInput) => {
      const player = validatePlayerInput(input);
      if (player.errors) throw invalid(player.errors);
      const entry = validateRosterEntry(input);
      if (entry.errors) throw invalid(entry.errors);
      const { seasonId, leagueId } = await requireSeasonScope(queryClient, activeLeagueId);
      const playerId = newId();
      const fullName = `${player.values.first_name} ${player.values.last_name}`;

      const { error: playerError } = await supabase.from('players').insert({
        id: playerId,
        league_id: leagueId,
        first_name: player.values.first_name,
        last_name: player.values.last_name,
        bats: player.values.bats,
        throws: player.values.throws,
      });
      if (playerError) throw playerError;

      const { error: entryError } = await supabase.from('roster_entries').insert({
        id: newId(),
        team_id: input.teamId,
        season_id: seasonId,
        player_id: playerId,
        ...entry.values,
      });
      if (entryError) {
        const reason = rosterErrorMessage(entryError, 'The roster entry could not be saved.');
        if (await hideOrphanedPlayer(playerId)) {
          throw new FriendlyError(`Could not add ${fullName} to the roster, so nothing was saved. ${reason}`);
        }
        throw new PlayerNotRosteredError(
          `${fullName} was added to the league's players, but not to this roster. ${reason} ` +
            `Don't create them again: on the team's roster, choose "Add existing player" and pick ${fullName}.`,
          playerId
        );
      }
      return playerId;
    },
    // After a half-saved player too: the directory now lists them.
    onSettled: () => queryClient.invalidateQueries({ queryKey: playersPrefix(activeLeagueId ?? '') }),
  });
}

/** Soft deletes a player just created by `useCreatePlayer`. True only when a row was hidden. */
async function hideOrphanedPlayer(playerId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('players')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', playerId)
      .select('id');
    return !error && !!data && data.length > 0;
  } catch {
    return false;
  }
}

/** Refetches every roster, the directory, player pages and game rosters after a player or roster change. */
function useInvalidatePlayers() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: playersPrefix(leagueId ?? '') }),
      queryClient.invalidateQueries({ queryKey: ALL_GAME_PLAYERS_KEY }),
    ]);
}

export type UpdatePlayerInput = PlayerInput & { playerId: string };

/**
 * Saves a player's details (league staff, or the manager of a team the player is active on this
 * season: RLS `players_update`). Checked with `validatePlayerInput` first; a player RLS hides
 * matches no row, which is reported as `42501`.
 */
export function useUpdatePlayer() {
  const leagueId = useActiveLeagueId();
  const invalidatePlayers = useInvalidatePlayers();
  return useMutation({
    mutationFn: async ({ playerId, ...input }: UpdatePlayerInput) => {
      const league = requireLeague(leagueId);
      const checked = validatePlayerInput(input);
      if (checked.errors) throw invalid(checked.errors);
      const { data, error } = await supabase
        .from('players')
        .update(checked.values)
        .eq('id', playerId)
        .eq('league_id', league)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw notAllowed('Not allowed to edit this player.');
    },
    onSuccess: invalidatePlayers,
  });
}

export type UpdateRosterEntryInput = RosterEntryInput & { entryId: string; active: boolean };

/**
 * Saves a roster entry's jersey, position and active flag (the team's manager in the current
 * season, or league staff: RLS `roster_entries_update` and `roster_entries_no_poach`). Checked
 * with `validateRosterEntry` first; an entry RLS hides matches no row, reported as `42501`.
 */
export function useUpdateRosterEntry() {
  const leagueId = useActiveLeagueId();
  const invalidatePlayers = useInvalidatePlayers();
  return useMutation({
    mutationFn: async ({ entryId, active, ...input }: UpdateRosterEntryInput) => {
      requireLeague(leagueId);
      const checked = validateRosterEntry(input);
      if (checked.errors) throw invalid(checked.errors);
      const { data, error } = await supabase
        .from('roster_entries')
        .update({ ...checked.values, active })
        .eq('id', entryId)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw notAllowed('Not allowed to edit this roster entry.');
    },
    onSuccess: invalidatePlayers,
  });
}

export type AddToRosterInput = {
  playerId: string;
  teamId: string;
  /** The season the screen showed; it must still be the league's current season. */
  seasonId: string;
  jerseyNumber?: string;
  primaryPosition?: Position | null;
};

/**
 * Puts an existing league player on a team's roster in the current season. The season is checked
 * with `requireSeasonScope` first, which refetches a stale cached season: when the current season
 * has changed since the screen showed `seasonId`, nothing is written and the error says so
 * (`SEASON_CHANGED_MESSAGE`), rather than rostering into a season the user didn't pick. A second
 * live entry for the same player, team and season is refused (`23505`,
 * `roster_entries_unique_active`). The database decides who may: league staff, or the team's
 * manager for a player not active on another team this season (`roster_entries_no_poach`).
 */
export function useAddToRoster() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  const invalidatePlayers = useInvalidatePlayers();
  return useMutation({
    mutationFn: async ({ playerId, teamId, seasonId, ...input }: AddToRosterInput) => {
      const checked = validateRosterEntry(input);
      if (checked.errors) throw invalid(checked.errors);
      const scope = await requireSeasonScope(queryClient, leagueId);
      if (scope.seasonId !== seasonId) throw new FriendlyError(SEASON_CHANGED_MESSAGE);
      const { error } = await supabase.from('roster_entries').insert({
        id: newId(),
        team_id: teamId,
        season_id: scope.seasonId,
        player_id: playerId,
        ...checked.values,
      });
      if (error) throw error;
    },
    onSuccess: invalidatePlayers,
  });
}

export type TransferPlayerInput = {
  playerId: string;
  toTeamId: string;
  /** The season to transfer in, as the screen was opened with it (not necessarily the current one). */
  seasonId: string;
  /** Blank or absent: the database keeps the jersey of the entry they leave. */
  jerseyNumber?: string;
  /** Absent: the database keeps the position of the entry they leave. */
  primaryPosition?: Position | null;
};

/**
 * Moves a player to another team for a season with `transfer_player` (league staff only): their
 * active entries on other teams that season end, and one on `toTeamId` starts, in one
 * transaction. Games already started are never changed. The jersey and position are checked with
 * `validateRosterEntry` first, and a blank one is not sent, so the database keeps the old
 * entry's. Resolves to the new entry's id. The database decides everything else (`42501`,
 * `22023`, `55000`: see `transferErrorMessage`). Refreshes every roster, the directory, player
 * pages, game rosters and the teams list.
 */
export function useTransferPlayer() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  const invalidatePlayers = useInvalidatePlayers();
  return useMutation({
    mutationFn: async ({ playerId, toTeamId, seasonId, jerseyNumber, primaryPosition }: TransferPlayerInput) => {
      requireLeague(leagueId);
      const checked = validateRosterEntry({ jerseyNumber, primaryPosition });
      if (checked.errors) throw invalid(checked.errors);
      const { jersey_number, primary_position } = checked.values;
      const { data, error } = await supabase.rpc('transfer_player', {
        p_player: playerId,
        p_to_team: toTeamId,
        p_season: seasonId,
        ...(jersey_number ? { p_jersey_number: jersey_number } : {}),
        ...(primary_position ? { p_primary_position: primary_position } : {}),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () =>
      Promise.all([invalidatePlayers(), queryClient.invalidateQueries({ queryKey: teamsKey(leagueId ?? '') })]),
  });
}
