-- ============================================================
-- Converting a name-only team to a rostered one, with its past games credited to real players
-- (20261120000200_convert_name_only_team.sql, D-155).
--
-- Users (54000000-0000-0000-0000-0000000000NN): 01 owner, 02 scorer, 03 viewer.
-- League L (54a...01, UTC), season S (54b...01, current). League L2 (54a...02) has one player.
-- Teams (54d...0N): R rostered (P1-P5, 54c...0N), N name_only.
-- Old Timer (54c...09): a light player of N in S.
-- G1 (54e...01): R home, N away, N bats 3 slots; slot 3 singles, the slot-0 pitcher faces R.
-- G2 (54e...02): scheduled, N away; it blocks the conversion until it is gone.
-- ============================================================
begin;
select plan(28);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('54000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('convert-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 3) as n;

insert into public.leagues (id, name, timezone) values
  ('54a00000-0000-0000-0000-000000000001', 'Convert', 'UTC'),
  ('54a00000-0000-0000-0000-000000000002', 'Elsewhere', 'UTC');
insert into public.seasons (id, league_id, name, is_current) values
  ('54b00000-0000-0000-0000-000000000001', '54a00000-0000-0000-0000-000000000001', 'S', true);
insert into public.league_memberships (league_id, user_id, role) values
  ('54a00000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000001', 'owner'),
  ('54a00000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000002', 'scorer'),
  ('54a00000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000003', 'viewer')
on conflict (league_id, user_id) do update set role = excluded.role;
insert into public.teams (id, league_id, name, kind) values
  ('54d00000-0000-0000-0000-000000000001', '54a00000-0000-0000-0000-000000000001', 'Rost', 'rostered'),
  ('54d00000-0000-0000-0000-000000000002', '54a00000-0000-0000-0000-000000000001', 'Visitors', 'name_only');
insert into public.players (id, league_id, first_name, last_name)
select format('54c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '54a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 5) as n;
insert into public.players (id, league_id, first_name, last_name) values
  ('54c00000-0000-0000-0000-000000000099', '54a00000-0000-0000-0000-000000000002', 'Other', 'League');
