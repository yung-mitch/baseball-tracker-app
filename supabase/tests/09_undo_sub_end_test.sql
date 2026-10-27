-- ============================================================
-- Undo, substitution and end-game RPCs: undo_last, substitute, end_game.
--
-- Every scenario gets its own game so state never leaks between them:
--   g1  undo of a lone ball; walking back through a plate appearance to nothing
--   g2  undo of a strikeout (and a walk) reopens the plate appearance
--   g3  undo of a single with runners restores runners, score and batter; re-score
--   g4  undo of the THIRD out returns to the earlier half-inning; re-play
--   g5  undo of a hit by pitch with the bases loaded takes the forced run back
--   g6  undo of an intentional walk keeps the pitch that came before it
--   g7  re-playing after undoing an in-play at-bat
--   g8  substitute: pinch hit, pinch run, courtesy runner, pitching change
--   g9  end_game, and what is refused afterwards
--   g10 never started
--
-- ERROR CODES (pinned by the throws_ok cases below)
--   P0002  unknown game
--   55000  game is not in the state the call needs (not started / already final)
--   02000  undo_last with nothing to undo (only game_start is live)
--   22023  bad argument: unknown sub_type / position, a player who is not where the
--          call says, a player already in the lineup, a team not in the game
--
-- Everything below the fixtures runs as `authenticated`: the RPCs are SECURITY
-- INVOKER, so RLS (league commissioner membership) must hold for every write.
-- ============================================================

begin;

-- These tests assume an empty database; clear the dev seed (rolled back with the transaction).
truncate table public.leagues cascade;
select plan(142);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','11111111-1111-1111-1111-111111111111',
        'authenticated','authenticated','scorer@example.com','x', now(), now(), now());

-- Tenancy fixture: one league with a current season; the impersonated user is its
-- commissioner, so RLS lets them write everything the old owner_id policy did.
insert into public.leagues (id, name)
values ('ee000000-0000-0000-0000-00000000000a', 'Test League');
insert into public.seasons (id, league_id, name, is_current)
values ('ee000000-0000-0000-0000-00000000005a', 'ee000000-0000-0000-0000-00000000000a', 'Test Season', true);
insert into public.league_memberships (league_id, user_id, role)
values ('ee000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'commissioner');

-- Rockets are HOME (fielding in the top half); Comets are AWAY (batting first).
insert into public.teams (id, league_id, name) values
  ('22222222-2222-2222-2222-222222222222','ee000000-0000-0000-0000-00000000000a','Rockets'),
  ('33333333-3333-3333-3333-333333333333','ee000000-0000-0000-0000-00000000000a','Comets');

-- Nine starters a team. Away = a0..01..09, home = b0..01..09.
insert into public.players (id, league_id, first_name, last_name)
select (p.prefix || n)::uuid, 'ee000000-0000-0000-0000-00000000000a', p.name, 'Player' || n
from (values ('a0000000-0000-0000-0000-00000000000', 'Away'),
             ('b0000000-0000-0000-0000-00000000000', 'Home')) as p(prefix, name),
     generate_series(1, 9) as n;

-- Benches: away c1..c4, home d1..d2.
insert into public.players (id, league_id, first_name, last_name) values
  ('a0000000-0000-0000-0000-0000000000c1','ee000000-0000-0000-0000-00000000000a','AwayBench','C1'),
  ('a0000000-0000-0000-0000-0000000000c2','ee000000-0000-0000-0000-00000000000a','AwayBench','C2'),
  ('a0000000-0000-0000-0000-0000000000c3','ee000000-0000-0000-0000-00000000000a','AwayBench','C3'),
  ('a0000000-0000-0000-0000-0000000000c4','ee000000-0000-0000-0000-00000000000a','AwayBench','C4'),
  ('b0000000-0000-0000-0000-0000000000d1','ee000000-0000-0000-0000-00000000000a','HomeBench','D1'),
  ('b0000000-0000-0000-0000-0000000000d2','ee000000-0000-0000-0000-00000000000a','HomeBench','D2');

-- Games 60000000-0000-0000-0000-0000000000NN, NN = 01..10.
-- Each game on its own day: a pitcher may pitch one game a day (D-51).
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, status, ruleset_snapshot, scheduled_at)
select ('60000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       'ee000000-0000-0000-0000-00000000000a', 'ee000000-0000-0000-0000-00000000005a',
       '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
       'scheduled', '{}'::jsonb, '2026-01-01 18:00+00'::timestamptz + make_interval(days => n)
from generate_series(1, 10) as n;

-- Batting order 1 is the pitcher (slot 'P') for both teams in every game.
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select g.id, t.team_id, n,
       (t.prefix || n)::uuid,
       (array['P','C','1B','2B','3B','SS','LF','CF','RF'])[n]
from public.games g,
     (values ('22222222-2222-2222-2222-222222222222'::uuid, 'b0000000-0000-0000-0000-00000000000'),
             ('33333333-3333-3333-3333-333333333333'::uuid, 'a0000000-0000-0000-0000-00000000000')) as t(team_id, prefix),
     generate_series(1, 9) as n;

-- start_game needs every lineup player active on that team's roster in the
-- game's season (20261025000900_lineup_eligibility_and_archived_games.sql).
insert into public.roster_entries (team_id, season_id, player_id)
select distinct s.team_id, g.season_id, s.player_id
  from public.lineup_slots s join public.games g on g.id = s.game_id;
-- substitute needs the incoming player on the team's roster too
-- (20261026000100_phase4_integrity.sql): the benches.
insert into public.roster_entries (team_id, season_id, player_id)
select case when b.player_id::text like 'a%' then '33333333-3333-3333-3333-333333333333'::uuid
            else '22222222-2222-2222-2222-222222222222'::uuid end,
       'ee000000-0000-0000-0000-00000000005a', b.player_id
  from (values ('a0000000-0000-0000-0000-0000000000c1'::uuid), ('a0000000-0000-0000-0000-0000000000c2'),
               ('a0000000-0000-0000-0000-0000000000c3'), ('a0000000-0000-0000-0000-0000000000c4'),
               ('b0000000-0000-0000-0000-0000000000d1'), ('b0000000-0000-0000-0000-0000000000d2')) as b(player_id);

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

-- ------------------------------------------------------------
-- Privileges
-- ------------------------------------------------------------
select ok(has_function_privilege('authenticated', 'public.undo_last(uuid,bigint)', 'execute'),
          'authenticated can execute undo_last');
select ok(has_function_privilege('authenticated', 'public.substitute(uuid,uuid,uuid,uuid,text,text,bigint,text)', 'execute'),
          'authenticated can execute substitute');
select ok(has_function_privilege('authenticated', 'public.end_game(uuid,bigint)', 'execute'),
          'authenticated can execute end_game');
select ok(not has_function_privilege('anon', 'public.undo_last(uuid,bigint)', 'execute'),
          'anon cannot execute undo_last');
select ok(not has_function_privilege('anon', 'public.substitute(uuid,uuid,uuid,uuid,text,text,bigint,text)', 'execute'),
          'anon cannot execute substitute');
select ok(not has_function_privilege('anon', 'public.end_game(uuid,bigint)', 'execute'),
          'anon cannot execute end_game');
select ok(not has_function_privilege('anon', 'public._lineup(uuid,uuid)', 'execute'),
          'anon cannot execute the new internal helper');

-- ============================================================
-- g1: undo a lone ball, then walk all the way back to nothing
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000001');
select public.record_pitch('60000000-0000-0000-0000-000000000001', 'ball');
select public.record_pitch('60000000-0000-0000-0000-000000000001', 'ball');

select is(public.undo_last('60000000-0000-0000-0000-000000000001')->>'balls',
          '1', 'undoing a lone ball in the middle of a plate appearance restores the count');
select is((select count(*)::int from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000001' and undone_at is not null),
          1, 'and undoes exactly that one event');
select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->>'pa_open',
          'true', 'the plate appearance is still open');

select is(public.undo_last('60000000-0000-0000-0000-000000000001')->>'pa_open',
          'false', 'undoing the only pitch of a plate appearance takes its pa_start too (20261016000400)');
select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->>'pitch_number_in_pa',
          '0', 'no pitches are left');
