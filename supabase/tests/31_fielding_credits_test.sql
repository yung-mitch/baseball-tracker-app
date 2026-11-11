-- ============================================================
-- Phase 5, Task 1: fielding credits on the scoring RPCs
-- (20261027000100_fielding_credits.sql, D-57).
--
--   FN    record_ball_in_play(..., p_rbi, p_expected_version, p_fielding
--         jsonb default null) and record_runner_event(p_game_id, p_kind,
--         p_advances, p_expected_version, p_fielding jsonb default null):
--         one overload each, invoker, search_path pinned, EXECUTE for
--         authenticated only; the private helpers likewise.
--   SHAPE "6-3 ground out", "E6 reach on error", "caught stealing 2-6" and
--         "advance_on_error E1" write the right credits, in order, to the
--         players holding those positions.
--   REF   22023 for a position outside 1-9 (or not a whole number), an
--         unknown credit, a bad error_type, a non-object element, an empty
--         position, more putouts than outs, an error play with no error
--         credit, and a non-array p_fielding; refused calls write nothing.
--   UNDO  "undo drops the credits" from v_fielding_stats; an error credit
--         makes a run unearned in v_pitching_stats.
--   CALL  p_fielding null (or left out) writes no credits, and that run is
--         earned; the fielders follow substitutions; every persona.
--   PIT   position 1 is the pitcher on the mound: after a pitching change
--         it is the reliever; after that change is undone, the starter again.
--
-- Personas (31000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 super   02 comm   03 ladmin   04 lview (L1 viewer)
--   05 mgr     T1 manager (T1 is home and scorer of every game)
--   06 adm     T1 team_admin
--   07 omgr    T2 manager (the other team)
--   08 other   L2 commissioner only
--
-- L1 31a...01, S1 31b...01 (current), L2 31a...02. Teams T1, T2 (31d...0N).
-- Players (31c...NN) P1-P15 in L1: P1-P6, P13-P15 on T1; P7-P12 on T2.
-- Lineups (every game):
--   T1: 1 P1 P, 2 P2 C, 3 P3 1B, 4 P4 2B, 5 P5 SS, 6 P6 3B (no outfield)
--   T2: 1 P7 P, 2 P8 C, 3 P9 1B, 4 P10 SS, 5 P11 2B, 6 P12 3B
-- Games (T1 home, T2 away, S1) 31e...0N: G1 SHAPE, REF, UNDO; G2 PER;
-- G3 CALL; G4 PIT. T2 bats first, so T1 fields in the top of each inning.
-- ============================================================

begin;
select plan(80);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('31000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('fielding-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 8) as n;
update public.profiles set is_super_admin = true where id = '31000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name) values
  ('31a00000-0000-0000-0000-000000000001', 'Fielding One'),
  ('31a00000-0000-0000-0000-000000000002', 'Fielding Two');
insert into public.seasons (id, league_id, name, is_current) values
  ('31b00000-0000-0000-0000-000000000001', '31a00000-0000-0000-0000-000000000001', 'S1', true);
insert into public.teams (id, league_id, name) values
  ('31d00000-0000-0000-0000-000000000001', '31a00000-0000-0000-0000-000000000001', 'T1'),
  ('31d00000-0000-0000-0000-000000000002', '31a00000-0000-0000-0000-000000000001', 'T2');

insert into public.league_memberships (league_id, user_id, role) values
  ('31a00000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000002', 'owner'),
  ('31a00000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000003', 'owner'),
  ('31a00000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000004', 'viewer'),
  ('31a00000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000008', 'owner');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('31d00000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000005', 'manager'),
  ('31d00000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000006', 'team_admin'),
  ('31d00000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000007', 'viewer')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;
-- 07 was the other team's staff, refused because their team was not the
-- scorer team. Since 20261104000100 any scorer scores any game of the league, so
-- they are a viewer here to keep the refused cells.

insert into public.players (id, league_id, first_name, last_name)
select format('31c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '31a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 15) as n;

insert into public.roster_entries (team_id, season_id, player_id)
select case when n between 7 and 12 then '31d00000-0000-0000-0000-000000000002'::uuid
            else '31d00000-0000-0000-0000-000000000001'::uuid end,
       '31b00000-0000-0000-0000-000000000001',
       format('31c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 15) as n;

-- Each game on its own day: a pitcher may pitch one game a day (D-51).
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select format('31e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '31a00000-0000-0000-0000-000000000001', '31b00000-0000-0000-0000-000000000001',
       '31d00000-0000-0000-0000-000000000001', '31d00000-0000-0000-0000-000000000002',
       '2026-02-01 18:00+00'::timestamptz + make_interval(days => n)
from generate_series(1, 4) as n;

create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('31c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g(p_n int) returns uuid language sql immutable as $$
  select format('31e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('31d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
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
-- This file's scoring scripts are written for a short batting order (the cycle wraps after the
-- named players), so the fillers leave the lineup again once the game has started: they only
-- satisfy start_game's check. The scoring engine reads the batting order from lineup_slots.
create function pg_temp.untopup() returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if old.status = 'scheduled' and new.status = 'in_progress' then
    delete from public.lineup_slots s using public.players p
     where s.game_id = new.id and s.player_id = p.id and p.first_name = 'Filler';
  end if;
  return null;
end;
$$;
create trigger zz_untopup after update of status on public.games
  for each row execute function pg_temp.untopup();

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select pg_temp.g(gs.g), pg_temp.t(x.t), x.o, pg_temp.p(x.p), x.pos
from (values (1), (2), (3), (4)) as gs(g)
cross join (values
  (1, 1, 1, 'P'), (1, 2, 2, 'C'), (1, 3, 3, '1B'), (1, 4, 4, '2B'), (1, 5, 5, 'SS'), (1, 6, 6, '3B'),
  (2, 1, 7, 'P'), (2, 2, 8, 'C'), (2, 3, 9, '1B'), (2, 4, 10, 'SS'), (2, 5, 11, '2B'), (2, 6, 12, '3B'))
  as x(t, o, p, pos);
select pg_temp.topup();

-- Credits: a putout or assist, and an error with its type.
create function pg_temp.f(p_pos int, p_credit text) returns jsonb language sql immutable as $$
  select jsonb_build_object('position', p_pos, 'credit', p_credit);
$$;
create function pg_temp.fe(p_pos int, p_type text) returns jsonb language sql immutable as $$
  select jsonb_build_object('position', p_pos, 'credit', 'error', 'error_type', p_type);
$$;
-- Advance rows: the batter out or safe; a runner safe or out.
create function pg_temp.bout(p_b int) returns jsonb language sql immutable as $$
  select jsonb_build_object('runner_id', pg_temp.p(p_b), 'from_base', 0, 'is_out', true, 'advance_reason', 'forced');
$$;
create function pg_temp.bsafe(p_b int, p_to int, p_reason text) returns jsonb language sql immutable as $$
  select jsonb_build_object('runner_id', pg_temp.p(p_b), 'from_base', 0, 'to_base', p_to, 'is_out', false,
                            'advance_reason', p_reason);
$$;
create function pg_temp.rsafe(p_r int, p_from int, p_to int, p_reason text) returns jsonb language sql immutable as $$
  select jsonb_build_object('runner_id', pg_temp.p(p_r), 'from_base', p_from, 'to_base', p_to, 'is_out', false,
                            'advance_reason', p_reason);
$$;
create function pg_temp.safe(p_r int, p_from int, p_to int) returns jsonb language sql immutable as $$
  select jsonb_build_object('runner_id', pg_temp.p(p_r), 'from_base', p_from, 'to_base', p_to, 'is_out', false);
$$;
create function pg_temp.out(p_r int, p_from int) returns jsonb language sql immutable as $$
  select jsonb_build_object('runner_id', pg_temp.p(p_r), 'from_base', p_from, 'to_base', null, 'is_out', true);
$$;
-- Calls, as the current caller.
create function pg_temp.bip(p_g int, p_result text, p_type text, p_adv jsonb, p_fielding jsonb)
returns jsonb language plpgsql as $$
begin
  return public.record_ball_in_play(pg_temp.g(p_g), p_result, p_type, null, null, null, null, p_adv, 0, null, p_fielding);
end;
$$;
create function pg_temp.rre(p_g int, p_kind text, p_adv jsonb, p_fielding jsonb) returns jsonb language plpgsql as $$
begin
  return public.record_runner_event(pg_temp.g(p_g), p_kind, p_adv, null, p_fielding);
end;
$$;
create function pg_temp.ibb(p_g int) returns jsonb language plpgsql as $$
begin
  return public.record_free_base(pg_temp.g(p_g), 'intentional_walk');
end;
$$;

-- Read as postgres, whatever the caller's RLS shows.
create function pg_temp.live(p_g int) returns int language sql security definer as $$
  select count(*)::int from public.game_events where game_id = pg_temp.g(p_g) and undone_at is null;
$$;
create function pg_temp.ncredits(p_g int) returns int language sql security definer as $$
  select count(*)::int from public.fielding_credits fc
    join public.plays pl on pl.id = fc.play_id
   where pl.game_id = pg_temp.g(p_g);
$$;
-- The latest live play's credits: "credit:position:player:sequence[:error_type]".
create function pg_temp.credits(p_g int) returns text language sql security definer as $$
  select coalesce(string_agg(format('%s:%s:%s:%s%s', fc.credit_type, fc.position, right(fc.player_id::text, 2),
                                    fc.sequence, coalesce(':' || fc.error_type, '')), ',' order by fc.sequence), '')
    from public.fielding_credits fc
   where fc.play_id = (select pl.id from public.plays pl
                         join public.game_events e on e.id = pl.event_id and e.undone_at is null
                        where pl.game_id = pg_temp.g(p_g)
                        order by e.seq desc limit 1);
$$;
-- A player's fielding line for a game, "po/a/e", or null when he has none.
create function pg_temp.fld(p_g int, p_p int) returns text language sql security definer as $$
  select format('%s/%s/%s', sum(s.po), sum(s.a), sum(s.e))
    from public.v_fielding_stats s
   where s.game_id = pg_temp.g(p_g) and s.player_id = pg_temp.p(p_p)
  having count(*) > 0;
$$;
create function pg_temp.pit(p_g int, p_p int) returns text language sql security definer as $$
  select format('r=%s er=%s', s.r, s.er) from public.v_pitching_stats s
   where s.game_id = pg_temp.g(p_g) and s.player_id = pg_temp.p(p_p);
$$;
create function pg_temp.keep(p_name text, p_value text) returns text language sql as $$
  select set_config('fc.' || p_name, p_value, true);
$$;
create function pg_temp.kept(p_name text) returns text language sql stable as $$
  select current_setting('fc.' || p_name);
$$;
grant execute on function pg_temp.p(int), pg_temp.g(int), pg_temp.t(int), pg_temp.f(int, text),
  pg_temp.fe(int, text), pg_temp.bout(int), pg_temp.bsafe(int, int, text), pg_temp.rsafe(int, int, int, text),
  pg_temp.safe(int, int, int), pg_temp.out(int, int), pg_temp.bip(int, text, text, jsonb, jsonb),
  pg_temp.rre(int, text, jsonb, jsonb), pg_temp.ibb(int), pg_temp.live(int), pg_temp.ncredits(int),
  pg_temp.credits(int), pg_temp.fld(int, int), pg_temp.pit(int, int), pg_temp.keep(text, text),
  pg_temp.kept(text)
  to authenticated;

-- ============================================================
-- FN (as postgres)
-- ============================================================
select ok(
  (select not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and p.pronargdefaults = 3
          and p.proargnames[9:11] = array['p_rbi', 'p_expected_version', 'p_fielding']
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
          and not has_function_privilege('public', p.oid, 'execute')
     from pg_proc p
    where p.oid = to_regprocedure(
      'public.record_ball_in_play(uuid, text, text, numeric, numeric, numeric, numeric, jsonb, int, bigint, jsonb)')),
  'FN: record_ball_in_play ends (p_rbi, p_expected_version, p_fielding default null), invoker, path pinned, authenticated only');
select is(
  (select count(*)::int from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'record_ball_in_play'),
  1, 'FN: record_ball_in_play has one overload');
select ok(
  (select not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and p.pronargdefaults = 2
          and p.proargnames = array['p_game_id', 'p_kind', 'p_advances', 'p_expected_version', 'p_fielding']
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
          and not has_function_privilege('public', p.oid, 'execute')
     from pg_proc p
    where p.oid = to_regprocedure('public.record_runner_event(uuid, text, jsonb, bigint, jsonb)')),
  'FN: record_runner_event(p_game_id, p_kind, p_advances, p_expected_version, p_fielding default null), invoker, path pinned, authenticated only');
select is(
  (select count(*)::int from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'record_runner_event'),
  1, 'FN: record_runner_event has one overload');
select is(
  (select count(*)::int from pg_proc p
    where p.oid in (to_regprocedure('private.fielder_at(uuid, uuid, text)'),
                    to_regprocedure('private.fielding_players(uuid, uuid, jsonb, int, boolean)'),
                    to_regprocedure('private.write_fielding(uuid, jsonb, uuid[])'))
      and not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
      and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('public', p.oid, 'execute')),
  3, 'FN: the three private helpers are invoker, path pinned, authenticated only');

-- ============================================================
-- SHAPE and REF on G1, as the scorer team's manager.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"31000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(1))$$, 'SHAPE: start G1');

select lives_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(7)),
                       jsonb_build_array(pg_temp.f(6, 'assist'), pg_temp.f(3, 'putout')))$$,
  'SHAPE: 6-3 ground out is recorded');
select is(pg_temp.credits(1), 'assist:SS:05:1,putout:1B:03:2',
  'SHAPE: "6-3 ground out" credits the SS (P5) an assist then the 1B (P3) a putout');

-- REF, with P8 at the plate: each refusal writes nothing.
select pg_temp.keep('live', pg_temp.live(1)::text);
select pg_temp.keep('n', pg_temp.ncredits(1)::text);
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)),
                       jsonb_build_array(pg_temp.f(0, 'putout')))$$,
  '22023', null, 'REF: position 0 is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)),
                       jsonb_build_array(pg_temp.f(10, 'putout')))$$,
  '22023', null, 'REF: position 10 is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)),
                       '[{"position":3.5,"credit":"putout"}]'::jsonb)$$,
  '22023', null, 'REF: a position that is not a whole number is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)),
                       '[{"position":"3","credit":"putout"}]'::jsonb)$$,
  '22023', null, 'REF: a position that is a string is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)),
                       '[{"credit":"putout"}]'::jsonb)$$,
  '22023', null, 'REF: a missing position is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)),
                       jsonb_build_array(pg_temp.f(3, 'catch')))$$,
  '22023', null, 'REF: an unknown credit is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)),
                       '[{"position":3}]'::jsonb)$$,
  '22023', null, 'REF: a missing credit is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)), '[3]'::jsonb)$$,
  '22023', null, 'REF: an element that is not an object is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)),
                       jsonb_build_array(pg_temp.f(3, 'putout') || '{"error_type":"throwing"}'::jsonb))$$,
  '22023', null, 'REF: an error_type on a putout is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'reached_on_error', 'ground', jsonb_build_array(pg_temp.bsafe(8, 1, 'error')),
                       jsonb_build_array(pg_temp.fe(6, 'bobble')))$$,
  '22023', null, 'REF: an unknown error_type is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'flyout', 'fly', jsonb_build_array(pg_temp.bout(8)),
                       jsonb_build_array(pg_temp.f(9, 'putout')))$$,
  '22023', null, 'REF: "empty position refused": nobody plays RF (9) for T1');
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)),
                       jsonb_build_array(pg_temp.f(6, 'putout'), pg_temp.f(3, 'putout')))$$,
  '22023', null, 'REF: two putouts on a one-out play is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'reached_on_error', 'ground', jsonb_build_array(pg_temp.bsafe(8, 1, 'error')),
                       jsonb_build_array(pg_temp.f(6, 'assist')))$$,
  '22023', null, 'REF: a reached-on-error play with no error credit is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'reached_on_error', 'ground', jsonb_build_array(pg_temp.bsafe(8, 1, 'error')), '[]'::jsonb)$$,
  '22023', null, 'REF: a reached-on-error play with an empty p_fielding is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'reached_on_error', 'ground', jsonb_build_array(pg_temp.bsafe(8, 1, 'error')),
                       pg_temp.fe(6, 'throwing'))$$,
  '22023', null, 'REF: a p_fielding object (not an array) is 22023');
