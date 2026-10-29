-- ============================================================
-- Permission matrix: every role, every representative capability, two leagues.
--
-- Replaces 06_rls_isolation_test.sql (owner_id isolation). Access is now
-- decided by league and team memberships through the private.* helpers, so
-- this file signs in as each persona and asserts allow or deny for each cell
-- of the spec's role table (docs/superpowers/specs/2026-10-23-mllb-platform-design.md).
--
-- Personas:
--   super   profiles.is_super_admin, no memberships     ...001
--   comm    League A commissioner                        ...002
--   ladmin  League A league_admin                        ...003
--   lview   League A viewer                              ...004
--   m1      T1 manager                                   ...005
--   ta1     T1 team_admin                                ...006
--   m2      T2 manager                                   ...007
--   ta2     T2 team_admin                                ...008
--   tv1     T1 viewer                                    ...009
--   commB   League B commissioner                        ...010
--   oown    owner of Org A (League A's organization)     ...011
--   oadm    admin of Org A                               ...012
--   oview   viewer of Org A                              ...013
--   The three organization personas hold no league or team membership: their
--   rights in League A come only from the organization role (D-74), owner
--   acting as commissioner, admin as league_admin, viewer as viewer.
--
-- Org A (069...a) holds League A; Org B (069...b) holds League B.
-- League A: ruleset RA, season SA, teams T1 and T2, players p11/p12 (T1) and
-- p21/p22 (T2) plus unrostered players 102..110, game G = T1 (home, scorer
-- by default) vs T2. G2 (started and ended by ta1) and G3 (never started; the
-- lineup cells write here, because lineups are editable only while a game is
-- scheduled) are the same matchup.
-- League B: ruleset RB, season SB, team T3.
--
-- How a deny shows up:
--   INSERT that fails WITH CHECK        -> throws 42501
--   UPDATE/DELETE the USING clause hides -> matches 0 rows, no error
--     (pg_temp.n_rows runs the statement and returns its row count)
--   record_pitch by a non-scorer        -> P0002: the RPC's
--     `select ... for update` on games also applies the games UPDATE policy,
--     so a member who may read but not score the game gets "game not found".
--
-- FIXTURE NOTE: G is started and pitched to before any read assertion, so the
-- stats views have real rows to hide from League B and from anon. A "sees
-- zero rows" assertion against empty views would prove nothing.
-- ============================================================

begin;
select plan(218);

-- ------------------------------------------------------------
-- Users (as postgres)
-- ------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated',
       u.email, 'x', now(), now(), now()
from (values
  ('06000000-0000-0000-0000-000000000001', 'super@example.com'),
  ('06000000-0000-0000-0000-000000000002', 'comm@example.com'),
  ('06000000-0000-0000-0000-000000000003', 'ladmin@example.com'),
  ('06000000-0000-0000-0000-000000000004', 'lview@example.com'),
  ('06000000-0000-0000-0000-000000000005', 'm1@example.com'),
  ('06000000-0000-0000-0000-000000000006', 'ta1@example.com'),
  ('06000000-0000-0000-0000-000000000007', 'm2@example.com'),
  ('06000000-0000-0000-0000-000000000008', 'ta2@example.com'),
  ('06000000-0000-0000-0000-000000000009', 'tv1@example.com'),
  ('06000000-0000-0000-0000-000000000010', 'commb@example.com'),
  ('06000000-0000-0000-0000-000000000011', 'oown@example.com'),
  ('06000000-0000-0000-0000-000000000012', 'oadm@example.com'),
  ('06000000-0000-0000-0000-000000000013', 'oview@example.com')
) as u(id, email);

update public.profiles set is_super_admin = true
 where id = '06000000-0000-0000-0000-000000000001';

-- ------------------------------------------------------------
-- League fixtures (as postgres)
-- ------------------------------------------------------------
insert into public.organizations (id, name) values
  ('06900000-0000-0000-0000-00000000000a', 'Org A'),
  ('06900000-0000-0000-0000-00000000000b', 'Org B');

insert into public.organization_accounts (organization_id) values
  ('06900000-0000-0000-0000-00000000000a'),
  ('06900000-0000-0000-0000-00000000000b');

insert into public.organization_memberships (organization_id, user_id, role) values
  ('06900000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000011', 'owner'),
  ('06900000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000012', 'admin'),
  ('06900000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000013', 'viewer');

insert into public.leagues (id, name, organization_id) values
  ('06a00000-0000-0000-0000-00000000000a', 'League A', '06900000-0000-0000-0000-00000000000a'),
  ('06a00000-0000-0000-0000-00000000000b', 'League B', '06900000-0000-0000-0000-00000000000b');

insert into public.rulesets (id, league_id, name) values
  ('06b00000-0000-0000-0000-00000000000a', '06a00000-0000-0000-0000-00000000000a', 'A rules'),
  ('06b00000-0000-0000-0000-00000000000b', '06a00000-0000-0000-0000-00000000000b', 'B rules');

insert into public.seasons (id, league_id, name, is_current) values
  ('06c00000-0000-0000-0000-00000000000a', '06a00000-0000-0000-0000-00000000000a', 'A 2026', true),
  ('06c00000-0000-0000-0000-00000000000b', '06a00000-0000-0000-0000-00000000000b', 'B 2026', true);

insert into public.teams (id, league_id, name) values
  ('06d00000-0000-0000-0000-000000000001', '06a00000-0000-0000-0000-00000000000a', 'T1'),
  ('06d00000-0000-0000-0000-000000000002', '06a00000-0000-0000-0000-00000000000a', 'T2'),
  ('06d00000-0000-0000-0000-000000000003', '06a00000-0000-0000-0000-00000000000b', 'T3'),
  ('06d00000-0000-0000-0000-000000000004', '06a00000-0000-0000-0000-00000000000b', 'T4');

insert into public.league_memberships (league_id, user_id, role) values
  ('06a00000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000002', 'commissioner'),
  ('06a00000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000003', 'league_admin'),
  ('06a00000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000004', 'viewer'),
  ('06a00000-0000-0000-0000-00000000000b', '06000000-0000-0000-0000-000000000010', 'commissioner'),
  -- ladmin is also a League B viewer: League A staff who can reach League B,
  -- for the "cannot move a game into another league" check.
  ('06a00000-0000-0000-0000-00000000000b', '06000000-0000-0000-0000-000000000003', 'viewer');

insert into public.team_memberships (team_id, user_id, role) values
  ('06d00000-0000-0000-0000-000000000001', '06000000-0000-0000-0000-000000000005', 'manager'),
  ('06d00000-0000-0000-0000-000000000001', '06000000-0000-0000-0000-000000000006', 'team_admin'),
  ('06d00000-0000-0000-0000-000000000002', '06000000-0000-0000-0000-000000000007', 'manager'),
  ('06d00000-0000-0000-0000-000000000002', '06000000-0000-0000-0000-000000000008', 'team_admin'),
  ('06d00000-0000-0000-0000-000000000001', '06000000-0000-0000-0000-000000000009', 'viewer');

insert into public.players (id, league_id, first_name, last_name) values
  ('06e00000-0000-0000-0000-000000000011', '06a00000-0000-0000-0000-00000000000a', 'P', 'Eleven'),
  ('06e00000-0000-0000-0000-000000000012', '06a00000-0000-0000-0000-00000000000a', 'P', 'Twelve'),
  ('06e00000-0000-0000-0000-000000000021', '06a00000-0000-0000-0000-00000000000a', 'P', 'TwentyOne'),
  ('06e00000-0000-0000-0000-000000000022', '06a00000-0000-0000-0000-00000000000a', 'P', 'TwentyTwo');

-- Unrostered players, one per persona's "insert a roster entry on T1" cell
-- (super ...102 through tv1 ...110, oown ...111 to oview ...113):
-- roster_entries_unique_active allows only one live entry per team, season
-- and player.
insert into public.players (id, league_id, first_name, last_name)
select format('06e00000-0000-0000-0000-000000000%s', n)::uuid,
       '06a00000-0000-0000-0000-00000000000a', 'Free', 'Agent ' || n
from generate_series(102, 113) as n;

-- One player per persona's "insert a lineup slot" cell on G3 (T1: ...2NN,
-- T2: ...3NN, NN the batting order; the organization personas use 20 to
-- 22): a player holds one slot in a team's lineup
-- (lineup_slots_one_slot_per_player, since 20261026000100).
insert into public.players (id, league_id, first_name, last_name)
select format('06e00000-0000-0000-0000-000000000%s', n)::uuid,
       '06a00000-0000-0000-0000-00000000000a'::uuid, 'Slot', 'Filler ' || n
