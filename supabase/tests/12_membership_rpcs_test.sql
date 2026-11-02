-- ============================================================
-- League, invite and membership RPCs
-- (20261023000300_league_membership_rpcs.sql).
--
-- Fixtures are inserted as postgres; every RPC call runs as a persona with
-- `set local role authenticated` + request.jwt.claims.
--
-- Personas (12000000-0000-0000-0000-0000000000NN):
--   01 super     profiles.is_super_admin, no memberships
--   02 comm      L1 commissioner (also commissioner of the deleted L3)
--   03 ladmin    L1 league_admin
--   04 lview     L1 viewer
--   05 m1        T1 manager (also viewer of the deleted team T4)
--   06 ta1       T1 team_admin
--   07 tv1       T1 viewer
--   08 founder   no memberships; creates leagues
--   09 joiner    no memberships; redeems league invites
--   10 commB     L2 commissioner
--   11 m2        T2 manager
--   12 newbie    no memberships; redeems team invites
--   13 tgt       no memberships; target of set_league_role
--   14 tgt2      no memberships; target of set_team_role
--   15 m1b       T1 manager (a second one)
--   16 nobody    no memberships, ever
--   17 late      no memberships; redeems the last use of a multi-use invite
--   18 exadmin   L1 league_admin; mints invites, then is removed (section 3b)
--   19 excomm    L1 commissioner; mints a commissioner invite, then is demoted
--                to league_admin (section 3b)
--   20 heir      no memberships; redeems an L2 commissioner invite
--   21 exmgr     T2 manager; mints a team invite, then is demoted to viewer
--   22 selfmgr   T1 manager; demotes, then removes, themselves
--   23 quitmgr   T1 manager; removes themselves
--   24 both      L1 viewer + T1 viewer + T2 team_admin (my_memberships)
--
-- Leagues (12a00000-...-00000000000N): L1, L2, L3 (soft-deleted).
-- Teams   (12d00000-...-00000000000N): T1 Tigers, T2 Bears (L1); T3 Hawks (L2);
--                                      T4 Old Sox (L1, soft-deleted).
--
-- Invites created through create_invite are captured in the temp table inv
-- (label -> id, code) so later sections can redeem and revoke them.
-- ============================================================

begin;
select plan(177);

-- ------------------------------------------------------------
-- Users
-- ------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('12000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('rpc-user-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 24) as n;

update public.profiles set is_super_admin = true
 where id = '12000000-0000-0000-0000-000000000001';

-- ------------------------------------------------------------
-- Fixtures (as postgres)
-- ------------------------------------------------------------
insert into public.leagues (id, name, deleted_at) values
  ('12a00000-0000-0000-0000-000000000001', 'League One',   null),
  ('12a00000-0000-0000-0000-000000000002', 'League Two',   null),
  ('12a00000-0000-0000-0000-000000000003', 'League Three', now());

insert into public.teams (id, league_id, name, deleted_at) values
  ('12d00000-0000-0000-0000-000000000001', '12a00000-0000-0000-0000-000000000001', 'Tigers',  null),
  ('12d00000-0000-0000-0000-000000000002', '12a00000-0000-0000-0000-000000000001', 'Bears',   null),
  ('12d00000-0000-0000-0000-000000000003', '12a00000-0000-0000-0000-000000000002', 'Hawks',   null),
  ('12d00000-0000-0000-0000-000000000004', '12a00000-0000-0000-0000-000000000001', 'Old Sox', now());

insert into public.league_memberships (league_id, user_id, role) values
  ('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000002', 'commissioner'),
  ('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000003', 'league_admin'),
  ('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000004', 'viewer'),
  ('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000018', 'league_admin'),
  ('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000019', 'commissioner'),
  ('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000024', 'viewer'),
  ('12a00000-0000-0000-0000-000000000002', '12000000-0000-0000-0000-000000000010', 'commissioner'),
  ('12a00000-0000-0000-0000-000000000003', '12000000-0000-0000-0000-000000000002', 'commissioner');

insert into public.team_memberships (team_id, user_id, role) values
  ('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000005', 'manager'),
  ('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000006', 'team_admin'),
  ('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000007', 'viewer'),
  ('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000015', 'manager'),
  ('12d00000-0000-0000-0000-000000000002', '12000000-0000-0000-0000-000000000011', 'manager'),
  ('12d00000-0000-0000-0000-000000000002', '12000000-0000-0000-0000-000000000021', 'manager'),
  ('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000022', 'manager'),
  ('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000023', 'manager'),
  ('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000024', 'viewer'),
  ('12d00000-0000-0000-0000-000000000002', '12000000-0000-0000-0000-000000000024', 'team_admin'),
  ('12d00000-0000-0000-0000-000000000004', '12000000-0000-0000-0000-000000000005', 'viewer');

-- Invites with known codes. created_by defaults to auth.uid(), null here.
insert into public.invites (code, league_id, team_id, role, expires_at, max_uses, use_count, revoked_at, created_by) values
  ('EXPIRED1', '12a00000-0000-0000-0000-000000000001', null, 'viewer', now() - interval '1 day', 1, 0, null, null),
  ('REVOKED1', '12a00000-0000-0000-0000-000000000001', null, 'viewer', now() + interval '1 day', 1, 0, now(), null),
  ('MULTI001', '12a00000-0000-0000-0000-000000000001', null, 'viewer', now() + interval '1 day', 2, 1, null, null),
  ('NODEMOTE', '12a00000-0000-0000-0000-000000000001', null, 'viewer', now() + interval '1 day', 5, 0, null, null),
  ('TEAMVIEW', '12a00000-0000-0000-0000-000000000001', '12d00000-0000-0000-0000-000000000001',
               'viewer', now() + interval '1 day', 5, 0, null, null),
  ('LVCREATE', '12a00000-0000-0000-0000-000000000001', null, 'viewer', now() + interval '1 day', 1, 0, null,
               '12000000-0000-0000-0000-000000000004'),
  ('DEADTEAM', '12a00000-0000-0000-0000-000000000001', '12d00000-0000-0000-0000-000000000004',
               'viewer', now() + interval '1 day', 1, 0, null, null);

