-- ============================================================
-- Phase 3 final review fixes
-- (20261025000900_lineup_eligibility_and_archived_games.sql).
--
--   FN   The helpers and the trigger function pin search_path; the helpers
--        are for signed-in callers only; no client may EXECUTE the trigger
--        function.
--   PRB  The reviewer's probe: save the home lineup with X, move X to the
--        away team, then saving the away lineup with X is refused (22023) and
--        the game cannot start while the home lineup still has X (55000).
--        Once the home lineup is fixed the away team can use X and the game
--        starts.
--   SAV  save_lineup refuses a player with no roster entry on the team, one
--        rostered on the other team, an inactive entry and a soft-deleted
--        player (22023), for each persona that may edit the lineup, and the
--        previous lineup is left as it was.
--   BTH  start_game refuses a game whose two lineups share a player (55000).
--   PST  A postponed game's lineup can be cleared (save_lineup [] or a plain
--        delete) by whoever may edit it, but not set (55000) or inserted into
--        (42501); a viewer and another league's member cannot clear it
--        (42501); once both are cleared staff can change its teams. A
--        cancelled game's lineup cannot be cleared.
--   ARC  A game in an archived season: no lineup write (save_lineup 55000,
--        insert 42501, delete matches no row) and no start (start_game and a
--        plain status update, postgres included, 55000). Other status moves
--        still work.
--   SNP  The ruleset snapshot is taken again at the start: a scheduled game
--        keeps its creation snapshot until it starts, then takes the rules as
--        they are (start_game by a non-staff scorer, or a plain status update);
--        an in-progress game's snapshot does not follow a later rules edit.
--
-- Personas (24000000-0000-0000-0000-0000000000NN):
--   01 super   02 comm   03 ladmin   04 lview (L1 viewer)
--   05 mgr     L1 scorer (was the T1 manager; T1 is home in every game)
--   06 awayadm L1 scorer (was the T2 team_admin)
--   07 other   L2 commissioner only
--
-- L1 (24a...01): S1 24b...01 (current), S2 24b...02 (archived during setup,
-- after its game is created). Teams T1, T2, T3 (24d...0N). Players P1..P9
-- (24c...0N): in S1 P1-P4 are on T1, P5-P8 on T2, P9 nowhere; in S2 P1 is on
-- T1 and P5 on T2.
-- Games (T1 home, T2 away), 24e...0N:
--   01 G1 sched S1 (PRB)   02 G2 sched S1 (SAV, BTH)
--   03 G3, 04 G4 postponed S1 with lineups   05 G5 sched S2 with lineups
--   06 G6 cancelled S1 with a lineup
--   07 G7, 08 G8 sched S1, created in SNP under ruleset R1 (24900...01)
-- ============================================================

begin;
select plan(63);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('24000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('eligible-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 7) as n;
update public.profiles set is_super_admin = true where id = '24000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name) values
  ('24a00000-0000-0000-0000-000000000001', 'Eligible One'),
  ('24a00000-0000-0000-0000-000000000002', 'Eligible Two');
insert into public.seasons (id, league_id, name, is_current) values
  ('24b00000-0000-0000-0000-000000000001', '24a00000-0000-0000-0000-000000000001', 'S1', true),
  ('24b00000-0000-0000-0000-000000000002', '24a00000-0000-0000-0000-000000000001', 'S2', false);
insert into public.teams (id, league_id, name) values
  ('24d00000-0000-0000-0000-000000000001', '24a00000-0000-0000-0000-000000000001', 'T1'),
  ('24d00000-0000-0000-0000-000000000002', '24a00000-0000-0000-0000-000000000001', 'T2'),
  ('24d00000-0000-0000-0000-000000000003', '24a00000-0000-0000-0000-000000000001', 'T3');