select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->>'balls',
          '0', 'the count is 0-0');
select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->'batter'->>'batting_order',
          '1', 'the same batter is due up');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000001' and undone_at is not null),
          'pa_start,pitch,pitch', 'three events are undone: the pa_start and both pitches');

select throws_ok(
  $$select public.undo_last('60000000-0000-0000-0000-000000000001')$$,
  '02000', null, 'undo_last with nothing but game_start left raises no_data');
select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->>'status',
          'in_progress', 'game_start is never undone');

select is(public.record_pitch('60000000-0000-0000-0000-000000000001', 'ball')->>'balls',
          '1', 'recording again after undoing everything starts a fresh count');
select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->'batter'->>'batting_order',
          '1', 'for the same batter');

-- ============================================================
-- g2: undo a strikeout, then a walk
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000002');
select public.record_pitch('60000000-0000-0000-0000-000000000002', 'called_strike');
select public.record_pitch('60000000-0000-0000-0000-000000000002', 'swinging_strike');
select is(public.record_pitch('60000000-0000-0000-0000-000000000002', 'swinging_strike')->>'outs',
          '1', 'g2 setup: strike three is an out');

select is(public.undo_last('60000000-0000-0000-0000-000000000002')->>'outs',
          '0', 'undoing the last pitch of a strikeout takes the out back');
select is(public.get_game_state('60000000-0000-0000-0000-000000000002')->>'pa_open',
          'true', 'and reopens the plate appearance');
select is(public.get_game_state('60000000-0000-0000-0000-000000000002')->>'strikes',
          '2', 'at the two-strike count it had before strike three');
select is(public.get_game_state('60000000-0000-0000-0000-000000000002')->'batter'->>'batting_order',
          '1', 'with the same batter at the plate');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000002' and undone_at is not null),
          'pitch,pa_end', 'the strike-three pitch and the pa_end are undone together, nothing else');

