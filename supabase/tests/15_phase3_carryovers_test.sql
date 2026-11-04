-- ============================================================
-- Phase 3 Task 1 (20261025000100_phase3_carryovers.sql):
--
--   PIN  rulesets_update and seasons_update pin league_id, so a user who is
--        staff in two leagues cannot move a ruleset or season between them.
--   FN   set_updated_at, game_events_append_only, games_default_scorer_team and
--        handle_new_user: search_path pinned, EXECUTE revoked from everyone.
--   PLY  lineup_slots.player_id and substitutions.player_in_id/player_out_id
--        must belong to the game's league (23514).
--   TIG  substitutions.team_id and pitching_appearances.team_id must be one of
--        the game's two teams (23514).
--
-- Personas (15000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 super   profiles.is_super_admin, no memberships
--   02 comm    L1 commissioner
--   03 ladmin  L1 league_admin
--   04 lview   L1 viewer
--   05 mgr     T1 manager
--   06 both    commissioner of L1 AND L2 (the cross-league mover)
--   07 other   L2 commissioner only
--   08 tadmin  T1 team_admin
--
-- L1 (15a...01): seasons S1 (current, has the game) and S3 (no games), ruleset R1, teams T1 + T2, players P1 + P2.
-- L2 (15a...02): season S2 (current), ruleset R2, team T3, player PX.
-- Game G1 (L1): T1 (home) vs T2 (away).
-- ============================================================

begin;
select plan(52);

-- ------------------------------------------------------------
-- Users (the sign-up trigger creates each profile)
-- ------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('15000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('phase3-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 8) as n;

update public.profiles set is_super_admin = true
 where id = '15000000-0000-0000-0000-000000000001';

-- ------------------------------------------------------------
-- Fixtures (as postgres)
-- ------------------------------------------------------------
insert into public.leagues (id, name) values
  ('15a00000-0000-0000-0000-000000000001', 'Carry One'),
  ('15a00000-0000-0000-0000-000000000002', 'Carry Two');

insert into public.seasons (id, league_id, name, is_current) values
  ('15c00000-0000-0000-0000-000000000001', '15a00000-0000-0000-0000-000000000001', 'S1', true),
  ('15c00000-0000-0000-0000-000000000002', '15a00000-0000-0000-0000-000000000002', 'S2', true),
  ('15c00000-0000-0000-0000-000000000003', '15a00000-0000-0000-0000-000000000001', 'S3', false);

insert into public.rulesets (id, league_id, name) values
  ('15b00000-0000-0000-0000-000000000001', '15a00000-0000-0000-0000-000000000001', 'R1'),
  ('15b00000-0000-0000-0000-000000000002', '15a00000-0000-0000-0000-000000000002', 'R2');

insert into public.teams (id, league_id, name) values
  ('15d00000-0000-0000-0000-000000000001', '15a00000-0000-0000-0000-000000000001', 'T1'),
  ('15d00000-0000-0000-0000-000000000002', '15a00000-0000-0000-0000-000000000001', 'T2'),
  ('15d00000-0000-0000-0000-000000000003', '15a00000-0000-0000-0000-000000000002', 'T3');

insert into public.league_memberships (league_id, user_id, role) values
  ('15a00000-0000-0000-0000-000000000001', '15000000-0000-0000-0000-000000000002', 'owner'),
  ('15a00000-0000-0000-0000-000000000001', '15000000-0000-0000-0000-000000000003', 'owner'),
  ('15a00000-0000-0000-0000-000000000001', '15000000-0000-0000-0000-000000000004', 'viewer'),
  ('15a00000-0000-0000-0000-000000000001', '15000000-0000-0000-0000-000000000006', 'owner'),
  ('15a00000-0000-0000-0000-000000000002', '15000000-0000-0000-0000-000000000006', 'owner'),
  ('15a00000-0000-0000-0000-000000000002', '15000000-0000-0000-0000-000000000007', 'owner');

-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('15d00000-0000-0000-0000-000000000001', '15000000-0000-0000-0000-000000000005', 'manager'),
  ('15d00000-0000-0000-0000-000000000001', '15000000-0000-0000-0000-000000000008', 'team_admin')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;

insert into public.players (id, league_id, first_name, last_name) values
  ('15e00000-0000-0000-0000-000000000001', '15a00000-0000-0000-0000-000000000001', 'P', 'One'),
  ('15e00000-0000-0000-0000-000000000002', '15a00000-0000-0000-0000-000000000001', 'P', 'Two'),
  ('15e00000-0000-0000-0000-0000000000f1', '15a00000-0000-0000-0000-000000000002', 'P', 'Foreign');

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot) values
  ('15f00000-0000-0000-0000-000000000001', '15a00000-0000-0000-0000-000000000001',
   '15c00000-0000-0000-0000-000000000001', '15d00000-0000-0000-0000-000000000001',
   '15d00000-0000-0000-0000-000000000002', '{}'::jsonb);

