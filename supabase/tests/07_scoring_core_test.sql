-- ============================================================
-- Scoring core RPCs: start_game, record_pitch, get_game_state.
--
-- Every scenario gets its own game so state never leaks between them:
--   g1 start_game + a plain walk
--   g2 start_game rejected (home team has no pitcher)
--   g3 counts, fouls, strikeouts, three outs flipping the half
--   g4 bases loaded + ball four
--   g5 runner on 2nd only + ball four
--   g6 an undone pitch no longer counts
--   g7 never started (record_pitch must refuse)
--   g8 undoing a walk reopens the plate appearance
--   g9 undoing a strikeout reopens the plate appearance
--
-- Everything below the fixtures runs as `authenticated`, because the RPCs are
-- SECURITY INVOKER and RLS (league commissioner membership) must hold for every write.
-- ============================================================

begin;

-- These tests assume an empty database; clear the dev seed (rolled back with the transaction).
truncate table public.leagues cascade;
select plan(72);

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

-- Nine players a team. Away = a0..01..09, home = b0..01..09.
insert into public.players (id, league_id, first_name, last_name)
select (p.prefix || n)::uuid, 'ee000000-0000-0000-0000-00000000000a', p.name, 'Player' || n
from (values ('a0000000-0000-0000-0000-00000000000', 'Away'),
             ('b0000000-0000-0000-0000-00000000000', 'Home')) as p(prefix, name),
     generate_series(1, 9) as n;

-- Each game on its own day: a pitcher may pitch one game a day (D-51).
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, status, ruleset_snapshot, scheduled_at)
select ('60000000-0000-0000-0000-00000000000' || n)::uuid,
       'ee000000-0000-0000-0000-00000000000a', 'ee000000-0000-0000-0000-00000000005a',
       '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
       'scheduled', '{}'::jsonb, '2026-01-01 18:00+00'::timestamptz + make_interval(days => n)
from generate_series(1, 9) as n;

-- Full 9-man lineups for both teams in every game. Batting order 1 pitches
-- (slot 'P'), which keeps the fixture small; nothing here depends on it.
-- The one exception is g2, whose HOME lineup has a DH where the pitcher goes.
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select g.id, t.team_id, n,
       (t.prefix || n)::uuid,
       case when g.id = '60000000-0000-0000-0000-000000000002'
                 and t.team_id = '22222222-2222-2222-2222-222222222222' and n = 1
            then 'DH'
            else (array['P','C','1B','2B','3B','SS','LF','CF','RF'])[n] end
from public.games g,
     (values ('22222222-2222-2222-2222-222222222222'::uuid, 'b0000000-0000-0000-0000-00000000000'),
             ('33333333-3333-3333-3333-333333333333'::uuid, 'a0000000-0000-0000-0000-00000000000')) as t(team_id, prefix),
     generate_series(1, 9) as n;

-- start_game needs every lineup player active on that team's roster in the
-- game's season (20261025000900_lineup_eligibility_and_archived_games.sql).
insert into public.roster_entries (team_id, season_id, player_id)
select distinct s.team_id, g.season_id, s.player_id
  from public.lineup_slots s join public.games g on g.id = s.game_id;

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

-- ------------------------------------------------------------
-- Privileges: the public RPCs are for signed-in users only.
-- ------------------------------------------------------------
select ok(has_function_privilege('authenticated', 'public.start_game(uuid, text)', 'execute'),
          'authenticated can execute start_game');
select ok(has_function_privilege('authenticated', 'public.record_pitch(uuid,text,numeric,numeric,bigint)', 'execute'),
          'authenticated can execute record_pitch');
select ok(has_function_privilege('authenticated', 'public.get_game_state(uuid)', 'execute'),
          'authenticated can execute get_game_state');
select ok(not has_function_privilege('anon', 'public.start_game(uuid, text)', 'execute'),
          'anon cannot execute start_game');
