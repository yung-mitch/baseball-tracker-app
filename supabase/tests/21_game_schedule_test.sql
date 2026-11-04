-- ============================================================
-- Phase 3 Task 8 (20261025000700_game_venue_check.sql): the venue check, and
-- who may schedule and edit games (the writes the app's schedule screen and
-- status actions make).
--
--   SCH  games_venue_length exists and is validated.
--   VEN  venue null or 1..80 characters after trimming (23514); '' and a
--        blank venue are refused (the app stores a blank as null).
--   INS  League staff (league admin, commissioner, super admin) insert a
--        scheduled game with no snapshot; the DB fills the snapshot and the
--        scorer team. The venue check applies to inserts too.
--   UPD  League staff edit the time and venue, reschedule a postponed game
--        (status and time in one update), restore a cancelled one, forfeit
--        with a winner, and correct a final game's venue (no status change).
--   MOV  A move outside the transition table is refused with the exact text
--        the app matches ("a game cannot move from …").
--   REF  A manager, a team admin (both of the scorer team, so RLS lets them
--        update and games_update_guard refuses: 42501), a viewer and a member
--        of another league (0 rows) change nothing; none of them may insert
--        a game (42501).
--
-- Personas (21000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 super    profiles.is_super_admin, no memberships
--   02 comm     L1 commissioner
--   03 ladmin   L1 league_admin
--   04 lview    L1 viewer
--   05 mgr      T1 manager (T1 is home, so it scores G1)
--   06 tadmin   T1 team_admin
--   07 other    L2 commissioner only
--
-- L1 (21a...01): season CUR (21b...01, current); teams T1 (21d...01),
-- T2 (21d...02). L2 (21a...02). Game G1 (21e...01): T1 v T2, scheduled.
-- ============================================================

begin;
select plan(45);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('21000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('schedule-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 7) as n;

update public.profiles set is_super_admin = true
 where id = '21000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name) values
  ('21a00000-0000-0000-0000-000000000001', 'Schedule One'),
  ('21a00000-0000-0000-0000-000000000002', 'Schedule Two');

insert into public.seasons (id, league_id, name, is_current) values
  ('21b00000-0000-0000-0000-000000000001', '21a00000-0000-0000-0000-000000000001', 'Current', true);

insert into public.teams (id, league_id, name) values
  ('21d00000-0000-0000-0000-000000000001', '21a00000-0000-0000-0000-000000000001', 'T1'),
  ('21d00000-0000-0000-0000-000000000002', '21a00000-0000-0000-0000-000000000001', 'T2');

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at, venue) values
  ('21e00000-0000-0000-0000-000000000001', '21a00000-0000-0000-0000-000000000001',
   '21b00000-0000-0000-0000-000000000001', '21d00000-0000-0000-0000-000000000001',
   '21d00000-0000-0000-0000-000000000002', '2026-03-09T00:00:00Z', 'Memorial Field');

insert into public.league_memberships (league_id, user_id, role) values
  ('21a00000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000002', 'owner'),
  ('21a00000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000003', 'owner'),
  ('21a00000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000004', 'viewer'),
  ('21a00000-0000-0000-0000-000000000002', '21000000-0000-0000-0000-000000000007', 'owner');

-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('21d00000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000005', 'manager'),
  ('21d00000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000006', 'team_admin')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;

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
grant execute on function pg_temp.n_rows(text) to authenticated;