select throws_ok(
  $$select pg_temp.bip(1, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)), '"6-3"'::jsonb)$$,
  '22023', null, 'REF: a p_fielding string is 22023');
select is(pg_temp.live(1), pg_temp.kept('live')::int, 'REF: the refused calls wrote no event');
select is(pg_temp.ncredits(1), pg_temp.kept('n')::int, 'REF: nor any credit');

select lives_ok(
  $$select pg_temp.bip(1, 'reached_on_error', 'ground', jsonb_build_array(pg_temp.bsafe(8, 1, 'error')),
                       jsonb_build_array(pg_temp.fe(6, 'throwing')))$$,
  'SHAPE: E6 reach on error is recorded');
select is(pg_temp.credits(1), 'error:SS:05:1:throwing',
  'SHAPE: "E6 reach on error" credits the SS (P5) one throwing error');

-- Runner events: P8 on first, one out.
select throws_ok(
  $$select pg_temp.rre(1, 'caught_stealing', jsonb_build_array(pg_temp.out(8, 1)),
                       jsonb_build_array(pg_temp.f(2, 'putout'), pg_temp.f(6, 'putout')))$$,
  '22023', null, 'REF: two putouts on a caught stealing is 22023');
select throws_ok(
  $$select pg_temp.rre(1, 'caught_stealing', jsonb_build_array(pg_temp.out(8, 1)), '{}'::jsonb)$$,
  '22023', null, 'REF: a non-array p_fielding on a runner event is 22023');
