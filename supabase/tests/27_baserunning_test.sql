-- ============================================================
-- Phase 4, Task 3: baserunning events, sac fly, earned runs and stats
-- (20261026000300_baserunning_events.sql).
--
--   FN    record_runner_event(uuid, text, jsonb, bigint default null): one
--         overload, security invoker, search_path pinned, EXECUTE for
--         authenticated only; the play_type and advance_reason CHECKs take
--         the new values.
--   PER   Every persona on a stolen base: super admin, commissioner, league
--         admin, the scorer team's manager and team admin record it; the
--         other team's manager, a viewer and another league's member get
--         P0002 and nothing is written.
--   VER   A stale version is 40001 and writes nothing; the current one
--         records and returns the new version.
--   KIND  For every kind, a valid event and refused ones (22023): shapes, a
--         runner not on his base, listed twice, backwards, onto an occupied
--         base, out rows on safe-only kinds, two rows or a safe row on a
--         caught stealing or pickoff, a balk that leaves a runner behind or
--         moves one two bases. The written event, play and advances; runs
--         on a wild pitch in the linescore and the score; a baserunning
--         event is undone alone; 55000 on a game not in progress.
--   CS3   "caught stealing for the third out, then undo".
--   SF    Sac fly classification in record_ball_in_play.
--   ER    Passed-ball and error-advance runs are unearned; a wild-pitch run
--         is earned.
--   STAT  sb and cs for runners (a pinch runner with no plate appearance
--         gets a row with pa = 0); wp and bk for the pitcher on the mound.
--   LIN   save_lineup refuses a malformed p_expected_slots element with
--         22023, not 40001.
--   RUN   "undo of a run-scoring runner event": a wild pitch scores a run;
--         undo puts the runner back on third and the score, linescore and
--         state back exactly as before.
--   OUT3  "third out on the bases with no at-bat": between batters (no
--         pitch thrown to the next one) a caught stealing ends the half;
--         no plate appearance is opened or closed for the batter due up,
--         inning_end is written; undo restores the state exactly.
--
-- Personas (27000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 super   02 comm   03 ladmin   04 lview (L1 viewer)
--   05 mgr     T1 manager (T1 is home and scorer of every game)
--   06 adm     T1 team_admin
--   07 omgr    T2 manager (the other team)
--   08 other   L2 commissioner only
--
-- L1 (27a...01), S1 27b...01 (current). Teams T1, T2 (27d...0N). L2 27a...02.
-- Players (27c...NN) P1-P12 in L1: P1-P6 on T1, P7-P12 on T2 in S1.
-- Games (T1 home, T2 away, S1), 27e...0N, all scheduled at first.
--   G1-G4, G6 lineups T1: 1 P1 P, 2 P2 C, 3 P3 1B, 4 P4 SS;
--                     T2: 1 P7 P, 2 P8 C, 3 P9 1B, 4 P10 SS.
--   G1 PER, VER   G2 KIND, ER, STAT   G3 CS3   G4 SF   G6 RUN, OUT3
--   G5 lineups T1 only (1 P1 P, 2 P2 C, 3 P3 1B), never started: 55000, LIN.
-- T2 bats first (top), so T1's P1 is the pitcher on the mound for every event.
-- ============================================================

begin;
select plan(136);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('27000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('baserun-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 8) as n;
update public.profiles set is_super_admin = true where id = '27000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name) values
  ('27a00000-0000-0000-0000-000000000001', 'Baserun One'),
  ('27a00000-0000-0000-0000-000000000002', 'Baserun Two');
insert into public.seasons (id, league_id, name, is_current) values
  ('27b00000-0000-0000-0000-000000000001', '27a00000-0000-0000-0000-000000000001', 'S1', true);
insert into public.teams (id, league_id, name) values
  ('27d00000-0000-0000-0000-000000000001', '27a00000-0000-0000-0000-000000000001', 'T1'),
  ('27d00000-0000-0000-0000-000000000002', '27a00000-0000-0000-0000-000000000001', 'T2');

insert into public.league_memberships (league_id, user_id, role) values
  ('27a00000-0000-0000-0000-000000000001', '27000000-0000-0000-0000-000000000002', 'owner'),
  ('27a00000-0000-0000-0000-000000000001', '27000000-0000-0000-0000-000000000003', 'owner'),
  ('27a00000-0000-0000-0000-000000000001', '27000000-0000-0000-0000-000000000004', 'viewer'),
  ('27a00000-0000-0000-0000-000000000002', '27000000-0000-0000-0000-000000000008', 'owner');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('27d00000-0000-0000-0000-000000000001', '27000000-0000-0000-0000-000000000005', 'manager'),
  ('27d00000-0000-0000-0000-000000000001', '27000000-0000-0000-0000-000000000006', 'team_admin'),
  ('27d00000-0000-0000-0000-000000000002', '27000000-0000-0000-0000-000000000007', 'viewer')) v(tm, u, r)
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
select format('27c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '27a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 12) as n;

