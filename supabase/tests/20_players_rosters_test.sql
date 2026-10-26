-- ============================================================
-- Phase 3 Task 6 (20261025000600_player_roster_checks.sql): the player and
-- roster entry checks, and who may write players and roster entries (the
-- rules the app's canEditRosterEntry mirrors).
--
--   SCH  The new CHECKs exist, and the position CHECK is still there.
--   PLY  players: first_name and last_name 1..40 after trimming (23514).
--   ROS  roster_entries: jersey_number null or ^[0-9]{1,3}$ ("00" and "0"
--        both allowed); primary_position null or a position (23514).
--   INS  Inserts get the same checks.
--   OK   League staff (league admin, commissioner, super admin) edit any
--        player and entry, past seasons included, and may edit (not add to)
--        an archived season. The team's manager adds players, rosters them on
--        their own team in the current season and edits that entry, and
--        edits a player active on their team this season.
--   REF  The team's team admin, another team's manager, a viewer and a member
--        of another league change nothing (0 rows) and add nothing (42501).
--        Another team's manager cannot roster a player active on T1 (no
--        poach). The team's manager cannot add to or edit a past season
--        (42501) or add to an archived one (55000), cannot edit an entry in
--        an archived season (42501), and cannot edit a player who is only on
--        a past roster or inactive on theirs (0 rows).
--   DEF  Seed-style values pass; every existing row passes.
--
-- Personas (20000000-0000-0000-0000-0000000000NN):
--   01 super    profiles.is_super_admin, no memberships
--   02 comm     L1 commissioner
--   03 ladmin   L1 league_admin
--   04 lview    L1 viewer
--   05 mgr      T1 manager
--   06 tadmin   T1 team_admin
--   07 mgr2     T2 manager (T2 is in L1 too)
--   08 other    L2 commissioner only
--
-- L1 (20a...01): seasons CUR (20b...01, current), PAST (20b...02, not
-- current), ARCH (20b...03, archived); teams T1 (20d...01), T2 (20d...02).
-- L2 (20a...02): T3 (20d...03).
-- Players in L1 (20c...NN):
--   01 P1 active on T1 in CUR (entry E1 20e...01)
--   02 P2 active on T2 in CUR (entry E2 20e...02)
--   03 P3 on no roster
--   04 P4 on T1 in PAST only (entry E4 20e...04)
--   05 P5 on T1 in ARCH only (entry E5 20e...05)
--   06 P6 inactive on T1 in CUR (entry E6 20e...06)
-- ============================================================

begin;
select plan(90);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('20000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('roster-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 8) as n;

update public.profiles set is_super_admin = true
 where id = '20000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name) values
  ('20a00000-0000-0000-0000-000000000001', 'Rosters One'),
  ('20a00000-0000-0000-0000-000000000002', 'Rosters Two');

insert into public.seasons (id, league_id, name, is_current) values
  ('20b00000-0000-0000-0000-000000000001', '20a00000-0000-0000-0000-000000000001', 'Current', true),
  ('20b00000-0000-0000-0000-000000000002', '20a00000-0000-0000-0000-000000000001', 'Past', false),
  ('20b00000-0000-0000-0000-000000000003', '20a00000-0000-0000-0000-000000000001', 'Archived', false);

insert into public.teams (id, league_id, name) values
  ('20d00000-0000-0000-0000-000000000001', '20a00000-0000-0000-0000-000000000001', 'T1'),
  ('20d00000-0000-0000-0000-000000000002', '20a00000-0000-0000-0000-000000000001', 'T2'),
  ('20d00000-0000-0000-0000-000000000003', '20a00000-0000-0000-0000-000000000002', 'T3');

