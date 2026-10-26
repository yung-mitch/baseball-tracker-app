-- ============================================================
-- Phase 3 Task 2 (20261025000200_phase3_league_ops.sql):
--
--   SCH  seasons.archived_at (never with is_current), games.forfeit_winner_team_id,
--        statuses postponed and cancelled, function grants.
--   CUR  set_current_season: league staff only (42501), archived or deleted 55000,
--        leaves exactly one current season.
--   ARC  archive_season: league staff only; the current season cannot be archived
--        (55000). archived_season_guard: no new game or roster entry in an
--        archived season, for anyone (55000).
--   TRN  The status transition table in games_update_guard (23514 for staff,
--        42501 for non-staff scorers, whose old limits are unchanged).
--   LCK  Lineups of postponed, cancelled and forfeited games are locked.
--   FFT  A forfeit names a winner, which is one of the game's teams.
--   SNP  games_snapshot_ruleset: an empty or missing snapshot is filled from
--        the league's current ruleset on insert, and never rewritten.
--   XFR  transfer_player.
--   SAV  save_lineup.
--
-- Personas (16000000-0000-0000-0000-0000000000NN):
--   01 super    profiles.is_super_admin, no memberships
--   02 comm     L1 commissioner
--   03 ladmin   L1 league_admin
--   04 lview    L1 viewer
--   05 mgr      T1 manager
--   06 tadmin   T1 team_admin (T1 is the home team and scorer of every game)
--   07 other    L2 commissioner only
--   08 awayadm  T2 team_admin (T2 is the away team)
--
-- L1 (16a...01): ruleset R1 (the league's, 7 innings); seasons S1 (current),
--   S2, S3 (archived), S4 (soft-deleted); teams T1, T2, T3 and T4 (soft-deleted);
--   players P1..P6 and P7 (soft-deleted).
-- L2 (16a...02): no ruleset; season SX (current); teams TX, TY; player PX.
-- Games (all L1, S1, T1 home and scorer vs T2 away), 16f...NN:
--   01 GA sched   02 GB sched   03 GC sched   04 GD sched   05 GE in_progress
--   06 GF sched   07 GG sched   08 GH cancelled  09 GP postponed
--   10 GI in_progress (P1 in T1's lineup)   11 GS sched (lineups)
--   12 GX forfeited (T2 won)   13 GM sched   14 GN in_progress   15 GQ final
-- ============================================================

begin;
select plan(152);

-- ------------------------------------------------------------
-- Users (the sign-up trigger creates each profile)
-- ------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('16000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('ops-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 8) as n;

update public.profiles set is_super_admin = true
 where id = '16000000-0000-0000-0000-000000000001';

-- ------------------------------------------------------------
-- Fixtures (as postgres)
-- ------------------------------------------------------------
insert into public.leagues (id, name) values
  ('16a00000-0000-0000-0000-000000000001', 'Ops One'),
  ('16a00000-0000-0000-0000-000000000002', 'Ops Two');

insert into public.rulesets (id, league_id, name, regulation_innings) values
  ('16b00000-0000-0000-0000-000000000001', '16a00000-0000-0000-0000-000000000001', 'R1', 7);
update public.leagues set ruleset_id = '16b00000-0000-0000-0000-000000000001'
 where id = '16a00000-0000-0000-0000-000000000001';

insert into public.seasons (id, league_id, name, is_current, archived_at, deleted_at) values
  ('16c00000-0000-0000-0000-000000000001', '16a00000-0000-0000-0000-000000000001', 'S1', true,  null,  null),
  ('16c00000-0000-0000-0000-000000000002', '16a00000-0000-0000-0000-000000000001', 'S2', false, null,  null),
  ('16c00000-0000-0000-0000-000000000003', '16a00000-0000-0000-0000-000000000001', 'S3', false, now(), null),
  ('16c00000-0000-0000-0000-000000000004', '16a00000-0000-0000-0000-000000000001', 'S4', false, null,  now()),
  ('16c00000-0000-0000-0000-000000000009', '16a00000-0000-0000-0000-000000000002', 'SX', true,  null,  null);

insert into public.teams (id, league_id, name) values
  ('16d00000-0000-0000-0000-000000000001', '16a00000-0000-0000-0000-000000000001', 'T1'),
  ('16d00000-0000-0000-0000-000000000002', '16a00000-0000-0000-0000-000000000001', 'T2'),
  ('16d00000-0000-0000-0000-000000000003', '16a00000-0000-0000-0000-000000000001', 'T3'),
  ('16d00000-0000-0000-0000-000000000004', '16a00000-0000-0000-0000-000000000001', 'T4'),
  ('16d00000-0000-0000-0000-000000000009', '16a00000-0000-0000-0000-000000000002', 'TX'),
  ('16d00000-0000-0000-0000-00000000000a', '16a00000-0000-0000-0000-000000000002', 'TY');

insert into public.league_memberships (league_id, user_id, role) values
  ('16a00000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000002', 'commissioner'),
  ('16a00000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000003', 'league_admin'),
  ('16a00000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000004', 'viewer'),
  ('16a00000-0000-0000-0000-000000000002', '16000000-0000-0000-0000-000000000007', 'commissioner');

insert into public.team_memberships (team_id, user_id, role) values
  ('16d00000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000005', 'manager'),
  ('16d00000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000006', 'team_admin'),
  ('16d00000-0000-0000-0000-000000000002', '16000000-0000-0000-0000-000000000008', 'team_admin');

insert into public.players (id, league_id, first_name, last_name)
select format('16e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '16a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 6) as n;
update public.teams set deleted_at = now() where id = '16d00000-0000-0000-0000-000000000004';
insert into public.players (id, league_id, first_name, last_name, deleted_at) values
  ('16e00000-0000-0000-0000-000000000007', '16a00000-0000-0000-0000-000000000001', 'P', 'Gone', now());
insert into public.players (id, league_id, first_name, last_name) values
  ('16e00000-0000-0000-0000-000000000009', '16a00000-0000-0000-0000-000000000002', 'P', 'Foreign');

insert into public.roster_entries (id, team_id, season_id, player_id, jersey_number, primary_position) values
  ('16900000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000001',
   '16c00000-0000-0000-0000-000000000001', '16e00000-0000-0000-0000-000000000001', '7', 'SS');

-- Games. ruleset_snapshot '{}' everywhere: the snapshot trigger fills it.
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, status, forfeit_winner_team_id, ruleset_snapshot)
select format('16f00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '16a00000-0000-0000-0000-000000000001', '16c00000-0000-0000-0000-000000000001',
       '16d00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000002',
       s, case when s = 'forfeited' then '16d00000-0000-0000-0000-000000000002'::uuid end, '{}'::jsonb
from (values (1, 'scheduled'), (2, 'scheduled'), (3, 'scheduled'), (4, 'scheduled'), (5, 'in_progress'),
             (6, 'scheduled'), (7, 'scheduled'), (8, 'cancelled'), (9, 'postponed'), (10, 'in_progress'),
             (11, 'scheduled'), (12, 'forfeited'), (13, 'scheduled'), (14, 'in_progress'), (15, 'final'))
     as x(n, s);

-- P1 starts for T1 in the in-progress game GI; T2 has a two-man lineup in GS.
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  ('16f00000-0000-0000-0000-000000000010', '16d00000-0000-0000-0000-000000000001', 1,
   '16e00000-0000-0000-0000-000000000001', 'SS'),
  ('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002', 1,
   '16e00000-0000-0000-0000-000000000003', 'P'),
  ('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002', 2,
   '16e00000-0000-0000-0000-000000000004', 'C');

-- GF and GG are started with plain status updates in TRN. Since
-- 20261026000100 that needs start_game's checks to hold (games_start_guard:
-- a live game_start event and valid lineups), so they get both here, with
-- two extra players (P10 on T1, P11 on T2) that no other cell uses.
insert into public.players (id, league_id, first_name, last_name) values
  ('16e00000-0000-0000-0000-000000000010', '16a00000-0000-0000-0000-000000000001', 'P', '10'),
  ('16e00000-0000-0000-0000-000000000011', '16a00000-0000-0000-0000-000000000001', 'P', '11');
insert into public.roster_entries (team_id, season_id, player_id) values
  ('16d00000-0000-0000-0000-000000000001', '16c00000-0000-0000-0000-000000000001', '16e00000-0000-0000-0000-000000000010'),
  ('16d00000-0000-0000-0000-000000000002', '16c00000-0000-0000-0000-000000000001', '16e00000-0000-0000-0000-000000000011');
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select g.id, t.team_id, 1, t.player_id, 'P'
from (values ('16f00000-0000-0000-0000-000000000006'::uuid), ('16f00000-0000-0000-0000-000000000007'::uuid)) as g(id),
     (values ('16d00000-0000-0000-0000-000000000001'::uuid, '16e00000-0000-0000-0000-000000000010'::uuid),
             ('16d00000-0000-0000-0000-000000000002'::uuid, '16e00000-0000-0000-0000-000000000011'::uuid))
       as t(team_id, player_id);
insert into public.game_events (game_id, seq, event_type) values
  ('16f00000-0000-0000-0000-000000000006', 1, 'game_start'),
  ('16f00000-0000-0000-0000-000000000007', 1, 'game_start');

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

-- A team's starting lineup in a game, as "order:player-suffix:position" text.
create function pg_temp.lineup(p_game uuid, p_team uuid) returns text language sql as $$
  select coalesce(string_agg(format('%s:%s:%s', batting_order, right(player_id::text, 2), fielding_position),
                             ',' order by batting_order), '')
    from public.lineup_slots where game_id = p_game and team_id = p_team;
$$;

-- ============================================================
-- SCH. Schema and grants (as postgres).
-- ============================================================
select has_column('public', 'seasons', 'archived_at', 'SCH: seasons.archived_at exists');
select has_column('public', 'games', 'forfeit_winner_team_id', 'SCH: games.forfeit_winner_team_id exists');
select throws_ok(
  $$update public.seasons set archived_at = now() where id = '16c00000-0000-0000-0000-000000000001'$$,
  '23514', null, 'SCH: a season cannot be both current and archived');
select throws_ok(
  $$update public.games set status = 'paused' where id = '16f00000-0000-0000-0000-000000000001'$$,
  '23514', null, 'SCH: the status check still refuses unknown statuses');

select ok(
  has_function_privilege('authenticated', 'public.set_current_season(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.archive_season(uuid, boolean)', 'execute')
  and has_function_privilege('authenticated', 'public.transfer_player(uuid, uuid, uuid, text, text)', 'execute')
  and has_function_privilege('authenticated', 'public.save_lineup(uuid, uuid, jsonb, jsonb)', 'execute'),
  'SCH: the four RPCs are executable by authenticated');
select ok(
  not has_function_privilege('anon', 'public.set_current_season(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.archive_season(uuid, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.transfer_player(uuid, uuid, uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.save_lineup(uuid, uuid, jsonb, jsonb)', 'execute'),
  'SCH: none of the four RPCs is executable by anon');
select ok(
  not has_function_privilege('authenticated', 'public.games_snapshot_ruleset()', 'execute')
  and not has_function_privilege('authenticated', 'public.archived_season_guard()', 'execute')
  and not has_function_privilege('authenticated', 'public.games_update_guard()', 'execute'),
  'SCH: the trigger functions are not executable by authenticated');
select is(
  (select count(*)::int from pg_proc p
    where p.oid in (to_regprocedure('public.set_current_season(uuid)'),
                    to_regprocedure('public.archive_season(uuid, boolean)'),
                    to_regprocedure('public.transfer_player(uuid, uuid, uuid, text, text)'),
                    to_regprocedure('public.save_lineup(uuid, uuid, jsonb, jsonb)'),
                    to_regprocedure('public.games_snapshot_ruleset()'),
                    to_regprocedure('public.archived_season_guard()'))
      and p.proconfig @> array['search_path=public, pg_temp']),
  6, 'SCH: every new function pins search_path');

-- ============================================================
-- SNP. Ruleset snapshot on insert.
-- ============================================================
select is((select ruleset_snapshot ->> 'regulation_innings' from public.games
            where id = '16f00000-0000-0000-0000-000000000001'), '7',
  'SNP: a game inserted with {} gets the league ruleset''s values');
select is((select ruleset_snapshot ->> 'id' from public.games
            where id = '16f00000-0000-0000-0000-000000000001'), '16b00000-0000-0000-0000-000000000001',
  'SNP: the snapshot is of the league''s current ruleset');

set local role authenticated;
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}';
insert into public.games (id, league_id, season_id, home_team_id, away_team_id) values
  ('16f00000-0000-0000-0000-000000000020', '16a00000-0000-0000-0000-000000000001',
   '16c00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000001',
   '16d00000-0000-0000-0000-000000000002');
