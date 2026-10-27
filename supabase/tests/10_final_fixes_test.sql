-- ============================================================
-- Final fixes (20261016000400_final_fixes.sql), plus lineup wrap coverage.
--
-- Every scenario gets its own game so state never leaks between them:
--   g1  pitching change to the shortstop (a player already in the lineup)
--   g2  pitching change refusals: the player going out is not the pitcher;
--       other sub types still refuse a player already in the lineup
--   g3  pitching change from a pitcher with no batting slot (he was pinch-hit
--       for, as in a DH-style lineup) to a lineup player
--   g4  undo of a lone pitch takes its empty plate appearance; the next undo
--       reaches the previous at-bat
--   g5  undo of one pitch of two keeps the plate appearance
--   g6  undo of a lone pitch never jumps over a live substitution made after
--       the plate appearance started
--   g7  9-man lineup: on deck / in the hole wrap from #8 / #9 to #1 / #2
--   g8  10-man lineup bats 1..10 and back to 1
--
-- Everything below the fixtures runs as `authenticated`: the RPCs are SECURITY
-- INVOKER, so RLS (league commissioner membership) must hold for every write.
-- ============================================================

begin;

-- These tests assume an empty database; clear the dev seed (rolled back with the transaction).
truncate table public.leagues cascade;
select plan(55);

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