select is(public.record_pitch('60000000-0000-0000-0000-000000000002', 'foul')->>'fouls',
          '1', 'a foul with two strikes is recorded on the reopened plate appearance');
select is(public.record_pitch('60000000-0000-0000-0000-000000000002', 'called_strike')->>'outs',
          '1', 'and a called strike three closes it again');
select is((select pa.result from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000002' and pa.pa_number_in_game = 1),
          'strikeout_looking', 'the plate appearance result is the new strikeout, not the undone one');
select is(public.get_game_state('60000000-0000-0000-0000-000000000002')->'batter'->>'batting_order',
          '2', 'and the next batter is up');

-- A walk: four balls, then undo.
do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000002', 'ball');
  end loop;
end $$;
select is(public.get_game_state('60000000-0000-0000-0000-000000000002')->'runners'->>'first',
          'a0000000-0000-0000-0000-000000000002', 'g2 setup: away #2 walked');

select is(public.undo_last('60000000-0000-0000-0000-000000000002')->>'balls',
          '3', 'undoing ball four restores a full count');
select is(public.get_game_state('60000000-0000-0000-0000-000000000002')->'runners',
          jsonb_build_object('first', null, 'second', null, 'third', null), 'and takes the runner off first');
select is(public.get_game_state('60000000-0000-0000-0000-000000000002')->>'pa_open',
          'true', 'and reopens the plate appearance');

-- ============================================================
-- g3: undo a single with runners on, then score something else
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000003');
do $$
begin
  for i in 1..12 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000003', 'ball');
  end loop;
end $$;
-- a1 on 3rd, a2 on 2nd, a3 on 1st, a4 at the plate.
select set_config('t.g3_before', public.get_game_state('60000000-0000-0000-0000-000000000003')::text, false);

select is(
  public.record_ball_in_play('60000000-0000-0000-0000-000000000003', 'single', 'line', 0.5, 0.5, 0.3, 0.6,
    '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":3,"to_base":4,"is_out":false,"advance_reason":"hit"},
      {"runner_id":"a0000000-0000-0000-0000-000000000002","from_base":2,"to_base":3,"is_out":false,"advance_reason":"hit"},
      {"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":1,"to_base":2,"is_out":false,"advance_reason":"hit"},
      {"runner_id":"a0000000-0000-0000-0000-000000000004","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb,
    1)->'score',
  '{"home":0,"away":1}'::jsonb, 'g3 setup: the single scores a run');

select is(public.undo_last('60000000-0000-0000-0000-000000000003')->'score',
          '{"home":0,"away":0}'::jsonb, 'undoing the single takes the run back');
select is(public.get_game_state('60000000-0000-0000-0000-000000000003') - 'version',
          current_setting('t.g3_before')::jsonb - 'version',
          'the whole state, runners, score, linescore and batter, is what it was before the single');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000003' and undone_at is not null),
          'pa_start,ball_in_play,pa_end',
          'the at-bat was a single pitch, so its pa_start goes with the in-play pitch and the pa_end');
select is((select runs from public.v_linescore
            where game_id = '60000000-0000-0000-0000-000000000003' and half = 'top'),
          0::bigint, 'v_linescore no longer counts the run');
select is(coalesce((select h::int from public.v_batting_stats
            where game_id = '60000000-0000-0000-0000-000000000003'
              and player_id = 'a0000000-0000-0000-0000-000000000004'), 0),
          0, 'v_batting_stats no longer counts the hit');
select is(public.get_game_state('60000000-0000-0000-0000-000000000003')->'batter'->>'batting_order',
          '4', 'the batter is back up');

select is(
  public.record_ball_in_play('60000000-0000-0000-0000-000000000003', 'groundout', 'ground', 0.5, 0.5, 0.2, 0.2,
    '[{"runner_id":"a0000000-0000-0000-0000-000000000004","from_base":0,"is_out":true,"advance_reason":"forced"}]'::jsonb
  ) - 'linescore' - 'on_deck' - 'in_hole' - 'version' - 'pitcher' - 'pitch_limit' - 'rest_rules' - 'pitcher_change_required' - 'end_reason',
  jsonb_build_object(
    'status', 'in_progress', 'inning', 1, 'half', 'top', 'outs', 1,
    'balls', 0, 'strikes', 0, 'fouls', 0,
    'score', jsonb_build_object('home', 0, 'away', 0),
    'runners', jsonb_build_object('first',  'a0000000-0000-0000-0000-000000000003',
                                  'second', 'a0000000-0000-0000-0000-000000000002',
                                  'third',  'a0000000-0000-0000-0000-000000000001'),
    'batting_team_id', '33333333-3333-3333-3333-333333333333',
    'fielding_team_id', '22222222-2222-2222-2222-222222222222',
    'batter', jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000005', 'batting_order', 5),
    'pa_open', false, 'pitch_number_in_pa', 0),
  're-scoring the at-bat as a ground out gives the right state: one out, bases still loaded, #5 up');

-- ============================================================
-- g4: undo the THIRD out of a half inning
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000004');
do $$
begin
  for i in 1..6 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000004', 'swinging_strike');
  end loop;
  perform public.record_pitch('60000000-0000-0000-0000-000000000004', 'swinging_strike');
  perform public.record_pitch('60000000-0000-0000-0000-000000000004', 'swinging_strike');
end $$;
-- a1 and a2 are out; a3 has two strikes.
select is(public.record_pitch('60000000-0000-0000-0000-000000000004', 'swinging_strike')->>'half',
          'bottom', 'g4 setup: strike three of the third out flips to the bottom');

select is(public.undo_last('60000000-0000-0000-0000-000000000004')->>'half',
          'top', 'undoing the third out returns to the top of the inning');
select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->>'outs',
          '2', 'with two outs');
