-- ============================================================
-- League tenancy schema + private.* authorization helpers.
--
-- Fixtures are inserted as postgres. owner_id columns still exist (and are
-- NOT NULL) until Task 2 removes them, so every fixture row supplies one.
--
-- Personas (all in league L1 unless noted):
--   super    profiles.is_super_admin = true, no memberships
--   comm     L1 commissioner
--   ladmin   L1 league_admin           (also L1's owner_id, see guard tests)
--   lviewer  L1 viewer
--   manager  T1 manager
--   tadmin   T1 team_admin
--   tviewer  T1 viewer
--   outsider no memberships anywhere
--   other    L2 commissioner           (also L2's owner_id)
--
-- Teams: T1, T2 in L1; T3 in L2.
-- Games: G1 = T1 vs T2 in L1, scorer defaulted (-> T1, the home team).
--        G2 = T1 vs T2 in L1, scorer explicitly T2.
-- ============================================================

begin;
select plan(77);

-- ------------------------------------------------------------
-- Users
-- ------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated',
       u.email, 'x', now(), now(), now()
from (values
  ('a0000000-0000-0000-0000-000000000001', 'super@example.com'),
  ('a0000000-0000-0000-0000-000000000002', 'comm@example.com'),
  ('a0000000-0000-0000-0000-000000000003', 'ladmin@example.com'),
  ('a0000000-0000-0000-0000-000000000004', 'lviewer@example.com'),
  ('a0000000-0000-0000-0000-000000000005', 'manager@example.com'),
  ('a0000000-0000-0000-0000-000000000006', 'tadmin@example.com'),
  ('a0000000-0000-0000-0000-000000000007', 'tviewer@example.com'),
  ('a0000000-0000-0000-0000-000000000008', 'outsider@example.com'),
  ('a0000000-0000-0000-0000-000000000009', 'other@example.com')
) as u(id, email);

update public.profiles set is_super_admin = true
 where id = 'a0000000-0000-0000-0000-000000000001';

-- ------------------------------------------------------------
-- Structure: new tables and columns exist
-- ------------------------------------------------------------
select has_table('public', 'league_accounts',    'league_accounts table exists');
select has_table('public', 'team_staff',         'team_staff table exists');
select has_table('public', 'league_memberships', 'league_memberships table exists');
select has_table('public', 'team_memberships',   'team_memberships table exists');
select has_table('public', 'invites',            'invites table exists');

select has_column('public', 'profiles', 'is_super_admin', 'profiles.is_super_admin exists');
select has_column('public', 'leagues',  'slug',           'leagues.slug exists');
select has_column('public', 'leagues',  'timezone',       'leagues.timezone exists');
select has_column('public', 'leagues',  'created_by',     'leagues.created_by exists');
select col_not_null('public', 'rulesets', 'league_id',    'rulesets.league_id is NOT NULL');
select col_not_null('public', 'seasons',  'league_id',    'seasons.league_id is NOT NULL');
select has_column('public', 'seasons',  'is_current',     'seasons.is_current exists');
select col_not_null('public', 'teams',    'league_id',    'teams.league_id is NOT NULL');
select has_column('public', 'teams',    'abbreviation',   'teams.abbreviation exists');
select has_column('public', 'teams',    'primary_color',  'teams.primary_color exists');
select has_column('public', 'teams',    'secondary_color','teams.secondary_color exists');
select col_not_null('public', 'players',  'league_id',    'players.league_id is NOT NULL');
select col_not_null('public', 'games',    'league_id',    'games.league_id is NOT NULL');
select col_not_null('public', 'games',    'season_id',    'games.season_id is NOT NULL');
select has_column('public', 'games',    'scorer_team_id', 'games.scorer_team_id exists');
select has_column('public', 'games',    'created_by',     'games.created_by exists');

select is(
  (select count(*)::int from pg_class
    where oid in ('public.league_accounts'::regclass, 'public.team_staff'::regclass,
                  'public.league_memberships'::regclass, 'public.team_memberships'::regclass,
                  'public.invites'::regclass)
      and relrowsecurity),
  5,
  'RLS is enabled on every new table'
);

select ok(not has_schema_privilege('anon', 'private', 'usage'),
  'anon has no USAGE on schema private');
select ok(not has_function_privilege('anon', 'private.is_league_member(uuid)', 'execute'),
  'anon cannot execute private helpers');
select ok(has_function_privilege('authenticated', 'private.is_league_member(uuid)', 'execute'),
  'authenticated can execute private helpers');

-- ------------------------------------------------------------
-- Fixtures (as postgres)
-- ------------------------------------------------------------
insert into public.leagues (id, owner_id, name) values
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003', 'League One'),
  ('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000009', 'League Two');

insert into public.league_memberships (league_id, user_id, role) values
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'commissioner'),
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003', 'league_admin'),
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000004', 'viewer'),
  ('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000009', 'commissioner');

insert into public.seasons (id, owner_id, league_id, name, is_current) values
  ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'L1 2026', true),
  ('c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'L2 2026', true);

insert into public.teams (id, owner_id, league_id, name, abbreviation, primary_color) values
  ('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'T1', 'T1', '#AA00ff'),
  ('d0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'T2', 'T2', null),
  ('d0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'T3', 'T3', null);

insert into public.team_memberships (team_id, user_id, role) values
  ('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000005', 'manager'),
  ('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000006', 'team_admin'),
  ('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000007', 'viewer');

insert into public.players (id, owner_id, league_id, first_name, last_name) values
  ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'One', 'Player'),
  ('e0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'Two', 'Player');

-- G1: scorer_team_id omitted -> the BEFORE INSERT trigger defaults it to home.
insert into public.games (id, owner_id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot) values
  ('f0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
   'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001',
   'd0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002', '{}'::jsonb);
insert into public.games (id, owner_id, league_id, season_id, home_team_id, away_team_id, scorer_team_id, ruleset_snapshot) values
  ('f0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002',
   'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001',
   'd0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002',
   'd0000000-0000-0000-0000-000000000002', '{}'::jsonb);

insert into public.half_innings (id, owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id) values
  ('f1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
   'f0000000-0000-0000-0000-000000000001', 1, 'top',
   'd0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000001');

insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id) values
  ('f2000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
   'f0000000-0000-0000-0000-000000000001', 1, 'game_start', null),
  ('f2000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002',
   'f0000000-0000-0000-0000-000000000001', 2, 'ball_in_play', 'f1000000-0000-0000-0000-000000000001');

insert into public.plays (id, owner_id, game_id, event_id, play_type) values
  ('f3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
   'f0000000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-000000000002', 'hit');

-- ------------------------------------------------------------
-- Defaults, CHECKs and composite FKs (as postgres)
-- ------------------------------------------------------------
select is(
  (select scorer_team_id from public.games where id = 'f0000000-0000-0000-0000-000000000001'),
  'd0000000-0000-0000-0000-000000000001'::uuid,
  'scorer_team_id defaults to the home team when omitted'
);

select is(
  (select timezone from public.leagues where id = 'b0000000-0000-0000-0000-000000000001'),
  'America/New_York',
  'leagues.timezone defaults to America/New_York'
);

select throws_ok(
  $$insert into public.games (owner_id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot)
    values ('a0000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-000000000001',
            'c0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001',
            'd0000000-0000-0000-0000-000000000003','{}'::jsonb)$$,
  '23503', null,
  'a game cannot use a team from another league'
);

select throws_ok(
  $$insert into public.games (owner_id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot)
    values ('a0000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-000000000001',
            'c0000000-0000-0000-0000-000000000002','d0000000-0000-0000-0000-000000000001',
            'd0000000-0000-0000-0000-000000000002','{}'::jsonb)$$,
  '23503', null,
  'a game cannot use a season from another league'
);

select throws_ok(
  $$insert into public.games (owner_id, league_id, season_id, home_team_id, away_team_id, scorer_team_id, ruleset_snapshot)
    values ('a0000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-000000000001',
            'c0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001',
            'd0000000-0000-0000-0000-000000000002','d0000000-0000-0000-0000-000000000003','{}'::jsonb)$$,
  '23514', null,
  'scorer_team_id must be the home or away team'
);

select throws_ok(
  $$insert into public.teams (owner_id, league_id, name, primary_color)
    values ('a0000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-000000000001','Bad','red')$$,
  '23514', null,
  'a team color must be #RRGGBB'
);

select throws_ok(
  $$insert into public.teams (owner_id, league_id, name, abbreviation)
    values ('a0000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-000000000001','Bad','TOOLONG')$$,
  '23514', null,
  'a team abbreviation is at most 4 characters'
);

select throws_ok(
  $$insert into public.seasons (owner_id, league_id, name, is_current)
    values ('a0000000-0000-0000-0000-000000000002','b0000000-0000-0000-0000-000000000001','Second current', true)$$,
  '23505', null,
  'a league has at most one current season'
);

select throws_ok(
  $$insert into public.invites (code, league_id, role)
    values ('bad-league-role','b0000000-0000-0000-0000-000000000001','manager')$$,
  '23514', null,
  'a league-level invite cannot carry a team role'
);

select throws_ok(
  $$insert into public.invites (code, league_id, team_id, role)
    values ('bad-team-role','b0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','commissioner')$$,
  '23514', null,
  'a team-level invite cannot carry a league role'
);

select throws_ok(
  $$insert into public.invites (code, league_id, team_id, role)
    values ('bad-team-league','b0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000003','manager')$$,
  '23503', null,
  'a team-level invite must name a team in the invite''s league'
);

select lives_ok(
  $$insert into public.invites (code, league_id, team_id, role)
    values ('good-team-invite','b0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','manager')$$,
  'a team-level invite for a team in the league is accepted'
);

select throws_ok(
  $$insert into public.league_memberships (league_id, user_id, role)
    values ('b0000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000008','manager')$$,
  '23514', null,
  'league_memberships.role rejects a team role'
);

-- Same-league triggers
select throws_ok(
  $$insert into public.roster_entries (owner_id, team_id, season_id, player_id)
    values ('a0000000-0000-0000-0000-000000000002','d0000000-0000-0000-0000-000000000001',
            'c0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000002')$$,
  '23514', 'roster entry team, season and player must belong to the same league',
  'roster_entries rejects a player from another league'
);

select throws_ok(
  $$insert into public.roster_entries (owner_id, team_id, season_id, player_id)
    values ('a0000000-0000-0000-0000-000000000002','d0000000-0000-0000-0000-000000000001',
            'c0000000-0000-0000-0000-000000000002','e0000000-0000-0000-0000-000000000001')$$,
  '23514', 'roster entry team, season and player must belong to the same league',
  'roster_entries rejects a season from another league'
);

select lives_ok(
  $$insert into public.roster_entries (owner_id, team_id, season_id, player_id)
    values ('a0000000-0000-0000-0000-000000000002','d0000000-0000-0000-0000-000000000001',
            'c0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001')$$,
  'roster_entries accepts team, season and player from one league'
);

select throws_ok(
  $$insert into public.lineup_slots (owner_id, game_id, team_id, batting_order, player_id, fielding_position)
    values ('a0000000-0000-0000-0000-000000000002','f0000000-0000-0000-0000-000000000001',
            'd0000000-0000-0000-0000-000000000003',1,'e0000000-0000-0000-0000-000000000001','P')$$,
  '23514', 'lineup team must be the home or away team of the game',
  'lineup_slots rejects a team that is not in the game'
);

select lives_ok(
  $$insert into public.lineup_slots (owner_id, game_id, team_id, batting_order, player_id, fielding_position)
    values ('a0000000-0000-0000-0000-000000000002','f0000000-0000-0000-0000-000000000001',
            'd0000000-0000-0000-0000-000000000001',1,'e0000000-0000-0000-0000-000000000001','P')$$,
  'lineup_slots accepts the game''s home team'
);

select throws_ok(
  $$insert into public.half_innings (owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
    values ('a0000000-0000-0000-0000-000000000002','f0000000-0000-0000-0000-000000000001',1,'bottom',
            'd0000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000003')$$,
  '23514', 'half inning batting/fielding teams must be the game''s home and away teams',
  'half_innings rejects a fielding team that is not in the game'
);

-- Soft-delete guard bypass: postgres (auth.uid() is null) may set deleted_at.
select lives_ok(
  $$update public.leagues set deleted_at = now() where id = 'b0000000-0000-0000-0000-000000000002';
    update public.leagues set deleted_at = null  where id = 'b0000000-0000-0000-0000-000000000002'$$,
  'postgres bypasses the league soft-delete guard'
);

-- ------------------------------------------------------------
-- Helper matrix, as each persona.
-- Columns:
--   1 is_super_admin()          2 is_league_member(L1)   3 is_league_staff(L1)
--   4 is_commissioner(L1)       5 is_team_manager(T1)    6 is_team_staff(T1)
--   7 can_score_game(G1)        8 can_score_game(G2)     9 can_edit_lineup(G2, T1)
--  10 is_league_member(L2)     11 shares_league(tviewer)
-- ------------------------------------------------------------
create temp view helper_matrix with (security_invoker = true) as
select array[
  private.is_super_admin(),
  private.is_league_member('b0000000-0000-0000-0000-000000000001'),
  private.is_league_staff('b0000000-0000-0000-0000-000000000001'),
  private.is_commissioner('b0000000-0000-0000-0000-000000000001'),
  private.is_team_manager('d0000000-0000-0000-0000-000000000001'),
  private.is_team_staff('d0000000-0000-0000-0000-000000000001'),
  private.can_score_game('f0000000-0000-0000-0000-000000000001'),
  private.can_score_game('f0000000-0000-0000-0000-000000000002'),
  private.can_edit_lineup('f0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000001'),
  private.is_league_member('b0000000-0000-0000-0000-000000000002'),
  private.shares_league('a0000000-0000-0000-0000-000000000007')
] as b,
array[
  private.league_role('b0000000-0000-0000-0000-000000000001'),
  private.team_role('d0000000-0000-0000-0000-000000000001')
] as r;
grant select on helper_matrix to authenticated;

set local role authenticated;

-- super admin
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select b from helper_matrix),
  array[true,true,true,true,true,true,true,true,true,true,false],
  'super admin: helper results');
select is((select r from helper_matrix), array[null,null]::text[], 'super admin: no league/team role');
select is(
  array[private.is_league_member(gen_random_uuid()), private.is_league_staff(gen_random_uuid()),
        private.is_commissioner(gen_random_uuid()),  private.is_team_staff(gen_random_uuid()),
        private.can_score_game(gen_random_uuid()),   private.can_edit_lineup(gen_random_uuid(), gen_random_uuid()),
        private.is_league_member(null),              private.shares_league(null)],
  array[false,false,false,false,false,false,false,false],
  'super admin: helpers return false (not null) for unknown or null ids'
);
select is(
  (select count(*)::int from public.profiles
    where id in ('a0000000-0000-0000-0000-000000000008','a0000000-0000-0000-0000-000000000009')),
  2,
  'super admin can read any profile'
);

-- commissioner
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select b from helper_matrix),
  array[false,true,true,true,true,true,true,true,true,false,true],
  'commissioner: helper results');
