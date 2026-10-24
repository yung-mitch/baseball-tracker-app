import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { newId } from '@/lib/ids';
import { useLeague } from '@/lib/league-context';
import { currentSeasonQuery, NO_LEAGUE_MESSAGE, requireSeasonScope } from '@/lib/season';
import { supabase } from '@/lib/supabase';

export const POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH', 'EH'] as const;
export type Position = (typeof POSITIONS)[number];
export type Bats = 'L' | 'R' | 'S';
export type Throws = 'L' | 'R';

/** The active league's teams. */
export const teamsKey = (leagueId: string) => ['teams', leagueId] as const;
/** A team's roster in the current season of the league. */
export const playersKey = (leagueId: string, teamId: string) =>
  ['players', leagueId, teamId] as const;
/** The prefix of every team's roster in a league: invalidating it refetches them all. */
export const playersPrefix = (leagueId: string) => ['players', leagueId] as const;

/** The active league's id, or null when the user is in no league. */
function useActiveLeagueId(): string | null {
  return useLeague().activeLeague?.id ?? null;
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
};

/** The `teams` columns behind `Team`. */
export const TEAM_COLUMNS = 'id, name, short_name, abbreviation, primary_color, secondary_color';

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
      }));
    },
  });
}

/** Sorts numerically by jersey number (numberless players last), then by name. */
export function sortRoster(players: RosterPlayer[]): RosterPlayer[] {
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
 * A team's active, non-deleted roster entries in the current season of the active league,
 * joined to their (non-deleted) players. Empty when the league has no current season.
 * Idle while there is no active league.
 */
export function usePlayers(teamId: string) {
  const leagueId = useActiveLeagueId();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: playersKey(leagueId ?? '', teamId),
    enabled: leagueId !== null,
    queryFn: async (): Promise<RosterPlayer[]> => {
      const season = await queryClient.ensureQueryData(currentSeasonQuery(leagueId ?? ''));
      if (!season) return [];
      const { data, error } = await supabase
        .from('roster_entries')
        .select(
          'id, jersey_number, primary_position, player:players!roster_entries_player_id_fkey!inner(id, first_name, last_name, bats, throws)'
        )
        .eq('team_id', teamId)
        .eq('season_id', season.id)
        .eq('active', true)
        .is('deleted_at', null)
        .is('player.deleted_at', null);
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
        }))
      );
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
      if (!leagueId) throw new Error(NO_LEAGUE_MESSAGE);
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

/** Creates a player in the active league and puts them on a team's current-season roster. */
export function useCreatePlayer() {
  const queryClient = useQueryClient();
  const activeLeagueId = useActiveLeagueId();

  return useMutation({
    mutationFn: async (input: CreatePlayerInput) => {
      const { seasonId, leagueId } = await requireSeasonScope(queryClient, activeLeagueId);
      const playerId = newId();
      const fullName = `${input.firstName.trim()} ${input.lastName.trim()}`;

      const { error: playerError } = await supabase.from('players').insert({
        id: playerId,
        league_id: leagueId,
        first_name: input.firstName.trim(),
        last_name: input.lastName.trim(),
        bats: input.bats ?? null,
        throws: input.throws ?? null,
      });
      if (playerError) throw playerError;

      const { error: entryError } = await supabase.from('roster_entries').insert({
        id: newId(),
        team_id: input.teamId,
        season_id: seasonId,
        player_id: playerId,
        jersey_number: input.jerseyNumber?.trim() || null,
        primary_position: input.primaryPosition ?? null,
      });
      if (entryError) {
        // Two inserts, no transaction: hide the orphaned player so a retry does
        // not leave a duplicate. Best effort; the original error is what matters.
        await supabase
          .from('players')
          .update({ deleted_at: new Date().toISOString() })
          .eq('id', playerId);
        throw new Error(
          `Could not add ${fullName} to the roster, so nothing was saved. ${entryError.message}`
        );
      }
      return playerId;
    },
    onSuccess: (_id, input) =>
      queryClient.invalidateQueries({ queryKey: playersKey(activeLeagueId ?? '', input.teamId) }),
  });
}
