-- ============================================================
-- Phase 3 Task 5 (20261025000500_team_details_checks.sql): the team editor's
-- and staff editor's checks, enforced on public.teams and public.team_staff.
--
--   SCH  The new CHECKs exist.
--   TEA  teams: name 1..60 after trimming; short_name null or 1..8 after
--        trimming; abbreviation null or ^[A-Z0-9]{1,4}$ (the app stores it
--        uppercased); colours #RRGGBB (existing). All 23514.
--   STF  team_staff: name 1..80 after trimming; title null or 1..60; email
--        null or a plain address of at most 254 characters; phone null or 1..30
--        of digits, spaces and + ( ) . - with at least one digit. All 23514.
--   INS  Inserts get the same checks.
--   OK   Owners (mgr, ladmin, comm) and a super admin update the team, add,
--        edit and soft delete its staff.
--   RLS  A scorer (tadmin, mgr2), a viewer and a member
--        of another league change nothing (0 rows) and cannot add staff (42501).
--   DEF  The seed's team and staff values pass; every row already in the
--        database passes (the CHECKs were validated when added).
--
-- Personas (19000000-0000-0000-0000-0000000000NN):
--   01 super    profiles.is_super_admin, no memberships
--   02 comm     L1 commissioner
--   03 ladmin   L1 league_admin
--   04 lview    L1 viewer
--   05 mgr      L1 owner (was the T1 manager)
--   06 tadmin   L1 scorer (T1)
--   07 mgr2     L1 scorer (T2)
--   08 other    L2 commissioner only
--
-- L1 (19a...01) has T1 (19d...01) and T2 (19d...02); L2 (19a...02) has T3.
-- T1 has staff S1 (19e...01).
-- ============================================================

begin;
select plan(76);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('19000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('team-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 8) as n;

update public.profiles set is_super_admin = true
 where id = '19000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name) values
  ('19a00000-0000-0000-0000-000000000001', 'Teams One'),
  ('19a00000-0000-0000-0000-000000000002', 'Teams Two');

insert into public.teams (id, league_id, name, abbreviation) values
  ('19d00000-0000-0000-0000-000000000001', '19a00000-0000-0000-0000-000000000001', 'T1', 'T1'),
  ('19d00000-0000-0000-0000-000000000002', '19a00000-0000-0000-0000-000000000001', 'T2', 'T2'),
  ('19d00000-0000-0000-0000-000000000003', '19a00000-0000-0000-0000-000000000002', 'T3', 'T3');

insert into public.team_staff (id, team_id, name, title) values
  ('19e00000-0000-0000-0000-000000000001', '19d00000-0000-0000-0000-000000000001', 'Coach One', 'Head Coach');

insert into public.league_memberships (league_id, user_id, role) values
  ('19a00000-0000-0000-0000-000000000001', '19000000-0000-0000-0000-000000000002', 'owner'),
  ('19a00000-0000-0000-0000-000000000001', '19000000-0000-0000-0000-000000000003', 'owner'),
  ('19a00000-0000-0000-0000-000000000001', '19000000-0000-0000-0000-000000000004', 'viewer'),
  ('19a00000-0000-0000-0000-000000000002', '19000000-0000-0000-0000-000000000008', 'owner');

-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('19d00000-0000-0000-0000-000000000001', '19000000-0000-0000-0000-000000000005', 'manager'),
  ('19d00000-0000-0000-0000-000000000001', '19000000-0000-0000-0000-000000000006', 'team_admin'),
  ('19d00000-0000-0000-0000-000000000002', '19000000-0000-0000-0000-000000000007', 'manager')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;

-- mgr (19000000...05) runs the value checks, which need a writer: since
-- 20261104000100 only owners edit teams, players and rosters, so mgr is an
-- owner here. tadmin and mgr2 stay scorers (the refused cells).
update public.league_memberships set role = 'owner', my_team_id = null
 where user_id = '19000000-0000-0000-0000-000000000005';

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

