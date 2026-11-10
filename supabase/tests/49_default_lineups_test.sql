-- ============================================================
-- Default lineups (20261105000100_default_lineups.sql, D-112).
--
-- Users (49000000-0000-0000-0000-0000000000NN): 01 owner, 02 scorer, 03 viewer,
-- 04 non-member. League M (49a...02) has rostered team 4 (49d...04). League L (49a...01), season (49b...01).
-- Teams (49d...0N): 1 R rostered (players P1-P4 and light a1 on its roster),
-- 2 N name_only, 3 S rostered (P5 on its roster).
-- ============================================================
begin;
select plan(32);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('49000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('dl-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 4) as n;

insert into public.leagues (id, name, timezone) values
  ('49a00000-0000-0000-0000-000000000001', 'Default Lineups', 'UTC');
insert into public.seasons (id, league_id, name, is_current) values
  ('49b00000-0000-0000-0000-000000000001', '49a00000-0000-0000-0000-000000000001', 'S', true);
insert into public.league_memberships (league_id, user_id, role) values
  ('49a00000-0000-0000-0000-000000000001', '49000000-0000-0000-0000-000000000001', 'owner'),
  ('49a00000-0000-0000-0000-000000000001', '49000000-0000-0000-0000-000000000002', 'scorer'),
  ('49a00000-0000-0000-0000-000000000001', '49000000-0000-0000-0000-000000000003', 'viewer')
on conflict (league_id, user_id) do update set role = excluded.role;
insert into public.leagues (id, name, timezone) values
  ('49a00000-0000-0000-0000-000000000002', 'Other League', 'UTC');
insert into public.teams (id, league_id, name, kind) values
  ('49d00000-0000-0000-0000-000000000004', '49a00000-0000-0000-0000-000000000002', 'O', 'rostered'),
  ('49d00000-0000-0000-0000-000000000001', '49a00000-0000-0000-0000-000000000001', 'R', 'rostered'),
  ('49d00000-0000-0000-0000-000000000002', '49a00000-0000-0000-0000-000000000001', 'N', 'name_only'),
  ('49d00000-0000-0000-0000-000000000003', '49a00000-0000-0000-0000-000000000001', 'S', 'rostered');
insert into public.players (id, league_id, first_name, last_name)
select format('49c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '49a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 12) as n;
insert into public.players (id, league_id, first_name, last_name, light) values
  ('49c00000-0000-0000-0000-0000000000a1', '49a00000-0000-0000-0000-000000000001', 'Lefty', 'X', true);
insert into public.roster_entries (team_id, season_id, player_id)
select '49d00000-0000-0000-0000-000000000001', '49b00000-0000-0000-0000-000000000001',
       format('49c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 4) as n;
insert into public.roster_entries (team_id, season_id, player_id) values
  ('49d00000-0000-0000-0000-000000000001', '49b00000-0000-0000-0000-000000000001',
   '49c00000-0000-0000-0000-0000000000a1'),
  ('49d00000-0000-0000-0000-000000000003', '49b00000-0000-0000-0000-000000000001',
   '49c00000-0000-0000-0000-000000000005');

-- P6 is on team 1's roster, but the entry is soft deleted.
insert into public.roster_entries (team_id, season_id, player_id, deleted_at)
values ('49d00000-0000-0000-0000-000000000001', '49b00000-0000-0000-0000-000000000001',
        '49c00000-0000-0000-0000-000000000006', now());

insert into public.roster_entries (team_id, season_id, player_id)
select '49d00000-0000-0000-0000-000000000001', '49b00000-0000-0000-0000-000000000001',
       format('49c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(7, 12) as n;

create function pg_temp.p(n int) returns uuid language sql immutable as $$
  select format('49c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.t(n int) returns uuid language sql immutable as $$
  select format('49d00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
-- A lineup of players 1-4 and 7-11 at the nine fielding positions, optionally with extras.
create function pg_temp.full(p_extra jsonb default '[]') returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('player_id', pg_temp.p(1), 'fielding_position', 'P'),
    jsonb_build_object('player_id', pg_temp.p(2), 'fielding_position', 'C'),
    jsonb_build_object('player_id', pg_temp.p(3), 'fielding_position', '1B'),
    jsonb_build_object('player_id', pg_temp.p(4), 'fielding_position', '2B'),
    jsonb_build_object('player_id', pg_temp.p(7), 'fielding_position', '3B'),
    jsonb_build_object('player_id', pg_temp.p(8), 'fielding_position', 'SS'),
    jsonb_build_object('player_id', pg_temp.p(9), 'fielding_position', 'LF'),
    jsonb_build_object('player_id', pg_temp.p(10), 'fielding_position', 'CF'),
    jsonb_build_object('player_id', pg_temp.p(11), 'fielding_position', 'RF')) || p_extra $$;
-- A placeholder of team 1, put on its roster (as a smuggled row) so only the placeholder rule can refuse it.
create function pg_temp.ph(p_team int, p_slot int) returns uuid language sql security definer as $$
  select private.placeholder_player(pg_temp.t(p_team), p_slot) $$;
create temp table ph as select pg_temp.ph(1, 1) as id;
grant select on ph to authenticated;
insert into public.roster_entries (team_id, season_id, player_id)
select pg_temp.t(1), '49b00000-0000-0000-0000-000000000001', id from ph;

-- Owner saves and reads it back
set local role authenticated;
set local request.jwt.claims = '{"sub":"49000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.save_default_lineup(pg_temp.t(1), pg_temp.full())$$,
  'owner can save a default lineup');
select is((select jsonb_array_length(slots) from public.team_default_lineups where team_id = pg_temp.t(1)),
  9, 'the owner reads the saved slots back');
select is((select updated_by from public.team_default_lineups where team_id = pg_temp.t(1)),
  '49000000-0000-0000-0000-000000000001'::uuid, 'updated_by is the caller');

-- A second save replaces the first; DH once and an extra hitter are allowed
select lives_ok(
  $$select public.save_default_lineup(pg_temp.t(1), pg_temp.full(jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.p(12), 'fielding_position', 'DH'))))$$,
  'a tenth slot as DH is allowed');