from generate_series(211, 222) as n
union all
select format('06e00000-0000-0000-0000-000000000%s', n)::uuid,
       '06a00000-0000-0000-0000-00000000000a'::uuid, 'Slot', 'Filler ' || n
from generate_series(311, 322) as n;

insert into public.roster_entries (team_id, season_id, player_id) values
  ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000011'),
  ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000012'),
  ('06d00000-0000-0000-0000-000000000002', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000021'),
  ('06d00000-0000-0000-0000-000000000002', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000022');

-- G: scorer_team_id omitted, so the insert trigger makes T1 (home) the scorer.
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot) values
  ('06f00000-0000-0000-0000-000000000001', '06a00000-0000-0000-0000-00000000000a',
   '06c00000-0000-0000-0000-00000000000a', '06d00000-0000-0000-0000-000000000001',
   '06d00000-0000-0000-0000-000000000002', '{}'::jsonb);

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  ('06f00000-0000-0000-0000-000000000001', '06d00000-0000-0000-0000-000000000001', 1, '06e00000-0000-0000-0000-000000000011', 'P'),
  ('06f00000-0000-0000-0000-000000000001', '06d00000-0000-0000-0000-000000000001', 2, '06e00000-0000-0000-0000-000000000012', 'C'),
  ('06f00000-0000-0000-0000-000000000001', '06d00000-0000-0000-0000-000000000002', 1, '06e00000-0000-0000-0000-000000000021', 'P'),
  ('06f00000-0000-0000-0000-000000000001', '06d00000-0000-0000-0000-000000000002', 2, '06e00000-0000-0000-0000-000000000022', 'C');

-- G2: a second T1 (home, scorer) vs T2 game that ta1 starts and ends, so the
-- status changes the games column guard must still allow are exercised by a
-- team_admin scorer without ending G.
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot) values
  ('06f00000-0000-0000-0000-000000000002', '06a00000-0000-0000-0000-00000000000a',
   '06c00000-0000-0000-0000-00000000000a', '06d00000-0000-0000-0000-000000000001',
   '06d00000-0000-0000-0000-000000000002', '{}'::jsonb);

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  ('06f00000-0000-0000-0000-000000000002', '06d00000-0000-0000-0000-000000000001', 1, '06e00000-0000-0000-0000-000000000011', 'P'),
  ('06f00000-0000-0000-0000-000000000002', '06d00000-0000-0000-0000-000000000002', 1, '06e00000-0000-0000-0000-000000000021', 'P');

