-- ============================================================
-- Organization RPCs, memberships, billing on the organization and the
-- last-owner guard (20261028000500_organization_rpcs.sql; spec Phase 8,
-- 8.2; G4, G7, G8, G9; D-77, D-78).
--
-- Personas (37000000-0000-0000-0000-0000000000NN; display names
-- org-rpc-NN, so they sort by number):
--   01 super     profiles.is_super_admin, no memberships
--   02 owner     owner of P; direct viewer of PL2
--   03 oadmin    admin of P; direct commissioner of PL2
--   04 oviewer   viewer of P
--   05 comm      direct commissioner of PL1, no organization role
--   06 ladmin    direct league_admin of PL1
--   07 lview     direct viewer of PL1
--   08 mgr       manager of TP1
--   09 tadm      team_admin of TP1
--   10 tview     team viewer of TP1
--   11 qowner    owner of Q (another organization)
--   12 mixed     owner of Ogdenville, viewer in Shelbyville's league,
--                commissioner of Springfield Minors (G5)
--   13 bowner    owner of Shelbyville
--   14 sowner    owner of Springfield
--   15 founder   no memberships; creates organizations
--   16 tgt       no memberships; target of role changes in P
--   17 tgt2      no memberships; target in Q and Ogdenville
--   18 lowner    the only owner of L
--   19 ladm2     admin of L
--   20 downer    owner of the soft-deleted organization D
--   21 nobody    no memberships, ever
--   22 oviewer2  viewer of P; leaves
--   23 dual      admin of P and direct league_admin of PL1
--   24 dlview    direct viewer of DL (D's league)
--
-- Organizations (37b0...0N): P 01, Q 02, Ogdenville LL 03, Shelbyville
--   Little League 04, Springfield Little League 05, L 06, D 07 (deleted).
-- Leagues (37a0...0N): PL1 01, PL2 02 (P); QL1 03 (Q); Ogdenville League 04;
--   Shelbyville League 05; Springfield Majors 06 and Minors 07; DL 08 (D);
--   LL1 09 (L).
-- Teams (37d0...0N): TP1 01 (PL1).
-- ============================================================

begin;
select plan(167);

-- ------------------------------------------------------------
-- Users (as postgres)
-- ------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('37000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('org-rpc-%s@example.com', lpad(n::text, 2, '0')), 'x', now(), now(), now()
from generate_series(1, 24) as n;

update public.profiles set is_super_admin = true
 where id = '37000000-0000-0000-0000-000000000001';

-- The id of persona NN.
create function pg_temp.u(n int) returns uuid language sql immutable as $$
  select format('37000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid;
$$;

-- Run p_sql as persona p_user; 'ok', or the SQLSTATE it raised.
create function pg_temp.as_user(p_user int, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', pg_temp.u(p_user), 'role', 'authenticated')::text, true);
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- Run one statement and return how many rows it touched.
create function pg_temp.n_rows(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ------------------------------------------------------------
-- Fixtures (as postgres)
-- ------------------------------------------------------------
insert into public.organizations (id, name, deleted_at) values
  ('37b00000-0000-0000-0000-000000000001', 'Org P', null),
  ('37b00000-0000-0000-0000-000000000002', 'Org Q', null),
  ('37b00000-0000-0000-0000-000000000003', 'Ogdenville LL', null),
  ('37b00000-0000-0000-0000-000000000004', 'Shelbyville Little League', null),
  ('37b00000-0000-0000-0000-000000000005', 'Springfield Little League', null),
  ('37b00000-0000-0000-0000-000000000006', 'Org L', null),
  ('37b00000-0000-0000-0000-000000000007', 'Org D', now());

insert into public.organization_accounts (organization_id)
select id from public.organizations where id::text like '37b00000-%';

insert into public.leagues (id, name, organization_id) values
  ('37a00000-0000-0000-0000-000000000001', 'P League One',       '37b00000-0000-0000-0000-000000000001'),
  ('37a00000-0000-0000-0000-000000000002', 'P League Two',       '37b00000-0000-0000-0000-000000000001'),
  ('37a00000-0000-0000-0000-000000000003', 'Q League',           '37b00000-0000-0000-0000-000000000002'),
  ('37a00000-0000-0000-0000-000000000004', 'Ogdenville League',  '37b00000-0000-0000-0000-000000000003'),
  ('37a00000-0000-0000-0000-000000000005', 'Shelbyville League', '37b00000-0000-0000-0000-000000000004'),
  ('37a00000-0000-0000-0000-000000000006', 'Springfield Majors', '37b00000-0000-0000-0000-000000000005'),
  ('37a00000-0000-0000-0000-000000000007', 'Springfield Minors', '37b00000-0000-0000-0000-000000000005'),
  ('37a00000-0000-0000-0000-000000000008', 'D League',           '37b00000-0000-0000-0000-000000000007'),
  ('37a00000-0000-0000-0000-000000000009', 'L League',           '37b00000-0000-0000-0000-000000000006');

insert into public.teams (id, league_id, name) values
  ('37d00000-0000-0000-0000-000000000001', '37a00000-0000-0000-0000-000000000001', 'TP1');

insert into public.organization_memberships (organization_id, user_id, role) values
  ('37b00000-0000-0000-0000-000000000001', pg_temp.u(2),  'owner'),
  ('37b00000-0000-0000-0000-000000000001', pg_temp.u(3),  'admin'),
  ('37b00000-0000-0000-0000-000000000001', pg_temp.u(4),  'viewer'),
  ('37b00000-0000-0000-0000-000000000001', pg_temp.u(22), 'viewer'),
  ('37b00000-0000-0000-0000-000000000001', pg_temp.u(23), 'admin'),
  ('37b00000-0000-0000-0000-000000000002', pg_temp.u(11), 'owner'),
  ('37b00000-0000-0000-0000-000000000003', pg_temp.u(12), 'owner'),
  ('37b00000-0000-0000-0000-000000000004', pg_temp.u(13), 'owner'),
  ('37b00000-0000-0000-0000-000000000005', pg_temp.u(14), 'owner'),
  ('37b00000-0000-0000-0000-000000000006', pg_temp.u(18), 'owner'),
  ('37b00000-0000-0000-0000-000000000006', pg_temp.u(19), 'admin'),
  ('37b00000-0000-0000-0000-000000000007', pg_temp.u(20), 'owner');

insert into public.league_memberships (league_id, user_id, role) values
  ('37a00000-0000-0000-0000-000000000001', pg_temp.u(5),  'commissioner'),
  ('37a00000-0000-0000-0000-000000000001', pg_temp.u(6),  'league_admin'),
  ('37a00000-0000-0000-0000-000000000001', pg_temp.u(7),  'viewer'),
  ('37a00000-0000-0000-0000-000000000001', pg_temp.u(23), 'league_admin'),
  ('37a00000-0000-0000-0000-000000000002', pg_temp.u(2),  'viewer'),
  ('37a00000-0000-0000-0000-000000000002', pg_temp.u(3),  'commissioner'),
  ('37a00000-0000-0000-0000-000000000005', pg_temp.u(12), 'viewer'),
  ('37a00000-0000-0000-0000-000000000007', pg_temp.u(12), 'commissioner'),
  ('37a00000-0000-0000-0000-000000000008', pg_temp.u(24), 'viewer');

insert into public.team_memberships (team_id, user_id, role) values
  ('37d00000-0000-0000-0000-000000000001', pg_temp.u(8),  'manager'),
  ('37d00000-0000-0000-0000-000000000001', pg_temp.u(9),  'team_admin'),
  ('37d00000-0000-0000-0000-000000000001', pg_temp.u(10), 'viewer');

-- ============================================================
-- Structure and grants (as postgres)
-- ============================================================
create temp view rpcs as
select unnest(array[
  'public.create_organization(text)',
  'public.create_organization_with_league(text,text,text)',
  'public.create_league(uuid,text,text)',
  'public.set_organization_role(uuid,uuid,text)',
  'public.remove_organization_member(uuid,uuid)',
  'public.organization_members(uuid)',
  'public.league_members(uuid)',
  'public.my_memberships()'
]::regprocedure[]) as f;

select is((select count(*)::int from rpcs join pg_proc p on p.oid = rpcs.f where p.prosecdef), 8,
  'all eight RPCs are security definer');
select is((select count(*)::int from rpcs join pg_proc p on p.oid = rpcs.f
            where p.proconfig @> array['search_path=public, pg_temp']), 8,
  'all eight RPCs pin search_path = public, pg_temp');
select is((select count(*)::int from rpcs where has_function_privilege('anon', f, 'execute')), 0,
  'anon cannot execute any of them');
select is((select count(*)::int from rpcs where has_function_privilege('authenticated', f, 'execute')), 8,
  'authenticated can execute every one');
select hasnt_function('public', 'create_league', array['text', 'text'],
  'the old create_league(p_name, p_timezone) is dropped');
select ok(not has_function_privilege('authenticated', 'private.trim_name(text)', 'execute'),
  'private.trim_name is not executable by clients');

-- G7: billing on the organization.
select hasnt_table('public', 'league_accounts', 'league_accounts is dropped (billing lives on the organization)');
select hasnt_function('public', 'league_accounts_billing_guard', '{}'::text[],
  'and so is its billing guard');

-- Task 1 review: UPDATE only on the editable account columns.
select ok(
  has_column_privilege('authenticated', 'public.organization_accounts', 'billing_contact_name', 'UPDATE')
  and has_column_privilege('authenticated', 'public.organization_accounts', 'billing_email', 'UPDATE')
  and has_column_privilege('authenticated', 'public.organization_accounts', 'notes', 'UPDATE')
  and has_column_privilege('authenticated', 'public.organization_accounts', 'plan', 'UPDATE')
  and has_column_privilege('authenticated', 'public.organization_accounts', 'status', 'UPDATE'),
  'accounts: authenticated may UPDATE the billing, notes, plan and status columns');
select ok(
  not has_column_privilege('authenticated', 'public.organization_accounts', 'organization_id', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.organization_accounts', 'created_at', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.organization_accounts', 'updated_at', 'UPDATE'),
  'accounts: but not organization_id or the timestamps');

set local role authenticated;

-- ============================================================
-- Not signed in: every RPC refuses.
-- ============================================================
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$select public.create_organization('Anon Org')$$, '42501', null,
  'create_organization requires a signed-in caller');
select throws_ok($$select public.create_organization_with_league('Anon Org', 'Anon League')$$, '42501', null,
  'create_organization_with_league requires a signed-in caller');
select throws_ok($$select public.create_league('37b00000-0000-0000-0000-000000000001', 'Anon League')$$, '42501', null,
  'create_league requires a signed-in caller');
select throws_ok($$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$,
  '42501', null, 'set_organization_role requires a signed-in caller');
select throws_ok($$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000004')$$,
  '42501', null, 'remove_organization_member requires a signed-in caller');
select throws_ok($$select * from public.organization_members('37b00000-0000-0000-0000-000000000001')$$, '42501', null,
  'organization_members requires a signed-in caller');
select throws_ok($$select * from public.league_members('37a00000-0000-0000-0000-000000000001')$$, '42501', null,
  'league_members requires a signed-in caller');
select throws_ok($$select public.my_memberships()$$, '42501', null,
  'my_memberships requires a signed-in caller');

-- ============================================================
-- my_memberships shape
-- ============================================================

-- The mixed user (G5): Ogdenville through the organization, Shelbyville and
-- Springfield Minors directly; never Springfield Majors.
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000012","role":"authenticated"}';
select is(
  public.my_memberships(),
  jsonb_build_object(
    'is_super_admin', false,
    'organizations', jsonb_build_array(
      jsonb_build_object('id', '37b00000-0000-0000-0000-000000000003'::uuid, 'name', 'Ogdenville LL', 'role', 'owner'),
      jsonb_build_object('id', '37b00000-0000-0000-0000-000000000004'::uuid, 'name', 'Shelbyville Little League', 'role', null),
      jsonb_build_object('id', '37b00000-0000-0000-0000-000000000005'::uuid, 'name', 'Springfield Little League', 'role', null)),
    'leagues', jsonb_build_array(
      jsonb_build_object('id', '37a00000-0000-0000-0000-000000000004'::uuid, 'name', 'Ogdenville League',
                         'organization_id', '37b00000-0000-0000-0000-000000000003'::uuid,
                         'role', null, 'effective_role', 'commissioner', 'role_source', 'organization',
                         'teams', '[]'::jsonb),
      jsonb_build_object('id', '37a00000-0000-0000-0000-000000000005'::uuid, 'name', 'Shelbyville League',
                         'organization_id', '37b00000-0000-0000-0000-000000000004'::uuid,
                         'role', 'viewer', 'effective_role', 'viewer', 'role_source', 'direct',
                         'teams', '[]'::jsonb),
      jsonb_build_object('id', '37a00000-0000-0000-0000-000000000007'::uuid, 'name', 'Springfield Minors',
                         'organization_id', '37b00000-0000-0000-0000-000000000005'::uuid,
                         'role', 'commissioner', 'effective_role', 'commissioner', 'role_source', 'direct',
                         'teams', '[]'::jsonb))),
  'my_memberships: the mixed user''s organizations and leagues, each with its own role and source');

-- owner of P: both leagues of P; PL2's direct viewer role is beaten by the
-- organization role.
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  (select array_agg((e->>'name') || ':' || coalesce(e->>'role', '-') || ':' || (e->>'effective_role') || ':' || (e->>'role_source')
                    order by n)
     from jsonb_array_elements(public.my_memberships()->'leagues') with ordinality as x(e, n)),
  array['P League One:-:commissioner:organization', 'P League Two:viewer:commissioner:organization'],
  'my_memberships: an owner gets every league of the organization; the higher organization role is the source');
select is(public.my_memberships()->'organizations',
  jsonb_build_array(jsonb_build_object('id', '37b00000-0000-0000-0000-000000000001'::uuid, 'name', 'Org P', 'role', 'owner')),
  'my_memberships: the owner''s organization, with the role');

-- admin of P, direct commissioner of PL2: the direct role wins there.
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(
  (select array_agg((e->>'name') || ':' || coalesce(e->>'role', '-') || ':' || (e->>'effective_role') || ':' || (e->>'role_source')
                    order by n)
     from jsonb_array_elements(public.my_memberships()->'leagues') with ordinality as x(e, n)),
  array['P League One:-:league_admin:organization', 'P League Two:commissioner:commissioner:direct'],
  'my_memberships: an org admin acts as league_admin; a higher direct role is the source');

-- team viewer: the league through the team, the organization with no role.
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is(
  public.my_memberships(),
  jsonb_build_object(
    'is_super_admin', false,
    'organizations', jsonb_build_array(
      jsonb_build_object('id', '37b00000-0000-0000-0000-000000000001'::uuid, 'name', 'Org P', 'role', null)),
    'leagues', jsonb_build_array(
      jsonb_build_object('id', '37a00000-0000-0000-0000-000000000001'::uuid, 'name', 'P League One',
                         'organization_id', '37b00000-0000-0000-0000-000000000001'::uuid,
                         'role', null, 'effective_role', null, 'role_source', null,
                         'teams', jsonb_build_array(jsonb_build_object(
                           'id', '37d00000-0000-0000-0000-000000000001'::uuid, 'name', 'TP1', 'role', 'viewer'))))),
  'my_memberships: a team member sees the league (no league role) and its organization (no role)');

-- nobody
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000021","role":"authenticated"}';
select is(public.my_memberships(), '{"is_super_admin": false, "organizations": [], "leagues": []}'::jsonb,
  'my_memberships: no memberships, empty lists');

-- soft-deleted organization: its owner gets nothing, and its league is left
-- out even for a direct member.
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000020","role":"authenticated"}';
select is(public.my_memberships(), '{"is_super_admin": false, "organizations": [], "leagues": []}'::jsonb,
  'my_memberships: the owner of a soft-deleted organization gets nothing');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000024","role":"authenticated"}';
select is(public.my_memberships(), '{"is_super_admin": false, "organizations": [], "leagues": []}'::jsonb,
  'my_memberships: the leagues of a soft-deleted organization are left out');

-- super admin: every live organization and league, no role of their own.
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000001","role":"authenticated"}';
select ok(
  (public.my_memberships()->'organizations') @> jsonb_build_array(
    jsonb_build_object('id', '37b00000-0000-0000-0000-000000000001'::uuid, 'role', null),
    jsonb_build_object('id', '37b00000-0000-0000-0000-000000000002'::uuid, 'role', null))
  and not (public.my_memberships()->'organizations') @> jsonb_build_array(
    jsonb_build_object('id', '37b00000-0000-0000-0000-000000000007'::uuid)),
  'my_memberships: a super admin sees every live organization, not a soft-deleted one');
select ok(
  (public.my_memberships()->'leagues') @> jsonb_build_array(
    jsonb_build_object('id', '37a00000-0000-0000-0000-000000000006'::uuid, 'role', null,
                       'effective_role', null, 'role_source', null))
  and not (public.my_memberships()->'leagues') @> jsonb_build_array(
    jsonb_build_object('id', '37a00000-0000-0000-0000-000000000008'::uuid)),
  'my_memberships: a super admin sees every live league without a role, not those of a deleted organization');

-- ============================================================
-- A soft-deleted organization grants nothing (Task 1 review)
-- ============================================================
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000020","role":"authenticated"}';
select ok(private.org_role('37b00000-0000-0000-0000-000000000007') is null
          and not private.is_org_member('37b00000-0000-0000-0000-000000000007')
          and not private.is_org_owner('37b00000-0000-0000-0000-000000000007'),
  'deleted org: its owner has no organization role');
select ok(private.league_role('37a00000-0000-0000-0000-000000000008') is null
          and not private.is_league_member('37a00000-0000-0000-0000-000000000008'),
  'deleted org: and no role in its league');
select is((select count(*)::int from public.organizations where id = '37b00000-0000-0000-0000-000000000007')
        + (select count(*)::int from public.organization_accounts where organization_id = '37b00000-0000-0000-0000-000000000007')
        + (select count(*)::int from public.organization_memberships where organization_id = '37b00000-0000-0000-0000-000000000007')
        + (select count(*)::int from public.leagues where id = '37a00000-0000-0000-0000-000000000008'), 0,
  'deleted org: its owner reads nothing of it');
select is((select count(*)::int from public.profiles where id = '37000000-0000-0000-0000-000000000024'), 0,
  'deleted org: its owner no longer shares a league with its league''s members');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000024","role":"authenticated"}';
select is((select count(*)::int from public.organizations where id = '37b00000-0000-0000-0000-000000000007'), 0,
  'deleted org: a direct member of its league does not read it');
select ok(private.league_role('37a00000-0000-0000-0000-000000000008') = 'viewer',
  'deleted org: a direct league role is its own scope and still counts');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000001","role":"authenticated"}';
select ok(not private.is_org_member('37b00000-0000-0000-0000-000000000007')
          and not private.is_org_owner('37b00000-0000-0000-0000-000000000007')
          and not private.can_read_org('37b00000-0000-0000-0000-000000000007'),
  'deleted org: not even a super admin counts as its member or owner');

-- ============================================================
-- create_organization (any signed-in user, G4)
-- ============================================================
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000015","role":"authenticated"}';
select throws_ok($$select public.create_organization(E'   ')$$, '22023', 'organization name is required',
  'create_organization: a blank name (trim set) is refused');
select throws_ok($$select public.create_organization(null)$$, '22023', 'organization name is required',
  'create_organization: a null name is refused');
select throws_ok(format($$select public.create_organization(%L)$$, repeat('x', 101)),
  '22023', 'organization name must be 1 to 100 characters', 'create_organization: 101 characters is refused');
select lives_ok(format($$select public.create_organization(%L)$$, repeat('y', 100)),
  'create_organization: 100 characters is fine');
select set_config('t.org', public.create_organization(E'  Founder Org　')::text, true);
select is(
  (select o.name || '|' || o.created_by::text from public.organizations o where o.id = current_setting('t.org')::uuid),
  'Founder Org|37000000-0000-0000-0000-000000000015',
  'create_organization: the name is trimmed and created_by is the caller');
select is(private.org_role(current_setting('t.org')::uuid), 'owner',
  'create_organization: the caller is the owner');
select is(
  (select a.plan || '|' || a.status from public.organization_accounts a
    where a.organization_id = current_setting('t.org')::uuid),
  'free|active', 'create_organization: the organization has its account, which its owner reads');
select is(
  (select count(*)::int from public.leagues where organization_id = current_setting('t.org')::uuid), 0,
  'create_organization: no league yet');
select is(pg_temp.as_user(10, $$select public.create_organization('Parent Org')$$), 'ok',
  'create_organization: a team viewer may create an organization too');

-- ============================================================
-- create_organization_with_league (onboarding, one transaction)
-- ============================================================
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000015","role":"authenticated"}';
select set_config('t.onboard', public.create_organization_with_league(' Onboard Org ', ' Onboard League ', 'America/Chicago')::text, true);
select ok(
  current_setting('t.onboard')::jsonb ?& array['organization_id', 'league_id']
  and (select l.organization_id from public.leagues l
        where l.id = (current_setting('t.onboard')::jsonb->>'league_id')::uuid)
      = (current_setting('t.onboard')::jsonb->>'organization_id')::uuid,
  'with_league: returns organization_id and league_id, the league in that organization');
select is(
  (select o.name || '|' || l.name || '|' || l.timezone
     from public.leagues l join public.organizations o on o.id = l.organization_id
    where l.id = (current_setting('t.onboard')::jsonb->>'league_id')::uuid),
  'Onboard Org|Onboard League|America/Chicago', 'with_league: both names trimmed, the time zone kept');
select is(
  private.org_role((current_setting('t.onboard')::jsonb->>'organization_id')::uuid) || '|'
    || (select m.role from public.league_memberships m
         where m.league_id = (current_setting('t.onboard')::jsonb->>'league_id')::uuid
           and m.user_id = '37000000-0000-0000-0000-000000000015'),
  'owner|commissioner', 'with_league: the caller is organization owner and the league''s direct commissioner');
select is(
  (select r.name || '|' || s.name || '|' || s.is_current
     from public.leagues l
     join public.rulesets r on r.id = l.ruleset_id and r.league_id = l.id
     join public.seasons s on s.league_id = l.id
    where l.id = (current_setting('t.onboard')::jsonb->>'league_id')::uuid),
  'Default rules|' || extract(year from now())::int || ' Season|true',
  'with_league: the league has its default ruleset and current season');
select is(
  (select count(*)::int from public.organization_accounts
    where organization_id = (current_setting('t.onboard')::jsonb->>'organization_id')::uuid), 1,
  'with_league: the organization has its account');
select set_config('t.tz', public.create_organization_with_league('TZ Org', 'TZ League')->>'league_id', true);
select is(
  (select l.timezone from public.leagues l where l.id = current_setting('t.tz')::uuid),
  'America/New_York', 'with_league: the time zone defaults to America/New_York');

-- A failure leaves nothing behind.
select throws_ok($$select public.create_organization_with_league('Atomic Org', 'Atomic League', 'Mars/Olympus_Mons')$$,
  '22023', 'unknown timezone: Mars/Olympus_Mons', 'with_league: an unknown time zone is refused');
select throws_ok($$select public.create_organization_with_league('Atomic Org', E' 　 ')$$,
  '22023', 'league name is required', 'with_league: a blank league name is refused');
select throws_ok(format($$select public.create_organization_with_league('Atomic Org', %L)$$, repeat('x', 101)),
  '22023', 'league name must be 1 to 100 characters', 'with_league: a 101-character league name is refused');
select throws_ok($$select public.create_organization_with_league('', 'Atomic League')$$,
  '22023', 'organization name is required', 'with_league: a blank organization name is refused');
reset role;
select is(
  (select count(*)::int from public.organizations where name = 'Atomic Org')
  + (select count(*)::int from public.leagues where name = 'Atomic League')
  + (select count(*)::int from public.organization_memberships m
       join public.organizations o on o.id = m.organization_id
      where m.user_id = '37000000-0000-0000-0000-000000000015'
        and o.name not in ('Founder Org', 'Onboard Org', 'TZ Org', repeat('y', 100))),
  0, 'with_league: the failed calls left no organization, membership or league');
set local role authenticated;

-- ============================================================
-- create_league(p_organization, ...): organization owners and admins only
-- ============================================================
-- owner of P
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000002","role":"authenticated"}';
select set_config('t.owner_league',
  public.create_league('37b00000-0000-0000-0000-000000000001', ' Owner League ', 'America/Denver')::text, true);
select is(
  (select l.name || '|' || l.timezone || '|' || l.organization_id::text || '|' || l.created_by::text
     from public.leagues l where l.id = current_setting('t.owner_league')::uuid),
  'Owner League|America/Denver|37b00000-0000-0000-0000-000000000001|37000000-0000-0000-0000-000000000002',
  'create_league: an owner adds a league to the organization');
select is(
  (select array_agg(m.user_id::text || ':' || m.role) from public.league_memberships m
    where m.league_id = current_setting('t.owner_league')::uuid),
  array['37000000-0000-0000-0000-000000000002:commissioner'],
  'create_league: the creator is the league''s direct commissioner, its only direct member');
select is(
  (select r.name || '|' || s.name from public.leagues l
     join public.rulesets r on r.id = l.ruleset_id and r.league_id = l.id
     join public.seasons s on s.league_id = l.id and s.is_current
    where l.id = current_setting('t.owner_league')::uuid),
  'Default rules|' || extract(year from now())::int || ' Season',
  'create_league: the default ruleset and current season');
select set_config('t.tz', public.create_league('37b00000-0000-0000-0000-000000000001', 'Default TZ League')::text, true);
select is(
  (select l.timezone from public.leagues l where l.id = current_setting('t.tz')::uuid),
  'America/New_York', 'create_league: the time zone defaults to America/New_York');
select throws_ok($$select public.create_league('37b00000-0000-0000-0000-000000000001', '  ')$$,
  '22023', 'league name is required', 'create_league: a blank name is refused');
select throws_ok(format($$select public.create_league('37b00000-0000-0000-0000-000000000001', %L)$$, repeat('x', 101)),
  '22023', 'league name must be 1 to 100 characters', 'create_league: a 101-character name is refused');
select throws_ok($$select public.create_league('37b00000-0000-0000-0000-000000000001', 'Mars', 'Mars/Olympus_Mons')$$,
  '22023', 'unknown timezone: Mars/Olympus_Mons', 'create_league: an unknown time zone is refused');
select throws_ok($$select public.create_league('37b00000-0000-0000-0000-000000000002', 'Into Q')$$,
  '42501', 'only organization owners and admins may add leagues',
  'create_league: an owner of P may not add a league to Q');

-- admin of P
select is(pg_temp.as_user(3, $$select public.create_league('37b00000-0000-0000-0000-000000000001', 'Admin League')$$), 'ok',
  'create_league: an org admin adds a league');
-- viewer of P and every league or team role: refused
select is(pg_temp.as_user(4, $$select public.create_league('37b00000-0000-0000-0000-000000000001', 'No')$$), '42501',
  'create_league: an org viewer is refused');
select is(pg_temp.as_user(5, $$select public.create_league('37b00000-0000-0000-0000-000000000001', 'No')$$), '42501',
  'create_league: a commissioner with no organization role is refused');
select is(pg_temp.as_user(6, $$select public.create_league('37b00000-0000-0000-0000-000000000001', 'No')$$), '42501',
  'create_league: a league admin is refused');
select is(pg_temp.as_user(7, $$select public.create_league('37b00000-0000-0000-0000-000000000001', 'No')$$), '42501',
  'create_league: a league viewer is refused');
select is(pg_temp.as_user(8, $$select public.create_league('37b00000-0000-0000-0000-000000000001', 'No')$$), '42501',
  'create_league: a team manager is refused');
select is(pg_temp.as_user(9, $$select public.create_league('37b00000-0000-0000-0000-000000000001', 'No')$$), '42501',
  'create_league: a team admin is refused');
select is(pg_temp.as_user(10, $$select public.create_league('37b00000-0000-0000-0000-000000000001', 'No')$$), '42501',
  'create_league: a team viewer is refused');
select is(pg_temp.as_user(11, $$select public.create_league('37b00000-0000-0000-0000-000000000001', 'No')$$), '42501',
  'create_league: the owner of another organization is refused');
select is(pg_temp.as_user(11, $$select public.create_league('37b00000-0000-0000-0000-000000000002', 'Q Two')$$), 'ok',
  'create_league: and adds one to their own');
-- mixed user: per organization
select is(pg_temp.as_user(12, $$select public.create_league('37b00000-0000-0000-0000-000000000003', 'Ogdenville Minors')$$), 'ok',
  'create_league: mixed adds a league to Ogdenville (owner)');
select is(pg_temp.as_user(12, $$select public.create_league('37b00000-0000-0000-0000-000000000004', 'No')$$), '42501',
  'create_league: mixed may not add one to Shelbyville (league viewer)');
select is(pg_temp.as_user(12, $$select public.create_league('37b00000-0000-0000-0000-000000000005', 'No')$$), '42501',
  'create_league: mixed may not add one to Springfield (commissioner of Minors only)');
-- deleted or unknown organizations
select is(pg_temp.as_user(20, $$select public.create_league('37b00000-0000-0000-0000-000000000007', 'No')$$), '42501',
  'create_league: the owner of a soft-deleted organization is refused');
select is(pg_temp.as_user(2, format($$select public.create_league(%L, 'No')$$, gen_random_uuid())), '42501',
  'create_league: an unknown organization is 42501 for a member (no probing)');
-- super admin
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000001","role":"authenticated"}';
select isnt(public.create_league('37b00000-0000-0000-0000-000000000002', 'Super League'), null,
  'create_league: a super admin adds a league to any organization');
select throws_ok(format($$select public.create_league(%L, 'No')$$, gen_random_uuid()),
  'P0002', null, 'create_league: an unknown organization is P0002 for a super admin');
select throws_ok($$select public.create_league('37b00000-0000-0000-0000-000000000007', 'No')$$,
  'P0002', null, 'create_league: and so is a soft-deleted one');

-- ============================================================
-- set_organization_role (G9)
-- ============================================================
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'commissioner')$$,
  '22023', null, 'set_organization_role: commissioner is not an organization role');
select throws_ok($$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', null)$$,
  '22023', null, 'set_organization_role: a null role is refused');
select throws_ok(format($$select public.set_organization_role(%L, '37000000-0000-0000-0000-000000000016', 'viewer')$$, gen_random_uuid()),
  'P0002', null, 'set_organization_role: an unknown organization');
select throws_ok(format($$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', %L, 'viewer')$$, gen_random_uuid()),
  'P0002', null, 'set_organization_role: an unknown user');

-- Who may not set roles in P at all.
select is(pg_temp.as_user(4,  $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$), '42501',
  'set_organization_role: an org viewer grants nothing');
select is(pg_temp.as_user(5,  $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$), '42501',
  'set_organization_role: a commissioner with no organization role grants nothing');
select is(pg_temp.as_user(6,  $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$), '42501',
  'set_organization_role: a league admin grants nothing');
select is(pg_temp.as_user(7,  $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$), '42501',
  'set_organization_role: a league viewer grants nothing');
select is(pg_temp.as_user(8,  $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$), '42501',
  'set_organization_role: a team manager grants nothing');
select is(pg_temp.as_user(9,  $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$), '42501',
  'set_organization_role: a team admin grants nothing');
select is(pg_temp.as_user(10, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$), '42501',
  'set_organization_role: a team viewer grants nothing');
select is(pg_temp.as_user(11, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$), '42501',
  'set_organization_role: the owner of another organization grants nothing in P');
select is(pg_temp.as_user(4,  $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000004', 'admin')$$), '42501',
  'set_organization_role: an org viewer may not promote themselves');
select is(pg_temp.as_user(20, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000007', '37000000-0000-0000-0000-000000000016', 'viewer')$$), 'P0002',
  'set_organization_role: a soft-deleted organization is not found, even for its owner');

-- Admin: admin or viewer, never owner, never an owner.
select is(pg_temp.as_user(3, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$), 'ok',
  'set_organization_role: an org admin adds a viewer');
select is(pg_temp.as_user(3, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'admin')$$), 'ok',
  'set_organization_role: an org admin promotes a viewer to admin');
select is(pg_temp.as_user(3, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'owner')$$), '42501',
  'set_organization_role: an org admin may not grant owner');
select is(pg_temp.as_user(3, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000003', 'owner')$$), '42501',
  'set_organization_role: an org admin may not make themselves owner');
select is(pg_temp.as_user(3, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000002', 'admin')$$), '42501',
  'set_organization_role: an org admin may not demote an owner');
select is(pg_temp.as_user(3, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000002', 'owner')$$), '42501',
  'set_organization_role: an org admin may not touch an owner at all');
select is(pg_temp.as_user(3, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'viewer')$$), 'ok',
  'set_organization_role: an org admin demotes an admin to viewer');
reset role;
select is((select role from public.organization_memberships
            where organization_id = '37b00000-0000-0000-0000-000000000001' and user_id = '37000000-0000-0000-0000-000000000016'),
  'viewer', 'set_organization_role: tgt is now a viewer of P');
select is((select role from public.organization_memberships
            where organization_id = '37b00000-0000-0000-0000-000000000001' and user_id = '37000000-0000-0000-0000-000000000002'),
  'owner', 'set_organization_role: the owner is untouched by the admin''s attempts');
set local role authenticated;

-- Owner: anything.
select is(pg_temp.as_user(2, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'owner')$$), 'ok',
  'set_organization_role: an owner grants owner');
select is(pg_temp.as_user(2, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016', 'admin')$$), 'ok',
  'set_organization_role: an owner demotes another owner (not the last)');
select is(pg_temp.as_user(2, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000003', 'viewer')$$), 'ok',
  'set_organization_role: an owner demotes an admin');
select is(pg_temp.as_user(2, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000003', 'admin')$$), 'ok',
  'set_organization_role: and promotes them back');

-- Mixed user, per organization.
select is(pg_temp.as_user(12, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000003', '37000000-0000-0000-0000-000000000017', 'admin')$$), 'ok',
  'set_organization_role: mixed grants admin in Ogdenville (owner)');
select is(pg_temp.as_user(12, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000004', '37000000-0000-0000-0000-000000000017', 'viewer')$$), '42501',
  'set_organization_role: mixed grants nothing in Shelbyville');
select is(pg_temp.as_user(12, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000005', '37000000-0000-0000-0000-000000000017', 'viewer')$$), '42501',
  'set_organization_role: mixed grants nothing in Springfield (a league role does not climb)');

-- Super admin acts as an owner anywhere.
select is(pg_temp.as_user(1, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000002', '37000000-0000-0000-0000-000000000017', 'owner')$$), 'ok',
  'set_organization_role: a super admin grants owner in any organization');

-- ============================================================
-- last owner (G8, D-78): demote, remove, self-leave
-- ============================================================
select is(pg_temp.as_user(18, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000018', 'admin')$$), '55000',
  'last owner: the only owner may not demote themselves');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000018","role":"authenticated"}';
select throws_ok($$select public.set_organization_role('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000018', 'viewer')$$,
  '55000', 'last owner: an organization must keep at least one owner',
  'last owner: the pinned message on demotion');
select throws_ok($$select public.remove_organization_member('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000018')$$,
  '55000', 'last owner: an organization must keep at least one owner',
  'last owner: the only owner may not leave');
select lives_ok($$select public.set_organization_role('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000018', 'owner')$$,
  'last owner: re-setting owner on the only owner is fine');
select is(pg_temp.as_user(1, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000018', 'viewer')$$), '55000',
  'last owner: not even a super admin may demote the only owner');
select is(pg_temp.as_user(1, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000018')$$), '55000',
  'last owner: nor remove them');
select is(pg_temp.as_user(19, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000018')$$), '42501',
  'last owner: an admin may not remove an owner (ladder before the guard)');

-- With a second owner, the first may step down; then the second is the last.
select is(pg_temp.as_user(18, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000019', 'owner')$$), 'ok',
  'last owner: the owner promotes the admin to owner');
select is(pg_temp.as_user(18, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000018', 'admin')$$), 'ok',
  'last owner: now the first owner may step down to admin');
select is(pg_temp.as_user(19, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000019')$$), '55000',
  'last owner: the new only owner may not leave');
select is(pg_temp.as_user(18, $$select public.set_organization_role('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000019', 'admin')$$), '42501',
  'last owner: the former owner, now admin, may not demote the owner');
select is(pg_temp.as_user(18, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000006', '37000000-0000-0000-0000-000000000018')$$), 'ok',
  'last owner: an admin may leave');
reset role;
select is(
  (select array_agg(user_id::text || ':' || role) from public.organization_memberships
    where organization_id = '37b00000-0000-0000-0000-000000000006'),
  array['37000000-0000-0000-0000-000000000019:owner'],
  'last owner: L still has its owner');
set local role authenticated;

-- ============================================================
-- remove_organization_member
-- ============================================================
select throws_ok(format($$select public.remove_organization_member(%L, '37000000-0000-0000-0000-000000000004')$$, gen_random_uuid()),
  'P0002', null, 'remove_organization_member: an unknown organization');
select is(pg_temp.as_user(2, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000021')$$), 'P0002',
  'remove_organization_member: a user who is not a member');
select is(pg_temp.as_user(4,  $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016')$$), '42501',
  'remove_organization_member: an org viewer removes no one');
select is(pg_temp.as_user(5,  $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016')$$), '42501',
  'remove_organization_member: a commissioner with no organization role removes no one');
select is(pg_temp.as_user(8,  $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016')$$), '42501',
  'remove_organization_member: a team manager removes no one');
select is(pg_temp.as_user(11, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016')$$), '42501',
  'remove_organization_member: the owner of another organization removes no one in P');
select is(pg_temp.as_user(12, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000005', '37000000-0000-0000-0000-000000000014')$$), '42501',
  'remove_organization_member: mixed removes no one in Springfield');
select is(pg_temp.as_user(4,  $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000099')$$), '42501',
  'remove_organization_member: a viewer cannot probe who is a member (42501 before P0002)');
select is(pg_temp.as_user(3, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000002')$$), '42501',
  'remove_organization_member: an org admin may not remove an owner');
select is(pg_temp.as_user(3, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000016')$$), 'ok',
  'remove_organization_member: an org admin removes an admin');
select is(pg_temp.as_user(22, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000022')$$), 'ok',
  'remove_organization_member: an org viewer may leave');
select is(pg_temp.as_user(2, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000023')$$), 'ok',
  'remove_organization_member: an owner removes an admin');
select is(pg_temp.as_user(12, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000003', '37000000-0000-0000-0000-000000000017')$$), 'ok',
  'remove_organization_member: mixed removes a member of Ogdenville');
select is(pg_temp.as_user(1, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000002', '37000000-0000-0000-0000-000000000017')$$), 'ok',
  'remove_organization_member: a super admin removes a (non-last) owner');
select is(pg_temp.as_user(20, $$select public.remove_organization_member('37b00000-0000-0000-0000-000000000007', '37000000-0000-0000-0000-000000000020')$$), 'P0002',
  'remove_organization_member: a soft-deleted organization is not found');
reset role;
select set_eq(
  $$select user_id::text || ':' || role from public.organization_memberships
     where organization_id = '37b00000-0000-0000-0000-000000000001'$$,
  array['37000000-0000-0000-0000-000000000002:owner', '37000000-0000-0000-0000-000000000003:admin',
        '37000000-0000-0000-0000-000000000004:viewer'],
  'remove_organization_member: P''s members afterwards');
select is(
  (select role from public.league_memberships
    where league_id = '37a00000-0000-0000-0000-000000000001' and user_id = '37000000-0000-0000-0000-000000000023'),
  'league_admin', 'remove_organization_member: a direct league role is a separate scope and stays (G5)');
set local role authenticated;

-- ============================================================
-- organization_members(p_org)
-- ============================================================
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  (select array_agg(right(user_id::text, 2) || ':' || role || ':' || coalesce(email, '-') order by display_name)
     from public.organization_members('37b00000-0000-0000-0000-000000000001')),
  array['02:owner:org-rpc-02@example.com', '03:admin:org-rpc-03@example.com', '04:viewer:org-rpc-04@example.com'],
  'organization_members: an owner gets every member with email');
select is(
  (select array_agg(display_name order by display_name) from public.organization_members('37b00000-0000-0000-0000-000000000001')),
  array['org-rpc-02', 'org-rpc-03', 'org-rpc-04'], 'organization_members: with display names');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(email)::int from public.organization_members('37b00000-0000-0000-0000-000000000001')), 3,
  'organization_members: an org admin sees emails');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(
  (select array[count(*), count(email)]::int[] from public.organization_members('37b00000-0000-0000-0000-000000000001')),
  array[3, 0], 'organization_members: an org viewer sees the members but no emails');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  (select array[count(*), count(email)]::int[] from public.organization_members('37b00000-0000-0000-0000-000000000001')),
  array[3, 3], 'organization_members: a super admin sees members and emails');
select throws_ok($$select * from public.organization_members('37b00000-0000-0000-0000-000000000007')$$,
  '42501', null, 'organization_members: a soft-deleted organization is refused, even for a super admin');
select is(pg_temp.as_user(5,  $$select * from public.organization_members('37b00000-0000-0000-0000-000000000001')$$), '42501',
  'organization_members: a league commissioner with no organization role is refused');
select is(pg_temp.as_user(8,  $$select * from public.organization_members('37b00000-0000-0000-0000-000000000001')$$), '42501',
  'organization_members: a team manager is refused');
select is(pg_temp.as_user(11, $$select * from public.organization_members('37b00000-0000-0000-0000-000000000001')$$), '42501',
  'organization_members: another organization''s owner is refused');
select is(pg_temp.as_user(2, format($$select * from public.organization_members(%L)$$, gen_random_uuid())), '42501',
  'organization_members: an unknown organization is refused (no probing)');
select is(pg_temp.as_user(20, $$select * from public.organization_members('37b00000-0000-0000-0000-000000000007')$$), '42501',
  'organization_members: the owner of a soft-deleted organization is refused');
select is(pg_temp.as_user(12, $$select * from public.organization_members('37b00000-0000-0000-0000-000000000005')$$), '42501',
  'organization_members: mixed is refused in Springfield');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000012","role":"authenticated"}';
select is(
  (select array_agg(right(user_id::text, 2) || ':' || role) from public.organization_members('37b00000-0000-0000-0000-000000000003')),
  array['12:owner'], 'organization_members: mixed lists Ogdenville''s members');

-- ============================================================
-- league_members: inherited rows
-- ============================================================
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  (select array_agg(right(user_id::text, 2) || ':' || coalesce(league_role, '-') || ':'
                    || coalesce(inherited_role, '-') || ':' || coalesce(right(inherited_from::text, 2), '-')
                    order by display_name)
     from public.league_members('37a00000-0000-0000-0000-000000000001')),
  array['02:-:commissioner:01', '03:-:league_admin:01', '04:-:viewer:01',
        '05:commissioner:-:-', '06:league_admin:-:-', '07:viewer:-:-',
        '08:-:-:-', '09:-:-:-', '10:-:-:-', '23:league_admin:-:-'],
  'league_members: organization members are listed as inherited (mapped role, from the organization), direct members as before');
select is(
  (select count(email)::int from public.league_members('37a00000-0000-0000-0000-000000000001')), 10,
  'league_members: the owner acts as league staff, so sees every email');
select is(
  (select team_roles from public.league_members('37a00000-0000-0000-0000-000000000001')
    where user_id = '37000000-0000-0000-0000-000000000008'),
  jsonb_build_array(jsonb_build_object('team_id', '37d00000-0000-0000-0000-000000000001'::uuid, 'team_name', 'TP1', 'role', 'manager')),
  'league_members: team roles are unchanged');
select is(
  (select array_agg(right(user_id::text, 2) || ':' || coalesce(league_role, '-') || ':' || coalesce(inherited_role, '-')
                    order by display_name)
     from public.league_members('37a00000-0000-0000-0000-000000000002')),
  array['02:viewer:commissioner', '03:commissioner:league_admin', '04:-:viewer'],
  'league_members: a member with both a direct and an inherited role shows both');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(
  (select array[count(*), count(email), count(inherited_role)]::int[] from public.league_members('37a00000-0000-0000-0000-000000000001')),
  array[10, 0, 3], 'league_members: an org viewer may list the league, without emails');
select is(pg_temp.as_user(11, $$select * from public.league_members('37a00000-0000-0000-0000-000000000001')$$), '42501',
  'league_members: another organization''s owner is refused');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000024","role":"authenticated"}';
select is(
  (select array_agg(right(user_id::text, 2) || ':' || coalesce(league_role, '-') || ':' || coalesce(inherited_role, '-'))
     from public.league_members('37a00000-0000-0000-0000-000000000008')),
  array['24:viewer:-'], 'league_members: a soft-deleted organization passes on no inherited rows');
select is(pg_temp.as_user(20, $$select * from public.league_members('37a00000-0000-0000-0000-000000000008')$$), '42501',
  'league_members: the owner of a soft-deleted organization is not a member of its league');

-- ============================================================
-- organization_accounts: an owner may not repoint or retime the row
-- ============================================================
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$update public.organization_accounts set organization_id = gen_random_uuid()
                    where organization_id = '37b00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'accounts: an owner may not change organization_id (no column grant)');
select throws_ok($$update public.organization_accounts set created_at = now()
                    where organization_id = '37b00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'accounts: or created_at');
select is(pg_temp.n_rows($$update public.organization_accounts set billing_contact_name = 'Pat', billing_email = 'pat@example.com', notes = 'n'
                             where organization_id = '37b00000-0000-0000-0000-000000000001'$$), 1,
  'accounts: an owner still edits the billing contact, email and notes');
set local request.jwt.claims = '{"sub":"37000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'comm'
                             where organization_id = '37b00000-0000-0000-0000-000000000001'$$), 0,
  'accounts: a direct league commissioner does not own the billing (G7)');

reset role;

select * from finish();
rollback;