-- Away a0..0001..0010 (ten, for the 10-man lineup), home b0..0001..0009,
-- home bench b0..00d1, b0..00d2.
insert into public.players (id, league_id, first_name, last_name)
select ('a0000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       'ee000000-0000-0000-0000-00000000000a', 'Away', 'Player' || n
from generate_series(1, 10) as n;
insert into public.players (id, league_id, first_name, last_name)
select ('b0000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       'ee000000-0000-0000-0000-00000000000a', 'Home', 'Player' || n
from generate_series(1, 9) as n;
insert into public.players (id, league_id, first_name, last_name) values
  ('b0000000-0000-0000-0000-0000000000d1','ee000000-0000-0000-0000-00000000000a','HomeBench','D1'),
  ('b0000000-0000-0000-0000-0000000000d2','ee000000-0000-0000-0000-00000000000a','HomeBench','D2');

-- Games 70000000-0000-0000-0000-0000000000NN, NN = 01..08.
-- Each game on its own day: a pitcher may pitch one game a day (D-51).
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, status, ruleset_snapshot, scheduled_at)
select ('70000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       'ee000000-0000-0000-0000-00000000000a', 'ee000000-0000-0000-0000-00000000005a',
       '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
       'scheduled', '{}'::jsonb, '2026-01-01 18:00+00'::timestamptz + make_interval(days => n)
from generate_series(1, 8) as n;

-- Nine-man lineups, batting order 1 pitches ('P'), #6 is the shortstop.
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select g.id, t.team_id, n,
       (t.prefix || lpad(n::text, 2, '0'))::uuid,
       (array['P','C','1B','2B','3B','SS','LF','CF','RF'])[n]
from public.games g,
     (values ('22222222-2222-2222-2222-222222222222'::uuid, 'b0000000-0000-0000-0000-0000000000'),
             ('33333333-3333-3333-3333-333333333333'::uuid, 'a0000000-0000-0000-0000-0000000000')) as t(team_id, prefix),
     generate_series(1, 9) as n;
-- g8: the away team bats ten (an extra hitter at #10).
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
values ('70000000-0000-0000-0000-000000000008',
        '33333333-3333-3333-3333-333333333333', 10, 'a0000000-0000-0000-0000-000000000010', 'EH');

-- start_game needs every lineup player active on that team's roster in the
-- game's season (20261025000900_lineup_eligibility_and_archived_games.sql).
insert into public.roster_entries (team_id, season_id, player_id)
select distinct s.team_id, g.season_id, s.player_id
  from public.lineup_slots s join public.games g on g.id = s.game_id;
-- substitute needs the incoming player on the team's roster too
-- (20261026000100_phase4_integrity.sql): the home bench.
insert into public.roster_entries (team_id, season_id, player_id) values
  ('22222222-2222-2222-2222-222222222222', 'ee000000-0000-0000-0000-00000000005a', 'b0000000-0000-0000-0000-0000000000d1'),
  ('22222222-2222-2222-2222-222222222222', 'ee000000-0000-0000-0000-00000000005a', 'b0000000-0000-0000-0000-0000000000d2');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

-- ------------------------------------------------------------
-- The redefined functions keep their ACL and stay SECURITY INVOKER.
-- ------------------------------------------------------------
select ok(has_function_privilege('authenticated', 'public.undo_last(uuid,bigint)', 'execute')
          and has_function_privilege('authenticated', 'public.substitute(uuid,uuid,uuid,uuid,text,text,bigint,text)', 'execute'),
          'authenticated can still execute undo_last and substitute');
select ok(not has_function_privilege('anon', 'public.undo_last(uuid,bigint)', 'execute')
          and not has_function_privilege('anon', 'public.substitute(uuid,uuid,uuid,uuid,text,text,bigint,text)', 'execute'),
          'anon still cannot');
select is((select count(*)::int from pg_proc
            where oid in ('public.undo_last(uuid,bigint)'::regprocedure,
                          'public.substitute(uuid,uuid,uuid,uuid,text,text,bigint,text)'::regprocedure)
              and not prosecdef
              and proconfig @> array['search_path=public, pg_temp']),
          2, 'both are SECURITY INVOKER with search_path = public, pg_temp');

-- ============================================================
-- g1: the shortstop (b6, #6) comes in to pitch for b1 (#1)
-- ============================================================
select public.start_game('70000000-0000-0000-0000-000000000001');

select is(
  public.substitute('70000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222',
    'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000006', 'pitching_change', 'P'
  )->>'status',
  'in_progress', 'a pitching change to a player already in the lineup is accepted');
select is((select count(*)::int || '/' || count(distinct player_id)::int
             from public._lineup('70000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222')),
          '9/9', 'the lineup still has nine slots and nobody appears twice');
select is((select batting_order::int from public._lineup('70000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222')
            where player_id = 'b0000000-0000-0000-0000-000000000006'),
          6, 'the new pitcher keeps his own batting slot');
select is((select batting_order::int from public._lineup('70000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222')
            where player_id = 'b0000000-0000-0000-0000-000000000001'),
          1, 'and the old pitcher keeps his');
select ok((select batting_order is null from public.substitutions
            where game_id = '70000000-0000-0000-0000-000000000001'),
          'the substitutions row carries no batting order');
select is((select string_agg(pitcher_id::text, ',') from public.pitching_appearances
            where game_id = '70000000-0000-0000-0000-000000000001'
              and team_id = '22222222-2222-2222-2222-222222222222' and exited_event_id is null),
          'b0000000-0000-0000-0000-000000000006', 'exactly one open appearance, the shortstop''s');

select public.record_pitch('70000000-0000-0000-0000-000000000001', 'ball');
select is((select pa.pitcher_id from public.plate_appearances pa
            where pa.game_id = '70000000-0000-0000-0000-000000000001' order by pa.pa_number_in_game desc limit 1),
          'b0000000-0000-0000-0000-000000000006', 'the next plate appearance is against the new pitcher');
select is((select pitches::int from public.v_pitching_stats
            where game_id = '70000000-0000-0000-0000-000000000001'
              and player_id = 'b0000000-0000-0000-0000-000000000006'),
          1, 'v_pitching_stats credits the pitch to him');
select is(coalesce((select pitches::int from public.v_pitching_stats
            where game_id = '70000000-0000-0000-0000-000000000001'
              and player_id = 'b0000000-0000-0000-0000-000000000001'), 0),
          0, 'and not to the old pitcher');

-- Undo the ball (and its empty plate appearance), then the pitching change.
select public.undo_last('70000000-0000-0000-0000-000000000001');
select is((select event_type from public.game_events
            where game_id = '70000000-0000-0000-0000-000000000001' and undone_at is null
            order by seq desc limit 1),
          'substitution', 'g1 setup: the pitching change is the last live event again');
select public.undo_last('70000000-0000-0000-0000-000000000001');
select is((select string_agg(pitcher_id::text, ',') from public.pitching_appearances
            where game_id = '70000000-0000-0000-0000-000000000001'
              and team_id = '22222222-2222-2222-2222-222222222222' and exited_event_id is null),
          'b0000000-0000-0000-0000-000000000001', 'undoing the change reopens the old pitcher''s appearance');
select is((select string_agg(batting_order::text || '=' || right(player_id::text, 2), ',' order by batting_order)
             from public._lineup('70000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222')),
          '1=01,2=02,3=03,4=04,5=05,6=06,7=07,8=08,9=09', 'and the lineup is the starting lineup');

-- Make the change again and strike out the side: the outs are the shortstop's.
select public.substitute('70000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222',
  'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000006', 'pitching_change', 'P');
do $$
begin
  for i in 1..9 loop
    perform public.record_pitch('70000000-0000-0000-0000-000000000001', 'swinging_strike');
  end loop;
end $$;
select is((select outs_recorded::int from public.v_pitching_stats
            where game_id = '70000000-0000-0000-0000-000000000001'
              and player_id = 'b0000000-0000-0000-0000-000000000006'),
          3, 'the three outs after the change are credited to the new pitcher');
select is(public.get_game_state('70000000-0000-0000-0000-000000000001')->'batter',
          jsonb_build_object('player_id', 'b0000000-0000-0000-0000-000000000001', 'batting_order', 1),
          'the home team still leads off with #1, the old pitcher');
select is(public.get_game_state('70000000-0000-0000-0000-000000000001')->'on_deck',
          jsonb_build_object('player_id', 'b0000000-0000-0000-0000-000000000002', 'batting_order', 2),
          'with #2 on deck');

-- ============================================================
-- g2: refusals
-- ============================================================
select public.start_game('70000000-0000-0000-0000-000000000002');
select throws_ok(
  $$select public.substitute('70000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222',
      'b0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000006', 'pitching_change', 'P')$$,
  '22023', null, 'a pitching change whose player going out is not the current pitcher is refused (lineup player in)');
select throws_ok(
  $$select public.substitute('70000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222',
      'b0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-0000000000d1', 'pitching_change', 'P')$$,
  '22023', null, 'and with a bench player coming in');
select throws_ok(
  $$select public.substitute('70000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222',
      'b0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000006', 'defensive', 'SS')$$,
  '22023', 'player b0000000-0000-0000-0000-000000000006 is already in the lineup',
  'a defensive sub still cannot bring in a player already in the lineup');
select throws_ok(
  $$select public.substitute('70000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222',
      'b0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000006', 'pinch_hit', null)$$,
  '22023', 'player b0000000-0000-0000-0000-000000000006 is already in the lineup',
  'nor can a pinch hit');
select is((select count(*)::int from public.substitutions where game_id = '70000000-0000-0000-0000-000000000002'),
          0, 'refused substitutions wrote nothing');

-- ============================================================
-- g3: the pitcher has no batting slot (pinch-hit for), then the shortstop pitches
-- ============================================================
select public.start_game('70000000-0000-0000-0000-000000000003');
select public.substitute('70000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222',
  'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-0000000000d1', 'pinch_hit', null);
select ok(not exists (select 1 from public._lineup('70000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222')
                       where player_id = 'b0000000-0000-0000-0000-000000000001'),
          'g3 setup: the pitcher b1 is no longer in the batting order');
select is((select pitcher_id from public.pitching_appearances
            where game_id = '70000000-0000-0000-0000-000000000003'
              and team_id = '22222222-2222-2222-2222-222222222222' and exited_event_id is null),
          'b0000000-0000-0000-0000-000000000001', 'g3 setup: but he is still the pitcher in the game');

select is(
  public.substitute('70000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222',
    'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000006', 'pitching_change', 'P'
  )->>'status',
  'in_progress', 'a pitcher with no batting slot can be replaced by a lineup player');
select is((select string_agg(pitcher_id::text, ',') from public.pitching_appearances
            where game_id = '70000000-0000-0000-0000-000000000003'
              and team_id = '22222222-2222-2222-2222-222222222222' and exited_event_id is null),
          'b0000000-0000-0000-0000-000000000006', 'the shortstop has the one open appearance');
select is((select string_agg(batting_order::text || '=' || right(player_id::text, 2), ',' order by batting_order)
             from public._lineup('70000000-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222')),
          '1=d1,2=02,3=03,4=04,5=05,6=06,7=07,8=08,9=09', 'and the batting order is unchanged');
select ok((select batting_order is null from public.substitutions
            where game_id = '70000000-0000-0000-0000-000000000003' and sub_type = 'pitching_change'),
          'the pitching change carries no batting order');

select public.undo_last('70000000-0000-0000-0000-000000000003');
select is((select string_agg(pitcher_id::text, ',') from public.pitching_appearances
            where game_id = '70000000-0000-0000-0000-000000000003'
              and team_id = '22222222-2222-2222-2222-222222222222' and exited_event_id is null),
          'b0000000-0000-0000-0000-000000000001', 'undoing it puts b1 back on the mound');

-- ============================================================
-- g4: a lone ball after a strikeout
-- ============================================================
select public.start_game('70000000-0000-0000-0000-000000000004');
do $$
begin
  for i in 1..3 loop
    perform public.record_pitch('70000000-0000-0000-0000-000000000004', 'swinging_strike');
  end loop;
end $$;
select is(public.record_pitch('70000000-0000-0000-0000-000000000004', 'ball')->'batter'->>'batting_order',
          '2', 'g4 setup: #1 struck out, #2 took a ball');

select is(public.undo_last('70000000-0000-0000-0000-000000000004') - 'linescore' - 'on_deck' - 'in_hole' - 'runners'
            - 'score' - 'batting_team_id' - 'fielding_team_id' - 'status' - 'inning' - 'half' - 'version' - 'pitcher' - 'pitch_limit' - 'rest_rules' - 'pitcher_change_required' - 'end_reason',
          jsonb_build_object('outs', 1, 'balls', 0, 'strikes', 0, 'fouls', 0,
                             'batter', jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000002', 'batting_order', 2),
                             'pa_open', false, 'pitch_number_in_pa', 0),
          'undoing the only ball leaves #2 at the plate on 0-0 with no plate appearance open');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '70000000-0000-0000-0000-000000000004' and undone_at is not null),
          'pa_start,pitch', 'the ball and its pa_start were undone as one unit');

select is(public.undo_last('70000000-0000-0000-0000-000000000004') - 'linescore' - 'on_deck' - 'in_hole' - 'runners'
            - 'score' - 'batting_team_id' - 'fielding_team_id' - 'status' - 'inning' - 'half' - 'version' - 'pitcher' - 'pitch_limit' - 'rest_rules' - 'pitcher_change_required' - 'end_reason',
          jsonb_build_object('outs', 0, 'balls', 0, 'strikes', 2, 'fouls', 0,
                             'batter', jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000001', 'batting_order', 1),
                             'pa_open', true, 'pitch_number_in_pa', 2),
          'the next undo takes back the strikeout: #1 is at the plate with two strikes');

-- ============================================================
-- g5: two pitches, one undone
-- ============================================================
select public.start_game('70000000-0000-0000-0000-000000000005');
select public.record_pitch('70000000-0000-0000-0000-000000000005', 'ball');
select public.record_pitch('70000000-0000-0000-0000-000000000005', 'called_strike');
select is(public.undo_last('70000000-0000-0000-0000-000000000005') - 'linescore' - 'on_deck' - 'in_hole' - 'runners'
            - 'score' - 'batting_team_id' - 'fielding_team_id' - 'status' - 'inning' - 'half' - 'outs' - 'batter' - 'version' - 'pitcher' - 'pitch_limit' - 'rest_rules' - 'pitcher_change_required' - 'end_reason',
          jsonb_build_object('balls', 1, 'strikes', 0, 'fouls', 0, 'pa_open', true, 'pitch_number_in_pa', 1),
          'undoing the second of two pitches leaves one pitch in an open plate appearance');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '70000000-0000-0000-0000-000000000005' and undone_at is not null),
          'pitch', 'only that pitch was undone; the pa_start stays live');

