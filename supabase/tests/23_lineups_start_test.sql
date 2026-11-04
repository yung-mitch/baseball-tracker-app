-- ============================================================
-- Phase 3 Task 9: team staff set lineups, the scorer starts a scheduled game.
-- This pins, persona by persona, what the app's canEditLineup and
-- canScoreGame mirror.
--
--   SAV  save_lineup accepts exactly private.can_edit_lineup: since
--        20261104000100 any scorer or owner of the league, for either team of
--        the game. An empty array clears a lineup ("Clear lineup").
--   STA  start_game: any scorer or owner (others get P0002, the row is hidden
--        from them by FOR UPDATE under RLS); a started game's lineups lock
--        (55000); a lineup without a pitcher cannot start (22023).
--
-- Personas (23000000-0000-0000-0000-0000000000NN):
--   01 super   02 comm   03 ladmin   04 lview (L1 viewer)
--   (02 comm and 03 ladmin are owners since 20261104000100; 05..08 scorers)
--   05 homemgr (T1 scorer)   06 homeadm (T1 scorer)
--   07 awaymgr (T2 scorer)   08 awayadm (T2 scorer)
--   09 other   (L2 owner only)
-- Games (L1, S1, T1 home vs T2 away), 23f...NN, all scheduled:
--   01 G1 scorer T1   02 G2 scorer T2 (away scores)
--   03 G3 scorer T1, both lineups ready   04 G4 scorer T1, T2 has no pitcher
--   05 G5, 06 G6, 07 G7: scorer T1, both lineups ready (started by the team admin,
--   a league admin and a super admin)
-- ============================================================

begin;
select plan(32);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('23000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('lineup-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 9) as n;
update public.profiles set is_super_admin = true where id = '23000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name) values
  ('23a00000-0000-0000-0000-000000000001', 'Lineup One'),
  ('23a00000-0000-0000-0000-000000000002', 'Lineup Two');
insert into public.seasons (id, league_id, name, is_current) values
  ('23c00000-0000-0000-0000-000000000001', '23a00000-0000-0000-0000-000000000001', 'S1', true);
insert into public.teams (id, league_id, name) values
  ('23d00000-0000-0000-0000-000000000001', '23a00000-0000-0000-0000-000000000001', 'T1'),
  ('23d00000-0000-0000-0000-000000000002', '23a00000-0000-0000-0000-000000000001', 'T2');

insert into public.league_memberships (league_id, user_id, role) values
  ('23a00000-0000-0000-0000-000000000001', '23000000-0000-0000-0000-000000000002', 'owner'),
  ('23a00000-0000-0000-0000-000000000001', '23000000-0000-0000-0000-000000000003', 'owner'),
  ('23a00000-0000-0000-0000-000000000001', '23000000-0000-0000-0000-000000000004', 'viewer'),
  ('23a00000-0000-0000-0000-000000000002', '23000000-0000-0000-0000-000000000009', 'owner');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('23d00000-0000-0000-0000-000000000001', '23000000-0000-0000-0000-000000000005', 'manager'),
  ('23d00000-0000-0000-0000-000000000001', '23000000-0000-0000-0000-000000000006', 'team_admin'),
  ('23d00000-0000-0000-0000-000000000002', '23000000-0000-0000-0000-000000000007', 'manager'),
  ('23d00000-0000-0000-0000-000000000002', '23000000-0000-0000-0000-000000000008', 'team_admin')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;

insert into public.players (id, league_id, first_name, last_name)
select format('23e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '23a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 4) as n;

