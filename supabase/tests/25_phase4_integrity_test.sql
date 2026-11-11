-- ============================================================
-- Phase 4, Task 1: DB integrity carry-overs
-- (20261026000100_phase4_integrity.sql).
--
--   FN   The new helper is security invoker, pins search_path and is for
--        signed-in callers; the new trigger functions pin search_path and no
--        client may EXECUTE them; the lineup index exists; every trim CHECK
--        uses the JS trim set.
--   PLN  A plain status update cannot start a game: without a live
--        game_start it is 55000 "start the game with start_game", for every
--        persona whose update reaches the row (staff, the scorer team's
--        manager) and postgres; the others' update matches no row.
--   LIN  With a game_start written directly, a lineup player who is no longer
--        on the roster is 55000 "fix the lineup first" for the commissioner,
--        the league admin, the super admin and postgres; once he is back the
--        plain update starts the game.
--   PIT  With a game_start written directly, a lineup without a P is 22023.
--   STA  start_game still starts a valid game.
--   SUB  substitute refuses an incoming player not active on the team's
--        roster in the game's season (22023); a rostered bench player comes in.
--   REN  re_entry: a replaced starter re-enters his own slot; a non-starter,
--        a starter at another slot, and a second re-entry are 22023.
--   LG   Another league's player in plate_appearances (batter, pitcher),
--        runner_advances, fielding_credits or pitching_appearances is 23514.
--   DUP  A player listed twice in one team's lineup is 23505.
--   WS   The JS trim set: an NBSP or ideographic-space-only value is refused
--        by every trim CHECK (23514) and guard (22023); an inner NBSP is kept;
--        guards store the trimmed value.
--   SEA  A client cannot set or change seasons.is_current or archived_at
--        directly (42501), staff included; other edits, the two RPCs,
--        create_league and postgres still work.
--   HL   hit_locations' coordinate comments use the drawing convention.
--
-- Personas (25000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 super   02 comm   03 ladmin   04 lview (L1 viewer)
--   05 mgr     T1 manager (T1 is home and scorer of every game)
--   06 awayadm T2 team_admin
--   07 other   L2 commissioner only
--
-- L1 (25a...01): S1 25b...01 (current), S2 25b...02. Teams T1, T2 (25d...0N).
-- L2 (25a...02). Players (25c...NN): P1-P13 in L1, P14 in L2. In S1 P1-P6 are
-- on T1, P7-P12 on T2; P13 is on no roster.
-- Games (T1 home, T2 away, S1), 25e...0N, all scheduled:
--   01 G1 lineups T1 P1 P, P2 C, P3 1B; T2 P7 P, P8 C, P9 1B (PLN, STA, SUB, REN, LG)
--   02 G2 as G1 but P4 at 1B for T1, and a game_start (LIN)
--   03 G3 T1 P1 C, P2 1B (no P); T2 as G1; and a game_start (PIT)
--   05 G5 lineups as G1 (DUP, WS)
-- ============================================================

begin;
select plan(90);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('25000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('integrity-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 7) as n;
update public.profiles set is_super_admin = true where id = '25000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name) values
  ('25a00000-0000-0000-0000-000000000001', 'Integrity One'),
  ('25a00000-0000-0000-0000-000000000002', 'Integrity Two');
insert into public.seasons (id, league_id, name, is_current) values
  ('25b00000-0000-0000-0000-000000000001', '25a00000-0000-0000-0000-000000000001', 'S1', true),
  ('25b00000-0000-0000-0000-000000000002', '25a00000-0000-0000-0000-000000000001', 'S2', false);
insert into public.teams (id, league_id, name) values
  ('25d00000-0000-0000-0000-000000000001', '25a00000-0000-0000-0000-000000000001', 'T1'),
  ('25d00000-0000-0000-0000-000000000002', '25a00000-0000-0000-0000-000000000001', 'T2');

insert into public.league_memberships (league_id, user_id, role) values
  ('25a00000-0000-0000-0000-000000000001', '25000000-0000-0000-0000-000000000002', 'owner'),
  ('25a00000-0000-0000-0000-000000000001', '25000000-0000-0000-0000-000000000003', 'owner'),
  ('25a00000-0000-0000-0000-000000000001', '25000000-0000-0000-0000-000000000004', 'viewer'),
  ('25a00000-0000-0000-0000-000000000002', '25000000-0000-0000-0000-000000000007', 'owner');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('25d00000-0000-0000-0000-000000000001', '25000000-0000-0000-0000-000000000005', 'manager'),
  ('25d00000-0000-0000-0000-000000000002', '25000000-0000-0000-0000-000000000006', 'viewer')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;
-- 06 was the other team's staff, refused because their team was not the
-- scorer team. Since 20261104000100 any scorer scores any game of the league, so
-- they are a viewer here to keep the refused cells.

insert into public.players (id, league_id, first_name, last_name)
select format('25c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       case when n = 14 then '25a00000-0000-0000-0000-000000000002'::uuid
            else '25a00000-0000-0000-0000-000000000001'::uuid end,
       'P', n::text
from generate_series(1, 14) as n;

insert into public.roster_entries (team_id, season_id, player_id)
select case when n <= 6 then '25d00000-0000-0000-0000-000000000001'::uuid
            else '25d00000-0000-0000-0000-000000000002'::uuid end,
       '25b00000-0000-0000-0000-000000000001',
       format('25c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 12) as n;

insert into public.games (id, league_id, season_id, home_team_id, away_team_id)
select format('25e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '25a00000-0000-0000-0000-000000000001', '25b00000-0000-0000-0000-000000000001',
       '25d00000-0000-0000-0000-000000000001', '25d00000-0000-0000-0000-000000000002'
from unnest(array[1, 2, 3, 5]) as n;

-- A player's id: P<n>; a game's: G<n>; a team's: T<n>.
create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('25c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g(p_n int) returns uuid language sql immutable as $$
  select format('25e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('25d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;


-- Nine-position rule (D-122): start_game needs each of P C 1B 2B 3B SS LF CF RF in a rostered
-- side's lineup. pg_temp.topup() gives every scheduled game's lineup that has a P (a lineup with
-- none stays short, for the "no pitcher" checks) filler players, rostered on the team for the
-- game's season, at the positions it leaves open. They bat after the lineup's own players.
create function pg_temp.topup() returns void language plpgsql security definer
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

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select pg_temp.g(x.g), pg_temp.t(x.t), x.o, pg_temp.p(x.p), x.pos
from (values
  (1, 1, 1, 1, 'P'), (1, 1, 2, 2, 'C'), (1, 1, 3, 3, '1B'),
  (1, 2, 1, 7, 'P'), (1, 2, 2, 8, 'C'), (1, 2, 3, 9, '1B'),
  (2, 1, 1, 1, 'P'), (2, 1, 2, 2, 'C'), (2, 1, 3, 4, '1B'),
  (2, 2, 1, 7, 'P'), (2, 2, 2, 8, 'C'), (2, 2, 3, 9, '1B'),
  (3, 1, 1, 1, 'C'), (3, 1, 2, 2, '1B'),
  (3, 2, 1, 7, 'P'), (3, 2, 2, 8, 'C'), (3, 2, 3, 9, '1B'),
  (5, 1, 1, 1, 'P'), (5, 1, 2, 2, 'C'), (5, 1, 3, 3, '1B'),
  (5, 2, 1, 7, 'P'), (5, 2, 2, 8, 'C'), (5, 2, 3, 9, '1B')) as x(g, t, o, p, pos);
select pg_temp.topup();

-- G2 and G3 get a game_start written directly, as if start_game had begun.
insert into public.game_events (game_id, seq, event_type)
values (pg_temp.g(2), 1, 'game_start'), (pg_temp.g(3), 1, 'game_start');

create function pg_temp.sub(p_out int, p_in int, p_type text, p_pos text default null) returns jsonb
language sql as $$
  select public.substitute(pg_temp.g(1), pg_temp.t(1), pg_temp.p(p_out), pg_temp.p(p_in), p_type, p_pos);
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
-- Read as postgres, whatever the caller's RLS shows.
create function pg_temp.status(p_g int) returns text language sql security definer as $$
  select status from public.games where id = pg_temp.g(p_g);
$$;
-- T1's current lineup in G1 as "order:player,..." with the player's number.
create function pg_temp.lineup() returns text language sql security definer as $$
  select string_agg(format('%s:%s', l.batting_order, right(l.player_id::text, 2)), ',' order by l.batting_order)
    from public._lineup(pg_temp.g(1), pg_temp.t(1)) l
   where l.batting_order <= 3;  -- the three starters named here; the fillers (D-122) bat after them
$$;
create function pg_temp.season(p_n int) returns text language sql security definer as $$
  select format('%s:%s:%s', s.name, s.is_current::text, (s.archived_at is not null)::text) from public.seasons s
   where s.id = format('25b00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
grant execute on function pg_temp.p(int), pg_temp.g(int), pg_temp.t(int),
  pg_temp.sub(int, int, text, text), pg_temp.n_rows(text), pg_temp.status(int),
  pg_temp.lineup(), pg_temp.season(int) to authenticated;

-- ============================================================
-- FN (as postgres)
-- ============================================================
select ok(
  (select p.proconfig @> array['search_path=public, pg_temp'] and not p.prosecdef
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
     from pg_proc p
    where p.pronamespace = 'private'::regnamespace and p.proname = 'roster_player_problem'),
  'FN: private.roster_player_problem is security invoker, pins search_path, and only signed-in callers may execute it');
select ok(
  (select count(*) = 6
          and bool_and(p.proconfig @> array['search_path=public, pg_temp'])
          and bool_and(not has_function_privilege('authenticated', p.oid, 'execute'))
          and bool_and(not has_function_privilege('anon', p.oid, 'execute'))
     from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('games_start_guard', 'plate_appearances_players_same_league',
                        'runner_advances_player_same_league', 'fielding_credits_player_same_league',
                        'pitching_appearances_player_same_league', 'seasons_rpc_only_guard')),
  'FN: the six new trigger functions pin search_path and no client may execute them');
select ok(
  (select not p.prosecdef from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'seasons_rpc_only_guard'),
  'FN: seasons_rpc_only_guard is security invoker, so current_user is the caller''s role');
select ok(
  exists (select 1 from pg_indexes
           where schemaname = 'public' and tablename = 'lineup_slots'
             and indexname = 'lineup_slots_one_slot_per_player'
             and indexdef like 'CREATE UNIQUE INDEX%(game_id, team_id, player_id)%'),
  'FN: unique index lineup_slots_one_slot_per_player on (game_id, team_id, player_id)');
select is(
  (select count(*)::int from pg_constraint c
    where c.conname in ('teams_name_length', 'teams_short_name_length', 'team_staff_name_length',
                        'team_staff_title_length', 'players_first_name_length', 'players_last_name_length',
                        'games_venue_length')
      and strpos(pg_get_constraintdef(c.oid), E'　') > 0
      and strpos(pg_get_constraintdef(c.oid), E'﻿') > 0
      and strpos(pg_get_constraintdef(c.oid), E' ') > 0),
  7, 'FN: all seven trim CHECKs use the JS trim set');

-- ============================================================
-- HL (as postgres)
-- ============================================================
select ok(
  col_description('public.hit_locations'::regclass,
                  (select attnum from pg_attribute where attrelid = 'public.hit_locations'::regclass
                     and attname = 'landing_x')) like '%top left%',
  'HL: the landing_x comment uses the drawing convention (origin top left)');
select ok(
  col_description('public.hit_locations'::regclass,
                  (select attnum from pg_attribute where attrelid = 'public.hit_locations'::regclass
                     and attname = 'landing_y')) like '%top left%',
  'HL: and so does the landing_y comment');

set local role authenticated;

-- ============================================================
-- PLN on G1: valid lineups, no game_start.
-- ============================================================
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000001'$$,
  '55000', 'game 25e00000-0000-0000-0000-000000000001 has no game_start event; start the game with start_game',
  'PLN comm: even the commissioner cannot start a game with a plain update (message pinned)');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000001'$$,
  '55000', null, 'PLN ladmin: nor a league admin');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000001'$$,
  '55000', null, 'PLN super: nor a super admin');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000001'$$,
  '55000', null, 'PLN mgr: nor the scorer team''s manager');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000001'$$), 0,
  'PLN awayadm: a viewer''s update (was the other team''s team admin) matches no row');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000001'$$), 0,
  'PLN lview: a viewer''s update matches no row');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000001'$$), 0,
  'PLN other: another league''s member''s update matches no row');