select throws_ok(
  $$select pg_temp.rre(1, 'caught_stealing', jsonb_build_array(pg_temp.out(8, 1)),
                       jsonb_build_array(pg_temp.f(2, 'assist'), pg_temp.f(8, 'putout')))$$,
  '22023', null, 'REF: a runner event credit to an empty position (CF) is 22023');
select lives_ok(
  $$select pg_temp.rre(1, 'caught_stealing', jsonb_build_array(pg_temp.out(8, 1)),
                       jsonb_build_array(pg_temp.f(2, 'assist'), pg_temp.f(6, 'putout')))$$,
  'SHAPE: caught stealing 2-6 is recorded');
select is(pg_temp.credits(1), 'assist:C:02:1,putout:SS:05:2',
  'SHAPE: "caught stealing 2-6" credits the catcher (P2) an assist and the SS (P5) a putout');

-- P9 walks, then takes second on the pitcher's error.
select lives_ok($$select pg_temp.ibb(1)$$, 'SHAPE: P9 walks');
select throws_ok(
  $$select pg_temp.rre(1, 'advance_on_error', jsonb_build_array(pg_temp.safe(9, 1, 2)),
                       jsonb_build_array(pg_temp.f(1, 'assist')))$$,
  '22023', null, 'REF: an advance on error with no error credit is 22023');
