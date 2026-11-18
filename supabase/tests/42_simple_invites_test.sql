-- ============================================================
-- The invite ladder (20261104000200_simple_invites.sql; D-87).
-- create_invite, redeem_invite, revoke_invite, invites_select and v_invites
-- under the owner / scorer / viewer roles.
--
-- Personas (42000000-0000-0000-0000-0000000000NN):
--   01 super   profiles.is_super_admin
--   02 own     creates L1 (its original owner)
--   03 own2    L1 owner
--   04 scor    L1 scorer
--   05 view    L1 viewer
--   06 out     no memberships
--   07 joiner  no memberships; redeems
--   08 mover   L1 scorer with a default team; redeems an owner invite
--   09 fan     L1 viewer; redeems a higher invite
--   10 gone    L1 scorer who mints an invite, then is removed
-- ============================================================
begin;
select plan(70);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('42000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('inv-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 10) as n;
update public.profiles set is_super_admin = true where id = '42000000-0000-0000-0000-000000000001';

create temp table t42 (k text primary key, id uuid, code text);
grant all on t42 to authenticated;

-- ------------------------------------------------------------
-- Shape (as postgres)
-- ------------------------------------------------------------
select ok(to_regprocedure('public.create_invite(uuid,text,integer,interval)') is not null
          and to_regprocedure('public.create_invite(uuid,uuid,uuid,text,integer,interval)') is null,
  'create_invite has one signature: (league, role, max_uses, expires_in)');
select ok(to_regprocedure('private.invite_issuer_tier(uuid,uuid,uuid,uuid,text)') is null
          and to_regprocedure('private.caller_can_manage_invite(uuid,uuid,uuid,text)') is null
          and to_regprocedure('private.can_issue_invite(uuid,uuid,uuid,uuid,text)') is null,
  'the old tier helpers are gone');
select is((select count(*)::int from information_schema.columns
            where table_schema = 'public' and table_name = 'invites'
              and column_name in ('team_id','organization_id')), 0,
  'invites has no team_id or organization_id');
select is((select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
            where table_schema = 'public' and table_name = 'v_invites'),
  'id,league_id,code,role,created_by,created_by_name,expires_at,max_uses,use_count,revoked_at,created_at,email',
  'v_invites has no team or organization columns');
select is((select is_nullable from information_schema.columns
            where table_schema = 'public' and table_name = 'invites' and column_name = 'league_id'),
  'NO', 'invites.league_id is required');
select throws_ok($$insert into public.invites (code, league_id, role, created_by)
                   values ('SHAPE001', gen_random_uuid(), 'manager', null)$$,
  '23514', null, 'invites.role admits only owner, scorer and viewer');
select ok(not has_function_privilege('authenticated', 'private.invite_creator_can_grant(uuid,uuid,text)', 'execute'),
  'private.invite_creator_can_grant is not executable by clients (it takes a user argument)');
select ok(has_function_privilege('authenticated', 'private.can_issue_invite(uuid,text)', 'execute')
          and not has_function_privilege('anon', 'private.can_issue_invite(uuid,text)', 'execute'),
  'private.can_issue_invite (caller-scoped) is executable by authenticated only');

-- ------------------------------------------------------------
-- Setup: L1 owned by 02, with the personas in place.
-- ------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000002","role":"authenticated"}';
insert into t42 (k, id) select 'L1', public.create_league('Invite League');
select lives_ok($$select public.set_league_role((select id from t42 where k = 'L1'), '42000000-0000-0000-0000-000000000003', 'owner');
                  select public.set_league_role((select id from t42 where k = 'L1'), '42000000-0000-0000-0000-000000000004', 'scorer');
                  select public.set_league_role((select id from t42 where k = 'L1'), '42000000-0000-0000-0000-000000000005', 'viewer');
                  select public.set_league_role((select id from t42 where k = 'L1'), '42000000-0000-0000-0000-000000000008', 'scorer');
                  select public.set_league_role((select id from t42 where k = 'L1'), '42000000-0000-0000-0000-000000000009', 'viewer');
                  select public.set_league_role((select id from t42 where k = 'L1'), '42000000-0000-0000-0000-000000000010', 'scorer')$$,
  'setup: the owner adds the members');