create temp table inv (label text primary key, id uuid not null, code text);
grant select, insert on inv to authenticated;

-- ------------------------------------------------------------
-- Function attributes (as postgres)
-- ------------------------------------------------------------
create temp view rpcs as
select unnest(array[
  'public.create_league(uuid,text,text)',
  'public.create_invite(uuid,uuid,uuid,text,integer,interval)',
  'public.redeem_invite(text)',
  'public.revoke_invite(uuid)',
  'public.set_league_role(uuid,uuid,text)',
  'public.remove_league_member(uuid,uuid)',
  'public.set_team_role(uuid,uuid,text)',
  'public.remove_team_member(uuid,uuid)',
  'public.my_memberships()'
]::regprocedure[]) as f;

select is((select count(*)::int from rpcs join pg_proc p on p.oid = rpcs.f where p.prosecdef), 9,
  'all nine RPCs are security definer');
select is((select count(*)::int from rpcs join pg_proc p on p.oid = rpcs.f
            where p.proconfig @> array['search_path=public, pg_temp']), 9,
  'all nine RPCs pin search_path = public, pg_temp');
select is((select count(*)::int from rpcs where has_function_privilege('anon', f, 'execute')), 0,
  'anon cannot execute any of the RPCs');
select is((select count(*)::int from rpcs where has_function_privilege('authenticated', f, 'execute')), 9,
  'authenticated can execute every RPC');
select ok(
  not has_function_privilege('authenticated', 'private.can_issue_invite(uuid,uuid,uuid,uuid,text)', 'execute')
  and not has_function_privilege('anon', 'private.can_issue_invite(uuid,uuid,uuid,uuid,text)', 'execute'),
  'private.can_issue_invite is callable only from the definer RPCs (no probing other users'' roles)');

set local role authenticated;

-- ------------------------------------------------------------
-- Not signed in: every RPC refuses.
-- ------------------------------------------------------------
set local request.jwt.claims = '{"role":"authenticated"}';

select throws_ok($$select public.create_league(gen_random_uuid(), 'Anon League')$$, '42501', null,
  'create_league requires a signed-in caller');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer')$$, '42501', null,
  'create_invite requires a signed-in caller');
select throws_ok($$select public.redeem_invite('NODEMOTE')$$, '42501', null,
  'redeem_invite requires a signed-in caller');
select throws_ok($$select public.revoke_invite(gen_random_uuid())$$, '42501', null,
  'revoke_invite requires a signed-in caller');
select throws_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'viewer')$$, '42501', null,
  'set_league_role requires a signed-in caller');
select throws_ok($$select public.remove_league_member('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000004')$$, '42501', null,
  'remove_league_member requires a signed-in caller');
select throws_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000014', 'viewer')$$, '42501', null,
  'set_team_role requires a signed-in caller');
select throws_ok($$select public.remove_team_member('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000007')$$, '42501', null,
  'remove_team_member requires a signed-in caller');
select throws_ok($$select public.my_memberships()$$, '42501', null,
  'my_memberships requires a signed-in caller');

-- ============================================================
-- 1. create_league (into the founder's own organization; since
--    20261028000500 only organization owners and admins add leagues, and the
--    persona sweep for that is in 37_org_rpcs_test.sql)
-- ============================================================
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000008","role":"authenticated"}';
select set_config('t.founder_org', public.create_organization('Founders Org')::text, true);

select throws_ok($$select public.create_league(current_setting('t.founder_org')::uuid, '   ')$$, '22023', null, 'create_league: a blank name is rejected');
select throws_ok($$select public.create_league(current_setting('t.founder_org')::uuid, null)$$, '22023', null, 'create_league: a null name is rejected');
select throws_ok($$select public.create_league(current_setting('t.founder_org')::uuid, 'Mars League', 'Mars/Olympus_Mons')$$, '22023', null,
  'create_league: an unknown timezone is rejected');

select lives_ok(
  $$insert into inv (label, id) select 'founded', public.create_league(current_setting('t.founder_org')::uuid, '  Founders League  ', 'America/Chicago')$$,
  'create_league: an organization owner can create a league');

select is(
  (select array[l.name, l.timezone, l.created_by::text] from public.leagues l
    where l.id = (select id from inv where label = 'founded')),
  array['Founders League', 'America/Chicago', '12000000-0000-0000-0000-000000000008'],
  'create_league: the league has the trimmed name, the timezone and created_by = caller');
select is(
  (select l.organization_id::text from public.leagues l
    where l.id = (select id from inv where label = 'founded')),
  current_setting('t.founder_org'),
  'create_league: the league belongs to the organization it was made in (billing lives there, G7)');
select is(
  (select r.name from public.leagues l join public.rulesets r on r.id = l.ruleset_id and r.league_id = l.id
    where l.id = (select id from inv where label = 'founded')),
  'Default rules',
  'create_league: leagues.ruleset_id is the league''s own ''Default rules'' ruleset');
select is(
  (select count(*)::int from public.rulesets where league_id = (select id from inv where label = 'founded')),
  1,
  'create_league: exactly one ruleset');
