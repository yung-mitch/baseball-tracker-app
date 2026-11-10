-- ============================================================
-- Simple leagues (v2), Task 3: name-only teams, placeholder players and
-- ad-hoc game creation (20261104000300_name_only_teams.sql).
-- Users (43000000-0000-0000-0000-0000000000NN): 01 owner, 02 scorer,
-- 03 viewer, 04 owner of another league.
-- ============================================================
begin;
select plan(33);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('43000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('no-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 4) as n;

create temp table t43 (k text primary key, id uuid);
grant all on t43 to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"43000000-0000-0000-0000-000000000001","role":"authenticated"}';
insert into t43 select 'L1', public.create_league('No League');
select public.set_league_role((select id from t43 where k = 'L1'), '43000000-0000-0000-0000-000000000002', 'scorer');
select public.set_league_role((select id from t43 where k = 'L1'), '43000000-0000-0000-0000-000000000003', 'viewer');
set local request.jwt.claims = '{"sub":"43000000-0000-0000-0000-000000000004","role":"authenticated"}';
insert into t43 select 'L2', public.create_league('Other League');
reset role;
insert into t43 select 'S1', id from public.seasons where league_id = (select id from t43 where k = 'L1');
insert into t43 select 'S2', id from public.seasons where league_id = (select id from t43 where k = 'L2');
insert into public.teams (id, league_id, name)
values ('43a00000-0000-0000-0000-000000000001', (select id from t43 where k = 'L1'), 'Tigers'),
       ('43a00000-0000-0000-0000-000000000002', (select id from t43 where k = 'L1'), 'Hawks');

-- Shape
select col_default_is('public', 'teams', 'kind', 'rostered', 'teams.kind defaults to rostered');
select throws_ok($$insert into public.teams (league_id, name, kind) values ((select id from t43 where k = 'L1'), 'Bad', 'x')$$,
  '23514', null, 'teams.kind admits only rostered and name_only');
select throws_ok($$insert into public.teams (league_id, name) values ((select id from t43 where k = 'L1'), '  TIGERS ')$$,
  '23505', null, 'team names are unique per league, case and trim insensitive');
select lives_ok($$insert into public.teams (league_id, name) values ((select id from t43 where k = 'L2'), 'Tigers')$$,
  'the same name is fine in another league');
select has_column('public', 'players', 'light', 'players.light exists');
select has_column('public', 'players', 'placeholder_team_id', 'players.placeholder_team_id exists');
select has_column('public', 'players', 'placeholder_slot', 'players.placeholder_slot exists');
select lives_ok($$insert into public.players (league_id, first_name, last_name, light) values ((select id from t43 where k = 'L1'), null, null, true)$$,
  'a light player may have null names');
select throws_ok($$insert into public.players (league_id, first_name, last_name) values ((select id from t43 where k = 'L1'), null, null)$$,
  '23514', null, 'a non-light player still needs names');
select throws_ok($$insert into public.players (league_id, first_name, last_name, light) values ((select id from t43 where k = 'L1'), '', 'x', true)$$,
  '23514', null, 'a light player with an empty first name is refused');

-- placeholder_player
insert into t43 select 'ph1', private.placeholder_player('43a00000-0000-0000-0000-000000000001', 1);
insert into t43 select 'ph1b', private.placeholder_player('43a00000-0000-0000-0000-000000000001', 1);
insert into t43 select 'ph0', private.placeholder_player('43a00000-0000-0000-0000-000000000001', 0);
select is((select id from t43 where k = 'ph1'), (select id from t43 where k = 'ph1b'), 'placeholder_player is idempotent');
select isnt((select id from t43 where k = 'ph1'), (select id from t43 where k = 'ph0'), 'each slot has its own placeholder');
select is((select format('%s|%s|%s|%s|%s', first_name, last_name, light, placeholder_slot, league_id = (select id from t43 where k = 'L1'))
             from public.players where id = (select id from t43 where k = 'ph1')),
  'Batter|1|f|1|t', 'batter placeholder: name, slot, league');
select is((select format('%s|%s', first_name, last_name) from public.players where id = (select id from t43 where k = 'ph0')),
  'Pitcher|0', 'slot 0 is the Pitcher');
select throws_ok($$select private.placeholder_player('43a00000-0000-0000-0000-000000000001', -1)$$,
  '22023', null, 'a negative slot is refused');
select throws_ok($$select private.placeholder_player(gen_random_uuid(), 1)$$,
  '22023', null, 'an unknown team is refused');
select throws_ok($$insert into public.players (league_id, first_name, last_name, placeholder_team_id, placeholder_slot)
                    values ((select id from t43 where k = 'L1'), 'Batter', '1', '43a00000-0000-0000-0000-000000000001', 1)$$,
  '23505', null, 'one placeholder per team and slot');