insert into public.roster_entries (team_id, season_id, player_id)
select case when n <= 6 then '27d00000-0000-0000-0000-000000000001'::uuid
            else '27d00000-0000-0000-0000-000000000002'::uuid end,
       '27b00000-0000-0000-0000-000000000001',
       format('27c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 12) as n;

-- Each game on its own day: a pitcher may pitch one game a day (D-51).
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select format('27e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '27a00000-0000-0000-0000-000000000001', '27b00000-0000-0000-0000-000000000001',
       '27d00000-0000-0000-0000-000000000001', '27d00000-0000-0000-0000-000000000002',
       '2026-01-01 18:00+00'::timestamptz + make_interval(days => n)
from generate_series(1, 6) as n;

-- A player's id: P<n>; a game's: G<n>; a team's: T<n>.
create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('27c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g(p_n int) returns uuid language sql immutable as $$
  select format('27e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('27d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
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
select pg_temp.g(x.g), pg_temp.t(x.t), x.o, pg_temp.p(x.p), x.pos
from (values (1), (2), (3), (4), (6)) as gs(g)
cross join lateral (values
  (gs.g, 1, 1, 1, 'P'), (gs.g, 1, 2, 2, 'C'), (gs.g, 1, 3, 3, '1B'), (gs.g, 1, 4, 4, 'SS'),
  (gs.g, 2, 1, 7, 'P'), (gs.g, 2, 2, 8, 'C'), (gs.g, 2, 3, 9, '1B'), (gs.g, 2, 4, 10, 'SS')) as x(g, t, o, p, pos)
union all
select pg_temp.g(5), pg_temp.t(1), x.o, pg_temp.p(x.p), x.pos
from (values (1, 1, 'P'), (2, 2, 'C'), (3, 3, '1B')) as x(o, p, pos);
select pg_temp.topup();

-- Advance rows: a safe move, and a runner put out.
create function pg_temp.safe(p_r int, p_from int, p_to int) returns jsonb language sql immutable as $$
  select jsonb_build_object('runner_id', pg_temp.p(p_r), 'from_base', p_from, 'to_base', p_to, 'is_out', false);
$$;
create function pg_temp.out(p_r int, p_from int) returns jsonb language sql immutable as $$
  select jsonb_build_object('runner_id', pg_temp.p(p_r), 'from_base', p_from, 'to_base', null, 'is_out', true);
$$;
-- Calls, as the current caller.
create function pg_temp.rre(p_g int, p_kind text, p_adv jsonb) returns jsonb language plpgsql as $$
begin
  return public.record_runner_event(pg_temp.g(p_g), p_kind, p_adv);
end;
$$;
create function pg_temp.ibb(p_g int) returns jsonb language plpgsql as $$
begin
  return public.record_free_base(pg_temp.g(p_g), 'intentional_walk');
end;
$$;
create function pg_temp.k(p_g int) returns jsonb language plpgsql as $$
begin
  perform public.record_pitch(pg_temp.g(p_g), 'called_strike');
  perform public.record_pitch(pg_temp.g(p_g), 'called_strike');
  return public.record_pitch(pg_temp.g(p_g), 'called_strike');
end;
$$;
-- The runners in a state, as "first,second,third" player numbers ("-" for empty).
create function pg_temp.bases(p_s jsonb) returns text language sql immutable as $$
  select concat_ws(',',
    coalesce(right(p_s -> 'runners' ->> 'first', 2), '-'),
    coalesce(right(p_s -> 'runners' ->> 'second', 2), '-'),
    coalesce(right(p_s -> 'runners' ->> 'third', 2), '-'));
$$;

-- Read as postgres, whatever the caller's RLS shows.
create function pg_temp.v(p_g int) returns bigint language sql security definer as $$
  select state_version from public.games where id = pg_temp.g(p_g);
$$;
create function pg_temp.live(p_g int) returns int language sql security definer as $$
  select count(*)::int from public.game_events where game_id = pg_temp.g(p_g) and undone_at is null;
$$;
-- The latest live play: "play_type/pa is null/outs/event_type/inning half".
create function pg_temp.last_play(p_g int) returns text language sql security definer as $$
  select format('%s/%s/%s/%s/%s %s', pl.play_type, pl.plate_appearance_id is null, pl.outs_recorded,
                e.event_type, hi.inning_number, hi.half)
    from public.plays pl
    join public.game_events e on e.id = pl.event_id and e.undone_at is null
    join public.half_innings hi on hi.id = e.half_inning_id
   where pl.game_id = pg_temp.g(p_g)
   order by e.seq desc limit 1;
$$;
-- Its advances: "runner:from>to|out:out_number:reason", lead runner first.
create function pg_temp.last_adv(p_g int) returns text language sql security definer as $$
  select string_agg(format('%s:%s>%s:%s:%s', right(ra.runner_id::text, 2), ra.from_base,
                           coalesce(ra.to_base::text, 'out'), coalesce(ra.out_number::text, '-'),
                           ra.advance_reason), ',' order by ra.from_base desc)
    from public.runner_advances ra
   where ra.play_id = (select pl.id from public.plays pl
                         join public.game_events e on e.id = pl.event_id and e.undone_at is null
                        where pl.game_id = pg_temp.g(p_g)
                        order by e.seq desc limit 1);
$$;
-- A player's latest plate appearance: "result/its result event's type".
create function pg_temp.pa_of(p_g int, p_p int) returns text language sql security definer as $$
  select format('%s/%s', pa.result, re.event_type)
    from public.plate_appearances pa
    left join public.game_events re on re.id = pa.result_event_id
   where pa.game_id = pg_temp.g(p_g) and pa.batter_id = pg_temp.p(p_p)
   order by pa.pa_number_in_game desc limit 1;
$$;
create function pg_temp.bat(p_g int, p_p int) returns jsonb language sql security definer as $$
  select to_jsonb(b) from public.v_batting_stats b where b.game_id = pg_temp.g(p_g) and b.player_id = pg_temp.p(p_p);
$$;
create function pg_temp.pit(p_g int, p_p int) returns jsonb language sql security definer as $$
  select to_jsonb(s) from public.v_pitching_stats s where s.game_id = pg_temp.g(p_g) and s.player_id = pg_temp.p(p_p);
$$;
create function pg_temp.lineup(p_g int, p_t int) returns text language sql security definer as $$
  select coalesce(string_agg(format('%s:%s:%s', s.batting_order, right(s.player_id::text, 2), s.fielding_position),
                             ',' order by s.batting_order), '')
    from public.lineup_slots s join public.players pl on pl.id = s.player_id
   where s.game_id = pg_temp.g(p_g) and s.team_id = pg_temp.t(p_t) and pl.first_name <> 'Filler';  -- not the start_game fillers (D-122)
$$;
-- Remember a value for the rest of the transaction.
create function pg_temp.keep(p_name text, p_value text) returns text language sql as $$
  select set_config('br.' || p_name, p_value, true);
$$;
create function pg_temp.kept(p_name text) returns text language sql stable as $$
  select current_setting('br.' || p_name);
$$;
grant execute on function pg_temp.p(int), pg_temp.g(int), pg_temp.t(int), pg_temp.safe(int, int, int),
  pg_temp.out(int, int), pg_temp.rre(int, text, jsonb), pg_temp.ibb(int), pg_temp.k(int), pg_temp.bases(jsonb),
  pg_temp.v(int), pg_temp.live(int), pg_temp.last_play(int), pg_temp.last_adv(int), pg_temp.pa_of(int, int),
  pg_temp.bat(int, int), pg_temp.pit(int, int), pg_temp.lineup(int, int), pg_temp.keep(text, text),
  pg_temp.kept(text)
  to authenticated;

-- ============================================================
-- FN (as postgres)
-- ============================================================
select ok(
  (select not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and p.pronargdefaults = 2
          and p.proargnames = array['p_game_id', 'p_kind', 'p_advances', 'p_expected_version', 'p_fielding']
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
          and not has_function_privilege('public', p.oid, 'execute')
     from pg_proc p
    where p.oid = to_regprocedure('public.record_runner_event(uuid, text, jsonb, bigint, jsonb)')),
  'FN: record_runner_event(p_game_id, p_kind, p_advances, p_expected_version default null, p_fielding default null since 20261027000100), invoker, path pinned, authenticated only');
select is(
  (select count(*)::int from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'record_runner_event'),
  1, 'FN: record_runner_event has one overload');
select ok(
  (select pg_get_constraintdef(c.oid) like '%''advance_on_error''%'
     from pg_constraint c where c.conname = 'plays_play_type_check'),
  'FN: plays.play_type allows advance_on_error');
select ok(
  (select pg_get_constraintdef(c.oid) like '%''caught_stealing''%' and pg_get_constraintdef(c.oid) like '%''pickoff''%'
     from pg_constraint c where c.conname = 'runner_advances_advance_reason_check'),
  'FN: runner_advances.advance_reason allows caught_stealing and pickoff');

-- ============================================================
-- PER on G1: P7 walks, then each persona moves him on.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(1))$$, 'PER mgr: start G1');
select is(pg_temp.bases(pg_temp.ibb(1)), '07,-,-', 'PER mgr: P7 walks to first');

set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(pg_temp.bases(pg_temp.rre(1, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 1, 2)))), '-,07,-',
  'PER super: the super admin records a stolen base');
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(pg_temp.bases(pg_temp.rre(1, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 2, 3)))), '-,-,07',
  'PER comm: the commissioner records a stolen base');
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.rre(1, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 3, 4))) -> 'score',
  jsonb_build_object('home', 0, 'away', 1), 'PER ladmin: the league admin records a steal of home, and it scores');
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(pg_temp.bases(pg_temp.ibb(1)), '08,-,-', 'PER mgr: P8 walks to first');
select is(pg_temp.bases(pg_temp.rre(1, 'stolen_base', jsonb_build_array(pg_temp.safe(8, 1, 2)))), '-,08,-',
  'PER mgr: the scorer team''s manager records a stolen base');
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is(pg_temp.bases(pg_temp.rre(1, 'stolen_base', jsonb_build_array(pg_temp.safe(8, 2, 3)))), '-,-,08',
  'PER adm: the scorer team''s team admin records a stolen base');