select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->'batter'->>'batting_order',
          '3', 'and the same batter at the plate');
select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->>'strikes',
          '2', 'at two strikes');
select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->>'pa_open',
          'true', 'with the plate appearance open');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000004' and undone_at is not null),
          'pitch,pa_end,inning_end', 'the strike-three pitch, its pa_end and the inning_end are undone together');
select is((select count(*)::int from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000004'
              and event_type = 'inning_end' and undone_at is null),
          0, 'no live inning_end remains');
select is((select count(*)::int from public.half_innings where game_id = '60000000-0000-0000-0000-000000000004'),
          2, 'the bottom half_innings row is left in place for the next time');

-- The same out again: the existing bottom row is reused, no unique violation.
select is(public.record_pitch('60000000-0000-0000-0000-000000000004', 'swinging_strike')->>'half',
          'bottom', 'striking out again flips to the bottom again');
select is((select count(*)::int from public.half_innings where game_id = '60000000-0000-0000-0000-000000000004'),
          2, 'without creating a second bottom row');
select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->'batter'->>'batting_order',
          '1', 'home #1 leads off the bottom');

-- Undo back through the new half, one unit at a time.
select public.record_pitch('60000000-0000-0000-0000-000000000004', 'ball');
select is(public.undo_last('60000000-0000-0000-0000-000000000004')->>'pa_open',
          'false', 'undoing the first ball of the bottom half takes its empty plate appearance with it');
select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->>'half',
          'bottom', 'we are still in the bottom: the third out has not been undone yet');
select is(public.undo_last('60000000-0000-0000-0000-000000000004')->>'half',
          'top', 'the next undo takes back the third out');

-- A different third out this time: a ground out.
select is(
  public.record_ball_in_play('60000000-0000-0000-0000-000000000004', 'groundout', 'ground', 0.5, 0.5, 0.2, 0.2,
    '[{"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":0,"is_out":true,"advance_reason":"forced"}]'::jsonb
  )->>'half',
  'bottom', 'a ground ball makes the third out instead');
select is((select count(*)::int from public.half_innings where game_id = '60000000-0000-0000-0000-000000000004'),
          2, 'and still no second bottom row');

select is(public.undo_last('60000000-0000-0000-0000-000000000004')->>'outs',
          '2', 'undoing a third out made on a ball in play: two outs again');
select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->>'half',
          'top', 'in the top');
select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->'batter'->>'batting_order',
          '3', 'same batter');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000004' and undone_at is not null
              and seq > (select max(seq) - 3 from public.game_events where game_id = '60000000-0000-0000-0000-000000000004')),
          'ball_in_play,pa_end,inning_end', 'the in-play pitch, pa_end and inning_end go together');

-- ============================================================
-- g5: undo a hit by pitch with the bases loaded
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000005');
do $$
begin
  for i in 1..12 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000005', 'ball');
  end loop;
end $$;
select set_config('t.g5_before', public.get_game_state('60000000-0000-0000-0000-000000000005')::text, false);

select is(public.record_free_base('60000000-0000-0000-0000-000000000005', 'hbp', 0.4, 0.6)->'score',
          '{"home":0,"away":1}'::jsonb, 'g5 setup: the hit batsman forces in a run');

select is(public.undo_last('60000000-0000-0000-0000-000000000005')->'score',
          '{"home":0,"away":0}'::jsonb, 'undoing the hit by pitch takes the forced run back');
select is((select runs from public.v_linescore
            where game_id = '60000000-0000-0000-0000-000000000005' and half = 'top'),
          0::bigint, 'v_linescore agrees');
select is(public.get_game_state('60000000-0000-0000-0000-000000000005') - 'version',
          current_setting('t.g5_before')::jsonb - 'version',
          'the bases are loaded again, the same batter is up, and the hit-by-pitch no longer counts as a pitch');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000005' and undone_at is not null),
          'pa_start,pitch,pa_end',
          'the hit_by_pitch pitch, the pa_end and the one-pitch at-bat''s pa_start are undone');
select is(coalesce((select v.hbp::int from public.v_batting_stats v
            where v.game_id = '60000000-0000-0000-0000-000000000005'
              and v.player_id = 'a0000000-0000-0000-0000-000000000004'), 0),
          0, 'v_batting_stats no longer counts the hit by pitch');

