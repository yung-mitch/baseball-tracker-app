import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useUserId } from '@/lib/auth';
import { newId } from '@/lib/ids';
import { getOrCreateDefaultSeason } from '@/lib/season';
import { supabase } from '@/lib/supabase';

export const POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH', 'EH'] as const;
export type Position = (typeof POSITIONS)[number];
export type Bats = 'L' | 'R' | 'S';
export type Throws = 'L' | 'R';

export const teamsKey = () => ['teams'] as const;
export const playersKey = (teamId: string) => ['players', teamId] as const;

export type Team = { id: string; name: string; shortName: string | null };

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

export function useTeams() {
  return useQuery({
    queryKey: teamsKey(),
    queryFn: async (): Promise<Team[]> => {
      const { data, error } = await supabase
        .from('teams')
        .select('id, name, short_name')
        .is('deleted_at', null)
        .order('name', { ascending: true });
      if (error) throw error;
      return data.map((t) => ({ id: t.id, name: t.name, shortName: t.short_name }));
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

/** Active, non-deleted roster entries for a team, joined to their (non-deleted) players. */
export function usePlayers(teamId: string) {
  return useQuery({
    queryKey: playersKey(teamId),
    queryFn: async (): Promise<RosterPlayer[]> => {
      const { data, error } = await supabase
        .from('roster_entries')
        .select(
          'id, jersey_number, primary_position, player:players!roster_entries_player_id_fkey!inner(id, first_name, last_name, bats, throws)'
        )
        .eq('team_id', teamId)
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

function requireUser(userId: string | null): string {
  if (!userId) throw new Error('You must be signed in.');
  return userId;
}

export type CreateTeamInput = { name: string; shortName?: string };

export function useCreateTeam() {
  const queryClient = useQueryClient();
  const userId = useUserId();

  return useMutation({
    mutationFn: async ({ name, shortName }: CreateTeamInput) => {
      const ownerId = requireUser(userId);
      const id = newId();
      const { error } = await supabase.from('teams').insert({
        id,
        owner_id: ownerId,
        name: name.trim(),
        short_name: shortName?.trim() || null,
      });
      if (error) throw error;
      return id;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: teamsKey() }),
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

export function useCreatePlayer() {
  const queryClient = useQueryClient();
  const userId = useUserId();

  return useMutation({
    mutationFn: async (input: CreatePlayerInput) => {
      const ownerId = requireUser(userId);
      const seasonId = await getOrCreateDefaultSeason();
      const playerId = newId();
      const fullName = `${input.firstName.trim()} ${input.lastName.trim()}`;

      const { error: playerError } = await supabase.from('players').insert({
        id: playerId,
        owner_id: ownerId,
        first_name: input.firstName.trim(),
        last_name: input.lastName.trim(),
        bats: input.bats ?? null,
        throws: input.throws ?? null,
      });
      if (playerError) throw playerError;

      const { error: entryError } = await supabase.from('roster_entries').insert({
        id: newId(),
        owner_id: ownerId,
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
      queryClient.invalidateQueries({ queryKey: playersKey(input.teamId) }),
  });
}