select is(
  (select array_agg(s.name || ':' || s.is_current) from public.seasons s
    where s.league_id = (select id from inv where label = 'founded')),
  array[extract(year from now())::int || ' Season:true'],
  'create_league: one current season named "<year> Season"');
select is(
  (select array_agg(m.user_id::text || ':' || m.role) from public.league_memberships m
    where m.league_id = (select id from inv where label = 'founded')),
  array['12000000-0000-0000-0000-000000000008:commissioner'],
  'create_league: the caller is the league''s only member, as commissioner');

select lives_ok(
  $$insert into inv (label, id) select 'founded_default_tz', public.create_league(current_setting('t.founder_org')::uuid, 'Default TZ League')$$,
  'create_league: the timezone may be omitted');
select is(
  (select timezone from public.leagues where id = (select id from inv where label = 'founded_default_tz')),
  'America/New_York',
  'create_league: the timezone defaults to America/New_York');

-- ============================================================
-- 2. create_invite
-- ============================================================

-- comm: L1 commissioner
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';

select lives_ok(
  $$insert into inv select 'comm_commish', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'commissioner') i$$,
  'create_invite: a commissioner may invite a commissioner');
select ok(
  (select code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$' from inv where label = 'comm_commish'),
  'create_invite: the code is 8 characters from the unambiguous alphabet');
select is(
  (select array[i.code, i.role, coalesce(i.team_id::text, '-'), i.created_by::text,
                i.max_uses::text, i.use_count::text]
     from public.invites i where i.id = (select id from inv where label = 'comm_commish')),
  array[(select code from inv where label = 'comm_commish'), 'commissioner', '-',
        '12000000-0000-0000-0000-000000000002', '1', '0'],
  'create_invite: the stored invite matches (code, role, no team, created_by, max_uses 1, unused)');
select is(
  (select expires_at from public.invites where id = (select id from inv where label = 'comm_commish')),
  now() + interval '14 days',
  'create_invite: expires 14 days from now by default');

select lives_ok(
  $$insert into inv select 'comm_multi', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer', p_team => null, p_max_uses => 3, p_expires_in => interval '1 day') i$$,
  'create_invite: max_uses and expiry may be given');
select is(
  (select array[max_uses::text, (expires_at = now() + interval '1 day')::text]
     from public.invites where id = (select id from inv where label = 'comm_multi')),
  array['3', 'true'],
  'create_invite: the given max_uses and expiry are stored');

select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'manager')$$,
  '22023', null, 'create_invite: a team role needs a team');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'team_admin')$$,
  '22023', null, 'create_invite: team_admin needs a team');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'league_admin',
                                                      p_team => '12d00000-0000-0000-0000-000000000001')$$,
  '22023', null, 'create_invite: a league role cannot carry a team');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'commissioner',
                                                      p_team => '12d00000-0000-0000-0000-000000000001')$$,
  '22023', null, 'create_invite: commissioner cannot carry a team');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer',
                                                      p_team => '12d00000-0000-0000-0000-000000000003')$$,
  '22023', null, 'create_invite: the team must be in the league');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer',
                                                      p_team => '12d00000-0000-0000-0000-000000000004')$$,
  '22023', null, 'create_invite: the team must not be soft-deleted');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer', p_team => gen_random_uuid())$$,
  '22023', null, 'create_invite: an unknown team is rejected');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'owner')$$,
  '22023', null, 'create_invite: an unknown role is rejected');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => null)$$,
  '22023', null, 'create_invite: a null role is rejected');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer', p_team => null, p_max_uses => 0)$$,
  '22023', null, 'create_invite: max_uses must be at least 1');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer', p_team => null, p_max_uses => 501)$$,
  '22023', null, 'create_invite: max_uses is capped at 500');
select lives_ok(
  $$insert into inv select 'comm_cap_uses', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer', p_team => null, p_max_uses => 500) i$$,
  'create_invite: max_uses of exactly 500 is allowed');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer', p_team => null, p_max_uses => 1, p_expires_in => interval '91 days')$$,
  '22023', null, 'create_invite: the expiry is capped at 90 days');
select lives_ok(
  $$insert into inv select 'comm_cap_expiry', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer', p_team => null, p_max_uses => 1, p_expires_in => interval '90 days') i$$,
  'create_invite: an expiry of exactly 90 days is allowed');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer', p_team => null, p_max_uses => 1, p_expires_in => interval '0')$$,
  '22023', null, 'create_invite: a zero expiry is rejected');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer', p_team => null, p_max_uses => 1, p_expires_in => interval '-1 day')$$,
  '22023', null, 'create_invite: a negative expiry is rejected');
select throws_ok($$select * from public.create_invite(p_league => gen_random_uuid(), p_role => 'viewer')$$,
  'P0002', null, 'create_invite: an unknown league is P0002');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000003', p_role => 'viewer')$$,
  'P0002', null, 'create_invite: a soft-deleted league is P0002 (even for its commissioner)');

-- ladmin: L1 league_admin
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000003","role":"authenticated"}';

select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'commissioner')$$,
  '42501', null, 'create_invite: a league_admin may not invite a commissioner');
select lives_ok(
  $$insert into inv select 'ladmin_ladmin', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'league_admin') i$$,
  'create_invite: league staff may invite a league_admin');
select lives_ok(
  $$insert into inv select 'ladmin_lview', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer') i$$,
  'create_invite: league staff may invite a league viewer');
select lives_ok(
  $$insert into inv select 'ladmin_t1mgr', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'manager',
                                p_team => '12d00000-0000-0000-0000-000000000001') i$$,
  'create_invite: league staff may invite a team manager');