select is((select ruleset_snapshot ->> 'regulation_innings' from public.games
            where id = '16f00000-0000-0000-0000-000000000020'), '7',
  'SNP comm: a game inserted with no snapshot at all gets the league ruleset''s values');
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot) values
  ('16f00000-0000-0000-0000-000000000021', '16a00000-0000-0000-0000-000000000001',
   '16c00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000001',
   '16d00000-0000-0000-0000-000000000002', '{"regulation_innings": 5}');
select is((select ruleset_snapshot from public.games where id = '16f00000-0000-0000-0000-000000000021'),
  '{"regulation_innings": 5}'::jsonb, 'SNP comm: an explicit non-empty snapshot is kept as given');

update public.rulesets set regulation_innings = 9 where id = '16b00000-0000-0000-0000-000000000001';
select is((select ruleset_snapshot ->> 'regulation_innings' from public.games
            where id = '16f00000-0000-0000-0000-000000000001'), '7',
  'SNP comm: editing the ruleset afterwards leaves an existing game''s snapshot unchanged');
select is((select ruleset_snapshot ->> 'regulation_innings' from public.games
            where id = '16f00000-0000-0000-0000-000000000020'), '7',
  'SNP comm: ...including a game created by the app with no snapshot');
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot) values
  ('16f00000-0000-0000-0000-000000000022', '16a00000-0000-0000-0000-000000000001',
   '16c00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000001',
   '16d00000-0000-0000-0000-000000000002', '{}');
