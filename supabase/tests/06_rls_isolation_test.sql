-- ============================================================
-- RLS isolation: proof that one signed-in user cannot read or forge
-- another user's rows.
--
-- This is the dedicated, systematic isolation test. 01_identity_rules_org_test
-- and 05_stats_views_test already carry a handful of cross-user assertions;
-- this file is where every table family and both read surfaces (base tables
-- and the security_invoker views) get checked deliberately, in one place.
--
-- FIXTURE NOTE: Bob gets a full, real half inning (game, half_inning,
-- game_events, a plate appearance, a play, a runner_advance) rather than a
-- bare team row. An "Alice sees zero rows" assertion against an empty table
-- proves nothing — it would pass even if RLS were switched off entirely,
-- simply because there is no data to leak. Giving Bob a genuine home run
-- means v_batting_stats and v_linescore have a real, non-zero row to hide
-- before Alice's queries against them are asserted to return zero.
-- ============================================================

begin;
select plan(15);

-- Two separate users.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'authenticated','authenticated','alice@example.com','x', now(), now(), now()),
       ('00000000-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'authenticated','authenticated','bob@example.com','x', now(), now(), now());

-- Alice: one team. This is all Alice needs; every assertion about Alice's
-- own visibility only checks this row.
insert into public.teams (id, owner_id, name) values
  ('a0000000-0000-0000-0000-00000000000a','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Alice Team');

-- Bob: two teams (a game needs a distinct home and away team), a batter and
-- a pitcher, a game, one half inning, the event spine for a single plate
-- appearance, and the play + runner_advance that make it a home run. This
-- gives Bob a real, non-empty row in both v_batting_stats and v_linescore.
insert into public.teams (id, owner_id, name) values
  ('b0000000-0000-0000-0000-00000000000b','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Bob Team'),
  ('b0000000-0000-0000-0000-00000000002b','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Bob Team B');

insert into public.players (id, owner_id, first_name, last_name) values
  ('b1111111-1111-1111-1111-111111111111','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Original','Batter'),
  ('b2222222-2222-2222-2222-222222222222','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Bob','Pitcher');

insert into public.games (id, owner_id, home_team_id, away_team_id, status, ruleset_snapshot)
values ('b3333333-3333-3333-3333-333333333333','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b0000000-0000-0000-0000-00000000000b','b0000000-0000-0000-0000-00000000002b',
        'final', '{}'::jsonb);

insert into public.half_innings (id, owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
values ('b4444444-4444-4444-4444-444444444444','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b3333333-3333-3333-3333-333333333333',1,'top',
        'b0000000-0000-0000-0000-00000000002b','b0000000-0000-0000-0000-00000000000b');

insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id) values
  ('b5000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','b3333333-3333-3333-3333-333333333333',1,'game_start',   null),
  ('b5000000-0000-0000-0000-000000000002','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','b3333333-3333-3333-3333-333333333333',2,'pa_start',     'b4444444-4444-4444-4444-444444444444'),
  ('b5000000-0000-0000-0000-000000000003','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','b3333333-3333-3333-3333-333333333333',3,'ball_in_play', 'b4444444-4444-4444-4444-444444444444');

insert into public.plate_appearances
  (id, owner_id, game_id, half_inning_id, start_event_id, result_event_id,
   batter_id, pitcher_id, batting_order, pa_number_in_game, result, rbi, is_complete)
values
  ('b6000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','b3333333-3333-3333-3333-333333333333',
   'b4444444-4444-4444-4444-444444444444','b5000000-0000-0000-0000-000000000002','b5000000-0000-0000-0000-000000000003',
   'b1111111-1111-1111-1111-111111111111','b2222222-2222-2222-2222-222222222222',1,1,'home_run',1,true);

insert into public.plays (id, owner_id, game_id, event_id, plate_appearance_id, play_type, outs_recorded, runs_scored)
values ('b7000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','b3333333-3333-3333-3333-333333333333',
        'b5000000-0000-0000-0000-000000000003','b6000000-0000-0000-0000-000000000001','hit',0,1);

insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, is_out, advance_reason)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','b7000000-0000-0000-0000-000000000001',
        'b1111111-1111-1111-1111-111111111111',0,4,false,'hit');

-- ------------------------------------------------------------
-- Sanity check, as BOB: prove the fixture actually produces non-zero rows
-- through the views before anyone claims Alice can't see them. If these two
-- assertions ever return zero, the "Alice sees zero" assertions below would
-- be vacuous and prove nothing.
-- ------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';

select is(
  (select h::int from public.v_batting_stats where player_id = 'b1111111-1111-1111-1111-111111111111'),
  1,
  'sanity check: Bob''s own home run shows up as a hit in his v_batting_stats'
);