-- Each game on its own day: a pitcher may pitch one game a day (D-51).
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scorer_team_id, status, scheduled_at)
select format('23f00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '23a00000-0000-0000-0000-000000000001', '23c00000-0000-0000-0000-000000000001',
       '23d00000-0000-0000-0000-000000000001', '23d00000-0000-0000-0000-000000000002',
       case when n = 2 then '23d00000-0000-0000-0000-000000000002'::uuid
            else '23d00000-0000-0000-0000-000000000001'::uuid end,
       'scheduled', '2026-01-01 18:00+00'::timestamptz + make_interval(days => n)
from generate_series(1, 7) as n;

-- G3, G5, G6, G7: both teams have a pitcher. G4: T1 does, T2 does not.
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  ('23f00000-0000-0000-0000-000000000003', '23d00000-0000-0000-0000-000000000001', 1, '23e00000-0000-0000-0000-000000000001', 'P'),
  ('23f00000-0000-0000-0000-000000000003', '23d00000-0000-0000-0000-000000000002', 1, '23e00000-0000-0000-0000-000000000002', 'P'),
  ('23f00000-0000-0000-0000-000000000004', '23d00000-0000-0000-0000-000000000001', 1, '23e00000-0000-0000-0000-000000000001', 'P'),
  ('23f00000-0000-0000-0000-000000000004', '23d00000-0000-0000-0000-000000000002', 1, '23e00000-0000-0000-0000-000000000002', 'C');
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select format('23f00000-0000-0000-0000-0000000000%s', lpad(g::text, 2, '0'))::uuid,
       format('23d00000-0000-0000-0000-0000000000%s', lpad(t::text, 2, '0'))::uuid,
       1, format('23e00000-0000-0000-0000-0000000000%s', lpad(t::text, 2, '0'))::uuid, 'P'
from generate_series(5, 7) as g, generate_series(1, 2) as t;

-- Lineup players must be active on the team in the game's season
-- (20261025000900): P1 and P3 are on T1, P2 and P4 on T2.
insert into public.roster_entries (team_id, season_id, player_id)
select format('23d00000-0000-0000-0000-0000000000%s', lpad((2 - n % 2)::text, 2, '0'))::uuid,
       '23c00000-0000-0000-0000-000000000001',
       format('23e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 4) as n;

-- Save a one-slot lineup for a team of a game, as the current caller: P3
-- pitching for T1, P4 for T2.
create function pg_temp.save(p_game int, p_team int, p_empty boolean default false) returns void
language sql as $$
  select public.save_lineup(
    format('23f00000-0000-0000-0000-0000000000%s', lpad(p_game::text, 2, '0'))::uuid,
    format('23d00000-0000-0000-0000-0000000000%s', lpad(p_team::text, 2, '0'))::uuid,
    case when p_empty then '[]'::jsonb
         else jsonb_build_array(jsonb_build_object(
           'batting_order', 1, 'fielding_position', 'P',
           'player_id', format('23e00000-0000-0000-0000-0000000000%s', lpad((p_team + 2)::text, 2, '0')))) end);
$$;
create function pg_temp.slots(p_game int, p_team int) returns int language sql security definer as $$
  select count(*)::int from public.lineup_slots
   where game_id = format('23f00000-0000-0000-0000-0000000000%s', lpad(p_game::text, 2, '0'))::uuid
     and team_id = format('23d00000-0000-0000-0000-0000000000%s', lpad(p_team::text, 2, '0'))::uuid;
$$;
grant execute on function pg_temp.save(int, int, boolean) to authenticated;
grant execute on function pg_temp.slots(int, int) to authenticated;

set local role authenticated;

-- ============================================================
-- SAV on G1 (T1 home and scorer).
-- ============================================================
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select pg_temp.save(1, 2)$$,
  'SAV homemgr: a scorer saves the away lineup (either lineup, since 20261104000100)');
select lives_ok($$select pg_temp.save(1, 1)$$, 'SAV homemgr: and the home lineup');

set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000006","role":"authenticated"}';
select lives_ok($$select pg_temp.save(1, 2)$$, 'SAV homeadm: so does another scorer');

set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000007","role":"authenticated"}';
select lives_ok($$select pg_temp.save(1, 2)$$, 'SAV awaymgr: the away manager saves the away lineup');
select lives_ok($$select pg_temp.save(1, 1)$$, 'SAV awaymgr: and the home lineup');

set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok($$select pg_temp.save(1, 2, true)$$, 'SAV awayadm: the away team admin clears the away lineup with []');
select is(pg_temp.slots(1, 2), 0, 'SAV awayadm: the away lineup is empty');
select lives_ok($$select pg_temp.save(1, 1)$$, 'SAV awayadm: and saves the home lineup');

set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select pg_temp.save(1, 2)$$, 'SAV comm: a commissioner saves the away lineup');
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select pg_temp.save(1, 2)$$, 'SAV ladmin: a league admin saves the away lineup');
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select pg_temp.save(1, 1)$$, 'SAV super: a super admin saves the home lineup');