select pg_temp.keep('live', pg_temp.live(1)::text);
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select pg_temp.rre(1, 'stolen_base', jsonb_build_array(pg_temp.safe(8, 3, 4)))$$,
  'P0002', null, 'PER omgr: a viewer (was the other team''s manager) gets P0002');
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select pg_temp.rre(1, 'stolen_base', jsonb_build_array(pg_temp.safe(8, 3, 4)))$$,
  'P0002', null, 'PER lview: a viewer gets P0002');
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000008","role":"authenticated"}';
select throws_ok($$select pg_temp.rre(1, 'stolen_base', jsonb_build_array(pg_temp.safe(8, 3, 4)))$$,
  'P0002', null, 'PER other: another league''s commissioner gets P0002');
select is(pg_temp.live(1), pg_temp.kept('live')::int, 'PER: the refused calls wrote no event');

-- ============================================================
-- VER on G1
-- ============================================================
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000006","role":"authenticated"}';
select pg_temp.keep('old', pg_temp.v(1)::text);
select throws_ok(
  $$select public.record_runner_event(pg_temp.g(1), 'wild_pitch', jsonb_build_array(pg_temp.safe(8, 3, 4)),
      pg_temp.kept('old')::bigint - 1)$$,
  '40001', null, 'VER adm: a runner event at a stale version is refused');
select is(pg_temp.live(1), pg_temp.kept('live')::int, 'VER: the stale call wrote no event');
select is(pg_temp.v(1), pg_temp.kept('old')::bigint, 'VER: nor moved the version');
select is(
  (public.record_runner_event(pg_temp.g(1), 'wild_pitch', jsonb_build_array(pg_temp.safe(8, 3, 4)),
     pg_temp.kept('old')::bigint) ->> 'version')::bigint,
  pg_temp.v(1), 'VER adm: at the current version it is recorded and returns the new version');
select ok(pg_temp.v(1) > pg_temp.kept('old')::bigint, 'VER: the event bumped the version');

-- ============================================================
-- KIND on G2, as the scorer team's manager.
-- ============================================================
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select pg_temp.rre(5, 'stolen_base', jsonb_build_array(pg_temp.safe(1, 1, 2)))$$,
  '55000', null, 'KIND: a game that is not in progress is 55000');
