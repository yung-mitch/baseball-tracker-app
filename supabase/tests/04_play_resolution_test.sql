begin;
select plan(15);

select has_table('public', 'plays',                 'plays table exists');
select has_table('public', 'hit_locations',         'hit_locations table exists');
select has_table('public', 'runner_advances',       'runner_advances table exists');
select has_table('public', 'fielding_credits',      'fielding_credits table exists');
select has_table('public', 'substitutions',         'substitutions table exists');
select has_table('public', 'pitching_appearances',  'pitching_appearances table exists');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','11111111-1111-1111-1111-111111111111',
        'authenticated','authenticated','scorer@example.com','x', now(), now(), now());
insert into public.teams (id, owner_id, name) values
  ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','Rockets'),
  ('33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111','Comets');
insert into public.players (id, owner_id, first_name, last_name) values
  ('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111','Bat','Ter'),
  ('55555555-5555-5555-5555-555555555555','11111111-1111-1111-1111-111111111111','Run','Ner'),
  ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','Short','Stop'),
  ('aaaaaaaa-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','Second','Base');
insert into public.games (id, owner_id, home_team_id, away_team_id, status, ruleset_snapshot)
values ('66666666-6666-6666-6666-666666666666','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'in_progress','{}'::jsonb);
insert into public.half_innings (id, owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
values ('77777777-7777-7777-7777-777777777777','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666',1,'top',
        '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222');
insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id)
values ('88888888-8888-8888-8888-888888888888','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666', 1, 'ball_in_play','77777777-7777-7777-7777-777777777777');

insert into public.plays (id, owner_id, game_id, event_id, play_type, batted_ball_type, outs_recorded, runs_scored)
values ('99999999-9999-9999-9999-999999999999','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666','88888888-8888-8888-8888-888888888888',
        'out','ground', 2, 1);

-- A 6-4-3 double play with a run scoring: several runners move on one play.
insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, is_out, advance_reason)
values ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
        '55555555-5555-5555-5555-555555555555', 3, 4, false, 'forced'),
       ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
        '44444444-4444-4444-4444-444444444444', 0, null, true, 'forced');

select is(
  (select count(*)::int from public.runner_advances where play_id = '99999999-9999-9999-9999-999999999999'),
  2,
  'one play can move multiple runners — a DP with a run scoring is representable'
);

-- Fielding credits preserve scorebook order (6-4-3)
insert into public.fielding_credits (owner_id, play_id, player_id, position, credit_type, sequence)
values ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
        'aaaaaaaa-0000-0000-0000-000000000001','SS','assist', 1),
       ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
        'aaaaaaaa-0000-0000-0000-000000000002','2B','putout', 2);

select is(
  (select string_agg(position, '-' order by sequence) from public.fielding_credits
   where play_id = '99999999-9999-9999-9999-999999999999'),
  'SS-2B',
  'fielding credits preserve the order of the play'
);

-- A runner cannot both be out and reach a base
select throws_ok(
  $$insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, is_out, advance_reason)
    values ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
            '55555555-5555-5555-5555-555555555555', 1, 2, true, 'forced')$$,
  '23514',
  null,
  'a runner marked out cannot also be credited with reaching a base'
);

-- A runner cannot be moved twice on the same play — that would silently
-- double-count a run or an out in every Task 6 aggregate.
select throws_ok(
  $$insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, is_out, advance_reason)
    values ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
            '55555555-5555-5555-5555-555555555555', 2, 3, false, 'forced')$$,
  '23505',
  null,
  'a duplicate (play_id, runner_id) runner_advance is rejected'
);

-- Two fielders cannot share the same slot in the scorebook sequence — that
-- would make string_agg(... order by sequence) non-deterministic.
select throws_ok(
  $$insert into public.fielding_credits (owner_id, play_id, player_id, position, credit_type, sequence)
    values ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
            'aaaaaaaa-0000-0000-0000-000000000001','SS','putout', 1)$$,
  '23505',
  null,
  'a duplicate (play_id, sequence) fielding_credit is rejected'
);

-- A starting pitcher's appearance anchors to the game_start event.
insert into public.game_events (id, owner_id, game_id, seq, event_type)
values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666', 2, 'game_start');
insert into public.players (id, owner_id, first_name, last_name) values
  ('aaaaaaaa-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','Starting','Pitcher'),
  ('aaaaaaaa-0000-0000-0000-000000000004','11111111-1111-1111-1111-111111111111','Reliever','Pitcher');
insert into public.pitching_appearances (owner_id, game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
values ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',
        '22222222-2222-2222-2222-222222222222','aaaaaaaa-0000-0000-0000-000000000003',
        'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 1);

-- A second OPEN appearance for the same (game_id, team_id) would make Task 6's
-- pitcher-resolution view match ambiguously and double-count.
select throws_ok(
  $$insert into public.pitching_appearances (owner_id, game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',
            '22222222-2222-2222-2222-222222222222','aaaaaaaa-0000-0000-0000-000000000004',
            '88888888-8888-8888-8888-888888888888', 1)$$,
  '23505',
  null,
  'a second open pitching_appearance for the same (game_id, team_id) is rejected'
);

-- ------------------------------------------------------------
-- Cross-game guard on the denormalized game_id.
--
-- plays.game_id is a denormalized copy of its event's game_id, kept so the
-- statistics views need no extra join. An unconstrained copy can disagree with
-- its source, and when it does, one v_pitching_stats row describes two
-- different games: that view groups by plays.game_id while v_play_pitcher
-- resolves the pitcher through the EVENT's game_id. The composite FK
-- (event_id, game_id) -> game_events (id, game_id) makes the disagreement
-- unrepresentable.
-- ------------------------------------------------------------

insert into public.games (id, owner_id, home_team_id, away_team_id, status, ruleset_snapshot)
values ('60000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'in_progress','{}'::jsonb);

-- A fresh event belonging squarely to the FIRST game.
insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id)
values ('e0000000-0000-0000-0000-0000000000f1','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666', 3, 'ball_in_play',
        '77777777-7777-7777-7777-777777777777');

select throws_ok(
  $$insert into public.plays (owner_id, game_id, event_id, play_type, outs_recorded)
    values ('11111111-1111-1111-1111-111111111111','60000000-0000-0000-0000-000000000002',
            'e0000000-0000-0000-0000-0000000000f1','out', 1)$$,
  '23503',
  null,
  'a play filed under one game cannot reference another game''s event'
);

-- plays/hit_locations/runner_advances/fielding_credits/substitutions/pitching_appearances
-- are event payloads under the same append-only audit guarantee as the event
-- spine. Undo sets game_events.undone_at; payload rows must survive for audit.
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok(
  $$delete from public.plays where id = '99999999-9999-9999-9999-999999999999'$$,
  '42501',
  null,
  'authenticated cannot delete plays - audit trail is protected'
);

-- Defensive: half_innings has no delete grant either, even though it has no
-- deleted_at column, because game_events references it with ON DELETE
-- CASCADE — a delete grant here would let a client destroy the event log
-- indirectly through the composite FK.
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok(
  $$delete from public.half_innings where id = '77777777-7777-7777-7777-777777777777'$$,
  '42501',
  null,
  'authenticated cannot delete half_innings - guards the cascade into game_events'
);
reset role;

select * from finish();
rollback;