select ok(not has_function_privilege('anon', 'public.record_pitch(uuid,text,numeric,numeric,bigint)', 'execute'),
          'anon cannot execute record_pitch');
select ok(not has_function_privilege('anon', 'public.get_game_state(uuid)', 'execute'),
          'anon cannot execute get_game_state');
select ok(not has_function_privilege('anon', 'public._next_seq(uuid)', 'execute'),
          'anon cannot execute the internal helpers');

-- ============================================================
-- g1: start_game
-- ============================================================
select lives_ok(
  $$select public.start_game('60000000-0000-0000-0000-000000000001')$$,
  'start_game succeeds on a scheduled game with two full lineups');

select is((select status from public.games where id = '60000000-0000-0000-0000-000000000001'),
          'in_progress', 'start_game moves the game to in_progress');

select is((select count(*)::int from public.half_innings
            where game_id = '60000000-0000-0000-0000-000000000001'),
          1, 'start_game creates exactly one half inning');

select is((select inning_number::text || half from public.half_innings
            where game_id = '60000000-0000-0000-0000-000000000001'),
          '1top', 'the first half inning is the top of the 1st');

select is((select batting_team_id from public.half_innings
            where game_id = '60000000-0000-0000-0000-000000000001'),
          '33333333-3333-3333-3333-333333333333'::uuid, 'the away team bats in the top of the 1st');

select is((select fielding_team_id from public.half_innings
            where game_id = '60000000-0000-0000-0000-000000000001'),
          '22222222-2222-2222-2222-222222222222'::uuid, 'the home team fields in the top of the 1st');

select is((select count(*)::int from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000001' and event_type = 'game_start'),
          1, 'start_game writes one game_start event');

select is((select string_agg(team_id::text || ':' || pitcher_id::text, ',' order by team_id)
             from public.pitching_appearances
            where game_id = '60000000-0000-0000-0000-000000000001'),
          '22222222-2222-2222-2222-222222222222:b0000000-0000-0000-0000-000000000001,'
          '33333333-3333-3333-3333-333333333333:a0000000-0000-0000-0000-000000000001',
          'each team opens a pitching appearance for its P slot');

select throws_ok(
  $$select public.start_game('60000000-0000-0000-0000-000000000001')$$,
  '55000', null, 'start_game refuses a game that is no longer scheduled');

select throws_ok(
  $$select public.start_game('60000000-0000-0000-0000-000000000002')$$,
  '22023', null, 'start_game refuses a team with no pitcher in its lineup');

select is((select status from public.games where id = '60000000-0000-0000-0000-000000000002'),
          'scheduled', 'a refused start leaves the game scheduled');

select is(public.get_game_state('60000000-0000-0000-0000-000000000001') - 'linescore',
  jsonb_build_object(
    'status', 'in_progress', 'inning', 1, 'half', 'top', 'outs', 0,
    'balls', 0, 'strikes', 0, 'fouls', 0,
    'score', jsonb_build_object('home', 0, 'away', 0),
    'runners', jsonb_build_object('first', null, 'second', null, 'third', null),
    'batting_team_id', '33333333-3333-3333-3333-333333333333',
    'fielding_team_id', '22222222-2222-2222-2222-222222222222',
    'batter',   jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000001', 'batting_order', 1),
    'on_deck',  jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000002', 'batting_order', 2),
    'in_hole',  jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000003', 'batting_order', 3),
    'pa_open', false, 'pitch_number_in_pa', 0,
    'version', 1,
    'pitcher', jsonb_build_object('player_id', 'b0000000-0000-0000-0000-000000000001', 'pitches', 0),
    'pitch_limit', null, 'rest_rules', '[]'::jsonb, 'pitcher_change_required', false, 'end_reason', null),
  'get_game_state returns the exact GameState shape for a fresh game');

select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->'linescore',
          '[{"inning":1,"half":"top","runs":0}]'::jsonb,
          'the linescore lists the half innings played so far');