reset role;
reset request.jwt.claims;
select throws_ok($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000001'$$,
  '55000', null, 'PLN postgres: the guard binds every writer, the service role included');
select is(pg_temp.status(1), 'scheduled', 'PLN: G1 is still scheduled');

-- ============================================================
-- LIN on G2: a game_start exists; P4 (T1's 1B) leaves the roster.
-- ============================================================
update public.roster_entries set active = false
 where player_id = pg_temp.p(4) and season_id = '25b00000-0000-0000-0000-000000000001';
select throws_ok($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000002'$$,
  '55000', null, 'LIN postgres: a lineup player off the roster stops the start for every writer');

set local role authenticated;
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000002'$$,
  '55000', 'player 25c00000-0000-0000-0000-000000000004 in team 25d00000-0000-0000-0000-000000000001''s lineup is not active on its roster this season; fix the lineup first',
  'LIN comm: with a game_start but a player no longer on the roster, the start is refused (message pinned)');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000002'$$,
  '55000', null, 'LIN ladmin: a league admin gets the same refusal');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000002'$$,
  '55000', null, 'LIN super: and so does a super admin');
select is(pg_temp.status(2), 'scheduled', 'LIN: G2 is still scheduled');

reset role;
reset request.jwt.claims;
update public.roster_entries set active = true
 where player_id = pg_temp.p(4) and season_id = '25b00000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000002'$$), 1,
  'LIN comm: once the lineup is valid again, the move goes through');

