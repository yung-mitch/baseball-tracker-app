-- ============================================================
-- Phase 3 Task 4 (20261025000400_ruleset_rules.sql): the rules editor's checks,
-- enforced on public.rulesets.
--
--   SCH  rulesets_rest_rules_guard exists, pins search_path and is not
--        executable by anon or authenticated; the three CHECKs exist.
--   MER  With mercy on, mercy_run_differential >= 1 and mercy_after_inning
--        1..regulation_innings (23514 rulesets_mercy_valid). With mercy off the
--        two may stay null. mercy_run_differential is at most 99, mercy on or
--        off (23514 rulesets_mercy_run_differential_range).
--   MAX  max_pitches_per_outing is null or 1..200 (23514 rulesets_max_pitches_range).
--   RST  pitch_count_rest_rules is an array of {min_pitches, rest_days} whole
--        number objects, highest pitch count first: min_pitches 1..200 strictly
--        decreasing, rest_days 0..7 never increasing. [] is allowed. 23514
--        'rest tiers: ...'.
--   INS  Inserts get the same checks (a CHECK case and a ladder case).
--   OK   League staff (commissioner, league admin, super admin) can update the
--        rules, and can add a ruleset and make it the league's current one.
--   RLS  Manager, team admin, viewer and a member of another league change
--        nothing (0 rows) and cannot insert into L1 (42501).
--   ALL  postgres is refused a bad ladder too.
--   DEF  create_league's default ruleset and the seed's ladder pass; every
--        ruleset already in the database passes (a no-op update of the ladder
--        re-checks it, as the migration's sweep does).
--   LEG  The guard fires only when the ladder is written: a legacy row with a
--        bad ladder can be soft deleted, but not saved with that ladder.
--
-- Personas (18000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 super    profiles.is_super_admin, no memberships
--   02 comm     L1 commissioner
--   03 ladmin   L1 league_admin
--   04 lview    L1 viewer
--   05 mgr      T1 manager
--   06 tadmin   T1 team_admin
--   07 other    L2 commissioner only
--
-- L1 (18a...01) has ruleset R1 (18b...01); L2 (18a...02) has no ruleset.
-- ============================================================

begin;
select plan(62);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('18000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('rules-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 7) as n;

update public.profiles set is_super_admin = true
 where id = '18000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name) values
  ('18a00000-0000-0000-0000-000000000001', 'Rules One'),
  ('18a00000-0000-0000-0000-000000000002', 'Rules Two');

insert into public.rulesets (id, league_id, name) values
  ('18b00000-0000-0000-0000-000000000001', '18a00000-0000-0000-0000-000000000001', 'R1');
update public.leagues set ruleset_id = '18b00000-0000-0000-0000-000000000001'
 where id = '18a00000-0000-0000-0000-000000000001';

insert into public.teams (id, league_id, name) values
  ('18d00000-0000-0000-0000-000000000001', '18a00000-0000-0000-0000-000000000001', 'T1');

insert into public.league_memberships (league_id, user_id, role) values
  ('18a00000-0000-0000-0000-000000000001', '18000000-0000-0000-0000-000000000002', 'owner'),
  ('18a00000-0000-0000-0000-000000000001', '18000000-0000-0000-0000-000000000003', 'owner'),
  ('18a00000-0000-0000-0000-000000000001', '18000000-0000-0000-0000-000000000004', 'viewer'),
  ('18a00000-0000-0000-0000-000000000002', '18000000-0000-0000-0000-000000000007', 'owner');

-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('18d00000-0000-0000-0000-000000000001', '18000000-0000-0000-0000-000000000005', 'manager'),
  ('18d00000-0000-0000-0000-000000000001', '18000000-0000-0000-0000-000000000006', 'team_admin')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;

-- Run one statement as the caller and return how many rows it touched. An
-- UPDATE that RLS hides matches 0 rows rather than raising.
create function pg_temp.n_rows(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;
grant execute on function pg_temp.n_rows(text) to authenticated;

-- Updates R1 with p_set (a SET list) as the caller.
create function pg_temp.set_r1(p_set text) returns int language plpgsql as $$
begin
  return pg_temp.n_rows(format(
    'update public.rulesets set %s where id = ''18b00000-0000-0000-0000-000000000001''', p_set));
end;
$$;
grant execute on function pg_temp.set_r1(text) to authenticated;

-- R1's rules, compactly (read as postgres).
create function pg_temp.r1() returns text language sql security definer as $$
  select format('%s|%s|%s|%s|%s|%s', regulation_innings, mercy_rule_enabled, mercy_run_differential,
                mercy_after_inning, max_pitches_per_outing, pitch_count_rest_rules::text)
  from public.rulesets where id = '18b00000-0000-0000-0000-000000000001';
$$;
grant execute on function pg_temp.r1() to authenticated;

-- ============================================================
-- SCH (as postgres)
-- ============================================================
select has_trigger('public', 'rulesets', 'rulesets_rest_rules_guard', 'SCH: rulesets has rulesets_rest_rules_guard');
select ok(
  not has_function_privilege('authenticated', 'public.rulesets_rest_rules_guard()', 'execute')
  and not has_function_privilege('anon', 'public.rulesets_rest_rules_guard()', 'execute'),
  'SCH: the trigger function is not executable by anon or authenticated');
select ok(
  (select proconfig @> array['search_path=public, pg_temp'] from pg_proc
    where oid = 'public.rulesets_rest_rules_guard()'::regprocedure),
  'SCH: the trigger function pins search_path');
select ok(
  exists (select 1 from pg_constraint where conrelid = 'public.rulesets'::regclass and conname = 'rulesets_mercy_valid')
  and exists (select 1 from pg_constraint where conrelid = 'public.rulesets'::regclass and conname = 'rulesets_max_pitches_range')
  and exists (select 1 from pg_constraint where conrelid = 'public.rulesets'::regclass and conname = 'rulesets_mercy_run_differential_range'),
  'SCH: rulesets has the mercy, run-difference and pitch-limit CHECKs');

-- ============================================================
-- MER / MAX / RST as the commissioner
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000002","role":"authenticated"}';

select throws_ok(
  $$select pg_temp.set_r1('mercy_rule_enabled = true')$$,
  '23514', null, 'MER: mercy on with no run difference or inning is refused');
select throws_ok(
  $$select pg_temp.set_r1('mercy_rule_enabled = true, mercy_run_differential = 0, mercy_after_inning = 3')$$,
  '23514', null, 'MER: a run difference of 0 is refused');
select throws_ok(
  $$select pg_temp.set_r1('mercy_rule_enabled = true, mercy_run_differential = 10')$$,
  '23514', null, 'MER: mercy on with no inning is refused');
select throws_ok(
  $$select pg_temp.set_r1('mercy_rule_enabled = true, mercy_run_differential = 10, mercy_after_inning = 0')$$,
  '23514', null, 'MER: inning 0 is refused');
select throws_ok(
  $$select pg_temp.set_r1('regulation_innings = 6, mercy_rule_enabled = true, mercy_run_differential = 10, mercy_after_inning = 7')$$,
  '23514', 'new row for relation "rulesets" violates check constraint "rulesets_mercy_valid"',
  'MER: an inning after regulation is refused, naming the constraint');
select is(
  pg_temp.set_r1('regulation_innings = 6, mercy_rule_enabled = true, mercy_run_differential = 1, mercy_after_inning = 6'),
  1, 'MER: a run difference of 1 at the last regulation inning is allowed');
select throws_ok(
  $$select pg_temp.set_r1('regulation_innings = 5')$$,
  '23514', null, 'MER: cutting the innings below the mercy inning is refused');
select is(
  pg_temp.set_r1('regulation_innings = 6, mercy_rule_enabled = true, mercy_run_differential = 99, mercy_after_inning = 4'),
  1, 'MER: a run difference of 99 is allowed');
select throws_ok(
  $$select pg_temp.set_r1('mercy_run_differential = 100')$$,
  '23514', 'new row for relation "rulesets" violates check constraint "rulesets_mercy_run_differential_range"',
  'MER: a run difference of 100 is refused, naming the constraint');
select throws_ok(
  $$select pg_temp.set_r1('mercy_rule_enabled = false, mercy_run_differential = 100')$$,
  '23514', null, 'MER: the 99 cap holds with mercy off too');
select is(
  pg_temp.set_r1('mercy_rule_enabled = false, mercy_run_differential = null, mercy_after_inning = null'),
  1, 'MER: with mercy off the two may be null');

select throws_ok(
  $$select pg_temp.set_r1('max_pitches_per_outing = 0')$$,
  '23514', null, 'MAX: a pitch limit of 0 is refused');
select throws_ok(
  $$select pg_temp.set_r1('max_pitches_per_outing = 201')$$,
  '23514', 'new row for relation "rulesets" violates check constraint "rulesets_max_pitches_range"',
  'MAX: a pitch limit of 201 is refused, naming the constraint');
select is(pg_temp.set_r1('max_pitches_per_outing = 200'), 1, 'MAX: a pitch limit of 200 is allowed');
select is(pg_temp.set_r1('max_pitches_per_outing = 1'), 1, 'MAX: a pitch limit of 1 is allowed');
select is(pg_temp.set_r1('max_pitches_per_outing = null'), 1, 'MAX: no pitch limit is allowed');

select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '{"min_pitches":66,"rest_days":4}'$r$)$$,
  '23514', 'rest tiers: must be a JSON array', 'RST: an object is refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[3]'$r$)$$,
  '23514', null, 'RST: a tier that is not an object is refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":"66","rest_days":4}]'$r$)$$,
  '23514', null, 'RST: a string pitch count is refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":66.5,"rest_days":4}]'$r$)$$,
  '23514', null, 'RST: a fractional pitch count is refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":66}]'$r$)$$,
  '23514', null, 'RST: a tier without rest_days is refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":66,"rest_days":4,"note":"x"}]'$r$)$$,
  '23514', null, 'RST: a tier with an extra key is refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":0,"rest_days":1}]'$r$)$$,
  '23514', null, 'RST: 0 pitches is refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":201,"rest_days":1}]'$r$)$$,
  '23514', null, 'RST: 201 pitches is refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":50,"rest_days":8}]'$r$)$$,
  '23514', null, 'RST: 8 rest days is refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":50,"rest_days":-1}]'$r$)$$,
  '23514', null, 'RST: negative rest days are refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":21,"rest_days":1},{"min_pitches":36,"rest_days":2}]'$r$)$$,
  '23514', 'rest tiers: min_pitches must decrease and rest_days must not increase from one tier to the next',
  'RST: an ascending ladder is refused (tiers are stored highest first)');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":50,"rest_days":2},{"min_pitches":50,"rest_days":1}]'$r$)$$,
  '23514', null, 'RST: two tiers with the same pitch count are refused');