select lives_ok(
  $$select pg_temp.rre(1, 'advance_on_error', jsonb_build_array(pg_temp.safe(9, 1, 2)),
                       jsonb_build_array(pg_temp.fe(1, 'throwing')))$$,
  'SHAPE: advance_on_error E1 is recorded');
select is(pg_temp.credits(1), 'error:P:01:1:throwing',
  'SHAPE: "advance_on_error E1" credits the pitcher on the mound (P1) one error');
select is(pg_temp.fld(1, 1), '0/0/1', 'UNDO: before undo, P1 has an error in v_fielding_stats');
select is(pg_temp.fld(1, 5), '1/1/1', 'UNDO: the SS has a putout, an assist and an error');

-- ============================================================
-- UNDO and the earned-run rule on G1.
-- ============================================================
select lives_ok($$select public.undo_last(pg_temp.g(1))$$, 'UNDO: undo the advance on error');
select is(pg_temp.fld(1, 1), null, 'UNDO: "undo drops the credits": P1 no longer shows the error');
select is(pg_temp.fld(1, 5), '1/1/1', 'UNDO: the SS''s earlier credits stay');

-- P9 back on first, two out. P10 singles him home on a throwing error by
-- the second baseman: the play is a hit, every reason is "hit", only the
-- error credit makes the run unearned.
select lives_ok(
  $$select pg_temp.bip(1, 'single', 'line',
                       jsonb_build_array(pg_temp.bsafe(10, 1, 'hit'), pg_temp.rsafe(9, 1, 4, 'hit')),
                       jsonb_build_array(pg_temp.fe(4, 'throwing')))$$,
  'UNDO: a single with an E4 scores P9');