-- ------------------------------------------------------------
-- g1: ball four is a walk
-- ------------------------------------------------------------
select is(
  public.record_pitch('60000000-0000-0000-0000-000000000001', 'ball', 0.5, 0.25)->>'pa_open',
  'true', 'the first pitch opens a plate appearance');

select is((select zone_x::text || '/' || zone_y::text from public.pitches
            order by created_at limit 1),
          '0.500/0.250', 'the pitch location is stored');

select public.record_pitch('60000000-0000-0000-0000-000000000001', 'ball');
select is(public.record_pitch('60000000-0000-0000-0000-000000000001', 'ball')->>'balls',
          '3', 'three balls leave the plate appearance open at 3-0');

select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->>'pa_open',
          'true', 'a 3-0 count is still an open plate appearance');

select is(public.record_pitch('60000000-0000-0000-0000-000000000001', 'ball')->'runners'->>'first',
          'a0000000-0000-0000-0000-000000000001', 'ball four puts the batter on first base');

select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->>'pa_open',
          'false', 'ball four closes the plate appearance');

select is((select pa.result from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000001'),
          'walk', 'the plate appearance result is walk');

select is((select string_agg(p.balls_before::text, ',' order by p.pitch_number)
             from public.pitches p join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000001'),
          '0,1,2,3', 'balls_before is computed on the server, pitch by pitch');

select is((select count(*)::int from public.plays
            where game_id = '60000000-0000-0000-0000-000000000001'
              and play_type = 'walk' and plate_appearance_id is not null),
          1, 'the walk is recorded as a plays row of type walk');

select is((select string_agg(ra.from_base || '>' || ra.to_base, ',')
             from public.runner_advances ra join public.plays pl on pl.id = ra.play_id
            where pl.game_id = '60000000-0000-0000-0000-000000000001'),
          '0>1', 'a walk with the bases empty advances only the batter, 0 to 1');

select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->'batter'->>'batting_order',
          '2', 'the next batter is up after the walk');

-- ============================================================
-- g3: counts, fouls, strikeouts, and the half inning flipping
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000003');

-- PA 1 (away #1): two strikes, then a foul keeps the PA alive at 2 strikes.
select public.record_pitch('60000000-0000-0000-0000-000000000003', 'called_strike');
select public.record_pitch('60000000-0000-0000-0000-000000000003', 'swinging_strike');
select public.record_pitch('60000000-0000-0000-0000-000000000003', 'foul');

select is(public.get_game_state('60000000-0000-0000-0000-000000000003') - 'linescore' - 'score' - 'runners'
            - 'batter' - 'on_deck' - 'in_hole' - 'batting_team_id' - 'fielding_team_id'
            - 'status' - 'inning' - 'half' - 'balls' - 'version' - 'pitcher' - 'pitch_limit' - 'rest_rules' - 'pitcher_change_required' - 'end_reason',
  '{"outs":0,"strikes":2,"fouls":1,"pa_open":true,"pitch_number_in_pa":3}'::jsonb,
  'a foul with two strikes stays at two strikes, leaves the PA open, and counts the pitch');

select is(public.record_pitch('60000000-0000-0000-0000-000000000003', 'swinging_strike')->>'outs',
          '1', 'a swinging third strike records an out');

select is((select pa.result from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000003' and pa.pa_number_in_game = 1),
          'strikeout_swinging', 'the plate appearance result is strikeout_swinging');

select is((select count(*)::int from public.plays
            where game_id = '60000000-0000-0000-0000-000000000003'
              and play_type = 'out' and outs_recorded = 1),
          1, 'the strikeout is recorded as a one-out play so pitching stats see it');

select is(public.get_game_state('60000000-0000-0000-0000-000000000003')->>'strikes',
          '0', 'the count resets after the plate appearance ends');

-- PA 2 (away #2): a foul with fewer than two strikes adds a strike; a called
-- third strike is a strikeout looking.
select is(public.record_pitch('60000000-0000-0000-0000-000000000003', 'foul')->>'strikes',
          '1', 'a foul with fewer than two strikes adds a strike');
select public.record_pitch('60000000-0000-0000-0000-000000000003', 'called_strike');
select is(public.record_pitch('60000000-0000-0000-0000-000000000003', 'called_strike')->>'outs',
          '2', 'a called third strike records the second out');

select is((select pa.result from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000003' and pa.pa_number_in_game = 2),
          'strikeout_looking', 'the plate appearance result is strikeout_looking');

-- PA 3 (away #3): three foul tips; the third is strike three, and it is the
-- third out, so the half inning ends.
select public.record_pitch('60000000-0000-0000-0000-000000000003', 'foul_tip');
select public.record_pitch('60000000-0000-0000-0000-000000000003', 'foul_tip');
select public.record_pitch('60000000-0000-0000-0000-000000000003', 'foul_tip');

select is((select pa.result from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000003' and pa.pa_number_in_game = 3),
          'strikeout_swinging', 'a foul tip on two strikes is a swinging strikeout');

select is(public.get_game_state('60000000-0000-0000-0000-000000000003') - 'linescore' - 'score' - 'runners' - 'version' - 'pitcher' - 'pitch_limit' - 'rest_rules' - 'pitcher_change_required' - 'end_reason',
  jsonb_build_object(
    'status', 'in_progress', 'inning', 1, 'half', 'bottom', 'outs', 0,
    'balls', 0, 'strikes', 0, 'fouls', 0,
    'batting_team_id', '22222222-2222-2222-2222-222222222222',
    'fielding_team_id', '33333333-3333-3333-3333-333333333333',
    'batter',   jsonb_build_object('player_id', 'b0000000-0000-0000-0000-000000000001', 'batting_order', 1),
    'on_deck',  jsonb_build_object('player_id', 'b0000000-0000-0000-0000-000000000002', 'batting_order', 2),
    'in_hole',  jsonb_build_object('player_id', 'b0000000-0000-0000-0000-000000000003', 'batting_order', 3),
    'pa_open', false, 'pitch_number_in_pa', 0),
  'three outs flip to the bottom of the same inning, teams swapped, home lineup starting at #1');

select is((select count(*)::int from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000003' and event_type = 'inning_end'),
          1, 'the end of the half inning is recorded as an inning_end event');

select is((select count(*)::int from public.half_innings
            where game_id = '60000000-0000-0000-0000-000000000003'),
          2, 'the flip adds exactly one half inning');

-- Bottom of the 1st: three strikeouts (home #1-#3), back to the top of the 2nd.
do $$
begin
  for i in 1..9 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000003', 'swinging_strike');
  end loop;
end $$;

select is(public.get_game_state('60000000-0000-0000-0000-000000000003') - 'linescore' - 'score' - 'runners' - 'version' - 'pitcher' - 'pitch_limit' - 'rest_rules' - 'pitcher_change_required' - 'end_reason',
  jsonb_build_object(
    'status', 'in_progress', 'inning', 2, 'half', 'top', 'outs', 0,
    'balls', 0, 'strikes', 0, 'fouls', 0,
    'batting_team_id', '33333333-3333-3333-3333-333333333333',
    'fielding_team_id', '22222222-2222-2222-2222-222222222222',
    'batter',   jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000004', 'batting_order', 4),
    'on_deck',  jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000005', 'batting_order', 5),
    'in_hole',  jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000006', 'batting_order', 6),
    'pa_open', false, 'pitch_number_in_pa', 0),
  'the top of the 2nd resumes with the away #4 hitter, not #1');

select is(jsonb_array_length(public.get_game_state('60000000-0000-0000-0000-000000000003')->'linescore'),
          3, 'the linescore has a row for each half inning played');

select is((select outs_recorded::int || '/' || k::int from public.v_pitching_stats
            where game_id = '60000000-0000-0000-0000-000000000003'
              and player_id = 'b0000000-0000-0000-0000-000000000001'),
          '3/3', 'v_pitching_stats credits the home pitcher with three outs and three strikeouts');

-- ============================================================
-- g4: bases loaded + ball four forces in a run
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000004');
do $$
begin
  for i in 1..12 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000004', 'ball');
  end loop;
end $$;

select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->'runners',
  jsonb_build_object('first',  'a0000000-0000-0000-0000-000000000003',
                     'second', 'a0000000-0000-0000-0000-000000000002',
                     'third',  'a0000000-0000-0000-0000-000000000001'),
  'three walks load the bases, each runner pushed along by the next');

select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->'score',
          '{"home":0,"away":0}'::jsonb, 'no run has scored with the bases merely loaded');

do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000004', 'ball');
  end loop;
end $$;

select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->'score',
          '{"home":0,"away":1}'::jsonb, 'ball four with the bases loaded scores one run');

select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->'runners',
  jsonb_build_object('first',  'a0000000-0000-0000-0000-000000000004',
                     'second', 'a0000000-0000-0000-0000-000000000003',
                     'third',  'a0000000-0000-0000-0000-000000000002'),
  'after the forced run the bases are still loaded, the run-scorer gone');

select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->'linescore',
          '[{"inning":1,"half":"top","runs":1}]'::jsonb, 'v_linescore counts the forced run');

select is((select pa.rbi::int from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000004' and pa.pa_number_in_game = 4),
          1, 'the bases-loaded walk is credited as an RBI');

-- ============================================================
-- g5: a runner on 2nd only is not forced by ball four
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000005');
do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000005', 'ball');
  end loop;
end $$;

-- A stolen base moves away #1 from 1st to 2nd. Written the way Task 2 will.
do $$
declare
  v_event uuid;
  v_play  uuid;
begin
  insert into public.game_events (game_id, seq, event_type, half_inning_id)
  select '60000000-0000-0000-0000-000000000005', max(seq) + 1, 'baserunning',
         (select id from public.half_innings where game_id = '60000000-0000-0000-0000-000000000005')
    from public.game_events where game_id = '60000000-0000-0000-0000-000000000005'
  returning id into v_event;
  insert into public.plays (game_id, event_id, play_type)
  values ('60000000-0000-0000-0000-000000000005', v_event, 'stolen_base')
  returning id into v_play;
  insert into public.runner_advances (play_id, runner_id, from_base, to_base, advance_reason)
  values (v_play, 'a0000000-0000-0000-0000-000000000001', 1, 2, 'steal');
end $$;

select is(public.get_game_state('60000000-0000-0000-0000-000000000005')->'runners',
  jsonb_build_object('first', null, 'second', 'a0000000-0000-0000-0000-000000000001', 'third', null),
  'runners follow a stolen base from 1st to 2nd');

do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000005', 'ball');
  end loop;
end $$;

select is(public.get_game_state('60000000-0000-0000-0000-000000000005')->'runners',
  jsonb_build_object('first', 'a0000000-0000-0000-0000-000000000002',
                     'second', 'a0000000-0000-0000-0000-000000000001', 'third', null),
  'ball four with a runner on 2nd only does not move that runner');

select is(public.get_game_state('60000000-0000-0000-0000-000000000005')->'score',
          '{"home":0,"away":0}'::jsonb, 'and nobody scores');

-- ============================================================
-- g6: undone events never count
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000006');
select public.record_pitch('60000000-0000-0000-0000-000000000006', 'ball');
select public.record_pitch('60000000-0000-0000-0000-000000000006', 'ball');

update public.game_events set undone_at = now()
 where id = (select p.event_id from public.pitches p
              join public.plate_appearances pa on pa.id = p.plate_appearance_id
             where pa.game_id = '60000000-0000-0000-0000-000000000006' and p.pitch_number = 2);

select is(public.get_game_state('60000000-0000-0000-0000-000000000006')->>'balls',
          '1', 'an undone pitch is not counted');
select is(public.get_game_state('60000000-0000-0000-0000-000000000006')->>'pitch_number_in_pa',
          '1', 'an undone pitch is not counted in pitch_number_in_pa');
select is(public.record_pitch('60000000-0000-0000-0000-000000000006', 'ball')->>'balls',
          '2', 'recording after an undo does not collide with the undone pitch number');

-- ============================================================
-- g8: undoing ball four reopens the plate appearance
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000008');
do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000008', 'ball');
  end loop;
end $$;

-- Undo the 4th ball and the pa_end event that closed the walk.
update public.game_events set undone_at = now()
 where id in (select p.event_id from public.pitches p
                join public.plate_appearances pa on pa.id = p.plate_appearance_id
               where pa.game_id = '60000000-0000-0000-0000-000000000008' and p.pitch_number = 4
              union
              select pa.result_event_id from public.plate_appearances pa
               where pa.game_id = '60000000-0000-0000-0000-000000000008');

select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->>'pa_open',
          'true', 'undoing ball four reopens the plate appearance');
select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->>'balls',
          '3', 'undoing ball four restores the 3-0 count');
select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->'batter'->>'batting_order',
          '1', 'undoing ball four keeps the same batter at the plate');
select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->'runners'->'first',
          'null'::jsonb, 'undoing ball four takes the batter back off first base');

select is(public.record_pitch('60000000-0000-0000-0000-000000000008', 'ball')->'runners'->>'first',
          'a0000000-0000-0000-0000-000000000001', 're-walking the batter after the undo puts him on first again');
select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->>'pa_open',
          'false', 'and the plate appearance is closed again');