select throws_ok(
  $$select pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":60,"rest_days":2},{"min_pitches":40,"rest_days":3}]'$r$)$$,
  '23514', null, 'RST: a lower tier needing more rest is refused');
select is(
  pg_temp.set_r1($r$pitch_count_rest_rules = '[{"min_pitches":200,"rest_days":7},{"min_pitches":60,"rest_days":2},{"min_pitches":40,"rest_days":2},{"min_pitches":1,"rest_days":0}]'$r$),
  1, 'RST: the boundaries 200/7 and 1/0, with equal rest days, are allowed');
select is(pg_temp.set_r1($r$pitch_count_rest_rules = '[]'$r$), 1, 'RST: no tiers is allowed');

select throws_ok(
  $$insert into public.rulesets (league_id, name, max_pitches_per_outing) values ('18a00000-0000-0000-0000-000000000001', 'Bad', 201)$$,
  '23514', 'new row for relation "rulesets" violates check constraint "rulesets_max_pitches_range"',
  'INS: an insert with a pitch limit of 201 is refused');
select throws_ok(
  $$insert into public.rulesets (league_id, name, pitch_count_rest_rules) values ('18a00000-0000-0000-0000-000000000001', 'Bad', '[{"min_pitches":21,"rest_days":1},{"min_pitches":36,"rest_days":2}]')$$,
  '23514', 'rest tiers: min_pitches must decrease and rest_days must not increase from one tier to the next',
  'INS: an insert with an ascending ladder is refused');