select is(pg_temp.credits(1), 'error:2B:04:1:throwing', 'UNDO: the E4 is credited to the 2B (P4)');
select is(pg_temp.pit(1, 1), 'r=1 er=0', 'UNDO: the error credit makes the run unearned for P1');

-- ============================================================
-- PER on G2: who may send credits.
-- ============================================================
select lives_ok($$select public.start_game(pg_temp.g(2))$$, 'PER mgr: start G2');
select pg_temp.keep('live2', pg_temp.live(2)::text);
set local request.jwt.claims = '{"sub":"31000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(
  $$select pg_temp.bip(2, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(7)),
                       jsonb_build_array(pg_temp.f(6, 'assist'), pg_temp.f(3, 'putout')))$$,
  'P0002', null, 'PER lview: a viewer is refused');
set local request.jwt.claims = '{"sub":"31000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok(
  $$select pg_temp.bip(2, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(7)),
                       jsonb_build_array(pg_temp.f(6, 'assist'), pg_temp.f(3, 'putout')))$$,
  'P0002', null, 'PER omgr: a viewer (was the other team''s manager) is refused');
set local request.jwt.claims = '{"sub":"31000000-0000-0000-0000-000000000008","role":"authenticated"}';
select throws_ok(
  $$select pg_temp.bip(2, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(7)),
                       jsonb_build_array(pg_temp.f(6, 'assist'), pg_temp.f(3, 'putout')))$$,
  'P0002', null, 'PER other: another league''s commissioner is refused');