select lives_ok(
  $$insert into inv select 'ladmin_t2view', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer',
                                p_team => '12d00000-0000-0000-0000-000000000002') i$$,
  'create_invite: league staff may invite a team viewer to any team in the league');

-- super admin
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000001","role":"authenticated"}';

select lives_ok(
  $$insert into inv select 'super_commish', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'commissioner') i$$,
  'create_invite: a super admin may invite a commissioner');

-- lview: L1 viewer
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000004","role":"authenticated"}';

select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer')$$,
  '42501', null, 'create_invite: a league viewer may not invite a league viewer');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer',
                                                      p_team => '12d00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'create_invite: a league viewer may not invite a team viewer');

-- m1: T1 manager
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000005","role":"authenticated"}';

select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'manager',
                                                      p_team => '12d00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'create_invite: a manager may not invite a manager');
select lives_ok(
  $$insert into inv select 'm1_tadmin', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'team_admin',
                                p_team => '12d00000-0000-0000-0000-000000000001') i$$,
  'create_invite: a manager may invite a team_admin to their team');
select lives_ok(
  $$insert into inv select 'm1_tview', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer',
                                p_team => '12d00000-0000-0000-0000-000000000001') i$$,
  'create_invite: a manager may invite a team viewer to their team');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'team_admin',
                                                      p_team => '12d00000-0000-0000-0000-000000000002')$$,
  '42501', null, 'create_invite: a manager may not invite to another team');
select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer')$$,
  '42501', null, 'create_invite: a manager may not invite a league viewer');

-- ta1: T1 team_admin
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000006","role":"authenticated"}';

select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'team_admin',
                                                      p_team => '12d00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'create_invite: a team_admin may not invite a team_admin (team viewer invites only, D-75: test 38)');

-- commB: L2 commissioner
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000010","role":"authenticated"}';

select throws_ok($$select * from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer')$$,
  '42501', null, 'create_invite: another league''s commissioner may not invite to L1');

select is(
  (select count(distinct code)::int from inv where code is not null),
  (select count(*)::int from inv where code is not null),
  'create_invite: every generated code is distinct');

-- ============================================================
-- 3. redeem_invite
-- ============================================================

-- joiner: no memberships
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000009","role":"authenticated"}';

select is(
  public.redeem_invite('  ' || lower((select code from inv where label = 'ladmin_lview')) || ' '),
  jsonb_build_object('organization_id', private.org_of_league('12a00000-0000-0000-0000-000000000001'),
                     'league_id', '12a00000-0000-0000-0000-000000000001'::uuid, 'team_id', null, 'role', 'viewer',
                     'changed', true),
  'redeem_invite: case-insensitive, trims whitespace, returns {organization_id, league_id, team_id, role, changed}');
select is(
  (select role from public.league_memberships
    where league_id = '12a00000-0000-0000-0000-000000000001' and user_id = '12000000-0000-0000-0000-000000000009'),
  'viewer',
  'redeem_invite: the league membership was created');
select throws_ok(
  format('select public.redeem_invite(%L)', (select code from inv where label = 'ladmin_lview')),
  '22023', null,
  'redeem_invite: a single-use invite cannot be redeemed twice');
select is(
  public.redeem_invite((select code from inv where label = 'ladmin_ladmin')),
  jsonb_build_object('organization_id', private.org_of_league('12a00000-0000-0000-0000-000000000001'),
                     'league_id', '12a00000-0000-0000-0000-000000000001'::uuid, 'team_id', null, 'role', 'league_admin',
                     'changed', true),
  'redeem_invite: a higher league role upgrades the membership');
select is(
  (select role from public.league_memberships
    where league_id = '12a00000-0000-0000-0000-000000000001' and user_id = '12000000-0000-0000-0000-000000000009'),
  'league_admin',
  'redeem_invite: the membership is now league_admin');
select is(
  public.redeem_invite('NODEMOTE'),
  jsonb_build_object('organization_id', private.org_of_league('12a00000-0000-0000-0000-000000000001'),
                     'league_id', '12a00000-0000-0000-0000-000000000001'::uuid, 'team_id', null, 'role', 'league_admin',
                     'changed', false),
  'redeem_invite: a lower league role never demotes; the existing role is returned and changed is false');
select is(
  (select role from public.league_memberships
    where league_id = '12a00000-0000-0000-0000-000000000001' and user_id = '12000000-0000-0000-0000-000000000009'),
  'league_admin',
  'redeem_invite: the membership is still league_admin');

select throws_ok($$select public.redeem_invite('EXPIRED1')$$, '22023', null, 'redeem_invite: an expired invite is rejected');
select throws_ok($$select public.redeem_invite('REVOKED1')$$, '22023', null, 'redeem_invite: a revoked invite is rejected');
select throws_ok($$select public.redeem_invite('NOSUCHXX')$$, '22023', null, 'redeem_invite: an unknown code is rejected');
select throws_ok($$select public.redeem_invite('')$$,         '22023', null, 'redeem_invite: an empty code is rejected');
select throws_ok($$select public.redeem_invite(null)$$,       '22023', null, 'redeem_invite: a null code is rejected');
select throws_ok($$select public.redeem_invite('DEADTEAM')$$, '22023', null,
  'redeem_invite: an invite to a soft-deleted team is rejected');

-- late: takes the last use of MULTI001 (max_uses 2, use_count 1)
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000017","role":"authenticated"}';
select is(
  public.redeem_invite(E'\t multi001\r\n')->>'role',
  'viewer',
  'redeem_invite: a multi-use invite can be redeemed while uses remain (tabs/newlines trimmed too)');