-- ============================================================
-- g6: pa_start, then a substitution, then the lone pitch
--
-- No RPC leaves an empty plate appearance open any more, but data written
-- before this migration can have one (an undone lone pitch used to leave its
-- pa_start live). _ensure_pa opens one directly to reproduce that.
-- ============================================================
select public.start_game('70000000-0000-0000-0000-000000000006');
select is((public._ensure_pa('70000000-0000-0000-0000-000000000006')).batter_id,
          'a0000000-0000-0000-0000-000000000001', 'g6 setup: an empty plate appearance is open for #1');
select public.substitute('70000000-0000-0000-0000-000000000006', '22222222-2222-2222-2222-222222222222',
  'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-0000000000d1', 'pitching_change', 'P');
select public.record_pitch('70000000-0000-0000-0000-000000000006', 'ball');

select is(public.undo_last('70000000-0000-0000-0000-000000000006')->>'pa_open',
          'true', 'undoing the lone ball keeps the pa_start: a live substitution lies between them');
select is((select string_agg(event_type, ',' order by seq) from public.game_events
            where game_id = '70000000-0000-0000-0000-000000000006' and undone_at is not null),
          'pitch', 'only the ball was undone');
select is((select event_type from public.game_events
            where game_id = '70000000-0000-0000-0000-000000000006' and undone_at is null
            order by seq desc limit 1),
          'substitution', 'the substitution is next in line');
