import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { ConvertMapping, NameOnlyPlaceholder } from '@/lib/convert-team';
import { FriendlyError } from '@/lib/friendly-error';
import { gamesKey } from '@/lib/games-api';
import { invalidateGameDerived } from '@/lib/stats-api';
import { newId } from '@/lib/ids';
import { useLeague } from '@/lib/league-context';
import { teamsKey } from '@/lib/roster-api';
import { NO_LEAGUE_MESSAGE } from '@/lib/season';
import { supabase } from '@/lib/supabase';
import {
  validateStaffInput,
  validateTeamInput,
  type StaffInput,
  type TeamInput,
} from '@/lib/team';

/** A team's coaching staff. League id second, as everywhere. */
export const teamStaffKey = (leagueId: string, teamId: string) =>
  ['team-staff', leagueId, teamId] as const;

/** Prefix of every game's teams query (`['game-teams', gameId]`): names and badges show there. */
const ALL_GAME_TEAMS_KEY = ['game-teams'] as const;

export type StaffMember = {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
};

function useActiveLeagueId(): string | null {
  return useLeague().activeLeague?.id ?? null;
}

function requireLeague(leagueId: string | null): string {
  if (!leagueId) throw new FriendlyError(NO_LEAGUE_MESSAGE);
  return leagueId;
}

const notAllowed = (message: string) => Object.assign(new Error(message), { code: '42501' });

/** The first message of a failed form check, as a `FriendlyError` (no code: the text is already friendly). */
function invalid(errors: Record<string, string | undefined>): Error {
  return new FriendlyError(Object.values(errors).find(Boolean) ?? 'Those details aren\'t valid.');
}

/**
 * Saves a team's details and colours (owners; RLS `teams_update`).
 * The input is checked with `validateTeamInput` first, the same rules as the database's CHECKs.
 * A team RLS hides from the caller matches no row, which is reported as `42501`. Afterwards the
 * teams list, the games list and every game's teams refetch, since all three show the badge.
 */
export function useUpdateTeam() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async ({ teamId, ...input }: TeamInput & { teamId: string }) => {
      const checked = validateTeamInput(input);
      if (checked.errors) throw invalid(checked.errors);
      const { data, error } = await supabase
        .from('teams')
        .update(checked.values)
        .eq('id', teamId)
        .eq('league_id', requireLeague(leagueId))
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw notAllowed('Not allowed to edit this team.');
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: teamsKey(leagueId ?? '') }),
        queryClient.invalidateQueries({ queryKey: gamesKey(leagueId ?? '') }),
        invalidateGameDerived(queryClient, leagueId ?? undefined),
        queryClient.invalidateQueries({ queryKey: ALL_GAME_TEAMS_KEY }),
      ]),
  });
}

/** A team's live coaching staff, by name. Every member of the league reads it. Idle without a league. */
export function useTeamStaff(teamId: string) {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: teamStaffKey(leagueId ?? '', teamId),
    enabled: leagueId !== null,
    queryFn: async (): Promise<StaffMember[]> => {
      const { data, error } = await supabase
        .from('team_staff')
        .select('id, name, title, email, phone, team:teams!team_staff_team_id_fkey!inner(league_id)')
        .eq('team_id', teamId)
        .eq('team.league_id', leagueId ?? '')
        .is('deleted_at', null)
        .order('name', { ascending: true });
      if (error) throw error;
      return data.map((s) => ({ id: s.id, name: s.name, title: s.title, email: s.email, phone: s.phone }));
    },
  });
}

export type SaveStaffInput = StaffInput & { teamId: string; /** Absent for a new member. */ id?: string };

/**
 * Adds a coaching staff member (with a client id, so a retry cannot duplicate) or edits one: owners
 * (RLS `team_staff_insert/update`). Checked with
 * `validateStaffInput` first; an edit RLS hides matches no row, reported as `42501`.
 */
export function useSaveStaffMember() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async ({ teamId, id, ...input }: SaveStaffInput) => {
      requireLeague(leagueId);
      const checked = validateStaffInput(input);
      if (checked.errors) throw invalid(checked.errors);
      if (!id) {
        const { error } = await supabase
          .from('team_staff')
          .insert({ id: newId(), team_id: teamId, ...checked.values });
        if (error) throw error;
        return;
      }
      const { data, error } = await supabase
        .from('team_staff')
        .update(checked.values)
        .eq('id', id)
        .eq('team_id', teamId)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw notAllowed('Not allowed to edit this staff member.');
    },
    onSuccess: (_data, { teamId }) =>
      queryClient.invalidateQueries({ queryKey: teamStaffKey(leagueId ?? '', teamId) }),
  });
}

/** Removes a coaching staff member by soft delete (`deleted_at`); the same people as editing. */
export function useRemoveStaffMember() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async ({ teamId, id }: { teamId: string; id: string }) => {
      requireLeague(leagueId);
      const { data, error } = await supabase
        .from('team_staff')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', id)
        .eq('team_id', teamId)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw notAllowed('Not allowed to remove this staff member.');
    },
    onSuccess: (_data, { teamId }) =>
      queryClient.invalidateQueries({ queryKey: teamStaffKey(leagueId ?? '', teamId) }),
  });
}

/** The longest team name the database takes. */
export const MAX_TEAM_NAME_LENGTH = 60;

/**
 * Adds a name-only team (an opponent with no roster) to the active league, with a client id so a
 * retry cannot duplicate it. Owners (RLS `teams_insert`). The name is trimmed; a live team of the
 * league already holding it (case-insensitively) is refused by the database (`23505`), reported as
 * a plain sentence. Resolves to the new team's id; the teams list refetches.
 */
export function useCreateNameOnlyTeam() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async ({ name }: { name: string }) => {
      const league = requireLeague(leagueId);
      const trimmed = name.trim();
      if (trimmed.length < 1 || trimmed.length > MAX_TEAM_NAME_LENGTH) {
        throw new FriendlyError(`A team name must be 1 to ${MAX_TEAM_NAME_LENGTH} characters.`);
      }
      const id = newId();
      const { error } = await supabase
        .from('teams')
        .insert({ id, league_id: league, name: trimmed, kind: 'name_only' });
      if (error) {
        if (error.code === '23505') throw new FriendlyError('A team with that name already exists.');
        if (error.code === '42501') throw new FriendlyError('Only owners can add teams.');
        throw error;
      }
      return id;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: teamsKey(leagueId ?? '') }),
  });
}

/** A name-only team's placeholders that appear in games (D-155), Batter 1 first, the pitcher last. */
export function useNameOnlyPlaceholders(teamId: string | null) {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: ['name-only-placeholders', leagueId ?? '', teamId ?? ''] as const,
    enabled: teamId !== null && leagueId !== null,
    queryFn: async (): Promise<NameOnlyPlaceholder[]> => {
      const { data, error } = await supabase.rpc('name_only_placeholders', { p_team: teamId ?? '' });
      if (error) throw error;
      return (data ?? []).map((r) => ({ playerId: r.player_id, slot: r.slot, games: r.games }));
    },
  });
}

/**
 * Makes a name-only team rostered and credits its past games to the picked players
 * (`convert_name_only_team`, D-155; owners). Rosters, players, games and every stat change, so
 * every cached query refetches.
 */
export function useConvertNameOnlyTeam() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ teamId, mappings }: { teamId: string; mappings: ConvertMapping[] }) => {
      const { error } = await supabase.rpc('convert_name_only_team', { p_team: teamId, p_mappings: mappings });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries(),
  });
}
