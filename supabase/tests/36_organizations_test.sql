-- ============================================================
-- Organizations, the migration of existing leagues and the effective league
-- role (20261028000400_organizations.sql; spec Phase 8, 8.1, D-74, D-78).
--
-- Personas (36000000-0000-0000-0000-0000000000NN):
--   01 super     profiles.is_super_admin, no memberships
--   02 owner     owner of org X; direct viewer of X2
--   03 oadmin    admin of org X; direct commissioner of X2
--   04 oviewer   viewer of org X; direct league_admin of X2
--   05 comm      direct commissioner of X1, no organization role
--   06 m1        manager of TX1 (X1), no organization role
--   07 yowner    owner of org Y (another organization)
--   08 mixed     owner of Ogdenville, viewer in Shelbyville's league,
--                commissioner of Springfield Minors (Review Focus 1, G5)
--   09 sowner    owner of Springfield
--   10 bowner    owner of Shelbyville
--   11 founder   no memberships; calls create_organization_with_league
--   12 oldc1, 13 oldc2  commissioners of the league created the old way
--   14 oldadmin  league_admin of the league created the old way
--
-- Organizations (36b0...0N): X 01, Y 02, Springfield 03, Shelbyville 04,
--                            Ogdenville 05.
-- Leagues (36a0...0N): X1 01, X2 02 (org X); Y1 03 (Y); Springfield Majors
--   04 and Minors 05; Shelbyville League 06; Ogdenville League 07; the two
--   leagues created the old way 08 and 09.
-- Teams (36d0...0N): TX1 01 and TX1b 07 (X1), TY1 02, TSM 03, TSN 04, TBL 05,
--   TOL 06.
-- ============================================================

begin;
select plan(133);

-- ------------------------------------------------------------
-- Users (as postgres)
-- ------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('36000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('org-user-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 14) as n;

update public.profiles set is_super_admin = true
 where id = '36000000-0000-0000-0000-000000000001';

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

-- ============================================================
-- Structure
-- ============================================================
select has_table('public', 'organizations', 'organizations exists');
select has_table('public', 'organization_memberships', 'organization_memberships exists');
select has_table('public', 'organization_accounts', 'organization_accounts exists');
select col_not_null('public', 'leagues', 'organization_id', 'leagues.organization_id is NOT NULL');
select fk_ok('public', 'leagues', 'organization_id', 'public', 'organizations', 'id',
  'leagues.organization_id references organizations');
select col_not_null('public', 'teams', 'viewer_invites_enabled', 'teams.viewer_invites_enabled is NOT NULL');
select col_default_is('public', 'teams', 'viewer_invites_enabled', 'true',
  'teams.viewer_invites_enabled defaults to true (G6)');
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relrowsecurity
      and c.relname in ('organizations', 'organization_memberships', 'organization_accounts')),
  3, 'RLS is on for the three organization tables');

-- ------------------------------------------------------------
-- Fixtures (as postgres)
-- ------------------------------------------------------------
insert into public.organizations (id, name) values
  ('36b00000-0000-0000-0000-000000000001', 'Org X'),
  ('36b00000-0000-0000-0000-000000000002', 'Org Y'),
  ('36b00000-0000-0000-0000-000000000003', 'Springfield Little League'),
  ('36b00000-0000-0000-0000-000000000004', 'Shelbyville Little League'),
  ('36b00000-0000-0000-0000-000000000005', 'Ogdenville LL');

insert into public.organization_accounts (organization_id)
select id from public.organizations where id::text like '36b00000-%';

insert into public.leagues (id, name, organization_id) values
  ('36a00000-0000-0000-0000-000000000001', 'X One',               '36b00000-0000-0000-0000-000000000001'),
  ('36a00000-0000-0000-0000-000000000002', 'X Two',               '36b00000-0000-0000-0000-000000000001'),
  ('36a00000-0000-0000-0000-000000000003', 'Y One',               '36b00000-0000-0000-0000-000000000002'),
  ('36a00000-0000-0000-0000-000000000004', 'Springfield Majors',  '36b00000-0000-0000-0000-000000000003'),
  ('36a00000-0000-0000-0000-000000000005', 'Springfield Minors',  '36b00000-0000-0000-0000-000000000003'),
  ('36a00000-0000-0000-0000-000000000006', 'Shelbyville League',  '36b00000-0000-0000-0000-000000000004'),
  ('36a00000-0000-0000-0000-000000000007', 'Ogdenville League',   '36b00000-0000-0000-0000-000000000005');