select is((select ruleset_snapshot ->> 'regulation_innings' from public.games
            where id = '16f00000-0000-0000-0000-000000000022'), '9',
  'SNP comm: a game created after the edit gets the new rules');
reset role;

-- A league with no ruleset keeps the empty snapshot (the column stays not null).
insert into public.games (id, league_id, season_id, home_team_id, away_team_id) values
  ('16f00000-0000-0000-0000-000000000029', '16a00000-0000-0000-0000-000000000002',
   '16c00000-0000-0000-0000-000000000009', '16d00000-0000-0000-0000-000000000009',
   '16d00000-0000-0000-0000-00000000000a');
select is((select ruleset_snapshot from public.games where id = '16f00000-0000-0000-0000-000000000029'),
  '{}'::jsonb, 'SNP: a league with no ruleset keeps an empty snapshot');

-- ============================================================
-- CUR. set_current_season.
-- ============================================================
set local role authenticated;

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000002')$$,
  '42501', null, 'CUR mgr: a manager cannot change the current season');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000002')$$,
  '42501', null, 'CUR tadmin: a team admin cannot change the current season');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000002')$$,
  '42501', null, 'CUR lview: a viewer cannot change the current season');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000002')$$,
  '42501', null, 'CUR other: a member of another league cannot change the current season');

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000002')$$,
  'CUR comm: a commissioner makes S2 current');
select is((select string_agg(name, ',' order by name) from public.seasons
            where league_id = '16a00000-0000-0000-0000-000000000001' and is_current), 'S2',
  'CUR comm: S2 is now the only current season (S1 was unset)');

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000001')$$,
  'CUR ladmin: a league admin makes S1 current again');

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000001')$$,
  'CUR super: a super admin may call it (re-making the current season current is a no-op)');

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000003')$$,
  '55000', null, 'CUR comm: an archived season cannot be made current');
select throws_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000004')$$,
  '55000', null, 'CUR comm: a soft-deleted season cannot be made current');
select throws_ok($$select public.set_current_season('16c00000-0000-0000-0000-0000000000ff')$$,
  '42501', null, 'CUR comm: an unknown season is refused like a foreign one');
select throws_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000009')$$,
  '42501', null, 'CUR comm: a season of another league is refused');

