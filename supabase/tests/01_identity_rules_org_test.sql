begin;

-- These tests assume an empty database; clear the dev seed (rolled back with the transaction).
truncate table public.leagues cascade;
select plan(20);

-- Tables exist
select has_table('public', 'profiles',       'profiles table exists');
select has_table('public', 'rulesets',       'rulesets table exists');
select has_table('public', 'leagues',        'leagues table exists');
select has_table('public', 'seasons',        'seasons table exists');
select has_table('public', 'teams',          'teams table exists');
select has_table('public', 'players',        'players table exists');
select has_table('public', 'roster_entries', 'roster_entries table exists');

-- RLS is on
select ok(
  (select relrowsecurity from pg_class where oid = 'public.teams'::regclass),
  'RLS is enabled on teams'
);

-- RLS is on for every tenancy table too (deny-all unless a policy admits the caller)
select ok(
  (select relrowsecurity from pg_class where oid = 'public.organization_accounts'::regclass),
  'RLS is enabled on organization_accounts (league_accounts was retired, G7)'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.team_staff'::regclass),
  'RLS is enabled on team_staff'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.league_memberships'::regclass),
  'RLS is enabled on league_memberships'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.team_memberships'::regclass),
  'RLS is enabled on team_memberships'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.invites'::regclass),
  'RLS is enabled on invites'
);

-- Signing up creates a profile automatically
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '11111111-1111-1111-1111-111111111111',
        'authenticated', 'authenticated', 'scorer@example.com', 'x', now(), now(), now());

select is(
  (select count(*)::int from public.profiles where id = '11111111-1111-1111-1111-111111111111'),
  1,
  'signing up auto-creates a profile row'
);

-- Tenancy fixture: the impersonated user is the commissioner of one league.
insert into public.leagues (id, name)
values ('ee000000-0000-0000-0000-00000000000a', 'Test League');
insert into public.league_memberships (league_id, user_id, role)
values ('ee000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'commissioner');
insert into public.teams (id, league_id, name)
values ('22222222-2222-2222-2222-222222222222', 'ee000000-0000-0000-0000-00000000000a', 'Rockets');
insert into public.seasons (id, league_id, name)
values ('33333333-3333-3333-3333-333333333333', 'ee000000-0000-0000-0000-00000000000a', '2026');
insert into public.players (id, league_id, first_name, last_name)
values ('44444444-4444-4444-4444-444444444444', 'ee000000-0000-0000-0000-00000000000a', 'Ken', 'Griffey'),
       ('55555555-5555-5555-5555-555555555555', 'ee000000-0000-0000-0000-00000000000a', 'Dee', 'Gordon');

-- Jersey number is text, so "00" and "0" are distinct
insert into public.roster_entries (team_id, season_id, player_id, jersey_number)
values ('22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','00'),
       ('22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','55555555-5555-5555-5555-555555555555','0');

select is(
  (select count(distinct jersey_number)::int from public.roster_entries),
  2,
  'jersey numbers "00" and "0" are distinct values'
);

-- A player cannot be rostered twice on the same team in the same season
select throws_ok(
  $$insert into public.roster_entries (team_id, season_id, player_id, jersey_number)
    values ('22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','7')$$,
  '23505',
  null,
  'duplicate roster entry for the same player/team/season is rejected'
);

-- Invalid position code is rejected
select throws_ok(
  $$insert into public.roster_entries (team_id, season_id, player_id, jersey_number, primary_position)
    values ('22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','55555555-5555-5555-5555-555555555555','9','QB')$$,
  '23514',
  null,
  'invalid position code is rejected by CHECK constraint'
);

-- Soft-deleting a roster entry frees up the (team_id, season_id, player_id)
-- slot so the same player can be re-added later (e.g. released then rejoins).
update public.roster_entries
set deleted_at = now()
where team_id = '22222222-2222-2222-2222-222222222222'
  and season_id = '33333333-3333-3333-3333-333333333333'
  and player_id = '44444444-4444-4444-4444-444444444444';

select lives_ok(
  $$insert into public.roster_entries (team_id, season_id, player_id, jersey_number)
    values ('22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','7')$$,
  're-adding a soft-deleted roster entry for the same player/team/season succeeds'
);

-- DELETE is revoked at the default-privilege level (see the top of
-- 20260918000100_identity_rules_org.sql), so it must be absent on plain
-- entity tables too, not just the append-only event spine.
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok(
  $$delete from public.teams where id = '22222222-2222-2222-2222-222222222222'$$,
  '42501',
  null,
  'authenticated cannot delete teams - DELETE is revoked at the default-privilege level'
);
select throws_ok(
  $$delete from public.players where id = '55555555-5555-5555-5555-555555555555'$$,
  '42501',
  null,
  'authenticated cannot delete players - DELETE is revoked at the default-privilege level'
);
reset role;

select * from finish();
rollback;