-- ============================================================
-- PIT on G3: a game_start exists; T1 has no P.
-- ============================================================
select throws_ok($$update public.games set status = 'in_progress' where id = '25e00000-0000-0000-0000-000000000003'$$,
  '22023', 'team 25d00000-0000-0000-0000-000000000001 has no pitcher in the lineup',
  'PIT comm: a lineup without a P cannot start (message pinned)');

-- ============================================================
-- STA on G1
-- ============================================================
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.start_game('25e00000-0000-0000-0000-000000000001')$$,
  'STA mgr: start_game still starts a valid game');
select is(pg_temp.status(1), 'in_progress', 'STA: G1 is in progress');

-- ============================================================
-- SUB on G1 (T1: 1 P1, 2 P2, 3 P3; bench P5, P6)
-- ============================================================
select throws_ok($$select pg_temp.sub(3, 13, 'defensive', '1B')$$,
  '22023', 'player 25c00000-0000-0000-0000-000000000013 is not active on this team''s roster in the game''s season',
  'SUB mgr: a league player on no roster cannot come in (message pinned)');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select pg_temp.sub(3, 10, 'pinch_hit')$$,
  '22023', null, 'SUB comm: nor can a player on the other team''s roster');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select pg_temp.sub(1, 13, 'pitching_change')$$,
  '22023', null, 'SUB ladmin: nor as a new pitcher');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(pg_temp.lineup(), '1:01,2:02,3:03', 'SUB: the refused substitutions changed nothing');
