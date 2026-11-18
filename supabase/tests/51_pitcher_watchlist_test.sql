-- ============================================================
-- Pitcher watchlist (20261118000100_pitcher_watchlist.sql, D-142).
--
-- Users (51000000-0000-0000-0000-0000000000NN): 01 viewer of league L, 02 owner
-- of league L, 03 non-member. League L (51a...01) with player P1 (51c...01);
-- league M (51a...02) with player P2 (51c...02).
-- ============================================================
begin;
select plan(9);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('51000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('wl-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 3) as n;

insert into public.leagues (id, name, timezone) values
  ('51a00000-0000-0000-0000-000000000001', 'Watch L', 'UTC'),
  ('51a00000-0000-0000-0000-000000000002', 'Watch M', 'UTC');
insert into public.league_memberships (league_id, user_id, role) values
  ('51a00000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', 'viewer'),
  ('51a00000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000002', 'owner')
on conflict (league_id, user_id) do update set role = excluded.role;
insert into public.players (id, league_id, first_name, last_name) values
  ('51c00000-0000-0000-0000-000000000001', '51a00000-0000-0000-0000-000000000001', 'P', 'One'),
  ('51c00000-0000-0000-0000-000000000002', '51a00000-0000-0000-0000-000000000002', 'P', 'Two');

set local role authenticated;

-- A viewer stars a player of their league; user_id defaults to them.
set local request.jwt.claims = '{"sub":"51000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$insert into public.pitcher_watchlist (league_id, player_id)
    values ('51a00000-0000-0000-0000-000000000001', '51c00000-0000-0000-0000-000000000001')$$,
  'a member (even a viewer) stars a player of their league');
select is((select count(*)::int from public.pitcher_watchlist), 1, 'they see their star');
select is((select user_id from public.pitcher_watchlist),
  '51000000-0000-0000-0000-000000000001'::uuid, 'the star is theirs by default');

select throws_ok(
  $$insert into public.pitcher_watchlist (league_id, player_id)
    values ('51a00000-0000-0000-0000-000000000002', '51c00000-0000-0000-0000-000000000002')$$,
  '42501', null, 'nobody stars in a league they do not belong to');
select throws_ok(
  $$insert into public.pitcher_watchlist (league_id, player_id)
    values ('51a00000-0000-0000-0000-000000000001', '51c00000-0000-0000-0000-000000000002')$$,
  '42501', null, 'nobody stars a player of another league under their league');
select throws_ok(
  $$insert into public.pitcher_watchlist (user_id, league_id, player_id)
    values ('51000000-0000-0000-0000-000000000002', '51a00000-0000-0000-0000-000000000001',
            '51c00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'nobody stars on behalf of someone else');

-- Another member of the same league (an owner) cannot see or remove it.
set local request.jwt.claims = '{"sub":"51000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.pitcher_watchlist), 0, 'stars are private, even from an owner');
delete from public.pitcher_watchlist;

set local request.jwt.claims = '{"sub":"51000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.pitcher_watchlist), 1, 'an owner''s delete leaves someone else''s star');
delete from public.pitcher_watchlist;
select is((select count(*)::int from public.pitcher_watchlist), 0, 'the member removes their own star');

select * from finish();
rollback;