insert into public.league_memberships (league_id, user_id, role) values
  ('24a00000-0000-0000-0000-000000000001', '24000000-0000-0000-0000-000000000002', 'owner'),
  ('24a00000-0000-0000-0000-000000000001', '24000000-0000-0000-0000-000000000003', 'owner'),
  ('24a00000-0000-0000-0000-000000000001', '24000000-0000-0000-0000-000000000004', 'viewer'),
  ('24a00000-0000-0000-0000-000000000002', '24000000-0000-0000-0000-000000000007', 'owner');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('24d00000-0000-0000-0000-000000000001', '24000000-0000-0000-0000-000000000005', 'manager'),
  ('24d00000-0000-0000-0000-000000000002', '24000000-0000-0000-0000-000000000006', 'team_admin')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;

insert into public.players (id, league_id, first_name, last_name)
select format('24c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '24a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 9) as n;

insert into public.roster_entries (team_id, season_id, player_id)
select case when n <= 4 then '24d00000-0000-0000-0000-000000000001'::uuid
            else '24d00000-0000-0000-0000-000000000002'::uuid end,
       '24b00000-0000-0000-0000-000000000001',
       format('24c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 8) as n;
-- Filler players for the nine-position rule (D-122): P21 to P28 on T1, P31 to P38 on T2 (season 1).
insert into public.players (id, league_id, first_name, last_name)
select format('24c00000-0000-0000-0000-0000000000%s', t * 10 + 10 + n)::uuid, '24a00000-0000-0000-0000-000000000001', 'F', (t * 10 + 10 + n)::text
  from generate_series(1, 2) as t, generate_series(1, 8) as n;
insert into public.roster_entries (team_id, season_id, player_id)
select format('24d00000-0000-0000-0000-00000000000%s', t)::uuid, '24b00000-0000-0000-0000-000000000001',
       format('24c00000-0000-0000-0000-0000000000%s', t * 10 + 10 + n)::uuid
  from generate_series(1, 2) as t, generate_series(1, 8) as n;
insert into public.roster_entries (team_id, season_id, player_id) values
  ('24d00000-0000-0000-0000-000000000001', '24b00000-0000-0000-0000-000000000002', '24c00000-0000-0000-0000-000000000001'),
  ('24d00000-0000-0000-0000-000000000002', '24b00000-0000-0000-0000-000000000002', '24c00000-0000-0000-0000-000000000005');

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, status)
select format('24e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '24a00000-0000-0000-0000-000000000001',
       case when n = 5 then '24b00000-0000-0000-0000-000000000002'::uuid
            else '24b00000-0000-0000-0000-000000000001'::uuid end,
       '24d00000-0000-0000-0000-000000000001', '24d00000-0000-0000-0000-000000000002', s
from (values (1, 'scheduled'), (2, 'scheduled'), (3, 'postponed'), (4, 'postponed'),
             (5, 'scheduled'), (6, 'cancelled')) as x(n, s);

-- G3, G4, G5: P1 pitches for T1 and P5 for T2. G6: T1 only.
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select format('24e00000-0000-0000-0000-0000000000%s', lpad(g::text, 2, '0'))::uuid, t.team_id, 1, t.player_id, 'P'
from unnest(array[3, 4, 5]) as g,
     (values ('24d00000-0000-0000-0000-000000000001'::uuid, '24c00000-0000-0000-0000-000000000001'::uuid),
             ('24d00000-0000-0000-0000-000000000002'::uuid, '24c00000-0000-0000-0000-000000000005'::uuid))
       as t(team_id, player_id);
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  ('24e00000-0000-0000-0000-000000000006', '24d00000-0000-0000-0000-000000000001', 1,
   '24c00000-0000-0000-0000-000000000001', 'P');

update public.seasons set archived_at = now() where id = '24b00000-0000-0000-0000-000000000002';

-- A player's id: P<n>.
create function pg_temp.p(p_n int) returns text language sql immutable as $$
  select format('24c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'));
