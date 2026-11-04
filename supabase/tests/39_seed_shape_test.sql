-- ============================================================
-- The seed's shape (supabase/seed.sql).
--
-- INTERIM (simple leagues v2, Task 1): the seed is a stub until Task 6, so
-- this checks only the stub: the logins, one league made by create_league,
-- and its three roles. Reads the seeded data, so it needs a fresh
-- `npx supabase db reset`. Writes nothing.
-- ============================================================

begin;
select plan(5);

create function pg_temp.uid(p_email text) returns uuid language sql stable as $$
  select u.id from auth.users u where u.email = p_email;
$$;

select set_eq(
  $$select email::text from auth.users$$,
  array['super@example.test','owner@example.test','scorer@example.test','viewer@example.test',
        'dev-test1@example.test','dev-test2@example.test','dev-test3@example.test'],
  'the seed logins');

select ok((select is_super_admin from public.profiles where id = pg_temp.uid('super@example.test')),
  'super@ is a super admin');

select is((select l.created_by from public.leagues l where l.name = 'Springfield Majors'),
  pg_temp.uid('owner@example.test'), 'owner@ is the original owner of Springfield Majors');

select set_eq(
  $$select u.email::text || ' ' || m.role from public.league_memberships m
      join auth.users u on u.id = m.user_id$$,
  array['owner@example.test owner','scorer@example.test scorer','viewer@example.test viewer'],
  'Springfield Majors has an owner, a scorer and a viewer');

select is((select t.name from public.league_memberships m join public.teams t on t.id = m.my_team_id
            where m.user_id = pg_temp.uid('scorer@example.test')),
  'Tigers', 'scorer@''s team is the Tigers');

select * from finish();
rollback;
