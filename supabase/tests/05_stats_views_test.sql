-- ============================================================
-- Statistics views.
--
-- ABOUT THE FIXTURE — PLEASE READ BEFORE "FIXING" IT.
--
-- The half inning below is a PER-VIEW PROBE, not a physically legal half
-- inning. It is shaped to make each view's arithmetic unambiguous, and it
-- deliberately breaks baseball in several places:
--
--   * the same batter comes up five times in a row, all at batting_order 1,
--     with no one else in the order between them;
--   * the single records no runner_advances at all, so nobody is left on base;
--   * the 'inning_ended' plate appearance claims a third out was made on the
--     bases when only one out exists anywhere in the fixture;
--   * the catcher is charged a putout and a throwing error on the same play;
--   * plate appearances 7 and 8 bat after the inning has already ended.
--
-- NO ASSERTION DEPENDS ON INNING LEGALITY. None of the views model outs,
-- lineup order or base occupancy, so none of the above can affect a result.
-- Every one of these oddities is load-bearing for some assertion instead:
-- the repeated batter gives one player a full batting line, the out-less
-- 'strikeout_dropped_third' is what makes K and outs_recorded diverge, and the
-- 'inning_ended' PA is what proves it is charged as neither PA nor AB.
--
-- Making this fixture realistic would require a real nine-man lineup and would
-- break the assertions without making them test anything more.
-- ============================================================

begin;
select plan(54);

-- Dates derived from timestamptz (v_pitcher_workload) must not depend on the
-- machine's local zone, or eligible_to_pitch_on drifts by a day.
set local timezone = 'UTC';

select has_view('public', 'v_scored_plate_appearances',
                'v_scored_plate_appearances exists - the single undo predicate');
select has_view('public', 'v_play_pitcher',     'v_play_pitcher exists');
select has_view('public', 'v_batting_stats',    'v_batting_stats exists');
select has_view('public', 'v_pitching_stats',   'v_pitching_stats exists');
select has_view('public', 'v_fielding_stats',   'v_fielding_stats exists');
select has_view('public', 'v_linescore',        'v_linescore exists');
select has_view('public', 'v_pitcher_workload', 'v_pitcher_workload exists');

-- ============================================================
-- Fixture: top of the 1st, Comets batting, Rockets fielding.
--
--   PA1  Run Ner   walk
--   PA2  Bat Ter   home_run, 2 RBI (Run Ner scores from 1st, Bat Ter scores)
--   PA3  Bat Ter   single
--   PA4  Bat Ter   strikeout_swinging      -> 1 out, catcher putout + an error
--   PA5  Bat Ter   strikeout_dropped_third -> reached first, no out recorded
--   PA6  Bat Ter   inning_ended            -> abandoned mid-count, not a PA
--
-- Bat Ter is therefore charged: 4 PA, 4 AB, 2 H, 2 K, 2 RBI.
-- ============================================================

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','11111111-1111-1111-1111-111111111111',
        'authenticated','authenticated','scorer@example.com','x', now(), now(), now());

insert into public.teams (id, owner_id, name) values
  ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','Rockets'),
  ('33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111','Comets');

insert into public.players (id, owner_id, first_name, last_name) values
  ('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111','Bat','Ter'),
  ('55555555-5555-5555-5555-555555555555','11111111-1111-1111-1111-111111111111','Pit','Cher'),
  ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','Run','Ner'),
  ('aaaaaaaa-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','Catch','Er'),
  ('aaaaaaaa-0000-0000-0000-000000000004','11111111-1111-1111-1111-111111111111','Spare','Arm');

insert into public.games (id, owner_id, home_team_id, away_team_id, status, scheduled_at, ruleset_snapshot)
values ('66666666-6666-6666-6666-666666666666','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'final','2026-05-01T18:00:00Z',
        '{"pitch_count_rest_rules":[{"min_pitches":2,"rest_days":3}]}'::jsonb);