-- Updates T1 with p_set (a SET list) as the caller.
create function pg_temp.set_t1(p_set text) returns int language plpgsql as $$
begin
  return pg_temp.n_rows(format(
    'update public.teams set %s where id = ''19d00000-0000-0000-0000-000000000001''', p_set));
end;
$$;
grant execute on function pg_temp.set_t1(text) to authenticated;

-- Updates S1 with p_set as the caller.
create function pg_temp.set_s1(p_set text) returns int language plpgsql as $$
begin
  return pg_temp.n_rows(format(
    'update public.team_staff set %s where id = ''19e00000-0000-0000-0000-000000000001''', p_set));
end;
$$;
grant execute on function pg_temp.set_s1(text) to authenticated;

-- T1 and S1, compactly (read as postgres).
create function pg_temp.t1() returns text language sql security definer as $$
  select format('%s|%s|%s|%s|%s', name, short_name, abbreviation, primary_color, secondary_color)
  from public.teams where id = '19d00000-0000-0000-0000-000000000001';
$$;
grant execute on function pg_temp.t1() to authenticated;
create function pg_temp.s1() returns text language sql security definer as $$
  select format('%s|%s|%s|%s|%s', name, title, email, phone, deleted_at is not null)
  from public.team_staff where id = '19e00000-0000-0000-0000-000000000001';
$$;
grant execute on function pg_temp.s1() to authenticated;

-- ============================================================
-- SCH (as postgres)
-- ============================================================
select ok(
  (select count(*) from pg_constraint
    where conrelid = 'public.teams'::regclass
      and conname in ('teams_name_length', 'teams_short_name_length', 'teams_abbreviation_format')) = 3,
  'SCH: teams has the name, short name and abbreviation CHECKs');
select ok(
  (select count(*) from pg_constraint
    where conrelid = 'public.team_staff'::regclass
      and conname in ('team_staff_name_length', 'team_staff_title_length',
                      'team_staff_email_format', 'team_staff_phone_format')) = 4,
  'SCH: team_staff has the name, title, email and phone CHECKs');

-- ============================================================
-- TEA / STF as the team's manager (RLS allows it, so only the CHECKs refuse)
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"19000000-0000-0000-0000-000000000005","role":"authenticated"}';

select throws_ok($$select pg_temp.set_t1($s$name = ''$s$)$$,
  '23514', 'new row for relation "teams" violates check constraint "teams_name_length"',
  'TEA: an empty name is refused, naming the constraint');
select throws_ok($$select pg_temp.set_t1($s$name = E' \t\n '$s$)$$,
  '23514', null, 'TEA: a name of spaces, tabs and line breaks is refused');
select throws_ok($$select pg_temp.set_t1(format('name = %L', repeat('x', 61)))$$,
  '23514', null, 'TEA: a 61-character name is refused');
select is(pg_temp.set_t1(format('name = %L', repeat('x', 60))), 1, 'TEA: a 60-character name is allowed');
select is(pg_temp.set_t1(format('name = %L', '  ' || repeat('y', 60) || '  ')), 1,
  'TEA: the length is counted after trimming');

select throws_ok($$select pg_temp.set_t1($s$short_name = ''$s$)$$,
  '23514', 'new row for relation "teams" violates check constraint "teams_short_name_length"',
  'TEA: an empty short name is refused (no short name is null)');
select throws_ok($$select pg_temp.set_t1($s$short_name = 'ABCDEFGHI'$s$)$$,
  '23514', null, 'TEA: a 9-character short name is refused');
select is(pg_temp.set_t1($s$short_name = 'ABCDEFGH'$s$), 1, 'TEA: an 8-character short name is allowed');
select is(pg_temp.set_t1('short_name = null'), 1, 'TEA: no short name is allowed');

select throws_ok($$select pg_temp.set_t1($s$abbreviation = 'haw'$s$)$$,
  '23514', 'new row for relation "teams" violates check constraint "teams_abbreviation_format"',
  'TEA: a lowercase abbreviation is refused, naming the constraint');
select throws_ok($$select pg_temp.set_t1($s$abbreviation = 'A-B'$s$)$$,
  '23514', null, 'TEA: punctuation in an abbreviation is refused');