select lives_ok($$select public.start_game(pg_temp.g(2))$$, 'KIND: start G2');

-- Arguments.
select throws_ok($$select pg_temp.rre(2, 'steal', jsonb_build_array(pg_temp.safe(7, 1, 2)))$$,
  '22023', null, 'KIND: an unknown kind is 22023');
select throws_ok($$select pg_temp.rre(2, null, jsonb_build_array(pg_temp.safe(7, 1, 2)))$$,
  '22023', null, 'KIND: a null kind is 22023');
select throws_ok($$select pg_temp.rre(2, 'stolen_base', pg_temp.safe(7, 1, 2))$$,
  '22023', null, 'KIND: p_advances that is not an array is 22023');
select throws_ok($$select pg_temp.rre(2, 'stolen_base', '[]'::jsonb)$$,
  '22023', null, 'KIND: a stolen base with no rows is 22023');
select throws_ok($$select pg_temp.rre(2, 'balk', '[]'::jsonb)$$,
  '22023', null, 'KIND: a balk with the bases empty is 22023');
select throws_ok($$select pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 1, 2)))$$,
  '22023', null, 'KIND: a runner who is not on base is 22023');

select is(pg_temp.bases(pg_temp.ibb(2)), '07,-,-', 'KIND: P7 walks to first');

-- Shapes.
select throws_ok($$select pg_temp.rre(2, 'stolen_base', '["x"]'::jsonb)$$,
  '22023', null, 'KIND: a row that is not an object is 22023');
select throws_ok(
  $$select pg_temp.rre(2, 'stolen_base', '[{"runner_id":"nope","from_base":1,"to_base":2,"is_out":false}]'::jsonb)$$,
  '22023', null, 'KIND: a runner_id that is not a uuid is 22023');
select throws_ok($$select pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 0, 2)))$$,
  '22023', null, 'KIND: from_base 0 (the batter) is 22023');
select throws_ok($$select pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 1, 1)))$$,
  '22023', null, 'KIND: to_base 1 is 22023');
select throws_ok(
  $$select pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 1, 2) || '{"from_base":"1"}'::jsonb))$$,
  '22023', null, 'KIND: a from_base that is not a number is 22023');
select throws_ok(
  $$select pg_temp.rre(2, 'caught_stealing', jsonb_build_array(pg_temp.out(7, 1) || '{"to_base":2}'::jsonb))$$,
  '22023', null, 'KIND: an out row with a to_base is 22023');
select throws_ok(
  $$select pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 1, 2) - 'to_base'))$$,
  '22023', null, 'KIND: a safe row with no to_base is 22023');

-- stolen_base
select is(pg_temp.bases(pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 1, 2)))), '-,07,-',
  'KIND stolen_base: P7 steals second');
select is(pg_temp.last_play(2), 'stolen_base/t/0/baserunning/1 top',
  'KIND: one stolen_base play with no plate appearance, on a baserunning event in the current half');
select is(pg_temp.last_adv(2), '07:1>2:-:steal', 'KIND: its advance has the reason steal');
select throws_ok($$select pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 2, 1)))$$,
  '22023', null, 'KIND stolen_base: a backward move is 22023');
select throws_ok($$select pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.out(7, 2)))$$,
  '22023', null, 'KIND stolen_base: an out row is 22023');
select throws_ok($$select pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 1, 3)))$$,
  '22023', null, 'KIND stolen_base: a runner not on his from_base is 22023');
select throws_ok(
  $$select pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 2, 3), pg_temp.safe(7, 2, 4)))$$,
  '22023', null, 'KIND stolen_base: a runner listed twice is 22023');

select is(pg_temp.bases(pg_temp.ibb(2)), '08,07,-', 'KIND: P8 walks to first; P7 stays on second');
select throws_ok($$select pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(8, 1, 2)))$$,
  '22023', null, 'KIND stolen_base: a steal of an occupied base (a runner who stays) is 22023');
select is(pg_temp.bases(pg_temp.rre(2, 'stolen_base',
            jsonb_build_array(pg_temp.safe(7, 2, 3), pg_temp.safe(8, 1, 2)))), '-,08,07',
  'KIND stolen_base: a double steal');
select pg_temp.keep('live', pg_temp.live(2)::text);
select is(pg_temp.bases(public.undo_last(pg_temp.g(2))), '08,07,-',
  'KIND undo: a baserunning event is undone alone, runners back');
select is(pg_temp.live(2), pg_temp.kept('live')::int - 1, 'KIND undo: exactly one event was undone');
select is(pg_temp.bases(pg_temp.rre(2, 'stolen_base',
            jsonb_build_array(pg_temp.safe(7, 2, 3), pg_temp.safe(8, 1, 2)))), '-,08,07',
  'KIND stolen_base: the double steal again');

-- wild_pitch
select throws_ok(
  $$select pg_temp.rre(2, 'wild_pitch', jsonb_build_array(pg_temp.safe(7, 3, 4), pg_temp.out(8, 2)))$$,
  '22023', null, 'KIND wild_pitch: an out row is 22023');
select pg_temp.keep('s', pg_temp.rre(2, 'wild_pitch',
  jsonb_build_array(pg_temp.safe(7, 3, 4), pg_temp.safe(8, 2, 3)))::text);
select is(pg_temp.bases(pg_temp.kept('s')::jsonb), '-,-,08', 'KIND wild_pitch: P7 scores, P8 to third');
select is(pg_temp.kept('s')::jsonb -> 'score', jsonb_build_object('home', 0, 'away', 1),
  'KIND wild_pitch: the run is in get_game_state''s score');
select is(pg_temp.kept('s')::jsonb -> 'linescore',
  jsonb_build_array(jsonb_build_object('inning', 1, 'half', 'top', 'runs', 1)),
  'KIND wild_pitch: and in the linescore');