-- founder: MULTI001 is now used up
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000008","role":"authenticated"}';
select throws_ok($$select public.redeem_invite('MULTI001')$$, '22023', null,
  'redeem_invite: a multi-use invite is rejected once max_uses is reached');

-- newbie: team invites
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000012","role":"authenticated"}';

select is(
  public.redeem_invite((select code from inv where label = 'm1_tview')),
  jsonb_build_object('organization_id', private.org_of_league('12a00000-0000-0000-0000-000000000001'),
                     'league_id', '12a00000-0000-0000-0000-000000000001'::uuid,
                     'team_id',   '12d00000-0000-0000-0000-000000000001'::uuid, 'role', 'viewer',
                     'changed', true),
  'redeem_invite: a team invite returns the league, team and role');
select is(
  (select role from public.team_memberships
    where team_id = '12d00000-0000-0000-0000-000000000001' and user_id = '12000000-0000-0000-0000-000000000012'),
  'viewer',
  'redeem_invite: the team membership was created');
select is(
  (select count(*)::int from public.league_memberships where user_id = '12000000-0000-0000-0000-000000000012'),
  0,
  'redeem_invite: a team invite creates no league membership');
select ok(private.is_league_member('12a00000-0000-0000-0000-000000000001'),
  'redeem_invite: the team membership alone makes the user a league member');
select is(
  public.redeem_invite((select code from inv where label = 'm1_tadmin'))->>'role',
  'team_admin',
  'redeem_invite: a higher team role upgrades the team membership');

-- m1: already T1 manager
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(
  public.redeem_invite('TEAMVIEW')->>'role',
  'manager',
  'redeem_invite: a lower team role never demotes a manager');
select is(
  (select role from public.team_memberships
    where team_id = '12d00000-0000-0000-0000-000000000001' and user_id = '12000000-0000-0000-0000-000000000005'),
  'manager',
  'redeem_invite: the manager is still manager');

-- use_count, read as comm (league staff can read every L1 invite)
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  (select array_agg(i.use_count order by i.code) from public.invites i
    where i.code in ('MULTI001', 'NODEMOTE', 'TEAMVIEW', 'EXPIRED1', 'REVOKED1')),
  array[0, 2, 0, 0, 0],
  'redeem_invite: use_count counts only redemptions that changed a membership (EXPIRED1, MULTI001, NODEMOTE, REVOKED1, TEAMVIEW)');
select is(
  (select array_agg(i.use_count order by v.label) from inv v join public.invites i on i.id = v.id
    where v.label in ('ladmin_ladmin', 'ladmin_lview', 'm1_tadmin', 'm1_tview')),
  array[1, 1, 1, 1],
  'redeem_invite: each successful redemption counted once');

-- ============================================================
-- 3b. An invite dies when its creator can no longer issue it.
-- ============================================================

-- exadmin (L1 league_admin) mints a league_admin and a viewer invite
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000018","role":"authenticated"}';
select lives_ok(
  $$insert into inv select 'exadmin_ladmin', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'league_admin', p_team => null, p_max_uses => 5) i$$,
  'stale creator: a league_admin mints a league_admin invite');
select lives_ok(
  $$insert into inv select 'exadmin_lview', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer', p_team => null, p_max_uses => 5) i$$,
  'stale creator: a league_admin mints a viewer invite');

-- excomm (second L1 commissioner) mints a commissioner invite
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000019","role":"authenticated"}';
select lives_ok(
  $$insert into inv select 'excomm_commish', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'commissioner', p_team => null, p_max_uses => 5) i$$,
  'stale creator: a commissioner mints a commissioner invite');

-- exmgr (T2 manager) mints a team viewer invite
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000021","role":"authenticated"}';
select lives_ok(
  $$insert into inv select 'exmgr_tview', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000001', p_role => 'viewer',
                                p_team => '12d00000-0000-0000-0000-000000000002', p_max_uses => 5) i$$,
  'stale creator: a manager mints a team viewer invite');

-- comm removes exadmin and demotes excomm; ladmin demotes exmgr
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.remove_league_member('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000018')$$,
  'stale creator: the commissioner removes the league_admin');
select lives_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000019', 'league_admin')$$,
  'stale creator: the commissioner demotes the other commissioner to league_admin');
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000002', '12000000-0000-0000-0000-000000000021', 'viewer')$$,
  'stale creator: league staff demote the manager to viewer');

-- The removed league_admin cannot use their own invite to come back
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000018","role":"authenticated"}';
select throws_ok(format('select public.redeem_invite(%L)', (select code from inv where label = 'exadmin_ladmin')),
  '22023', null, 'redeem_invite: a removed league_admin''s league_admin invite is dead (even for themselves)');

-- The demoted commissioner cannot use their commissioner invite to restore themselves
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000019","role":"authenticated"}';
select throws_ok(format('select public.redeem_invite(%L)', (select code from inv where label = 'excomm_commish')),
  '22023', null, 'redeem_invite: a demoted commissioner''s commissioner invite is dead');

-- Nor can anyone else use the stale creators' invites
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000016","role":"authenticated"}';
select throws_ok(format('select public.redeem_invite(%L)', (select code from inv where label = 'exadmin_lview')),
  '22023', null, 'redeem_invite: a removed league_admin''s viewer invite is dead for others too');
select throws_ok(format('select public.redeem_invite(%L)', (select code from inv where label = 'exmgr_tview')),
  '22023', null, 'redeem_invite: a demoted manager''s team invite is dead');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  (select array_agg(i.use_count order by v.label) from inv v join public.invites i on i.id = v.id
    where v.label in ('excomm_commish', 'exadmin_ladmin', 'exadmin_lview', 'exmgr_tview')),
  array[0, 0, 0, 0],
  'redeem_invite: rejected stale invites count no use');