set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select pg_temp.save(1, 2, true)$$, '42501', null, 'SAV lview: a viewer cannot clear a lineup');
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000009","role":"authenticated"}';
select throws_ok($$select pg_temp.save(1, 2, true)$$, '42501', null,
  'SAV other: a member of another league cannot clear a lineup');
select is(pg_temp.slots(1, 2), 1, 'SAV: the refused clears left the away lineup in place');

-- ============================================================
-- SAV on G2 (T2 away was the scorer team): no scorer team any more, so the
-- same scorers edit both lineups.
-- ============================================================
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select pg_temp.save(2, 2)$$, 'SAV homemgr: edits the away lineup of G2');
select lives_ok($$select pg_temp.save(2, 1)$$, 'SAV homemgr: but still edits the home lineup');
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok($$select pg_temp.save(2, 1)$$, 'SAV awayadm: edits the home lineup of G2');

-- ============================================================
-- STA. start_game on G3 (T1 scores).
-- ============================================================
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select public.start_game('23f00000-0000-0000-0000-000000000003')$$, 'P0002', null,
  'STA lview: a viewer cannot start the game');
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000008","role":"authenticated"}';
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000009","role":"authenticated"}';
select throws_ok($$select public.start_game('23f00000-0000-0000-0000-000000000003')$$, 'P0002', null,
  'STA other: a member of another league cannot start the game');

set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok($$select public.start_game('23f00000-0000-0000-0000-000000000003')$$,
  'STA awayadm: any scorer starts the game (no scorer team since 20261104000100)');
select is((select status from public.games where id = '23f00000-0000-0000-0000-000000000003'), 'in_progress',
  'STA awayadm: the game is in progress');

set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select pg_temp.save(3, 1)$$, '55000', null, 'STA homemgr: a started game''s lineups are locked');
select throws_ok($$select pg_temp.save(3, 1, true)$$, '55000', null, 'STA homemgr: and cannot be cleared');
select throws_ok($$select public.start_game('23f00000-0000-0000-0000-000000000003')$$, '55000', null,
  'STA homemgr: a started game cannot be started again');

-- The other people who may score G5-G7 (T1 scores) can start them too.
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000006","role":"authenticated"}';
select lives_ok($$select public.start_game('23f00000-0000-0000-0000-000000000005')$$,
  'STA homeadm: another scorer starts the game');
select is((select status from public.games where id = '23f00000-0000-0000-0000-000000000005'), 'in_progress',
  'STA homeadm: the game is in progress');
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.start_game('23f00000-0000-0000-0000-000000000006')$$,
  'STA ladmin: an owner starts the game');
select is((select status from public.games where id = '23f00000-0000-0000-0000-000000000006'), 'in_progress',
  'STA ladmin: the game is in progress');
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.start_game('23f00000-0000-0000-0000-000000000007')$$,
  'STA super: a super admin starts the game');
select is((select status from public.games where id = '23f00000-0000-0000-0000-000000000007'), 'in_progress',
  'STA super: the game is in progress');

-- G4: T2's lineup has no pitcher.
set local request.jwt.claims = '{"sub":"23000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.start_game('23f00000-0000-0000-0000-000000000004')$$, '22023', null,
  'STA comm: a lineup without a pitcher cannot start');
select is((select status from public.games where id = '23f00000-0000-0000-0000-000000000004'), 'scheduled',
  'STA comm: the refused game is still scheduled');

reset role;
select * from finish();
rollback;