select is((select r from helper_matrix), array['commissioner',null]::text[], 'commissioner: roles');

-- league_admin
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select b from helper_matrix),
  array[false,true,true,false,true,true,true,true,true,false,true],
  'league_admin: helper results');
select is((select r from helper_matrix), array['league_admin',null]::text[], 'league_admin: roles');

-- league viewer
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select b from helper_matrix),
  array[false,true,false,false,false,false,false,false,false,false,true],
  'league viewer: helper results');
select is((select r from helper_matrix), array['viewer',null]::text[], 'league viewer: roles');

-- manager (T1)
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select b from helper_matrix),
  array[false,true,false,false,true,true,true,false,true,false,true],
  'manager: helper results');
select is((select r from helper_matrix), array[null,'manager']::text[], 'manager: roles');
select ok(not private.can_edit_lineup('f0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000003'),
  'manager: cannot edit a lineup for a team that is not in the game');

-- team_admin (T1)
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is((select b from helper_matrix),
  array[false,true,false,false,false,true,true,false,true,false,true],
  'team_admin: helper results');
select is((select r from helper_matrix), array[null,'team_admin']::text[], 'team_admin: roles');

-- team viewer (T1)
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is((select b from helper_matrix),
  array[false,true,false,false,false,false,false,false,false,false,true],
  'team viewer: helper results');
