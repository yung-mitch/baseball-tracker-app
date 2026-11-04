-- ============================================================
-- League and invite RPCs under the owner / scorer / viewer roles
-- (20261104000100_simple_roles.sql). The roles, set_league_role,
-- remove_league_member, set_my_team and my_memberships are in
-- 41_simple_roles_test.sql; this file covers the function attributes, the
-- not-signed-in refusals, create_league's checks, and the interim invite
-- RPCs (league invites only, issued by owners) until Task 2 rewrites them.
--
-- Personas (12000000-0000-0000-0000-0000000000NN):
--   01 super   profiles.is_super_admin
--   02 own     creates L1 (its original owner)
--   03 scor    L1 scorer
--   04 view    L1 viewer
--   05 joiner  no memberships; redeems invites
--   06 own2    L1 owner; mints an invite, then is demoted
--   07 late    no memberships; redeems the last use of an invite
-- ============================================================
begin;
select plan(44);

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
     'public.create_invite(uuid,uuid,uuid,text,integer,interval)', 'public.redeem_invite(text)',
     'public.revoke_invite(uuid)']) as f
    where not ((select p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
                  from pg_proc p where p.oid = to_regprocedure(f))
               and has_function_privilege('authenticated', to_regprocedure(f), 'execute')
               and not has_function_privilege('anon', to_regprocedure(f), 'execute'))),
  null,
  'every league and invite RPC is security definer, pins search_path, and is executable by authenticated only');
select ok(not has_function_privilege('authenticated', 'private.invite_issuer_tier(uuid,uuid,uuid,uuid,text)', 'execute'),
  'private.invite_issuer_tier is not executable by clients (it takes a user argument)');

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

-- ------------------------------------------------------------
-- create_invite (interim: owners issue league invites)
-- ------------------------------------------------------------
insert into t12 (k, id, code)
select 'scor', i.id, i.code from public.create_invite(p_league => (select id from t12 where k = 'L1'),
                                                      p_role => 'scorer', p_max_uses => 2) i;
select ok((select code ~ '^[A-HJ-NP-Z2-9]{8}$' from t12 where k = 'scor'),
  'create_invite: an owner gets an 8-character code without 0, O, 1 or I');
select is((select format('%s|%s|%s', role, max_uses, team_id is null) from public.invites where id = (select id from t12 where k = 'scor')),
  'scorer|2|t', 'create_invite: a league scorer invite with two uses');
insert into t12 (k, id, code)
select 'view', i.id, i.code from public.create_invite(p_league => (select id from t12 where k = 'L1'), p_role => 'viewer') i;
insert into t12 (k, id, code)
select 'exp', i.id, i.code from public.create_invite(p_league => (select id from t12 where k = 'L1'), p_role => 'viewer') i;

select throws_ok($$select * from public.create_invite(p_league => (select id from t12 where k = 'L1'), p_role => 'manager')$$,
  '22023', null, 'create_invite: a team role is refused');
select throws_ok($$select * from public.create_invite(p_league => (select id from t12 where k = 'L1'), p_role => 'viewer',
                                                      p_team => gen_random_uuid())$$,
  '22023', 'an invite is for a league', 'create_invite: a team invite is refused');
select throws_ok($$select * from public.create_invite(p_scope_org => gen_random_uuid(), p_role => 'viewer')$$,
  '22023', 'an invite is for a league', 'create_invite: an organization invite is refused');
select throws_ok($$select * from public.create_invite(p_league => (select id from t12 where k = 'L1'), p_role => 'viewer',
                                                      p_max_uses => 0)$$,
  '22023', null, 'create_invite: zero uses is refused');
select throws_ok($$select * from public.create_invite(p_league => (select id from t12 where k = 'L1'), p_role => 'viewer',
                                                      p_expires_in => interval '91 days')$$,
  '22023', null, 'create_invite: an expiry over 90 days is refused');
select throws_ok($$select * from public.create_invite(p_league => gen_random_uuid(), p_role => 'viewer')$$,
  'P0002', null, 'create_invite: an unknown league is P0002');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select * from public.create_invite(p_league => (select id from t12 where k = 'L1'), p_role => 'viewer')$$,
  '42501', null, 'create_invite: a scorer may not issue invites yet (Task 2)');
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select * from public.create_invite(p_league => (select id from t12 where k = 'L1'), p_role => 'viewer')$$,
  '42501', null, 'create_invite: a viewer may not issue invites');