reset role;
insert into public.teams (id, league_id, name)
values ('42a00000-0000-0000-0000-000000000001', (select id from t42 where k = 'L1'), 'Reds');
set local role authenticated;
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok($$select public.set_my_team((select id from t42 where k = 'L1'), '42a00000-0000-0000-0000-000000000001')$$,
  'setup: the mover picks a default team');

-- ------------------------------------------------------------
-- The ladder: create_invite
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000002","role":"authenticated"}';
insert into t42 (k, id, code)
select 'o_owner', i.id, i.code from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'owner') i;
insert into t42 (k, id, code)
select 'o_scorer', i.id, i.code from public.create_invite(p_league => (select id from t42 where k = 'L1'),
                                                          p_role => 'scorer', p_max_uses => 2) i;
insert into t42 (k, id, code)
select 'o_viewer', i.id, i.code from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer') i;
select ok((select bool_and(code ~ '^[A-HJ-NP-Z2-9]{8}$') from t42 where k like 'o\_%'),
  'owner: issues owner, scorer and viewer invites with 8-character codes without 0, O, 1 or I');
select is((select format('%s|%s|%s', role, max_uses, created_by) from public.invites where id = (select id from t42 where k = 'o_scorer')),
  'scorer|2|42000000-0000-0000-0000-000000000002', 'create_invite: role, uses and creator are recorded');
select ok((select expires_at between now() + interval '13 days 23 hours' and now() + interval '14 days 1 hour'
             from public.invites where id = (select id from t42 where k = 'o_owner')),
  'create_invite: expiry defaults to 14 days');

set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000004","role":"authenticated"}';
insert into t42 (k, id, code)
select 's_scorer', i.id, i.code from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'scorer') i;
insert into t42 (k, id, code)
select 's_viewer', i.id, i.code from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer') i;
select is((select count(*)::int from t42 where k like 's\_%'), 2, 'scorer: issues scorer and viewer invites');
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'owner')$$,
  '42501', null, 'scorer: may not issue an owner invite');

set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000005","role":"authenticated"}';
insert into t42 (k, id, code)
select 'v_viewer', i.id, i.code from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer') i;
select is((select role from public.invites where id = (select id from t42 where k = 'v_viewer')), 'viewer',
  'viewer: issues a viewer invite');
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'scorer')$$,
  '42501', null, 'viewer: may not issue a scorer invite');
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'owner')$$,
  '42501', null, 'viewer: may not issue an owner invite');

set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer')$$,
  '42501', null, 'a non-member: may not issue any invite');

set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000001","role":"authenticated"}';
insert into t42 (k, id, code)
select 'su_owner', i.id, i.code from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'owner') i;
select is((select role from public.invites where id = (select id from t42 where k = 'su_owner')), 'owner',
  'super admin: issues an owner invite in a league they are not a member of');

-- Arguments.
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'manager')$$,
  '22023', null, 'create_invite: a team role is refused');
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'commissioner')$$,
  '22023', null, 'create_invite: a retired role is refused');
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => null)$$,
  '22023', null, 'create_invite: a missing role is refused');
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer', p_max_uses => 0)$$,
  '22023', null, 'create_invite: zero uses is refused');
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer', p_max_uses => 501)$$,
  '22023', null, 'create_invite: more than 500 uses is refused');
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer',
                                                      p_expires_in => interval '91 days')$$,
  '22023', null, 'create_invite: an expiry over 90 days is refused');
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer',
                                                      p_expires_in => interval '0')$$,
  '22023', null, 'create_invite: a zero expiry is refused');
select throws_ok($$select * from public.create_invite(p_league => gen_random_uuid(), p_role => 'viewer')$$,
  'P0002', null, 'create_invite: an unknown league is P0002');

-- The 21st open invite. mover (a scorer) has none yet.
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok($$select public.create_invite((select id from t42 where k = 'L1'), 'viewer') from generate_series(1, 20)$$,
  'create_invite: 20 open invites are allowed');
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer')$$,
  '22023', 'you may have at most 20 open invites', 'create_invite: the 21st open invite is refused');