select is((select r from helper_matrix), array[null,'viewer']::text[], 'team viewer: roles');
select is(
  (select count(*)::int from public.profiles where id::text like 'a0000000-0000-0000-0000-00000000000_'),
  6,
  'team viewer sees own profile plus the five others in League One, nobody else'
);

-- outsider
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is((select b from helper_matrix),
  array[false,false,false,false,false,false,false,false,false,false,false],
  'outsider: helper results');
select is((select r from helper_matrix), array[null,null]::text[], 'outsider: roles');
select is(
  (select count(*)::int from public.profiles where id::text like 'a0000000-0000-0000-0000-00000000000_'),
  1,
  'outsider sees only their own profile'
);

-- other-league commissioner: a member of a league, just not L1
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000009","role":"authenticated"}';
select is((select b from helper_matrix),
  array[false,false,false,false,false,false,false,false,false,true,false],
  'other-league commissioner: helper results');

-- child-table resolvers
select is(private.game_of_play('f3000000-0000-0000-0000-000000000001'),
  'f0000000-0000-0000-0000-000000000001'::uuid, 'game_of_play resolves a play to its game');
select is(private.game_of_event('f2000000-0000-0000-0000-000000000002'),
  'f0000000-0000-0000-0000-000000000001'::uuid, 'game_of_event resolves an event to its game');