reset role;
select is((select string_agg(name, ',' order by name) from public.seasons
            where league_id = '16a00000-0000-0000-0000-000000000001' and is_current), 'S1',
  'CUR: afterwards L1 has exactly one current season, S1');
select is((select string_agg(name, ',' order by name) from public.seasons
            where league_id = '16a00000-0000-0000-0000-000000000002' and is_current), 'SX',
  'CUR: L2''s current season is untouched');

-- ============================================================
-- ARC. archive_season and archived_season_guard.
-- ============================================================
set local role authenticated;

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000002', true)$$,
  '42501', null, 'ARC mgr: a manager cannot archive a season');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000002', true)$$,
  '42501', null, 'ARC tadmin: a team admin cannot archive a season');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000002', true)$$,
  '42501', null, 'ARC lview: a viewer cannot archive a season');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000002', true)$$,
  '42501', null, 'ARC other: a member of another league cannot archive a season');

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000001', true)$$,
  '55000', 'the current season cannot be archived; make another season current first', 'ARC comm: the current season cannot be archived');
select throws_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000002', null)$$,
  '22023', null, 'ARC comm: p_archived must be true or false');
select lives_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000002', true)$$,
  'ARC comm: a commissioner archives S2');
select isnt((select archived_at from public.seasons where id = '16c00000-0000-0000-0000-000000000002'), null,
  'ARC comm: S2 is archived');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000002', false)$$,
  'ARC ladmin: a league admin unarchives S2');
select is((select archived_at from public.seasons where id = '16c00000-0000-0000-0000-000000000002'), null,
  'ARC ladmin: S2 is no longer archived');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000002', true)$$,
  'ARC super: a super admin archives S2 again');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.set_current_season('16c00000-0000-0000-0000-000000000002')$$,
  '55000', null, 'ARC comm: the re-archived S2 cannot be made current');

-- The guard: nothing new goes into an archived season, even for a commissioner.
select throws_ok(
  $$insert into public.games (league_id, season_id, home_team_id, away_team_id)
    values ('16a00000-0000-0000-0000-000000000001', '16c00000-0000-0000-0000-000000000003',
            '16d00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000002')$$,
  '55000', null, 'ARC comm: a game cannot be added to an archived season');
select throws_ok(
  $$insert into public.roster_entries (team_id, season_id, player_id)
    values ('16d00000-0000-0000-0000-000000000001', '16c00000-0000-0000-0000-000000000003',
            '16e00000-0000-0000-0000-000000000002')$$,
  '55000', null, 'ARC comm: a roster entry cannot be added to an archived season');
select throws_ok(
  $$update public.games set season_id = '16c00000-0000-0000-0000-000000000003'
     where id = '16f00000-0000-0000-0000-000000000001'$$,
  '55000', null, 'ARC comm: a game cannot be moved into an archived season');
select throws_ok(
  $$update public.roster_entries set season_id = '16c00000-0000-0000-0000-000000000003'
     where id = '16900000-0000-0000-0000-000000000001'$$,
  '55000', null, 'ARC comm: a roster entry cannot be moved into an archived season');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000005","role":"authenticated"}';
-- The guard fires before roster_entries_no_poach (triggers fire by name), so
-- the manager gets the archived-season error rather than the current-season one.
select throws_ok(
  $$insert into public.roster_entries (team_id, season_id, player_id)
    values ('16d00000-0000-0000-0000-000000000001', '16c00000-0000-0000-0000-000000000003',
            '16e00000-0000-0000-0000-000000000002')$$,
  '55000', null, 'ARC mgr: a manager cannot add a roster entry to an archived season');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}';

-- Unarchive first, then it works.
select lives_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000003', false)$$,
  'ARC comm: unarchive S3');
select lives_ok(
  $$insert into public.roster_entries (team_id, season_id, player_id)
    values ('16d00000-0000-0000-0000-000000000001', '16c00000-0000-0000-0000-000000000003',
            '16e00000-0000-0000-0000-000000000002')$$,
  'ARC comm: once unarchived, S3 accepts a roster entry');
select lives_ok($$select public.archive_season('16c00000-0000-0000-0000-000000000003', true)$$,
  'ARC comm: re-archive S3');
-- Edits that leave season_id alone still work in an archived season.
select is(pg_temp.n_rows($$update public.roster_entries set jersey_number = '44'
                            where season_id = '16c00000-0000-0000-0000-000000000003'$$), 1,
  'ARC comm: an existing entry in an archived season can still be edited');

reset role;
select throws_ok(
  $$insert into public.roster_entries (team_id, season_id, player_id)
    values ('16d00000-0000-0000-0000-000000000002', '16c00000-0000-0000-0000-000000000003',
            '16e00000-0000-0000-0000-000000000003')$$,
  '55000', null, 'ARC postgres: the guard applies to the service role too');

-- ============================================================
-- TRN. Status transitions.
-- ============================================================
set local role authenticated;

-- Staff: every row of the table.
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'postponed' where id = '16f00000-0000-0000-0000-000000000001'$$), 1,
  'TRN comm: scheduled -> postponed');
select is(pg_temp.n_rows($$update public.games set status = 'scheduled' where id = '16f00000-0000-0000-0000-000000000001'$$), 1,
  'TRN comm: postponed -> scheduled (reschedule)');
select is(pg_temp.n_rows($$update public.games set status = 'postponed' where id = '16f00000-0000-0000-0000-000000000003'$$), 1,
  'TRN comm: scheduled -> postponed (GC)');
select is(pg_temp.n_rows($$update public.games set status = 'cancelled' where id = '16f00000-0000-0000-0000-000000000003'$$), 1,
  'TRN comm: postponed -> cancelled');