insert into public.half_innings (id, owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
values ('77777777-7777-7777-7777-777777777777','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666',1,'top',
        '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222');

-- seq 1 is game_start and carries no half_inning; it anchors the starting
-- pitcher's appearance.
insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id) values
  ('e0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 1,'game_start',   null),
  ('e0000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 2,'pa_start',     '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 3,'pa_end',       '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000004','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 4,'pa_start',     '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000005','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 5,'ball_in_play', '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000006','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 6,'pa_start',     '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000007','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 7,'ball_in_play', '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000008','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 8,'pa_start',     '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000009','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 9,'pitch',        '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-00000000000a','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',10,'pa_end',       '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-00000000000b','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',11,'pa_start',     '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-00000000000c','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',12,'pitch',        '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-00000000000d','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',13,'pa_end',       '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-00000000000e','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',14,'pa_start',     '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-00000000000f','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',15,'inning_end',   '77777777-7777-7777-7777-777777777777');

-- The starting pitcher enters on 'game_start' and never exits.
insert into public.pitching_appearances
  (owner_id, game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
values ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',
        '22222222-2222-2222-2222-222222222222','55555555-5555-5555-5555-555555555555',
        'e0000000-0000-0000-0000-000000000001', 1);

insert into public.plate_appearances
  (id, owner_id, game_id, half_inning_id, start_event_id, result_event_id,
   batter_id, pitcher_id, batting_order, pa_number_in_game, result, rbi, is_complete)
values
  ('fa000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-000000000002','e0000000-0000-0000-0000-000000000003','aaaaaaaa-0000-0000-0000-000000000001','55555555-5555-5555-5555-555555555555',2,1,'walk',0,true),
  ('fa000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-000000000004','e0000000-0000-0000-0000-000000000005','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555',1,2,'home_run',2,true),
  ('fa000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-000000000006','e0000000-0000-0000-0000-000000000007','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555',1,3,'single',0,true),
  ('fa000000-0000-0000-0000-000000000004','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-000000000008','e0000000-0000-0000-0000-00000000000a','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555',1,4,'strikeout_swinging',0,true),
  ('fa000000-0000-0000-0000-000000000005','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-00000000000b','e0000000-0000-0000-0000-00000000000d','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555',1,5,'strikeout_dropped_third',0,true),
  ('fa000000-0000-0000-0000-000000000006','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-00000000000e','e0000000-0000-0000-0000-00000000000f','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555',1,6,'inning_ended',0,true);

insert into public.pitches (owner_id, event_id, plate_appearance_id, pitch_number, outcome, balls_before, strikes_before)
values ('11111111-1111-1111-1111-111111111111','e0000000-0000-0000-0000-000000000009','fa000000-0000-0000-0000-000000000004',1,'swinging_strike',0,2),
       ('11111111-1111-1111-1111-111111111111','e0000000-0000-0000-0000-00000000000c','fa000000-0000-0000-0000-000000000005',1,'swinging_strike',0,2);

insert into public.plays (id, owner_id, game_id, event_id, plate_appearance_id, play_type, outs_recorded, runs_scored)
values
  -- the home run
  ('f0000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','e0000000-0000-0000-0000-000000000005','fa000000-0000-0000-0000-000000000002','hit',0,2),
  -- the single
  ('f0000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','e0000000-0000-0000-0000-000000000007','fa000000-0000-0000-0000-000000000003','hit',0,0),
  -- the swinging strikeout
  ('f0000000-0000-0000-0000-000000000004','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','e0000000-0000-0000-0000-00000000000a','fa000000-0000-0000-0000-000000000004','out',1,0);

-- Two DISTINCT runners cross the plate on the home run; runner_advances is
-- unique on (play_id, runner_id), so one runner cannot supply both runs.
insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, is_out, advance_reason)
values ('11111111-1111-1111-1111-111111111111','f0000000-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001',1,4,false,'hit'),
       ('11111111-1111-1111-1111-111111111111','f0000000-0000-0000-0000-000000000002','44444444-4444-4444-4444-444444444444',0,4,false,'hit');