-- ============================================================
-- g6: undo an intentional walk issued mid-count
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000006');
select public.record_pitch('60000000-0000-0000-0000-000000000006', 'ball');
select is(public.record_free_base('60000000-0000-0000-0000-000000000006', 'intentional_walk')->'runners'->>'first',
          'a0000000-0000-0000-0000-000000000001', 'g6 setup: the intentional walk puts #1 on first');

select is(public.undo_last('60000000-0000-0000-0000-000000000006')->>'balls',
          '1', 'undoing the intentional walk keeps the ball thrown before it');
select is(public.get_game_state('60000000-0000-0000-0000-000000000006')->'runners',
          jsonb_build_object('first', null, 'second', null, 'third', null), 'and clears first base');
select is(public.get_game_state('60000000-0000-0000-0000-000000000006')->>'pa_open',
          'true', 'and reopens the plate appearance');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000006' and undone_at is not null),
          'pa_end', 'only the pa_end was undone');

-- An intentional walk with no pitch before it: the whole at-bat goes.
select public.undo_last('60000000-0000-0000-0000-000000000006');
select is(public.get_game_state('60000000-0000-0000-0000-000000000006')->>'pa_open',
          'false', 'g6 setup: undoing the ball takes its pa_start too, leaving no plate appearance');
select is(public.record_free_base('60000000-0000-0000-0000-000000000006', 'intentional_walk')->'runners'->>'first',
          'a0000000-0000-0000-0000-000000000001', 'an intentional walk on an empty count');
select is(public.undo_last('60000000-0000-0000-0000-000000000006')->>'pa_open',
          'false', 'undoing it leaves no plate appearance open');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000006' and undone_at is not null
              and seq > (select max(seq) - 2 from public.game_events where game_id = '60000000-0000-0000-0000-000000000006')),
          'pa_start,pa_end', 'its pa_start and pa_end are undone together');
select is(public.get_game_state('60000000-0000-0000-0000-000000000006')->'runners',
          jsonb_build_object('first', null, 'second', null, 'third', null), 'and first base is empty');

-- ============================================================
-- g7: re-play after undoing an in-play at-bat
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000007');
do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000007', 'ball');
  end loop;
end $$;
-- a1 on 1st, a2 at the plate.
select public.record_ball_in_play('60000000-0000-0000-0000-000000000007', 'single', 'line', 0.5, 0.5, 0.3, 0.6,
  '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":1,"to_base":2,"is_out":false,"advance_reason":"hit"},
    {"runner_id":"a0000000-0000-0000-0000-000000000002","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb);

select is(public.undo_last('60000000-0000-0000-0000-000000000007')->'runners',
          jsonb_build_object('first', 'a0000000-0000-0000-0000-000000000001', 'second', null, 'third', null),
          'undoing a single puts the runners back: only a1 on first');
select is(public.get_game_state('60000000-0000-0000-0000-000000000007')->'batter'->>'batting_order',
          '2', 'and a2 back at the plate');

select is(public.record_pitch('60000000-0000-0000-0000-000000000007', 'ball')->>'balls',
          '1', 're-playing: a new ball starts the count on the reopened plate appearance');
select is(
  public.record_ball_in_play('60000000-0000-0000-0000-000000000007', 'flyout', 'fly', 0.5, 0.5, 0.2, 0.2,
    '[{"runner_id":"a0000000-0000-0000-0000-000000000002","from_base":0,"is_out":true,"advance_reason":"forced"}]'::jsonb
  ) - 'linescore' - 'on_deck' - 'in_hole' - 'version' - 'pitcher' - 'pitch_limit' - 'rest_rules' - 'pitcher_change_required' - 'end_reason',
  jsonb_build_object(
    'status', 'in_progress', 'inning', 1, 'half', 'top', 'outs', 1,
    'balls', 0, 'strikes', 0, 'fouls', 0,
    'score', jsonb_build_object('home', 0, 'away', 0),
    'runners', jsonb_build_object('first', 'a0000000-0000-0000-0000-000000000001', 'second', null, 'third', null),
    'batting_team_id', '33333333-3333-3333-3333-333333333333',
    'fielding_team_id', '22222222-2222-2222-2222-222222222222',
    'batter', jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000003', 'batting_order', 3),
    'pa_open', false, 'pitch_number_in_pa', 0),
  'and a fly out after the ball gives the right state: one out, a1 on first, #3 up');

-- ============================================================
-- g8: substitutions (away bats in the top of the 1st; home fields)
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000008');
do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000008', 'ball');
  end loop;
end $$;
-- a1 on 1st; a2 is due up.

-- pinch hit between plate appearances
select is(
  public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
    'a0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-0000000000c1', 'pinch_hit', 'LF'
  )->'batter',
  jsonb_build_object('player_id', 'a0000000-0000-0000-0000-0000000000c1', 'batting_order', 2),
  'a pinch hitter takes the batter slot in the state');
select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->'on_deck'->>'player_id',
          'a0000000-0000-0000-0000-000000000003', 'the on-deck hitter is unchanged');