select is(pg_temp.n_rows($$update public.games set status = 'cancelled' where id = '16f00000-0000-0000-0000-000000000002'$$), 1,
  'TRN comm: scheduled -> cancelled');
select is(pg_temp.n_rows($$update public.games set status = 'scheduled' where id = '16f00000-0000-0000-0000-000000000002'$$), 1,
  'TRN comm: cancelled -> scheduled (restore)');
select is(pg_temp.n_rows($$update public.games set status = 'forfeited', forfeit_winner_team_id = '16d00000-0000-0000-0000-000000000001'
                            where id = '16f00000-0000-0000-0000-000000000004'$$), 1,
  'TRN comm: scheduled -> forfeited, naming the home team as winner');
select is(pg_temp.n_rows($$update public.games set status = 'suspended' where id = '16f00000-0000-0000-0000-000000000005'$$), 1,
  'TRN comm: in_progress -> suspended');
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '16f00000-0000-0000-0000-000000000005'$$), 1,
  'TRN comm: suspended -> in_progress (resume)');
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '16f00000-0000-0000-0000-000000000006'$$), 1,
  'TRN comm: scheduled -> in_progress');
select is(pg_temp.n_rows($$update public.games set status = 'final' where id = '16f00000-0000-0000-0000-000000000006'$$), 1,
  'TRN comm: in_progress -> final');

-- Staff: disallowed moves are 23514.
select throws_ok($$update public.games set status = 'scheduled' where id = '16f00000-0000-0000-0000-000000000006'$$,
  '23514', null, 'TRN comm: final -> scheduled is refused');
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '16f00000-0000-0000-0000-000000000006'$$), 1,
  'TRN comm: final -> in_progress (staff reopen a game ended by mistake)');
select is(pg_temp.n_rows($$update public.games set status = 'final' where id = '16f00000-0000-0000-0000-000000000006'$$), 1,
  'TRN comm: ...and end it again');
select throws_ok($$update public.games set status = 'in_progress' where id = '16f00000-0000-0000-0000-000000000004'$$,
  '23514', null, 'TRN comm: forfeited -> in_progress is refused');
select throws_ok($$update public.games set status = 'scheduled', forfeit_winner_team_id = null where id = '16f00000-0000-0000-0000-000000000004'$$,
  '23514', null, 'TRN comm: forfeited -> scheduled is refused');
select throws_ok($$update public.games set status = 'in_progress' where id = '16f00000-0000-0000-0000-000000000008'$$,
  '23514', null, 'TRN comm: cancelled -> in_progress is refused');
select throws_ok($$update public.games set status = 'postponed' where id = '16f00000-0000-0000-0000-000000000008'$$,
  '23514', null, 'TRN comm: cancelled -> postponed is refused');
select throws_ok($$update public.games set status = 'in_progress' where id = '16f00000-0000-0000-0000-000000000009'$$,
  '23514', null, 'TRN comm: postponed -> in_progress is refused');
select throws_ok($$update public.games set status = 'final' where id = '16f00000-0000-0000-0000-000000000013'$$,
  '23514', null, 'TRN comm: scheduled -> final is refused');
select throws_ok($$update public.games set status = 'suspended' where id = '16f00000-0000-0000-0000-000000000013'$$,
  '23514', null, 'TRN comm: scheduled -> suspended is refused');
select throws_ok($$update public.games set status = 'scheduled' where id = '16f00000-0000-0000-0000-000000000005'$$,
  '23514', null, 'TRN comm: in_progress -> scheduled is refused');
select throws_ok($$update public.games set status = 'postponed' where id = '16f00000-0000-0000-0000-000000000005'$$,
  '23514', null, 'TRN comm: in_progress -> postponed is refused');
-- Staff may still edit a finished game's other columns.
select is(pg_temp.n_rows($$update public.games set venue = 'Field 2' where id = '16f00000-0000-0000-0000-000000000006'$$), 1,
  'TRN comm: a final game''s venue can still be corrected (status unchanged)');

-- Non-staff scorer (T1 is the scorer team): the old limits, unchanged.
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '16f00000-0000-0000-0000-000000000007'$$), 1,
  'TRN tadmin: the scorer starts a game (scheduled -> in_progress)');
select is(pg_temp.n_rows($$update public.games set status = 'final' where id = '16f00000-0000-0000-0000-000000000007'$$), 1,
  'TRN tadmin: the scorer ends a game (in_progress -> final)');
select throws_ok($$update public.games set status = 'postponed' where id = '16f00000-0000-0000-0000-000000000013'$$,
  '42501', null, 'TRN tadmin: a scorer cannot postpone');
select throws_ok($$update public.games set status = 'suspended' where id = '16f00000-0000-0000-0000-000000000014'$$,
  '42501', null, 'TRN tadmin: a scorer cannot suspend');
select throws_ok($$update public.games set status = 'scheduled' where id = '16f00000-0000-0000-0000-000000000009'$$,
  '42501', null, 'TRN tadmin: a scorer cannot reschedule a postponed game');
select throws_ok($$update public.games set status = 'scheduled' where id = '16f00000-0000-0000-0000-000000000008'$$,
  '42501', null, 'TRN tadmin: a scorer cannot restore a cancelled game');
select throws_ok($$update public.games set status = 'scheduled' where id = '16f00000-0000-0000-0000-000000000007'$$,
  '42501', null, 'TRN tadmin: a scorer cannot move a final game back to scheduled');