select is(pg_temp.last_adv(2), '07:3>4:-:wild_pitch,08:2>3:-:wild_pitch', 'KIND wild_pitch: advances with reason wild_pitch');

-- passed_ball
select throws_ok($$select pg_temp.rre(2, 'passed_ball', '[]'::jsonb)$$,
  '22023', null, 'KIND passed_ball: no rows is 22023');
select is(pg_temp.bases(pg_temp.rre(2, 'passed_ball', jsonb_build_array(pg_temp.safe(8, 3, 4)))), '-,-,-',
  'KIND passed_ball: P8 scores');
select is(pg_temp.last_play(2) || ' ' || pg_temp.last_adv(2), 'passed_ball/t/0/baserunning/1 top 08:3>4:-:passed_ball',
  'KIND passed_ball: a passed_ball play, reason passed_ball');

-- defensive_indifference
select is(pg_temp.bases(pg_temp.ibb(2)), '09,-,-', 'KIND: P9 walks to first');
select throws_ok($$select pg_temp.rre(2, 'defensive_indifference', jsonb_build_array(pg_temp.out(9, 1)))$$,
  '22023', null, 'KIND defensive_indifference: an out row is 22023');
select is(pg_temp.bases(pg_temp.rre(2, 'defensive_indifference', jsonb_build_array(pg_temp.safe(9, 1, 2)))), '-,09,-',
  'KIND defensive_indifference: P9 takes second');
select is(pg_temp.last_adv(2), '09:1>2:-:defensive_indifference', 'KIND defensive_indifference: reason defensive_indifference');

-- advance_on_error
select throws_ok($$select pg_temp.rre(2, 'advance_on_error', jsonb_build_array(pg_temp.safe(9, 2, 1)))$$,
  '22023', null, 'KIND advance_on_error: a backward move is 22023');
select is(pg_temp.bases(pg_temp.rre(2, 'advance_on_error', jsonb_build_array(pg_temp.safe(9, 2, 4)))), '-,-,-',
  'KIND advance_on_error: P9 scores on an error');
select is(pg_temp.last_play(2) || ' ' || pg_temp.last_adv(2),
  'advance_on_error/t/0/baserunning/1 top 09:2>4:-:error', 'KIND advance_on_error: an advance_on_error play, reason error');

-- balk
select is(pg_temp.bases(pg_temp.ibb(2)), '10,-,-', 'KIND: P10 walks to first');
select is(pg_temp.bases(pg_temp.ibb(2)), '07,10,-', 'KIND: P7 walks; P10 forced to second');
select throws_ok($$select pg_temp.rre(2, 'balk', jsonb_build_array(pg_temp.safe(10, 2, 3)))$$,
  '22023', null, 'KIND balk: a balk that leaves a runner behind is 22023');
select throws_ok($$select pg_temp.rre(2, 'balk', jsonb_build_array(pg_temp.safe(10, 2, 4), pg_temp.safe(7, 1, 2)))$$,
  '22023', null, 'KIND balk: a runner moving two bases is 22023');
select throws_ok($$select pg_temp.rre(2, 'balk', jsonb_build_array(pg_temp.safe(10, 2, 3), pg_temp.out(7, 1)))$$,
  '22023', null, 'KIND balk: an out row is 22023');
select is(pg_temp.bases(pg_temp.rre(2, 'balk', jsonb_build_array(pg_temp.safe(10, 2, 3), pg_temp.safe(7, 1, 2)))),
  '-,07,10', 'KIND balk: every runner moves up one');
select is(pg_temp.last_adv(2), '10:2>3:-:balk,07:1>2:-:balk', 'KIND balk: reason balk');

-- caught_stealing and pickoff refusals, with P7 on second and P10 on third.
select throws_ok($$select pg_temp.rre(2, 'caught_stealing', jsonb_build_array(pg_temp.out(10, 3), pg_temp.out(7, 2)))$$,
  '22023', null, 'KIND caught_stealing: two out rows is 22023');
select throws_ok($$select pg_temp.rre(2, 'caught_stealing', jsonb_build_array(pg_temp.safe(10, 3, 4)))$$,
  '22023', null, 'KIND caught_stealing: a safe row is 22023');
select throws_ok($$select pg_temp.rre(2, 'pickoff', jsonb_build_array(pg_temp.out(10, 3), pg_temp.out(7, 2)))$$,
  '22023', null, 'KIND pickoff: two rows is 22023');
select throws_ok($$select pg_temp.rre(2, 'pickoff', jsonb_build_array(pg_temp.safe(7, 2, 3)))$$,
  '22023', null, 'KIND pickoff: a safe row is 22023');

-- pickoff
select pg_temp.keep('s', pg_temp.rre(2, 'pickoff', jsonb_build_array(pg_temp.out(10, 3)))::text);
select is(pg_temp.bases(pg_temp.kept('s')::jsonb) || ' outs ' || (pg_temp.kept('s')::jsonb ->> 'outs'), '-,07,- outs 1',
  'KIND pickoff: P10 picked off third, one out');
select is(pg_temp.last_play(2) || ' ' || pg_temp.last_adv(2), 'pickoff/t/1/baserunning/1 top 10:3>out:1:pickoff',
  'KIND pickoff: a pickoff play with one out, out number 1, reason pickoff');

-- A pinch runner, who has no plate appearance, steals and is caught.
select is(pg_temp.bases(public.substitute(pg_temp.g(2), pg_temp.t(2), pg_temp.p(7), pg_temp.p(11), 'pinch_run')),
  '-,11,-', 'KIND: P11 pinch runs for P7 on second');
select is(pg_temp.bases(pg_temp.rre(2, 'stolen_base', jsonb_build_array(pg_temp.safe(11, 2, 3)))), '-,-,11',
  'KIND stolen_base: P11 steals third');