select is((select jsonb_array_length(slots) from public.team_default_lineups where team_id = pg_temp.t(1)),
  10, 'a second save replaces the first');
select is((select count(*)::int from public.team_default_lineups where team_id = pg_temp.t(1)),
  1, 'still one row per team');

-- The nine fielding positions (D-116)
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.p(1), 'fielding_position', 'P'),
      jsonb_build_object('player_id', pg_temp.p(2), 'fielding_position', 'C')))$$,
  '22023', 'every fielding position needs a player; missing: 1B, 2B, 3B, SS, LF, CF, RF',
  'a lineup missing positions is refused, naming them');
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), (pg_temp.full() - 8) || jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.p(12), 'fielding_position', 'DH')))$$,
  '22023', 'every fielding position needs a player; missing: RF', 'a stand-in for RF is not enough');
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), pg_temp.full(jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.p(12), 'fielding_position', 'SS'))))$$,
  '22023', 'a fielding position is used more than once', 'a repeated fielding position is refused');
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), pg_temp.full(jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.p(12), 'fielding_position', 'DH'),
      jsonb_build_object('player_id', null, 'fielding_position', 'DH'))))$$,
  '22023', 'every slot needs a player and a position', 'an empty slot is refused');
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), pg_temp.full(jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.p(12), 'fielding_position', 'DH'),
      jsonb_build_object('player_id', pg_temp.p(5), 'fielding_position', 'DH'))))$$,
  '22023', null, 'a second DH (here also off-roster) is refused');

-- Bad input
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(2), jsonb_build_array(
      jsonb_build_object('player_id', null, 'fielding_position', null)))$$,
  '22023', null, 'a name-only team is refused');
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.p(1), 'fielding_position', 'P'),
      jsonb_build_object('player_id', pg_temp.p(1), 'fielding_position', 'C')))$$,
  '22023', null, 'a duplicate player is refused');
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.p(5), 'fielding_position', 'P')))$$,
  '22023', null, 'a player from another team is refused');
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), jsonb_build_array(
      jsonb_build_object('player_id', (select id from ph), 'fielding_position', 'P')))$$,
  '22023', null, 'a placeholder player is refused');
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), jsonb_build_array(
      jsonb_build_object('player_id', '49c00000-0000-0000-0000-0000000000a1'::uuid, 'fielding_position', 'P')))$$,
  '22023', null, 'a light player is refused');
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.p(1), 'fielding_position', 'ZZ')))$$,
  '22023', null, 'an unknown position is refused');
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1),
      (select jsonb_agg(jsonb_build_object('player_id', null, 'fielding_position', null))
         from generate_series(1, 31)))$$,
  '22023', null, '31 slots are refused');

select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.p(6), 'fielding_position', 'P')))$$,
  '22023', null, 'a player with a soft-deleted roster entry is refused');

-- A direct write is denied
select throws_ok(
  $$insert into public.team_default_lineups (team_id, league_id, slots)
    values (pg_temp.t(3), '49a00000-0000-0000-0000-000000000001', '[{"player_id":null,"fielding_position":null}]')$$,
  '42501', null, 'a direct insert is denied');

-- Scorer saves; viewer refused
set local request.jwt.claims = '{"sub":"49000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.save_default_lineup(pg_temp.t(1), pg_temp.full())$$,
  'a scorer can save');
set local request.jwt.claims = '{"sub":"49000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(3), jsonb_build_array(
      jsonb_build_object('player_id', null, 'fielding_position', null)))$$,
  '42501', null, 'a viewer is refused');

-- A viewer reads an existing row; cannot clear it
set local request.jwt.claims = '{"sub":"49000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.team_default_lineups where team_id = pg_temp.t(1)),
  1, 'a viewer reads the row');
select throws_ok($$select public.clear_default_lineup(pg_temp.t(1))$$,
  '42501', null, 'a viewer cannot clear');

-- A scorer of league L cannot write league M's team
set local request.jwt.claims = '{"sub":"49000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(4), jsonb_build_array(
      jsonb_build_object('player_id', null, 'fielding_position', null)))$$,
  '42501', null, 'a scorer of another league cannot save');
select throws_ok($$select public.clear_default_lineup(pg_temp.t(4))$$,
  '42501', null, 'a scorer of another league cannot clear');

-- Non-member: sees nothing and cannot write
set local request.jwt.claims = '{"sub":"49000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(
  $$select public.save_default_lineup(pg_temp.t(1), jsonb_build_array(
      jsonb_build_object('player_id', null, 'fielding_position', null)))$$,
  '42501', null, 'a non-member cannot save');
select throws_ok($$select public.clear_default_lineup(pg_temp.t(1))$$,
  '42501', null, 'a non-member cannot clear');
select is((select count(*)::int from public.team_default_lineups), 0, 'a non-member cannot select the rows');

-- Clearing deletes the row
set local request.jwt.claims = '{"sub":"49000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select public.clear_default_lineup(pg_temp.t(2))$$,
  '22023', null, 'clearing a name-only team is refused');
select lives_ok($$select public.clear_default_lineup(pg_temp.t(1))$$, 'owner can clear');
select is((select count(*)::int from public.team_default_lineups where team_id = pg_temp.t(1)),
  0, 'clearing deletes the row');
reset role;

select * from finish();
rollback;