insert into public.teams (id, league_id, name) values
  ('36d00000-0000-0000-0000-000000000001', '36a00000-0000-0000-0000-000000000001', 'TX1'),
  ('36d00000-0000-0000-0000-000000000007', '36a00000-0000-0000-0000-000000000001', 'TX1b'),
  ('36d00000-0000-0000-0000-000000000002', '36a00000-0000-0000-0000-000000000003', 'TY1'),
  ('36d00000-0000-0000-0000-000000000003', '36a00000-0000-0000-0000-000000000004', 'TSM'),
  ('36d00000-0000-0000-0000-000000000004', '36a00000-0000-0000-0000-000000000005', 'TSN'),
  ('36d00000-0000-0000-0000-000000000005', '36a00000-0000-0000-0000-000000000006', 'TBL'),
  ('36d00000-0000-0000-0000-000000000006', '36a00000-0000-0000-0000-000000000007', 'TOL');

insert into public.seasons (id, league_id, name, is_current) values
  ('36c00000-0000-0000-0000-000000000001', '36a00000-0000-0000-0000-000000000001', 'X1 2026', true);

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot) values
  ('36f00000-0000-0000-0000-000000000001', '36a00000-0000-0000-0000-000000000001',
   '36c00000-0000-0000-0000-000000000001', '36d00000-0000-0000-0000-000000000001',
   '36d00000-0000-0000-0000-000000000007', '{}'::jsonb);

insert into public.organization_memberships (organization_id, user_id, role) values
  ('36b00000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000002', 'owner'),
  ('36b00000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000003', 'admin'),
  ('36b00000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000004', 'viewer'),
  ('36b00000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000007', 'owner'),
  ('36b00000-0000-0000-0000-000000000003', '36000000-0000-0000-0000-000000000009', 'owner'),
  ('36b00000-0000-0000-0000-000000000004', '36000000-0000-0000-0000-000000000010', 'owner'),
  ('36b00000-0000-0000-0000-000000000005', '36000000-0000-0000-0000-000000000008', 'owner');

insert into public.league_memberships (league_id, user_id, role) values
  ('36a00000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000005', 'commissioner'),
  ('36a00000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000002', 'viewer'),
  ('36a00000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000003', 'commissioner'),
  ('36a00000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000004', 'league_admin'),
  ('36a00000-0000-0000-0000-000000000005', '36000000-0000-0000-0000-000000000008', 'commissioner'),
  ('36a00000-0000-0000-0000-000000000006', '36000000-0000-0000-0000-000000000008', 'viewer');

insert into public.team_memberships (team_id, user_id, role) values
  ('36d00000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000006', 'manager');

-- Value checks (as postgres: the CHECKs bind every writer).
select throws_ok($$insert into public.organization_memberships (organization_id, user_id, role)
                   values ('36b00000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000011', 'commissioner')$$,
  '23514', null, 'an organization role is owner, admin or viewer');
select throws_ok($$insert into public.organizations (name) values (' Padded ')$$,
  '23514', null, 'an organization name is stored trimmed');
select throws_ok(format($$insert into public.organizations (name) values (%L)$$, repeat('x', 101)),
  '23514', null, 'an organization name is at most 100 characters');
select throws_ok($$insert into public.organizations (name) values ('')$$,
  '23514', null, 'an organization name is at least 1 character');

-- ============================================================
-- migration of existing league: leagues created the old way (no
-- organization) are given one by the backfill the migration ran.
-- ============================================================
alter table public.leagues alter column organization_id drop not null;
alter table public.leagues disable trigger leagues_transitional_organization;
insert into public.leagues (id, name, slug) values
  ('36a00000-0000-0000-0000-000000000008', 'Old Way League', 'old-way'),
  ('36a00000-0000-0000-0000-000000000009', 'Old Empty League', null);
alter table public.leagues enable trigger leagues_transitional_organization;

