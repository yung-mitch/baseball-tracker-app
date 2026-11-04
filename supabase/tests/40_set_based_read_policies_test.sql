-- Set-based read policies (20261028000700, D-80): private.member_league_ids()
-- and private.member_game_ids() give exactly the leagues and games that
-- private.is_league_member allows, for every user, so the SELECT policies
-- built on them read the same rows as before. Since 20261104000100 both read
-- league_memberships only. Reads the seeded users (the interim stub seed until
-- Task 6), so it needs a fresh `supabase db reset`; adds one league of its own.
begin;
select plan(8);

-- The users whose sets differ from is_league_member, by email.
create function pg_temp.membership_mismatches() returns setof text
language plpgsql as $$
declare
  u record;
begin
  for u in select id, email from auth.users loop
    perform set_config('request.jwt.claims',
                       json_build_object('sub', u.id, 'role', 'authenticated')::text, true);
    if exists (select l.id from public.leagues l where private.is_league_member(l.id)
               except select private.member_league_ids())
       or exists (select private.member_league_ids()
                  except select l.id from public.leagues l where private.is_league_member(l.id))
       or exists (select g.id from public.games g where private.is_league_member(g.league_id)
                  except select private.member_game_ids())
       or exists (select private.member_game_ids()
                  except select g.id from public.games g where private.is_league_member(g.league_id)) then
      return next u.email;
    end if;
  end loop;
end $$;

-- A second league, with a game, that only owner@ belongs to.
insert into public.leagues (id, name) values ('40a00000-0000-0000-0000-000000000001', 'Other League');
insert into public.seasons (id, league_id, name, is_current)
values ('40b00000-0000-0000-0000-000000000001', '40a00000-0000-0000-0000-000000000001', 'S', true);
insert into public.teams (id, league_id, name) values
  ('40d00000-0000-0000-0000-000000000001', '40a00000-0000-0000-0000-000000000001', 'A'),
  ('40d00000-0000-0000-0000-000000000002', '40a00000-0000-0000-0000-000000000001', 'B');
insert into public.games (league_id, season_id, home_team_id, away_team_id, ruleset_snapshot)
values ('40a00000-0000-0000-0000-000000000001', '40b00000-0000-0000-0000-000000000001',
        '40d00000-0000-0000-0000-000000000001', '40d00000-0000-0000-0000-000000000002', '{}'::jsonb);
insert into public.league_memberships (league_id, user_id, role)
select '40a00000-0000-0000-0000-000000000001', id, 'owner' from auth.users where email = 'owner@example.test';

select ok((select count(*) from auth.users) >= 4, 'the seeded users are present');

select is(array(select pg_temp.membership_mismatches()), '{}'::text[],
  'member_league_ids and member_game_ids match is_league_member for every user');

set local request.jwt.claims = '{"role":"authenticated"}';
select is((select count(*) from private.member_league_ids()), 0::bigint,
  'not signed in: no leagues');

-- Spot checks through the policies themselves.
select set_config('request.jwt.claims', json_build_object('sub',
  (select id from auth.users where email = 'viewer@example.test'), 'role', 'authenticated')::text, true);
set local role authenticated;
select is(array(select name from public.leagues order by name), array['Springfield Majors'],
  'viewer@ reads their league, never the other one');
select is((select count(*) from public.games where league_id = '40a00000-0000-0000-0000-000000000001'), 0::bigint,
  'viewer@ reads no game of the other league');
reset role;

select set_config('request.jwt.claims', json_build_object('sub',
  (select id from auth.users where email = 'owner@example.test'), 'role', 'authenticated')::text, true);
set local role authenticated;
select is(array(select name from public.leagues order by name), array['Other League', 'Springfield Majors'],
  'owner@ reads both of their leagues');
reset role;

select set_config('request.jwt.claims', json_build_object('sub',
  (select id from auth.users where email = 'super@example.test'), 'role', 'authenticated')::text, true);
select is((select count(*) from private.member_league_ids()), (select count(*) from public.leagues),
  'a super admin is a member of every league');

-- No league-scoped SELECT policy goes back to a per-row is_league_member call.
select is(array(select policyname::text from pg_policies
                 where schemaname = 'public' and cmd = 'SELECT'
                   and qual like '%is_league_member%' order by 1),
  '{}'::text[],
  'no SELECT policy calls is_league_member per row');

select * from finish();
rollback;