select is(pg_temp.r1(), '6|f||||[]', 'MER/MAX/RST: refused updates changed nothing');

-- ============================================================
-- OK: staff update the rules
-- ============================================================
select is(
  pg_temp.set_r1($r$regulation_innings = 7, mercy_rule_enabled = true, mercy_run_differential = 10,
                    mercy_after_inning = 4, max_pitches_per_outing = 85,
                    pitch_count_rest_rules = '[{"min_pitches":66,"rest_days":4},{"min_pitches":51,"rest_days":3}]'$r$),
  1, 'OK: the commissioner updates the rules');

set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.set_r1('regulation_innings = 8'), 1, 'OK: a league admin updates the rules');
select throws_ok(
  $$select pg_temp.set_r1('max_pitches_per_outing = 300')$$,
  '23514', null, 'MAX: a league admin is refused a bad value too');

set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(pg_temp.set_r1('dh_allowed = true'), 1, 'OK: a super admin updates the rules');
select is(
  pg_temp.r1(),
  '8|t|10|4|85|[{"rest_days": 4, "min_pitches": 66}, {"rest_days": 3, "min_pitches": 51}]',
  'OK: staff changes are saved');

-- OK: a league with no ruleset gets one (the app's insert-then-point path).
set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(
  pg_temp.n_rows($$insert into public.rulesets (id, league_id, name, regulation_innings)
                   values ('18b00000-0000-0000-0000-000000000002', '18a00000-0000-0000-0000-000000000002', 'Default rules', 5)$$),
  1, 'OK: a commissioner adds a ruleset to a league that has none');
select is(
  pg_temp.n_rows($$update public.leagues set ruleset_id = '18b00000-0000-0000-0000-000000000002'
                    where id = '18a00000-0000-0000-0000-000000000002'$$),
  1, 'OK: and makes it the league''s current ruleset');
set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(
  pg_temp.n_rows($$insert into public.rulesets (id, league_id, name)
                   values ('18b00000-0000-0000-0000-000000000003', '18a00000-0000-0000-0000-000000000001', 'Admin rules')$$),
  1, 'OK: a league admin adds a ruleset');
set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  pg_temp.n_rows($$insert into public.rulesets (id, league_id, name)
                   values ('18b00000-0000-0000-0000-000000000004', '18a00000-0000-0000-0000-000000000002', 'Super rules')$$),
  1, 'OK: a super admin adds a ruleset');