select throws_ok($$select pg_temp.set_t1($s$abbreviation = 'AB C'$s$)$$,
  '23514', null, 'TEA: a space in an abbreviation is refused');
select throws_ok($$select pg_temp.set_t1($s$abbreviation = ''$s$)$$,
  '23514', null, 'TEA: an empty abbreviation is refused (no abbreviation is null)');
select throws_ok($$select pg_temp.set_t1($s$abbreviation = 'ABCDE'$s$)$$,
  '23514', null, 'TEA: a 5-character abbreviation is refused');
select is(pg_temp.set_t1($s$abbreviation = 'B2B4'$s$), 1, 'TEA: four letters and digits are allowed');
select is(pg_temp.set_t1('abbreviation = null'), 1, 'TEA: no abbreviation is allowed');

select throws_ok($$select pg_temp.set_t1($s$primary_color = '#12345'$s$)$$,
  '23514', null, 'TEA: a 5-digit colour is refused');
select throws_ok($$select pg_temp.set_t1($s$secondary_color = 'navy'$s$)$$,
  '23514', null, 'TEA: a colour name is refused');

select throws_ok($$select pg_temp.set_s1($s$name = ''$s$)$$,
  '23514', 'new row for relation "team_staff" violates check constraint "team_staff_name_length"',
  'STF: an empty staff name is refused, naming the constraint');
select throws_ok($$select pg_temp.set_s1($s$name = '   '$s$)$$,
  '23514', null, 'STF: a blank staff name is refused');
select throws_ok($$select pg_temp.set_s1(format('name = %L', repeat('n', 81)))$$,
  '23514', null, 'STF: an 81-character staff name is refused');
select is(pg_temp.set_s1(format('name = %L', repeat('n', 80))), 1, 'STF: an 80-character staff name is allowed');

select throws_ok($$select pg_temp.set_s1($s$title = ''$s$)$$,
  '23514', 'new row for relation "team_staff" violates check constraint "team_staff_title_length"',
  'STF: an empty title is refused (no title is null)');
select throws_ok($$select pg_temp.set_s1(format('title = %L', repeat('t', 61)))$$,
  '23514', null, 'STF: a 61-character title is refused');
select is(pg_temp.set_s1(format('title = %L', repeat('t', 60))), 1, 'STF: a 60-character title is allowed');

select throws_ok($$select pg_temp.set_s1($s$email = 'coach'$s$)$$,
  '23514', 'new row for relation "team_staff" violates check constraint "team_staff_email_format"',
  'STF: an email without @ is refused, naming the constraint');
select throws_ok($$select pg_temp.set_s1($s$email = 'coach @example.test'$s$)$$,
  '23514', null, 'STF: an email with a space is refused');
select throws_ok($$select pg_temp.set_s1($s$email = 'coach@example'$s$)$$,
  '23514', null, 'STF: an email without a dot in the domain is refused');
select throws_ok($$select pg_temp.set_s1(format('email = %L', repeat('e', 243) || '@example.test'))$$,
  '23514', null, 'STF: a 256-character email is refused');
select is(pg_temp.set_s1($s$email = 'coach.one@example.test'$s$), 1, 'STF: a plain email is allowed');

select throws_ok($$select pg_temp.set_s1($s$phone = 'call me'$s$)$$,
  '23514', 'new row for relation "team_staff" violates check constraint "team_staff_phone_format"',
  'STF: a phone with letters is refused, naming the constraint');
select throws_ok($$select pg_temp.set_s1($s$phone = '(--)'$s$)$$,
  '23514', null, 'STF: a phone with no digit is refused');
select throws_ok($$select pg_temp.set_s1(format('phone = %L', repeat('5', 31)))$$,
  '23514', null, 'STF: a 31-character phone is refused');
select is(pg_temp.set_s1($s$phone = '+1 (555) 123-4567'$s$), 1, 'STF: a formatted phone is allowed');
select is(pg_temp.set_s1($s$phone = '555.123.4567'$s$), 1, 'STF: dots in a phone are allowed');

