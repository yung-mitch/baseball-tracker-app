-- ============================================================
-- Phase 3 Task 3 fix (20261025000300_league_settings_guard.sql):
--
--   SCH  leagues_settings_guard exists, has a pinned search_path and is not
--        executable by anon or authenticated.
--   TZ   An UPDATE of leagues.timezone must name a pg_timezone_names zone
--        exactly: offsets, case variants and unknown names are 22023.
--   NAM  An UPDATE of leagues.name must be 1 to 100 characters after trimming
--        spaces, tabs and line breaks (22023); the trimmed name is stored.
--   OK   League staff (commissioner, league admin, super admin) can change both.
--   RLS  Non-staff still change nothing: manager, team admin, viewer, and a
--        member of another league (0 rows).
--   ALL  The rule binds postgres too; unchanged columns are not re-checked.
--   INS  Every insert is checked: create_league with a 101-character name is
--        22023; a direct insert by a client is refused by RLS (42501), and one
--        by postgres with a bad name or zone is 22023.
--
-- Personas (17000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 super    profiles.is_super_admin, no memberships
--   02 comm     L1 commissioner
--   03 ladmin   L1 league_admin
--   04 lview    L1 viewer
--   05 mgr      T1 manager
--   06 tadmin   T1 team_admin
--   07 other    L2 commissioner only
--
-- L1 (17a...01) 'Guard One', America/New_York; L2 (17a...02) 'Guard Two';
-- L3 (17a...03) 'Legacy', inserted with an unknown zone while the trigger is
-- disabled, standing in for a row written before the guard existed.
-- ============================================================

begin;
select plan(33);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('17000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('guard-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 7) as n;

update public.profiles set is_super_admin = true
 where id = '17000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name, timezone) values
  ('17a00000-0000-0000-0000-000000000001', 'Guard One', 'America/New_York'),
  ('17a00000-0000-0000-0000-000000000002', 'Guard Two', 'America/New_York');

alter table public.leagues disable trigger leagues_settings_guard;
insert into public.leagues (id, name, timezone) values
  ('17a00000-0000-0000-0000-000000000003', 'Legacy', 'Not/AZone');
alter table public.leagues enable trigger leagues_settings_guard;

insert into public.teams (id, league_id, name) values
  ('17d00000-0000-0000-0000-000000000001', '17a00000-0000-0000-0000-000000000001', 'T1');

insert into public.league_memberships (league_id, user_id, role) values
  ('17a00000-0000-0000-0000-000000000001', '17000000-0000-0000-0000-000000000002', 'owner'),
  ('17a00000-0000-0000-0000-000000000001', '17000000-0000-0000-0000-000000000003', 'owner'),
  ('17a00000-0000-0000-0000-000000000001', '17000000-0000-0000-0000-000000000004', 'viewer'),
  ('17a00000-0000-0000-0000-000000000002', '17000000-0000-0000-0000-000000000007', 'owner');

-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('17d00000-0000-0000-0000-000000000001', '17000000-0000-0000-0000-000000000005', 'manager'),
  ('17d00000-0000-0000-0000-000000000001', '17000000-0000-0000-0000-000000000006', 'team_admin')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;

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

-- L1's name and zone, as "name|zone" (read as postgres).
create function pg_temp.l1() returns text language sql security definer as $$
  select name || '|' || timezone from public.leagues where id = '17a00000-0000-0000-0000-000000000001';
$$;
grant execute on function pg_temp.l1() to authenticated;

-- ============================================================
-- SCH (as postgres)
-- ============================================================
select has_trigger('public', 'leagues', 'leagues_settings_guard', 'SCH: leagues has leagues_settings_guard');
select ok(
  not has_function_privilege('authenticated', 'public.leagues_settings_guard()', 'execute')
  and not has_function_privilege('anon', 'public.leagues_settings_guard()', 'execute'),
  'SCH: the trigger function is not executable by anon or authenticated');
select ok(
  (select proconfig @> array['search_path=public, pg_temp'] from pg_proc
    where oid = 'public.leagues_settings_guard()'::regprocedure),
  'SCH: the trigger function pins search_path');

-- ============================================================
-- TZ / NAM / OK as the commissioner
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"17000000-0000-0000-0000-000000000002","role":"authenticated"}';

select throws_ok(
  $$update public.leagues set timezone = '+05:00' where id = '17a00000-0000-0000-0000-000000000001'$$,
  '22023', 'unknown timezone: +05:00', 'TZ: a POSIX offset is refused');
select throws_ok(
  $$update public.leagues set timezone = '-0300' where id = '17a00000-0000-0000-0000-000000000001'$$,
  '22023', null, 'TZ: a bare offset is refused');
select throws_ok(
  $$update public.leagues set timezone = 'america/chicago' where id = '17a00000-0000-0000-0000-000000000001'$$,
  '22023', 'unknown timezone: america/chicago', 'TZ: a lower-case zone name is refused');
select throws_ok(
  $$update public.leagues set timezone = 'Mars/Olympus_Mons' where id = '17a00000-0000-0000-0000-000000000001'$$,
  '22023', null, 'TZ: an unknown zone is refused');
select throws_ok(
  $$update public.leagues set timezone = '' where id = '17a00000-0000-0000-0000-000000000001'$$,
  '22023', null, 'TZ: an empty zone is refused');

select throws_ok(
  $$update public.leagues set name = '   ' where id = '17a00000-0000-0000-0000-000000000001'$$,
  '22023', 'league name must be 1 to 100 characters', 'NAM: a blank name is refused');