-- own2 mints an owner invite, then is demoted: the invite dies.
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000006","role":"authenticated"}';
insert into t12 (k, id, code)
select 'stale', i.id, i.code from public.create_invite(p_league => (select id from t12 where k = 'L1'), p_role => 'owner') i;
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.set_league_role((select id from t12 where k = 'L1'), '12000000-0000-0000-0000-000000000006', 'viewer')$$,
  'the original owner demotes own2 to viewer');

-- ------------------------------------------------------------
-- redeem_invite
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(public.redeem_invite('  ' || lower((select code from t12 where k = 'scor')) || ' '),
  jsonb_build_object('league_id', (select id from t12 where k = 'L1'), 'role', 'scorer', 'changed', true),
  'redeem_invite: case and surrounding spaces are ignored; the joiner becomes a scorer');
select is(public.redeem_invite((select code from t12 where k = 'scor')),
  jsonb_build_object('league_id', (select id from t12 where k = 'L1'), 'role', 'scorer', 'changed', false),
  'redeem_invite: the same role again changes nothing');
select is(public.redeem_invite((select code from t12 where k = 'view')),
  jsonb_build_object('league_id', (select id from t12 where k = 'L1'), 'role', 'scorer', 'changed', false),
  'redeem_invite: a viewer invite never demotes a scorer');
select throws_ok($$select public.redeem_invite('ZZZZZZZZ')$$, '22023', 'invite code not recognised',
  'redeem_invite: an unknown code is refused');
select throws_ok($$select public.redeem_invite((select code from t12 where k = 'stale'))$$, '22023',
  'this invite is no longer valid: its creator can no longer grant that role',
  'redeem_invite: an invite whose creator was demoted is dead');

reset role;
select is((select use_count from public.invites where id = (select id from t12 where k = 'scor')), 1,
  'redeem_invite: only the changing redemption counted a use');
select is((select use_count from public.invites where id = (select id from t12 where k = 'view')), 0,
  'redeem_invite: the no-op viewer redemption counted none');
update public.invites set expires_at = now() - interval '1 minute' where id = (select id from t12 where k = 'exp');
set local role authenticated;

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select public.redeem_invite((select code from t12 where k = 'exp'))$$, '22023', 'this invite has expired',
  'redeem_invite: an expired invite is refused');
select is(public.redeem_invite((select code from t12 where k = 'scor'))->>'role', 'scorer',
  'redeem_invite: late takes the last use');
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.redeem_invite((select code from t12 where k = 'scor'))$$, '22023', 'this invite has been used up',
  'redeem_invite: a used-up invite is refused');

-- ------------------------------------------------------------
-- revoke_invite
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.revoke_invite((select id from t12 where k = 'view'))$$, '42501', null,
  'revoke_invite: a scorer who did not create it may not revoke it');
select throws_ok($$select public.revoke_invite(gen_random_uuid())$$, 'P0002', null, 'revoke_invite: an unknown invite is P0002');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.revoke_invite((select id from t12 where k = 'view'))$$, 'revoke_invite: the creator revokes it');
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.revoke_invite((select id from t12 where k = 'stale'))$$,
  'revoke_invite: a super admin (owner of every league) revokes someone else''s invite');
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select public.redeem_invite((select code from t12 where k = 'view'))$$, '22023', 'this invite has been revoked',
  'redeem_invite: a revoked invite is refused');

reset role;
select is((select array_agg(user_id::text || ':' || role order by user_id) from public.league_memberships
            where league_id = (select id from t12 where k = 'L1')),
  array['12000000-0000-0000-0000-000000000002:owner', '12000000-0000-0000-0000-000000000003:scorer',
        '12000000-0000-0000-0000-000000000004:viewer', '12000000-0000-0000-0000-000000000005:scorer',
        '12000000-0000-0000-0000-000000000006:viewer', '12000000-0000-0000-0000-000000000007:scorer'],
  'L1''s members at the end');

select * from finish();
rollback;
