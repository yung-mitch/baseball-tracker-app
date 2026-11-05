import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useLeague } from '@/lib/league-context';
import type { DraftSlot } from '@/lib/lineup';
import { supabase } from '@/lib/supabase';

export const defaultLineupKey = (leagueId: string, teamId: string) =>
  ['default-lineup', leagueId, teamId] as const;

function asSlots(value: unknown): DraftSlot[] {
  if (!Array.isArray(value)) return [];
  return value.map((raw) => {
    const slot = (raw ?? {}) as { player_id?: unknown; fielding_position?: unknown };
    return {
      player_id: typeof slot.player_id === 'string' ? slot.player_id : null,
      fielding_position: typeof slot.fielding_position === 'string' ? slot.fielding_position : null,
    };
  });
}

/**
 * A rostered team's default lineup (D-112), or null when it has none. Every league member reads
 * it. Idle without a league or a team (`null`).
 */
export function useDefaultLineup(teamId: string | null) {
  const leagueId = useLeague().activeLeague?.id ?? null;
  return useQuery({
    queryKey: defaultLineupKey(leagueId ?? '', teamId ?? ''),
    enabled: leagueId !== null && teamId !== null,
    queryFn: async (): Promise<DraftSlot[] | null> => {
      const { data, error } = await supabase
        .from('team_default_lineups')
        .select('slots')
        .eq('team_id', teamId ?? '')
        .maybeSingle();
      if (error) throw error;
      return data ? asSlots(data.slots) : null;
    },
  });
}

function useInvalidateDefaultLineup() {
  const queryClient = useQueryClient();
  const leagueId = useLeague().activeLeague?.id ?? '';
  return (teamId: string) =>
    queryClient.invalidateQueries({ queryKey: defaultLineupKey(leagueId, teamId) });
}

/** Saves a team's default lineup with `save_default_lineup`; incomplete slots are allowed. */
export function useSaveDefaultLineup() {
  const invalidate = useInvalidateDefaultLineup();
  return useMutation({
    mutationFn: async (vars: { teamId: string; slots: DraftSlot[] }) => {
      const { error } = await supabase.rpc('save_default_lineup', {
        p_team_id: vars.teamId,
        p_slots: vars.slots,
      });
      if (error) throw error;
    },
    onSettled: (_data, _error, vars) => invalidate(vars.teamId),
  });
}

/** Removes a team's default lineup with `clear_default_lineup`. */
export function useClearDefaultLineup() {
  const invalidate = useInvalidateDefaultLineup();
  return useMutation({
    mutationFn: async (vars: { teamId: string }) => {
      const { error } = await supabase.rpc('clear_default_lineup', { p_team_id: vars.teamId });
      if (error) throw error;
    },
    onSettled: (_data, _error, vars) => invalidate(vars.teamId),
  });
}