insert into public.players (id, league_id, first_name, last_name)
select format('20c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '20a00000-0000-0000-0000-000000000001', 'Player', 'P' || n
from generate_series(1, 6) as n;

insert into public.roster_entries (id, team_id, season_id, player_id, jersey_number, active) values
  ('20e00000-0000-0000-0000-000000000001', '20d00000-0000-0000-0000-000000000001',
   '20b00000-0000-0000-0000-000000000001', '20c00000-0000-0000-0000-000000000001', '1', true),
  ('20e00000-0000-0000-0000-000000000002', '20d00000-0000-0000-0000-000000000002',
   '20b00000-0000-0000-0000-000000000001', '20c00000-0000-0000-0000-000000000002', '2', true),
  ('20e00000-0000-0000-0000-000000000004', '20d00000-0000-0000-0000-000000000001',
   '20b00000-0000-0000-0000-000000000002', '20c00000-0000-0000-0000-000000000004', '4', true),
  ('20e00000-0000-0000-0000-000000000005', '20d00000-0000-0000-0000-000000000001',
   '20b00000-0000-0000-0000-000000000003', '20c00000-0000-0000-0000-000000000005', '5', true),
  ('20e00000-0000-0000-0000-000000000006', '20d00000-0000-0000-0000-000000000001',
   '20b00000-0000-0000-0000-000000000001', '20c00000-0000-0000-0000-000000000006', '6', false);

-- Archived after its entry went in: archived_season_guard refuses new entries.
update public.seasons set archived_at = now() where id = '20b00000-0000-0000-0000-000000000003';

insert into public.league_memberships (league_id, user_id, role) values
  ('20a00000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'commissioner'),
  ('20a00000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', 'league_admin'),
  ('20a00000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000004', 'viewer'),
  ('20a00000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000008', 'commissioner');

insert into public.team_memberships (team_id, user_id, role) values
  ('20d00000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000005', 'manager'),
  ('20d00000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000006', 'team_admin'),
  ('20d00000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000007', 'manager');

-- Run one statement as the caller and return how many rows it touched. An
-- UPDATE that RLS hides matches 0 rows rather than raising.
create function pg_temp.n_rows(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;
grant execute on function pg_temp.n_rows(text) to authenticated;

-- Updates player 20c...p_n with p_set (a SET list) as the caller.
create function pg_temp.set_player(p_n int, p_set text) returns int language plpgsql as $$
begin
  return pg_temp.n_rows(format(
    'update public.players set %s where id = %L', p_set,
    format('20c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))));
end;
$$;
grant execute on function pg_temp.set_player(int, text) to authenticated;

-- Updates roster entry 20e...p_n with p_set as the caller.
create function pg_temp.set_entry(p_n int, p_set text) returns int language plpgsql as $$
begin
  return pg_temp.n_rows(format(
    'update public.roster_entries set %s where id = %L', p_set,
    format('20e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))));
end;
$$;
grant execute on function pg_temp.set_entry(int, text) to authenticated;

-- Inserts a roster entry (player p_player, team p_team, season p_season, all
-- by their last two digits) as the caller.
create function pg_temp.add_entry(p_player int, p_team int, p_season int, p_jersey text default null)
returns void language plpgsql as $$
begin
  insert into public.roster_entries (team_id, season_id, player_id, jersey_number)
  values (format('20d00000-0000-0000-0000-0000000000%s', lpad(p_team::text, 2, '0'))::uuid,
          format('20b00000-0000-0000-0000-0000000000%s', lpad(p_season::text, 2, '0'))::uuid,
          format('20c00000-0000-0000-0000-0000000000%s', lpad(p_player::text, 2, '0'))::uuid,
          p_jersey);
end;
$$;
grant execute on function pg_temp.add_entry(int, int, int, text) to authenticated;

-- Inserts a player into L1 as the caller.
create function pg_temp.add_player(p_first text, p_last text) returns void language plpgsql as $$
begin
  insert into public.players (league_id, first_name, last_name)
  values ('20a00000-0000-0000-0000-000000000001', p_first, p_last);
end;
$$;
grant execute on function pg_temp.add_player(text, text) to authenticated;

-- A player's names and an entry's jersey/position, compactly (read as postgres).
create function pg_temp.player(p_n int) returns text language sql security definer as $$
  select format('%s|%s', first_name, last_name) from public.players
   where id = format('20c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
grant execute on function pg_temp.player(int) to authenticated;
create function pg_temp.entry(p_n int) returns text language sql security definer as $$
  select format('%s|%s|%s', coalesce(jersey_number, '-'), coalesce(primary_position, '-'), active)
    from public.roster_entries
   where id = format('20e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
grant execute on function pg_temp.entry(int) to authenticated;

-- ============================================================
-- SCH (as postgres)
-- ============================================================
select ok(
  (select count(*) from pg_constraint
    where conrelid = 'public.players'::regclass
      and conname in ('players_first_name_length', 'players_last_name_length')) = 2,
  'SCH: players has the first and last name CHECKs');
select ok(
  (select count(*) from pg_constraint
    where conrelid = 'public.roster_entries'::regclass
      and conname in ('roster_entries_jersey_number_format', 'roster_entries_primary_position_check')) = 2,
  'SCH: roster_entries has the jersey number and position CHECKs');

-- ============================================================
-- PLY / ROS as T1's manager (RLS allows P1 and E1, so only the CHECKs refuse)
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000005","role":"authenticated"}';

select throws_ok($$select pg_temp.set_player(1, $s$first_name = ''$s$)$$,
  '23514', 'new row for relation "players" violates check constraint "players_first_name_length"',
  'PLY: an empty first name is refused, naming the constraint');
select throws_ok($$select pg_temp.set_player(1, $s$first_name = E' \t\n '$s$)$$,
  '23514', null, 'PLY: a first name of spaces, tabs and line breaks is refused');
select throws_ok($$select pg_temp.set_player(1, format('first_name = %L', repeat('f', 41)))$$,
  '23514', null, 'PLY: a 41-character first name is refused');
select is(pg_temp.set_player(1, format('first_name = %L', repeat('f', 40))), 1,
  'PLY: a 40-character first name is allowed');
select is(pg_temp.set_player(1, format('first_name = %L', '  ' || repeat('g', 40) || '  ')), 1,
  'PLY: the first name length is counted after trimming');
select throws_ok($$select pg_temp.set_player(1, $s$last_name = ''$s$)$$,
  '23514', 'new row for relation "players" violates check constraint "players_last_name_length"',
  'PLY: an empty last name is refused, naming the constraint');
select throws_ok($$select pg_temp.set_player(1, $s$last_name = '   '$s$)$$,
  '23514', null, 'PLY: a blank last name is refused');
select throws_ok($$select pg_temp.set_player(1, format('last_name = %L', repeat('l', 41)))$$,
  '23514', null, 'PLY: a 41-character last name is refused');
select is(pg_temp.set_player(1, format('last_name = %L', repeat('l', 40))), 1,
  'PLY: a 40-character last name is allowed');
select throws_ok($$select pg_temp.set_player(1, $s$bats = 'X'$s$)$$,
  '23514', null, 'PLY: bats outside L, R, S is still refused');

select throws_ok($$select pg_temp.set_entry(1, $s$jersey_number = 'A'$s$)$$,
  '23514', 'new row for relation "roster_entries" violates check constraint "roster_entries_jersey_number_format"',
  'ROS: a letter as a jersey number is refused, naming the constraint');
select throws_ok($$select pg_temp.set_entry(1, $s$jersey_number = '1234'$s$)$$,
  '23514', null, 'ROS: a 4-digit jersey number is refused');
select throws_ok($$select pg_temp.set_entry(1, $s$jersey_number = ''$s$)$$,
  '23514', null, 'ROS: an empty jersey number is refused (no number is null)');
select throws_ok($$select pg_temp.set_entry(1, $s$jersey_number = ' 7'$s$)$$,
  '23514', null, 'ROS: a jersey number with a space is refused');
select throws_ok($$select pg_temp.set_entry(1, $s$jersey_number = '-1'$s$)$$,
  '23514', null, 'ROS: a negative jersey number is refused');
select is(pg_temp.set_entry(1, $s$jersey_number = '00'$s$), 1, 'ROS: "00" is allowed');
select is(pg_temp.entry(1), '00|-|t', 'ROS: "00" is stored as "00", not "0"');
select is(pg_temp.set_entry(1, $s$jersey_number = '0'$s$), 1, 'ROS: "0" is allowed');
select is(pg_temp.set_entry(1, $s$jersey_number = '999'$s$), 1, 'ROS: "999" is allowed');
select is(pg_temp.set_entry(1, 'jersey_number = null'), 1, 'ROS: no jersey number is allowed');
select throws_ok($$select pg_temp.set_entry(1, $s$primary_position = 'XX'$s$)$$,
  '23514', 'new row for relation "roster_entries" violates check constraint "roster_entries_primary_position_check"',
  'ROS: a position outside POSITIONS is refused, naming the constraint');
select throws_ok($$select pg_temp.set_entry(1, $s$primary_position = 'ss'$s$)$$,
  '23514', null, 'ROS: a lowercase position is refused');
select is(pg_temp.set_entry(1, $s$primary_position = 'EH'$s$), 1, 'ROS: EH is allowed');
select is(pg_temp.set_entry(1, 'primary_position = null'), 1, 'ROS: no position is allowed');

select throws_ok($$select pg_temp.add_player('  ', 'Lee')$$,
  '23514', null, 'INS: adding a player with a blank first name is refused');
select throws_ok($$select pg_temp.add_player('Ann', repeat('x', 41))$$,
  '23514', null, 'INS: adding a player with a 41-character last name is refused');
select throws_ok($$select pg_temp.add_entry(3, 1, 1, 'AB')$$,
  '23514', null, 'INS: rostering a player with a bad jersey number is refused');
select throws_ok(
  $$insert into public.roster_entries (team_id, season_id, player_id, primary_position)
    values ('20d00000-0000-0000-0000-000000000001', '20b00000-0000-0000-0000-000000000001',
            '20c00000-0000-0000-0000-000000000003', 'XX')$$,
  '23514', 'new row for relation "roster_entries" violates check constraint "roster_entries_primary_position_check"',
  'INS: rostering a player with a position outside POSITIONS is refused');

-- ============================================================
-- OK: the team's manager, in the current season, on their own team
-- ============================================================
select lives_ok($$select pg_temp.add_player('New', 'Player')$$, 'OK: the manager adds a player to the league');
select lives_ok($$select pg_temp.add_entry(3, 1, 1, '33')$$,
  'OK: the manager rosters an unrostered player on their team in the current season');
select is(pg_temp.set_entry(1, $s$jersey_number = '7', primary_position = 'SS'$s$), 1,
  'OK: the manager edits the jersey and position of their current-season entry');
select is(pg_temp.set_entry(1, 'active = false'), 1, 'OK: the manager deactivates their current-season entry');
select is(pg_temp.set_entry(1, 'active = true'), 1, 'OK: the manager reactivates it (not active elsewhere)');
select is(pg_temp.set_entry(6, $s$jersey_number = '16'$s$), 1,
  'OK: the manager edits an inactive current-season entry on their team');
select is(pg_temp.set_player(1, $s$first_name = 'Ann', last_name = 'Lee'$s$), 1,
  'OK: the manager edits a player active on their team this season');
select is(pg_temp.player(1), 'Ann|Lee', 'OK: the manager''s player edit is saved');
select is(pg_temp.entry(1), '7|SS|t', 'OK: the manager''s entry edit is saved');

-- ============================================================
-- REF: the team's manager outside the current season, or off their roster
-- ============================================================
select throws_ok($$select pg_temp.add_entry(3, 1, 2)$$,
  '42501', 'only league staff may change rosters outside the current season',
  'REF: the manager cannot roster into a past season');
select throws_ok($$select pg_temp.set_entry(4, $s$jersey_number = '44'$s$)$$,
  '42501', 'only league staff may change rosters outside the current season',
  'REF: the manager cannot edit a past-season entry');
select throws_ok($$select pg_temp.add_entry(3, 1, 3)$$,
  '55000', null, 'REF: the manager cannot roster into an archived season (55000 first)');
select throws_ok($$select pg_temp.set_entry(5, $s$jersey_number = '55'$s$)$$,
  '42501', 'only league staff may change rosters outside the current season',
  'REF: the manager cannot edit an archived-season entry');
select is(pg_temp.set_player(4, $s$first_name = 'Past'$s$), 0,
  'REF: the manager cannot edit a player who is only on a past roster');
select is(pg_temp.set_player(6, $s$first_name = 'Benched'$s$), 0,
  'REF: the manager cannot edit a player who is inactive on their team');
select throws_ok($$select pg_temp.add_entry(2, 1, 1)$$,
  '42501', null, 'REF: the manager cannot roster a player active on another team this season');
select is(pg_temp.set_entry(2, $s$jersey_number = '22'$s$), 0, 'REF: the manager changes nothing on another team''s entry');

-- ============================================================
-- REF: the team's team admin
-- ============================================================
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is(pg_temp.set_player(1, $s$first_name = 'TAdmin'$s$), 0, 'REF: the team admin changes no player');
select is(pg_temp.set_entry(1, $s$jersey_number = '60'$s$), 0, 'REF: the team admin changes no entry');
select throws_ok($$select pg_temp.add_entry(4, 1, 1)$$, '42501', null, 'REF: the team admin cannot roster a player');
select throws_ok($$select pg_temp.add_player('By', 'TAdmin')$$, '42501', null, 'REF: the team admin cannot add a player');

-- ============================================================
-- REF: another team's manager
-- ============================================================
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.set_player(1, $s$first_name = 'Mgr2'$s$), 0, 'REF: another team''s manager changes no T1 player');
select is(pg_temp.set_entry(1, $s$jersey_number = '70'$s$), 0, 'REF: another team''s manager changes no T1 entry');
select throws_ok($$select pg_temp.add_entry(4, 1, 1)$$, '42501', null,
  'REF: another team''s manager cannot roster onto T1');
select throws_ok($$select pg_temp.add_entry(1, 2, 1)$$,
  '42501', null, 'REF: another team''s manager cannot poach a player active on T1');
select is(pg_temp.set_entry(2, $s$jersey_number = '20'$s$), 1, 'OK: another team''s manager edits their own entry');

-- ============================================================
-- REF: a viewer, and a member of another league
-- ============================================================
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.set_player(1, $s$first_name = 'Viewer'$s$), 0, 'REF: a viewer changes no player');
select is(pg_temp.set_entry(1, $s$jersey_number = '40'$s$), 0, 'REF: a viewer changes no entry');
select throws_ok($$select pg_temp.add_entry(4, 1, 1)$$, '42501', null, 'REF: a viewer cannot roster a player');
select throws_ok($$select pg_temp.add_player('By', 'Viewer')$$, '42501', null, 'REF: a viewer cannot add a player');

set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is(pg_temp.set_player(1, $s$first_name = 'Other'$s$), 0, 'REF: a member of another league changes no player');
select is(pg_temp.set_entry(1, $s$jersey_number = '80'$s$), 0, 'REF: a member of another league changes no entry');
select throws_ok($$select pg_temp.add_entry(4, 1, 1)$$, '42501', null,
  'REF: a member of another league cannot roster a player');
select throws_ok($$select pg_temp.add_player('By', 'Other')$$, '42501', null,
  'REF: a member of another league cannot add a player');

select is(pg_temp.player(1), 'Ann|Lee', 'REF: the player is unchanged');
select is(pg_temp.entry(1), '7|SS|t', 'REF: the entry is unchanged');

-- ============================================================
-- OK: league staff, any entry and season (archived: edit, not add)
-- ============================================================
set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.set_player(4, $s$first_name = 'Pat'$s$), 1, 'OK: a league admin edits a player on a past roster only');
select is(pg_temp.set_player(6, $s$first_name = 'Ben'$s$), 1, 'OK: a league admin edits an inactive player');
select is(pg_temp.set_entry(4, $s$jersey_number = '41'$s$), 1, 'OK: a league admin edits a past-season entry');
select is(pg_temp.set_entry(5, $s$jersey_number = '51'$s$), 1, 'OK: a league admin edits an archived-season entry');
select lives_ok($$select pg_temp.add_entry(3, 2, 2)$$, 'OK: a league admin rosters into a past season');
select throws_ok($$select pg_temp.add_entry(6, 2, 3)$$,
  '55000', null, 'REF: a league admin cannot roster into an archived season');
select lives_ok($$select pg_temp.add_entry(1, 2, 1)$$,
  'OK: a league admin may roster a player active on T1 on a second team');
select lives_ok($$select pg_temp.add_player('By', 'Admin')$$, 'OK: a league admin adds a player');

set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(pg_temp.set_player(2, $s$last_name = 'Two'$s$), 1, 'OK: a commissioner edits a player');
select is(pg_temp.set_entry(2, $s$jersey_number = '02'$s$), 1, 'OK: a commissioner edits an entry');
select is(pg_temp.set_entry(4, 'active = false'), 1, 'OK: a commissioner deactivates a past-season entry');
select lives_ok($$select pg_temp.add_entry(4, 2, 1, '4')$$, 'OK: a commissioner rosters a player');
select throws_ok($$select pg_temp.set_player(1, $s$first_name = ''$s$)$$,
  '23514', null, 'PLY: a commissioner (allowed by RLS) cannot blank a first name');
select throws_ok($$select pg_temp.set_entry(2, $s$jersey_number = 'x'$s$)$$,
  '23514', null, 'ROS: a commissioner (allowed by RLS) cannot store a bad jersey number');

set local request.jwt.claims = '{"sub":"20000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(pg_temp.set_player(3, $s$first_name = 'Sue'$s$), 1, 'OK: a super admin edits a player');
select is(pg_temp.set_entry(5, $s$primary_position = 'C'$s$), 1, 'OK: a super admin edits an archived-season entry');
select lives_ok($$select pg_temp.add_entry(5, 2, 1)$$, 'OK: a super admin rosters a player');
select lives_ok($$select pg_temp.add_player('By', 'Super')$$, 'OK: a super admin adds a player');

select is(pg_temp.player(4), 'Pat|P4', 'OK: the league admin''s player edit is saved');
select is(pg_temp.entry(5), '51|C|t', 'OK: the staff edits of the archived entry are saved');

-- ============================================================
-- DEF (as postgres): seed-style values and every existing row pass
-- ============================================================
reset role;
select lives_ok(
  $$insert into public.players (league_id, first_name, last_name, bats, throws)
    values ('20a00000-0000-0000-0000-000000000002', 'Marcus', 'Okafor', 'R', 'R')$$,
  'DEF: a seed player passes');
select lives_ok(
  $$insert into public.roster_entries (team_id, season_id, player_id, jersey_number, primary_position)
    values ('20d00000-0000-0000-0000-000000000002', '20b00000-0000-0000-0000-000000000001',
            '20c00000-0000-0000-0000-000000000006', '12', 'EH')$$,
  'DEF: a seed roster entry passes');
select throws_ok(
  $$insert into public.players (league_id, first_name, last_name)
    values ('20a00000-0000-0000-0000-000000000002', '', 'Service')$$,
  '23514', null, 'DEF: the service role and postgres are held to the checks too');
select ok(
  not exists (select 1 from pg_constraint
               where conrelid in ('public.players'::regclass, 'public.roster_entries'::regclass)
                 and contype = 'c' and not convalidated),
  'DEF: every players and roster_entries CHECK is validated against the existing rows');

select * from finish();
rollback;
