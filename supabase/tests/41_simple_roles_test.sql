-- ============================================================
-- Simple leagues (v2), Task 1: owner / scorer / viewer roles
-- (20261104000100_simple_roles.sql).
--
--   * create_league: any signed-in user; the caller becomes owner and
--     leagues.created_by (the original owner).
--   * set_league_role / remove_league_member: owners only (42501 otherwise).
--     The original owner can't be demoted, removed or leave (55000
--     "original owner: ..."), not by another owner, a super admin or
--     themselves. A second owner may leave.
--   * set_my_team: self only, a team of the same league (22023 otherwise),
--     null clears.
--   * my_memberships: role, is_original_owner and my_team_id per league.
--   * Organizations and team roles are gone.
--
-- Users: orig ...001 (creates League S), own2 ...002, scor ...003,
-- view ...004, super ...005, out ...006 (no membership).
-- ============================================================
begin;
select plan(48);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated',
       u.email, 'x', now(), now(), now()
from (values
  ('41000000-0000-0000-0000-000000000001', 'orig41@example.com'),
  ('41000000-0000-0000-0000-000000000002', 'own41@example.com'),
  ('41000000-0000-0000-0000-000000000003', 'scor41@example.com'),
  ('41000000-0000-0000-0000-000000000004', 'view41@example.com'),
  ('41000000-0000-0000-0000-000000000005', 'super41@example.com'),
  ('41000000-0000-0000-0000-000000000006', 'out41@example.com')
) as u(id, email);

update public.profiles set is_super_admin = true where id = '41000000-0000-0000-0000-000000000005';

-- Another league, with a team, for the cross-league checks.
insert into public.leagues (id, name) values ('41a00000-0000-0000-0000-00000000000b', 'League O');
insert into public.teams (id, league_id, name) values
  ('41d00000-0000-0000-0000-00000000000b', '41a00000-0000-0000-0000-00000000000b', 'Other Team');

create temp table t41 (league uuid);
grant all on t41 to authenticated;

-- ------------------------------------------------------------
-- What is gone
-- ------------------------------------------------------------
select hasnt_table('public', 'organizations', 'organizations is dropped');
select hasnt_table('public', 'organization_memberships', 'organization_memberships is dropped');
select hasnt_table('public', 'organization_accounts', 'organization_accounts is dropped');
select hasnt_table('public', 'team_memberships', 'team_memberships is dropped');
select hasnt_column('public', 'leagues', 'organization_id', 'leagues.organization_id is dropped');
select hasnt_column('public', 'teams', 'viewer_invites_enabled', 'teams.viewer_invites_enabled is dropped');
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('create_organization','create_organization_with_league','set_organization_role',
                        'remove_organization_member','organization_members','set_team_role',
                        'remove_team_member','transfer_player')),
  null,
  'the organization, team-role and transfer RPCs are dropped');
select is(
  (select count(*)::int from pg_proc where proname = 'create_league'), 1,
  'one create_league: (p_name, p_timezone)');

-- ------------------------------------------------------------
-- The membership shape
-- ------------------------------------------------------------
select has_column('public', 'league_memberships', 'my_team_id', 'league_memberships.my_team_id exists');
select throws_ok($$insert into public.league_memberships (league_id, user_id, role)
                   values ('41a00000-0000-0000-0000-00000000000b', '41000000-0000-0000-0000-000000000006', 'commissioner')$$,
  '23514', null, 'commissioner is no longer a league role');
select throws_ok($$insert into public.league_memberships (league_id, user_id, role, my_team_id)
                   values ('41a00000-0000-0000-0000-00000000000b', '41000000-0000-0000-0000-000000000006', 'viewer',
                           '41d00000-0000-0000-0000-0000000000ff')$$,
  '23503', null, 'my_team_id must be a team of the same league');

-- ------------------------------------------------------------
-- create_league
-- ------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$select public.create_league('Nobody')$$, '42501', null,
  'create_league: not signed in is refused');

set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$insert into t41 select public.create_league('League S')$$,
  'create_league: any signed-in user may create a league');
select is((select created_by from public.leagues where id = (select league from t41)),
  '41000000-0000-0000-0000-000000000001'::uuid, 'create_league: the caller is created_by (the original owner)');
select is((select role from public.league_memberships
            where league_id = (select league from t41) and user_id = '41000000-0000-0000-0000-000000000001'),
  'owner', 'create_league: the caller is owner');
select ok(private.is_league_owner((select league from t41)) and private.is_league_scorer((select league from t41)),
  'the owner is owner and scorer by the helpers');

-- ------------------------------------------------------------
-- set_league_role: the owner grants each role
-- ------------------------------------------------------------
select lives_ok($$select public.set_league_role((select league from t41), '41000000-0000-0000-0000-000000000002', 'owner')$$,
  'owner grants owner');
select lives_ok($$select public.set_league_role((select league from t41), '41000000-0000-0000-0000-000000000003', 'scorer')$$,
  'owner grants scorer');
select lives_ok($$select public.set_league_role((select league from t41), '41000000-0000-0000-0000-000000000004', 'viewer')$$,
  'owner grants viewer');
select throws_ok($$select public.set_league_role((select league from t41), '41000000-0000-0000-0000-000000000004', 'league_admin')$$,
  '22023', null, 'league_admin is not a league role');
select is(
  (select array_agg(role order by user_id) from public.league_memberships where league_id = (select league from t41)),
  array['owner','owner','scorer','viewer'], 'the four members hold their roles');