insert into public.half_innings (id, game_id, inning_number, half, batting_team_id, fielding_team_id) values
  ('15f10000-0000-0000-0000-000000000001', '15f00000-0000-0000-0000-000000000001', 1, 'top',
   '15d00000-0000-0000-0000-000000000002', '15d00000-0000-0000-0000-000000000001');

insert into public.game_events (id, game_id, seq, event_type, half_inning_id) values
  ('15f20000-0000-0000-0000-000000000001', '15f00000-0000-0000-0000-000000000001', 1, 'game_start', null),
  ('15f20000-0000-0000-0000-000000000002', '15f00000-0000-0000-0000-000000000001', 2, 'substitution', '15f10000-0000-0000-0000-000000000001'),
  ('15f20000-0000-0000-0000-000000000003', '15f00000-0000-0000-0000-000000000001', 3, 'substitution', '15f10000-0000-0000-0000-000000000001'),
  ('15f20000-0000-0000-0000-000000000004', '15f00000-0000-0000-0000-000000000001', 4, 'substitution', '15f10000-0000-0000-0000-000000000001'),
  ('15f20000-0000-0000-0000-000000000005', '15f00000-0000-0000-0000-000000000001', 5, 'substitution', '15f10000-0000-0000-0000-000000000001'),
  ('15f20000-0000-0000-0000-000000000006', '15f00000-0000-0000-0000-000000000001', 6, 'substitution', '15f10000-0000-0000-0000-000000000001');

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
-- FN. Function hygiene (as postgres).
-- ============================================================
select ok(coalesce((select p.proconfig @> array['search_path=public, pg_temp']
                      from pg_proc p where p.oid = to_regprocedure('public.set_updated_at()')), false),
  'FN: set_updated_at has search_path pinned');
select ok(coalesce((select p.proconfig @> array['search_path=public, pg_temp']
                      from pg_proc p where p.oid = to_regprocedure('public.game_events_append_only()')), false),
  'FN: game_events_append_only has search_path pinned');
select ok(coalesce((select p.proconfig @> array['search_path=public, pg_temp']
                      from pg_proc p where p.oid = to_regprocedure('public.games_default_scorer_team()')), false),
  'FN: games_default_scorer_team has search_path pinned');
select ok(coalesce((select p.proconfig @> array['search_path=public, pg_temp']
                      from pg_proc p where p.oid = to_regprocedure('public.handle_new_user()')), false),
  'FN: handle_new_user has search_path pinned');

-- "Not granted to public" is read from the ACL: grantee 0 is PUBLIC.
select is(
  (select count(*)::int
     from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid in (to_regprocedure('public.set_updated_at()'),
                    to_regprocedure('public.game_events_append_only()'),
                    to_regprocedure('public.games_default_scorer_team()'),
                    to_regprocedure('public.handle_new_user()'))
      and a.privilege_type = 'EXECUTE' and a.grantee = 0),
  0, 'FN: EXECUTE is not granted to public on any of the four');
select ok(
  coalesce(not has_function_privilege('anon', to_regprocedure('public.set_updated_at()'), 'execute')
       and not has_function_privilege('authenticated', to_regprocedure('public.set_updated_at()'), 'execute'), false),
  'FN: set_updated_at is not executable by anon or authenticated');
select ok(
  coalesce(not has_function_privilege('anon', to_regprocedure('public.game_events_append_only()'), 'execute')
       and not has_function_privilege('authenticated', to_regprocedure('public.game_events_append_only()'), 'execute'), false),
  'FN: game_events_append_only is not executable by anon or authenticated');
select ok(
  coalesce(not has_function_privilege('anon', to_regprocedure('public.games_default_scorer_team()'), 'execute')
       and not has_function_privilege('authenticated', to_regprocedure('public.games_default_scorer_team()'), 'execute'), false),
  'FN: games_default_scorer_team is not executable by anon or authenticated');
select ok(
  coalesce(not has_function_privilege('anon', to_regprocedure('public.handle_new_user()'), 'execute')
       and not has_function_privilege('authenticated', to_regprocedure('public.handle_new_user()'), 'execute'), false),
  'FN: handle_new_user is not executable by anon or authenticated');