select lives_ok(
  $$insert into public.teams (league_id, name) values ('19a00000-0000-0000-0000-000000000001', 'x')$$,
  'INS: an owner adds a team with a valid name (only owners may, since 20261104000100)');
select throws_ok(
  $$insert into public.team_staff (team_id, name) values ('19d00000-0000-0000-0000-000000000001', '  ')$$,
  '23514', null, 'INS: adding a staff member with a blank name is refused');
select throws_ok(
  $$insert into public.team_staff (team_id, name, phone) values ('19d00000-0000-0000-0000-000000000001', 'Coach', 'none')$$,
  '23514', null, 'INS: adding a staff member with a bad phone is refused');

-- ============================================================
-- OK: the team's manager and league staff edit the team and its staff
-- ============================================================
select is(pg_temp.set_t1($s$name = 'Tigers', abbreviation = 'TIG', primary_color = '#F28C28', secondary_color = '#111111'$s$),
  1, 'OK: the manager updates the team');
select lives_ok(
  $$insert into public.team_staff (id, team_id, name, title, email, phone)
    values ('19e00000-0000-0000-0000-000000000002', '19d00000-0000-0000-0000-000000000001',
            'Coach Two', 'Assistant Coach', 'two@example.test', '555-0100')$$,
  'OK: the manager adds a staff member');
select is(pg_temp.set_s1($s$name = 'Coach Uno', title = 'Head Coach', email = null, phone = null$s$),
  1, 'OK: the manager edits a staff member');
select is(pg_temp.n_rows($$update public.team_staff set deleted_at = now()
                          where id = '19e00000-0000-0000-0000-000000000002'$$),
  1, 'OK: the manager removes (soft deletes) a staff member');

set local request.jwt.claims = '{"sub":"19000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.set_t1($s$short_name = 'Tigs'$s$), 1, 'OK: a league admin updates the team');
select lives_ok(
  $$insert into public.team_staff (id, team_id, name) values ('19e00000-0000-0000-0000-000000000003', '19d00000-0000-0000-0000-000000000001', 'By Admin')$$,
  'OK: a league admin adds a staff member');
select is(pg_temp.set_s1($s$title = 'Manager'$s$), 1, 'OK: a league admin edits a staff member');
select is(pg_temp.n_rows($$update public.team_staff set deleted_at = now()
                          where id = '19e00000-0000-0000-0000-000000000003'$$),
  1, 'OK: a league admin removes (soft deletes) a staff member');

set local request.jwt.claims = '{"sub":"19000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(pg_temp.set_t1($s$secondary_color = '#222222'$s$), 1, 'OK: a commissioner updates the team');
select lives_ok(
  $$insert into public.team_staff (id, team_id, name) values ('19e00000-0000-0000-0000-000000000004', '19d00000-0000-0000-0000-000000000001', 'By Comm')$$,
  'OK: a commissioner adds a staff member');
select is(pg_temp.set_s1($s$phone = '555 0101'$s$), 1, 'OK: a commissioner edits a staff member');
select is(pg_temp.n_rows($$update public.team_staff set deleted_at = now()
                          where id = '19e00000-0000-0000-0000-000000000004'$$),
  1, 'OK: a commissioner removes (soft deletes) a staff member');
select throws_ok(
  $$insert into public.teams (league_id, name) values ('19a00000-0000-0000-0000-000000000001', E' \t ')$$,
  '23514', 'new row for relation "teams" violates check constraint "teams_name_length"',
  'INS: a commissioner (allowed by RLS) cannot add a team with a blank name');

set local request.jwt.claims = '{"sub":"19000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(pg_temp.set_t1($s$primary_color = '#F28C29'$s$), 1, 'OK: a super admin updates the team');
select lives_ok(
  $$insert into public.team_staff (id, team_id, name) values ('19e00000-0000-0000-0000-000000000005', '19d00000-0000-0000-0000-000000000001', 'By Super')$$,
  'OK: a super admin adds a staff member');