select pg_temp.keep('s', pg_temp.rre(2, 'caught_stealing', jsonb_build_array(pg_temp.out(11, 3)))::text);
select is(pg_temp.bases(pg_temp.kept('s')::jsonb) || ' outs ' || (pg_temp.kept('s')::jsonb ->> 'outs'), '-,-,- outs 2',
  'KIND caught_stealing: P11 caught stealing home, two out');
select is(pg_temp.last_play(2) || ' ' || pg_temp.last_adv(2),
  'caught_stealing/t/1/baserunning/1 top 11:3>out:2:caught_stealing',
  'KIND caught_stealing: out number 2, reason caught_stealing');
select is(pg_temp.kept('s')::jsonb ->> 'pa_open', 'false', 'KIND: no plate appearance was opened by the events');

-- ============================================================
-- ER and STAT on G2. Runs: P7 on the wild pitch (earned), P8 on the passed
-- ball and P9 on the error advance (both unearned).
-- ============================================================
select is(pg_temp.kept('s')::jsonb -> 'score', jsonb_build_object('home', 0, 'away', 3), 'ER: three runs scored');
select is(pg_temp.pit(2, 1) ->> 'r', '3', 'ER: the pitcher on the mound is charged three runs');
select is(pg_temp.pit(2, 1) ->> 'er', '1',
  'ER: the passed-ball and error-advance runs are unearned; the wild-pitch run is earned');
select is(pg_temp.pit(2, 1) ->> 'outs_recorded', '2', 'STAT: the pickoff and caught stealing count as outs pitched');
select is(pg_temp.pit(2, 1) ->> 'wp', '1', 'STAT: wp for the pitcher on the mound');
select is(pg_temp.pit(2, 1) ->> 'bk', '1', 'STAT: bk for the pitcher on the mound');
select is(pg_temp.bat(2, 7) ->> 'sb', '2', 'STAT: P7 has two stolen bases (the undone one not counted)');
select is(pg_temp.bat(2, 7) ->> 'cs', '0', 'STAT: and no caught stealing');
select is(pg_temp.bat(2, 8) ->> 'sb', '1', 'STAT: P8 has one stolen base');
select is(pg_temp.bat(2, 11) - 'game_id' - 'player_id',
  jsonb_build_object('pa', 0, 'ab', 0, 'h', 0, 'singles', 0, 'doubles', 0, 'triples', 0, 'hr', 0,
                     'bb', 0, 'hbp', 0, 'k', 0, 'sf', 0, 'rbi', 0, 'avg', null, 'obp', null, 'slg', null,
                     'ops', null, 'sb', 1, 'cs', 1),
  'STAT: the pinch runner with no plate appearance gets a row with pa = 0, sb 1 and cs 1');
select is(pg_temp.bat(2, 10) ->> 'sb', '0', 'STAT: a batter with no steals shows sb 0');

-- ============================================================
-- CS3 on G3, as the scorer team's team admin: caught stealing for the
-- third out, then undo.
-- ============================================================
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000006","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(3))$$, 'CS3: start G3');
select lives_ok($$select pg_temp.k(3); select pg_temp.k(3); select pg_temp.ibb(3);
                  select public.record_pitch(pg_temp.g(3), 'ball');
                  select public.record_pitch(pg_temp.g(3), 'ball');
                  select public.record_pitch(pg_temp.g(3), 'called_strike')$$,
  'CS3: two strikeouts, P9 walks, P10 works a 2-1 count');
select pg_temp.keep('before', (public.get_game_state(pg_temp.g(3)) - 'version' - 'linescore')::text);
select is(
  jsonb_build_object('outs', pg_temp.kept('before')::jsonb -> 'outs', 'balls', pg_temp.kept('before')::jsonb -> 'balls',
                     'strikes', pg_temp.kept('before')::jsonb -> 'strikes',
                     'batter', pg_temp.kept('before')::jsonb -> 'batter' -> 'batting_order',
                     'bases', pg_temp.bases(pg_temp.kept('before')::jsonb)),
  jsonb_build_object('outs', 2, 'balls', 2, 'strikes', 1, 'batter', 4, 'bases', '09,-,-'),
  'CS3: 2 out, 2-1 on P10, P9 on first');

select pg_temp.keep('s', pg_temp.rre(3, 'caught_stealing', jsonb_build_array(pg_temp.out(9, 1)))::text);
select is(pg_temp.pa_of(3, 10), 'inning_ended/baserunning',
  'CS3: P10''s at-bat is closed as inning_ended by the baserunning event');
select is(
  (select count(*)::int from public.game_events e
     join public.half_innings hi on hi.id = e.half_inning_id
    where e.game_id = pg_temp.g(3) and e.event_type = 'inning_end' and e.undone_at is null
      and hi.inning_number = 1 and hi.half = 'top'),
  1, 'CS3: inning_end is written for the top of the 1st');
select is(
  jsonb_build_object('inning', pg_temp.kept('s')::jsonb -> 'inning', 'half', pg_temp.kept('s')::jsonb -> 'half',
                     'outs', pg_temp.kept('s')::jsonb -> 'outs',
                     'batting_team_id', pg_temp.kept('s')::jsonb -> 'batting_team_id'),
  jsonb_build_object('inning', 1, 'half', 'bottom', 'outs', 0, 'batting_team_id', pg_temp.t(1)),
  'CS3: the half flips to the bottom of the 1st');

select is(public.undo_last(pg_temp.g(3)) - 'version' - 'linescore', pg_temp.kept('before')::jsonb,
  'CS3 undo: 2 out, P9 back on first, P10 at bat with 2-1 and pa_open, exactly the state before');
select is(pg_temp.pa_of(3, 10), 'inning_ended/baserunning', 'CS3 undo: (the row keeps its old result, but its result event is undone)');
select is(
  (select count(*)::int from public.game_events e
    where e.game_id = pg_temp.g(3) and e.event_type in ('inning_end', 'baserunning') and e.undone_at is not null),
  2, 'CS3 undo: the baserunning event and its inning_end are both undone');

