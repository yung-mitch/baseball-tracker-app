begin;
select plan(18);

select has_table('public', 'game_events',       'game_events table exists');
select has_table('public', 'plate_appearances', 'plate_appearances table exists');
select has_table('public', 'pitches',           'pitches table exists');

-- RLS is on
select ok(
  (select relrowsecurity from pg_class where oid = 'public.game_events'::regclass),
  'RLS is enabled on game_events'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.plate_appearances'::regclass),
  'RLS is enabled on plate_appearances'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.pitches'::regclass),
  'RLS is enabled on pitches'
);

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

insert into public.teams (id, league_id, name) values
  ('22222222-2222-2222-2222-222222222222','ee000000-0000-0000-0000-00000000000a','Rockets'),
  ('33333333-3333-3333-3333-333333333333','ee000000-0000-0000-0000-00000000000a','Comets');
insert into public.players (id, league_id, first_name, last_name) values
  ('44444444-4444-4444-4444-444444444444','ee000000-0000-0000-0000-00000000000a','Bat','Ter'),
  ('55555555-5555-5555-5555-555555555555','ee000000-0000-0000-0000-00000000000a','Pit','Cher');
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, status, ruleset_snapshot)
values ('66666666-6666-6666-6666-666666666666','ee000000-0000-0000-0000-00000000000a', 'ee000000-0000-0000-0000-00000000005a',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'in_progress','{"regulation_innings":6}'::jsonb);
insert into public.half_innings (id, game_id, inning_number, half, batting_team_id, fielding_team_id)
values ('77777777-7777-7777-7777-777777777777','66666666-6666-6666-6666-666666666666',1,'top',
        '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222');

insert into public.game_events (id, game_id, seq, event_type, half_inning_id)
values ('88888888-8888-8888-8888-888888888888','66666666-6666-6666-6666-666666666666', 1, 'pa_start','77777777-7777-7777-7777-777777777777');

-- The ordering guard: two events cannot share a sequence number in one game.
-- half_inning_id is supplied because a 'pitch' event now REQUIRES one (see the
-- half_inning_id assertion below); without it this would fail the CHECK before
-- it ever reached the unique index and would assert the wrong thing.
select throws_ok(
  $$insert into public.game_events (game_id, seq, event_type, half_inning_id)
    values ('66666666-6666-6666-6666-666666666666', 1, 'pitch',
            '77777777-7777-7777-7777-777777777777')$$,
  '23505',
  null,
  'duplicate (game_id, seq) is rejected — the event log stays totally ordered'
);

-- An unknown event type is rejected
select throws_ok(
  $$insert into public.game_events (game_id, seq, event_type, half_inning_id)
    values ('66666666-6666-6666-6666-666666666666', 2, 'rain_delay',
            '77777777-7777-7777-7777-777777777777')$$,
  '23514',
  null,
  'unknown event_type is rejected'
);

-- Only 'game_start' and 'game_end' may float free of a half inning. Every
-- other event happens inside one, and a null here used to be tolerated: it
-- made the event vanish from v_play_pitcher and reported zero pitching stats
-- for the half inning instead of raising anything. Now it cannot be written.
select throws_ok(
  $$insert into public.game_events (game_id, seq, event_type, half_inning_id)
    values ('66666666-6666-6666-6666-666666666666', 20, 'pitch', null)$$,
  '23514',
  null,
  'a pitch event with a null half_inning_id is rejected - it would silently zero out pitching stats'
);

insert into public.plate_appearances
  (id, game_id, half_inning_id, start_event_id, batter_id, pitcher_id, batting_order, pa_number_in_game)
values ('99999999-9999-9999-9999-999999999999','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777',
        '88888888-8888-8888-8888-888888888888','44444444-4444-4444-4444-444444444444',
        '55555555-5555-5555-5555-555555555555', 1, 1);

insert into public.game_events (id, game_id, seq, event_type, half_inning_id)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','66666666-6666-6666-6666-666666666666', 3, 'pitch','77777777-7777-7777-7777-777777777777');

insert into public.pitches (event_id, plate_appearance_id, pitch_number, outcome, balls_before, strikes_before)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        '99999999-9999-9999-9999-999999999999', 1, 'called_strike', 0, 0);

select is(
  -- Scoped to this fixture's plate appearance: the seed has a scored game.
  (select count(*)::int from public.pitches where outcome = 'called_strike'
      and plate_appearance_id = '99999999-9999-9999-9999-999999999999'),
  1,
  'a pitch can be recorded against a plate appearance'
);

-- A count cannot reach 4 balls or 3 strikes before the pitch is thrown
select throws_ok(
  $$insert into public.pitches (event_id, plate_appearance_id, pitch_number, outcome, balls_before, strikes_before)
    values ('88888888-8888-8888-8888-888888888888',
            '99999999-9999-9999-9999-999999999999', 2, 'ball', 4, 0)$$,
  '23514',
  null,
  'balls_before of 4 is rejected — the plate appearance would already be over'
);

-- A game_start event (Task 5's starting pitcher appearance anchors to this)
select lives_ok(
  $$insert into public.game_events (id, game_id, seq, event_type)
    values ('cccccccc-cccc-cccc-cccc-cccccccccccc','66666666-6666-6666-6666-666666666666', 4, 'game_start')$$,
  'a game_start event can be recorded'
);

-- The append-only guard: history cannot be rewritten, only undone
select throws_ok(
  $$update public.game_events set seq = 99 where id = '88888888-8888-8888-8888-888888888888'$$,
  '23514',
  null,
  'game_events seq cannot be rewritten'
);

-- Undo is non-destructive: setting undone_at is the one permitted change
select lives_ok(
  $$update public.game_events set undone_at = now() where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'$$,
  'undo succeeds — only undone_at may change'
);
select is(
  (select count(*)::int from public.pitches where plate_appearance_id = '99999999-9999-9999-9999-999999999999'),
  1,
  'undoing an event leaves its pitch row physically present for audit'
);

-- A plate appearance must not contain two "pitch 1" rows
insert into public.game_events (id, game_id, seq, event_type, half_inning_id)
values ('dddddddd-dddd-dddd-dddd-dddddddddddd','66666666-6666-6666-6666-666666666666', 5, 'pitch','77777777-7777-7777-7777-777777777777');
select throws_ok(
  $$insert into public.pitches (event_id, plate_appearance_id, pitch_number, outcome, balls_before, strikes_before)
    values ('dddddddd-dddd-dddd-dddd-dddddddddddd',
            '99999999-9999-9999-9999-999999999999', 1, 'ball', 0, 1)$$,
  '23505',
  null,
  'duplicate pitch_number within one plate appearance is rejected'
);

-- The audit trail cannot be deleted, even by its own league commissioner
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok(
  $$delete from public.game_events where id = '88888888-8888-8888-8888-888888888888'$$,
  '42501',
  null,
  'authenticated cannot delete game_events - audit trail is protected'
);

-- ...and it cannot be TRUNCATED either, which is the hole DELETE alone left
-- open. TRUNCATE is not subject to row level security and fires no row
-- trigger, so it walks straight past both the league policy and the
-- append-only guard; `truncate ... cascade` would take the whole event log and
-- every payload table with it. Supabase's bootstrap `grant all on tables`
-- hands this out by default - the revoke in
-- 20260918000100_identity_rules_org.sql is what takes it back.
select throws_ok(
  $$truncate public.game_events$$,
  '42501',
  null,
  'authenticated cannot truncate game_events - audit trail is protected'
);
reset role;

select * from finish();
rollback;
