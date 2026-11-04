-- ============================================================
-- Phase 5, Task 4: the play-by-play view and Realtime on game events
-- (20261027000400_live_feed.sql, D-66).
--
--   SHAPE v_play_by_play's columns in order, security invoker, SELECT for
--         authenticated only.
--   ORDER "play-by-play order and score": one row per live pa_end,
--         baserunning, substitution, inning_end and game_start in seq
--         order, with runs_scored and the running score_home/score_away.
--   UNDO  "undone event absent": an undone home run is no row and adds no run.
--   FLD   "fielding text 6-4-3 and E6", and null with no credits.
--   SUB   "substitution row": sub_type, players in and out, no batter.
--   RT    "game_events in supabase_realtime publication".
--   VIS   "another league sees no rows"; a league viewer sees them all.
--
-- Personas (34000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   02 comm  L1 commissioner   04 lview L1 viewer
--   05 mgr   T1 manager (T1 is home and the scorer team)
--   08 other L2 commissioner only
--
-- L1 34a...01, S1 34b...01, L2 34a...02. Teams T1 (home), T2 (34d...0N).
-- Players 34c...NN: P1-P10 on T1, P11-P20 on T2. Lineups at the scorebook
-- positions: batting order N is P(N) / P(10+N) at position N (1 P .. 9 RF).
-- P10 and P20 are on the bench.
--
-- G1 (34e...01), scored as the T1 manager:
--   top 1 (T2 bats):  P11 single; P12 6-4-3 double play; P13 reaches on
--                     E6; P14 two-run home run; P15 strikes out; inning end.
--   bottom 1 (T1):    P1 solo home run; P10 pinch-hits for P2; P10 walks;
--                     P10 steals second; P3 home run, then undone.
-- ============================================================

begin;
select plan(24);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('34000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('livefeed-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 8) as n;

insert into public.leagues (id, name) values
  ('34a00000-0000-0000-0000-000000000001', 'Live One'),
  ('34a00000-0000-0000-0000-000000000002', 'Live Two');
insert into public.seasons (id, league_id, name, is_current) values
  ('34b00000-0000-0000-0000-000000000001', '34a00000-0000-0000-0000-000000000001', 'S1', true);
insert into public.teams (id, league_id, name) values
  ('34d00000-0000-0000-0000-000000000001', '34a00000-0000-0000-0000-000000000001', 'T1'),
  ('34d00000-0000-0000-0000-000000000002', '34a00000-0000-0000-0000-000000000001', 'T2');

insert into public.league_memberships (league_id, user_id, role) values
  ('34a00000-0000-0000-0000-000000000001', '34000000-0000-0000-0000-000000000002', 'owner'),
  ('34a00000-0000-0000-0000-000000000001', '34000000-0000-0000-0000-000000000004', 'viewer'),
  ('34a00000-0000-0000-0000-000000000002', '34000000-0000-0000-0000-000000000008', 'owner');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('34d00000-0000-0000-0000-000000000001', '34000000-0000-0000-0000-000000000005', 'manager')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;

create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('34c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g(p_n int) returns uuid language sql immutable as $$
  select format('34e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('34d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;

insert into public.players (id, league_id, first_name, last_name)
select pg_temp.p(n), '34a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 20) as n;

insert into public.roster_entries (team_id, season_id, player_id)
select pg_temp.t(case when n <= 10 then 1 else 2 end), '34b00000-0000-0000-0000-000000000001', pg_temp.p(n)
from generate_series(1, 20) as n;

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
values (pg_temp.g(1), '34a00000-0000-0000-0000-000000000001', '34b00000-0000-0000-0000-000000000001',
        pg_temp.t(1), pg_temp.t(2), '2026-02-01 18:00+00');

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select pg_temp.g(1), pg_temp.t(tm), n, pg_temp.p((tm - 1) * 10 + n),
       (array['P','C','1B','2B','3B','SS','LF','CF','RF'])[n]
from generate_series(1, 2) as tm cross join generate_series(1, 9) as n;

-- Credits and advance rows.
create function pg_temp.f(p_pos int, p_credit text) returns jsonb language sql immutable as $$
  select jsonb_build_object('position', p_pos, 'credit', p_credit);
$$;
create function pg_temp.adv(p_r int, p_from int, p_to int, p_reason text) returns jsonb language sql immutable as $$
  select jsonb_build_object('runner_id', pg_temp.p(p_r), 'from_base', p_from, 'to_base', p_to,
                            'is_out', false, 'advance_reason', p_reason);
$$;
create function pg_temp.out(p_r int, p_from int) returns jsonb language sql immutable as $$
  select jsonb_build_object('runner_id', pg_temp.p(p_r), 'from_base', p_from, 'is_out', true,
                            'advance_reason', 'forced');
$$;
create function pg_temp.bip(p_result text, p_type text, p_adv jsonb, p_rbi int, p_fielding jsonb)
returns jsonb language plpgsql as $$
begin
  return public.record_ball_in_play(pg_temp.g(1), p_result, p_type, null, null, null, null, p_adv, p_rbi,
                                    null, p_fielding);
end;
$$;
create function pg_temp.pitches(p_outcome text, p_n int) returns void language plpgsql as $$
begin
  for i in 1..p_n loop
    perform public.record_pitch(pg_temp.g(1), p_outcome);
  end loop;
end;
$$;
-- The latest live pa_end event, read as postgres.
create function pg_temp.last_pa_end() returns uuid language sql security definer as $$
  select e.id from public.game_events e
   where e.game_id = pg_temp.g(1) and e.event_type = 'pa_end' and e.undone_at is null
   order by e.seq desc limit 1;
$$;
create function pg_temp.keep(p_name text, p_value text) returns text language sql as $$
  select set_config('lf.' || p_name, p_value, true);
$$;
create function pg_temp.kept(p_name text) returns text language sql stable as $$
  select current_setting('lf.' || p_name);
$$;
grant execute on function pg_temp.p(int), pg_temp.g(int), pg_temp.t(int), pg_temp.f(int, text),
  pg_temp.adv(int, int, int, text), pg_temp.out(int, int), pg_temp.bip(text, text, jsonb, int, jsonb),
  pg_temp.pitches(text, int), pg_temp.last_pa_end(), pg_temp.keep(text, text), pg_temp.kept(text)
  to authenticated;

-- ============================================================
-- SHAPE and RT (as postgres)
-- ============================================================
select is(
  (select array_agg(a.attname::text order by a.attnum)
     from pg_attribute a
    where a.attrelid = 'public.v_play_by_play'::regclass and a.attnum > 0 and not a.attisdropped),
  array['game_id', 'seq', 'event_id', 'event_type', 'inning_number', 'half', 'batting_team_id',
        'batter_id', 'pitcher_id', 'result', 'outs_recorded', 'runs_scored', 'fielding',
        'player_in_id', 'player_out_id', 'new_position', 'score_home', 'score_away'],
  'SHAPE: v_play_by_play has the brief''s columns in order');
select ok(
  (select c.reloptions @> array['security_invoker=true'] from pg_class c
    where c.oid = 'public.v_play_by_play'::regclass)
  and has_table_privilege('authenticated', 'public.v_play_by_play', 'select')
  and not has_table_privilege('anon', 'public.v_play_by_play', 'select')
  and not has_table_privilege('authenticated', 'public.v_play_by_play', 'insert'),
  'SHAPE: v_play_by_play is security invoker, SELECT for authenticated only');
set local role anon;
select throws_ok($$select count(*) from public.v_play_by_play$$, '42501', null,
  'SHAPE anon: reading v_play_by_play is refused');
reset role;
select ok(
  exists (select 1 from pg_publication_tables
           where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'game_events'),
  'RT: game_events in supabase_realtime publication');

-- ============================================================
-- Score G1 as the T1 manager.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"34000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(1))$$, 'setup: start G1');

select lives_ok($$
  select pg_temp.bip('single', 'ground', jsonb_build_array(pg_temp.adv(11, 0, 1, 'hit')), 0, null);
  select pg_temp.bip('double_play', 'ground', jsonb_build_array(pg_temp.out(11, 1), pg_temp.out(12, 0)), 0,
                     jsonb_build_array(pg_temp.f(6, 'assist'), pg_temp.f(4, 'putout'),
                                       pg_temp.f(4, 'assist'), pg_temp.f(3, 'putout')));
  select pg_temp.bip('reached_on_error', 'ground', jsonb_build_array(pg_temp.adv(13, 0, 1, 'error')), 0,
                     jsonb_build_array(jsonb_build_object('position', 6, 'credit', 'error', 'error_type', 'fielding')));
  select pg_temp.bip('home_run', 'fly', jsonb_build_array(pg_temp.adv(13, 1, 4, 'hit'), pg_temp.adv(14, 0, 4, 'hit')),
                     2, null);
  select pg_temp.pitches('swinging_strike', 3);
$$, 'setup: the top of the 1st');

select lives_ok($$
  select pg_temp.bip('home_run', 'fly', jsonb_build_array(pg_temp.adv(1, 0, 4, 'hit')), 1, null);
  select public.substitute(pg_temp.g(1), pg_temp.t(1), pg_temp.p(2), pg_temp.p(10), 'pinch_hit', null);
  select pg_temp.pitches('ball', 4);
  select public.record_runner_event(pg_temp.g(1), 'stolen_base', jsonb_build_array(pg_temp.adv(10, 1, 2, 'steal')));
  select pg_temp.bip('home_run', 'fly', jsonb_build_array(pg_temp.adv(10, 2, 4, 'hit'), pg_temp.adv(3, 0, 4, 'hit')),
                     2, null);
  select pg_temp.keep('undone', pg_temp.last_pa_end()::text);
  select public.undo_last(pg_temp.g(1));
$$, 'setup: the bottom of the 1st, its last home run undone');

-- ============================================================
-- ORDER, UNDO, FLD, SUB (as the scorer)
-- ============================================================
select is(
  (select string_agg(format('%s:%s', v.event_type, coalesce(v.result, '-')), ' ' order by v.seq)
     from public.v_play_by_play v where v.game_id = pg_temp.g(1)),
  'game_start:- pa_end:single pa_end:double_play pa_end:reached_on_error pa_end:home_run '
  'pa_end:strikeout_swinging inning_end:- pa_end:home_run substitution:pinch_hit pa_end:walk '
  'baserunning:stolen_base',
  'play-by-play order and score: the live events in seq order, each with its result');
select is(
  (select string_agg(format('%s/%s %s-%s', v.outs_recorded, v.runs_scored, v.score_away, v.score_home), ' '
                     order by v.seq)
     from public.v_play_by_play v where v.game_id = pg_temp.g(1)),
  '0/0 0-0 0/0 0-0 2/0 0-0 0/0 0-0 0/2 2-0 1/0 2-0 0/0 2-0 0/1 2-1 0/0 2-1 0/0 2-1 0/0 2-1',
  'play-by-play order and score: outs, runs_scored and the running away-home score match');
select ok(
  (select bool_and(v.seq > coalesce(v.prev, 0))
     from (select seq, lag(seq) over (order by seq) as prev
             from public.v_play_by_play where game_id = pg_temp.g(1)) v),
  'play-by-play order and score: seq is strictly increasing');
select is(
  (select format('%s %s %s', v.inning_number, v.half, v.batting_team_id = pg_temp.t(2))
     from public.v_play_by_play v where v.game_id = pg_temp.g(1) and v.result = 'reached_on_error'),
  '1 top t', 'play-by-play order and score: a top-half row carries its inning, half and batting team');
select ok(
  (select v.inning_number is null and v.half is null and v.batting_team_id is null and v.batter_id is null
          and v.pitcher_id is null and v.outs_recorded = 0 and v.runs_scored = 0 and v.fielding is null
     from public.v_play_by_play v where v.game_id = pg_temp.g(1) and v.event_type = 'game_start'),
  'play-by-play order and score: game_start has no half, batter, pitcher or play');
select is(
  (select string_agg(format('%s>%s', right(v.batter_id::text, 2), right(v.pitcher_id::text, 2)), ' ' order by v.seq)
     from public.v_play_by_play v where v.game_id = pg_temp.g(1) and v.event_type = 'pa_end'),
  '11>01 12>01 13>01 14>01 15>01 01>11 10>11',
  'play-by-play order and score: each plate appearance has its batter and the fielding team''s pitcher');

select is(
  (select count(*)::int from public.v_play_by_play v where v.event_id = pg_temp.kept('undone')::uuid),
  0, 'undone event absent: the undone home run is no row');
select is(
  (select max(v.score_home) from public.v_play_by_play v where v.game_id = pg_temp.g(1)),
  1, 'undone event absent: its two runs never reach the score');

select is(
  (select v.fielding from public.v_play_by_play v where v.game_id = pg_temp.g(1) and v.result = 'double_play'),
  '6-4-3', 'fielding text 6-4-3: the 2B''s putout then assist read once');
select is(
  (select v.fielding from public.v_play_by_play v where v.game_id = pg_temp.g(1) and v.result = 'reached_on_error'),
  'E6', 'fielding text E6: an error is E and the position');
select ok(
  (select bool_and(v.fielding is null) from public.v_play_by_play v
    where v.game_id = pg_temp.g(1) and v.result not in ('double_play', 'reached_on_error')),
  'fielding text: null on a play with no credits');

select ok(
  (select v.player_in_id = pg_temp.p(10) and v.player_out_id = pg_temp.p(2) and v.new_position is null
          and v.batter_id is null and v.pitcher_id is null and v.outs_recorded = 0
          and v.inning_number = 1 and v.half = 'bottom' and v.batting_team_id = pg_temp.t(1)
          and v.score_home = 1 and v.score_away = 2
     from public.v_play_by_play v where v.game_id = pg_temp.g(1) and v.event_type = 'substitution'),
  'substitution row: P10 in for P2, no position, no batter or play, in the bottom of the 1st');
select ok(
  (select v.batter_id is null and v.pitcher_id = pg_temp.p(11) and v.runs_scored = 0
     from public.v_play_by_play v where v.game_id = pg_temp.g(1) and v.event_type = 'baserunning'),
  'play-by-play: a baserunning row has no batter and the fielding team''s pitcher');
select ok(
  (select bool_and(v.player_in_id is null and v.player_out_id is null and v.new_position is null)
     from public.v_play_by_play v where v.game_id = pg_temp.g(1) and v.result = 'home_run'),
  'play-by-play: a play row has no substitution columns');

-- ============================================================
-- VIS
-- ============================================================
set local request.jwt.claims = '{"sub":"34000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.v_play_by_play where game_id = pg_temp.g(1)), 11,
  'VIS: a viewer in the league sees every row');
set local request.jwt.claims = '{"sub":"34000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.v_play_by_play where game_id = pg_temp.g(1)), 11,
  'VIS: the commissioner sees every row');
set local request.jwt.claims = '{"sub":"34000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is((select count(*)::int from public.v_play_by_play), 0,
  'another league sees no rows');

reset role;
select * from finish();
rollback;