select throws_ok($$update public.games set status = 'in_progress' where id = '16f00000-0000-0000-0000-000000000007'$$,
  '42501', null, 'TRN tadmin: a scorer cannot reopen a final game (staff only)');
select throws_ok($$update public.games set venue = 'Elsewhere' where id = '16f00000-0000-0000-0000-000000000013'$$,
  '42501', null, 'TRN tadmin: a scorer still cannot change the schedule');

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$update public.games set status = 'cancelled' where id = '16f00000-0000-0000-0000-000000000013'$$,
  '42501', null, 'TRN mgr: a manager of the scorer team cannot cancel');
select throws_ok($$update public.games set status = 'forfeited', forfeit_winner_team_id = '16d00000-0000-0000-0000-000000000001'
                    where id = '16f00000-0000-0000-0000-000000000013'$$,
  '42501', null, 'TRN mgr: a manager of the scorer team cannot forfeit');

-- Not the scorer, viewer, other league: the row is not updatable at all.
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'postponed' where id = '16f00000-0000-0000-0000-000000000013'$$), 0,
  'TRN awayadm: the away team admin (not the scorer) cannot change the status');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'postponed' where id = '16f00000-0000-0000-0000-000000000013'$$), 0,
  'TRN lview: a viewer cannot change the status');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'postponed' where id = '16f00000-0000-0000-0000-000000000013'$$), 0,
  'TRN other: a member of another league cannot change the status');

-- League admin and super admin follow the staff table.
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'suspended' where id = '16f00000-0000-0000-0000-000000000014'$$), 1,
  'TRN ladmin: in_progress -> suspended');
select throws_ok($$update public.games set status = 'final' where id = '16f00000-0000-0000-0000-000000000014'$$,
  '23514', null, 'TRN ladmin: suspended -> final is refused');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$update public.games set status = 'scheduled' where id = '16f00000-0000-0000-0000-000000000015'$$,
  '23514', null, 'TRN super: final -> scheduled is refused for a super admin too');

reset role;
select is(
  (select string_agg(right(id::text, 2) || '=' || status, ',' order by id) from public.games
    where id::text between '16f00000-0000-0000-0000-000000000001' and '16f00000-0000-0000-0000-000000000015'),
  '01=scheduled,02=scheduled,03=cancelled,04=forfeited,05=in_progress,06=final,07=final,08=cancelled,'
  '09=postponed,10=in_progress,11=scheduled,12=forfeited,13=scheduled,14=suspended,15=final',
  'TRN: every game ends in the expected status');
select is((select forfeit_winner_team_id from public.games where id = '16f00000-0000-0000-0000-000000000004'),
  '16d00000-0000-0000-0000-000000000001'::uuid, 'TRN: the forfeit winner was stored');
-- The service role (no auth.uid()) is not bound by the table.
set local request.jwt.claims = '';
select lives_ok($$update public.games set status = 'scheduled' where id = '16f00000-0000-0000-0000-000000000015'$$,
  'TRN postgres: the service role may make any change');

-- ============================================================
-- LCK. Postponed, cancelled and forfeited games are locked.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values ('16f00000-0000-0000-0000-000000000009', '16d00000-0000-0000-0000-000000000001', 1,
            '16e00000-0000-0000-0000-000000000002', 'P')$$,
  '42501', null, 'LCK comm: no lineup slots for a postponed game');
select throws_ok(
  $$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values ('16f00000-0000-0000-0000-000000000008', '16d00000-0000-0000-0000-000000000001', 1,
            '16e00000-0000-0000-0000-000000000002', 'P')$$,
  '42501', null, 'LCK comm: no lineup slots for a cancelled game');
select throws_ok(
  $$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values ('16f00000-0000-0000-0000-000000000012', '16d00000-0000-0000-0000-000000000001', 1,
            '16e00000-0000-0000-0000-000000000002', 'P')$$,
  '42501', null, 'LCK comm: no lineup slots for a forfeited game');
select throws_ok($$select public.start_game('16f00000-0000-0000-0000-000000000009')$$,
  '55000', null, 'LCK comm: a postponed game cannot be started');
select throws_ok($$select public.start_game('16f00000-0000-0000-0000-000000000008')$$,
  '55000', null, 'LCK comm: a cancelled game cannot be started');

-- ============================================================
-- FFT. Forfeits.
-- ============================================================
select throws_ok($$update public.games set status = 'forfeited' where id = '16f00000-0000-0000-0000-000000000013'$$,
  '23514', null, 'FFT comm: a forfeit without a winner is refused');
select throws_ok($$update public.games set status = 'forfeited', forfeit_winner_team_id = '16d00000-0000-0000-0000-000000000003'
                    where id = '16f00000-0000-0000-0000-000000000013'$$,
  '23514', null, 'FFT comm: a forfeit winner who is neither team is refused');
select throws_ok($$update public.games set forfeit_winner_team_id = '16d00000-0000-0000-0000-000000000001'
                    where id = '16f00000-0000-0000-0000-000000000013'$$,
  '23514', null, 'FFT comm: a game that is not forfeited cannot have a winner');
reset role;
select throws_ok(
  $$insert into public.games (league_id, season_id, home_team_id, away_team_id, status)
    values ('16a00000-0000-0000-0000-000000000001', '16c00000-0000-0000-0000-000000000001',
            '16d00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000002', 'forfeited')$$,
  '23514', null, 'FFT postgres: the rule is a CHECK, so it binds the service role too');