select is((select s.batting_order::text || '/' || s.sub_type || '/' || s.new_position || '/' || s.team_id::text
             || '/' || s.player_out_id::text || '/' || s.player_in_id::text
             from public.substitutions s where s.game_id = '60000000-0000-0000-0000-000000000008'),
          '2/pinch_hit/LF/33333333-3333-3333-3333-333333333333/a0000000-0000-0000-0000-000000000002/a0000000-0000-0000-0000-0000000000c1',
          'the substitutions row is written at the replaced player''s batting order');
select is((select e.event_type from public.substitutions s join public.game_events e on e.id = s.event_id
            where s.game_id = '60000000-0000-0000-0000-000000000008'),
          'substitution', 'and hangs off a substitution event');

select is(public.undo_last('60000000-0000-0000-0000-000000000008')->'batter'->>'player_id',
          'a0000000-0000-0000-0000-000000000002', 'undoing the pinch hit puts the original batter back');
select is((select e.undone_at is not null from public.substitutions s join public.game_events e on e.id = s.event_id
            where s.game_id = '60000000-0000-0000-0000-000000000008'),
          true, 'the substitution event is the one that was undone');

select public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
  'a0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-0000000000c1', 'pinch_hit', 'LF');
select is(public.record_pitch('60000000-0000-0000-0000-000000000008', 'ball')->>'balls',
          '1', 'the pinch hitter takes a ball');
select is((select pa.batter_id from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000008' and pa.pa_number_in_game = 2),
          'a0000000-0000-0000-0000-0000000000c1', 'the new plate appearance is the pinch hitter''s');

-- pinch hit in the middle of the count: the new hitter inherits it
select is(
  public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
    'a0000000-0000-0000-0000-0000000000c1', 'a0000000-0000-0000-0000-0000000000c2', 'pinch_hit', null
  ) - 'linescore' - 'on_deck' - 'in_hole' - 'runners' - 'version' - 'pitcher' - 'pitch_limit' - 'rest_rules' - 'pitcher_change_required' - 'end_reason',
  jsonb_build_object(
    'status', 'in_progress', 'inning', 1, 'half', 'top', 'outs', 0,
    'balls', 1, 'strikes', 0, 'fouls', 0,
    'score', jsonb_build_object('home', 0, 'away', 0),
    'batting_team_id', '33333333-3333-3333-3333-333333333333',
    'fielding_team_id', '22222222-2222-2222-2222-222222222222',
    'batter', jsonb_build_object('player_id', 'a0000000-0000-0000-0000-0000000000c2', 'batting_order', 2),
    'pa_open', true, 'pitch_number_in_pa', 1),
  'a pinch hitter in mid-count inherits the one-ball count');
select is((select pa.batter_id from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000008' and pa.pa_number_in_game = 2),
          'a0000000-0000-0000-0000-0000000000c2', 'and the open plate appearance is credited to him');

select is(public.undo_last('60000000-0000-0000-0000-000000000008')->'batter'->>'player_id',
          'a0000000-0000-0000-0000-0000000000c1', 'undoing the mid-count pinch hit restores the first pinch hitter');
select is((select pa.batter_id from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000008' and pa.pa_number_in_game = 2),
          'a0000000-0000-0000-0000-0000000000c1', 'in the plate appearance too');
select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->>'balls',
          '1', 'with the count untouched');

-- finish the walk: c1 on 1st, a1 forced to 2nd
do $$
begin
  for i in 1..3 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000008', 'ball');
  end loop;
end $$;
select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->'runners',
          jsonb_build_object('first', 'a0000000-0000-0000-0000-0000000000c1',
                             'second', 'a0000000-0000-0000-0000-000000000001', 'third', null),
          'g8 setup: the pinch hitter walked, a1 forced to second');

-- pinch run for a1 (on 2nd)
select is(
  public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
    'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-0000000000c3', 'pinch_run', null
  )->'runners'->>'second',
  'a0000000-0000-0000-0000-0000000000c3', 'a pinch runner takes his place on second');
select is((select player_id from public._lineup('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333')
            where batting_order = 1),
          'a0000000-0000-0000-0000-0000000000c3', 'and his lineup slot');

select is(
  public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'single', 'line', 0.5, 0.5, 0.3, 0.6,
    '[{"runner_id":"a0000000-0000-0000-0000-0000000000c3","from_base":2,"to_base":4,"is_out":false,"advance_reason":"hit"},
      {"runner_id":"a0000000-0000-0000-0000-0000000000c1","from_base":1,"to_base":2,"is_out":false,"advance_reason":"hit"},
      {"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb
  )->'score',
  '{"home":0,"away":1}'::jsonb, 'the pinch runner can be moved: he scores on the single');
select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->'batter'->>'batting_order',
          '4', 'and #4 is up');

-- courtesy runner for a3 (on 1st): he does not leave the game
select is(
  public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
    'a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-0000000000c4', 'courtesy_runner', null
  )->'runners'->>'first',
  'a0000000-0000-0000-0000-0000000000c4', 'a courtesy runner takes the base');