select lives_ok($$select public.revoke_invite(i.id) from (select id from public.invites
                   where created_by = '42000000-0000-0000-0000-000000000008' limit 1) i$$,
  'revoking one frees a place');
select lives_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer')$$,
  'create_invite: the freed place can be used again');

-- ------------------------------------------------------------
-- Visibility: the creator, and the league's owners.
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select array_agg(code order by code) from public.invites),
  (select array_agg(code order by code) from t42 where k like 's\_%'),
  'scorer: sees only the invites they created');
select is((select count(*)::int from public.v_invites), 2, 'scorer: v_invites lists only their own');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select array_agg(code) from public.invites), (select array_agg(code) from t42 where k = 'v_viewer'),
  'viewer: sees only the invite they created');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is((select count(*)::int from public.invites), 0, 'a non-member: sees no invites');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.v_invites where league_id = (select id from t42 where k = 'L1')), 28,
  'owner: sees every invite in the league, whoever created it');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.v_invites where league_id = (select id from t42 where k = 'L1')), 28,
  'a second owner: sees every invite too');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.v_invites where league_id = (select id from t42 where k = 'L1')), 28,
  'super admin: sees every invite');

-- ------------------------------------------------------------
-- redeem_invite
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(public.redeem_invite('  ' || lower((select code from t42 where k = 'o_scorer')) || ' '),
  jsonb_build_object('league_id', (select id from t42 where k = 'L1'), 'role', 'scorer', 'changed', true),
  'redeem: case and surrounding spaces are ignored; a new user becomes a scorer');
select is((select format('%s|%s', role, my_team_id is null) from public.league_memberships
            where league_id = (select id from t42 where k = 'L1') and user_id = '42000000-0000-0000-0000-000000000007'),
  'scorer|t', 'redeem: adds a league membership with no default team');
select is(public.redeem_invite((select code from t42 where k = 'o_scorer')),
  jsonb_build_object('league_id', (select id from t42 where k = 'L1'), 'role', 'scorer', 'changed', false),
  'redeem: the same role again changes nothing');
select is(public.redeem_invite((select code from t42 where k = 'o_viewer')),
  jsonb_build_object('league_id', (select id from t42 where k = 'L1'), 'role', 'scorer', 'changed', false),
  'redeem: a viewer invite never demotes a scorer');

set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(public.redeem_invite((select code from t42 where k = 'o_viewer')),
  jsonb_build_object('league_id', (select id from t42 where k = 'L1'), 'role', 'owner', 'changed', false),
  'redeem: a viewer invite never demotes an owner');

set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is(public.redeem_invite((select code from t42 where k = 'o_owner')),
  jsonb_build_object('league_id', (select id from t42 where k = 'L1'), 'role', 'owner', 'changed', true),
  'redeem: a scorer who redeems an owner invite is promoted');
select is((select my_team_id from public.league_memberships
            where league_id = (select id from t42 where k = 'L1') and user_id = '42000000-0000-0000-0000-000000000008'),
  '42a00000-0000-0000-0000-000000000001'::uuid, 'redeem: leaves the default team (my_team_id) alone');

set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000009","role":"authenticated"}';
select is(public.redeem_invite((select code from t42 where k = 's_scorer'))->>'role', 'scorer',
  'redeem: a viewer who redeems a scorer invite is promoted');

select throws_ok($$select public.redeem_invite('ZZZZZZZZ')$$, '22023', 'invite code not recognised',
  'redeem: an unknown code is refused');

-- A creator who is demoted below the invite's role: the invite is dead. The
-- creator removed altogether: dead too. A role still within reach: alive.
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000003","role":"authenticated"}';
insert into t42 (k, id, code)
select 'stale', i.id, i.code from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'owner') i;
insert into t42 (k, id, code)
select 'still', i.id, i.code from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'scorer') i;
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000010","role":"authenticated"}';
insert into t42 (k, id, code)
select 'gone', i.id, i.code from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'scorer') i;
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.set_league_role((select id from t42 where k = 'L1'), '42000000-0000-0000-0000-000000000003', 'scorer');
                  select public.remove_league_member((select id from t42 where k = 'L1'), '42000000-0000-0000-0000-000000000010')$$,
  'the original owner demotes own2 to scorer and removes gone');