select lives_ok($$select pg_temp.sub(3, 5, 'pinch_hit')$$, 'SUB mgr: a rostered bench player pinch-hits');
select is(pg_temp.lineup(), '1:01,2:02,3:05', 'SUB: P5 holds slot 3');

-- ============================================================
-- REN on G1
-- ============================================================
select lives_ok($$select pg_temp.sub(5, 3, 're_entry')$$, 'REN mgr: the replaced starter re-enters his own slot');
select is(pg_temp.lineup(), '1:01,2:02,3:03', 'REN: P3 holds slot 3 again');
select throws_ok($$select pg_temp.sub(2, 6, 're_entry')$$,
  '22023', null, 'REN mgr: a player who did not start cannot re-enter');
select lives_ok($$select pg_temp.sub(2, 6, 'defensive', 'C')$$, 'REN mgr: P6 replaces P2 at slot 2');
select throws_ok($$select pg_temp.sub(3, 2, 're_entry')$$,
  '22023', null, 'REN mgr: a starter cannot re-enter at another batting order');
select lives_ok($$select pg_temp.sub(3, 5, 'pinch_hit')$$, 'REN mgr: P5 replaces P3 again');
select throws_ok($$select pg_temp.sub(5, 3, 're_entry')$$,
  '22023', null, 'REN mgr: a starter cannot re-enter a second time');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select pg_temp.sub(6, 2, 're_entry')$$, 'REN comm: P2 re-enters his own slot, his first re-entry');