select is(
  (select runs::int from public.v_linescore
    where game_id = 'b3333333-3333-3333-3333-333333333333' and inning_number = 1 and half = 'top'),
  1,
  'sanity check: Bob''s own home run shows up as a run in his v_linescore'
);

-- ------------------------------------------------------------
-- Act as ALICE.
-- ------------------------------------------------------------

set local request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

select is(
  (select count(*)::int from public.teams),
  1,
  'Alice sees only her own team'
);

select is(
  (select name from public.teams),
  'Alice Team',
  'the row Alice sees is hers'
);

-- Alice cannot create a row owned by Bob.
select throws_ok(
  $$insert into public.teams (owner_id, name)
    values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Forged Team')$$,
  '42501',
  null,
  'Alice cannot insert a row owned by Bob — WITH CHECK blocks it'
);

-- Root entity: players. If the USING clause on players were missing, wrong
-- (e.g. comparing to the wrong column), or always-true, this would return 1
-- instead of 0 because Bob's row genuinely exists.
select is(
  (select count(*)::int from public.players where id = 'b1111111-1111-1111-1111-111111111111'),
  0,
  'Alice cannot select Bob''s player row'
);

-- Game-scoped table: games. Same failure mode as above — a broken policy
-- would surface Bob's real game row to Alice.
select is(
  (select count(*)::int from public.games where id = 'b3333333-3333-3333-3333-333333333333'),
  0,
  'Alice cannot select Bob''s game row'
);

-- Event-log table: game_events. This is the append-only spine; a leak here
-- would expose another user's entire play-by-play history, not just a
-- summary row.
select is(
  (select count(*)::int from public.game_events where id = 'b5000000-0000-0000-0000-000000000001'),
  0,
  'Alice cannot select Bob''s game_events row'
);

-- Alice attempts to UPDATE Bob's player row. Because the row is invisible to
-- her under the USING clause, the UPDATE simply matches zero rows rather
-- than erroring — lives_ok asserts it does not raise. The real proof is the
-- next assertion, made from Bob's side.
select lives_ok(
  $$update public.players set first_name = 'Hacked' where id = 'b1111111-1111-1111-1111-111111111111'$$,
  'Alice''s UPDATE against Bob''s player row runs without error (matches zero rows)'
);

-- Views: the app's primary read surface. If security_invoker were ever
-- dropped from a view (or set back to the definer default), these views
-- would run with the view owner's privileges and bypass RLS entirely,
-- silently handing Alice Bob's whole box score. Bob's sanity-check assertions
-- above prove these rows are real, not merely absent.
select is(
  (select count(*)::int from public.v_batting_stats where game_id = 'b3333333-3333-3333-3333-333333333333'),
  0,
  'Alice sees zero rows through v_batting_stats for Bob''s game'
);

select is(
  (select count(*)::int from public.v_linescore where game_id = 'b3333333-3333-3333-3333-333333333333'),
  0,
  'Alice sees zero rows through v_linescore for Bob''s game'
);

-- ------------------------------------------------------------
-- Back to BOB: confirm the UPDATE Alice ran above truly changed nothing. If
-- the WITH CHECK / USING pairing on players were broken such that Alice's
-- UPDATE reached the row, this would read 'Hacked' instead of 'Original'.
-- ------------------------------------------------------------

set local request.jwt.claims = '{"sub":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","role":"authenticated"}';

select is(
  (select first_name from public.players where id = 'b1111111-1111-1111-1111-111111111111'),
  'Original',
  'Bob''s player row is unchanged after Alice''s UPDATE attempt'
);

-- ------------------------------------------------------------
-- Act as ANON (not signed in at all). auth.uid() resolves to null with no
-- "sub" claim, so the owner_id = auth.uid() policies match nothing —
-- anon has SELECT granted at the privilege level (inherited from the
-- platform bootstrap, same as authenticated), so a broken policy here would
-- surface actual rows rather than fail on a grant error.
-- ------------------------------------------------------------

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';

select is(
  (select count(*)::int from public.teams),
  0,
  'anon sees no teams at all'
);

select is(
  (select count(*)::int from public.players),
  0,
  'anon sees no players at all'
);

-- Seeing nothing is not the same as being unable to destroy everything.
-- TRUNCATE ignores row level security entirely and fires no row trigger, so
-- anon's inability to SELECT a single row would not have stopped it from
-- wiping the table — and `cascade` from game_events took nine tables with it.
-- Supabase's bootstrap `alter default privileges ... grant all on tables to
-- anon` handed this out; 20260918000100_identity_rules_org.sql takes it back
-- at the same level, and 20260918000500_stats_views.sql re-revokes it against
-- every concrete table as a backstop.
select throws_ok(
  $$truncate public.game_events$$,
  '42501',
  null,
  'anon cannot truncate game_events - TRUNCATE bypasses RLS, so the grant is the only guard'
);

reset role;

select * from finish();
rollback;
