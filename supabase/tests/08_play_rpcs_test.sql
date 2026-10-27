-- ============================================================
-- Play RPCs: record_ball_in_play and record_free_base.
--
-- Every scenario gets its own game so state never leaks between them:
--   g1  single, runner on 1st advances 1 -> 3
--   g2  ground-ball double play
--   g3  ground out as the third out: no unforced run, the half flips, and the
--       lineup does not skip a batter afterwards
--   g4  home run with the bases loaded
--   g5  hit by pitch with the bases loaded
--   g6  intentional walks
--   g7  hit landing coordinates are clamped to 0..1; pitch zones are stored as given
--   g8  validation guards
--   g9  never started
--   g10 undoing a ball in play
--
-- Everything below the fixtures runs as `authenticated`: the RPCs are SECURITY
-- INVOKER, so RLS (league commissioner membership) must hold for every write.
-- ============================================================

begin;

-- These tests assume an empty database; clear the dev seed (rolled back with the transaction).
truncate table public.leagues cascade;
select plan(93);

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

-- Games 60000000-0000-0000-0000-0000000000NN, NN = 01..10.
-- Each game on its own day: a pitcher may pitch one game a day (D-51).
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, status, ruleset_snapshot, scheduled_at)
select ('60000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       'ee000000-0000-0000-0000-00000000000a', 'ee000000-0000-0000-0000-00000000005a',
       '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
       'scheduled', '{}'::jsonb, '2026-01-01 18:00+00'::timestamptz + make_interval(days => n)
from generate_series(1, 10) as n;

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

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

-- ------------------------------------------------------------
-- Privileges
-- ------------------------------------------------------------
select ok(has_function_privilege('authenticated',
  'public.record_ball_in_play(uuid,text,text,numeric,numeric,numeric,numeric,jsonb,int,bigint,jsonb)', 'execute'),
  'authenticated can execute record_ball_in_play');
select ok(has_function_privilege('authenticated',
  'public.record_free_base(uuid,text,numeric,numeric,bigint)', 'execute'),
  'authenticated can execute record_free_base');
select ok(not has_function_privilege('anon',
  'public.record_ball_in_play(uuid,text,text,numeric,numeric,numeric,numeric,jsonb,int,bigint,jsonb)', 'execute'),
  'anon cannot execute record_ball_in_play');
select ok(not has_function_privilege('anon',
  'public.record_free_base(uuid,text,numeric,numeric,bigint)', 'execute'),
  'anon cannot execute record_free_base');
select ok(not has_function_privilege('anon', 'public._ensure_pa(uuid)', 'execute'),
  'anon cannot execute the new internal helper');

-- ============================================================
-- g1: a single; the runner on 1st takes an extra base to 3rd
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000001');
do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000001', 'ball');
  end loop;
end $$;

select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->'runners'->>'first',
          'a0000000-0000-0000-0000-000000000001', 'g1 setup: away #1 walked and stands on 1st');

select is(
  public.record_ball_in_play('60000000-0000-0000-0000-000000000001', 'single', 'line',
    0.5, 0.5, 0.3, 0.6,
    '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":1,"to_base":3,"is_out":false,"advance_reason":"hit"},
      {"runner_id":"a0000000-0000-0000-0000-000000000002","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb
  )->'runners',
  jsonb_build_object('first',  'a0000000-0000-0000-0000-000000000002',
                     'second', null,
                     'third',  'a0000000-0000-0000-0000-000000000001'),
  'a single with the runner going 1st to 3rd leaves runners on 1st and 3rd');

select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->>'pa_open',
          'false', 'a ball in play closes the plate appearance');
select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->'batter'->>'batting_order',
          '3', 'the next batter is up after the single');
select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->>'outs',
          '0', 'a single records no out');
select is(public.get_game_state('60000000-0000-0000-0000-000000000001')->'score',
          '{"home":0,"away":0}'::jsonb, 'nobody scored on the single');