$$;
-- save_lineup on game G<g> for team T<t> with players at positions, e.g. '{1:P,2:C}' as
-- array[1, 2] and array['P', 'C'] (batting order follows the array). A non-empty list
-- is topped up with filler players at the positions it leaves open (D-122).
create function pg_temp.save(p_g int, p_t int, p_players int[], p_positions text[]) returns void
language sql as $$
  select public.save_lineup(
    format('24e00000-0000-0000-0000-0000000000%s', lpad(p_g::text, 2, '0'))::uuid,
    format('24d00000-0000-0000-0000-0000000000%s', lpad(p_t::text, 2, '0'))::uuid,
    coalesce((select jsonb_agg(jsonb_build_object('batting_order', i, 'player_id', pg_temp.p(p_players[i]),
                                                  'fielding_position', p_positions[i]) order by i)
                from generate_subscripts(p_players, 1) as i), '[]'::jsonb)
    || coalesce((select jsonb_agg(jsonb_build_object('batting_order', cardinality(p_players) + f.i,
                                                     'player_id', pg_temp.p((p_t * 10 + 10 + f.i)::int),
                                                     'fielding_position', f.pos) order by f.i)
                   from (select row_number() over () as i, pos
                           from unnest(private.missing_fielding_positions(p_positions)) as pos) f
                  where cardinality(p_positions) > 0), '[]'::jsonb));
$$;
create function pg_temp.start(p_g int) returns jsonb language sql as $$
  select public.start_game(format('24e00000-0000-0000-0000-0000000000%s', lpad(p_g::text, 2, '0'))::uuid);
$$;
-- Run one statement and return how many rows it touched.
create function pg_temp.n_rows(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;
-- A team's lineup in a game as "order:player:pos,..." with the player's number (read as postgres).
create function pg_temp.lineup(p_g int, p_t int) returns text language sql security definer as $$
  select coalesce(string_agg(format('%s:%s:%s', s.batting_order, right(s.player_id::text, 2), s.fielding_position),
                             ',' order by s.batting_order), '')
    from public.lineup_slots s
   where s.game_id = format('24e00000-0000-0000-0000-0000000000%s', lpad(p_g::text, 2, '0'))::uuid
     and s.team_id = format('24d00000-0000-0000-0000-0000000000%s', lpad(p_t::text, 2, '0'))::uuid;
$$;
create function pg_temp.status(p_g int) returns text language sql security definer as $$
  select status from public.games
   where id = format('24e00000-0000-0000-0000-0000000000%s', lpad(p_g::text, 2, '0'))::uuid;
$$;
grant execute on function pg_temp.p(int), pg_temp.save(int, int, int[], text[]), pg_temp.start(int),
  pg_temp.n_rows(text), pg_temp.lineup(int, int), pg_temp.status(int) to authenticated;

-- ============================================================
-- FN (as postgres)
-- ============================================================
select ok(
  (select count(*) = 2 and bool_and(p.proconfig @> array['search_path=public, pg_temp'])
     from pg_proc p
    where p.pronamespace = 'private'::regnamespace
      and p.proname in ('lineup_player_problem', 'game_lineup_writable')),
  'FN: both helpers exist and pin search_path');
select ok(
  has_function_privilege('authenticated', 'private.lineup_player_problem(uuid,uuid,uuid)', 'execute')
  and has_function_privilege('authenticated', 'private.game_lineup_writable(uuid,boolean)', 'execute')
  and not has_function_privilege('anon', 'private.lineup_player_problem(uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('anon', 'private.game_lineup_writable(uuid,boolean)', 'execute'),
  'FN: signed-in callers (save_lineup and start_game run as them) may execute the helpers; anon may not');
select ok(
  (select p.proconfig @> array['search_path=public, pg_temp']
          and not has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
     from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'games_archived_start_guard'),
  'FN: games_archived_start_guard pins search_path and no client may execute it');

set local role authenticated;

-- ============================================================
-- PRB on G1, as the commissioner
-- ============================================================
set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select pg_temp.save(1, 1, array[1, 2], array['P', 'C'])$$,
  'PRB comm: the home lineup is saved with P1 pitching');
-- transfer_player is gone (20261104000100): the owner moves P1 by hand.
select lives_ok($$update public.roster_entries set active = false
                   where player_id = pg_temp.p(1)::uuid and team_id = '24d00000-0000-0000-0000-000000000001'
                     and season_id = '24b00000-0000-0000-0000-000000000001';
                  insert into public.roster_entries (team_id, season_id, player_id)
                  values ('24d00000-0000-0000-0000-000000000002', '24b00000-0000-0000-0000-000000000001', pg_temp.p(1)::uuid)$$,
  'PRB comm: P1 moves to the away team (his T1 entry deactivated, a T2 entry added)');
select throws_ok($$select pg_temp.save(1, 2, array[1, 5], array['P', 'C'])$$,
  '22023', 'player 24c00000-0000-0000-0000-000000000001 is already in the other team''s lineup for this game',
  'PRB comm: the away lineup cannot use P1 while the home lineup has him (message pinned)');
select lives_ok($$select pg_temp.save(1, 2, array[5, 6], array['P', 'C'])$$,
  'PRB comm: the away lineup is saved without him');
select throws_ok($$select pg_temp.start(1)$$,
  '55000', 'player 24c00000-0000-0000-0000-000000000001 in team 24d00000-0000-0000-0000-000000000001''s lineup is not active on its roster this season; fix the lineup first',
  'PRB comm: the game cannot start while the home lineup has a transferred player (message pinned)');
select is(pg_temp.status(1), 'scheduled', 'PRB comm: the refused game is still scheduled');
select throws_ok($$select pg_temp.save(1, 1, array[1, 2], array['P', 'C'])$$,
  '22023', 'player 24c00000-0000-0000-0000-000000000001 is not active on this team''s roster in the game''s season',
  'PRB comm: the old team cannot save the transferred player again (message pinned)');
select lives_ok($$select pg_temp.save(1, 1, array[3, 2], array['P', 'C'])$$,
  'PRB comm: the home lineup is fixed');
select lives_ok($$select pg_temp.save(1, 2, array[1, 5], array['P', 'C'])$$,
  'PRB comm: now the away team can use P1');
select lives_ok($$select pg_temp.start(1)$$, 'PRB comm: and a clean game starts');
select is(pg_temp.status(1), 'in_progress', 'PRB comm: it is in progress');

-- ============================================================
-- SAV on G2: each persona that may edit a lineup meets the roster check.
-- ============================================================
set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select pg_temp.save(2, 1, array[2], array['P'])$$, 'SAV mgr: the home manager saves P2');
select throws_ok($$select pg_temp.save(2, 1, array[9], array['P'])$$,
  '22023', null, 'SAV mgr: a player on no roster is refused');