insert into public.roster_entries (team_id, season_id, player_id)
select '54d00000-0000-0000-0000-000000000001', '54b00000-0000-0000-0000-000000000001',
       format('54c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 5) as n;
insert into public.players (id, league_id, first_name, last_name, light) values
  ('54c00000-0000-0000-0000-000000000009', '54a00000-0000-0000-0000-000000000001', 'Old', 'Timer', true);
insert into public.roster_entries (team_id, season_id, player_id) values
  ('54d00000-0000-0000-0000-000000000002', '54b00000-0000-0000-0000-000000000001', '54c00000-0000-0000-0000-000000000009');

create function pg_temp.p(n int) returns uuid language sql immutable as $$
  select format('54c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.g(n int) returns uuid language sql immutable as $$
  select format('54e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.t(n int) returns uuid language sql immutable as $$
  select format('54d00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.ph(p_slot int) returns uuid language sql security definer as $$
  select id from public.players where placeholder_team_id = pg_temp.t(2) and placeholder_slot = p_slot $$;
create function pg_temp.jake() returns uuid language sql security definer as $$
  select id from public.players where first_name = 'Jake' and last_name = 'Ray' $$;
create function pg_temp.pas_by(p_batter uuid) returns int language sql security definer as $$
  select count(*)::int from public.plate_appearances where game_id = pg_temp.g(1) and batter_id = p_batter $$;
create function pg_temp.pas_against(p_pitcher uuid) returns int language sql security definer as $$
  select count(*)::int from public.plate_appearances where game_id = pg_temp.g(1) and pitcher_id = p_pitcher $$;
create function pg_temp.runs_by(p_runner uuid) returns int language sql security definer as $$
  select count(*)::int from public.runner_advances ra join public.plays pl on pl.id = ra.play_id
   where pl.game_id = pg_temp.g(1) and ra.runner_id = p_runner $$;
create function pg_temp.slot(p_order int) returns uuid language sql security definer as $$
  select player_id from public.lineup_slots
   where game_id = pg_temp.g(1) and team_id = pg_temp.t(2) and batting_order = p_order $$;
create function pg_temp.mound() returns uuid language sql security definer as $$
  select pitcher_id from public.pitching_appearances where game_id = pg_temp.g(1) and team_id = pg_temp.t(2) $$;
create function pg_temp.drop_g2() returns void language sql security definer as $$
  delete from public.games where id = pg_temp.g(2) $$;

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select pg_temp.g(x.n), '54a00000-0000-0000-0000-000000000001', '54b00000-0000-0000-0000-000000000001',
       pg_temp.t(1), pg_temp.t(2), (x.d::date + time '12:00') at time zone 'UTC'
from (values (1, '2026-06-10'), (2, '2026-06-11')) as x(n, d);

-- R's lineup in G1: P1 P C 1B SS, then fillers at the open positions (D-122).
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  (pg_temp.g(1), pg_temp.t(1), 1, pg_temp.p(1), 'P'),
  (pg_temp.g(1), pg_temp.t(1), 2, pg_temp.p(2), 'C'),
  (pg_temp.g(1), pg_temp.t(1), 3, pg_temp.p(3), '1B'),
  (pg_temp.g(1), pg_temp.t(1), 4, pg_temp.p(4), 'SS');
create function pg_temp.topup() returns void language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_missing text[] := private.missing_fielding_positions(array['P', 'C', '1B', 'SS']);
  v_pid     uuid;
begin
  for i in 1 .. cardinality(v_missing) loop
    insert into public.players (league_id, first_name, last_name)
    values ('54a00000-0000-0000-0000-000000000001', 'Filler', i::text) returning id into v_pid;
    insert into public.roster_entries (team_id, season_id, player_id)
    values (pg_temp.t(1), '54b00000-0000-0000-0000-000000000001', v_pid);
    insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values (pg_temp.g(1), pg_temp.t(1), 4 + i, v_pid, v_missing[i]);
  end loop;
end;
$$;
select pg_temp.topup();

create function pg_temp.ks(p_n int) returns void language plpgsql as $$
begin
  for i in 1 .. p_n * 3 loop
    perform public.record_pitch(pg_temp.g(1), 'called_strike');
  end loop;
end;
$$;
create function pg_temp.single() returns void language plpgsql as $$
declare v_batter uuid := (public.get_game_state(pg_temp.g(1)) -> 'batter' ->> 'player_id')::uuid;
begin
  perform public.record_ball_in_play(pg_temp.g(1), 'single', 'line', null, null, null, null,
    jsonb_build_array(jsonb_build_object('runner_id', v_batter, 'from_base', 0, 'to_base', 1, 'advance_reason', 'hit')));
end;
$$;

-- ============================================================
-- Shape
-- ============================================================
select has_function('public', 'convert_name_only_team', array['uuid', 'jsonb'], 'convert_name_only_team exists');
select has_function('public', 'name_only_placeholders', array['uuid'], 'name_only_placeholders exists');
select is((select prosecdef from pg_proc where oid = 'public.convert_name_only_team(uuid, jsonb)'::regprocedure),
  true, 'convert_name_only_team is security definer');

-- ============================================================
-- Play G1 as the scorer: top 1 K, K, 1B (slot 3), K; bottom 1 three K. Then end it.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"54000000-0000-0000-0000-000000000002","role":"authenticated"}';
select public.prepare_name_only_lineup(pg_temp.g(1), pg_temp.t(2), 3);
select lives_ok($$select public.start_game(pg_temp.g(1))$$, 'G1 starts');
select pg_temp.ks(2);
select pg_temp.single();
select pg_temp.ks(4);
select lives_ok($$select public.end_game(pg_temp.g(1))$$, 'G1 ends');
select is(pg_temp.pas_by(pg_temp.ph(3)), 1, 'G1: placeholder 3 batted once');
select is(pg_temp.pas_against(pg_temp.ph(0)), 3, 'G1: R batted three times against the slot-0 pitcher');

-- ============================================================
-- name_only_placeholders
-- ============================================================
set local request.jwt.claims = '{"sub":"54000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(
  (select string_agg(slot || ':' || games, ',' order by (slot = 0), slot) from public.name_only_placeholders(pg_temp.t(2))),
  '1:1,2:1,3:1,0:1',
  'PLACEHOLDERS: a viewer sees the three batters and the pitcher, one game each');

-- ============================================================
-- Refusals
-- ============================================================
select throws_ok($$select public.convert_name_only_team(pg_temp.t(2), '[]')$$,
  '42501', 'only an owner can convert a team', 'CONVERT: a viewer is refused');
set local request.jwt.claims = '{"sub":"54000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.convert_name_only_team(pg_temp.t(2), '[]')$$,
  '42501', 'only an owner can convert a team', 'CONVERT: a scorer is refused');

set local request.jwt.claims = '{"sub":"54000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select public.convert_name_only_team(pg_temp.t(2), '[]')$$,
  '55000', null, 'CONVERT: a scheduled game blocks it');