-- Firing a trigger does not need EXECUTE: sign-up still creates a profile, and
-- the default scorer and updated_at triggers still fire.
select is((select count(*)::int from public.profiles where id::text like '15000000-%'), 8,
  'FN: sign-up still creates a profile for each new user');
select is((select scorer_team_id from public.games where id = '15f00000-0000-0000-0000-000000000001'),
  '15d00000-0000-0000-0000-000000000001'::uuid,
  'FN: games_default_scorer_team still defaults the scorer to the home team');
-- updated_at is forced to now() by the trigger even when the statement sets it to something else.
update public.seasons set name = 'S1 renamed', updated_at = '2000-01-01T00:00:00Z'
 where id = '15c00000-0000-0000-0000-000000000001';
select is((select updated_at from public.seasons where id = '15c00000-0000-0000-0000-000000000001'), now(),
  'FN: set_updated_at still fires and sets updated_at to now()');
select throws_ok($$update public.game_events set seq = 99 where id = '15f20000-0000-0000-0000-000000000002'$$,
  '23514', null, 'FN: game_events_append_only still refuses a change');

-- ============================================================
-- TRG. The new triggers exist.
-- ============================================================
select is(
  (select count(*)::int from pg_trigger t
    where not t.tgisinternal
      and t.tgname in ('lineup_slots_player_same_league', 'substitutions_players_same_league',
                       'substitutions_team_in_game', 'pitching_appearances_team_in_game')),
  4, 'TRG: the four new integrity triggers exist');

-- ============================================================
-- PLY. Same-league players (as postgres: the integrity triggers apply to
-- everyone, the service role included).
-- ============================================================
select throws_ok(
  $$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values ('15f00000-0000-0000-0000-000000000001', '15d00000-0000-0000-0000-000000000001', 1,
            '15e00000-0000-0000-0000-0000000000f1', 'P')$$,
  '23514', 'lineup player must belong to the same league as the game',
  'PLY: a lineup slot cannot use a player from another league');
select lives_ok(
  $$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values ('15f00000-0000-0000-0000-000000000001', '15d00000-0000-0000-0000-000000000001', 1,
            '15e00000-0000-0000-0000-000000000001', 'P')$$,
  'PLY: a lineup slot accepts a player from the game''s league');
select throws_ok(
  $$update public.lineup_slots set player_id = '15e00000-0000-0000-0000-0000000000f1'
     where game_id = '15f00000-0000-0000-0000-000000000001' and batting_order = 1$$,
  '23514', 'lineup player must belong to the same league as the game',
  'PLY: nor can an existing slot be re-pointed at one');

select throws_ok(
  $$insert into public.substitutions (event_id, game_id, team_id, player_out_id, player_in_id, sub_type)
    values ('15f20000-0000-0000-0000-000000000002', '15f00000-0000-0000-0000-000000000001',
            '15d00000-0000-0000-0000-000000000001', '15e00000-0000-0000-0000-000000000001',
            '15e00000-0000-0000-0000-0000000000f1', 'pinch_hit')$$,
  '23514', 'substitution players must belong to the same league as the game',
  'PLY: a substitution cannot bring in a player from another league');
select throws_ok(
  $$insert into public.substitutions (event_id, game_id, team_id, player_out_id, player_in_id, sub_type)
    values ('15f20000-0000-0000-0000-000000000002', '15f00000-0000-0000-0000-000000000001',
            '15d00000-0000-0000-0000-000000000001', '15e00000-0000-0000-0000-0000000000f1',
            '15e00000-0000-0000-0000-000000000002', 'pinch_hit')$$,
  '23514', 'substitution players must belong to the same league as the game',
  'PLY: a substitution cannot take out a player from another league');
select lives_ok(
  $$insert into public.substitutions (event_id, game_id, team_id, player_out_id, player_in_id, sub_type)
    values ('15f20000-0000-0000-0000-000000000002', '15f00000-0000-0000-0000-000000000001',
            '15d00000-0000-0000-0000-000000000001', '15e00000-0000-0000-0000-000000000001',
            '15e00000-0000-0000-0000-000000000002', 'pinch_hit')$$,
  'PLY: a substitution between two players of the game''s league is accepted');
select lives_ok(
  $$insert into public.substitutions (event_id, game_id, team_id, player_out_id, player_in_id, sub_type)
    values ('15f20000-0000-0000-0000-000000000003', '15f00000-0000-0000-0000-000000000001',
            '15d00000-0000-0000-0000-000000000001', null,
            '15e00000-0000-0000-0000-000000000002', 'courtesy_runner')$$,
  'PLY: a substitution with no player_out (null) is accepted');