select is((select player_id from public._lineup('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333')
            where batting_order = 3),
          'a0000000-0000-0000-0000-000000000003', 'but the replaced player keeps his lineup slot');

-- validation
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
      'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000005', 'pinch_hit', null)$$,
  '22023', null, 'a player who is no longer in the lineup cannot be replaced');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
      'a0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000006', 'pinch_hit', null)$$,
  '22023', null, 'a player already in the lineup cannot come in');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
      'a0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-0000000000c4', 'swap', null)$$,
  '22023', null, 'an unknown sub_type is rejected');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
      'a0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-0000000000c2', 'defensive', 'XX')$$,
  '22023', null, 'an unknown position is rejected');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
      'a0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-0000000000c2', 'pinch_run', null)$$,
  '22023', null, 'a pinch runner needs a player who is on base');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
      'a0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000005', 'pinch_hit', null)$$,
  '22023', null, 'a player cannot replace himself');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333',
      'a0000000-0000-0000-0000-000000000005', null, 'pinch_hit', null)$$,
  '22023', null, 'a missing player_in is rejected');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000008', '44444444-4444-4444-4444-444444444444',
      'a0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-0000000000c2', 'pinch_hit', null)$$,
  '22023', null, 'a team that is not in this game is rejected');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000008', '22222222-2222-2222-2222-222222222222',
      'b0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-0000000000d1', 'pitching_change', 'P')$$,
  '22023', null, 'a pitching change must replace the pitcher in the game');
select is((select count(*)::int from public.substitutions where game_id = '60000000-0000-0000-0000-000000000008'),
          5, 'refused substitutions wrote nothing: three pinch hits (two undone), a pinch run and a courtesy runner = 5');

-- pitching change (home fields). First leave an empty plate appearance open
-- for the pitching change to hand to the new pitcher. Undoing a lone pitch no
-- longer leaves one (20261016000400), so open it directly, as data written
-- before that migration can still have one.
select is((public._ensure_pa('60000000-0000-0000-0000-000000000008')).batting_order::int,
          4, 'g8 setup: #4 is at the plate with no pitches thrown');

select is(
  public.substitute('60000000-0000-0000-0000-000000000008', '22222222-2222-2222-2222-222222222222',
    'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-0000000000d1', 'pitching_change', 'P'
  )->>'pa_open',
  'true', 'a pitching change leaves the plate appearance open');
select is((select count(*)::int from public.pitching_appearances
            where game_id = '60000000-0000-0000-0000-000000000008'
              and team_id = '22222222-2222-2222-2222-222222222222'),
          2, 'the home team now has two pitching appearances');
select is((select string_agg(pitcher_id::text, ',') from public.pitching_appearances
            where game_id = '60000000-0000-0000-0000-000000000008'
              and team_id = '22222222-2222-2222-2222-222222222222' and exited_event_id is null),
          'b0000000-0000-0000-0000-0000000000d1', 'exactly one is open, and it is the new pitcher');
select is((select count(*)::int from public.pitching_appearances
            where game_id = '60000000-0000-0000-0000-000000000008'
              and team_id = '33333333-3333-3333-3333-333333333333' and exited_event_id is null),
          1, 'the other team''s appearance is untouched');
select is((select app.exited_event_id = s.event_id from public.pitching_appearances app
             join public.substitutions s on s.game_id = app.game_id and s.sub_type = 'pitching_change'
            where app.pitcher_id = 'b0000000-0000-0000-0000-000000000001' and app.game_id = '60000000-0000-0000-0000-000000000008'),
          true, 'the old appearance exits on the substitution event');
select is((select app.entered_event_id = s.event_id and app.entered_in_inning = 1
             from public.pitching_appearances app
             join public.substitutions s on s.game_id = app.game_id and s.sub_type = 'pitching_change'
            where app.pitcher_id = 'b0000000-0000-0000-0000-0000000000d1' and app.game_id = '60000000-0000-0000-0000-000000000008'),
          true, 'and the new one enters on it, in the 1st inning');
select is((select player_id from public._lineup('60000000-0000-0000-0000-000000000008', '22222222-2222-2222-2222-222222222222')
            where batting_order = 1),
          'b0000000-0000-0000-0000-0000000000d1', 'the new pitcher takes the old pitcher''s batting slot');
select is((select pa.pitcher_id from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000008'
            order by pa.pa_number_in_game desc limit 1),
          'b0000000-0000-0000-0000-0000000000d1', 'the open plate appearance, with no pitches thrown, is now his');

select is(public.undo_last('60000000-0000-0000-0000-000000000008')->>'pa_open',
          'true', 'undoing the pitching change');
select is((select string_agg(pitcher_id::text, ',') from public.pitching_appearances
            where game_id = '60000000-0000-0000-0000-000000000008'
              and team_id = '22222222-2222-2222-2222-222222222222' and exited_event_id is null),
          'b0000000-0000-0000-0000-000000000001', 'reopens the old pitcher''s appearance as the one open appearance');