-- G3: a third T1 (home, scorer) vs T2 game that is never started. Every
-- persona's lineup cells write here: lineup_slots are writable only while the
-- game is scheduled (20261023000400_phase1_hardening.sql), and G is started
-- before the persona cells run.
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot) values
  ('06f00000-0000-0000-0000-000000000003', '06a00000-0000-0000-0000-00000000000a',
   '06c00000-0000-0000-0000-00000000000a', '06d00000-0000-0000-0000-000000000001',
   '06d00000-0000-0000-0000-000000000002', '{}'::jsonb);

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 1, '06e00000-0000-0000-0000-000000000011', 'P'),
  ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 2, '06e00000-0000-0000-0000-000000000012', 'C'),
  ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 1, '06e00000-0000-0000-0000-000000000021', 'P'),
  ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 2, '06e00000-0000-0000-0000-000000000022', 'C');

insert into public.invites (code, league_id, team_id, role) values
  ('LEAGUEINV', '06a00000-0000-0000-0000-00000000000a', null, 'league_admin'),
  ('T1INVITE',  '06a00000-0000-0000-0000-00000000000a', '06d00000-0000-0000-0000-000000000001', 'team_admin');

-- Run one statement as the caller and return how many rows it touched. An
-- UPDATE or DELETE that RLS hides matches 0 rows rather than raising.
create function pg_temp.n_rows(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Soft-delete League A, report how many rows that touched, then restore it so
-- later personas see the league unchanged. The league soft-delete guard
-- (Task 1) raises 42501 for a caller who can update the league but is not its
-- commissioner.
create function pg_temp.soft_delete_league_a() returns int language plpgsql as $$
declare n int;
begin
  update public.leagues set deleted_at = now() where id = '06a00000-0000-0000-0000-00000000000a';
  get diagnostics n = row_count;
  update public.leagues set deleted_at = null  where id = '06a00000-0000-0000-0000-00000000000a';
  return n;
end;
$$;

-- ------------------------------------------------------------
-- Structure
-- ------------------------------------------------------------
select is(
  (select count(*)::int from information_schema.columns
    where table_schema = 'public' and column_name = 'owner_id'),
  0,
  'no public table or view has an owner_id column any more'
);

select col_not_null('public', 'games', 'scorer_team_id', 'games.scorer_team_id is NOT NULL');

select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and roles <> '{authenticated}'::name[]),
  0,
  'every public RLS policy is scoped to authenticated (anon has no usage on private)'
);

select is(
  (select count(*)::int from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
      and c.relname in ('v_scored_plate_appearances','v_play_pitcher','v_batting_stats',
                        'v_pitching_stats','v_fielding_stats','v_linescore','v_pitcher_workload')
      and 'security_invoker=true' = any (c.reloptions)),
  7,
  'all 7 stats views exist and are security_invoker'
);

set local role authenticated;

-- ------------------------------------------------------------
-- Scorer (m1) starts G and throws the first pitch: the RPCs work end to end
-- under the new policies. Fouls are used throughout so the plate appearance
-- never ends and every later allowed record_pitch has the same state to act on.
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000005","role":"authenticated"}';

select lives_ok($$select public.start_game('06f00000-0000-0000-0000-000000000001')$$,
  'm1 (scorer team manager): start_game');
select lives_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'm1 (scorer team manager): first record_pitch');

-- ============================================================
-- super admin: everything, with no membership at all
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000001","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'super: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'super: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'super' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 1,
  'super: updates organization_accounts');
select is(pg_temp.soft_delete_league_a(), 1,
  'super: soft-deletes the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'super' where id = '06b00000-0000-0000-0000-00000000000a'$$), 1,
  'super: updates the ruleset');
select lives_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by super')$$,
  'super: inserts a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000001' where id = '06d00000-0000-0000-0000-000000000001'$$), 1,
  'super: updates T1 colors');
select lives_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by super')$$,
  'super: inserts team_staff on T1');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000102')$$,
  'super: inserts a roster entry on T1');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 11, '06e00000-0000-0000-0000-000000000211', 'EH')$$,
  'super: inserts a T1 lineup slot');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 11, '06e00000-0000-0000-0000-000000000311', 'EH')$$,
  'super: inserts a T2 lineup slot');
select lives_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'super: record_pitch');

-- ============================================================
-- commissioner (League A)
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000002","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'comm: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'comm: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'comm' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'comm: cannot update organization_accounts (billing is the organization owners'', G7)');
select is(pg_temp.soft_delete_league_a(), 1,
  'comm: soft-deletes the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'comm' where id = '06b00000-0000-0000-0000-00000000000a'$$), 1,
  'comm: updates the ruleset');