insert into public.league_memberships (league_id, user_id, role) values
  ('36a00000-0000-0000-0000-000000000008', '36000000-0000-0000-0000-000000000012', 'commissioner'),
  ('36a00000-0000-0000-0000-000000000008', '36000000-0000-0000-0000-000000000013', 'commissioner'),
  ('36a00000-0000-0000-0000-000000000008', '36000000-0000-0000-0000-000000000014', 'league_admin');

select is(private.migrate_leagues_to_organizations(), 2,
  'migration: the backfill gives each league without an organization one');
select is(
  (select o.name || '|' || coalesce(o.slug, '-') from public.leagues l
     join public.organizations o on o.id = l.organization_id
    where l.id = '36a00000-0000-0000-0000-000000000008'),
  'Old Way League|old-way', 'migration: the organization is named after the league and takes its slug');
select set_eq(
  $$select m.user_id::text || ':' || m.role from public.organization_memberships m
     where m.organization_id = (select organization_id from public.leagues
                                 where id = '36a00000-0000-0000-0000-000000000008')$$,
  array['36000000-0000-0000-0000-000000000012:owner', '36000000-0000-0000-0000-000000000013:owner'],
  'migration: the league''s commissioners, and only they, become owners');
-- 20261028000400 copied each league_accounts row to the organization's
-- account; 20261028000500 dropped league_accounts, so the backfill now gives
-- a migrated league's organization a default account.
select is(
  (select a.plan || '|' || a.status from public.organization_accounts a
    where a.organization_id = (select organization_id from public.leagues
                                where id = '36a00000-0000-0000-0000-000000000008')),
  'free|active',
  'migration: the organization gets its account (default, now that league_accounts is gone)');
select hasnt_table('public', 'league_accounts',
  'migration: league_accounts is retired (dropped in 20261028000500, G7)');
select is(
  (select (select count(*) from public.organization_memberships m where m.organization_id = l.organization_id)::text
          || '|' || a.plan || '|' || a.status
     from public.leagues l join public.organization_accounts a on a.organization_id = l.organization_id
    where l.id = '36a00000-0000-0000-0000-000000000009'),
  '0|free|active',
  'migration: a league with no commissioner and no account gets an ownerless organization with a default account');
select is(private.migrate_leagues_to_organizations(), 0,
  'migration: running the backfill again changes nothing');

alter table public.leagues alter column organization_id set not null;

-- ------------------------------------------------------------
-- The transitional default (D-74): an insert with no organization, made
-- without a signed-in user (SQL, seed, tests), gets its own organization.
-- ------------------------------------------------------------
insert into public.leagues (id, name) values ('36a00000-0000-0000-0000-000000000010', 'Direct Insert League');
select is(
  (select o.name from public.leagues l join public.organizations o on o.id = l.organization_id
    where l.id = '36a00000-0000-0000-0000-000000000010'),
  'Direct Insert League', 'default: a direct insert gets an organization named after the league');
select is(
  (select count(*)::int from public.organization_accounts a
     join public.leagues l on l.organization_id = a.organization_id
    where l.id = '36a00000-0000-0000-0000-000000000010'),
  1, 'default: that organization has its account row');
select is(
  (select count(*)::int from public.organization_memberships m
     join public.leagues l on l.organization_id = m.organization_id
    where l.id = '36a00000-0000-0000-0000-000000000010'),
  0, 'default: and no members');

-- ============================================================
-- organization_id immutable (G3)
-- ============================================================
select throws_ok($$update public.leagues set organization_id = '36b00000-0000-0000-0000-000000000002'
                    where id = '36a00000-0000-0000-0000-000000000001'$$,
  '42501', 'a league cannot move to another organization',
  'immutable: not even postgres can move a league to another organization');
select lives_ok($$update public.leagues set organization_id = '36b00000-0000-0000-0000-000000000001'
                   where id = '36a00000-0000-0000-0000-000000000001'$$,
  'immutable: writing the same organization is not a move');

set local role authenticated;

-- ------------------------------------------------------------
-- Onboarding (create_organization_with_league, 20261028000500): the caller
-- owns a new organization, with its account, and commissions its league.
-- The full RPC coverage is in 37_org_rpcs_test.sql.
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000011","role":"authenticated"}';
select set_config('t.founder_league',
  public.create_organization_with_league('Founder Org', 'Founder League')->>'league_id', true);

select is(private.league_role(current_setting('t.founder_league')::uuid), 'commissioner',
  'onboarding: the creator is the league''s commissioner');