select is(
  (select array_agg(right(user_id::text, 2) || ':' || role order by user_id) from public.league_memberships
    where league_id = '12a00000-0000-0000-0000-000000000001'
      and user_id in ('12000000-0000-0000-0000-000000000018', '12000000-0000-0000-0000-000000000019')),
  array['19:league_admin'],
  'stale creators did not regain anything');

-- Positive control: a commissioner invite from a current commissioner works end to end
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000010","role":"authenticated"}';
select lives_ok(
  $$insert into inv select 'commB_commish', i.id, i.code
      from public.create_invite(p_league => '12a00000-0000-0000-0000-000000000002', p_role => 'commissioner') i$$,
  'create_invite: L2''s commissioner mints a commissioner invite');
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000020","role":"authenticated"}';
select is(
  public.redeem_invite((select code from inv where label = 'commB_commish')),
  jsonb_build_object('organization_id', private.org_of_league('12a00000-0000-0000-0000-000000000002'),
                     'league_id', '12a00000-0000-0000-0000-000000000002'::uuid, 'team_id', null, 'role', 'commissioner',
                     'changed', true),
  'redeem_invite: a commissioner invite from a current commissioner grants commissioner');

-- ============================================================
-- 4. revoke_invite
-- ============================================================

-- ta1: not creator, not staff, not the team's manager
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok(format('select public.revoke_invite(%L)', (select id from inv where label = 'm1_tview')),
  '42501', null, 'revoke_invite: a team_admin may not revoke');

-- m2: manager of another team
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000011","role":"authenticated"}';
select throws_ok(format('select public.revoke_invite(%L)', (select id from inv where label = 'm1_tview')),
  '42501', null, 'revoke_invite: another team''s manager may not revoke');

-- m1
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok(format('select public.revoke_invite(%L)', (select id from inv where label = 'comm_multi')),
  '42501', null, 'revoke_invite: a manager may not revoke a league-level invite');
select lives_ok(format('select public.revoke_invite(%L)', (select id from inv where label = 'm1_tview')),
  'revoke_invite: the creator may revoke');
select lives_ok(format('select public.revoke_invite(%L)', (select id from inv where label = 'ladmin_t1mgr')),
  'revoke_invite: the team''s manager may revoke a team invite someone else created');

-- lview: creator of LVCREATE, otherwise only a league viewer
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(
  format('select public.revoke_invite(%L)',
         (select id from inv where label = 'comm_multi')),
  '42501', null, 'revoke_invite: a league viewer may not revoke an invite they did not create');

-- reset role briefly to look up fixture ids (lview cannot read invites)
reset role;
insert into inv select 'fixture_' || lower(code), id, code from public.invites
 where code in ('LVCREATE', 'NODEMOTE');
set local role authenticated;

select lives_ok(format('select public.revoke_invite(%L)', (select id from inv where label = 'fixture_lvcreate')),
  'revoke_invite: a creator who is not staff may revoke their own invite');

-- comm: league staff
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(format('select public.revoke_invite(%L)', (select id from inv where label = 'super_commish')),
  'revoke_invite: league staff may revoke any league invite');
select throws_ok($$select public.revoke_invite(gen_random_uuid())$$, 'P0002', null,
  'revoke_invite: an unknown invite is P0002');
select is(
  (select array_agg(v.label order by v.label) from inv v join public.invites i on i.id = v.id
    where i.revoked_at is not null),
  array['fixture_lvcreate', 'ladmin_t1mgr', 'm1_tview', 'super_commish'],
  'revoke_invite: exactly the four allowed revocations took effect');

-- tgt2: a revoked invite cannot be redeemed
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000014","role":"authenticated"}';
select throws_ok(format('select public.redeem_invite(%L)', (select code from inv where label = 'ladmin_t1mgr')),
  '22023', null, 'redeem_invite: a revoked invite created through create_invite is rejected');

-- ============================================================
-- 5. set_league_role / remove_league_member   (target: tgt ...13)
-- ============================================================

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'viewer')$$,
  '42501', null, 'set_league_role: a league viewer may not set roles');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'viewer')$$,
  '42501', null, 'set_league_role: a team manager may not set league roles');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000010","role":"authenticated"}';
select throws_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'viewer')$$,
  '42501', null, 'set_league_role: another league''s commissioner may not set L1 roles');

-- ladmin: league staff
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'viewer')$$,
  'set_league_role: league staff may add a user as viewer');
select is(
  (select role from public.league_memberships
    where league_id = '12a00000-0000-0000-0000-000000000001' and user_id = '12000000-0000-0000-0000-000000000013'),
  'viewer', 'set_league_role: the membership was inserted');
select lives_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'league_admin')$$,
  'set_league_role: league staff may promote to league_admin');
select is(
  (select role from public.league_memberships
    where league_id = '12a00000-0000-0000-0000-000000000001' and user_id = '12000000-0000-0000-0000-000000000013'),
  'league_admin', 'set_league_role: the membership was updated');
select throws_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'commissioner')$$,
  '42501', null, 'set_league_role: a league_admin may not grant commissioner');
select throws_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000003', 'commissioner')$$,
  '42501', null, 'set_league_role: a league_admin may not promote themselves to commissioner');
select throws_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000002', 'viewer')$$,
  '42501', null, 'set_league_role: a league_admin may not change a commissioner');
select throws_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', gen_random_uuid(), 'viewer')$$,
  'P0002', null, 'set_league_role: an unknown user is P0002');