select throws_ok($$select pg_temp.save(2, 1, array[6], array['P'])$$,
  '22023', null, 'SAV mgr: a player on the other team''s roster is refused');
select is(pg_temp.lineup(2, 1), '1:02:P,2:21:C,3:22:1B,4:23:2B,5:24:3B,6:25:SS,7:26:LF,8:27:CF,9:28:RF',
  'SAV mgr: the refused saves left the lineup as it was');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select pg_temp.save(2, 2, array[2], array['P'])$$,
  '22023', null, 'SAV awayadm: the away team admin cannot use a home player');
select lives_ok($$select pg_temp.save(2, 2, array[1], array['P'])$$,
  'SAV awayadm: but uses P1, transferred to T2 in PRB');

reset role;
reset request.jwt.claims;
update public.roster_entries set active = false
 where player_id = pg_temp.p(4)::uuid and season_id = '24b00000-0000-0000-0000-000000000001';
update public.players set deleted_at = now() where id = pg_temp.p(8)::uuid;
set local role authenticated;

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select pg_temp.save(2, 1, array[4], array['P'])$$,
  '22023', null, 'SAV ladmin: a league admin cannot use a player whose entry is inactive');
set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select pg_temp.save(2, 2, array[8], array['P'])$$,
  '22023', null, 'SAV super: a super admin cannot use a soft-deleted player');
select lives_ok($$select pg_temp.save(2, 2, array[7], array['P'])$$, 'SAV super: but saves an active one');