reset role;
select pg_temp.drop_g2();
set local role authenticated;

select throws_ok($$select public.convert_name_only_team(pg_temp.t(1), '[]')$$,
  '22023', null, 'CONVERT: a rostered team is refused');
select throws_ok(
  format($$select public.convert_name_only_team(pg_temp.t(2), '[{"placeholder_id":"%s","player_id":"%s"}]')$$,
         pg_temp.p(1), pg_temp.p(5)),
  '22023', format('player %s is not one of team %s''s placeholders', pg_temp.p(1), pg_temp.t(2)),
  'CONVERT: a real player is not a placeholder');
select throws_ok(
  format($$select public.convert_name_only_team(pg_temp.t(2), '[{"placeholder_id":"%s","player_id":"%s"}]')$$,
         pg_temp.ph(1), '54c00000-0000-0000-0000-000000000099'),
  '22023', 'player 54c00000-0000-0000-0000-000000000099 is not a player of this league',
  'CONVERT: a player of another league is refused');
select throws_ok(
  format($$select public.convert_name_only_team(pg_temp.t(2), '[{"placeholder_id":"%s","player_id":"%s"},{"placeholder_id":"%s","player_id":"%s"}]')$$,
         pg_temp.ph(1), pg_temp.p(5), pg_temp.ph(2), pg_temp.p(5)),
  '22023', format('player %s is picked for two batting slots', pg_temp.p(5)),
  'CONVERT: one player for two batting slots is refused');
select throws_ok(
  format($$select public.convert_name_only_team(pg_temp.t(2), '[{"placeholder_id":"%s","player_id":"%s"}]')$$,
         pg_temp.ph(3), pg_temp.p(1)),
  '22023', format('player %s already played in one of the games placeholder %s played in', pg_temp.p(1), pg_temp.ph(3)),
  'CONVERT: a player who played for the other side in that game is refused');
select throws_ok(
  format($$select public.convert_name_only_team(pg_temp.t(2), '[{"placeholder_id":"%s"}]')$$, pg_temp.ph(3)),
  '22023', 'give a name or pick a player for each placeholder', 'CONVERT: a mapping needs a player or a name');
select is((select kind from public.teams where id = pg_temp.t(2)), 'name_only', 'CONVERT: a refusal changes nothing');

-- ============================================================
-- The conversion: slot 3 is a new player, the pitcher is Old Timer, slots 1 and 2 stay.
-- ============================================================
select lives_ok(
  format($$select public.convert_name_only_team(pg_temp.t(2), '[{"placeholder_id":"%s","first_name":" Jake ","last_name":"Ray"},{"placeholder_id":"%s","player_id":"%s"}]')$$,
         pg_temp.ph(3), pg_temp.ph(0), pg_temp.p(9)),
  'CONVERT: an owner converts N, naming slot 3 and the pitcher');

reset role;
select is((select kind from public.teams where id = pg_temp.t(2)), 'rostered', 'CONVERT: N is rostered now');
select is(
  array[pg_temp.pas_by(pg_temp.jake()), pg_temp.pas_by(pg_temp.ph(3)), pg_temp.runs_by(pg_temp.jake()), pg_temp.runs_by(pg_temp.ph(3))],
  array[1, 0, 1, 0],
  'CONVERT: slot 3''s plate appearance and runner row are Jake''s');
select is(pg_temp.slot(3), pg_temp.jake(), 'CONVERT: Jake holds slot 3 of G1''s lineup');
select is(
  array[pg_temp.pas_against(pg_temp.p(9)), pg_temp.pas_against(pg_temp.ph(0))], array[3, 0],
  'CONVERT: the three batters faced are Old Timer''s');
select is(pg_temp.mound(), pg_temp.p(9), 'CONVERT: Old Timer is G1''s pitching appearance');
select is(pg_temp.slot(1), pg_temp.ph(1), 'CONVERT: an unmapped placeholder keeps its slot');
select is(
  (select count(*)::int from public.roster_entries
    where team_id = pg_temp.t(2) and season_id = '54b00000-0000-0000-0000-000000000001'
      and player_id in (pg_temp.jake(), pg_temp.p(9)) and deleted_at is null),
  2, 'CONVERT: Jake and Old Timer are on N''s roster in S');
select is((select light from public.players where id = pg_temp.p(9)), false, 'CONVERT: Old Timer is no longer a light player');

set local role authenticated;
set local request.jwt.claims = '{"sub":"54000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select public.convert_name_only_team(pg_temp.t(2), '[]')$$,
  '22023', null, 'CONVERT: a second conversion is refused (already rostered)');

select * from finish();
rollback;