-- ============================================================
-- XFR. transfer_player.
-- ============================================================
create temp table xfr_result (n int primary key, id uuid);
grant all on xfr_result to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000002',
                                                '16c00000-0000-0000-0000-000000000001')$$,
  '42501', 'only league staff may transfer players', 'XFR mgr: a manager cannot transfer');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000002',
                                                '16c00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'XFR tadmin: a team admin cannot transfer');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000002',
                                                '16c00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'XFR lview: a viewer cannot transfer');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000002',
                                                '16c00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'XFR other: a member of another league cannot transfer into L1');
select throws_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000009',
                                                '16c00000-0000-0000-0000-000000000009')$$,
  '22023', null, 'XFR other: nor pull an L1 player onto an L2 team');

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$insert into xfr_result
                  select 1, public.transfer_player('16e00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000002',
                                                   '16c00000-0000-0000-0000-000000000001')$$,
  'XFR comm: a commissioner transfers P1 from T1 to T2');
select is((select active from public.roster_entries where id = '16900000-0000-0000-0000-000000000001'), false,
  'XFR comm: the old T1 entry is inactive');
select is((select format('%s|%s|%s|%s', r.team_id, r.active, r.jersey_number, r.primary_position)
             from public.roster_entries r join xfr_result x on x.id = r.id and x.n = 1),
  '16d00000-0000-0000-0000-000000000002|t|7|SS',
  'XFR comm: the returned entry is active on T2 with the old jersey and position');
select is((select count(*)::int from public.roster_entries
            where player_id = '16e00000-0000-0000-0000-000000000001'
              and season_id = '16c00000-0000-0000-0000-000000000001'
              and deleted_at is null and active), 1,
  'XFR comm: P1 is active on exactly one team this season');
select throws_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000002',
                                                '16c00000-0000-0000-0000-000000000001')$$,
  '22023', 'player 16e00000-0000-0000-0000-000000000001 is already active on that team',
  'XFR comm: transferring to the team the player is already on is refused (message pinned: transferErrorMessage matches it)');
select throws_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000003', '16d00000-0000-0000-0000-000000000002',
                                                '16c00000-0000-0000-0000-000000000003')$$,
  '55000', 'season 16c00000-0000-0000-0000-000000000003 is archived or deleted',
  'XFR comm: no transfer into an archived season (message pinned)');
select throws_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000003', '16d00000-0000-0000-0000-000000000002',
                                                '16c00000-0000-0000-0000-000000000009')$$,
  '22023', 'season 16c00000-0000-0000-0000-000000000009 is not in this league',
  'XFR comm: the season must be in the team''s league (message pinned: transferErrorMessage matches it)');
select throws_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000007', '16d00000-0000-0000-0000-000000000002',
                                                '16c00000-0000-0000-0000-000000000001')$$,
  '22023', 'player 16e00000-0000-0000-0000-000000000007 is not a live player of this league',
  'XFR comm: a soft-deleted player cannot be transferred (message pinned: transferErrorMessage matches it)');
select throws_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000003', '16d00000-0000-0000-0000-000000000004',
                                                '16c00000-0000-0000-0000-000000000001')$$,
  '22023', 'team 16d00000-0000-0000-0000-000000000004 is deleted',
  'XFR comm: no transfer to a soft-deleted team (message pinned: transferErrorMessage matches it)');
select is(pg_temp.lineup('16f00000-0000-0000-0000-000000000010', '16d00000-0000-0000-0000-000000000001'), '1:01:SS',
  'XFR comm: the in-progress game that started with P1 for T1 is unchanged');

-- Back again, by a league admin, with a new number: the old entry is reactivated.
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$insert into xfr_result
                  select 2, public.transfer_player('16e00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000001',
                                                   '16c00000-0000-0000-0000-000000000001', '99')$$,
  'XFR ladmin: a league admin transfers P1 back to T1 with jersey 99');
select is((select id from xfr_result where n = 2), '16900000-0000-0000-0000-000000000001'::uuid,
  'XFR ladmin: the original T1 entry is reactivated, not duplicated');
select is((select format('%s|%s|%s', r.active, r.jersey_number, r.primary_position)
             from public.roster_entries r where r.id = '16900000-0000-0000-0000-000000000001'),
  't|99|SS', 'XFR ladmin: it is active with the new jersey and the old position');
select is((select r.active from public.roster_entries r join xfr_result x on x.id = r.id and x.n = 1), false,
  'XFR ladmin: the T2 entry is now inactive');

-- Blank jersey and position count as not given: both fall back to the old entry.
select lives_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000001', '16d00000-0000-0000-0000-000000000003',
                                               '16c00000-0000-0000-0000-000000000001', '  ', '  ')$$,
  'XFR ladmin: a transfer with a blank jersey and position succeeds');
select is((select format('%s|%s|%s', r.active, r.jersey_number, r.primary_position)
             from public.roster_entries r
            where r.player_id = '16e00000-0000-0000-0000-000000000001' and r.team_id = '16d00000-0000-0000-0000-000000000003'),
  't|99|SS', 'XFR ladmin: the T3 entry keeps the old entry''s jersey and position');

-- A player with no current team: the transfer simply rosters him.
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.transfer_player('16e00000-0000-0000-0000-000000000006', '16d00000-0000-0000-0000-000000000003',
                                               '16c00000-0000-0000-0000-000000000001', null, 'CF')$$,
  'XFR super: a super admin rosters an unrostered player on T3');
select is((select format('%s|%s|%s', r.active, coalesce(r.jersey_number, '-'), r.primary_position)
             from public.roster_entries r
            where r.player_id = '16e00000-0000-0000-0000-000000000006' and r.team_id = '16d00000-0000-0000-0000-000000000003'),
  't|-|CF', 'XFR super: P6 is active on T3 with the given position');

