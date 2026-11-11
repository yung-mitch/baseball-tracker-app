-- ============================================================
-- Phase 3 Task 8, fix round 1 (20261025000800_reopen_and_lineup_team_guard.sql):
-- reopening a final game takes its game_end back, and a game's teams cannot
-- change while it has lineups.
--
--   FN   Both trigger functions pin search_path and no client may EXECUTE them.
--   REO  After a staff reopen (final -> in_progress) the old game_end is
--        undone; the next Undo takes back the last real pitch, not game_end;
--        ending the game again writes a fresh game_end. A scorer who is not
--        league staff still cannot reopen (42501). A reopen by postgres (no
--        signed-in user) stamps game_end too.
--   TEAM Changing home_team_id or away_team_id (or swapping them) is refused
--        with 55000 while the game has lineup slots, for staff and postgres;
--        writing the same teams again, or any other column, is allowed; a game
--        with no lineups (or whose lineups were cleared) can change teams. A
--        caller the update rules refuse still gets their own 42501 first.
--
--   PER  The other personas (final review Minor 7): a league admin and a super
--        admin reopen a final game and its game_end is stamped; a manager of
--        the scoring team gets 42501; a viewer and a member of another league
--        match no row; a league admin's team change on a game with lineups is
--        55000.
--
-- Personas (22000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 comm     L1 commissioner
--   02 tadmin   T1 team_admin (T1 is home, so it scores the games)
--   03 ladmin   L1 league_admin
--   04 super    profiles.is_super_admin, no memberships
--   05 mgr      T1 manager
--   06 lview    L1 viewer
--   07 other    L2 commissioner only
--
-- L1 (22a...01): season 22b...01 (current); teams T1 22d...01, T2 22d...02,
-- T3 22d...03. Players 22c...11, 12 on T1 and 22c...21, 22 on T2 (rostered:
-- start_game needs it). L2 (22a...02) has no games.
-- Games (T1 home, T2 away): G1, G3, G4, G5 and G6 (22e...0N) with lineups,
-- G2 22e...02 without.
-- ============================================================

begin;
select plan(50);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('22000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('reopen-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 7) as n;
update public.profiles set is_super_admin = true where id = '22000000-0000-0000-0000-000000000004';

insert into public.leagues (id, name) values
  ('22a00000-0000-0000-0000-000000000001', 'Reopen League'),
  ('22a00000-0000-0000-0000-000000000002', 'Other League');
insert into public.seasons (id, league_id, name, is_current) values
  ('22b00000-0000-0000-0000-000000000001', '22a00000-0000-0000-0000-000000000001', 'Current', true);
insert into public.teams (id, league_id, name) values
  ('22d00000-0000-0000-0000-000000000001', '22a00000-0000-0000-0000-000000000001', 'T1'),
  ('22d00000-0000-0000-0000-000000000002', '22a00000-0000-0000-0000-000000000001', 'T2'),
  ('22d00000-0000-0000-0000-000000000003', '22a00000-0000-0000-0000-000000000001', 'T3');
insert into public.players (id, league_id, first_name, last_name)
select format('22c00000-0000-0000-0000-0000000000%s', n)::uuid,
       '22a00000-0000-0000-0000-000000000001', 'Player', 'P' || n
from unnest(array[11, 12, 21, 22]) as n;

-- Each game on its own day: a pitcher may pitch one game a day (D-51).
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select format('22e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '22a00000-0000-0000-0000-000000000001', '22b00000-0000-0000-0000-000000000001',
       '22d00000-0000-0000-0000-000000000001', '22d00000-0000-0000-0000-000000000002',
       now() + make_interval(days => 10 * n)
from generate_series(1, 6) as n;

insert into public.roster_entries (team_id, season_id, player_id)
select format('22d00000-0000-0000-0000-0000000000%s', lpad((n / 10)::text, 2, '0'))::uuid,
       '22b00000-0000-0000-0000-000000000001',
       format('22c00000-0000-0000-0000-0000000000%s', n)::uuid
from unnest(array[11, 12, 21, 22]) as n;


-- Nine-position rule (D-122): start_game needs each of P C 1B 2B 3B SS LF CF RF in a rostered
-- side's lineup. pg_temp.topup() gives every scheduled game's lineup that has a P (a lineup with
-- none stays short, for the "no pitcher" checks) filler players, rostered on the team for the
-- game's season, at the positions it leaves open. They bat after the lineup's own players.
create function pg_temp.topup() returns void language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  r         record;
  v_missing text[];
  v_pid     uuid;
  i         int;
begin
  for r in
    select s.game_id, s.team_id, g.league_id, g.season_id, max(s.batting_order) as mo,
           array_agg(s.fielding_position) as pos
      from public.lineup_slots s join public.games g on g.id = s.game_id
     where s.fielding_position is not null and g.status = 'scheduled'
     group by s.game_id, s.team_id, g.league_id, g.season_id
    having bool_or(s.fielding_position = 'P')
  loop
    v_missing := private.missing_fielding_positions(r.pos);
    for i in 1 .. cardinality(v_missing) loop
      select p.id into v_pid from public.players p
       where p.league_id = r.league_id and p.first_name = 'Filler' and p.last_name = r.team_id::text || '/' || i;
      if v_pid is null then
        insert into public.players (league_id, first_name, last_name)
        values (r.league_id, 'Filler', r.team_id::text || '/' || i) returning id into v_pid;
      end if;
      if not exists (select 1 from public.roster_entries re
                      where re.team_id = r.team_id and re.season_id = r.season_id and re.player_id = v_pid) then
        insert into public.roster_entries (team_id, season_id, player_id) values (r.team_id, r.season_id, v_pid);
      end if;
      insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
      values (r.game_id, r.team_id, r.mo + i, v_pid, v_missing[i]);
    end loop;
  end loop;
end;
$$;

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select format('22e00000-0000-0000-0000-0000000000%s', lpad(g.n::text, 2, '0'))::uuid,
       s.team_id, s.batting_order, s.player_id, s.pos
from unnest(array[1, 3, 4, 5, 6]) as g(n),
     (values ('22d00000-0000-0000-0000-000000000001'::uuid, 1, '22c00000-0000-0000-0000-000000000011'::uuid, 'P'),
             ('22d00000-0000-0000-0000-000000000001'::uuid, 2, '22c00000-0000-0000-0000-000000000012'::uuid, 'C'),
             ('22d00000-0000-0000-0000-000000000002'::uuid, 1, '22c00000-0000-0000-0000-000000000021'::uuid, 'P'),
             ('22d00000-0000-0000-0000-000000000002'::uuid, 2, '22c00000-0000-0000-0000-000000000022'::uuid, 'C'))
       as s(team_id, batting_order, player_id, pos);
select pg_temp.topup();

insert into public.league_memberships (league_id, user_id, role) values
  ('22a00000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000001', 'owner'),
  ('22a00000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000003', 'owner'),
  ('22a00000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000006', 'viewer'),
  ('22a00000-0000-0000-0000-000000000002', '22000000-0000-0000-0000-000000000007', 'owner');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('22d00000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000002', 'team_admin'),
  ('22d00000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000005', 'manager')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;

-- Run one statement and return how many rows it touched.
create function pg_temp.n_rows(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;
grant execute on function pg_temp.n_rows(text) to authenticated;

create function pg_temp.set_game(p_n int, p_set text) returns int language plpgsql as $$
begin
  return pg_temp.n_rows(format(
    'update public.games set %s where id = %L', p_set,
    format('22e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))));
end;
$$;
grant execute on function pg_temp.set_game(int, text) to authenticated;

-- How many events of a type game 1 has, live or all (read as postgres).
create function pg_temp.events(p_type text, p_live boolean) returns int language sql security definer as $$
  select count(*)::int from public.game_events
   where game_id = '22e00000-0000-0000-0000-000000000001'
     and event_type = p_type
     and (not p_live or undone_at is null);
$$;
grant execute on function pg_temp.events(text, boolean) to authenticated;

-- How many live game_end events game N has (read as postgres).
create function pg_temp.live_ends(p_n int) returns int language sql security definer as $$
  select count(*)::int from public.game_events
   where game_id = format('22e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid
     and event_type = 'game_end' and undone_at is null;
$$;
grant execute on function pg_temp.live_ends(int) to authenticated;

-- ============================================================
-- FN (as postgres)
-- ============================================================
select ok(
  (select count(*) = 2 and bool_and(p.proconfig @> array['search_path=public, pg_temp'])
     from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('games_reopen_undo_game_end', 'games_team_change_guard')),
  'FN: both trigger functions exist and pin search_path');
select ok(
  (select count(*) = 2
          and bool_and(not has_function_privilege('authenticated', p.oid, 'execute')
                       and not has_function_privilege('anon', p.oid, 'execute'))
     from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('games_reopen_undo_game_end', 'games_team_change_guard')),
  'FN: no client may execute them');

-- ============================================================
-- REO, as the commissioner
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"22000000-0000-0000-0000-000000000001","role":"authenticated"}';

select lives_ok($$select public.start_game('22e00000-0000-0000-0000-000000000001')$$, 'REO: the commissioner starts game 1');
select is((public.record_pitch('22e00000-0000-0000-0000-000000000001', 'ball', null, null)->>'balls')::int, 1,
  'REO: a ball is recorded');
select lives_ok($$select public.end_game('22e00000-0000-0000-0000-000000000001')$$, 'REO: and the game is ended');
select is(pg_temp.events('game_end', true), 1, 'REO: one live game_end');

set local request.jwt.claims = '{"sub":"22000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select pg_temp.set_game(1, $s$status = 'in_progress'$s$)$$,
  '42501', null, 'REO: the scorer team''s team admin cannot reopen it');
select is(pg_temp.events('game_end', true), 1, 'REO: the refused reopen leaves game_end live');
select throws_ok(
  $$select pg_temp.set_game(3, $s$home_team_id = away_team_id, away_team_id = home_team_id, scorer_team_id = away_team_id$s$)$$,
  '42501', null,
  'TEAM: a caller who may not change teams at all gets 42501, not the lineup 55000 (the guard runs after the checks)');

set local request.jwt.claims = '{"sub":"22000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(pg_temp.set_game(1, $s$status = 'in_progress'$s$), 1, 'REO: the commissioner reopens it');
select is(pg_temp.events('game_end', true), 0, 'REO: the old game_end is no longer live');
select is(pg_temp.events('game_end', false), 1, 'REO: it is stamped undone, not deleted');
select is(public.get_game_state('22e00000-0000-0000-0000-000000000001')->>'status', 'in_progress',
  'REO: the game state is in progress');
select is((public.get_game_state('22e00000-0000-0000-0000-000000000001')->>'balls')::int, 1,
  'REO: the count is as it was');

select is((public.undo_last('22e00000-0000-0000-0000-000000000001')->>'balls')::int, 0,
  'REO: the next Undo takes back the ball, not game_end');
select is(pg_temp.events('pitch', true), 0, 'REO: the pitch is the event undone');
select is(pg_temp.events('game_start', true), 1, 'REO: game_start is still live');

select is((public.record_pitch('22e00000-0000-0000-0000-000000000001', 'ball', null, null)->>'balls')::int, 1,
  'REO: scoring carries on');
select lives_ok($$select public.end_game('22e00000-0000-0000-0000-000000000001')$$, 'REO: the game is ended again');
select is(pg_temp.events('game_end', true), 1, 'REO: ending again writes one fresh live game_end');
select is(pg_temp.events('game_end', false), 2, 'REO: next to the undone one');
select is(public.get_game_state('22e00000-0000-0000-0000-000000000001')->>'status', 'final', 'REO: the game is final');

-- ============================================================
-- TEAM, as the commissioner
-- ============================================================
select throws_ok($$select pg_temp.set_game(3, $s$home_team_id = '22d00000-0000-0000-0000-000000000003', scorer_team_id = '22d00000-0000-0000-0000-000000000003'$s$)$$,
  '55000', 'game 22e00000-0000-0000-0000-000000000003 has lineups; clear them before changing its teams',
  'TEAM: the home team of a game with lineups cannot change, with the text the app matches');
select throws_ok($$select pg_temp.set_game(3, $s$away_team_id = '22d00000-0000-0000-0000-000000000003'$s$)$$,
  '55000', null, 'TEAM: nor its away team');
select throws_ok(
  $$select pg_temp.set_game(3, $s$home_team_id = away_team_id, away_team_id = home_team_id, scorer_team_id = away_team_id$s$)$$,
  '55000', null, 'TEAM: nor can the two be swapped');
select is(pg_temp.set_game(3, 'home_team_id = home_team_id, away_team_id = away_team_id'), 1,
  'TEAM: writing the same teams again is allowed');
select is(pg_temp.set_game(3, $s$venue = 'Memorial Field', scheduled_at = now() + interval '1 day'$s$), 1,
  'TEAM: other columns of a game with lineups can change');
select is(pg_temp.set_game(2, $s$away_team_id = '22d00000-0000-0000-0000-000000000003'$s$), 1,
  'TEAM: a game with no lineups can change teams');
select is(
  (select away_team_id from public.games where id = '22e00000-0000-0000-0000-000000000002'),
  '22d00000-0000-0000-0000-000000000003'::uuid, 'TEAM: the change is saved');

select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '22e00000-0000-0000-0000-000000000003'$$), 18,
  'TEAM: the commissioner clears game 3''s lineups');
select is(pg_temp.set_game(3, $s$away_team_id = '22d00000-0000-0000-0000-000000000003'$s$), 1,
  'TEAM: then its teams can change');

-- ============================================================
-- PER: the commissioner plays and ends G4 and G5; the other personas try to
-- reopen them.
-- ============================================================
select lives_ok($$select public.start_game('22e00000-0000-0000-0000-000000000004')$$, 'PER: the commissioner starts G4');
select lives_ok($$select public.end_game('22e00000-0000-0000-0000-000000000004')$$, 'PER: and ends it');
select lives_ok($$select public.start_game('22e00000-0000-0000-0000-000000000005')$$, 'PER: the commissioner starts G5');
select lives_ok($$select public.end_game('22e00000-0000-0000-0000-000000000005')$$, 'PER: and ends it');

set local request.jwt.claims = '{"sub":"22000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select pg_temp.set_game(4, $s$status = 'in_progress'$s$)$$,
  '42501', null, 'PER mgr: the scoring team''s manager cannot reopen a final game');
set local request.jwt.claims = '{"sub":"22000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is(pg_temp.set_game(4, $s$status = 'in_progress'$s$), 0, 'PER lview: a viewer''s reopen matches no row');
set local request.jwt.claims = '{"sub":"22000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.set_game(4, $s$status = 'in_progress'$s$), 0,
  'PER other: a member of another league''s reopen matches no row');
select is(pg_temp.live_ends(4), 1, 'PER: after the refused reopens G4''s game_end is still live');

set local request.jwt.claims = '{"sub":"22000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.set_game(4, $s$status = 'in_progress'$s$), 1, 'PER ladmin: a league admin reopens G4');
select is(pg_temp.live_ends(4), 0, 'PER ladmin: and its game_end is stamped undone');
select throws_ok($$select pg_temp.set_game(6, $s$away_team_id = '22d00000-0000-0000-0000-000000000003'$s$)$$,
  '55000', null, 'PER ladmin: a league admin cannot change the teams of a game with lineups');

set local request.jwt.claims = '{"sub":"22000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.set_game(5, $s$status = 'in_progress'$s$), 1, 'PER super: a super admin reopens G5');
select is(pg_temp.live_ends(5), 0, 'PER super: and its game_end is stamped undone');
select is((select status from public.games where id = '22e00000-0000-0000-0000-000000000005'), 'in_progress',
  'PER super: G5 is in progress again');

-- ============================================================
-- As postgres (no signed-in user): both triggers apply
-- ============================================================
reset role;
reset request.jwt.claims;

select is(pg_temp.set_game(1, $s$status = 'in_progress'$s$), 1, 'REO: postgres reopens game 1');
select is(pg_temp.events('game_end', true), 0, 'REO: a reopen by postgres stamps game_end too');
select throws_ok($$select pg_temp.set_game(1, $s$home_team_id = '22d00000-0000-0000-0000-000000000003', scorer_team_id = '22d00000-0000-0000-0000-000000000003'$s$)$$,
  '55000', null, 'TEAM: postgres cannot change the teams of a game with lineups either');
select is(pg_temp.set_game(1, $s$status = 'final'$s$), 1, 'REO: a move other than final -> in_progress');
select is(pg_temp.events('game_end', true), 0, 'REO: stamps nothing (only a reopen does)');

select * from finish();
rollback;