select public.undo_last('70000000-0000-0000-0000-000000000006');
select is((select pitcher_id from public.pitching_appearances
            where game_id = '70000000-0000-0000-0000-000000000006'
              and team_id = '22222222-2222-2222-2222-222222222222' and exited_event_id is null),
          'b0000000-0000-0000-0000-000000000001', 'the next undo takes back the pitching change');
select is(public.undo_last('70000000-0000-0000-0000-000000000006')->>'pa_open',
          'false', 'and the one after that the pa_start');
select throws_ok(
  $$select public.undo_last('70000000-0000-0000-0000-000000000006')$$,
  '02000', null, 'after which there is nothing left to undo');

-- ============================================================
-- g7: 9-man lineup wraps on deck / in the hole
-- ============================================================
select public.start_game('70000000-0000-0000-0000-000000000007');
do $$
begin
  for i in 1..28 loop  -- seven walks: #1..#7
    perform public.record_pitch('70000000-0000-0000-0000-000000000007', 'ball');
  end loop;
end $$;
select is(public.get_game_state('70000000-0000-0000-0000-000000000007')->'batter'->>'batting_order',
          '8', 'g7 setup: #8 is up');
select is(public.get_game_state('70000000-0000-0000-0000-000000000007')->'on_deck',
          jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000009', 'batting_order', 9),
          'with #8 up, #9 is on deck');