select is(private.org_role(private.org_of_league(current_setting('t.founder_league')::uuid)), 'owner',
  'onboarding: the creator owns the league''s new organization');
select is(
  (select o.name from public.organizations o where o.id = private.org_of_league(current_setting('t.founder_league')::uuid)),
  'Founder Org', 'onboarding: the organization has its own name');
select is(
  (select count(*)::int from public.organization_accounts a
    where a.organization_id = private.org_of_league(current_setting('t.founder_league')::uuid)),
  1, 'onboarding: the organization has its account, which its owner reads');
select throws_ok(format($$select public.create_league(%L, %L)$$,
                        private.org_of_league(current_setting('t.founder_league')::uuid), repeat('x', 101)),
  '22023', 'league name must be 1 to 100 characters',
  'create_league: a 101-character name is still 22023');

-- ============================================================
-- league_role folds org role
-- ============================================================
-- owner of X
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(private.org_role('36b00000-0000-0000-0000-000000000001'), 'owner', 'owner: org_role is owner');
select is(private.org_of_league('36a00000-0000-0000-0000-000000000001'), '36b00000-0000-0000-0000-000000000001'::uuid,
  'org_of_league: X1 belongs to X');
select is(private.league_role('36a00000-0000-0000-0000-000000000001'), 'commissioner',
  'owner: acts as commissioner in X1 with no league membership');
select ok(private.is_commissioner('36a00000-0000-0000-0000-000000000001')
          and private.is_org_owner('36b00000-0000-0000-0000-000000000001')
          and private.is_org_member('36b00000-0000-0000-0000-000000000001'),
  'owner: is_commissioner, is_org_owner and is_org_member');
select is(private.league_role('36a00000-0000-0000-0000-000000000002'), 'commissioner',
  'owner: the organization role beats a lower direct role (viewer in X2)');
select ok(private.is_team_manager('36d00000-0000-0000-0000-000000000001')
          and private.can_score_game('36f00000-0000-0000-0000-000000000001'),
  'owner: manages X1''s teams and may score its games');
select lives_ok($$select public.create_invite(p_league => '36a00000-0000-0000-0000-000000000001', p_role => 'commissioner')$$,
  'owner: may issue a commissioner invite in X1 (can_issue_invite follows the effective role)');
select is((select count(*)::int from public.games where id = '36f00000-0000-0000-0000-000000000001'), 1,
  'owner: reads X1''s games');

-- admin of X
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(private.org_role('36b00000-0000-0000-0000-000000000001'), 'admin', 'oadmin: org_role is admin');
select is(private.league_role('36a00000-0000-0000-0000-000000000001'), 'league_admin',
  'oadmin: acts as league_admin in X1');
select ok(private.is_league_staff('36a00000-0000-0000-0000-000000000001')
          and not private.is_commissioner('36a00000-0000-0000-0000-000000000001'),
  'oadmin: league staff in X1 but not commissioner');
select ok(private.is_org_member('36b00000-0000-0000-0000-000000000001')
          and not private.is_org_owner('36b00000-0000-0000-0000-000000000001'),
  'oadmin: an organization member but not an owner');
select is(private.league_role('36a00000-0000-0000-0000-000000000002'), 'commissioner',
  'oadmin: a higher direct role wins (commissioner of X2)');
select throws_ok($$select public.create_invite(p_league => '36a00000-0000-0000-0000-000000000001', p_role => 'commissioner')$$,
  '42501', null, 'oadmin: may not issue a commissioner invite in X1');
select lives_ok($$select public.create_invite(p_league => '36a00000-0000-0000-0000-000000000001', p_role => 'league_admin')$$,
  'oadmin: may issue a league_admin invite in X1');
select ok(private.is_team_manager('36d00000-0000-0000-0000-000000000001')
          and private.can_score_game('36f00000-0000-0000-0000-000000000001'),
  'oadmin: manages X1''s teams and may score its games');

-- viewer of X
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(private.org_role('36b00000-0000-0000-0000-000000000001'), 'viewer', 'oviewer: org_role is viewer');
select is(private.league_role('36a00000-0000-0000-0000-000000000001'), 'viewer',
  'oviewer: acts as viewer in X1');