select throws_ok($$select public.set_league_role(gen_random_uuid(), '12000000-0000-0000-0000-000000000013', 'viewer')$$,
  'P0002', null, 'set_league_role: an unknown league is P0002');
select throws_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'manager')$$,
  '22023', null, 'set_league_role: a team role is rejected');

-- comm: commissioner
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'commissioner')$$,
  'set_league_role: a commissioner may grant commissioner');
select lives_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'league_admin')$$,
  'set_league_role: a commissioner may demote another commissioner');
-- G8 (20261028000400): a league no longer needs its own commissioner; the
-- organization keeps an owner instead (Task 2). The last one may step down.
select lives_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000002', 'league_admin')$$,
  'set_league_role: the last commissioner may be demoted (G8)');
select is(
  (select count(*)::int from public.league_memberships
    where league_id = '12a00000-0000-0000-0000-000000000001' and role = 'commissioner'),
  0, 'set_league_role: L1 is left with no direct commissioner');

-- super admin
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000002', 'commissioner')$$,
  'set_league_role: a super admin may appoint a commissioner in a league that has none');
select lives_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013', 'commissioner')$$,
  'set_league_role: a super admin may grant commissioner');

-- remove_league_member
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.remove_league_member('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013')$$,
  '42501', null, 'remove_league_member: a league_admin may not remove a commissioner');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select public.remove_league_member('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000004')$$,
  '42501', null, 'remove_league_member: a team manager may not remove league members');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000013","role":"authenticated"}';
select lives_ok($$select public.remove_league_member('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000013')$$,
  'remove_league_member: a commissioner may leave while another commissioner remains');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.remove_league_member('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000002')$$,
  'remove_league_member: the last commissioner may leave (G8)');

-- Put comm back, so the sections below see L1 as before.
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.set_league_role('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000002', 'commissioner')$$,
  'set_league_role: a super admin re-appoints the commissioner who left');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000004","role":"authenticated"}';
select lives_ok($$select public.remove_league_member('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000004')$$,
  'remove_league_member: a league viewer may remove themselves');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.remove_league_member('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000009')$$,
  'remove_league_member: league staff may remove a league_admin');
select throws_ok($$select public.remove_league_member('12a00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000016')$$,
  'P0002', null, 'remove_league_member: removing a non-member is P0002');
select throws_ok($$select public.remove_league_member(gen_random_uuid(), '12000000-0000-0000-0000-000000000016')$$,
  'P0002', null, 'remove_league_member: an unknown league is P0002');
select is(
  (select array_agg(right(user_id::text, 2) || ':' || role order by user_id) from public.league_memberships
    where league_id = '12a00000-0000-0000-0000-000000000001'),
  array['02:commissioner', '03:league_admin', '17:viewer', '19:league_admin', '24:viewer'],
  'L1 league memberships after the role changes and removals');

-- ============================================================
-- 6. set_team_role / remove_team_member   (target: tgt2 ...14)
-- ============================================================

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000014', 'viewer')$$,
  '42501', null, 'set_team_role: a team_admin may not set roles');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000011","role":"authenticated"}';
select throws_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000014', 'viewer')$$,
  '42501', null, 'set_team_role: another team''s manager may not set roles');

-- m1: T1 manager
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000014', 'viewer')$$,
  'set_team_role: a manager may add a viewer');
select lives_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000014', 'team_admin')$$,
  'set_team_role: a manager may promote to team_admin');
select is(
  (select role from public.team_memberships
    where team_id = '12d00000-0000-0000-0000-000000000001' and user_id = '12000000-0000-0000-0000-000000000014'),
  'team_admin', 'set_team_role: the membership is team_admin');
select throws_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000014', 'manager')$$,
  '42501', null, 'set_team_role: a manager may not grant manager');
select throws_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000015', 'viewer')$$,
  '42501', null, 'set_team_role: a manager may not change another manager');
select throws_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000014', 'league_admin')$$,
  '22023', null, 'set_team_role: a league role is rejected');
select throws_ok($$select public.set_team_role(gen_random_uuid(), '12000000-0000-0000-0000-000000000014', 'viewer')$$,
  'P0002', null, 'set_team_role: an unknown team is P0002');
select throws_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', gen_random_uuid(), 'viewer')$$,
  'P0002', null, 'set_team_role: an unknown user is P0002');

-- ladmin: league staff may do anything at team scope
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000014', 'manager')$$,
  'set_team_role: league staff may grant manager');
select lives_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000015', 'viewer')$$,
  'set_team_role: league staff may demote a manager');

-- remove_team_member
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select public.remove_team_member('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000015')$$,
  '42501', null, 'remove_team_member: a team viewer may not remove members');

-- Self-service at team scope
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000022","role":"authenticated"}';
select lives_ok($$select public.set_team_role('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000022', 'team_admin')$$,
  'set_team_role: a manager may demote themselves');
select lives_ok($$select public.remove_team_member('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000022')$$,
  'remove_team_member: a non-manager member may remove themselves');
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000023","role":"authenticated"}';
select lives_ok($$select public.remove_team_member('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000023')$$,
  'remove_team_member: a manager may remove themselves');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select public.remove_team_member('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000014')$$,
  '42501', null, 'remove_team_member: a manager may not remove another manager');
select throws_ok($$select public.remove_team_member('12d00000-0000-0000-0000-000000000002', '12000000-0000-0000-0000-000000000011')$$,
  '42501', null, 'remove_team_member: a manager may not remove members of another team');
select lives_ok($$select public.remove_team_member('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000006')$$,
  'remove_team_member: a manager may remove a team_admin');
