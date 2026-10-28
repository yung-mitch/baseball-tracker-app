-- ============================================================
-- get_game_state on a game that has not started (20261028000300).
-- It used to fail with "record v_batter is not assigned yet", so the game
-- screen of every scheduled or postponed game could not load.
-- ============================================================

begin;

truncate table public.leagues cascade;
select plan(6);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','35000000-0000-0000-0000-000000000001',
        'authenticated','authenticated','viewer35@example.com','x', now(), now(), now());

insert into public.leagues (id, name) values ('35000000-0000-0000-0000-00000000000a', 'League 35');
insert into public.seasons (id, league_id, name, is_current)
values ('35000000-0000-0000-0000-00000000005a', '35000000-0000-0000-0000-00000000000a', 'S', true);
insert into public.league_memberships (league_id, user_id, role)
values ('35000000-0000-0000-0000-00000000000a', '35000000-0000-0000-0000-000000000001', 'viewer');
insert into public.teams (id, league_id, name) values
  ('35000000-0000-0000-0000-0000000000a1', '35000000-0000-0000-0000-00000000000a', 'Home'),
  ('35000000-0000-0000-0000-0000000000a2', '35000000-0000-0000-0000-00000000000a', 'Away');
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, status, ruleset_snapshot, scheduled_at)
values ('35000000-0000-0000-0000-0000000000c1', '35000000-0000-0000-0000-00000000000a', '35000000-0000-0000-0000-00000000005a',
        '35000000-0000-0000-0000-0000000000a1', '35000000-0000-0000-0000-0000000000a2', 'scheduled', '{}'::jsonb, now() + interval '1 day'),
       ('35000000-0000-0000-0000-0000000000c2', '35000000-0000-0000-0000-00000000000a', '35000000-0000-0000-0000-00000000005a',
        '35000000-0000-0000-0000-0000000000a1', '35000000-0000-0000-0000-0000000000a2', 'postponed', '{}'::jsonb, now() + interval '2 days');

set local role authenticated;
set local request.jwt.claims = '{"sub":"35000000-0000-0000-0000-000000000001","role":"authenticated"}';

select lives_ok($$select public.get_game_state('35000000-0000-0000-0000-0000000000c1')$$,
  'a scheduled game has a state');
select is(public.get_game_state('35000000-0000-0000-0000-0000000000c1')->>'status', 'scheduled',
  'the status is scheduled');
select ok(public.get_game_state('35000000-0000-0000-0000-0000000000c1') @> '{"batter": null, "on_deck": null, "in_hole": null, "pa_open": false, "outs": 0}'::jsonb,
  'no batter, on deck or in the hole, no open at-bat, no outs');
select is(public.get_game_state('35000000-0000-0000-0000-0000000000c1')->'score', '{"home": 0, "away": 0}'::jsonb,
  'the score is 0-0');
select lives_ok($$select public.get_game_state('35000000-0000-0000-0000-0000000000c2')$$,
  'a postponed game has a state');
select is(public.get_game_state('35000000-0000-0000-0000-0000000000c2')->>'status', 'postponed',
  'the status is postponed');

reset role;
select * from finish();
rollback;