select lives_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by comm')$$,
  'comm: inserts a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000002' where id = '06d00000-0000-0000-0000-000000000001'$$), 1,
  'comm: updates T1 colors');
select lives_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by comm')$$,
  'comm: inserts team_staff on T1');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000103')$$,
  'comm: inserts a roster entry on T1');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 12, '06e00000-0000-0000-0000-000000000212', 'EH')$$,
  'comm: inserts a T1 lineup slot');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 12, '06e00000-0000-0000-0000-000000000312', 'EH')$$,
  'comm: inserts a T2 lineup slot');
select lives_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'comm: record_pitch');
-- extras
select is((select count(*)::int from public.organization_accounts where organization_id = '06900000-0000-0000-0000-00000000000a'), 0,
  'comm: cannot read organization_accounts (a direct commissioner is not an owner)');
select throws_ok($$insert into public.leagues (name) values ('direct insert')$$, '42501', null,
  'comm: cannot insert a league directly (no INSERT policy; create_league RPC in Task 3)');
select throws_ok($$insert into public.league_memberships (league_id, user_id, role)
                   values ('06a00000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000010', 'viewer')$$,
  '42501', null,
  'comm: cannot insert league_memberships directly (privilege revoked; RPCs only)');
select is((select count(*)::int from public.invites), 2,
  'comm: sees both league A invites (league and team level)');
select throws_ok($$update public.leagues set ruleset_id = '06b00000-0000-0000-0000-00000000000b' where id = '06a00000-0000-0000-0000-00000000000a'$$,
  '42501', 'new row violates row-level security policy for table "leagues"',
  'comm: cannot point League A at League B''s ruleset');
select is(pg_temp.n_rows($$update public.leagues set ruleset_id = '06b00000-0000-0000-0000-00000000000a' where id = '06a00000-0000-0000-0000-00000000000a'$$), 1,
  'comm: points League A at its own ruleset');

-- ============================================================
-- league_admin (League A)
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000003","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'ladmin: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'ladmin: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'ladmin' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'ladmin: cannot update organization_accounts');
select throws_ok($$select pg_temp.soft_delete_league_a()$$, '42501',
  'only the league commissioner may delete or restore a league',
  'ladmin: cannot soft-delete the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'ladmin' where id = '06b00000-0000-0000-0000-00000000000a'$$), 1,
  'ladmin: updates the ruleset');
select lives_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by ladmin')$$,
  'ladmin: inserts a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000003' where id = '06d00000-0000-0000-0000-000000000001'$$), 1,
  'ladmin: updates T1 colors');
select lives_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by ladmin')$$,
  'ladmin: inserts team_staff on T1');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000104')$$,
  'ladmin: inserts a roster entry on T1');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 13, '06e00000-0000-0000-0000-000000000213', 'EH')$$,
  'ladmin: inserts a T1 lineup slot');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 13, '06e00000-0000-0000-0000-000000000313', 'EH')$$,
  'ladmin: inserts a T2 lineup slot');
select lives_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'ladmin: record_pitch');
-- extras
select is((select count(*)::int from public.organization_accounts), 0,
  'ladmin: cannot read organization_accounts (owners only)');
select lives_ok($$insert into public.seasons (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by ladmin')$$,
  'ladmin: inserts a season');
select lives_ok($$insert into public.games (league_id, season_id, home_team_id, away_team_id, ruleset_snapshot)
                  values ('06a00000-0000-0000-0000-00000000000a', '06c00000-0000-0000-0000-00000000000a',
                          '06d00000-0000-0000-0000-000000000002', '06d00000-0000-0000-0000-000000000001', '{}'::jsonb)$$,
  'ladmin: schedules a game');
select is(pg_temp.n_rows($$update public.games set scheduled_at = now() + interval '1 day', venue = 'ladmin field'
                             where id = '06f00000-0000-0000-0000-000000000001'$$), 1,
  'ladmin: league staff may change a game''s schedule and venue');
-- ladmin is League A staff (so the column guard lets the change through) and a
-- League B viewer, with League B's season and teams to hand. Only the
-- games_update league_id pin stops the move.
select throws_ok($$update public.games
                      set league_id = '06a00000-0000-0000-0000-00000000000b',
                          season_id = '06c00000-0000-0000-0000-00000000000b',
                          home_team_id = '06d00000-0000-0000-0000-000000000003',
                          away_team_id = '06d00000-0000-0000-0000-000000000004',
                          scorer_team_id = '06d00000-0000-0000-0000-000000000003'
                    where id = '06f00000-0000-0000-0000-000000000001'$$,
  '42501', 'new row violates row-level security policy for table "games"',
  'ladmin: cannot move a League A game into League B (games_update pins league_id)');

-- ============================================================
-- league viewer (League A): reads everything, writes nothing
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000004","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'lview: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'lview: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'lview' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'lview: cannot update organization_accounts');
select is(pg_temp.soft_delete_league_a(), 0,
  'lview: cannot soft-delete the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'lview' where id = '06b00000-0000-0000-0000-00000000000a'$$), 0,
  'lview: cannot update the ruleset');