select is((select pa.result || '/' || pa.is_complete::text from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000001' and pa.pa_number_in_game = 2),
          'single/true', 'the plate appearance closes with result single');

select is((select pl.play_type || '/' || pl.batted_ball_type || '/' || pl.outs_recorded
             from public.plays pl join public.plate_appearances pa on pa.id = pl.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000001' and pa.pa_number_in_game = 2),
          'hit/line/0', 'a single is a hit play with its batted ball type and no outs');

select is((select p.outcome || '/' || p.pitch_number from public.pitches p
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000001' and pa.pa_number_in_game = 2),
          'in_play/1', 'the ball in play is recorded as an in_play pitch');

select is((select string_agg(e.event_type, ',' order by e.seq)
             from public.plate_appearances pa
             join public.game_events e on e.id in (pa.start_event_id, pa.result_event_id,
                    (select p.event_id from public.pitches p where p.plate_appearance_id = pa.id))
            where pa.game_id = '60000000-0000-0000-0000-000000000001' and pa.pa_number_in_game = 2),
          'pa_start,ball_in_play,pa_end', 'the at-bat writes pa_start, ball_in_play, pa_end events in order');

select is((select pa.result_event_id from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000001' and pa.pa_number_in_game = 2),
          (select pl.event_id from public.plays pl join public.plate_appearances pa on pa.id = pl.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000001' and pa.pa_number_in_game = 2),
          'the play hangs off the pa_end event, so undoing that one event takes the play with it');

select is((select string_agg(ra.from_base || '>' || ra.to_base, ',' order by ra.from_base)
             from public.runner_advances ra join public.plays pl on pl.id = ra.play_id
             join public.plate_appearances pa on pa.id = pl.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000001' and pa.pa_number_in_game = 2),
          '0>1,1>3', 'both runner advances are stored against the play');

select is((select h.landing_x::text || '/' || h.landing_y::text || '/' || h.trajectory
             from public.hit_locations h join public.plays pl on pl.id = h.play_id
             join public.plate_appearances pa on pa.id = pl.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000001' and pa.pa_number_in_game = 2),
          '0.300/0.600/line', 'the hit location is stored with the batted ball type as trajectory');

select is((select p.zone_x::text || '/' || p.zone_y::text from public.pitches p
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000001' and pa.pa_number_in_game = 2),
          '0.500/0.500', 'the in-play pitch keeps its zone location');

select is((select pa.rbi::int from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000001' and pa.pa_number_in_game = 2),
          0, 'rbi defaults to 0');

-- Rows the RPCs wrote must sit in the fixture game, and every game they hang off
-- must be in the fixture league (the non-empty guard keeps this from passing
-- on zero rows; RLS hides any other league's rows from the caller anyway).
select ok((select count(*) filter (where pl.game_id = '60000000-0000-0000-0000-000000000001') > 0
              and count(*) filter (where g.league_id is distinct from 'ee000000-0000-0000-0000-00000000000a') = 0
             from public.runner_advances ra
             join public.plays pl on pl.id = ra.play_id
             left join public.games g on g.id = pl.game_id),
          'every inserted row sits in a game of the fixture league');

-- ============================================================
-- g2: ground-ball double play
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000002');
do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000002', 'ball');
  end loop;
end $$;

select is(
  public.record_ball_in_play('60000000-0000-0000-0000-000000000002', 'double_play', 'ground',
    0.5, 0.5, 0.4, 0.3,
    '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":1,"is_out":true,"advance_reason":"forced"},
      {"runner_id":"a0000000-0000-0000-0000-000000000002","from_base":0,"is_out":true,"advance_reason":"forced"}]'::jsonb
  )->>'outs',
  '2', 'a ground-ball double play leaves two outs');

select is((select pl.outs_recorded::int from public.plays pl
             join public.plate_appearances pa on pa.id = pl.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000002' and pa.pa_number_in_game = 2),
          2, 'plays.outs_recorded counts every runner marked out');

select is((select string_agg(ra.out_number::text, ',' order by ra.out_number)
             from public.runner_advances ra join public.plays pl on pl.id = ra.play_id
            where pl.game_id = '60000000-0000-0000-0000-000000000002' and ra.is_out),
          '1,2', 'the outs are numbered 1 and 2');

select is(public.get_game_state('60000000-0000-0000-0000-000000000002')->'runners',
          jsonb_build_object('first', null, 'second', null, 'third', null),
          'the double play clears the bases');

select is((select pa.result from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000002' and pa.pa_number_in_game = 2),
          'double_play', 'the plate appearance result is double_play');

select is((select pl.play_type from public.plays pl
             join public.plate_appearances pa on pa.id = pl.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000002' and pa.pa_number_in_game = 2),
          'out', 'a double play is an out play');

select is((select outs_recorded::int from public.v_pitching_stats
            where game_id = '60000000-0000-0000-0000-000000000002'
              and player_id = 'b0000000-0000-0000-0000-000000000001'),
          2, 'v_pitching_stats credits the home pitcher with the two outs');

-- ============================================================
-- g3: a ground out as the third out
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000003');
-- Three walks load the bases (a1 on 3rd, a2 on 2nd, a3 on 1st); a4 and a5 strike out.
do $$
begin
  for i in 1..12 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000003', 'ball');
  end loop;
  for i in 1..6 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000003', 'swinging_strike');
  end loop;
end $$;

select is(public.get_game_state('60000000-0000-0000-0000-000000000003') - 'linescore' - 'batter' - 'on_deck' - 'in_hole'
            - 'version' - 'pitcher' - 'pitch_limit' - 'rest_rules' - 'pitcher_change_required' - 'end_reason',
  jsonb_build_object(
    'status', 'in_progress', 'inning', 1, 'half', 'top', 'outs', 2,
    'balls', 0, 'strikes', 0, 'fouls', 0,
    'score', jsonb_build_object('home', 0, 'away', 0),
    'runners', jsonb_build_object('first',  'a0000000-0000-0000-0000-000000000003',
                                  'second', 'a0000000-0000-0000-0000-000000000002',
                                  'third',  'a0000000-0000-0000-0000-000000000001'),
    'batting_team_id', '33333333-3333-3333-3333-333333333333',
    'fielding_team_id', '22222222-2222-2222-2222-222222222222',
    'pa_open', false, 'pitch_number_in_pa', 0),
  'g3 setup: bases loaded, two out, nobody scored');

select is(public.record_ball_in_play('60000000-0000-0000-0000-000000000003', 'groundout', 'ground',
    0.5, 0.5, 0.2, 0.2,
    '[{"runner_id":"a0000000-0000-0000-0000-000000000006","from_base":0,"is_out":true,"advance_reason":"forced"}]'::jsonb
  )->>'half',
  'bottom', 'a ground out for the third out flips to the bottom of the inning');

select is(public.get_game_state('60000000-0000-0000-0000-000000000003')->'score',
          '{"home":0,"away":0}'::jsonb, 'no run scores when the batter makes the third out');

select is(public.get_game_state('60000000-0000-0000-0000-000000000003')->>'outs',
          '0', 'the new half starts with no outs');

select is(public.get_game_state('60000000-0000-0000-0000-000000000003')->'runners',
          jsonb_build_object('first', null, 'second', null, 'third', null),
          'the new half starts with empty bases');

select is((select count(*)::int from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000003' and event_type = 'inning_end'),
          1, 'the third out writes one inning_end event');

select is((select count(*)::int from public.plate_appearances
            where game_id = '60000000-0000-0000-0000-000000000003' and result = 'inning_ended'),
          0, 'the third out closes the batter''s plate appearance with its real result, not inning_ended');

-- Home bats three strikeouts, back to the top of the 2nd: away #7 follows #6.
do $$
begin
  for i in 1..9 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000003', 'swinging_strike');
  end loop;
end $$;

select is(public.get_game_state('60000000-0000-0000-0000-000000000003')->'batter'->>'batting_order',
          '7', 'the top of the 2nd opens with away #7: the third-out batter is not skipped or repeated');

-- ============================================================
-- g4: a grand slam
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000004');
do $$
begin
  for i in 1..12 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000004', 'ball');
  end loop;
end $$;

select is(public.record_ball_in_play('60000000-0000-0000-0000-000000000004', 'home_run', 'fly',
    0.5, 0.5, 0.9, 0.9,
    '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":3,"to_base":4,"is_out":false,"advance_reason":"hit"},
      {"runner_id":"a0000000-0000-0000-0000-000000000002","from_base":2,"to_base":4,"is_out":false,"advance_reason":"hit"},
      {"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":1,"to_base":4,"is_out":false,"advance_reason":"hit"},
      {"runner_id":"a0000000-0000-0000-0000-000000000004","from_base":0,"to_base":4,"is_out":false,"advance_reason":"hit"}]'::jsonb,
    4
  )->'score',
  '{"home":0,"away":4}'::jsonb, 'a grand slam scores the batter and all three runners');

select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->'runners',
          jsonb_build_object('first', null, 'second', null, 'third', null),
          'the bases are empty after a home run');

select is((select runs from public.v_linescore
            where game_id = '60000000-0000-0000-0000-000000000004' and half = 'top'),
          4::bigint, 'v_linescore counts four runs');

select is((select pa.rbi::int from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000004' and pa.pa_number_in_game = 4),
          4, 'p_rbi is stored on the plate appearance');

select is((select pl.runs_scored::int from public.plays pl
             join public.plate_appearances pa on pa.id = pl.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000004' and pa.pa_number_in_game = 4),
          4, 'plays.runs_scored records the four runs');

select is((select hits from public.v_linescore
            where game_id = '60000000-0000-0000-0000-000000000004' and half = 'top'),
          1::bigint, 'v_linescore counts the home run as a hit');

select is(public.get_game_state('60000000-0000-0000-0000-000000000004')->'batter'->>'batting_order',
          '5', 'away #5 is up after the home run');

-- ============================================================
-- g5: hit by pitch with the bases loaded
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000005');
do $$
begin
  for i in 1..12 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000005', 'ball');
  end loop;
end $$;

select is(public.record_free_base('60000000-0000-0000-0000-000000000005', 'hbp', 0.4, 0.6)->'score',
          '{"home":0,"away":1}'::jsonb, 'a hit batsman with the bases loaded forces in a run');

select is(public.get_game_state('60000000-0000-0000-0000-000000000005')->'runners',
  jsonb_build_object('first',  'a0000000-0000-0000-0000-000000000004',
                     'second', 'a0000000-0000-0000-0000-000000000003',
                     'third',  'a0000000-0000-0000-0000-000000000002'),
  'after the forced run the bases are still loaded, the run-scorer gone');

select is((select pl.play_type from public.plays pl
             join public.plate_appearances pa on pa.id = pl.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000005' and pa.pa_number_in_game = 4),
          'hit_by_pitch', 'the hit by pitch is a plays row of type hit_by_pitch');

select is((select string_agg(ra.from_base || '>' || ra.to_base, ',' order by ra.from_base)
             from public.runner_advances ra join public.plays pl on pl.id = ra.play_id
             join public.plate_appearances pa on pa.id = pl.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000005' and pa.pa_number_in_game = 4),
          '0>1,1>2,2>3,3>4', 'the batter and every forced runner advance one base');

select is((select pa.result || '/' || pa.rbi || '/' || pa.is_complete
             from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000005' and pa.pa_number_in_game = 4),
          'hbp/1/true', 'the plate appearance closes with result hbp and a bases-loaded RBI');

select is((select p.outcome || '/' || p.pitch_number || '/' || p.zone_x || '/' || p.zone_y
             from public.pitches p join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000005' and pa.pa_number_in_game = 4),
          'hit_by_pitch/1/0.400/0.600', 'a hit_by_pitch pitch row exists with the zone location and is pitch number 1');

select is((select e.event_type from public.pitches p
             join public.game_events e on e.id = p.event_id
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000005' and pa.pa_number_in_game = 4),
          'pitch', 'the hit-by-pitch ball is a pitch event');

select is((select v.hbp::int from public.v_batting_stats v
            where v.game_id = '60000000-0000-0000-0000-000000000005'
              and v.player_id = 'a0000000-0000-0000-0000-000000000004'),
          1, 'v_batting_stats counts the hit by pitch');

select is(public.get_game_state('60000000-0000-0000-0000-000000000005')->'batter'->>'batting_order',
          '5', 'the next batter is up after the hit by pitch');

-- HBP in the middle of a count: the pitch is numbered after the earlier pitches.
select public.record_pitch('60000000-0000-0000-0000-000000000005', 'called_strike');
select public.record_free_base('60000000-0000-0000-0000-000000000005', 'hbp');
select is((select p.pitch_number::int from public.pitches p
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000005' and pa.pa_number_in_game = 5
              and p.outcome = 'hit_by_pitch'),
          2, 'a hit by pitch after a called strike is pitch number 2');
select is((select p.strikes_before::int from public.pitches p
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000005' and pa.pa_number_in_game = 5
              and p.outcome = 'hit_by_pitch'),
          1, 'and it carries the count at release');

-- A hit by pitch stores its zone exactly as given, even off the plate.
select public.record_free_base('60000000-0000-0000-0000-000000000005', 'hbp', 1.4, -0.2);
select is((select p.zone_x::text || '/' || p.zone_y::text from public.pitches p
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000005' and pa.pa_number_in_game = 6
              and p.outcome = 'hit_by_pitch'),
          '1.400/-0.200', 'a hit by pitch stores its zone as given, unclamped');

-- ============================================================
-- g6: intentional walks (no pitches are thrown)
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000006');

select is(public.record_free_base('60000000-0000-0000-0000-000000000006', 'intentional_walk')->'runners'->>'first',
          'a0000000-0000-0000-0000-000000000001', 'an intentional walk puts the batter on first');

select is((select pa.result || '/' || pa.is_complete from public.plate_appearances pa
            where pa.game_id = '60000000-0000-0000-0000-000000000006' and pa.pa_number_in_game = 1),
          'intentional_walk/true', 'the plate appearance closes with result intentional_walk');

select is((select count(*)::int from public.pitches p
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000006'),
          0, 'an intentional walk records no pitches');

select is((select pl.play_type from public.plays pl
             join public.plate_appearances pa on pa.id = pl.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000006' and pa.pa_number_in_game = 1),
          'walk', 'an intentional walk is a plays row of type walk');

select is(public.record_free_base('60000000-0000-0000-0000-000000000006', 'intentional_walk')->'runners',
          jsonb_build_object('first',  'a0000000-0000-0000-0000-000000000002',
                             'second', 'a0000000-0000-0000-0000-000000000001',
                             'third',  null),
          'a second intentional walk forces the first runner to 2nd');

select is((select v.bb::int from public.v_batting_stats v
            where v.game_id = '60000000-0000-0000-0000-000000000006'
              and v.player_id = 'a0000000-0000-0000-0000-000000000001'),
          1, 'v_batting_stats counts the intentional walk as a walk');

-- An intentional walk mid-count still closes the plate appearance.
select public.record_pitch('60000000-0000-0000-0000-000000000006', 'ball');
select is(public.record_free_base('60000000-0000-0000-0000-000000000006', 'intentional_walk')->>'pa_open',
          'false', 'an intentional walk issued mid-count closes the plate appearance');

-- ============================================================
-- g7: hit-location coordinates are clamped to 0..1, never rejected; pitch
--     zone coordinates are stored exactly as given (outside 0..1 = off the plate)
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000007');

select lives_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000007', 'single', 'fly',
      1.4, -0.2, 1.4, -0.3,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb)$$,
  'out-of-range coordinates do not fail the call');

select is((select h.landing_x::text || '/' || h.landing_y::text
             from public.hit_locations h join public.plays pl on pl.id = h.play_id
            where pl.game_id = '60000000-0000-0000-0000-000000000007'),
          '1.000/0.000', 'landing coordinates 1.4 and -0.3 are stored as 1.000 and 0.000');

select is((select p.zone_x::text || '/' || p.zone_y::text from public.pitches p
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000007'),
          '1.400/-0.200', 'pitch zone coordinates are stored as given: an in-play pitch at 1.4 is off the plate, not clamped');

select public.record_ball_in_play('60000000-0000-0000-0000-000000000007', 'single', 'fly',
  null, null, 0.5, 0.5,
  '[{"runner_id":"a0000000-0000-0000-0000-000000000002","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"},
    {"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":1,"to_base":2,"is_out":false,"advance_reason":"hit"}]'::jsonb);
select is((select p.zone_x is null from public.pitches p
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000007' and pa.pa_number_in_game = 2),
          true, 'a missing zone stays null rather than being clamped to 0');

select public.record_ball_in_play('60000000-0000-0000-0000-000000000007', 'flyout', 'fly',
  null, null, null, null,
  '[{"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":0,"is_out":true,"advance_reason":"forced"}]'::jsonb);
select is((select count(*)::int from public.hit_locations h join public.plays pl on pl.id = h.play_id
            where pl.game_id = '60000000-0000-0000-0000-000000000007'),
          2, 'no hit location is written when no landing spot is given');

-- record_pitch stores zones as given too, so one convention covers every outcome.
select public.record_pitch('60000000-0000-0000-0000-000000000007', 'ball', 1.4, -0.2);
select is((select p.zone_x::text || '/' || p.zone_y::text from public.pitches p
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000007' and p.outcome = 'ball'),
          '1.400/-0.200', 'record_pitch stores an off-the-plate zone as given');

-- ============================================================
-- g8: validation guards
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000008');
do $$
begin
  for i in 1..8 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000008', 'ball');
  end loop;
end $$;
-- a1 on 2nd, a2 on 1st, a3 at the plate.

select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'single', 'ground', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":2,"to_base":1,"is_out":false,"advance_reason":"hit"},
        {"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb)$$,
  '22023', null, 'a runner moving backwards is rejected');

select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'single', 'ground', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000002","from_base":1,"to_base":2,"is_out":false,"advance_reason":"hit"},
        {"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb)$$,
  '22023', null, 'two runners ending on the same base are rejected');

select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'single', 'ground', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000005","from_base":1,"to_base":2,"is_out":false,"advance_reason":"hit"},
        {"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb)$$,
  '22023', null, 'an advance for a runner who is not on that base is rejected');

select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'single', 'ground', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000002","from_base":1,"to_base":2,"is_out":false,"advance_reason":"hit"}]'::jsonb)$$,
  '22023', null, 'advances without a batter row are rejected');

select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'single', 'ground', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000004","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb)$$,
  '22023', null, 'the batter row must be the batter at the plate');

select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'bunt_single', 'ground', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb)$$,
  '22023', null, 'an unknown result is rejected');

select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'single', 'slider', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb)$$,
  '22023', null, 'an unknown batted ball type is rejected');

select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'single', 'ground', 0.5, 0.5, 0.5, 0.5,
      '{"runner_id":"a0000000-0000-0000-0000-000000000003"}'::jsonb)$$,
  '22023', null, 'p_advances must be a JSON array');

select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'single', 'ground', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000003","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb, 5)$$,
  '22023', null, 'rbi above 4 is rejected');

select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->>'pa_open',
          'false', 'refused calls leave no half-written plate appearance behind');
select is((select count(*)::int from public.game_events
            where game_id = '60000000-0000-0000-0000-000000000008' and event_type = 'ball_in_play'),
          0, 'refused calls write no events');

-- Two out: a3 and a4 strike out. a5 is at the plate with a1 on 2nd and a2 on 1st.
do $$
begin
  for i in 1..6 loop
    perform public.record_pitch('60000000-0000-0000-0000-000000000008', 'swinging_strike');
  end loop;
end $$;

select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'triple_play', 'ground', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":2,"is_out":true,"advance_reason":"forced"},
        {"runner_id":"a0000000-0000-0000-0000-000000000002","from_base":1,"is_out":true,"advance_reason":"forced"},
        {"runner_id":"a0000000-0000-0000-0000-000000000005","from_base":0,"is_out":true,"advance_reason":"forced"}]'::jsonb)$$,
  '22023', null, 'more than three outs in the half inning is rejected');

select is(public.get_game_state('60000000-0000-0000-0000-000000000008')->>'outs',
          '2', 'and the rejected play leaves the outs at two');

-- Exactly three outs is fine: one more out ends the inning.
select is(public.record_ball_in_play('60000000-0000-0000-0000-000000000008', 'groundout', 'ground', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000005","from_base":0,"is_out":true,"advance_reason":"forced"}]'::jsonb
  )->>'half', 'bottom', 'a play that makes exactly the third out is accepted');

-- ============================================================
-- g9: never started
-- ============================================================
select throws_ok(
  $$select public.record_ball_in_play('60000000-0000-0000-0000-000000000009', 'single', 'ground', 0.5, 0.5, 0.5, 0.5,
      '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":0,"to_base":1,"is_out":false,"advance_reason":"hit"}]'::jsonb)$$,
  '55000', null, 'record_ball_in_play refuses a game that has not been started');

select throws_ok(
  $$select public.record_free_base('60000000-0000-0000-0000-000000000009', 'hbp')$$,
  '55000', null, 'record_free_base refuses a game that has not been started');

select throws_ok(
  $$select public.record_free_base('60000000-0000-0000-0000-000000000006', 'walk')$$,
  '22023', null, 'record_free_base rejects an unknown kind');

select throws_ok(
  $$select public.record_free_base('60000000-0000-0000-0000-000000000099', 'hbp')$$,
  'P0002', null, 'record_free_base reports an unknown game');

-- ============================================================
-- g10: undoing a ball in play
-- ============================================================
select public.start_game('60000000-0000-0000-0000-000000000010');
select public.record_ball_in_play('60000000-0000-0000-0000-000000000010', 'home_run', 'fly', 0.5, 0.5, 0.9, 0.9,
  '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":0,"to_base":4,"is_out":false,"advance_reason":"hit"}]'::jsonb, 0);

select is(public.get_game_state('60000000-0000-0000-0000-000000000010')->'score',
          '{"home":0,"away":1}'::jsonb, 'g10 setup: a solo home run scored');

update public.game_events set undone_at = now()
 where id in (select pa.result_event_id from public.plate_appearances pa
               where pa.game_id = '60000000-0000-0000-0000-000000000010'
              union
              select p.event_id from public.pitches p
                join public.plate_appearances pa on pa.id = p.plate_appearance_id
               where pa.game_id = '60000000-0000-0000-0000-000000000010');

select is(public.get_game_state('60000000-0000-0000-0000-000000000010')->'score',
          '{"home":0,"away":0}'::jsonb, 'undoing the pa_end and in-play events takes the run back');
select is(public.get_game_state('60000000-0000-0000-0000-000000000010')->>'pa_open',
          'true', 'and reopens the plate appearance');
select is(public.get_game_state('60000000-0000-0000-0000-000000000010')->'batter'->>'batting_order',
          '1', 'with the same batter at the plate');
select is(public.get_game_state('60000000-0000-0000-0000-000000000010')->>'pitch_number_in_pa',
          '0', 'and the in-play pitch no longer counts');

select is(public.record_ball_in_play('60000000-0000-0000-0000-000000000010', 'groundout', 'ground', 0.5, 0.5, 0.2, 0.2,
  '[{"runner_id":"a0000000-0000-0000-0000-000000000001","from_base":0,"is_out":true,"advance_reason":"forced"}]'::jsonb
  )->>'outs', '1', 'the reopened plate appearance can be scored again');

select is((select p.pitch_number::int from public.pitches p
             join public.plate_appearances pa on pa.id = p.plate_appearance_id
            where pa.game_id = '60000000-0000-0000-0000-000000000010'
              and p.event_id not in (select id from public.game_events where undone_at is not null)),
          2, 're-scoring numbers the new in-play pitch past the undone one');

reset role;
select * from finish();
rollback;