-- ============================================================
-- SAV. save_lineup (GS: T1 home and scorer, T2 away).
-- ============================================================
-- save_lineup takes only players active on the team in the game's season
-- (20261025000900): as postgres, T1 gets P1 (active again; he is also on T3
-- after XFR) and P2, and T2 gets P3 to P6 (P6 is also on T3).
reset role;
reset request.jwt.claims;
update public.roster_entries set active = true where id = '16900000-0000-0000-0000-000000000001';
insert into public.roster_entries (team_id, season_id, player_id)
select x.t, '16c00000-0000-0000-0000-000000000001',
       format('16e00000-0000-0000-0000-0000000000%s', lpad(x.n::text, 2, '0'))::uuid
  from (values ('16d00000-0000-0000-0000-000000000001'::uuid, 2), ('16d00000-0000-0000-0000-000000000002'::uuid, 3),
               ('16d00000-0000-0000-0000-000000000002'::uuid, 4), ('16d00000-0000-0000-0000-000000000002'::uuid, 5),
               ('16d00000-0000-0000-0000-000000000002'::uuid, 6)) as x(t, n);
set local role authenticated;

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000004","fielding_position":"C"},
       {"batting_order":2,"player_id":"16e00000-0000-0000-0000-000000000005","fielding_position":"P"},
       {"batting_order":3,"player_id":"16e00000-0000-0000-0000-000000000006","fielding_position":"SS"}]')$$,
  'SAV awayadm: the away team admin replaces the away lineup');
select is(pg_temp.lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002'),
  '1:04:C,2:05:P,3:06:SS', 'SAV awayadm: the away lineup is exactly the new one');
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000001',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000002","fielding_position":"P"}]')$$,
  '42501', null, 'SAV awayadm: the home lineup is not theirs when home is the scorer');
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000004","fielding_position":"C"},
       {"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000005","fielding_position":"P"}]')$$,
  '22023', null, 'SAV awayadm: duplicate batting orders are refused');
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000004","fielding_position":"C"},
       {"batting_order":2,"player_id":"16e00000-0000-0000-0000-000000000004","fielding_position":"P"}]')$$,
  '22023', null, 'SAV awayadm: duplicate players are refused');
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002',
     '{"batting_order":1}')$$,
  '22023', null, 'SAV awayadm: a JSON object instead of an array is refused');
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":1,"fielding_position":"C"}]')$$,
  '22023', null, 'SAV awayadm: a slot without a player is refused');
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":1,"player_id":"not-a-uuid","fielding_position":"C"}]')$$,
  '22023', null, 'SAV awayadm: a malformed player id is refused');
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":0,"player_id":"16e00000-0000-0000-0000-000000000004","fielding_position":"C"}]')$$,
  '22023', null, 'SAV awayadm: batting order 0 is refused');
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000004","fielding_position":"XX"}]')$$,
  '22023', null, 'SAV awayadm: an unknown position is refused');
-- A player from another league is on none of this league's rosters, so the
-- roster check (20261025000900) refuses him before anything is written.
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000003","fielding_position":"P"},
       {"batting_order":2,"player_id":"16e00000-0000-0000-0000-000000000009","fielding_position":"C"}]')$$,
  '22023', 'player 16e00000-0000-0000-0000-000000000009 is not active on this team''s roster in the game''s season',
  'SAV awayadm: a player from another league is refused (not on the team''s roster)');
select is(pg_temp.lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002'),
  '1:04:C,2:05:P,3:06:SS', 'SAV awayadm: after every failure the previous lineup is intact');
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000009', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000004","fielding_position":"C"}]')$$,
  '55000', null, 'SAV awayadm: a postponed game''s lineup is refused');
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000010', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000004","fielding_position":"C"}]')$$,
  '55000', null, 'SAV awayadm: an in-progress game''s lineup is refused');

-- Each team edits only its own lineup (20261025000900): the scorer team's
-- staff may not touch the other one.
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000003","fielding_position":"P"}]')$$,
  '42501', null, 'SAV tadmin: the home scorer''s team admin may not replace the away lineup');
select is(pg_temp.lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000002'),
  '1:04:C,2:05:P,3:06:SS', 'SAV tadmin: the away lineup is unchanged');

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000001',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000001","fielding_position":"SS"},
       {"batting_order":2,"player_id":"16e00000-0000-0000-0000-000000000002","fielding_position":"P"}]')$$,
  'SAV mgr: the home manager saves the home lineup');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000001',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000002","fielding_position":"P"}]')$$,
  'SAV ladmin: a league admin saves the home lineup');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000001',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000001","fielding_position":"P"}]')$$,
  'SAV super: a super admin saves the home lineup');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000003',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000006","fielding_position":"P"}]')$$,
  '42501', null, 'SAV comm: nobody edits a lineup for a team that is not in the game (private.can_edit_lineup)');
select lives_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000001', '[]')$$,
  'SAV comm: an empty array clears the lineup');
select is(pg_temp.lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000001'), '',
  'SAV comm: the home lineup is empty');

set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000001',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000001","fielding_position":"P"}]')$$,
  '42501', null, 'SAV lview: a viewer cannot save a lineup');
set local request.jwt.claims = '{"sub":"16000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok(
  $$select public.save_lineup('16f00000-0000-0000-0000-000000000011', '16d00000-0000-0000-0000-000000000001',
     '[{"batting_order":1,"player_id":"16e00000-0000-0000-0000-000000000001","fielding_position":"P"}]')$$,
  '42501', null, 'SAV other: a member of another league cannot save a lineup');

reset role;
select * from finish();
rollback;