-- ============================================================
-- RLS: non-staff change nothing (a valid change, so only RLS can stop it)
-- ============================================================
set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(pg_temp.set_r1('regulation_innings = 9'), 0, 'RLS: a manager changes nothing');
select throws_ok(
  $$insert into public.rulesets (league_id, name) values ('18a00000-0000-0000-0000-000000000001', 'Mgr')$$,
  '42501', null, 'RLS: a manager cannot add a ruleset');
set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is(pg_temp.set_r1('regulation_innings = 9'), 0, 'RLS: a team admin changes nothing');
select throws_ok(
  $$insert into public.rulesets (league_id, name) values ('18a00000-0000-0000-0000-000000000001', 'TAdm')$$,
  '42501', null, 'RLS: a team admin cannot add a ruleset');
set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.set_r1('regulation_innings = 9'), 0, 'RLS: a viewer changes nothing');
select throws_ok(
  $$insert into public.rulesets (league_id, name) values ('18a00000-0000-0000-0000-000000000001', 'View')$$,
  '42501', null, 'RLS: a viewer cannot add a ruleset');
set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.set_r1('regulation_innings = 9'), 0, 'RLS: a member of another league changes nothing');
select throws_ok(
  $$insert into public.rulesets (league_id, name) values ('18a00000-0000-0000-0000-000000000001', 'Other')$$,
  '42501', null, 'RLS: a member of another league cannot add a ruleset to L1');
select is(
  pg_temp.r1(),
  '8|t|10|4|85|[{"rest_days": 4, "min_pitches": 66}, {"rest_days": 3, "min_pitches": 51}]',
  'RLS: R1 is unchanged by non-staff');

-- ============================================================
-- DEF: the defaults and the seed pass
-- ============================================================
set local request.jwt.claims = '{"sub":"18000000-0000-0000-0000-000000000004","role":"authenticated"}';
select isnt(public.create_league('Fresh League', 'America/Chicago'), null,
  'DEF: create_league''s default ruleset passes the rules');

reset role;
select lives_ok(
  $$insert into public.rulesets (league_id, name, regulation_innings, mercy_rule_enabled,
                                 mercy_run_differential, mercy_after_inning, max_pitches_per_outing,
                                 pitch_count_rest_rules)
    values ('18a00000-0000-0000-0000-000000000002', 'MLLB rules', 6, true, 10, 4, 85,
            '[{"min_pitches":66,"rest_days":4},{"min_pitches":51,"rest_days":3},{"min_pitches":36,"rest_days":2},{"min_pitches":21,"rest_days":1}]')$$,
  'DEF: the seed''s ruleset passes the rules');
select lives_ok(
  $$update public.rulesets set pitch_count_rest_rules = pitch_count_rest_rules$$,
  'DEF: every ruleset already in the database (the seed''s included) passes the rules');

-- ALL (as postgres)
select throws_ok(
  $$update public.rulesets set pitch_count_rest_rules = '[{"min_pitches":21,"rest_days":1},{"min_pitches":36,"rest_days":2}]'
     where id = '18b00000-0000-0000-0000-000000000001'$$,
  '23514', null, 'ALL: postgres is refused a bad ladder too');

-- LEG: a row written before the guard existed, standing in for legacy data.
alter table public.rulesets disable trigger rulesets_rest_rules_guard;
insert into public.rulesets (id, league_id, name, pitch_count_rest_rules)
values ('18b00000-0000-0000-0000-000000000005', '18a00000-0000-0000-0000-000000000002', 'Legacy', '[{"min_pitches":21,"rest_days":1},{"min_pitches":36,"rest_days":2}]');
alter table public.rulesets enable trigger rulesets_rest_rules_guard;
select lives_ok(
  $$update public.rulesets set deleted_at = now() where id = '18b00000-0000-0000-0000-000000000005'$$,
  'LEG: a legacy bad ladder does not block a soft delete');
select throws_ok(
  $$update public.rulesets set pitch_count_rest_rules = pitch_count_rest_rules
     where id = '18b00000-0000-0000-0000-000000000005'$$,
  '23514', null, 'LEG: but writing that ladder back is refused');

select * from finish();
rollback;