select is(private.game_of_play(gen_random_uuid()), null::uuid, 'game_of_play returns null for an unknown play');

-- ------------------------------------------------------------
-- profiles: is_super_admin cannot be set by a user
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000005","role":"authenticated"}';

select throws_ok(
  $$update public.profiles set is_super_admin = true where id = 'a0000000-0000-0000-0000-000000000005'$$,
  '42501', 'permission denied for table profiles',
  'a user cannot set their own is_super_admin'
);

select lives_ok(
  $$update public.profiles set display_name = 'Skipper' where id = 'a0000000-0000-0000-0000-000000000005'$$,
  'a user can update their own display_name'
);

select is(
  (select display_name from public.profiles where id = 'a0000000-0000-0000-0000-000000000005'),
  'Skipper',
  'the display_name update took effect'
);

update public.profiles set display_name = 'Hijacked' where id = 'a0000000-0000-0000-0000-000000000006';
select is(
  (select display_name from public.profiles where id = 'a0000000-0000-0000-0000-000000000006'),
  'tadmin',
  'a user cannot update a league-mate''s profile even though they can read it'
);

-- ------------------------------------------------------------
-- leagues soft-delete guard
-- ladmin owns L1 (so the old owner_id RLS lets the UPDATE reach the row) but
-- is not its commissioner; other owns L2 and is its commissioner.
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$update public.leagues set deleted_at = now() where id = 'b0000000-0000-0000-0000-000000000001'$$,
  '42501', 'only the league commissioner may delete or restore a league',
  'a league_admin cannot soft-delete the league'
);
select lives_ok(
  $$update public.leagues set name = 'League One renamed' where id = 'b0000000-0000-0000-0000-000000000001'$$,
  'the guard does not block updates that leave deleted_at alone'
);

set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-000000000009","role":"authenticated"}';
select lives_ok(
  $$update public.leagues set deleted_at = now() where id = 'b0000000-0000-0000-0000-000000000002'$$,
  'the commissioner can soft-delete their league'
);

select * from finish();
rollback;