select lives_ok($$select pg_temp.rre(3, 'caught_stealing', jsonb_build_array(pg_temp.out(9, 1)));
                  select pg_temp.k(3); select pg_temp.k(3); select pg_temp.k(3)$$,
  'CS3: caught stealing again, then three strikeouts in the bottom of the 1st');
select pg_temp.keep('s', public.get_game_state(pg_temp.g(3))::text);
select is(
  jsonb_build_object('inning', pg_temp.kept('s')::jsonb -> 'inning', 'half', pg_temp.kept('s')::jsonb -> 'half',
                     'batter', pg_temp.kept('s')::jsonb -> 'batter',
                     'balls', pg_temp.kept('s')::jsonb -> 'balls', 'strikes', pg_temp.kept('s')::jsonb -> 'strikes',
                     'pa_open', pg_temp.kept('s')::jsonb -> 'pa_open'),
  jsonb_build_object('inning', 2, 'half', 'top',
                     'batter', jsonb_build_object('player_id', pg_temp.p(10), 'batting_order', 4),
                     'balls', 0, 'strikes', 0, 'pa_open', false),
  'CS3: P10 leads off the top of the 2nd with a fresh count');
select is(pg_temp.kept('s')::jsonb -> 'on_deck' ->> 'batting_order', '1', 'CS3: P7 is on deck');
select is(pg_temp.bat(3, 10) ->> 'pa', '0', 'CS3: the abandoned at-bat is not a plate appearance');
select is(public.record_pitch(pg_temp.g(3), 'ball') -> 'batter' ->> 'player_id', pg_temp.p(10)::text,
  'CS3: the next pitch opens P10''s new at-bat');

-- ============================================================
-- SF on G4, as the scorer team's manager.
-- ============================================================
set local request.jwt.claims = '{"sub":"27000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(4)); select pg_temp.k(4); select pg_temp.ibb(4);
                  select pg_temp.rre(4, 'stolen_base', jsonb_build_array(pg_temp.safe(8, 1, 2)));
                  select pg_temp.rre(4, 'stolen_base', jsonb_build_array(pg_temp.safe(8, 2, 3)))$$,
  'SF: one out, P8 on third, P9 at bat');
select throws_ok(
  $$select public.record_ball_in_play(pg_temp.g(4), 'sac_fly', 'fly', null, null, null, null,
      jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(9), 'from_base', 0, 'is_out', true,
                                           'advance_reason', 'forced')), 0)$$,
  '22023', 'a sacrifice fly needs a run to score with fewer than two out',
  'SF: a sent sac_fly with no run scoring is 22023');
select throws_ok(
  $$select public.record_ball_in_play(pg_temp.g(4), 'sac_fly', 'ground', null, null, null, null,
      jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(9), 'from_base', 0, 'is_out', true,
                                           'advance_reason', 'forced'),
                        jsonb_build_object('runner_id', pg_temp.p(8), 'from_base', 3, 'to_base', 4,
                                           'advance_reason', 'tag_up')), 1)$$,
  '22023', null, 'SF: a sent sac_fly on a ground ball is 22023');
select is(
  public.record_ball_in_play(pg_temp.g(4), 'flyout', 'fly', null, null, null, null,
    jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(9), 'from_base', 0, 'is_out', true,
                                         'advance_reason', 'forced'),
                      jsonb_build_object('runner_id', pg_temp.p(8), 'from_base', 3, 'to_base', 4,
                                         'advance_reason', 'tag_up')), 1) -> 'score',
  jsonb_build_object('home', 0, 'away', 1), 'SF: a flyout with one out scores the runner from third');
select is(pg_temp.pa_of(4, 9), 'sac_fly/pa_end', 'SF: it is stored as sac_fly');
select is(
  jsonb_build_object('pa', pg_temp.bat(4, 9) -> 'pa', 'ab', pg_temp.bat(4, 9) -> 'ab',
                     'sf', pg_temp.bat(4, 9) -> 'sf', 'rbi', pg_temp.bat(4, 9) -> 'rbi'),
  jsonb_build_object('pa', 1, 'ab', 0, 'sf', 1, 'rbi', 1), 'SF: sf = 1, ab = 0, rbi = 1');

select lives_ok($$select pg_temp.ibb(4);
                  select pg_temp.rre(4, 'stolen_base', jsonb_build_array(pg_temp.safe(10, 1, 2)));
                  select pg_temp.rre(4, 'stolen_base', jsonb_build_array(pg_temp.safe(10, 2, 3)))$$,
  'SF: two out, P10 on third, P7 at bat');
select throws_ok(
  $$select public.record_ball_in_play(pg_temp.g(4), 'sac_fly', 'fly', null, null, null, null,
      jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(7), 'from_base', 0, 'is_out', true,
                                           'advance_reason', 'forced'),
                        jsonb_build_object('runner_id', pg_temp.p(10), 'from_base', 3, 'to_base', 4,
                                           'advance_reason', 'tag_up')), 1)$$,
  '22023', 'a sacrifice fly needs a run to score with fewer than two out',
  'SF: a sent sac_fly with two out is 22023');
select lives_ok(
  $$select public.record_ball_in_play(pg_temp.g(4), 'flyout', 'fly', null, null, null, null,
      jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(7), 'from_base', 0, 'is_out', true,
                                           'advance_reason', 'forced'),
                        jsonb_build_object('runner_id', pg_temp.p(10), 'from_base', 3, 'to_base', 4,
                                           'advance_reason', 'tag_up')), 0)$$,
  'SF: the same flyout with two out is recorded');
select is(pg_temp.pa_of(4, 7), 'flyout/pa_end', 'SF: with two out it is stored as flyout');