-- Updates game 21e...p_n with p_set (a SET list) as the caller.
create function pg_temp.set_game(p_n int, p_set text) returns int language plpgsql as $$
begin
  return pg_temp.n_rows(format(
    'update public.games set %s where id = %L', p_set,
    format('21e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))));
end;
$$;
grant execute on function pg_temp.set_game(int, text) to authenticated;

-- Inserts game 21e...p_n into L1 (T1 v T2, current season) as the app does:
-- status scheduled, no snapshot, no scorer team.
create function pg_temp.add_game(p_n int, p_venue text) returns void language plpgsql as $$
begin
  insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at, venue, status)
  values (format('21e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid,
          '21a00000-0000-0000-0000-000000000001', '21b00000-0000-0000-0000-000000000001',
          '21d00000-0000-0000-0000-000000000001', '21d00000-0000-0000-0000-000000000002',
          '2026-11-02T01:00:00Z', p_venue, 'scheduled');
end;
$$;
grant execute on function pg_temp.add_game(int, text) to authenticated;

-- A game's status, venue and time, compactly (read as postgres).
create function pg_temp.game(p_n int) returns text language sql security definer as $$
  select format('%s|%s|%s', status, coalesce(venue, '-'), to_char(scheduled_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI'))
    from public.games
   where id = format('21e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
grant execute on function pg_temp.game(int) to authenticated;

-- ============================================================
-- SCH (as postgres)
-- ============================================================
select ok(
  exists (select 1 from pg_constraint
           where conrelid = 'public.games'::regclass and conname = 'games_venue_length' and convalidated),
  'SCH: games has the validated venue CHECK');

-- ============================================================
-- VEN as a league admin (RLS and the guard allow the update, so only the CHECK refuses)
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"21000000-0000-0000-0000-000000000003","role":"authenticated"}';

select throws_ok($$select pg_temp.set_game(1, $s$venue = ''$s$)$$,
  '23514', 'new row for relation "games" violates check constraint "games_venue_length"',
  'VEN: an empty venue is refused, naming the constraint');
select throws_ok($$select pg_temp.set_game(1, $s$venue = E' \t\n '$s$)$$,
  '23514', null, 'VEN: a venue of spaces, tabs and line breaks is refused');
select throws_ok($$select pg_temp.set_game(1, format('venue = %L', repeat('v', 81)))$$,
  '23514', null, 'VEN: an 81-character venue is refused');
select is(pg_temp.set_game(1, format('venue = %L', repeat('v', 80))), 1, 'VEN: an 80-character venue is allowed');
select is(pg_temp.set_game(1, format('venue = %L', '  ' || repeat('w', 80) || '  ')), 1,
  'VEN: the venue length is counted after trimming');
select is(pg_temp.set_game(1, 'venue = null'), 1, 'VEN: no venue is allowed');
select is(pg_temp.set_game(1, $s$venue = 'Memorial Field'$s$), 1, 'VEN: a seed venue is allowed');

-- ============================================================
-- INS: league staff schedule games; the venue check applies
-- ============================================================
select lives_ok($$select pg_temp.add_game(2, 'Riverside Park')$$, 'INS: a league admin schedules a game');
select is(
  (select scorer_team_id from public.games where id = '21e00000-0000-0000-0000-000000000002'),
  '21d00000-0000-0000-0000-000000000001'::uuid,
  'INS: the scorer team defaults to home');
select ok(
  (select ruleset_snapshot is not null from public.games where id = '21e00000-0000-0000-0000-000000000002'),
  'INS: the game gets a snapshot without sending one');
select throws_ok($$select pg_temp.add_game(3, repeat('x', 81))$$,
  '23514', null, 'INS: scheduling a game with an 81-character venue is refused');
select throws_ok($$select pg_temp.add_game(3, '')$$,
  '23514', null, 'INS: scheduling a game with an empty venue is refused');
select lives_ok($$select pg_temp.add_game(3, null)$$, 'INS: a game with no venue is allowed');

set local request.jwt.claims = '{"sub":"21000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select pg_temp.add_game(4, 'Oak Street Diamond')$$, 'INS: a commissioner schedules a game');

set local request.jwt.claims = '{"sub":"21000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select pg_temp.add_game(5, null)$$, 'INS: a super admin schedules a game');

-- ============================================================
-- UPD / MOV: the schedule writes, as a commissioner
-- ============================================================
set local request.jwt.claims = '{"sub":"21000000-0000-0000-0000-000000000002","role":"authenticated"}';

select is(pg_temp.set_game(1, $s$scheduled_at = '2026-03-09T01:00:00Z', venue = 'Riverside Park'$s$), 1,
  'UPD: a commissioner edits the time and venue of a scheduled game');
select is(pg_temp.set_game(1, $s$status = 'postponed'$s$), 1, 'UPD: a commissioner postpones it');
select is(
  pg_temp.set_game(1, $s$status = 'scheduled', scheduled_at = '2026-03-16T00:00:00Z', venue = 'Oak Street Diamond'$s$), 1,
  'UPD: a commissioner reschedules it, status and time in one update');
select is(pg_temp.game(1), 'scheduled|Oak Street Diamond|2026-03-16T00:00', 'UPD: the reschedule is saved');
select is(pg_temp.set_game(1, $s$status = 'cancelled'$s$), 1, 'UPD: a commissioner cancels it');
select throws_ok($$select pg_temp.set_game(1, $s$status = 'postponed'$s$)$$,
  '23514', 'a game cannot move from cancelled to postponed',
  'MOV: a cancelled game cannot be postponed, with the text the app matches');
select is(pg_temp.set_game(1, $s$status = 'scheduled'$s$), 1, 'UPD: a commissioner restores it');
select throws_ok($$select pg_temp.set_game(1, $s$status = 'forfeited'$s$)$$,
  '23514', null, 'UPD: a forfeit without a winner is refused');
select is(
  pg_temp.set_game(1, $s$status = 'forfeited', forfeit_winner_team_id = '21d00000-0000-0000-0000-000000000002'$s$), 1,
  'UPD: a commissioner forfeits it with a winner');
select is(pg_temp.set_game(1, $s$venue = 'Memorial Field'$s$), 1,
  'UPD: a commissioner corrects a forfeited game''s venue (no status change)');
select throws_ok($$select pg_temp.set_game(1, $s$status = 'scheduled', forfeit_winner_team_id = null$s$)$$,
  '23514', 'a game cannot move from forfeited to scheduled', 'MOV: a forfeited game has no moves');

-- Game 4: scheduled -> in_progress -> final -> in_progress (reopen), then a venue correction.
-- Since 20261026000100 a plain start needs start_game's checks to hold
-- (games_start_guard: a live game_start event and valid lineups); they are
-- written here as postgres, so the cells below test only the schedule writes.
reset role;
insert into public.players (id, league_id, first_name, last_name) values
  ('21c00000-0000-0000-0000-000000000001', '21a00000-0000-0000-0000-000000000001', 'P', '1'),
  ('21c00000-0000-0000-0000-000000000002', '21a00000-0000-0000-0000-000000000001', 'P', '2');
insert into public.roster_entries (team_id, season_id, player_id) values
  ('21d00000-0000-0000-0000-000000000001', '21b00000-0000-0000-0000-000000000001', '21c00000-0000-0000-0000-000000000001'),
  ('21d00000-0000-0000-0000-000000000002', '21b00000-0000-0000-0000-000000000001', '21c00000-0000-0000-0000-000000000002');
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  ('21e00000-0000-0000-0000-000000000004', '21d00000-0000-0000-0000-000000000001', 1, '21c00000-0000-0000-0000-000000000001', 'P'),
  ('21e00000-0000-0000-0000-000000000004', '21d00000-0000-0000-0000-000000000002', 1, '21c00000-0000-0000-0000-000000000002', 'P');
insert into public.game_events (game_id, seq, event_type)
values ('21e00000-0000-0000-0000-000000000004', 1, 'game_start');
set local role authenticated;
select is(pg_temp.set_game(4, $s$status = 'in_progress'$s$), 1, 'UPD: a commissioner starts game 4');
select is(pg_temp.set_game(4, $s$status = 'final'$s$), 1, 'UPD: and ends it');
select is(pg_temp.set_game(4, $s$venue = 'Riverside Park'$s$), 1, 'UPD: a commissioner corrects a final game''s venue');
select is(pg_temp.set_game(4, $s$status = 'in_progress'$s$), 1, 'UPD: a commissioner reopens a final game');

-- ============================================================
-- REF: the scorer team's manager and team admin, a viewer, another league
-- ============================================================
set local request.jwt.claims = '{"sub":"21000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select pg_temp.set_game(2, $s$venue = 'Mgr Field'$s$)$$,
  '42501', null, 'REF: the scorer team''s manager cannot change the venue');
select throws_ok($$select pg_temp.set_game(2, $s$status = 'postponed'$s$)$$,
  '42501', null, 'REF: the scorer team''s manager cannot postpone a game');
select throws_ok($$select pg_temp.add_game(6, null)$$, '42501', null, 'REF: a manager cannot schedule a game');

set local request.jwt.claims = '{"sub":"21000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select pg_temp.set_game(2, $s$scheduled_at = '2026-11-03T01:00:00Z'$s$)$$,
  '42501', null, 'REF: the scorer team''s team admin cannot change the time');
select throws_ok($$select pg_temp.set_game(2, $s$status = 'cancelled'$s$)$$,
  '42501', null, 'REF: the scorer team''s team admin cannot cancel a game');
select throws_ok($$select pg_temp.add_game(6, null)$$, '42501', null, 'REF: a team admin cannot schedule a game');

set local request.jwt.claims = '{"sub":"21000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.set_game(2, $s$venue = 'Viewer Field'$s$), 0, 'REF: a viewer changes no game');
select throws_ok($$select pg_temp.add_game(6, null)$$, '42501', null, 'REF: a viewer cannot schedule a game');

set local request.jwt.claims = '{"sub":"21000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.set_game(2, $s$venue = 'Other Field'$s$), 0, 'REF: a member of another league changes no game');
select throws_ok($$select pg_temp.add_game(6, null)$$, '42501', null,
  'REF: a member of another league cannot schedule a game');

select is(pg_temp.game(2), 'scheduled|Riverside Park|2026-11-02T01:00', 'REF: game 2 is unchanged');

-- ============================================================
-- DEF (as postgres): the service role is held to the check too; every row passes
-- ============================================================
reset role;
reset request.jwt.claims;
select throws_ok($$select pg_temp.set_game(2, $s$venue = '   '$s$)$$,
  '23514', null, 'DEF: the service role and postgres are held to the venue check');
select is(pg_temp.set_game(2, $s$venue = 'Memorial Field'$s$), 1, 'DEF: postgres may set a seed venue');
select ok(
  not exists (select 1 from public.games
               where venue is not null and char_length(btrim(venue, E' \t\r\n')) not between 1 and 80),
  'DEF: every existing game passes the venue check');

select * from finish();
rollback;