select is(pg_temp.set_s1($s$email = 'uno@example.test'$s$), 1, 'OK: a super admin edits a staff member');
select is(pg_temp.n_rows($$update public.team_staff set deleted_at = now()
                          where id = '19e00000-0000-0000-0000-000000000005'$$),
  1, 'OK: a super admin removes (soft deletes) a staff member');

select is(pg_temp.t1(), 'Tigers|Tigs|TIG|#F28C29|#222222', 'OK: the team changes are saved');
select is(pg_temp.s1(), 'Coach Uno|Manager|uno@example.test|555 0101|f', 'OK: the staff changes are saved');

-- ============================================================
-- RLS: valid changes, so only RLS can stop them
-- ============================================================
set local request.jwt.claims = '{"sub":"19000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is(pg_temp.set_t1($s$name = 'Team Admin FC'$s$), 0, 'RLS: the team''s team admin changes nothing on the team');
select is(pg_temp.set_s1($s$name = 'By TAdmin'$s$), 0, 'RLS: the team''s team admin changes no staff member');
select throws_ok(
  $$insert into public.team_staff (team_id, name) values ('19d00000-0000-0000-0000-000000000001', 'By TAdmin')$$,
  '42501', null, 'RLS: the team''s team admin cannot add a staff member');

set local request.jwt.claims = '{"sub":"19000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.set_t1($s$name = 'Poached'$s$), 0, 'RLS: another team''s manager changes nothing on the team');
select is(pg_temp.set_s1($s$name = 'By Mgr2'$s$), 0, 'RLS: another team''s manager changes no staff member');
select throws_ok(
  $$insert into public.team_staff (team_id, name) values ('19d00000-0000-0000-0000-000000000001', 'By Mgr2')$$,
  '42501', null, 'RLS: another team''s manager cannot add a staff member');

set local request.jwt.claims = '{"sub":"19000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.set_t1($s$name = 'Viewers'$s$), 0, 'RLS: a viewer changes nothing on the team');
select is(pg_temp.set_s1($s$name = 'By Viewer'$s$), 0, 'RLS: a viewer changes no staff member');
select throws_ok(
  $$insert into public.team_staff (team_id, name) values ('19d00000-0000-0000-0000-000000000001', 'By Viewer')$$,
  '42501', null, 'RLS: a viewer cannot add a staff member');

set local request.jwt.claims = '{"sub":"19000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is(pg_temp.set_t1($s$name = 'Outsiders'$s$), 0, 'RLS: a member of another league changes nothing on the team');
select is(pg_temp.set_s1($s$name = 'By Other'$s$), 0, 'RLS: a member of another league changes no staff member');
select throws_ok(
  $$insert into public.team_staff (team_id, name) values ('19d00000-0000-0000-0000-000000000001', 'By Other')$$,
  '42501', null, 'RLS: a member of another league cannot add a staff member');

select is(pg_temp.t1(), 'Tigers|Tigs|TIG|#F28C29|#222222', 'RLS: the team is unchanged');
select is(pg_temp.s1(), 'Coach Uno|Manager|uno@example.test|555 0101|f', 'RLS: the staff member is unchanged');

-- ============================================================
-- DEF (as postgres): the seed's values and every existing row pass
-- ============================================================
reset role;
select lives_ok(
  $$insert into public.teams (league_id, name, short_name, abbreviation, primary_color, secondary_color)
    values ('19a00000-0000-0000-0000-000000000002', 'Hawks', 'Hawks', 'HAW', '#8B1E3F', '#F2C14E')$$,
  'DEF: a seed team passes');
select lives_ok(
  $$insert into public.team_staff (team_id, name, title, email)
    values ('19d00000-0000-0000-0000-000000000003', 'Coach Smith', 'Head Coach', 'coach.hawks@example.test')$$,
  'DEF: a seed staff member passes');
select ok(
  not exists (select 1 from pg_constraint
               where conrelid in ('public.teams'::regclass, 'public.team_staff'::regclass)
                 and contype = 'c' and not convalidated),
  'DEF: every teams and team_staff CHECK is validated against the existing rows');

select * from finish();
rollback;