-- ============================================================
-- g9: undoing strike three reopens the plate appearance
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000009');
select public.record_pitch('60000000-0000-0000-0000-000000000009', 'called_strike');
select public.record_pitch('60000000-0000-0000-0000-000000000009', 'swinging_strike');
select public.record_pitch('60000000-0000-0000-0000-000000000009', 'swinging_strike');

update public.game_events set undone_at = now()
 where id in (select p.event_id from public.pitches p
                join public.plate_appearances pa on pa.id = p.plate_appearance_id
               where pa.game_id = '60000000-0000-0000-0000-000000000009' and p.pitch_number = 3
              union
              select pa.result_event_id from public.plate_appearances pa
               where pa.game_id = '60000000-0000-0000-0000-000000000009');

select is(public.get_game_state('60000000-0000-0000-0000-000000000009')->>'pa_open',
          'true', 'undoing strike three reopens the plate appearance');
select is(public.get_game_state('60000000-0000-0000-0000-000000000009')->>'strikes',
          '2', 'undoing strike three restores the two-strike count');
select is(public.get_game_state('60000000-0000-0000-0000-000000000009')->>'outs',
          '0', 'undoing strike three takes the out back');
select is(public.get_game_state('60000000-0000-0000-0000-000000000009')->'batter'->>'batting_order',
          '1', 'undoing strike three keeps the same batter at the plate');

select is(public.record_pitch('60000000-0000-0000-0000-000000000009', 'called_strike')->>'outs',
          '1', 'striking the batter out again after the undo records one out');
select is((select pa.result from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000009' and pa.pa_number_in_game = 1),
          'strikeout_looking', 'the reopened plate appearance closes with the new result');

-- ============================================================
-- Guards
-- ============================================================
select throws_ok(
  $$select public.record_pitch('60000000-0000-0000-0000-000000000006', 'bunt')$$,
  '22023', null, 'record_pitch rejects an unknown outcome');

select throws_ok(
  $$select public.record_pitch('60000000-0000-0000-0000-000000000007', 'ball')$$,
  '55000', null, 'record_pitch refuses a game that has not been started');

reset role;
select * from finish();
rollback;