select throws_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by lview')$$,
  '42501', null, 'lview: cannot insert a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000004' where id = '06d00000-0000-0000-0000-000000000001'$$), 0,
  'lview: cannot update T1 colors');
select throws_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by lview')$$,
  '42501', null, 'lview: cannot insert team_staff on T1');
select throws_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                   values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000105')$$,
  '42501', null, 'lview: cannot insert a roster entry on T1');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 14, '06e00000-0000-0000-0000-000000000214', 'EH')$$,
  '42501', null, 'lview: cannot insert a T1 lineup slot');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 14, '06e00000-0000-0000-0000-000000000314', 'EH')$$,
  '42501', null, 'lview: cannot insert a T2 lineup slot');
select throws_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'P0002', null, 'lview: record_pitch is refused');
-- extras
select is((select count(*)::int from public.league_memberships where league_id = '06a00000-0000-0000-0000-00000000000a'), 3,
  'lview: reads league A league_memberships');
select is((select count(*)::int from public.team_memberships), 5,
  'lview: reads league A team_memberships');
select is((select count(*)::int from public.invites), 0,
  'lview: cannot read invites');
select ok((select count(*) from public.pitches) > 0,
  'lview: reads pitches (child table resolved through its event''s game)');

-- ============================================================
-- T1 manager (T1 is G's scorer team)
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000005","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'm1: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'm1: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'm1' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'm1: cannot update organization_accounts');
select is(pg_temp.soft_delete_league_a(), 0,
  'm1: cannot soft-delete the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'm1' where id = '06b00000-0000-0000-0000-00000000000a'$$), 0,
  'm1: cannot update the ruleset');
select throws_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by m1')$$,
  '42501', null, 'm1: cannot insert a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000005' where id = '06d00000-0000-0000-0000-000000000001'$$), 1,
  'm1: updates T1 colors');
select lives_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by m1')$$,
  'm1: inserts team_staff on T1');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000106')$$,
  'm1: inserts a roster entry on T1');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 15, '06e00000-0000-0000-0000-000000000215', 'EH')$$,
  'm1: inserts a T1 lineup slot');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 15, '06e00000-0000-0000-0000-000000000315', 'EH')$$,
  '42501', null, 'm1: cannot insert a T2 lineup slot (each team edits only its own lineup, since 20261025000900)');
select lives_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'm1: record_pitch');
-- extras
select lives_ok($$insert into public.players (league_id, first_name, last_name) values ('06a00000-0000-0000-0000-00000000000a', 'New', 'ByM1')$$,
  'm1: inserts a player in their league');
select is(pg_temp.n_rows($$update public.players set first_name = 'm1' where id = '06e00000-0000-0000-0000-000000000011'$$), 1,
  'm1: updates a player on the T1 roster');
select is((select count(*)::int from public.invites), 1,
  'm1: sees only the T1 invite');
select throws_ok($$insert into public.games (league_id, season_id, home_team_id, away_team_id, ruleset_snapshot)
                   values ('06a00000-0000-0000-0000-00000000000a', '06c00000-0000-0000-0000-00000000000a',
                           '06d00000-0000-0000-0000-000000000001', '06d00000-0000-0000-0000-000000000002', '{}'::jsonb)$$,
  '42501', null, 'm1: cannot schedule a game');
select throws_ok($$insert into public.seasons (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by m1')$$,
  '42501', null, 'm1: cannot insert a season');
select throws_ok($$update public.teams set league_id = '06a00000-0000-0000-0000-00000000000b' where id = '06d00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'm1: cannot move T1 into another league (teams_update pins league_id)');
select throws_ok($$update public.roster_entries set team_id = '06d00000-0000-0000-0000-000000000002'
                    where team_id = '06d00000-0000-0000-0000-000000000001' and player_id = '06e00000-0000-0000-0000-000000000011'$$,
  '42501', 'new row violates row-level security policy for table "roster_entries"',
  'm1: cannot move a T1 roster entry onto T2 (roster_entries_update WITH CHECK)');
select throws_ok($$update public.game_events set seq = 999 where game_id = '06f00000-0000-0000-0000-000000000001' and seq = 1$$,
  '23514', 'game_events is append-only; only undone_at may be modified',
  'm1: the game_events append-only guard still fires (no owner_id reference left in it)');

-- ============================================================
-- T1 team_admin (scorer team staff)
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000006","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'ta1: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'ta1: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'ta1' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'ta1: cannot update organization_accounts');
select is(pg_temp.soft_delete_league_a(), 0,
  'ta1: cannot soft-delete the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'ta1' where id = '06b00000-0000-0000-0000-00000000000a'$$), 0,
  'ta1: cannot update the ruleset');
select throws_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by ta1')$$,
  '42501', null, 'ta1: cannot insert a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000006' where id = '06d00000-0000-0000-0000-000000000001'$$), 0,
  'ta1: cannot update T1 colors');
select throws_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by ta1')$$,
  '42501', null, 'ta1: cannot insert team_staff on T1');
select throws_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                   values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000107')$$,
  '42501', null, 'ta1: cannot insert a roster entry on T1');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 16, '06e00000-0000-0000-0000-000000000216', 'EH')$$,
  'ta1: inserts a T1 lineup slot');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 16, '06e00000-0000-0000-0000-000000000316', 'EH')$$,
  '42501', null, 'ta1: cannot insert a T2 lineup slot (each team edits only its own lineup, since 20261025000900)');