select is(public.get_game_state('70000000-0000-0000-0000-000000000007')->'in_hole',
          jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000001', 'batting_order', 1),
          'and #1 is in the hole');
do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('70000000-0000-0000-0000-000000000007', 'ball');
  end loop;
end $$;
select is(public.get_game_state('70000000-0000-0000-0000-000000000007')->'on_deck',
          jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000001', 'batting_order', 1),
          'with #9 up, #1 is on deck');
select is(public.get_game_state('70000000-0000-0000-0000-000000000007')->'in_hole',
          jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000002', 'batting_order', 2),
          'and #2 is in the hole');
do $$
begin
  for i in 1..4 loop
    perform public.record_pitch('70000000-0000-0000-0000-000000000007', 'ball');
  end loop;
end $$;
select is(public.get_game_state('70000000-0000-0000-0000-000000000007')->'batter',
          jsonb_build_object('player_id', 'a0000000-0000-0000-0000-000000000001', 'batting_order', 1),
          'after #9, #1 is up again');

-- ============================================================
-- g8: a 10-man lineup bats 1..10, then 1 again
-- ============================================================
select public.start_game('70000000-0000-0000-0000-000000000008');
do $$
declare
  s text := '';
begin
  for pa in 1..11 loop
    s := s || coalesce(public.get_game_state('70000000-0000-0000-0000-000000000008')->'batter'->>'batting_order', '?') || ',';
    if pa = 9 then
      perform set_config('t.g8_at9', public.get_game_state('70000000-0000-0000-0000-000000000008')::text, true);
    elsif pa = 10 then
      perform set_config('t.g8_at10', public.get_game_state('70000000-0000-0000-0000-000000000008')::text, true);
    end if;
    for i in 1..4 loop
      perform public.record_pitch('70000000-0000-0000-0000-000000000008', 'ball');
    end loop;
  end loop;
  perform set_config('t.g8_order', s, true);
end $$;
select is(current_setting('t.g8_order'), '1,2,3,4,5,6,7,8,9,10,1,',
          'eleven straight walks: the ten-man lineup bats 1 through 10, then #1 again');
select is(current_setting('t.g8_at9')::jsonb->'on_deck'->>'batting_order', '10',
          'with #9 up, #10 is on deck');
select is(current_setting('t.g8_at9')::jsonb->'in_hole'->>'batting_order', '1',
          'and #1 is in the hole');
select is(current_setting('t.g8_at10')::jsonb->'on_deck'->>'batting_order', '1',
          'with #10 up, #1 is on deck');
select is(current_setting('t.g8_at10')::jsonb->'in_hole'->>'batting_order', '2',
          'and #2 is in the hole');
select is(current_setting('t.g8_at10')::jsonb->'batter'->>'player_id', 'a0000000-0000-0000-0000-000000000010',
          '#10 is the extra hitter');

reset role;
select * from finish();
rollback;
