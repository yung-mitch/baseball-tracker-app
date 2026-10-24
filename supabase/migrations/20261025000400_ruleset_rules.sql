-- ============================================================
-- Phase 3, Task 4: the rules editor's checks, enforced on public.rulesets.
-- Tests: supabase/tests/18_ruleset_rules_test.sql.
--
-- League staff edit a league's rules with a direct UPDATE of public.rulesets
-- (RLS rulesets_update), or INSERT one for a league that has none (RLS
-- rulesets_insert) and point leagues.ruleset_id at it. Until now only
-- regulation_innings (1 to 15) and "> 0" on the three numbers were checked.
-- The app's validateRules (src/lib/ruleset.ts) runs the same rules first;
-- these make them true for every writer, the service role included:
--
--   * rulesets_mercy_valid (CHECK, 23514): with the mercy rule on,
--     mercy_run_differential is at least 1 and mercy_after_inning is from 1
--     to regulation_innings. With it off the two are free (null or > 0, the
--     existing column checks), so the app can keep them for later.
--   * rulesets_max_pitches_range (CHECK, 23514): max_pitches_per_outing is
--     null (no limit) or 1 to 200.
--   * rulesets_rest_rules_guard (trigger, 23514 'rest tiers: ...'):
--     pitch_count_rest_rules is a JSON array of {min_pitches, rest_days}
--     objects (exactly those two keys, whole numbers), min_pitches 1 to 200
--     and rest_days 0 to 7. Tiers are stored highest pitch count first, the
--     order the seed and the column's own comment use, so down the array
--     min_pitches strictly decreases and rest_days never increases: more
--     pitches never means less rest. [] (no tiers) is allowed.
--     v_pitcher_workload takes the max rest_days of the tiers reached, so it
--     reads any order the same; the order rule is for people reading the list.
--
-- A trigger, not a CHECK, for the ladder: comparing one array element with
-- the next needs a loop, and a CHECK calling a helper function would need
-- EXECUTE (and schema USAGE) for every writing role. It runs on every insert
-- and update, so like the CHECKs a row always satisfies it. Existing rows
-- (the seed, create_league's '[]' default) pass; the CHECKs below verify
-- theirs when added, and the pgTAP test re-checks every row's ladder.
-- ============================================================

alter table public.rulesets
  add constraint rulesets_mercy_valid check (
    not mercy_rule_enabled
    or (mercy_run_differential is not null
        and mercy_after_inning is not null
        and mercy_run_differential >= 1
        and mercy_after_inning between 1 and regulation_innings)),
  add constraint rulesets_max_pitches_range check (
    max_pitches_per_outing is null or max_pitches_per_outing between 1 and 200);

create function public.rulesets_rest_rules_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
declare
  v_tier      jsonb;
  v_min       int;
  v_rest      int;
  v_prev_min  int;
  v_prev_rest int;
begin
  if jsonb_typeof(new.pitch_count_rest_rules) is distinct from 'array' then
    raise exception 'rest tiers: must be a JSON array' using errcode = '23514';
  end if;

  for v_tier in
    select t.value from jsonb_array_elements(new.pitch_count_rest_rules) with ordinality as t(value, n)
    order by t.n
  loop
    if jsonb_typeof(v_tier) <> 'object'
       or (select count(*) from jsonb_object_keys(v_tier)) <> 2
       or jsonb_typeof(v_tier->'min_pitches') is distinct from 'number'
       or jsonb_typeof(v_tier->'rest_days') is distinct from 'number'
       -- Whole numbers only; the length cap keeps the int cast safe.
       or (v_tier->>'min_pitches') !~ '^-?[0-9]{1,6}$'
       or (v_tier->>'rest_days') !~ '^-?[0-9]{1,6}$'
    then
      raise exception 'rest tiers: each tier must be {min_pitches, rest_days} with whole numbers'
        using errcode = '23514';
    end if;

    v_min  := (v_tier->>'min_pitches')::int;
    v_rest := (v_tier->>'rest_days')::int;
    if v_min not between 1 and 200 or v_rest not between 0 and 7 then
      raise exception 'rest tiers: min_pitches must be 1 to 200 and rest_days 0 to 7'
        using errcode = '23514';
    end if;
    if v_prev_min is not null and (v_min >= v_prev_min or v_rest > v_prev_rest) then
      raise exception 'rest tiers: min_pitches must decrease and rest_days must not increase from one tier to the next'
        using errcode = '23514';
    end if;
    v_prev_min  := v_min;
    v_prev_rest := v_rest;
  end loop;

  return new;
end;
$$;

-- service_role keeps EXECUTE through Supabase's default privileges; a trigger
-- function cannot be called directly, so that is harmless.
revoke all on function public.rulesets_rest_rules_guard() from public, anon, authenticated;

create trigger rulesets_rest_rules_guard
  before insert or update on public.rulesets
  for each row
  execute function public.rulesets_rest_rules_guard();