select ok(private.is_league_member('36a00000-0000-0000-0000-000000000001')
          and not private.is_league_staff('36a00000-0000-0000-0000-000000000001'),
  'oviewer: is_league_member in X1, not league staff');
select is(private.league_role('36a00000-0000-0000-0000-000000000002'), 'league_admin',
  'oviewer: a higher direct role wins (league_admin of X2)');
select ok(not private.is_team_manager('36d00000-0000-0000-0000-000000000001')
          and not private.can_score_game('36f00000-0000-0000-0000-000000000001'),
  'oviewer: manages no team and may not score');
select throws_ok($$select public.create_invite(p_league => '36a00000-0000-0000-0000-000000000001', p_role => 'viewer')$$,
  '42501', null, 'oviewer: may not issue invites');
select is((select count(*)::int from public.games where id = '36f00000-0000-0000-0000-000000000001'), 1,
  'oviewer: reads X1''s games');
select is((select count(*)::int from public.profiles where id = '36000000-0000-0000-0000-000000000006'), 1,
  'oviewer: sees the name of a member of X1 (shares_league)');
select is((select count(*)::int from public.profiles where id = '36000000-0000-0000-0000-000000000003'), 1,
  'oviewer: sees the name of a fellow organization member');

-- direct commissioner of X1, no organization role
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(private.league_role('36a00000-0000-0000-0000-000000000001'), 'commissioner',
  'comm: the direct role still counts');
select ok(private.org_role('36b00000-0000-0000-0000-000000000001') is null
          and not private.is_org_member('36b00000-0000-0000-0000-000000000001'),
  'comm: no organization role in X');
select is((select count(*)::int from public.organizations where id = '36b00000-0000-0000-0000-000000000001'), 1,
  'comm: a league member reads the organization (its name)');
select is((select count(*)::int from public.organization_memberships), 0,
  'comm: but not its memberships');
select ok(private.league_role('36a00000-0000-0000-0000-000000000002') is null
          and not private.is_league_member('36a00000-0000-0000-0000-000000000002'),
  'comm: a league role in X1 gives nothing in X2 of the same organization');

-- team manager in X1
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000006","role":"authenticated"}';
select ok(private.league_role('36a00000-0000-0000-0000-000000000001') is null
          and private.is_league_member('36a00000-0000-0000-0000-000000000001'),
  'm1: no league role, still a league member');
select is((select count(*)::int from public.organizations where id = '36b00000-0000-0000-0000-000000000001'), 1,
  'm1: a team member reads the league''s organization');
select is((select count(*)::int from public.profiles where id = '36000000-0000-0000-0000-000000000004'), 1,
  'm1: sees the name of the organization viewer who acts in X1 (shares_league both ways)');

-- super admin
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000001","role":"authenticated"}';
select ok(private.org_role('36b00000-0000-0000-0000-000000000001') is null
          and private.is_org_owner('36b00000-0000-0000-0000-000000000001')
          and private.is_org_member('36b00000-0000-0000-0000-000000000001'),
  'super: no organization role, but counts as owner and member of an organization that exists');
select ok(not private.is_org_member(gen_random_uuid()) and not private.is_org_owner(gen_random_uuid())
          and private.org_role(gen_random_uuid()) is null and private.org_of_league(gen_random_uuid()) is null,
  'helpers: an unknown organization or league gives false or null, even for a super admin');
select ok(private.league_role('36a00000-0000-0000-0000-000000000001') is null
          and private.is_commissioner('36a00000-0000-0000-0000-000000000001'),
  'super: league_role stays the stored role; is_commissioner still includes super admins');

-- ============================================================
-- accounts owner-only
-- ============================================================
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.organization_accounts), 1,
  'accounts: the owner reads their organization''s account, and only it');
select is(pg_temp.n_rows($$update public.organization_accounts set billing_email = 'owner@example.com'
                             where organization_id = '36b00000-0000-0000-0000-000000000001'$$), 1,
  'accounts: the owner edits the billing details');
select throws_ok($$update public.organization_accounts set plan = 'premium'
                    where organization_id = '36b00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'accounts: the owner may not change the plan (super admin only)');
select throws_ok($$insert into public.organization_accounts (organization_id) values (gen_random_uuid())$$,
  '42501', null, 'accounts: no client INSERT');

set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.organization_accounts), 0, 'accounts: an org admin reads none');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'oadmin'
                             where organization_id = '36b00000-0000-0000-0000-000000000001'$$), 0,
  'accounts: an org admin edits none');