select lives_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'ta1: record_pitch');
-- extras
-- games column guard: a scorer who is not league staff may change status only.
select lives_ok($$select public.start_game('06f00000-0000-0000-0000-000000000002')$$,
  'ta1: start_game still works for a team_admin scorer (status change allowed)');
select lives_ok($$select public.end_game('06f00000-0000-0000-0000-000000000002')$$,
  'ta1: end_game still works for a team_admin scorer (status change allowed)');
select is((select status from public.games where id = '06f00000-0000-0000-0000-000000000002'), 'final',
  'ta1: G2 is final after start_game and end_game');
select throws_ok($$update public.games set scheduled_at = now() where id = '06f00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'ta1: cannot change scheduled_at on the game it scores');
select throws_ok($$update public.games set venue = 'ta1 field' where id = '06f00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'ta1: cannot change venue on the game it scores');
select throws_ok($$update public.games set home_team_id = '06d00000-0000-0000-0000-000000000002',
                                           away_team_id = '06d00000-0000-0000-0000-000000000001'
                    where id = '06f00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'ta1: cannot swap home and away teams on the game it scores');
select throws_ok($$update public.games set deleted_at = now() where id = '06f00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'ta1: cannot soft-delete the game it scores');
select throws_ok($$insert into public.players (league_id, first_name, last_name) values ('06a00000-0000-0000-0000-00000000000a', 'New', 'ByTa1')$$,
  '42501', null, 'ta1: cannot insert a player');
select is((select count(*)::int from public.invites), 0,
  'ta1: cannot read invites');

-- ============================================================
-- T2 manager (T2 plays in G but is not its scorer)
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000007","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'm2: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'm2: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'm2' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'm2: cannot update organization_accounts');
select is(pg_temp.soft_delete_league_a(), 0,
  'm2: cannot soft-delete the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'm2' where id = '06b00000-0000-0000-0000-00000000000a'$$), 0,
  'm2: cannot update the ruleset');
select throws_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by m2')$$,
  '42501', null, 'm2: cannot insert a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000007' where id = '06d00000-0000-0000-0000-000000000001'$$), 0,
  'm2: cannot update T1 colors');
select throws_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by m2')$$,
  '42501', null, 'm2: cannot insert team_staff on T1');
select throws_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                   values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000108')$$,
  '42501', null, 'm2: cannot insert a roster entry on T1');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 17, '06e00000-0000-0000-0000-000000000217', 'EH')$$,
  '42501', null, 'm2: cannot insert a T1 lineup slot');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 17, '06e00000-0000-0000-0000-000000000317', 'EH')$$,
  'm2: inserts a T2 lineup slot (own team)');
select throws_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'P0002', null, 'm2: record_pitch is refused (T2 is not the scorer team)');
-- extras
select is(pg_temp.n_rows($$update public.players set first_name = 'm2' where id = '06e00000-0000-0000-0000-000000000011'$$), 0,
  'm2: cannot update a player who is only on T1''s roster');
select is(pg_temp.n_rows($$update public.players set first_name = 'm2' where id = '06e00000-0000-0000-0000-000000000021'$$), 1,
  'm2: updates a player on the T2 roster');
select is(pg_temp.n_rows($$update public.games set venue = 'm2 field' where id = '06f00000-0000-0000-0000-000000000001'$$), 0,
  'm2: cannot update a game T2 does not score');
select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '06f00000-0000-0000-0000-000000000003'
                             and team_id = '06d00000-0000-0000-0000-000000000002' and batting_order = 17$$), 1,
  'm2: deletes an own-team lineup slot');
select throws_ok($$update public.lineup_slots set team_id = '06d00000-0000-0000-0000-000000000001'
                    where game_id = '06f00000-0000-0000-0000-000000000003'
                      and team_id = '06d00000-0000-0000-0000-000000000002' and batting_order = 2$$,
  '42501', 'new row violates row-level security policy for table "lineup_slots"',
  'm2: cannot move an own-team lineup slot onto T1 (lineup_slots_update WITH CHECK)');

-- ============================================================
-- T2 team_admin (not scorer team staff)
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000008","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'ta2: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'ta2: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'ta2' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'ta2: cannot update organization_accounts');
select is(pg_temp.soft_delete_league_a(), 0,
  'ta2: cannot soft-delete the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'ta2' where id = '06b00000-0000-0000-0000-00000000000a'$$), 0,
  'ta2: cannot update the ruleset');
select throws_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by ta2')$$,
  '42501', null, 'ta2: cannot insert a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000008' where id = '06d00000-0000-0000-0000-000000000001'$$), 0,
  'ta2: cannot update T1 colors');
select throws_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by ta2')$$,
  '42501', null, 'ta2: cannot insert team_staff on T1');
select throws_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                   values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000109')$$,
  '42501', null, 'ta2: cannot insert a roster entry on T1');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 18, '06e00000-0000-0000-0000-000000000218', 'EH')$$,
  '42501', null, 'ta2: cannot insert a T1 lineup slot');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 18, '06e00000-0000-0000-0000-000000000318', 'EH')$$,
  'ta2: inserts a T2 lineup slot (own team)');