select throws_ok($$select public.remove_team_member('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000016')$$,
  'P0002', null, 'remove_team_member: removing a non-member is P0002');
select throws_ok($$select public.remove_team_member(gen_random_uuid(), '12000000-0000-0000-0000-000000000016')$$,
  'P0002', null, 'remove_team_member: an unknown team is P0002');

set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.remove_team_member('12d00000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000014')$$,
  'remove_team_member: league staff may remove a manager');
select is(
  (select array_agg(right(user_id::text, 2) || ':' || role order by user_id) from public.team_memberships
    where team_id = '12d00000-0000-0000-0000-000000000001'),
  array['05:manager', '07:viewer', '12:team_admin', '15:viewer', '24:viewer'],
  'T1 team memberships after the role changes and removals');

-- ============================================================
-- 7. my_memberships (the organization fields since 20261028000500; their
--    persona coverage is in 37_org_rpcs_test.sql). League One's organization
--    was made for it by leagues_transitional_organization and has no members.
-- ============================================================
reset role;
select set_config('t.l1_org',
  (select organization_id::text from public.leagues where id = '12a00000-0000-0000-0000-000000000001'), true);
set local role authenticated;

-- m1: team role only; the soft-deleted T4 membership is ignored
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(
  public.my_memberships(),
  jsonb_build_object(
    'is_super_admin', false,
    'organizations', jsonb_build_array(jsonb_build_object(
      'id', current_setting('t.l1_org')::uuid, 'name', 'League One', 'role', null)),
    'leagues', jsonb_build_array(jsonb_build_object(
      'id', '12a00000-0000-0000-0000-000000000001'::uuid, 'name', 'League One',
      'organization_id', current_setting('t.l1_org')::uuid,
      'role', null, 'effective_role', null, 'role_source', null,
      'teams', jsonb_build_array(jsonb_build_object(
        'id', '12d00000-0000-0000-0000-000000000001'::uuid, 'name', 'Tigers', 'role', 'manager'))))),
  'my_memberships: a manager sees their league (no league role), its organization (no role) and their team');

-- comm: league role only; the soft-deleted L3 (and so its organization) is ignored
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  public.my_memberships(),
  jsonb_build_object(
    'is_super_admin', false,
    'organizations', jsonb_build_array(jsonb_build_object(
      'id', current_setting('t.l1_org')::uuid, 'name', 'League One', 'role', null)),
    'leagues', jsonb_build_array(jsonb_build_object(
      'id', '12a00000-0000-0000-0000-000000000001'::uuid, 'name', 'League One',
      'organization_id', current_setting('t.l1_org')::uuid,
      'role', 'commissioner', 'effective_role', 'commissioner', 'role_source', 'direct',
      'teams', '[]'::jsonb))),
  'my_memberships: a commissioner sees their live league with no teams');

-- founder: two leagues, ordered by name
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is(
  (select array_agg((e->>'name') || ':' || (e->>'role') order by n)
     from jsonb_array_elements(public.my_memberships()->'leagues') with ordinality as x(e, n)),
  array['Default TZ League:commissioner', 'Founders League:commissioner'],
  'my_memberships: leagues are ordered by name');

-- both: a league role and team roles in the same league; teams ordered by name
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000024","role":"authenticated"}';
select is(
  public.my_memberships(),
  jsonb_build_object(
    'is_super_admin', false,
    'organizations', jsonb_build_array(jsonb_build_object(
      'id', current_setting('t.l1_org')::uuid, 'name', 'League One', 'role', null)),
    'leagues', jsonb_build_array(jsonb_build_object(
      'id', '12a00000-0000-0000-0000-000000000001'::uuid, 'name', 'League One',
      'organization_id', current_setting('t.l1_org')::uuid,
      'role', 'viewer', 'effective_role', 'viewer', 'role_source', 'direct',
      'teams', jsonb_build_array(
        jsonb_build_object('id', '12d00000-0000-0000-0000-000000000002'::uuid, 'name', 'Bears',  'role', 'team_admin'),
        jsonb_build_object('id', '12d00000-0000-0000-0000-000000000001'::uuid, 'name', 'Tigers', 'role', 'viewer'))))),
  'my_memberships: a league role and team roles in one league, teams ordered by name');

-- nobody
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000016","role":"authenticated"}';
select is(public.my_memberships(), '{"is_super_admin": false, "organizations": [], "leagues": []}'::jsonb,
  'my_memberships: a user with no memberships gets an empty list');

-- super admin: every live league
set local request.jwt.claims = '{"sub":"12000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.my_memberships()->'is_super_admin', 'true'::jsonb,
  'my_memberships: is_super_admin is true for a super admin');
select ok(
  (public.my_memberships()->'leagues') @> jsonb_build_array(
    jsonb_build_object('id', '12a00000-0000-0000-0000-000000000001'::uuid, 'role', null, 'teams', '[]'::jsonb),
    jsonb_build_object('id', '12a00000-0000-0000-0000-000000000002'::uuid),
    jsonb_build_object('id', (select id from inv where label = 'founded'))),
  'my_memberships: a super admin sees every live league, without a role of their own');
select ok(
  not (public.my_memberships()->'leagues') @> jsonb_build_array(
    jsonb_build_object('id', '12a00000-0000-0000-0000-000000000003'::uuid)),
  'my_memberships: a super admin does not see soft-deleted leagues');
select is(
  (select array_agg(e->>'name' order by n)
     from jsonb_array_elements(public.my_memberships()->'leagues') with ordinality as x(e, n)),
  (select array_agg(name order by name, id) from public.leagues where deleted_at is null),
  'my_memberships: the super admin list is every live league, ordered by name');

select * from finish();
rollback;
