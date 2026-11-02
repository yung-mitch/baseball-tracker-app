-- Set-based read policies (20261028000700, D-80): private.member_league_ids()
-- and private.member_game_ids() give exactly the leagues and games that
-- private.is_league_member allows, for every user, so the SELECT policies
-- built on them read the same rows as before. Reads the seeded users, so it
-- needs a fresh `supabase db reset`.
begin;
select plan(10);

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

select ok((select count(*) from auth.users) >= 20, 'the seeded users are present');

select is(array(select pg_temp.membership_mismatches()), '{}'::text[],
  'member_league_ids and member_game_ids match is_league_member for every user');

-- A soft-deleted organization grants nothing through its roles; team and
-- direct league roles still count. Ogdenville LL (mixed@ owner) goes away.
update public.organizations set deleted_at = now() where name = 'Ogdenville LL';
select is(array(select pg_temp.membership_mismatches()), '{}'::text[],
  'the sets still match with a soft-deleted organization');

set local request.jwt.claims = '{"role":"authenticated"}';
select is((select count(*) from private.member_league_ids()), 0::bigint,
  'not signed in: no leagues');

-- Spot checks through the policies themselves.
select set_config('request.jwt.claims', json_build_object('sub',
  (select id from auth.users where email = 'mixed@example.test'), 'role', 'authenticated')::text, true);
set local role authenticated;
select is(array(select name from public.leagues order by name),
  array['Ogdenville Rookies', 'Shelbyville Majors', 'Springfield Minors'],
  'mixed@ with Ogdenville soft-deleted keeps their direct leagues (Rookies as its commissioner), never Majors');
select is((select count(*) from public.game_events e join public.games g on g.id = e.game_id
            join public.leagues l on l.id = g.league_id where l.name = 'Springfield Majors'), 0::bigint,
  'mixed@ reads no Springfield Majors events');
select ok((select count(*) from public.pitches) > 0, 'mixed@ reads the pitches of their leagues');
reset role;

select set_config('request.jwt.claims', json_build_object('sub',
  (select id from auth.users where email = 'orgviewer@example.test'), 'role', 'authenticated')::text, true);
set local role authenticated;
select is(array(select name from public.leagues order by name),
  array['Springfield Majors', 'Springfield Minors'],
  'orgviewer@ reads every Springfield league through the organization');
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