select throws_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'P0002', null, 'ta2: record_pitch is refused (T2 is not the scorer team)');

-- ============================================================
-- T1 viewer: reads everything, writes nothing
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000009","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'tv1: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'tv1: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'tv1' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'tv1: cannot update organization_accounts');
select is(pg_temp.soft_delete_league_a(), 0,
  'tv1: cannot soft-delete the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'tv1' where id = '06b00000-0000-0000-0000-00000000000a'$$), 0,
  'tv1: cannot update the ruleset');
select throws_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by tv1')$$,
  '42501', null, 'tv1: cannot insert a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000009' where id = '06d00000-0000-0000-0000-000000000001'$$), 0,
  'tv1: cannot update T1 colors');
select throws_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by tv1')$$,
  '42501', null, 'tv1: cannot insert team_staff on T1');
select throws_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                   values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000110')$$,
  '42501', null, 'tv1: cannot insert a roster entry on T1');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 19, '06e00000-0000-0000-0000-000000000219', 'EH')$$,
  '42501', null, 'tv1: cannot insert a T1 lineup slot');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 19, '06e00000-0000-0000-0000-000000000319', 'EH')$$,
  '42501', null, 'tv1: cannot insert a T2 lineup slot');
select throws_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'P0002', null, 'tv1: record_pitch is refused');
-- extras
select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '06f00000-0000-0000-0000-000000000003'
                             and team_id = '06d00000-0000-0000-0000-000000000001' and batting_order = 1$$), 0,
  'tv1: cannot delete a lineup slot');
select ok((select count(*) from public.pitches) > 0,
  'tv1: reads pitches');

-- ============================================================
-- Org A owner: acts as commissioner of League A with no league membership
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000011","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'oown: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'oown: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'oown' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 1,
  'oown: updates organization_accounts (owner, G7)');
select is(pg_temp.soft_delete_league_a(), 1,
  'oown: soft-deletes the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'oown' where id = '06b00000-0000-0000-0000-00000000000a'$$), 1,
  'oown: updates the ruleset');
select lives_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by oown')$$,
  'oown: inserts a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000011' where id = '06d00000-0000-0000-0000-000000000001'$$), 1,
  'oown: updates T1 colors');
select lives_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by oown')$$,
  'oown: inserts team_staff on T1');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000111')$$,
  'oown: inserts a roster entry on T1');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 20, '06e00000-0000-0000-0000-000000000220', 'EH')$$,
  'oown: inserts a T1 lineup slot');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 20, '06e00000-0000-0000-0000-000000000320', 'EH')$$,
  'oown: inserts a T2 lineup slot');
select lives_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'oown: record_pitch');
-- extras
select is((select count(*)::int from public.organization_accounts where organization_id = '06900000-0000-0000-0000-00000000000a'), 1,
  'oown: reads organization_accounts');
select is((select count(*)::int from public.invites), 2,
  'oown: sees both league A invites, as a commissioner does');
select is((select count(*)::int from public.leagues), 1,
  'oown: sees only League A (Org B''s league is another organization)');

-- ============================================================
-- Org A admin: acts as league_admin of League A
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000012","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'oadm: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'oadm: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'oadm' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'oadm: cannot update organization_accounts');
select throws_ok($$select pg_temp.soft_delete_league_a()$$, '42501',
  'only the league commissioner may delete or restore a league',
  'oadm: cannot soft-delete the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'oadm' where id = '06b00000-0000-0000-0000-00000000000a'$$), 1,
  'oadm: updates the ruleset');
select lives_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by oadm')$$,
  'oadm: inserts a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000012' where id = '06d00000-0000-0000-0000-000000000001'$$), 1,
  'oadm: updates T1 colors');
select lives_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by oadm')$$,
  'oadm: inserts team_staff on T1');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000112')$$,
  'oadm: inserts a roster entry on T1');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 21, '06e00000-0000-0000-0000-000000000221', 'EH')$$,
  'oadm: inserts a T1 lineup slot');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 21, '06e00000-0000-0000-0000-000000000321', 'EH')$$,
  'oadm: inserts a T2 lineup slot');
select lives_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'oadm: record_pitch');
-- extras
select is((select count(*)::int from public.organization_accounts), 0,
  'oadm: cannot read organization_accounts (owners only)');
select is((select count(*)::int from public.invites), 2,
  'oadm: sees both league A invites (league staff may issue both)');
select lives_ok($$insert into public.seasons (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by oadm')$$,
  'oadm: inserts a season');
select lives_ok($$insert into public.games (league_id, season_id, home_team_id, away_team_id, ruleset_snapshot)
                  values ('06a00000-0000-0000-0000-00000000000a', '06c00000-0000-0000-0000-00000000000a',
                          '06d00000-0000-0000-0000-000000000002', '06d00000-0000-0000-0000-000000000001', '{}'::jsonb)$$,
  'oadm: schedules a game');

-- ============================================================
-- Org A viewer: reads League A, writes nothing
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000013","role":"authenticated"}';

select is((select count(*)::int from public.games where id = '06f00000-0000-0000-0000-000000000001'), 1,
  'oview: reads league A games');
select ok(exists (select 1 from public.v_linescore where game_id = '06f00000-0000-0000-0000-000000000001')
      and exists (select 1 from public.v_pitcher_workload where game_id = '06f00000-0000-0000-0000-000000000001'),
  'oview: reads league A stats views');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'oview' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'oview: cannot update organization_accounts');