set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.organization_accounts), 0, 'accounts: an org viewer reads none');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'oviewer'
                             where organization_id = '36b00000-0000-0000-0000-000000000001'$$), 0,
  'accounts: an org viewer edits none');

set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.organization_accounts), 0,
  'accounts: a direct league commissioner who is not an owner reads none');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'comm'
                             where organization_id = '36b00000-0000-0000-0000-000000000001'$$), 0,
  'accounts: and edits none');

set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is((select count(*)::int from public.organization_accounts), 0, 'accounts: a team manager reads none');

set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.organization_accounts
            where organization_id = '36b00000-0000-0000-0000-000000000001'), 1,
  'accounts: a super admin reads any account');
select is(pg_temp.n_rows($$update public.organization_accounts set plan = 'premium', status = 'past_due'
                             where organization_id = '36b00000-0000-0000-0000-000000000001'$$), 1,
  'accounts: a super admin changes the plan and status');

-- ============================================================
-- No direct writes to organizations or memberships (RPCs in Task 2)
-- ============================================================
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$insert into public.organizations (name) values ('By owner')$$,
  '42501', null, 'writes: no client INSERT on organizations');
select throws_ok($$update public.organizations set name = 'Renamed' where id = '36b00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'writes: no client UPDATE on organizations');
select throws_ok($$insert into public.organization_memberships (organization_id, user_id, role)
                   values ('36b00000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000011', 'viewer')$$,
  '42501', null, 'writes: no client INSERT on organization_memberships');
select throws_ok($$update public.organization_memberships set role = 'owner'
                    where user_id = '36000000-0000-0000-0000-000000000004'$$,
  '42501', null, 'writes: no client UPDATE on organization_memberships');
select set_eq($$select user_id::text || ':' || role from public.organization_memberships$$,
  array['36000000-0000-0000-0000-000000000002:owner', '36000000-0000-0000-0000-000000000003:admin',
        '36000000-0000-0000-0000-000000000004:viewer'],
  'memberships: an organization member reads its memberships, and no other organization''s');

-- super admin: league_role-based soft delete still needs no membership,
-- and the immutability trigger binds a super admin too.
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$update public.leagues set organization_id = '36b00000-0000-0000-0000-000000000002'
                    where id = '36a00000-0000-0000-0000-000000000001'$$,
  '42501', 'a league cannot move to another organization',
  'immutable: a super admin cannot move a league either');

-- ============================================================
-- mixed user matrix (Review Focus 1, G5)
-- ============================================================
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000008","role":"authenticated"}';

select set_eq($$select id::text from public.organizations$$,
  array['36b00000-0000-0000-0000-000000000003', '36b00000-0000-0000-0000-000000000004',
        '36b00000-0000-0000-0000-000000000005'],
  'mixed: reads Ogdenville, Shelbyville and Springfield (by their leagues), nothing else');
select set_eq($$select id::text from public.leagues$$,
  array['36a00000-0000-0000-0000-000000000005', '36a00000-0000-0000-0000-000000000006',
        '36a00000-0000-0000-0000-000000000007'],
  'mixed: reads Ogdenville League, Shelbyville League and Springfield Minors, not Majors');

-- Ogdenville: owner, manages everything
select is(private.org_role('36b00000-0000-0000-0000-000000000005'), 'owner', 'mixed/Ogdenville: owner');
select is(private.league_role('36a00000-0000-0000-0000-000000000007'), 'commissioner',
  'mixed/Ogdenville: commissioner of its league through the organization');
select lives_ok($$insert into public.teams (league_id, name) values ('36a00000-0000-0000-0000-000000000007', 'By mixed O')$$,
  'mixed/Ogdenville: adds a team');
select is(pg_temp.n_rows($$update public.leagues set name = 'Ogdenville Majors' where id = '36a00000-0000-0000-0000-000000000007'$$), 1,
  'mixed/Ogdenville: edits the league');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000008' where id = '36d00000-0000-0000-0000-000000000006'$$), 1,
  'mixed/Ogdenville: edits a team');