select throws_ok(
  format($$update public.leagues set name = %L where id = '17a00000-0000-0000-0000-000000000001'$$,
         repeat('x', 101)),
  '22023', null, 'NAM: a 101-character name is refused');
select is(pg_temp.l1(), 'Guard One|America/New_York', 'TZ/NAM: refused updates changed nothing');

select is(
  pg_temp.n_rows(format($$update public.leagues set name = %L where id = '17a00000-0000-0000-0000-000000000001'$$,
                        repeat('x', 100))),
  1, 'NAM: a 100-character name is allowed');
select is(
  pg_temp.n_rows($$update public.leagues set name = 'Renamed', timezone = 'America/Chicago'
                    where id = '17a00000-0000-0000-0000-000000000001'$$),
  1, 'OK: the commissioner changes name and zone');
select is(pg_temp.l1(), 'Renamed|America/Chicago', 'OK: the commissioner''s change is saved');

set local request.jwt.claims = '{"sub":"17000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(
  pg_temp.n_rows($$update public.leagues set timezone = 'Europe/London' where id = '17a00000-0000-0000-0000-000000000001'$$),
  1, 'OK: a league admin changes the zone');
select throws_ok(
  $$update public.leagues set timezone = 'europe/london' where id = '17a00000-0000-0000-0000-000000000001'$$,
  '22023', null, 'TZ: a league admin is refused a bad zone too');

set local request.jwt.claims = '{"sub":"17000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  pg_temp.n_rows($$update public.leagues set name = 'Super Renamed' where id = '17a00000-0000-0000-0000-000000000001'$$),
  1, 'OK: a super admin renames the league');
select is(pg_temp.l1(), 'Super Renamed|Europe/London', 'OK: staff changes are saved');

-- NAM: tabs and line breaks count as blank, and the stored name is trimmed.
select throws_ok(
  $$update public.leagues set name = E'\t\t\n' where id = '17a00000-0000-0000-0000-000000000001'$$,
  '22023', null, 'NAM: a name of only tabs and line breaks is refused');
select is(
  pg_temp.n_rows($$update public.leagues set name = E'\t Super Renamed \n' where id = '17a00000-0000-0000-0000-000000000001'$$),
  1, 'NAM: a padded name is accepted');
select is(pg_temp.l1(), 'Super Renamed|Europe/London', 'NAM: the stored name is trimmed');

-- ============================================================
-- RLS: non-staff change nothing (a valid change, so only RLS can stop it)
-- ============================================================
set local request.jwt.claims = '{"sub":"17000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(
  pg_temp.n_rows($$update public.leagues set name = 'Mgr', timezone = 'America/Denver' where id = '17a00000-0000-0000-0000-000000000001'$$),
  0, 'RLS: a manager changes nothing');
set local request.jwt.claims = '{"sub":"17000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is(
  pg_temp.n_rows($$update public.leagues set name = 'TAdm', timezone = 'America/Denver' where id = '17a00000-0000-0000-0000-000000000001'$$),
  0, 'RLS: a team admin changes nothing');
set local request.jwt.claims = '{"sub":"17000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(
  pg_temp.n_rows($$update public.leagues set name = 'View', timezone = 'America/Denver' where id = '17a00000-0000-0000-0000-000000000001'$$),
  0, 'RLS: a viewer changes nothing');
set local request.jwt.claims = '{"sub":"17000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(
  pg_temp.n_rows($$update public.leagues set name = 'Other', timezone = 'America/Denver' where id = '17a00000-0000-0000-0000-000000000001'$$),
  0, 'RLS: a member of another league changes nothing');
select is(pg_temp.l1(), 'Super Renamed|Europe/London', 'RLS: L1 is unchanged by non-staff');

-- ============================================================
-- INS: inserts are checked too (create_league is the client path)
-- ============================================================
set local request.jwt.claims = '{"sub":"17000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(
  format($$select public.create_league(%L, 'America/Chicago')$$, repeat('x', 101)),
  '22023', 'league name must be 1 to 100 characters',
  'INS: create_league refuses a 101-character name');
select isnt(
  public.create_league(repeat('y', 100), 'Asia/Kolkata'), null,
  'INS: create_league accepts a 100-character name and a current IANA zone');
select throws_ok(
  $$insert into public.leagues (name) values ('Direct')$$,
  '42501', null, 'INS: a client cannot insert a league directly (no INSERT policy)');

-- ============================================================
-- ALL (as postgres)
-- ============================================================
reset role;
select throws_ok(
  $$update public.leagues set timezone = '+05:00' where id = '17a00000-0000-0000-0000-000000000002'$$,
  '22023', null, 'ALL: postgres is refused a bad zone too');
select is(
  pg_temp.n_rows($$update public.leagues set name = 'Legacy Renamed' where id = '17a00000-0000-0000-0000-000000000003'$$),
  1, 'ALL: a legacy row with an unknown zone can still be renamed (the zone is not re-checked)');
select throws_ok(
  format($$insert into public.leagues (name) values (%L)$$, repeat('x', 101)),
  '22023', null, 'INS: a direct insert by postgres with a 101-character name is refused');
select throws_ok(
  $$insert into public.leagues (name, timezone) values ('Offset', '+05:00')$$,
  '22023', 'unknown timezone: +05:00', 'INS: a direct insert by postgres with an offset zone is refused');

select * from finish();
rollback;