-- ============================================================
-- LIN on G5 (T1: 1 P1 P, 2 P2 C, 3 P3 1B), as T1's manager.
-- ============================================================
select throws_ok(
  $$select public.save_lineup(pg_temp.g(5), pg_temp.t(1), '[]'::jsonb, '["x"]'::jsonb)$$,
  '22023', null, 'LIN: an expected slot that is not an object is 22023, not 40001');
select throws_ok(
  $$select public.save_lineup(pg_temp.g(5), pg_temp.t(1), '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('batting_order', '1', 'player_id', pg_temp.p(1), 'fielding_position', 'P')))$$,
  '22023', null, 'LIN: an expected batting_order that is a string is 22023');
select throws_ok(
  $$select public.save_lineup(pg_temp.g(5), pg_temp.t(1), '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('batting_order', 1, 'player_id', 'nope', 'fielding_position', 'P')))$$,
  '22023', null, 'LIN: an expected player_id that is not a uuid is 22023');
select throws_ok(
  $$select public.save_lineup(pg_temp.g(5), pg_temp.t(1), '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('batting_order', 1, 'player_id', pg_temp.p(1))))$$,
  '22023', null, 'LIN: an expected slot with no fielding_position is 22023');
select is(pg_temp.lineup(5, 1), '1:01:P,2:02:C,3:03:1B', 'LIN: the stored lineup is unchanged');
select throws_ok(
  $$select public.save_lineup(pg_temp.g(5), pg_temp.t(1), '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('batting_order', 1, 'player_id', pg_temp.p(1), 'fielding_position', 'P')))$$,
  '40001', 'lineup changed', 'LIN: a well-formed but different set is still 40001');

-- ============================================================
-- RUN on G6, as the scorer team's manager: undo of a run-scoring runner event.
-- ============================================================
select lives_ok($$select public.start_game(pg_temp.g(6)); select pg_temp.ibb(6);
                  select pg_temp.rre(6, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 1, 2)));
                  select pg_temp.rre(6, 'stolen_base', jsonb_build_array(pg_temp.safe(7, 2, 3)))$$,
  'RUN: start G6; P7 walks and steals to third');
select pg_temp.keep('before', (public.get_game_state(pg_temp.g(6)) - 'version')::text);
select pg_temp.keep('live', pg_temp.live(6)::text);
select is(pg_temp.rre(6, 'wild_pitch', jsonb_build_array(pg_temp.safe(7, 3, 4))) -> 'score',
  jsonb_build_object('home', 0, 'away', 1), 'RUN: P7 scores on a wild pitch');
select is(public.undo_last(pg_temp.g(6)) - 'version', pg_temp.kept('before')::jsonb,
  'RUN undo: P7 back on third, the score and linescore exactly as before the run');
select is(public.get_game_state(pg_temp.g(6)) -> 'score', jsonb_build_object('home', 0, 'away', 0),
  'RUN undo: the run is off the score');
select is(pg_temp.live(6), pg_temp.kept('live')::int, 'RUN undo: only the wild pitch was undone');

-- ============================================================
-- OUT3 on G6: two out, P7 on third, P10 due up with no pitch thrown to him.
-- ============================================================
select lives_ok($$select pg_temp.k(6); select pg_temp.k(6)$$, 'OUT3: P8 and P9 strike out');
select pg_temp.keep('before', (public.get_game_state(pg_temp.g(6)) - 'version')::text);
select is(
  jsonb_build_object('outs', pg_temp.kept('before')::jsonb -> 'outs', 'pa_open', pg_temp.kept('before')::jsonb -> 'pa_open',
                     'batter', pg_temp.kept('before')::jsonb -> 'batter' -> 'batting_order',
                     'bases', pg_temp.bases(pg_temp.kept('before')::jsonb)),
  jsonb_build_object('outs', 2, 'pa_open', false, 'batter', 4, 'bases', '-,-,07'),
  'OUT3: 2 out, P7 on third, P10 up with no at-bat open');
select pg_temp.keep('s', pg_temp.rre(6, 'caught_stealing', jsonb_build_array(pg_temp.out(7, 3)))::text);
select is(
  jsonb_build_object('inning', pg_temp.kept('s')::jsonb -> 'inning', 'half', pg_temp.kept('s')::jsonb -> 'half',
                     'outs', pg_temp.kept('s')::jsonb -> 'outs', 'pa_open', pg_temp.kept('s')::jsonb -> 'pa_open',
                     'batting_team_id', pg_temp.kept('s')::jsonb -> 'batting_team_id'),
  jsonb_build_object('inning', 1, 'half', 'bottom', 'outs', 0, 'pa_open', false, 'batting_team_id', pg_temp.t(1)),
  'OUT3: P7 caught stealing home is the third out; the half flips to the bottom of the 1st');
select is(pg_temp.pa_of(6, 10), null, 'OUT3: no plate appearance was opened or closed for P10');
select is(
  (select count(*)::int from public.game_events e
     join public.half_innings hi on hi.id = e.half_inning_id
    where e.game_id = pg_temp.g(6) and e.event_type = 'inning_end' and e.undone_at is null
      and hi.inning_number = 1 and hi.half = 'top'),
  1, 'OUT3: inning_end is written for the top of the 1st');
select is(public.undo_last(pg_temp.g(6)) - 'version', pg_temp.kept('before')::jsonb,
  'OUT3 undo: 2 out, P7 back on third, P10 up, exactly the state before');
select is(
  (pg_temp.rre(6, 'caught_stealing', jsonb_build_array(pg_temp.out(7, 3))) ->> 'half')
  || ' ' || (public.record_pitch(pg_temp.g(6), 'ball') -> 'batter' ->> 'player_id'),
  'bottom ' || pg_temp.p(1)::text,
  'OUT3: caught stealing again; the next pitch goes to T1''s leadoff hitter');

select * from finish();
rollback;