select is((select count(*)::int from public.organization_accounts
            where organization_id = '36b00000-0000-0000-0000-000000000005'), 1,
  'mixed/Ogdenville: reads the account');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'mixed'
                             where organization_id = '36b00000-0000-0000-0000-000000000005'$$), 1,
  'mixed/Ogdenville: edits the account');
select is((select count(*)::int from public.organization_memberships
            where organization_id = '36b00000-0000-0000-0000-000000000005'), 1,
  'mixed/Ogdenville: reads the memberships');
select lives_ok($$select public.create_invite(p_league => '36a00000-0000-0000-0000-000000000007', p_role => 'commissioner')$$,
  'mixed/Ogdenville: issues a commissioner invite');

-- Shelbyville: league viewer, reads only
select ok(private.org_role('36b00000-0000-0000-0000-000000000004') is null
          and not private.is_org_member('36b00000-0000-0000-0000-000000000004'),
  'mixed/Shelbyville: no organization role');
select is(private.league_role('36a00000-0000-0000-0000-000000000006'), 'viewer', 'mixed/Shelbyville: viewer');
select is((select count(*)::int from public.teams where league_id = '36a00000-0000-0000-0000-000000000006'), 1,
  'mixed/Shelbyville: reads the teams');
select throws_ok($$insert into public.teams (league_id, name) values ('36a00000-0000-0000-0000-000000000006', 'By mixed B')$$,
  '42501', null, 'mixed/Shelbyville: cannot add a team');
select is(pg_temp.n_rows($$update public.leagues set name = 'Hijacked' where id = '36a00000-0000-0000-0000-000000000006'$$), 0,
  'mixed/Shelbyville: cannot edit the league');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000008' where id = '36d00000-0000-0000-0000-000000000005'$$), 0,
  'mixed/Shelbyville: cannot edit a team');
select is((select count(*)::int from public.organization_accounts
            where organization_id = '36b00000-0000-0000-0000-000000000004'), 0,
  'mixed/Shelbyville: cannot read the account');
select is((select count(*)::int from public.organization_memberships
            where organization_id = '36b00000-0000-0000-0000-000000000004'), 0,
  'mixed/Shelbyville: cannot read the organization''s memberships');
select throws_ok($$select public.create_invite(p_league => '36a00000-0000-0000-0000-000000000006', p_role => 'viewer')$$,
  '42501', null, 'mixed/Shelbyville: cannot invite');

-- Springfield Minors: direct commissioner, manages it
select is(private.league_role('36a00000-0000-0000-0000-000000000005'), 'commissioner',
  'mixed/Springfield Minors: commissioner');
select lives_ok($$insert into public.teams (league_id, name) values ('36a00000-0000-0000-0000-000000000005', 'By mixed SN')$$,
  'mixed/Springfield Minors: adds a team');
select is(pg_temp.n_rows($$update public.leagues set name = 'Springfield Minors League' where id = '36a00000-0000-0000-0000-000000000005'$$), 1,
  'mixed/Springfield Minors: edits the league');
select lives_ok($$select public.create_invite(p_league => '36a00000-0000-0000-0000-000000000005', p_role => 'commissioner')$$,
  'mixed/Springfield Minors: issues a commissioner invite');

-- Springfield Majors and the Springfield organization: nothing
select ok(private.org_role('36b00000-0000-0000-0000-000000000003') is null
          and not private.is_org_member('36b00000-0000-0000-0000-000000000003')
          and not private.is_org_owner('36b00000-0000-0000-0000-000000000003'),
  'mixed/Springfield: no organization role (a league role does not climb)');
select ok(private.league_role('36a00000-0000-0000-0000-000000000004') is null
          and not private.is_league_member('36a00000-0000-0000-0000-000000000004'),
  'mixed/Springfield Majors: no role, not a member');
select is((select count(*)::int from public.teams where league_id = '36a00000-0000-0000-0000-000000000004'), 0,
  'mixed/Springfield Majors: reads no teams');
select throws_ok($$insert into public.teams (league_id, name) values ('36a00000-0000-0000-0000-000000000004', 'By mixed SM')$$,
  '42501', null, 'mixed/Springfield Majors: cannot add a team');
select is(pg_temp.n_rows($$update public.leagues set name = 'Hijacked' where id = '36a00000-0000-0000-0000-000000000004'$$), 0,
  'mixed/Springfield Majors: cannot edit the league');