set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.redeem_invite((select code from t42 where k = 'stale'))$$, '22023',
  'this invite is no longer valid: its creator can no longer grant that role',
  'redeem: an owner invite whose creator was demoted is refused');
select throws_ok($$select public.redeem_invite((select code from t42 where k = 'gone'))$$, '22023',
  'this invite is no longer valid: its creator can no longer grant that role',
  'redeem: an invite whose creator left the league is refused');
select is(public.redeem_invite((select code from t42 where k = 'still'))->>'role', 'scorer',
  'redeem: a scorer invite whose creator is still a scorer is honoured');

-- Uses, expiry, revoked, deleted league.
reset role;
select is((select use_count from public.invites where id = (select id from t42 where k = 'o_scorer')), 1,
  'redeem: only the changing redemption counted a use');
select is((select use_count from public.invites where id = (select id from t42 where k = 'o_viewer')), 0,
  'redeem: the no-op viewer redemptions counted none');
insert into public.invites (code, league_id, role, created_by, expires_at)
values ('EXPIRED2', (select id from t42 where k = 'L1'), 'viewer', '42000000-0000-0000-0000-000000000002', now() - interval '1 minute');
set local role authenticated;

set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select public.redeem_invite('EXPIRED2')$$, '22023', 'this invite has expired',
  'redeem: an expired invite is refused');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.redeem_invite((select code from t42 where k = 'o_scorer'))->>'role', 'scorer',
  'redeem: the last use of a two-use invite works');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.redeem_invite((select code from t42 where k = 'o_scorer'))$$, '22023', 'this invite has been used up',
  'redeem: a used-up invite is refused');

-- ------------------------------------------------------------
-- revoke_invite
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select public.revoke_invite((select id from t42 where k = 'su_owner'))$$, '42501', null,
  'revoke: a scorer cannot revoke an owner''s invite (they cannot see it)');
select lives_ok($$select public.revoke_invite((select id from t42 where k = 's_viewer'))$$,
  'revoke: a scorer revokes an invite they created');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select public.revoke_invite((select id from t42 where k = 'o_viewer'))$$, '42501', null,
  'revoke: a viewer cannot revoke someone else''s invite');
select throws_ok($$select public.revoke_invite(gen_random_uuid())$$, 'P0002', null, 'revoke: an unknown invite is P0002');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.revoke_invite((select id from t42 where k = 'v_viewer'))$$,
  'revoke: an owner revokes a viewer''s invite');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.revoke_invite((select id from t42 where k = 'o_viewer'))$$,
  'revoke: a super admin revokes an owner''s invite');
select lives_ok($$select public.revoke_invite((select id from t42 where k = 'o_viewer'))$$,
  'revoke: revoking twice is harmless');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.redeem_invite((select code from t42 where k = 'v_viewer'))$$, '22023', 'this invite has been revoked',
  'redeem: a revoked invite is refused');

-- A deleted league's invites are dead.
reset role;
set local request.jwt.claims = '{}';
update public.leagues set deleted_at = now() where id = (select id from t42 where k = 'L1');
set local role authenticated;
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.redeem_invite((select code from t42 where k = 'su_owner'))$$, '22023',
  'this invite is for a league that no longer exists', 'redeem: an invite for a deleted league is refused');
set local request.jwt.claims = '{"sub":"42000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select * from public.create_invite(p_league => (select id from t42 where k = 'L1'), p_role => 'viewer')$$,
  'P0002', null, 'create_invite: a deleted league is P0002');

-- Not signed in.
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$select * from public.create_invite(p_league => gen_random_uuid(), p_role => 'viewer')$$, '42501', null,
  'not signed in: create_invite');
select throws_ok($$select public.redeem_invite('ABCDEFGH')$$, '42501', null, 'not signed in: redeem_invite');
select throws_ok($$select public.revoke_invite(gen_random_uuid())$$, '42501', null, 'not signed in: revoke_invite');

select * from finish();
rollback;