-- The catcher records the strikeout putout and is charged a throwing error on
-- the same play. That play scores nobody, so earned runs stay unaffected.
insert into public.fielding_credits (owner_id, play_id, player_id, position, credit_type, error_type, sequence)
values ('11111111-1111-1111-1111-111111111111','f0000000-0000-0000-0000-000000000004','aaaaaaaa-0000-0000-0000-000000000003','C','putout',null,1),
       ('11111111-1111-1111-1111-111111111111','f0000000-0000-0000-0000-000000000004','aaaaaaaa-0000-0000-0000-000000000003','C','error','throwing',2);

-- ------------------------------------------------------------
-- v_play_pitcher
-- ------------------------------------------------------------

select is(
  (select pitcher_id from public.v_play_pitcher
    where play_id = 'f0000000-0000-0000-0000-000000000002'),
  '55555555-5555-5555-5555-555555555555'::uuid,
  'v_play_pitcher resolves a play to the fielding team''s open pitcher'
);

-- ------------------------------------------------------------
-- v_batting_stats
-- ------------------------------------------------------------

select is(
  (select h::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  2,
  'v_batting_stats counts a single and a home run as 2 hits'
);

-- 5 completed PAs are on file for this batter; 'inning_ended' is a terminal
-- marker, not a turn at bat, so only 4 are charged.
select is(
  (select pa::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  4,
  'v_batting_stats does not charge a plate appearance for an inning_ended PA'
);

-- home_run + single + strikeout_swinging + strikeout_dropped_third = 4.
-- 3 would mean the dropped third strike was wrongly excluded from AB;
-- 5 would mean inning_ended was wrongly counted.
select is(
  (select ab::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  4,
  'v_batting_stats counts strikeout_dropped_third as an at-bat and inning_ended as none'
);

select is(
  (select k::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  2,
  'v_batting_stats counts strikeout_dropped_third as a strikeout'
);

-- (2 H + 0 BB + 0 HBP) / (4 AB + 0 + 0 + 0 SF) = .500.
-- Reaching on a dropped third strike is neither a hit nor an on-base event.
select is(
  (select obp from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  0.500::numeric,
  'v_batting_stats excludes a dropped third strike from hits and on-base pct'
);

select is(
  (select rbi::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  2,
  'v_batting_stats sums RBI across plate appearances'
);

-- ------------------------------------------------------------
-- v_linescore
-- ------------------------------------------------------------

-- Two runners crossed the plate in the top of the 1st
select is(
  (select runs::int from public.v_linescore
    where game_id = '66666666-6666-6666-6666-666666666666' and inning_number = 1 and half = 'top'),
  2,
  'v_linescore counts runners reaching base 4 as runs'
);

-- One play carries two runner_advances; a flat join would double the hit rows.
select is(
  (select hits::int from public.v_linescore
    where game_id = '66666666-6666-6666-6666-666666666666' and inning_number = 1 and half = 'top'),
  2,
  'v_linescore counts hits once each despite a multi-runner play'
);

select is(
  (select errors::int from public.v_linescore
    where game_id = '66666666-6666-6666-6666-666666666666' and inning_number = 1 and half = 'top'),
  1,
  'v_linescore counts fielding errors in the half inning'
);

-- ------------------------------------------------------------
-- v_fielding_stats
-- ------------------------------------------------------------

select is(
  (select fielding_pct from public.v_fielding_stats
    where player_id = 'aaaaaaaa-0000-0000-0000-000000000003'),
  0.500::numeric,
  'v_fielding_stats computes fielding pct from putouts, assists and errors'
);

-- ------------------------------------------------------------
-- v_pitching_stats
-- ------------------------------------------------------------

-- PA1 walk, PA2 HR, PA3 single, PA4 K, PA5 K-dropped-third = 5.
-- 6 would mean the abandoned inning_ended PA was charged as a batter faced.
select is(
  (select bf::int from public.v_pitching_stats
    where player_id = '55555555-5555-5555-5555-555555555555'),
  5,
  'v_pitching_stats does not charge a batter faced for an inning_ended PA'
);

select is(
  (select k::int from public.v_pitching_stats
    where player_id = '55555555-5555-5555-5555-555555555555'),
  2,
  'v_pitching_stats credits the pitcher for a strikeout_dropped_third'
);

select is(
  (select outs_recorded::int from public.v_pitching_stats
    where player_id = '55555555-5555-5555-5555-555555555555'),
  1,
  'v_pitching_stats sums outs recorded on plays resolved to this pitcher'
);

select is(
  (select r::int from public.v_pitching_stats
    where player_id = '55555555-5555-5555-5555-555555555555'),
  2,
  'v_pitching_stats charges both runners who scored to the pitcher'
);

-- The home run carried no error, so both runs are earned. The error charged on
-- the strikeout play scored nobody and must not bleed into ER.
select is(
  (select er::int from public.v_pitching_stats
    where player_id = '55555555-5555-5555-5555-555555555555'),
  2,
  'v_pitching_stats treats runs on an error-free play as earned'
);

select is(
  (select pitches::int from public.v_pitching_stats
    where player_id = '55555555-5555-5555-5555-555555555555'),
  2,
  'v_pitching_stats derives the pitch count from the pitches log'
);

-- ------------------------------------------------------------
-- v_pitcher_workload
--
-- A second game carries a MALFORMED ruleset_snapshot: pitch_count_rest_rules is
-- an object, not an array. games.ruleset_snapshot is `jsonb not null` with no
-- shape constraint, so the schema permits this. Unguarded,
-- jsonb_array_elements would throw and take down every row of the view, not
-- just this game's.
-- ------------------------------------------------------------

insert into public.games (id, owner_id, home_team_id, away_team_id, status, scheduled_at, ruleset_snapshot)
values ('66666666-6666-6666-6666-666666666667','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'final','2026-06-01T18:00:00Z',
        '{"pitch_count_rest_rules":{"oops":true}}'::jsonb);

insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id)
values ('e1000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666667', 1,'game_start', null);

insert into public.pitching_appearances
  (owner_id, game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
values ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666667',
        '22222222-2222-2222-2222-222222222222','aaaaaaaa-0000-0000-0000-000000000004',
        'e1000000-0000-0000-0000-000000000001', 1);

select is(
  (select pitches_thrown::int from public.v_pitcher_workload
    where pitcher_id = '55555555-5555-5555-5555-555555555555'
      and game_id = '66666666-6666-6666-6666-666666666666'),
  2,
  'v_pitcher_workload derives pitches thrown rather than storing them'
);

select is(
  (select rest_days_required::int from public.v_pitcher_workload
    where pitcher_id = '55555555-5555-5555-5555-555555555555'
      and game_id = '66666666-6666-6666-6666-666666666666'),
  3,
  'v_pitcher_workload applies the game''s frozen pitch-count rest ladder'
);

select is(
  (select eligible_to_pitch_on from public.v_pitcher_workload
    where pitcher_id = '55555555-5555-5555-5555-555555555555'
      and game_id = '66666666-6666-6666-6666-666666666666'),
  '2026-05-04'::date,
  'v_pitcher_workload projects the next eligible pitching date'
);

-- Returning a row at all is the assertion: unguarded, the malformed snapshot
-- raises 22023 and the whole view fails, including the three rows above.
select is(
  (select rest_days_required::int from public.v_pitcher_workload
    where game_id = '66666666-6666-6666-6666-666666666667'),
  0,
  'a non-array pitch_count_rest_rules yields 0 rest days instead of erroring the view'
);

-- ============================================================
-- A THIRD GAME, on purpose, for three regressions that cannot be expressed in
-- the fixture above without disturbing its assertions.
--
-- It carries: a pitcher who starts, LEAVES, and RE-ENTERS the same game; a
-- reliever credited with an out but never named on a plate appearance; a batter
-- whose only trip to the plate is a walk; and NO scheduled_at at all.
--
-- Every player here is new. Several assertions above filter on player_id alone
-- with no game_id, so reusing Bat Ter or Pit Cher would turn those scalar
-- subqueries into "more than one row returned" errors rather than test
-- failures.
-- ============================================================

insert into public.players (id, owner_id, first_name, last_name) values
  ('aaaaaaaa-0000-0000-0000-000000000005','11111111-1111-1111-1111-111111111111','Re','Entry'),
  ('aaaaaaaa-0000-0000-0000-000000000006','11111111-1111-1111-1111-111111111111','Third','Batter'),
  ('aaaaaaaa-0000-0000-0000-000000000007','11111111-1111-1111-1111-111111111111','Walk','Er'),
  ('aaaaaaaa-0000-0000-0000-000000000008','11111111-1111-1111-1111-111111111111','No','Pa');

-- scheduled_at is NULL: the schema permits it (a pickup game scored on the
-- spot never had a schedule), and it used to make game_date and
-- eligible_to_pitch_on both null.
insert into public.games (id, owner_id, home_team_id, away_team_id, status, scheduled_at, ruleset_snapshot)
values ('66666666-6666-6666-6666-666666666668','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'final', null,
        '{"pitch_count_rest_rules":[{"min_pitches":2,"rest_days":3}]}'::jsonb);

insert into public.half_innings (id, owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
values ('77777777-7777-7777-7777-777777777778','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666668',1,'top',
        '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222');

insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id) values
  ('e3000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668', 1,'game_start',   null),
  ('e3000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668', 2,'pa_start',     '77777777-7777-7777-7777-777777777778'),
  ('e3000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668', 3,'pitch',        '77777777-7777-7777-7777-777777777778'),
  ('e3000000-0000-0000-0000-000000000004','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668', 4,'pitch',        '77777777-7777-7777-7777-777777777778'),
  ('e3000000-0000-0000-0000-000000000005','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668', 5,'pa_end',       '77777777-7777-7777-7777-777777777778'),
  -- Re Entry leaves...
  ('e3000000-0000-0000-0000-000000000006','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668', 6,'substitution', '77777777-7777-7777-7777-777777777778'),
  -- ...and comes back. Legal in most youth rulesets, and the case that made
  -- v_pitcher_workload report his pitch count twice.
  ('e3000000-0000-0000-0000-000000000007','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668', 7,'substitution', '77777777-7777-7777-7777-777777777778'),
  ('e3000000-0000-0000-0000-000000000008','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668', 8,'pa_start',     '77777777-7777-7777-7777-777777777778'),
  ('e3000000-0000-0000-0000-000000000009','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668', 9,'pitch',        '77777777-7777-7777-7777-777777777778'),
  ('e3000000-0000-0000-0000-00000000000a','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668',10,'pa_end',       '77777777-7777-7777-7777-777777777778'),
  -- Re Entry leaves for good; No Pa takes the mound.
  ('e3000000-0000-0000-0000-00000000000b','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668',11,'substitution', '77777777-7777-7777-7777-777777777778'),
  ('e3000000-0000-0000-0000-00000000000c','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668',12,'substitution', '77777777-7777-7777-7777-777777777778'),
  -- An out recorded on No Pa's watch. He is never named on a plate appearance.
  ('e3000000-0000-0000-0000-00000000000d','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668',13,'ball_in_play', '77777777-7777-7777-7777-777777777778'),
  ('e3000000-0000-0000-0000-00000000000e','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668',14,'pa_start',     '77777777-7777-7777-7777-777777777778'),
  ('e3000000-0000-0000-0000-00000000000f','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668',15,'pa_end',       '77777777-7777-7777-7777-777777777778');

-- TWO appearances for the SAME pitcher in the SAME game. The partial unique
-- index permits this as long as only one is open at a time.
insert into public.pitching_appearances
  (owner_id, game_id, team_id, pitcher_id, entered_event_id, exited_event_id, entered_in_inning)
values
  ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668',
   '22222222-2222-2222-2222-222222222222','aaaaaaaa-0000-0000-0000-000000000005',
   'e3000000-0000-0000-0000-000000000001','e3000000-0000-0000-0000-000000000006', 1),
  ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668',
   '22222222-2222-2222-2222-222222222222','aaaaaaaa-0000-0000-0000-000000000005',
   'e3000000-0000-0000-0000-000000000007','e3000000-0000-0000-0000-00000000000b', 1),
  ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668',
   '22222222-2222-2222-2222-222222222222','aaaaaaaa-0000-0000-0000-000000000008',
   'e3000000-0000-0000-0000-00000000000c', null, 1);

insert into public.plate_appearances
  (id, owner_id, game_id, half_inning_id, start_event_id, result_event_id,
   batter_id, pitcher_id, batting_order, pa_number_in_game, result, rbi, is_complete)
values
  ('fa300000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668','77777777-7777-7777-7777-777777777778','e3000000-0000-0000-0000-000000000002','e3000000-0000-0000-0000-000000000005','aaaaaaaa-0000-0000-0000-000000000006','aaaaaaaa-0000-0000-0000-000000000005',1,1,'strikeout_swinging',0,true),
  ('fa300000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668','77777777-7777-7777-7777-777777777778','e3000000-0000-0000-0000-000000000008','e3000000-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000006','aaaaaaaa-0000-0000-0000-000000000005',1,2,'strikeout_looking',0,true),
  -- Walk Er's entire night: one walk. 0 AB, so SLG is undefined and the old
  -- OPS formula returned NULL for a perfect on-base percentage.
  ('fa300000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668','77777777-7777-7777-7777-777777777778','e3000000-0000-0000-0000-00000000000e','e3000000-0000-0000-0000-00000000000f','aaaaaaaa-0000-0000-0000-000000000007','aaaaaaaa-0000-0000-0000-000000000005',2,3,'walk',0,true);

-- Three pitches total, spread across BOTH of Re Entry's stints.
insert into public.pitches (owner_id, event_id, plate_appearance_id, pitch_number, outcome, balls_before, strikes_before)
values ('11111111-1111-1111-1111-111111111111','e3000000-0000-0000-0000-000000000003','fa300000-0000-0000-0000-000000000001',1,'swinging_strike',0,0),
       ('11111111-1111-1111-1111-111111111111','e3000000-0000-0000-0000-000000000004','fa300000-0000-0000-0000-000000000001',2,'swinging_strike',0,1),
       ('11111111-1111-1111-1111-111111111111','e3000000-0000-0000-0000-000000000009','fa300000-0000-0000-0000-000000000002',1,'called_strike',0,2);

-- An out on No Pa's watch, attached to no plate appearance at all.
insert into public.plays (id, owner_id, game_id, event_id, plate_appearance_id, play_type, outs_recorded, runs_scored)
values ('f3000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666668',
        'e3000000-0000-0000-0000-00000000000d', null,'out',1,0);

-- ------------------------------------------------------------
-- v_pitcher_workload: ONE ROW PER GAME-DAY, not per outing.
--
-- Re Entry has two pitching_appearances rows in this game. The view used to
-- emit one row per appearance while counting pitches per GAME, so both rows
-- showed the full total and sum(pitches_thrown) read 6 instead of 3 — a
-- fabricated rest-rule violation in the one artifact that exists to police
-- them.
-- ------------------------------------------------------------

select is(
  (select count(*)::int from public.v_pitcher_workload
    where game_id = '66666666-6666-6666-6666-666666666668'
      and pitcher_id = 'aaaaaaaa-0000-0000-0000-000000000005'),
  1,
  'a pitcher with two appearances in one game yields exactly one workload row'
);

select is(
  (select pitches_thrown::int from public.v_pitcher_workload
    where game_id = '66666666-6666-6666-6666-666666666668'
      and pitcher_id = 'aaaaaaaa-0000-0000-0000-000000000005'),
  3,
  'that single row carries the true game pitch count, not a per-appearance duplicate'
);

-- ------------------------------------------------------------
-- v_pitcher_workload: a null scheduled_at must not erase eligibility.
-- ------------------------------------------------------------

select is(
  (select game_date from public.v_pitcher_workload
    where game_id = '66666666-6666-6666-6666-666666666668'
      and pitcher_id = 'aaaaaaaa-0000-0000-0000-000000000005'),
  (select created_at::date from public.games where id = '66666666-6666-6666-6666-666666666668'),
  'game_date falls back to created_at when scheduled_at is null'
);

-- 3 pitches clears the min_pitches 2 rung, so 3 rest days apply. Before the
-- fallback this was null + 3 = null: a pitcher who had just thrown showed no
-- eligibility date at all.
select is(
  (select eligible_to_pitch_on from public.v_pitcher_workload
    where game_id = '66666666-6666-6666-6666-666666666668'
      and pitcher_id = 'aaaaaaaa-0000-0000-0000-000000000005'),
  (select created_at::date + 3 from public.games where id = '66666666-6666-6666-6666-666666666668'),
  'eligible_to_pitch_on is still computed when scheduled_at is null'
);

-- ------------------------------------------------------------
-- v_pitching_stats: contributions from EITHER pitcher identity produce a row.
--
-- No Pa recorded an out but is named on no plate appearance. The old assembly
-- selected FROM the plate-appearance CTE and left-joined the outs, so he
-- produced NO ROW AT ALL — an inning of work missing from the box score with
-- nothing to indicate it.
-- ------------------------------------------------------------

select is(
  (select count(*)::int from public.v_pitching_stats
    where game_id = '66666666-6666-6666-6666-666666666668'
      and player_id = 'aaaaaaaa-0000-0000-0000-000000000008'),
  1,
  'a pitcher credited with outs but no completed plate appearance still produces a row'
);

select is(
  (select outs_recorded::int from public.v_pitching_stats
    where game_id = '66666666-6666-6666-6666-666666666668'
      and player_id = 'aaaaaaaa-0000-0000-0000-000000000008'),
  1,
  'that row carries the out he actually recorded'
);

select is(
  (select bf::int from public.v_pitching_stats
    where game_id = '66666666-6666-6666-6666-666666666668'
      and player_id = 'aaaaaaaa-0000-0000-0000-000000000008'),
  0,
  'the plate-appearance columns read 0 for him, not null'
);

-- ------------------------------------------------------------
-- v_batting_stats: OPS for a batter with walks and no at bats.
-- ------------------------------------------------------------

select is(
  (select slg from public.v_batting_stats
    where game_id = '66666666-6666-6666-6666-666666666668'
      and player_id = 'aaaaaaaa-0000-0000-0000-000000000007'),
  null::numeric,
  'slg is genuinely undefined with zero at bats'
);

-- OBP is (0 H + 1 BB + 0 HBP) / (0 AB + 1 BB + 0 HBP + 0 SF) = 1.000.
-- Unguarded, NULL SLG made OPS NULL and a four-walk youth line rendered blank
-- on the app's main screen.
select is(
  (select ops from public.v_batting_stats
    where game_id = '66666666-6666-6666-6666-666666666668'
      and player_id = 'aaaaaaaa-0000-0000-0000-000000000007'),
  1.000::numeric,
  'ops equals obp when there are no at bats, rather than going blank'
);

-- ------------------------------------------------------------
-- Undo, part 1: undoing ONLY the RESULT event.
--
-- This is the regression test for the undo asymmetry: v_batting_stats once
-- gated on the start event alone while v_linescore gated on the result event
-- alone, so "undo the last play" — which undoes the result event — dropped the
-- hit from the linescore while the batting line went on counting it.
-- Both views must move together.
-- ------------------------------------------------------------

insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id) values
  ('e0000000-0000-0000-0000-000000000010','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',16,'pa_start',    '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',17,'ball_in_play','77777777-7777-7777-7777-777777777777');

insert into public.plate_appearances
  (id, owner_id, game_id, half_inning_id, start_event_id, result_event_id,
   batter_id, pitcher_id, batting_order, pa_number_in_game, result, rbi, is_complete)
values
  ('fa000000-0000-0000-0000-000000000007','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-000000000010','e0000000-0000-0000-0000-000000000011','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555',1,7,'double',0,true);

select is(
  (select h::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  3,
  'a newly recorded double raises the batting hit total to 3'
);

select is(
  (select hits::int from public.v_linescore
    where game_id = '66666666-6666-6666-6666-666666666666' and inning_number = 1 and half = 'top'),
  3,
  'the same double raises the linescore hit total to 3'
);

-- Undo the RESULT event only. The start event stays live.
update public.game_events set undone_at = now()
 where id = 'e0000000-0000-0000-0000-000000000011';

select is(
  (select h::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  2,
  'undoing only the result event drops the hit out of v_batting_stats'
);

select is(
  (select hits::int from public.v_linescore
    where game_id = '66666666-6666-6666-6666-666666666666' and inning_number = 1 and half = 'top'),
  2,
  'undoing only the result event drops the same hit out of v_linescore'
);

-- ------------------------------------------------------------
-- Undo, part 2: undoing ONLY the START event must work the other way round.
-- ------------------------------------------------------------

insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id) values
  ('e0000000-0000-0000-0000-000000000012','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',18,'pa_start',    '77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',19,'ball_in_play','77777777-7777-7777-7777-777777777777');

insert into public.plate_appearances
  (id, owner_id, game_id, half_inning_id, start_event_id, result_event_id,
   batter_id, pitcher_id, batting_order, pa_number_in_game, result, rbi, is_complete)
values
  ('fa000000-0000-0000-0000-000000000008','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-000000000012','e0000000-0000-0000-0000-000000000013','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555',1,8,'triple',0,true);

select is(
  (select h::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  3,
  'a newly recorded triple raises the batting hit total to 3'
);

-- Undo the START event only. The result event stays live.
update public.game_events set undone_at = now()
 where id = 'e0000000-0000-0000-0000-000000000012';

select is(
  (select h::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  2,
  'undoing only the start event drops the hit out of v_batting_stats'
);

select is(
  (select hits::int from public.v_linescore
    where game_id = '66666666-6666-6666-6666-666666666666' and inning_number = 1 and half = 'top'),
  2,
  'undoing only the start event drops the same hit out of v_linescore'
);

-- ------------------------------------------------------------
-- RLS. The views are the read surface for `authenticated`, so every one of them
-- must honour the per-table policies rather than running with the postgres
-- owner's rights. Asserted on all six, not just one: this is the property that
-- keeps one scorer out of another scorer's games.
-- ------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

select is(
  (select h::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  2,
  'the owning scorer reads their own batting line through the view'
);

set local request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated"}';

select is((select count(*)::int from public.v_scored_plate_appearances), 0, 'v_scored_plate_appearances leaks nothing to another authenticated user');
select is((select count(*)::int from public.v_play_pitcher),     0, 'v_play_pitcher leaks nothing to another authenticated user');
select is((select count(*)::int from public.v_batting_stats),    0, 'v_batting_stats leaks nothing to another authenticated user');
select is((select count(*)::int from public.v_pitching_stats),   0, 'v_pitching_stats leaks nothing to another authenticated user');
select is((select count(*)::int from public.v_fielding_stats),   0, 'v_fielding_stats leaks nothing to another authenticated user');
select is((select count(*)::int from public.v_linescore),        0, 'v_linescore leaks nothing to another authenticated user');
select is((select count(*)::int from public.v_pitcher_workload), 0, 'v_pitcher_workload leaks nothing to another authenticated user');

reset role;

-- ------------------------------------------------------------
-- An undone pitching change must stop attributing plays. Left until last
-- because it empties v_play_pitcher for this game.
-- ------------------------------------------------------------

update public.game_events set undone_at = now()
 where id = 'e0000000-0000-0000-0000-000000000001';

select is(
  (select count(*)::int from public.v_play_pitcher
    where game_id = '66666666-6666-6666-6666-666666666666'),
  0,
  'undoing the entry event stops the appearance attributing plays in v_play_pitcher'
);

select is(
  (select count(*)::int from public.v_pitcher_workload
    where game_id = '66666666-6666-6666-6666-666666666666'),
  0,
  'undoing the entry event removes the appearance from v_pitcher_workload'
);

select * from finish();
rollback;
