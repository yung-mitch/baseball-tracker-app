import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { FriendlyError } from '@/lib/friendly-error';
import { useLeague } from '@/lib/league-context';
import { parseRestTiers, type RulesetRow, type RulesValues } from '@/lib/ruleset';
import { NO_LEAGUE_MESSAGE } from '@/lib/season';
import { supabase } from '@/lib/supabase';

/** The active league's current ruleset (`leagues.ruleset_id`). League id second, as everywhere. */
export const rulesetKey = (leagueId: string) => ['ruleset', leagueId] as const;

/** The name a ruleset gets when the editor creates one, the same as `create_league`'s. */
export const NEW_RULESET_NAME = 'Default rules';

const RULESET_COLUMNS =
  'id, name, regulation_innings, mercy_rule_enabled, mercy_run_differential, mercy_after_inning, dh_allowed, courtesy_runner_allowed, continuous_batting_order, max_pitches_per_outing, pitch_count_rest_rules';

function useActiveLeagueId(): string | null {
  return useLeague().activeLeague?.id ?? null;
}

function requireLeague(leagueId: string | null): string {
  if (!leagueId) throw new FriendlyError(NO_LEAGUE_MESSAGE);
  return leagueId;
}

const notAllowed = (message: string) => Object.assign(new Error(message), { code: '42501' });

/** The league's `ruleset_id`; RLS hides the league from a non-member (P0002). */
async function currentRulesetId(leagueId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('leagues')
    .select('ruleset_id')
    .eq('id', leagueId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw Object.assign(new Error('Could not load the league.'), { code: 'P0002' });
  return data.ruleset_id;
}

/**
 * The active league's current ruleset, or null when the league has none (`leagues.ruleset_id`
 * is null: some older leagues). It follows `ruleset_id` the way `games_snapshot_ruleset` does.
 * Idle while there is no active league.
 */
export function useLeagueRuleset(): UseQueryResult<RulesetRow | null> {
  const leagueId = useActiveLeagueId();
  return useQuery({
    queryKey: rulesetKey(leagueId ?? ''),
    enabled: leagueId !== null,
    queryFn: async (): Promise<RulesetRow | null> => {
      const rulesetId = await currentRulesetId(leagueId ?? '');
      if (!rulesetId) return null;
      const { data, error } = await supabase
        .from('rulesets')
        .select(RULESET_COLUMNS)
        .eq('id', rulesetId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return { ...data, pitch_count_rest_rules: parseRestTiers(data.pitch_count_rest_rules) };
    },
  });
}

/**
 * Saves the active league's rules (league staff; RLS `rulesets_update`). The league's current
 * ruleset is read fresh and updated in place. A league with none gets a new ruleset
 * (`rulesets_insert`) that `leagues.ruleset_id` then points at (`leagues_update`). Either way the
 * new rules apply only to games created afterwards: each game keeps its own snapshot. The
 * database checks the values (`rulesets_mercy_valid`, `rulesets_max_pitches_range`,
 * `rulesets_rest_rules_guard`, 23514). Afterwards, or after a refusal (which usually means the
 * screen was stale), the ruleset is refetched.
 */
export function useUpdateRuleset() {
  const queryClient = useQueryClient();
  const leagueId = useActiveLeagueId();
  return useMutation({
    mutationFn: async (values: RulesValues) => {
      const league = requireLeague(leagueId);
      const rulesetId = await currentRulesetId(league);

      if (rulesetId) {
        const { data, error } = await supabase
          .from('rulesets')
          .update(values)
          .eq('id', rulesetId)
          .select('id');
        if (error) throw error;
        // RLS hides the row from non-staff, so the update matches nothing.
        if (!data || data.length === 0) throw notAllowed('Not allowed to edit these rules.');
        return;
      }

      const { data: created, error } = await supabase
        .from('rulesets')
        .insert({ league_id: league, name: NEW_RULESET_NAME, ...values })
        .select('id')
        .single();
      if (error) throw error;
      const { data: pointed, error: pointError } = await supabase
        .from('leagues')
        .update({ ruleset_id: created.id })
        .eq('id', league)
        .select('id');
      if (pointError) throw pointError;
      if (!pointed || pointed.length === 0) throw notAllowed('Not allowed to edit these rules.');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: rulesetKey(leagueId ?? '') }),
  });
}
