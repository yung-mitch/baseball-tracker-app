-- ============================================================
-- League and invite RPCs under the owner / scorer / viewer roles
-- (20261104000100_simple_roles.sql). The roles, set_league_role,
-- remove_league_member, set_my_team and my_memberships are in
-- 41_simple_roles_test.sql; this file covers the function attributes, the
-- not-signed-in refusals and create_league's checks. The invite RPCs are
-- covered in 42_simple_invites_test.sql.
--
-- Personas (12000000-0000-0000-0000-0000000000NN):
--   01 super   profiles.is_super_admin
--   02 own     creates L1 (its original owner)
--   03 scor    L1 scorer
--   04 view    L1 viewer
--   05 joiner  no memberships
--   06 own2    L1 owner
-- ============================================================
begin;
select plan(17);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('12000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('rpc-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 7) as n;
update public.profiles set is_super_admin = true where id = '12000000-0000-0000-0000-000000000001';

create temp table t12 (k text primary key, id uuid, code text);
grant all on t12 to authenticated;

-- ------------------------------------------------------------
-- Function attributes (as postgres)
-- ------------------------------------------------------------
select is(
  (select array_agg(f order by f) from unnest(array[
     'public.create_league(text,text)', 'public.set_league_role(uuid,uuid,text)',
     'public.remove_league_member(uuid,uuid)', 'public.set_my_team(uuid,uuid)',
     'public.my_memberships()', 'public.league_members(uuid)',
     'public.create_invite(uuid,text,integer,interval)', 'public.redeem_invite(text)',
     'public.revoke_invite(uuid)']) as f
    where not ((select p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
                  from pg_proc p where p.oid = to_regprocedure(f))
               and has_function_privilege('authenticated', to_regprocedure(f), 'execute')
               and not has_function_privilege('anon', to_regprocedure(f), 'execute'))),
  null,
  'every league and invite RPC is security definer, pins search_path, and is executable by authenticated only');

set local role authenticated;

-- ------------------------------------------------------------
-- Not signed in
-- ------------------------------------------------------------
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$select public.set_league_role(gen_random_uuid(), gen_random_uuid(), 'viewer')$$, '42501', null,
  'not signed in: set_league_role');
select throws_ok($$select public.remove_league_member(gen_random_uuid(), gen_random_uuid())$$, '42501', null,
  'not signed in: remove_league_member');
select throws_ok($$select public.set_my_team(gen_random_uuid(), null)$$, '42501', null, 'not signed in: set_my_team');
select throws_ok($$select public.my_memberships()$$, '42501', null, 'not signed in: my_memberships');
select throws_ok($$select * from public.create_invite(p_league => gen_random_uuid(), p_role => 'viewer')$$, '42501', null,
  'not signed in: create_invite');
select throws_ok($$select public.redeem_invite('ABCDEFGH')$$, '42501', null, 'not signed in: redeem_invite');
select throws_ok($$select public.revoke_invite(gen_random_uuid())$$, '42501', null, 'not signed in: revoke_invite');

-- ------------------------------------------------------------
-- create_league
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.create_league('   ')$$, '22023', 'league name is required',
  'create_league: a blank name is refused');
select throws_ok($$select public.create_league('L', 'Mars/Olympus')$$, '22023', null,
  'create_league: an unknown time zone is refused');
insert into t12 (k, id) select 'L1', public.create_league('  Rookie League  ', 'America/Chicago');
select is((select format('%s|%s|%s', l.name, l.timezone, r.name) from public.leagues l
             join public.rulesets r on r.id = l.ruleset_id where l.id = (select id from t12 where k = 'L1')),
  'Rookie League|America/Chicago|Default rules', 'create_league: trimmed name, the zone and a default ruleset');
select is((select count(*)::int from public.seasons where league_id = (select id from t12 where k = 'L1') and is_current), 1,
  'create_league: one current season');

select lives_ok($$select public.set_league_role((select id from t12 where k = 'L1'), '12000000-0000-0000-0000-000000000003', 'scorer');
                  select public.set_league_role((select id from t12 where k = 'L1'), '12000000-0000-0000-0000-000000000004', 'viewer');
                  select public.set_league_role((select id from t12 where k = 'L1'), '12000000-0000-0000-0000-000000000006', 'owner')$$,
  'the owner adds a scorer, a viewer and a second owner');
select throws_ok($$select public.set_league_role(gen_random_uuid(), '12000000-0000-0000-0000-000000000003', 'viewer')$$,
  'P0002', null, 'set_league_role: an unknown league is P0002');
select throws_ok($$select public.set_league_role((select id from t12 where k = 'L1'), gen_random_uuid(), 'viewer')$$,
  'P0002', null, 'set_league_role: an unknown user is P0002');
select throws_ok($$select public.remove_league_member((select id from t12 where k = 'L1'), '12000000-0000-0000-0000-000000000005')$$,
  'P0002', null, 'remove_league_member: someone who is not a member is P0002');

reset role;
select is((select array_agg(user_id::text || ':' || role order by user_id) from public.league_memberships
            where league_id = (select id from t12 where k = 'L1')),
  array['12000000-0000-0000-0000-000000000002:owner', '12000000-0000-0000-0000-000000000003:scorer',
        '12000000-0000-0000-0000-000000000004:viewer', '12000000-0000-0000-0000-000000000006:owner'],
  'L1''s members at the end');

select * from finish();
rollback;