select is(pg_temp.soft_delete_league_a(), 0,
  'oview: cannot soft-delete the league');
select is(pg_temp.n_rows($$update public.rulesets set name = 'oview' where id = '06b00000-0000-0000-0000-00000000000a'$$), 0,
  'oview: cannot update the ruleset');
select throws_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by oview')$$,
  '42501', null, 'oview: cannot insert a team');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#000013' where id = '06d00000-0000-0000-0000-000000000001'$$), 0,
  'oview: cannot update T1 colors');
select throws_ok($$insert into public.team_staff (team_id, name) values ('06d00000-0000-0000-0000-000000000001', 'by oview')$$,
  '42501', null, 'oview: cannot insert team_staff on T1');
select throws_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                   values ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000113')$$,
  '42501', null, 'oview: cannot insert a roster entry on T1');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000001', 22, '06e00000-0000-0000-0000-000000000222', 'EH')$$,
  '42501', null, 'oview: cannot insert a T1 lineup slot');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('06f00000-0000-0000-0000-000000000003', '06d00000-0000-0000-0000-000000000002', 22, '06e00000-0000-0000-0000-000000000322', 'EH')$$,
  '42501', null, 'oview: cannot insert a T2 lineup slot');
select throws_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'P0002', null, 'oview: record_pitch is refused');
-- extras
select is((select count(*)::int from public.league_memberships where league_id = '06a00000-0000-0000-0000-00000000000a'), 3,
  'oview: reads league A league_memberships');
select is((select count(*)::int from public.invites), 0,
  'oview: cannot read invites');
select ok((select count(*) from public.pitches) > 0,
  'oview: reads pitches');
select is((select count(*)::int from public.leagues), 1,
  'oview: sees only League A');

-- ============================================================
-- League B commissioner: sees nothing of League A, changes nothing in it
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000010","role":"authenticated"}';

select is((select count(*)::int from public.leagues), 1,
  'commB: sees only League B');
select is((select count(*)::int from public.games), 0,
  'commB: sees no league A games');
select is((select count(*)::int from public.teams where league_id = '06a00000-0000-0000-0000-00000000000a'), 0,
  'commB: sees no league A teams');
select is((select count(*)::int from public.players), 0,
  'commB: sees no league A players');
select is((select count(*)::int from public.game_events), 0,
  'commB: sees no league A game_events');
select is((select count(*)::int from public.pitches), 0,
  'commB: sees no league A pitches');
select is((select count(*)::int from public.v_linescore), 0,
  'commB: sees no league A rows in v_linescore');
select is((select count(*)::int from public.v_pitching_stats), 0,
  'commB: sees no league A rows in v_pitching_stats');
select is((select count(*)::int from public.league_memberships where league_id = '06a00000-0000-0000-0000-00000000000a'), 0,
  'commB: sees no league A memberships');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'commB' where organization_id = '06900000-0000-0000-0000-00000000000a'$$), 0,
  'commB: cannot update Org A''s organization_accounts');
select is(pg_temp.n_rows($$update public.organization_accounts set notes = 'commB' where organization_id = '06900000-0000-0000-0000-00000000000b'$$), 0,
  'commB: cannot update Org B''s account either (a commissioner is not an owner, G7)');
select throws_ok($$insert into public.teams (league_id, name) values ('06a00000-0000-0000-0000-00000000000a', 'by commB')$$,
  '42501', null, 'commB: cannot insert a team into League A');
select throws_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'P0002', null, 'commB: record_pitch on a league A game is refused');

-- ============================================================
-- End to end: the allowed record_pitch calls really landed (m1 x2, super,
-- comm, ladmin, ta1, oown, oadm = 8 fouls) and the recreated views count
-- them. Top of the 1st: T2 bats, so T1's pitcher p11 threw them.
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000005","role":"authenticated"}';

select is((public.get_game_state('06f00000-0000-0000-0000-000000000001')->>'pitch_number_in_pa')::int, 8,
  'end to end: get_game_state counts the 8 allowed pitches and none of the refused ones');
select is((select pitches::int from public.v_pitching_stats
            where game_id = '06f00000-0000-0000-0000-000000000001' and player_id = '06e00000-0000-0000-0000-000000000011'), 8,
  'end to end: v_pitching_stats credits p11 with 8 pitches');
select is((select pitches_thrown::int from public.v_pitcher_workload
            where game_id = '06f00000-0000-0000-0000-000000000001' and pitcher_id = '06e00000-0000-0000-0000-000000000011'), 8,
  'end to end: v_pitcher_workload credits p11 with 8 pitches');

-- ============================================================
-- anon: no policy applies, so zero rows, not an error (policies are
-- `to authenticated`; anon has no usage on schema private).
-- ============================================================
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';

select is((select count(*)::int from public.games), 0,
  'anon: sees no games, without error');
select is((select count(*)::int from public.v_linescore), 0,
  'anon: sees no stats view rows, without error');

reset role;

select * from finish();
rollback;