-- ------------------------------------------------------------
-- The scorer and the viewer
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000003","role":"authenticated"}';
select ok(not private.is_league_owner((select league from t41)) and private.is_league_scorer((select league from t41)),
  'a scorer is a scorer, not an owner, by the helpers');
select is(private.league_role((select league from t41)), 'scorer', 'league_role returns the stored role');
select throws_ok($$select public.set_league_role((select league from t41), '41000000-0000-0000-0000-000000000004', 'scorer')$$,
  '42501', null, 'a scorer may not set league roles');
select throws_ok($$select public.remove_league_member((select league from t41), '41000000-0000-0000-0000-000000000004')$$,
  '42501', null, 'a scorer may not remove another member');

set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000004","role":"authenticated"}';
select ok(not private.is_league_scorer((select league from t41)) and private.is_league_member((select league from t41)),
  'a viewer is a member, not a scorer');

set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000006","role":"authenticated"}';
select ok(not private.is_league_member((select league from t41)) and not private.is_league_scorer((select league from t41)),
  'an outsider is nothing in the league');

-- ------------------------------------------------------------
-- The original owner is permanent
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.set_league_role((select league from t41), '41000000-0000-0000-0000-000000000001', 'scorer')$$,
  '55000', 'original owner: the league''s creator cannot be demoted, removed or leave',
  'another owner cannot demote the original owner');
select throws_ok($$select public.remove_league_member((select league from t41), '41000000-0000-0000-0000-000000000001')$$,
  '55000', 'original owner: the league''s creator cannot be demoted, removed or leave',
  'another owner cannot remove the original owner');
select throws_ok($$update public.leagues set created_by = '41000000-0000-0000-0000-000000000002' where id = (select league from t41)$$,
  '42501', null, 'another owner cannot take over created_by');

set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000005","role":"authenticated"}';
select ok(private.is_league_owner((select league from t41)), 'a super admin is owner of every league');
select throws_ok($$select public.set_league_role((select league from t41), '41000000-0000-0000-0000-000000000001', 'viewer')$$,
  '55000', 'original owner: the league''s creator cannot be demoted, removed or leave',
  'a super admin cannot demote the original owner');
select throws_ok($$select public.remove_league_member((select league from t41), '41000000-0000-0000-0000-000000000001')$$,
  '55000', 'original owner: the league''s creator cannot be demoted, removed or leave',
  'a super admin cannot remove the original owner');

set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select public.remove_league_member((select league from t41), '41000000-0000-0000-0000-000000000001')$$,
  '55000', 'original owner: the league''s creator cannot be demoted, removed or leave',
  'the original owner cannot leave');
select throws_ok($$select public.set_league_role((select league from t41), '41000000-0000-0000-0000-000000000001', 'viewer')$$,
  '55000', 'original owner: the league''s creator cannot be demoted, removed or leave',
  'the original owner cannot demote themselves');

-- A second owner may leave.
set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.remove_league_member((select league from t41), '41000000-0000-0000-0000-000000000002')$$,
  'a second owner may leave');
select is(private.league_role((select league from t41)), null, 'the second owner is gone');

-- ------------------------------------------------------------
-- set_my_team
-- ------------------------------------------------------------
reset role;
insert into public.teams (id, league_id, name)
select '41d00000-0000-0000-0000-00000000000a', league, 'Home Team' from t41;
set local role authenticated;

set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.set_my_team((select league from t41), '41d00000-0000-0000-0000-00000000000b')$$,
  '22023', null, 'set_my_team: a team of another league is refused');
select lives_ok($$select public.set_my_team((select league from t41), '41d00000-0000-0000-0000-00000000000a')$$,
  'set_my_team: a member sets their team');
select is((select my_team_id from public.league_memberships
            where league_id = (select league from t41) and user_id = '41000000-0000-0000-0000-000000000003'),
  '41d00000-0000-0000-0000-00000000000a'::uuid, 'set_my_team: stored on the caller''s membership');
select is((select (public.my_memberships()->'leagues'->0->>'my_team_id')::uuid),
  '41d00000-0000-0000-0000-00000000000a'::uuid, 'my_memberships returns my_team_id');
select lives_ok($$select public.set_my_team((select league from t41), null)$$, 'set_my_team: null clears');
select is((select my_team_id from public.league_memberships
            where league_id = (select league from t41) and user_id = '41000000-0000-0000-0000-000000000003'),
  null, 'set_my_team: cleared');

set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.set_my_team((select league from t41), '41d00000-0000-0000-0000-00000000000a')$$,
  '42501', null, 'set_my_team: a non-member is refused');

-- ------------------------------------------------------------
-- my_memberships
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.my_memberships(),
  jsonb_build_object('is_super_admin', false,
    'leagues', jsonb_build_array(jsonb_build_object(
      'league_id', (select league from t41), 'league_name', 'League S', 'role', 'owner',
      'is_original_owner', true, 'my_team_id', null))),
  'my_memberships: the creator is the original owner');

set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(public.my_memberships()->'leagues'->0->>'is_original_owner', 'false',
  'my_memberships: a scorer is not the original owner');
select is(public.my_memberships()->'leagues'->0->>'role', 'scorer', 'my_memberships: the scorer''s role');

set local request.jwt.claims = '{"sub":"41000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is(public.my_memberships()->'leagues', '[]'::jsonb, 'my_memberships: an outsider has no leagues');

select * from finish();
rollback;