select throws_ok($$select public.create_invite(p_league => '36a00000-0000-0000-0000-000000000004', p_role => 'viewer')$$,
  '42501', null, 'mixed/Springfield Majors: cannot invite');
select is((select count(*)::int from public.organization_accounts
            where organization_id = '36b00000-0000-0000-0000-000000000003'), 0,
  'mixed/Springfield: cannot read the account');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'mixed'
                             where organization_id = '36b00000-0000-0000-0000-000000000003'$$), 0,
  'mixed/Springfield: cannot edit the account');
select is((select count(*)::int from public.organization_memberships
            where organization_id = '36b00000-0000-0000-0000-000000000003'), 0,
  'mixed/Springfield: cannot read the organization''s memberships');

-- ============================================================
-- other org sees nothing
-- ============================================================
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000007","role":"authenticated"}';
select set_eq($$select id::text from public.organizations$$,
  array['36b00000-0000-0000-0000-000000000002'], 'other org: Y''s owner reads only Y');
select set_eq($$select id::text from public.leagues$$,
  array['36a00000-0000-0000-0000-000000000003'], 'other org: and only Y''s league');
select is((select count(*)::int from public.organization_memberships
            where organization_id <> '36b00000-0000-0000-0000-000000000002'), 0,
  'other org: no other organization''s memberships');
select set_eq($$select organization_id::text from public.organization_accounts$$,
  array['36b00000-0000-0000-0000-000000000002'], 'other org: only Y''s account');
select ok(private.league_role('36a00000-0000-0000-0000-000000000001') is null
          and not private.is_league_member('36a00000-0000-0000-0000-000000000001')
          and not private.is_org_member('36b00000-0000-0000-0000-000000000001'),
  'other org: no role in X or its leagues');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'yowner'
                             where organization_id = '36b00000-0000-0000-0000-000000000001'$$), 0,
  'other org: cannot edit X''s account');
select throws_ok($$insert into public.teams (league_id, name) values ('36a00000-0000-0000-0000-000000000001', 'By yowner')$$,
  '42501', null, 'other org: cannot add a team to X1');
select is((select count(*)::int from public.profiles
            where id in ('36000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000003',
                         '36000000-0000-0000-0000-000000000004')), 0,
  'other org: sees no names of X''s members');

set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.organizations where id = '36b00000-0000-0000-0000-000000000002')
        + (select count(*)::int from public.leagues where id = '36a00000-0000-0000-0000-000000000003')
        + (select count(*)::int from public.organization_accounts where organization_id = '36b00000-0000-0000-0000-000000000002')
        + (select count(*)::int from public.teams where league_id = '36a00000-0000-0000-0000-000000000003'), 0,
  'other org: X''s owner sees nothing of Y');
select ok(private.league_role('36a00000-0000-0000-0000-000000000003') is null
          and not private.is_org_member('36b00000-0000-0000-0000-000000000002'),
  'other org: X''s owner has no role in Y');

-- ============================================================
-- G8: a league no longer needs its own commissioner. X1's only direct
-- commissioner may step down or leave; X's owner still runs it.
-- ============================================================
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.set_league_role('36a00000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000005', 'viewer')$$,
  'G8: the only direct commissioner may demote themselves');
select lives_ok($$select public.remove_league_member('36a00000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000005')$$,
  'G8: and leave the league');

reset role;
select is((select count(*)::int from public.league_memberships
            where league_id = '36a00000-0000-0000-0000-000000000001' and role = 'commissioner'), 0,
  'G8: X1 has no direct commissioner left');

set local role authenticated;
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000002","role":"authenticated"}';
select ok(private.is_commissioner('36a00000-0000-0000-0000-000000000001'),
  'G8: X''s owner still acts as commissioner of X1');
select lives_ok($$select public.set_league_role('36a00000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000005', 'commissioner')$$,
  'G8: and may appoint a new direct commissioner');

-- The org admin acts as league_admin: may not demote a direct commissioner.
set local request.jwt.claims = '{"sub":"36000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.set_league_role('36a00000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000005', 'viewer')$$,
  '42501', null, 'oadmin: may not change a commissioner (only a commissioner may)');

reset role;

select * from finish();
rollback;