-- ============================================================
-- BTH on G2: P3 is made active on both teams, then put in both lineups as postgres.
-- ============================================================
reset role;
reset request.jwt.claims;
insert into public.roster_entries (team_id, season_id, player_id)
values ('24d00000-0000-0000-0000-000000000002', '24b00000-0000-0000-0000-000000000001', pg_temp.p(3)::uuid);
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  ('24e00000-0000-0000-0000-000000000002', '24d00000-0000-0000-0000-000000000001', 20, pg_temp.p(3)::uuid, 'EH'),
  ('24e00000-0000-0000-0000-000000000002', '24d00000-0000-0000-0000-000000000002', 20, pg_temp.p(3)::uuid, 'EH');
set local role authenticated;

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select pg_temp.start(2)$$,
  '55000', 'player 24c00000-0000-0000-0000-000000000003 is in both lineups; fix the lineup first',
  'BTH mgr: a game whose lineups share a player cannot start (message pinned)');
select is(pg_temp.status(2), 'scheduled', 'BTH mgr: it is still scheduled');

-- ============================================================
-- PST on G3 and G4 (postponed), G6 (cancelled)
-- ============================================================
select throws_ok($$select pg_temp.save(3, 1, array[2], array['P'])$$,
  '55000', null, 'PST mgr: a postponed game''s lineup cannot be set');
select lives_ok($$select pg_temp.save(3, 1, array[]::int[], array[]::text[])$$,
  'PST mgr: but the home manager can clear it');
select is(pg_temp.lineup(3, 1), '', 'PST mgr: the home lineup is empty');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select pg_temp.save(3, 2, array[]::int[], array[]::text[])$$,
  '42501', null, 'PST lview: a viewer cannot clear it');
set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select pg_temp.save(3, 2, array[]::int[], array[]::text[])$$,
  '42501', null, 'PST other: nor can a member of another league');
select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '24e00000-0000-0000-0000-000000000003'$$), 0,
  'PST other: a plain delete matches no row');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok(
  $$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values ('24e00000-0000-0000-0000-000000000003', '24d00000-0000-0000-0000-000000000002', 2, '24c00000-0000-0000-0000-000000000006', 'C')$$,
  '42501', null, 'PST awayadm: no slot can be added to a postponed game');
select is(pg_temp.n_rows($$delete from public.lineup_slots
                           where game_id = '24e00000-0000-0000-0000-000000000003'
                             and team_id = '24d00000-0000-0000-0000-000000000002'$$), 1,
  'PST awayadm: the away team admin clears the away lineup with a plain delete');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set away_team_id = '24d00000-0000-0000-0000-000000000003'
                           where id = '24e00000-0000-0000-0000-000000000003'$$), 1,
  'PST comm: with both lineups cleared, the postponed game''s teams can change');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.n_rows($$delete from public.lineup_slots
                           where game_id = '24e00000-0000-0000-0000-000000000004'
                             and team_id = '24d00000-0000-0000-0000-000000000001'$$), 1,
  'PST ladmin: a league admin clears a postponed game''s lineup');
set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select pg_temp.save(4, 2, array[]::int[], array[]::text[])$$,
  'PST super: a super admin clears the other one');
select is(pg_temp.lineup(4, 2), '', 'PST super: it is empty');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select pg_temp.save(6, 1, array[]::int[], array[]::text[])$$,
  '55000', null, 'PST comm: a cancelled game''s lineup cannot be cleared');
select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '24e00000-0000-0000-0000-000000000006'$$), 0,
  'PST comm: nor deleted');

-- ============================================================
-- ARC on G5 (S2 is archived)
-- ============================================================
select throws_ok($$select pg_temp.save(5, 1, array[1], array['P'])$$,
  '55000', 'the game''s season is archived; its lineups cannot change',
  'ARC comm: an archived season''s game lineup cannot be set (message pinned)');
select throws_ok($$select pg_temp.save(5, 1, array[]::int[], array[]::text[])$$,
  '55000', null, 'ARC comm: nor cleared');