select is(pg_temp.live(2), pg_temp.kept('live2')::int, 'PER: the refused calls wrote no event');
select is(pg_temp.ncredits(2), 0, 'PER: nor any credit');

set local request.jwt.claims = '{"sub":"31000000-0000-0000-0000-000000000006","role":"authenticated"}';
select lives_ok(
  $$select pg_temp.bip(2, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(7)),
                       jsonb_build_array(pg_temp.f(6, 'assist'), pg_temp.f(3, 'putout')))$$,
  'PER adm: the scorer team''s team admin sends credits');
select is(pg_temp.credits(2), 'assist:SS:05:1,putout:1B:03:2', 'PER adm: written');
set local request.jwt.claims = '{"sub":"31000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select pg_temp.bip(2, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(8)),
                       jsonb_build_array(pg_temp.f(4, 'assist'), pg_temp.f(3, 'putout')))$$,
  'PER comm: the commissioner sends credits');
select is(pg_temp.credits(2), 'assist:2B:04:1,putout:1B:03:2', 'PER comm: written');
set local request.jwt.claims = '{"sub":"31000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok(
  $$select pg_temp.bip(2, 'popout', 'popup', jsonb_build_array(pg_temp.bout(9)),
                       jsonb_build_array(pg_temp.f(5, 'putout')))$$,
  'PER ladmin: the league admin sends credits (third out)');
select is(pg_temp.credits(2), 'putout:3B:06:1', 'PER ladmin: written');

-- Bottom of the 1st: T2 fields, so the positions are T2's players.
set local request.jwt.claims = '{"sub":"31000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok(
  $$select pg_temp.bip(2, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(1)),
                       jsonb_build_array(pg_temp.f(6, 'assist'), pg_temp.f(3, 'putout')))$$,
  'PER mgr: the scorer team''s manager sends credits');
select is(pg_temp.credits(2), 'assist:SS:10:1,putout:1B:09:2',
  'PER mgr: in the bottom half the fielders are T2''s SS (P10) and 1B (P9)');
set local request.jwt.claims = '{"sub":"31000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select pg_temp.bip(2, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(2)),
                       jsonb_build_array(pg_temp.f(1, 'assist'), pg_temp.f(3, 'putout')))$$,
  'PER super: the super admin sends credits');
select is(pg_temp.credits(2), 'assist:P:07:1,putout:1B:09:2', 'PER super: 1-3, T2''s pitcher P7');