select is(pg_temp.lineup(), '1:01,2:02,3:05', 'REN: the lineup is P1, P2, P5');

-- ============================================================
-- LG on G1: an intentional walk gives a play to hang rows on.
-- ============================================================
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.record_free_base('25e00000-0000-0000-0000-000000000001', 'intentional_walk')$$,
  'LG mgr: an intentional walk is recorded (same-league players pass the new triggers)');
select throws_ok(
  $$insert into public.runner_advances (play_id, runner_id, from_base, to_base, advance_reason)
    select pl.id, '25c00000-0000-0000-0000-000000000014', 1, 2, 'steal'
      from public.plays pl where pl.game_id = '25e00000-0000-0000-0000-000000000001' limit 1$$,
  '23514', null, 'LG mgr: the scorer cannot write another league''s player as a runner');

reset role;
reset request.jwt.claims;
select throws_ok(
  $$insert into public.plate_appearances
      (game_id, half_inning_id, start_event_id, batter_id, pitcher_id, batting_order, pa_number_in_game)
    select hi.game_id, hi.id, e.id, '25c00000-0000-0000-0000-000000000014', '25c00000-0000-0000-0000-000000000001', 9, 99
      from public.half_innings hi
      join public.game_events e on e.game_id = hi.game_id and e.event_type = 'game_start'
     where hi.game_id = '25e00000-0000-0000-0000-000000000001' and hi.inning_number = 1 and hi.half = 'top'$$,
  '23514', null, 'LG postgres: another league''s batter in plate_appearances is refused');
select throws_ok(
  $$insert into public.plate_appearances
      (game_id, half_inning_id, start_event_id, batter_id, pitcher_id, batting_order, pa_number_in_game)
    select hi.game_id, hi.id, e.id, '25c00000-0000-0000-0000-000000000008', '25c00000-0000-0000-0000-000000000014', 9, 99
      from public.half_innings hi
      join public.game_events e on e.game_id = hi.game_id and e.event_type = 'game_start'
     where hi.game_id = '25e00000-0000-0000-0000-000000000001' and hi.inning_number = 1 and hi.half = 'top'$$,
  '23514', 'plate appearance players must belong to the same league as the game',
  'LG postgres: and so is another league''s pitcher (message pinned)');
select throws_ok(
  $$insert into public.runner_advances (play_id, runner_id, from_base, to_base, advance_reason)
    select pl.id, '25c00000-0000-0000-0000-000000000014', 1, 2, 'steal'
      from public.plays pl where pl.game_id = '25e00000-0000-0000-0000-000000000001' limit 1$$,
  '23514', 'runner must belong to the same league as the game',
  'LG postgres: another league''s runner in runner_advances is refused (message pinned)');
select throws_ok(
  $$insert into public.fielding_credits (play_id, player_id, position, credit_type, sequence)
    select pl.id, '25c00000-0000-0000-0000-000000000014', 'SS', 'putout', 1
      from public.plays pl where pl.game_id = '25e00000-0000-0000-0000-000000000001' limit 1$$,
  '23514', 'fielder must belong to the same league as the game',
  'LG postgres: another league''s fielder in fielding_credits is refused (message pinned)');
select lives_ok(
  $$insert into public.fielding_credits (play_id, player_id, position, credit_type, sequence)
    select pl.id, '25c00000-0000-0000-0000-000000000002', 'C', 'putout', 1
      from public.plays pl where pl.game_id = '25e00000-0000-0000-0000-000000000001' limit 1$$,
  'LG postgres: a same-league fielder is accepted');