select is((select pa.pitcher_id from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000008'
            order by pa.pa_number_in_game desc limit 1),
          'b0000000-0000-0000-0000-000000000001', 'and hands the open plate appearance back to him');
select is((select player_id from public._lineup('60000000-0000-0000-0000-000000000008', '22222222-2222-2222-2222-222222222222')
            where batting_order = 1),
          'b0000000-0000-0000-0000-000000000001', 'and his batting slot');

select public.substitute('60000000-0000-0000-0000-000000000008', '22222222-2222-2222-2222-222222222222',
  'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-0000000000d1', 'pitching_change', 'P');
select is((select count(*)::int from public.pitching_appearances
            where game_id = '60000000-0000-0000-0000-000000000008'
              and team_id = '22222222-2222-2222-2222-222222222222' and exited_event_id is null),
          1, 'making the change again still leaves exactly one open appearance');

select public.record_pitch('60000000-0000-0000-0000-000000000008', 'swinging_strike');
select public.record_pitch('60000000-0000-0000-0000-000000000008', 'swinging_strike');
select public.record_pitch('60000000-0000-0000-0000-000000000008', 'swinging_strike');
select is((select outs_recorded::int from public.v_pitching_stats
            where game_id = '60000000-0000-0000-0000-000000000008'
              and player_id = 'b0000000-0000-0000-0000-0000000000d1'),
          1, 'the strikeout after the change is credited to the new pitcher');

-- Rows the RPCs wrote must sit in the fixture game, in a team that plays in it,
-- and in the fixture league (the non-empty guards keep this from passing on
-- zero rows; RLS hides any other league's rows from the caller anyway).
select ok((select count(*) filter (where s.game_id = '60000000-0000-0000-0000-000000000008') > 0
              and count(*) filter (where g.league_id is distinct from 'ee000000-0000-0000-0000-00000000000a'
                                      or s.team_id not in (g.home_team_id, g.away_team_id)) = 0
             from public.substitutions s
             left join public.games g on g.id = s.game_id)
          and (select count(*) filter (where pa.game_id = '60000000-0000-0000-0000-000000000008') > 0
              and count(*) filter (where g.league_id is distinct from 'ee000000-0000-0000-0000-00000000000a'
                                      or pa.team_id not in (g.home_team_id, g.away_team_id)) = 0
             from public.pitching_appearances pa
             left join public.games g on g.id = pa.game_id),
          'every inserted row sits in a game of the fixture league, on a team playing in it');

-- ============================================================
-- g9: end_game
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000009');
select public.record_pitch('60000000-0000-0000-0000-000000000009', 'ball');

select is(public.end_game('60000000-0000-0000-0000-000000000009')->>'status',
          'final', 'end_game returns a final state');
select is((select status from public.games where id = '60000000-0000-0000-0000-000000000009'),
          'final', 'and sets the game to final');
select is((select count(*)::int from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000009'
              and event_type = 'game_end' and half_inning_id is null and undone_at is null),
          1, 'one game_end event is written');
select is((select event_type from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000009' order by seq desc limit 1),
          'game_end', 'and it is the last event in the log');

select throws_ok(
  $$select public.end_game('60000000-0000-0000-0000-000000000009')$$,
  '55000', null, 'end_game refuses a game that is already final');
select throws_ok(
  $$select public.record_pitch('60000000-0000-0000-0000-000000000009', 'ball')$$,
  '55000', null, 'a final game takes no more pitches');
select throws_ok(
  $$select public.undo_last('60000000-0000-0000-0000-000000000009')$$,
  '55000', null, 'a final game cannot be undone');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000009', '33333333-3333-3333-3333-333333333333',
      'a0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-0000000000c1', 'pinch_hit', null)$$,
  '55000', null, 'a final game takes no substitutions');

-- ============================================================
-- g10: never started, and unknown games
-- ============================================================
select throws_ok(
  $$select public.end_game('60000000-0000-0000-0000-000000000010')$$,
  '55000', null, 'end_game refuses a game that has not been started');
select throws_ok(
  $$select public.undo_last('60000000-0000-0000-0000-000000000010')$$,
  '55000', null, 'undo_last refuses a game that has not been started');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000010', '33333333-3333-3333-3333-333333333333',
      'a0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-0000000000c1', 'pinch_hit', null)$$,
  '55000', null, 'substitute refuses a game that has not been started');

select throws_ok(
  $$select public.end_game('60000000-0000-0000-0000-000000000099')$$,
  'P0002', null, 'end_game reports an unknown game');
select throws_ok(
  $$select public.undo_last('60000000-0000-0000-0000-000000000099')$$,
  'P0002', null, 'undo_last reports an unknown game');
select throws_ok(
  $$select public.substitute('60000000-0000-0000-0000-000000000099', '33333333-3333-3333-3333-333333333333',
      'a0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-0000000000c1', 'pinch_hit', null)$$,
  'P0002', null, 'substitute reports an unknown game');

reset role;
select * from finish();
rollback;