-- ============================================================
-- CALL on G3: no p_fielding, and substitutions.
-- ============================================================
set local request.jwt.claims = '{"sub":"31000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(3)); select pg_temp.ibb(3)$$, 'CALL: start G3; P7 walks');
select lives_ok(
  $$select public.record_ball_in_play(pg_temp.g(3), 'single', 'line', null, null, null, null,
      jsonb_build_array(pg_temp.bsafe(8, 1, 'hit'), pg_temp.rsafe(7, 1, 4, 'hit')), 1)$$,
  'CALL: a single scoring P7, p_fielding left out (the Phase 4 call)');
select lives_ok(
  $$select pg_temp.bip(3, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(9)), null)$$,
  'CALL: a ground out with p_fielding null');
select lives_ok(
  $$select public.record_runner_event(pg_temp.g(3), 'stolen_base', jsonb_build_array(pg_temp.safe(8, 1, 2)))$$,
  'CALL: a stolen base with p_fielding left out');
select is(pg_temp.ncredits(3), 0, 'CALL: p_fielding null keeps the Phase 4 behaviour: no credits');
select is(pg_temp.pit(3, 1), 'r=1 er=1', 'CALL: with no error credit the run is earned');

-- P13 replaces the SS (P5): no new position, so he plays short.
select lives_ok(
  $$select public.substitute(pg_temp.g(3), pg_temp.t(1), pg_temp.p(5), pg_temp.p(13), 'defensive')$$,
  'CALL: P13 replaces P5 at short');
select lives_ok(
  $$select pg_temp.bip(3, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(10)),
                       jsonb_build_array(pg_temp.f(6, 'assist'), pg_temp.f(3, 'putout')))$$,
  'CALL: 6-3 after the substitution');
select is(pg_temp.credits(3), 'assist:SS:13:1,putout:1B:03:2', 'CALL: the SS credit goes to P13, not P5');
-- P14 replaces the 3B (P6) and plays left field: third base is now empty.
select lives_ok(
  $$select public.substitute(pg_temp.g(3), pg_temp.t(1), pg_temp.p(6), pg_temp.p(14), 'defensive', 'LF')$$,
  'CALL: P14 replaces P6 and plays LF');
select throws_ok(
  $$select pg_temp.bip(3, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(11)),
                       jsonb_build_array(pg_temp.f(5, 'assist'), pg_temp.f(3, 'putout')))$$,
  '22023', null, 'CALL: nobody plays 3B now, so a 5-3 is refused');
select lives_ok(
  $$select pg_temp.bip(3, 'flyout', 'fly', jsonb_build_array(pg_temp.bout(11)),
                       jsonb_build_array(pg_temp.f(7, 'putout')))$$,
  'CALL: F7 is recorded');
select is(pg_temp.credits(3), 'putout:LF:14:1', 'CALL: the LF putout goes to P14');

-- ============================================================
-- PIT on G4: position 1 after a pitching change and its undo.
-- ============================================================
select lives_ok(
  $$select public.start_game(pg_temp.g(4));
    select public.substitute(pg_temp.g(4), pg_temp.t(1), pg_temp.p(1), pg_temp.p(15), 'pitching_change')$$,
  'PIT: start G4; P15 relieves P1');
select lives_ok(
  $$select pg_temp.bip(4, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(7)),
                       jsonb_build_array(pg_temp.f(1, 'assist'), pg_temp.f(3, 'putout')))$$,
  'PIT: a 1-3 ground out');
select is(pg_temp.credits(4), 'assist:P:15:1,putout:1B:03:2', 'PIT: position 1 is the reliever, P15');
select lives_ok($$select public.undo_last(pg_temp.g(4)); select public.undo_last(pg_temp.g(4))$$,
  'PIT: undo the ground out, then the pitching change');
select lives_ok(
  $$select pg_temp.bip(4, 'groundout', 'ground', jsonb_build_array(pg_temp.bout(7)),
                       jsonb_build_array(pg_temp.f(1, 'assist'), pg_temp.f(3, 'putout')))$$,
  'PIT: the same 1-3 ground out');
select is(pg_temp.credits(4), 'assist:P:01:1,putout:1B:03:2', 'PIT: after the undo, position 1 is the starter, P1');

select * from finish();
rollback;