select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '24e00000-0000-0000-0000-000000000005'$$), 0,
  'ARC comm: a plain delete matches no row');
select is(pg_temp.lineup(5, 1), '1:01:P', 'ARC comm: the lineup is untouched');
select throws_ok($$select pg_temp.start(5)$$,
  '55000', 'the game''s season is archived; it cannot be started',
  'ARC comm: the game cannot be started (message pinned)');
select throws_ok($$update public.games set status = 'in_progress' where id = '24e00000-0000-0000-0000-000000000005'$$,
  '55000', 'season 24b00000-0000-0000-0000-000000000002 is archived; a game in it cannot be started',
  'ARC comm: nor moved to in progress with a plain update (message pinned)');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok(
  $$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values ('24e00000-0000-0000-0000-000000000005', '24d00000-0000-0000-0000-000000000001', 2, '24c00000-0000-0000-0000-000000000002', 'C')$$,
  '42501', null, 'ARC mgr: no slot can be added');
select throws_ok($$select pg_temp.start(5)$$, '55000', null, 'ARC mgr: the scorer team''s manager cannot start it');
select throws_ok($$update public.games set status = 'in_progress' where id = '24e00000-0000-0000-0000-000000000005'$$,
  '55000', null, 'ARC mgr: nor with a plain update');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '24e00000-0000-0000-0000-000000000005'$$), 0,
  'ARC lview: a viewer''s update matches no row');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'postponed' where id = '24e00000-0000-0000-0000-000000000005'$$), 1,
  'ARC ladmin: other moves still work (a league admin postpones it)');
select is(pg_temp.n_rows($$update public.games set status = 'scheduled' where id = '24e00000-0000-0000-0000-000000000005'$$), 1,
  'ARC ladmin: and reschedules it');

reset role;
reset request.jwt.claims;
select throws_ok($$update public.games set status = 'in_progress' where id = '24e00000-0000-0000-0000-000000000005'$$,
  '55000', null, 'ARC postgres: the start guard binds every writer');
select is(pg_temp.status(5), 'scheduled', 'ARC: the game is still scheduled');

-- ============================================================
-- SNP: L1 gets a ruleset (6 innings); G7 (T1 P2 v T2 P6 pitching) and G8 are
-- created under it.
-- ============================================================
select ok(
  (select p.proconfig @> array['search_path=public, pg_temp']
          and not has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
     from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'games_update_snapshot_ruleset'),
  'SNP FN: games_update_snapshot_ruleset pins search_path and no client may execute it');

insert into public.rulesets (id, league_id, name, regulation_innings) values
  ('24900000-0000-0000-0000-000000000001', '24a00000-0000-0000-0000-000000000001', 'R1', 6);
update public.leagues set ruleset_id = '24900000-0000-0000-0000-000000000001'
 where id = '24a00000-0000-0000-0000-000000000001';
insert into public.games (id, league_id, season_id, home_team_id, away_team_id) values
  ('24e00000-0000-0000-0000-000000000007', '24a00000-0000-0000-0000-000000000001', '24b00000-0000-0000-0000-000000000001',
   '24d00000-0000-0000-0000-000000000001', '24d00000-0000-0000-0000-000000000002'),
  ('24e00000-0000-0000-0000-000000000008', '24a00000-0000-0000-0000-000000000001', '24b00000-0000-0000-0000-000000000001',
   '24d00000-0000-0000-0000-000000000001', '24d00000-0000-0000-0000-000000000002');
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  ('24e00000-0000-0000-0000-000000000007', '24d00000-0000-0000-0000-000000000001', 1, pg_temp.p(2)::uuid, 'P'),
  ('24e00000-0000-0000-0000-000000000007', '24d00000-0000-0000-0000-000000000002', 1, pg_temp.p(6)::uuid, 'P'),
  ('24e00000-0000-0000-0000-000000000008', '24d00000-0000-0000-0000-000000000001', 1, pg_temp.p(2)::uuid, 'P'),
  ('24e00000-0000-0000-0000-000000000008', '24d00000-0000-0000-0000-000000000002', 1, pg_temp.p(6)::uuid, 'P');