select throws_ok(
  $$update public.substitutions set player_in_id = '15e00000-0000-0000-0000-0000000000f1'
     where event_id = '15f20000-0000-0000-0000-000000000002'$$,
  '23514', 'substitution players must belong to the same league as the game',
  'PLY: nor can an existing substitution be re-pointed at one');

-- ============================================================
-- TIG. Team must be in the game.
-- ============================================================
select throws_ok(
  $$insert into public.substitutions (event_id, game_id, team_id, player_out_id, player_in_id, sub_type)
    values ('15f20000-0000-0000-0000-000000000004', '15f00000-0000-0000-0000-000000000001',
            '15d00000-0000-0000-0000-000000000003', '15e00000-0000-0000-0000-000000000001',
            '15e00000-0000-0000-0000-000000000002', 'pinch_hit')$$,
  '23514', 'substitution team must be the home or away team of the game',
  'TIG: a substitution cannot name a team outside the game');
select lives_ok(
  $$insert into public.substitutions (event_id, game_id, team_id, player_out_id, player_in_id, sub_type)
    values ('15f20000-0000-0000-0000-000000000004', '15f00000-0000-0000-0000-000000000001',
            '15d00000-0000-0000-0000-000000000002', '15e00000-0000-0000-0000-000000000001',
            '15e00000-0000-0000-0000-000000000002', 'pinch_hit')$$,
  'TIG: a substitution accepts the game''s away team');
select throws_ok(
  $$update public.substitutions set team_id = '15d00000-0000-0000-0000-000000000003'
     where event_id = '15f20000-0000-0000-0000-000000000004'$$,
  '23514', 'substitution team must be the home or away team of the game',
  'TIG: nor can an existing substitution be moved to a team outside the game');

select throws_ok(
  $$insert into public.pitching_appearances (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values ('15f00000-0000-0000-0000-000000000001', '15d00000-0000-0000-0000-000000000003',
            '15e00000-0000-0000-0000-000000000001', '15f20000-0000-0000-0000-000000000001', 1)$$,
  '23514', 'pitching appearance team must be the home or away team of the game',
  'TIG: a pitching appearance cannot name a team outside the game');
select lives_ok(
  $$insert into public.pitching_appearances (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values ('15f00000-0000-0000-0000-000000000001', '15d00000-0000-0000-0000-000000000001',
            '15e00000-0000-0000-0000-000000000001', '15f20000-0000-0000-0000-000000000001', 1)$$,
  'TIG: a pitching appearance accepts the game''s home team');
select throws_ok(
  $$update public.pitching_appearances set team_id = '15d00000-0000-0000-0000-000000000003'
     where game_id = '15f00000-0000-0000-0000-000000000001'$$,
  '23514', 'pitching appearance team must be the home or away team of the game',
  'TIG: nor can an existing pitching appearance be moved to a team outside the game');

-- ============================================================
-- PIN. league_id cannot change on rulesets or seasons.
-- ============================================================
set local role authenticated;

-- both: staff in L1 AND L2, the one persona for whom the old policy let a move through.
set local request.jwt.claims = '{"sub":"15000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok(
  $$update public.rulesets set league_id = '15a00000-0000-0000-0000-000000000002'
     where id = '15b00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'PIN both: cannot move a ruleset from L1 to L2');
select throws_ok(
  $$update public.seasons set league_id = '15a00000-0000-0000-0000-000000000002'
     where id = '15c00000-0000-0000-0000-000000000003'$$,
  '42501', null, 'PIN both: cannot move a season from L1 to L2');
select is(pg_temp.n_rows($$update public.rulesets set name = 'R1 edited' where id = '15b00000-0000-0000-0000-000000000001'$$), 1,
  'PIN both: still edits a ruleset in place');
select is(pg_temp.n_rows($$update public.seasons set name = 'S1 edited' where id = '15c00000-0000-0000-0000-000000000001'$$), 1,
  'PIN both: still edits a season in place');
select is(pg_temp.n_rows($$update public.rulesets set league_id = '15a00000-0000-0000-0000-000000000001', name = 'R2 edited'
                            where id = '15b00000-0000-0000-0000-000000000001'$$), 1,
  'PIN both: setting league_id to its current value is allowed');
-- The upsert path is an UPDATE too: ON CONFLICT DO UPDATE runs the update
-- policy's WITH CHECK, so it cannot move a row either.
select throws_ok(
  $$insert into public.rulesets (id, league_id, name)
    values ('15b00000-0000-0000-0000-000000000001', '15a00000-0000-0000-0000-000000000002', 'R1 upsert')
    on conflict (id) do update set league_id = excluded.league_id$$,
  '42501', null, 'PIN both: an upsert cannot move a ruleset to another league');
select throws_ok(
  $$insert into public.seasons (id, league_id, name)
    values ('15c00000-0000-0000-0000-000000000003', '15a00000-0000-0000-0000-000000000002', 'S3 upsert')
    on conflict (id) do update set league_id = excluded.league_id$$,
  '42501', null, 'PIN both: an upsert cannot move a season to another league');

-- super admin is staff of every league, so the pin is what stops the move.
set local request.jwt.claims = '{"sub":"15000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$update public.rulesets set league_id = '15a00000-0000-0000-0000-000000000002'
     where id = '15b00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'PIN super: cannot move a ruleset between leagues');
select throws_ok(
  $$update public.seasons set league_id = '15a00000-0000-0000-0000-000000000002'
     where id = '15c00000-0000-0000-0000-000000000003'$$,
  '42501', null, 'PIN super: cannot move a season between leagues');
select is(pg_temp.n_rows($$update public.seasons set name = 'S1 super' where id = '15c00000-0000-0000-0000-000000000001'$$), 1,
  'PIN super: edits a season in place');

-- comm (L1 only)
set local request.jwt.claims = '{"sub":"15000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.rulesets set name = 'R1 comm' where id = '15b00000-0000-0000-0000-000000000001'$$), 1,
  'PIN comm: edits a ruleset in place');
select is(pg_temp.n_rows($$update public.seasons set name = 'S1 comm' where id = '15c00000-0000-0000-0000-000000000001'$$), 1,
  'PIN comm: edits a season in place');
select throws_ok(
  $$update public.rulesets set league_id = '15a00000-0000-0000-0000-000000000002'
     where id = '15b00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'PIN comm: cannot push a ruleset into a league they do not run');

-- ladmin
set local request.jwt.claims = '{"sub":"15000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.rulesets set name = 'R1 admin' where id = '15b00000-0000-0000-0000-000000000001'$$), 1,
  'PIN ladmin: edits a ruleset in place');
select is(pg_temp.n_rows($$update public.seasons set name = 'S1 admin' where id = '15c00000-0000-0000-0000-000000000001'$$), 1,
  'PIN ladmin: edits a season in place');

-- manager, team admin, viewer: no write access to rules or seasons at all
set local request.jwt.claims = '{"sub":"15000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.rulesets set name = 'R1 mgr' where id = '15b00000-0000-0000-0000-000000000001'$$), 0,
  'PIN mgr: cannot edit a ruleset');