select throws_ok(
  $$insert into public.pitching_appearances (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    select e.game_id, '25d00000-0000-0000-0000-000000000001', '25c00000-0000-0000-0000-000000000014', e.id, 1
      from public.game_events e
     where e.game_id = '25e00000-0000-0000-0000-000000000001' and e.event_type = 'game_start'$$,
  '23514', 'pitcher must belong to the same league as the game',
  'LG postgres: another league''s pitcher in pitching_appearances is refused (message pinned)');
select throws_ok(
  $$update public.pitching_appearances set pitcher_id = '25c00000-0000-0000-0000-000000000014'
     where game_id = '25e00000-0000-0000-0000-000000000001' and exited_event_id is null
       and team_id = '25d00000-0000-0000-0000-000000000001'$$,
  '23514', null, 'LG postgres: nor can an update move one in');

-- ============================================================
-- DUP on G5
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values ('25e00000-0000-0000-0000-000000000005', '25d00000-0000-0000-0000-000000000001', 20,
            '25c00000-0000-0000-0000-000000000001', 'DH')$$,
  '23505', null, 'DUP comm: a second slot for the same player on the same team is refused');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok(
  $$update public.lineup_slots set player_id = '25c00000-0000-0000-0000-000000000001'
     where game_id = '25e00000-0000-0000-0000-000000000005'
       and team_id = '25d00000-0000-0000-0000-000000000001' and batting_order = 2$$,
  '23505', null, 'DUP mgr: nor can an update list a player twice');
select lives_ok(
  $$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values ('25e00000-0000-0000-0000-000000000005', '25d00000-0000-0000-0000-000000000001', 20,
            '25c00000-0000-0000-0000-000000000004', 'DH')$$,
  'DUP mgr: a different player takes slot 20');

-- ============================================================
-- WS: the JS trim set (as the commissioner unless stated)
-- ============================================================
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$update public.teams set name = E' ' where id = '25d00000-0000-0000-0000-000000000002'$$,
  '23514', null, 'WS comm: a team name of one NBSP is refused');
select throws_ok($$update public.teams set name = E'﻿ ' where id = '25d00000-0000-0000-0000-000000000002'$$,
  '23514', null, 'WS comm: a team name of a BOM and a line separator is refused');
select is(pg_temp.n_rows($$update public.teams set name = E'Los Tigres' where id = '25d00000-0000-0000-0000-000000000002'$$), 1,
  'WS comm: a team name with an inner NBSP is accepted');
select throws_ok($$update public.teams set short_name = E'  ' where id = '25d00000-0000-0000-0000-000000000002'$$,
  '23514', null, 'WS comm: a short name of en quad and hair space is refused');
select throws_ok($$insert into public.team_staff (team_id, name) values ('25d00000-0000-0000-0000-000000000002', E' ')$$,
  '23514', null, 'WS comm: a coach name of a narrow NBSP is refused');
select throws_ok($$insert into public.team_staff (team_id, name, title) values ('25d00000-0000-0000-0000-000000000002', 'Coach', E' ')$$,
  '23514', null, 'WS comm: a coach title of an Ogham space is refused');
select throws_ok($$update public.players set first_name = E' ' where id = '25c00000-0000-0000-0000-000000000011'$$,
  '23514', null, 'WS comm: a first name of a math space is refused');
select throws_ok($$update public.players set last_name = E'\u000b\f' where id = '25c00000-0000-0000-0000-000000000011'$$,
  '23514', null, 'WS comm: a last name of a vertical tab and a form feed is refused');
select throws_ok($$update public.games set venue = E'　' where id = '25e00000-0000-0000-0000-000000000005'$$,
  '23514', null, 'WS comm: a venue of one ideographic space is refused');
select is(pg_temp.n_rows($$update public.games set venue = E'Field One' where id = '25e00000-0000-0000-0000-000000000005'$$), 1,
  'WS comm: a venue with an inner NBSP is accepted');
select throws_ok($$update public.leagues set name = E' 　' where id = '25a00000-0000-0000-0000-000000000001'$$,
  '22023', null, 'WS comm: a league name of an NBSP and an ideographic space is refused (leagues_settings_guard)');
select is(pg_temp.n_rows($$update public.leagues set name = E' Integrity One　' where id = '25a00000-0000-0000-0000-000000000001'$$), 1,
  'WS comm: a padded league name is accepted');
select is((select name from public.leagues where id = '25a00000-0000-0000-0000-000000000001'), E'Integrity One',
  'WS comm: and stored trimmed, the inner NBSP kept');
select throws_ok($$select public.update_my_profile(E'  ')$$,
  '22023', null, 'WS comm: update_my_profile refuses a name of an NBSP and a paragraph separator');
select lives_ok($$select public.update_my_profile(E' Ann﻿')$$, 'WS comm: update_my_profile takes a padded name');
select is((select display_name from public.profiles where id = '25000000-0000-0000-0000-000000000002'), 'Ann',
  'WS comm: stored trimmed');