-- find_or_create_name_only_team
select is(private.find_or_create_name_only_team((select id from t43 where k = 'L1'), ' tigers '),
  '43a00000-0000-0000-0000-000000000001'::uuid, 'a typed name reuses an existing team, case and trim insensitive');
insert into t43 select 'new', private.find_or_create_name_only_team((select id from t43 where k = 'L1'), '  Wolves ');
select is((select format('%s|%s', name, kind) from public.teams where id = (select id from t43 where k = 'new')),
  'Wolves|name_only', 'an unknown name creates a trimmed name_only team');

-- create_adhoc_game
set local role authenticated;
set local request.jwt.claims = '{"sub":"43000000-0000-0000-0000-000000000002","role":"authenticated"}';
insert into t43 select 'g1', public.create_adhoc_game(p_season => (select id from t43 where k = 'S1'),
  p_home_team => '43a00000-0000-0000-0000-000000000002', p_away_name => ' Bears ', p_venue => 'Field 3');
select is((select format('%s|%s|%s', g.status, g.venue, t.kind)
             from public.games g join public.teams t on t.id = g.away_team_id where g.id = (select id from t43 where k = 'g1')),
  'scheduled|Field 3|name_only', 'scorer: ad-hoc game with a typed name; a name_only team appears');
select ok((select abs(extract(epoch from now() - scheduled_at)) < 5 from public.games where id = (select id from t43 where k = 'g1')),
  'scheduled_at is now()');
insert into t43 select 'g2', public.create_adhoc_game(p_season => (select id from t43 where k = 'S1'),
  p_home_name => 'tigers', p_away_name => 'Bears');
select is((select home_team_id from public.games where id = (select id from t43 where k = 'g2')),
  '43a00000-0000-0000-0000-000000000001'::uuid, 'typing tigers reuses Tigers');
select is((select count(*)::int from public.teams where league_id = (select id from t43 where k = 'L1') and lower(name) = 'bears'), 1,
  'Bears is reused, not duplicated');
select throws_ok($$select public.create_adhoc_game(p_season => (select id from t43 where k = 'S1'),
  p_home_name => 'Foxes', p_away_name => 'Owls')$$,
  '22023', 'a game needs at least one team with a roster', 'two typed new names (no roster) are refused');
select throws_ok($$select public.create_adhoc_game(p_season => (select id from t43 where k = 'S1'),
  p_home_team => (select id from public.teams where name = 'Wolves' and kind = 'name_only'), p_away_name => 'Owls')$$,
  '22023', 'a game needs at least one team with a roster', 'a name_only team plus a new name is refused');
select throws_ok($$select public.create_adhoc_game(p_season => (select id from t43 where k = 'S1'),
  p_home_team => '43a00000-0000-0000-0000-000000000001', p_home_name => 'X', p_away_name => 'Y')$$,
  '22023', null, 'a side with both a team and a name is refused');
select throws_ok($$select public.create_adhoc_game(p_season => (select id from t43 where k = 'S1'), p_home_name => 'Solo')$$,
  '22023', null, 'a side with neither is refused');
select throws_ok($$select public.create_adhoc_game(p_season => (select id from t43 where k = 'S2'), p_home_name => 'A', p_away_name => 'B')$$,
  '42501', null, 'a season of a league the caller cannot score in is refused');
select throws_ok($$select public.create_adhoc_game(p_season => (select id from t43 where k = 'S1'),
  p_home_team => '43a00000-0000-0000-0000-000000000001', p_away_team => (select id from public.teams where league_id = (select id from t43 where k = 'L2') limit 1))$$,
  '22023', null, 'a team of another league is refused');
select throws_ok($$insert into public.teams (league_id, name) values ((select id from t43 where k = 'L1'), 'Direct')$$,
  '42501', null, 'a scorer cannot insert into teams directly');
select throws_ok($$insert into public.games (league_id, season_id, home_team_id, away_team_id)
                    values ((select id from t43 where k = 'L1'), (select id from t43 where k = 'S1'),
                            '43a00000-0000-0000-0000-000000000001', '43a00000-0000-0000-0000-000000000002')$$,
  '42501', null, 'a scorer cannot insert into games directly');

set local request.jwt.claims = '{"sub":"43000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.create_adhoc_game(p_season => (select id from t43 where k = 'S1'), p_home_name => 'A', p_away_name => 'B')$$,
  '42501', null, 'a viewer cannot create an ad-hoc game');

set local request.jwt.claims = '{"sub":"43000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$insert into public.teams (league_id, name, kind) values ((select id from t43 where k = 'L1'), 'Direct', 'name_only')$$,
  'an owner may insert a name_only team directly');

select * from finish();
rollback;