select is(pg_temp.n_rows($$update public.seasons set name = 'S1 mgr' where id = '15c00000-0000-0000-0000-000000000001'$$), 0,
  'PIN mgr: cannot edit a season');
set local request.jwt.claims = '{"sub":"15000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.rulesets set name = 'R1 tadmin' where id = '15b00000-0000-0000-0000-000000000001'$$), 0,
  'PIN tadmin: cannot edit a ruleset');
set local request.jwt.claims = '{"sub":"15000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.rulesets set name = 'R1 viewer' where id = '15b00000-0000-0000-0000-000000000001'$$), 0,
  'PIN lview: cannot edit a ruleset');
select is(pg_temp.n_rows($$update public.seasons set name = 'S1 viewer' where id = '15c00000-0000-0000-0000-000000000001'$$), 0,
  'PIN lview: cannot edit a season');

-- other (L2 commissioner): L1's rows are not writable, even when "moving" them into L2
set local request.jwt.claims = '{"sub":"15000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.rulesets set league_id = '15a00000-0000-0000-0000-000000000002'
                            where id = '15b00000-0000-0000-0000-000000000001'$$), 0,
  'PIN other: cannot pull an L1 ruleset into L2');
select is(pg_temp.n_rows($$update public.seasons set league_id = '15a00000-0000-0000-0000-000000000002'
                            where id = '15c00000-0000-0000-0000-000000000003'$$), 0,
  'PIN other: cannot pull an L1 season into L2');

reset role;
select is((select league_id from public.rulesets where id = '15b00000-0000-0000-0000-000000000001'),
  '15a00000-0000-0000-0000-000000000001'::uuid, 'PIN: R1 is still in L1');
select is((select league_id from public.seasons where id = '15c00000-0000-0000-0000-000000000003'),
  '15a00000-0000-0000-0000-000000000001'::uuid, 'PIN: S3 is still in L1');

select * from finish();
rollback;