select throws_ok($$update public.profiles set display_name = E'　' where id = '25000000-0000-0000-0000-000000000002'$$,
  '22023', null, 'WS comm: a direct display name update of an ideographic space is refused (profiles_display_name_guard)');
select is(pg_temp.n_rows($$update public.profiles set display_name = E' Bo ' where id = '25000000-0000-0000-0000-000000000002'$$), 1,
  'WS comm: a padded direct update is accepted');
select is((select display_name from public.profiles where id = '25000000-0000-0000-0000-000000000002'), 'Bo',
  'WS comm: and stored trimmed');
select throws_ok($$select public.create_league(E' ')$$,
  '22023', 'league name is required', 'WS comm: create_league refuses a name of one NBSP');

-- ============================================================
-- SEA: S1 current, S2 not.
-- ============================================================
select throws_ok($$update public.seasons set is_current = true where id = '25b00000-0000-0000-0000-000000000002'$$,
  '42501', 'a season''s current and archived flags change only through the RPCs; use set_current_season / archive_season',
  'SEA comm: is_current cannot be set directly (message pinned)');
select throws_ok($$update public.seasons set archived_at = now() where id = '25b00000-0000-0000-0000-000000000002'$$,
  '42501', null, 'SEA comm: nor archived_at');
select throws_ok($$insert into public.seasons (league_id, name, is_current) values ('25a00000-0000-0000-0000-000000000001', 'S9', true)$$,
  '42501', null, 'SEA comm: a season cannot be inserted current');
select throws_ok($$insert into public.seasons (league_id, name, archived_at) values ('25a00000-0000-0000-0000-000000000001', 'S9', now())$$,
  '42501', null, 'SEA comm: nor archived');
select lives_ok($$insert into public.seasons (league_id, name) values ('25a00000-0000-0000-0000-000000000001', 'S9')$$,
  'SEA comm: a plain new season (the app''s insert) is accepted');
select is(pg_temp.n_rows($$update public.seasons set name = 'S2 renamed', is_current = false where id = '25b00000-0000-0000-0000-000000000002'$$), 1,
  'SEA comm: other edits, with the flags unchanged, are accepted');

set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$update public.seasons set is_current = false where id = '25b00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'SEA ladmin: a league admin cannot clear is_current directly');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$update public.seasons set archived_at = now() where id = '25b00000-0000-0000-0000-000000000002'$$,
  '42501', null, 'SEA super: a super admin cannot archive directly');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.seasons set is_current = true where id = '25b00000-0000-0000-0000-000000000002'$$), 0,
  'SEA mgr: a manager''s update matches no row');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.seasons set is_current = true where id = '25b00000-0000-0000-0000-000000000002'$$), 0,
  'SEA other: another league''s member''s update matches no row');
select is(pg_temp.season(2), 'S2 renamed:false:false', 'SEA: S2 is neither current nor archived');

set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.set_current_season('25b00000-0000-0000-0000-000000000002')$$,
  'SEA comm: set_current_season still works');
select is(pg_temp.season(2) || ' ' || pg_temp.season(1), 'S2 renamed:true:false S1:false:false',
  'SEA: S2 is current and S1 is not');
set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.archive_season('25b00000-0000-0000-0000-000000000001', true)$$,
  'SEA ladmin: archive_season still works');
select is(pg_temp.season(1), 'S1:false:true', 'SEA: S1 is archived');

set local request.jwt.claims = '{"sub":"25000000-0000-0000-0000-000000000006","role":"authenticated"}';
select lives_ok($$select public.create_league(E' Fresh League　')$$,
  'SEA awayadm: create_league still inserts its current season (and takes a padded name)');
select is((select format('%s:%s', l.name, s.is_current::text) from public.leagues l join public.seasons s on s.league_id = l.id
            where l.created_by = '25000000-0000-0000-0000-000000000006'),
  'Fresh League:true', 'SEA awayadm: the new league is stored trimmed, with a current season');

reset role;
reset request.jwt.claims;
select is(pg_temp.n_rows($$update public.seasons set archived_at = null where id = '25b00000-0000-0000-0000-000000000001'$$), 1,
  'SEA postgres: SQL and the service role (no signed-in user) are not bound');

select * from finish();
rollback;