-- Nine-position rule (D-122): start_game needs each of P C 1B 2B 3B SS LF CF RF in a rostered
-- side's lineup. pg_temp.topup() gives the lineup of each of p_games (scheduled) that has a P (a lineup with
-- none stays short, for the "no pitcher" checks) filler players, rostered on the team for the
-- game's season, at the positions it leaves open. They bat after the lineup's own players.
create function pg_temp.topup(p_games uuid[]) returns void language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  r         record;
  v_missing text[];
  v_pid     uuid;
  i         int;
begin
  for r in
    select s.game_id, s.team_id, g.league_id, g.season_id, max(s.batting_order) as mo,
           array_agg(s.fielding_position) as pos
      from public.lineup_slots s join public.games g on g.id = s.game_id
     where s.fielding_position is not null and g.status = 'scheduled'
       and s.game_id = any(p_games)
     group by s.game_id, s.team_id, g.league_id, g.season_id
    having bool_or(s.fielding_position = 'P')
  loop
    v_missing := private.missing_fielding_positions(r.pos);
    for i in 1 .. cardinality(v_missing) loop
      select p.id into v_pid from public.players p
       where p.league_id = r.league_id and p.first_name = 'Filler' and p.last_name = r.team_id::text || '/' || i;
      if v_pid is null then
        insert into public.players (league_id, first_name, last_name)
        values (r.league_id, 'Filler', r.team_id::text || '/' || i) returning id into v_pid;
      end if;
      if not exists (select 1 from public.roster_entries re
                      where re.team_id = r.team_id and re.season_id = r.season_id and re.player_id = v_pid) then
        insert into public.roster_entries (team_id, season_id, player_id) values (r.team_id, r.season_id, v_pid);
      end if;
      insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
      values (r.game_id, r.team_id, r.mo + i, v_pid, v_missing[i]);
    end loop;
  end loop;
end;
$$;

select pg_temp.topup(array['24e00000-0000-0000-0000-000000000007', '24e00000-0000-0000-0000-000000000008']::uuid[]);
-- G8 is started with a plain status update below. Since 20261026000100 that
-- needs start_game's checks to hold (games_start_guard): valid lineups, above,
-- and a live game_start event.
insert into public.game_events (game_id, seq, event_type)
values ('24e00000-0000-0000-0000-000000000008', 1, 'game_start');

create function pg_temp.innings(p_g int) returns int language sql security definer as $$
  select (ruleset_snapshot ->> 'regulation_innings')::int from public.games
   where id = format('24e00000-0000-0000-0000-0000000000%s', lpad(p_g::text, 2, '0'))::uuid;
$$;
grant execute on function pg_temp.innings(int) to authenticated;
select is(pg_temp.innings(7), 6, 'SNP: G7 is created with the rules of the day');

set local role authenticated;
set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.rulesets set regulation_innings = 5
                           where id = '24900000-0000-0000-0000-000000000001'$$), 1,
  'SNP ladmin: a league admin edits the rules to 5 innings');
select is(pg_temp.innings(7), 6, 'SNP: the scheduled game keeps its snapshot until it starts');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select pg_temp.start(7)$$,
  'SNP mgr: the scorer team''s manager (not league staff) starts G7; the re-snapshot does not trip games_update_guard');
select is(pg_temp.innings(7), 5, 'SNP: the start took the rules as they are now');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.rulesets set regulation_innings = 4
                           where id = '24900000-0000-0000-0000-000000000001'$$), 1,
  'SNP ladmin: the rules are edited again, to 4 innings');
select is(pg_temp.innings(7), 5, 'SNP: the in-progress game keeps the snapshot it started with');

set local request.jwt.claims = '{"sub":"24000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '24e00000-0000-0000-0000-000000000008'$$), 1,
  'SNP comm: the commissioner starts G8 with a plain status update');
select is(pg_temp.innings(8), 4, 'SNP: a plain start re-snapshots too');

select * from finish();
rollback;
