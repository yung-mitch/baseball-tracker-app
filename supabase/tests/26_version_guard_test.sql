-- ============================================================
-- Phase 4, Task 2: the state-version guard
-- (20261026000200_scoring_version_guard.sql).
--
--   FN    games.state_version (bigint, not null, default 0); trigger
--         game_events_bump_version (security definer, no client EXECUTE);
--         private.check_game_version (invoker, signed-in callers); each
--         changed RPC has one overload, ending in its new argument, still
--         invoker with search_path pinned and EXECUTE for authenticated only.
--   VER   The version goes up on a start, a pitch, a ball in play, a free
--         base, a substitution, an undo and the end, and on a reopen (through
--         games_reopen_undo_game_end); every RPC returns it as 'version'.
--   STALE Two devices (the scorer team's manager and team admin) on one game:
--         a write against a version that has moved on is 40001 and writes
--         nothing, a second Undo included; for every changed RPC.
--   NULL  A null or omitted version skips the check.
--   DIR   A direct update of state_version is 42501 for every persona whose
--         update reaches the row, league staff included; the others' update
--         matches no row; postgres may set it.
--   LIN   save_lineup's p_expected_slots: a stale set is 40001 and the stored
--         lineup is unchanged; the matching set (in any order) saves; one
--         team's save never blocks the other team's; league staff (the
--         commissioner, the league admin, the super admin) get the same
--         refusal and save from the current set; the permission check
--         still comes first; a non-array is 22023.
--
-- Personas (26000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 super   02 comm   03 ladmin   04 lview (L1 viewer)
--   05 mgr     T1 manager (T1 is home and scorer of every game)
--   06 adm     T1 team_admin
--   07 omgr    T2 manager (the other team)
--   08 other   L2 commissioner only
--
-- L1 (26a...01), S1 26b...01 (current). Teams T1, T2 (26d...0N). L2 26a...02.
-- Players (26c...NN) P1-P12 in L1: P1-P6 on T1, P7-P12 on T2 in S1.
-- Games (T1 home, T2 away, S1), 26e...0N, all scheduled:
--   01 G1 lineups T1 P1 P, P2 C, P3 1B; T2 P7 P, P8 C, P9 1B (VER, STALE, NULL)
--   02 G2 lineups as G1 (LIN)
--   03 G3 no lineups (DIR)
-- ============================================================

begin;
select plan(92);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('26000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('version-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 8) as n;
update public.profiles set is_super_admin = true where id = '26000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name) values
  ('26a00000-0000-0000-0000-000000000001', 'Version One'),
  ('26a00000-0000-0000-0000-000000000002', 'Version Two');
insert into public.seasons (id, league_id, name, is_current) values
  ('26b00000-0000-0000-0000-000000000001', '26a00000-0000-0000-0000-000000000001', 'S1', true);
insert into public.teams (id, league_id, name) values
  ('26d00000-0000-0000-0000-000000000001', '26a00000-0000-0000-0000-000000000001', 'T1'),
  ('26d00000-0000-0000-0000-000000000002', '26a00000-0000-0000-0000-000000000001', 'T2');

insert into public.league_memberships (league_id, user_id, role) values
  ('26a00000-0000-0000-0000-000000000001', '26000000-0000-0000-0000-000000000002', 'owner'),
  ('26a00000-0000-0000-0000-000000000001', '26000000-0000-0000-0000-000000000003', 'owner'),
  ('26a00000-0000-0000-0000-000000000001', '26000000-0000-0000-0000-000000000004', 'viewer'),
  ('26a00000-0000-0000-0000-000000000002', '26000000-0000-0000-0000-000000000008', 'owner');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('26d00000-0000-0000-0000-000000000001', '26000000-0000-0000-0000-000000000005', 'manager'),
  ('26d00000-0000-0000-0000-000000000001', '26000000-0000-0000-0000-000000000006', 'team_admin'),
  ('26d00000-0000-0000-0000-000000000002', '26000000-0000-0000-0000-000000000007', 'viewer')) v(tm, u, r)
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
select format('26c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '26a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 12) as n;

insert into public.roster_entries (team_id, season_id, player_id)
select case when n <= 6 then '26d00000-0000-0000-0000-000000000001'::uuid
            else '26d00000-0000-0000-0000-000000000002'::uuid end,
       '26b00000-0000-0000-0000-000000000001',
       format('26c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 12) as n;

-- Filler players for the nine-position rule (D-122): P21 to P28 on T1, P31 to P38 on T2.
insert into public.players (id, league_id, first_name, last_name)
select format('26c00000-0000-0000-0000-0000000000%s', t * 10 + 10 + n)::uuid, '26a00000-0000-0000-0000-000000000001', 'F', (t * 10 + 10 + n)::text
  from generate_series(1, 2) as t, generate_series(1, 8) as n;
insert into public.roster_entries (team_id, season_id, player_id)
select format('26d00000-0000-0000-0000-00000000000%s', t)::uuid, '26b00000-0000-0000-0000-000000000001',
       format('26c00000-0000-0000-0000-0000000000%s', t * 10 + 10 + n)::uuid
  from generate_series(1, 2) as t, generate_series(1, 8) as n;

insert into public.games (id, league_id, season_id, home_team_id, away_team_id)
select format('26e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '26a00000-0000-0000-0000-000000000001', '26b00000-0000-0000-0000-000000000001',
       '26d00000-0000-0000-0000-000000000001', '26d00000-0000-0000-0000-000000000002'
from generate_series(1, 3) as n;

-- A player's id: P<n>; a game's: G<n>; a team's: T<n>.
create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('26c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g(p_n int) returns uuid language sql immutable as $$
  select format('26e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('26d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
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
  (2, 1, 1, 1, 'P'), (2, 1, 2, 2, 'C'), (2, 1, 3, 3, '1B'),
  (2, 2, 1, 7, 'P'), (2, 2, 2, 8, 'C'), (2, 2, 3, 9, '1B')) as x(g, t, o, p, pos);
select pg_temp.topup();

-- Read as postgres, whatever the caller's RLS shows.
create function pg_temp.v(p_g int) returns bigint language sql security definer as $$
  select state_version from public.games where id = pg_temp.g(p_g);
$$;
create function pg_temp.live(p_g int) returns int language sql security definer as $$
  select count(*)::int from public.game_events where game_id = pg_temp.g(p_g) and undone_at is null;
$$;
create function pg_temp.undone(p_g int) returns int language sql security definer as $$
  select count(*)::int from public.game_events where game_id = pg_temp.g(p_g) and undone_at is not null;
$$;
create function pg_temp.status(p_g int) returns text language sql security definer as $$
  select status from public.games where id = pg_temp.g(p_g);
$$;
-- A team's stored starting lineup in a game, as JSON slots and as "order:player:pos,...".
create function pg_temp.slots(p_g int, p_t int) returns jsonb language sql security definer as $$
  select coalesce(jsonb_agg(jsonb_build_object('batting_order', s.batting_order, 'player_id', s.player_id,
                                               'fielding_position', s.fielding_position)
                            order by s.batting_order), '[]'::jsonb)
    from public.lineup_slots s where s.game_id = pg_temp.g(p_g) and s.team_id = pg_temp.t(p_t);
$$;
create function pg_temp.lineup(p_g int, p_t int) returns text language sql security definer as $$
  select coalesce(string_agg(format('%s:%s:%s', s.batting_order, right(s.player_id::text, 2), s.fielding_position),
                             ',' order by s.batting_order), '')
    from public.lineup_slots s where s.game_id = pg_temp.g(p_g) and s.team_id = pg_temp.t(p_t);
$$;
-- Slots from (order, player number, position) triples, topped up to nine positions (D-122) with
-- the filler players of the first player's team (T1 P21 on, T2 P31 on).
create function pg_temp.mk(p_o int[], p_p int[], p_pos text[]) returns jsonb language sql stable as $$
  select jsonb_agg(jsonb_build_object('batting_order', u.o, 'player_id', pg_temp.p(u.p), 'fielding_position', u.pos)
                   order by u.o)
         || coalesce((select jsonb_agg(jsonb_build_object('batting_order', cardinality(p_o) + f.i,
                                  'player_id', pg_temp.p(case when p_p[1] <= 6 then 20 else 30 end + f.i::int),
                                  'fielding_position', f.pos) order by f.i)
                        from (select row_number() over () as i, pos
                                from unnest(private.missing_fielding_positions(p_pos)) as pos) f), '[]'::jsonb)
    from unnest(p_o, p_p, p_pos) as u(o, p, pos);
$$;
-- Remember a value for the rest of the transaction.
create function pg_temp.keep(p_name text, p_value text) returns text language sql as $$
  select set_config('vg.' || p_name, p_value, true);
$$;
create function pg_temp.kept(p_name text) returns text language sql stable as $$
  select current_setting('vg.' || p_name);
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
grant execute on function pg_temp.p(int), pg_temp.g(int), pg_temp.t(int), pg_temp.v(int), pg_temp.live(int),
  pg_temp.undone(int), pg_temp.status(int), pg_temp.slots(int, int), pg_temp.lineup(int, int),
  pg_temp.mk(int[], int[], text[]), pg_temp.keep(text, text), pg_temp.kept(text), pg_temp.n_rows(text)
  to authenticated;

-- ============================================================
-- FN (as postgres)
-- ============================================================
select ok(
  (select c.data_type = 'bigint' and c.is_nullable = 'NO' and c.column_default = '0'
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'games' and c.column_name = 'state_version'),
  'FN: games.state_version is bigint not null default 0');
select is(pg_temp.v(3), 0::bigint, 'FN: a new game is at version 0');
select ok(
  exists (select 1 from pg_trigger tg
           where tg.tgrelid = 'public.game_events'::regclass and tg.tgname = 'game_events_bump_version'
             and not tg.tgisinternal),
  'FN: trigger game_events_bump_version is on game_events');
select ok(
  (select p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and not has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
     from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'game_events_bump_version'),
  'FN: game_events_bump_version is security definer, pins search_path, and no client may execute it');
select ok(
  (select not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
     from pg_proc p
    where p.oid = to_regprocedure('private.check_game_version(uuid, bigint)')),
  'FN: private.check_game_version is security invoker, pins search_path, and only signed-in callers may execute it');
select is(
  (select count(*)::int from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('record_pitch', 'record_ball_in_play', 'record_free_base', 'substitute',
                        'undo_last', 'end_game')
      -- Last, except on substitute, where Task 4's p_rest_override_reason follows it,
      -- and record_ball_in_play, where Phase 5's p_fielding follows it (20261027000100).
      and p.proargnames[p.pronargs - (p.proname in ('substitute', 'record_ball_in_play'))::int] = 'p_expected_version'
      and p.proargtypes[p.pronargs - 1 - (p.proname in ('substitute', 'record_ball_in_play'))::int] = 'bigint'::regtype
      and p.pronargdefaults >= 1
      and not p.prosecdef
      and p.proconfig @> array['search_path=public, pg_temp']
      and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute')),
  6, 'FN: the six scoring RPCs end in p_expected_version bigint default null, stay invoker with search_path pinned, authenticated only');
select is(
  (select count(*)::int from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('record_pitch', 'record_ball_in_play', 'record_free_base', 'substitute',
                        'undo_last', 'end_game', 'save_lineup', 'start_game', 'get_game_state')),
  9, 'FN: no old overload is left behind');
select ok(
  (select not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and p.pronargdefaults = 1
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
     from pg_proc p
    where p.oid = to_regprocedure('public.save_lineup(uuid, uuid, jsonb, jsonb)')
      and p.proargnames[4] = 'p_expected_slots'),
  'FN: save_lineup(p_game_id, p_team_id, p_slots, p_expected_slots default null), invoker, authenticated only');
select ok(to_regprocedure('public.start_game(uuid, text)') is not null, 'FN: start_game takes no p_expected_version (Task 4 adds only p_rest_override_reason)');

-- ============================================================
-- VER on G1, as the scorer team's manager
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000005","role":"authenticated"}';

select pg_temp.keep('a', pg_temp.v(1)::text);
select lives_ok($$select public.start_game(pg_temp.g(1))$$, 'VER mgr: start_game');
select ok(pg_temp.v(1) > pg_temp.kept('a')::bigint, 'VER: the start bumps the version');
select is((public.get_game_state(pg_temp.g(1)) ->> 'version')::bigint, pg_temp.v(1),
  'VER: get_game_state returns the version');

select pg_temp.keep('a', pg_temp.v(1)::text);
select lives_ok(
  $$select pg_temp.keep('r', public.record_pitch(pg_temp.g(1), 'ball', null, null, pg_temp.v(1)) ->> 'version')$$,
  'VER mgr: a pitch at the current version is recorded');
select ok(pg_temp.v(1) > pg_temp.kept('a')::bigint, 'VER: a pitch bumps the version');
select is(pg_temp.kept('r')::bigint, pg_temp.v(1), 'VER: record_pitch returns the new version');

select pg_temp.keep('a', pg_temp.v(1)::text);
select lives_ok(
  $$select pg_temp.keep('r', public.record_ball_in_play(pg_temp.g(1), 'single', 'ground', null, null, null, null,
      jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(7), 'from_base', 0, 'to_base', 1,
                                           'advance_reason', 'hit')),
      0, pg_temp.v(1)) ->> 'version')$$,
  'VER mgr: a ball in play at the current version is recorded');
select ok(pg_temp.v(1) > pg_temp.kept('a')::bigint, 'VER: a ball in play bumps the version');
select is(pg_temp.kept('r')::bigint, pg_temp.v(1), 'VER: record_ball_in_play returns the new version');

select pg_temp.keep('a', pg_temp.v(1)::text);
select lives_ok(
  $$select pg_temp.keep('r', public.record_free_base(pg_temp.g(1), 'intentional_walk', null, null, pg_temp.v(1)) ->> 'version')$$,
  'VER mgr: a free base at the current version is recorded');
select ok(pg_temp.v(1) > pg_temp.kept('a')::bigint, 'VER: a free base bumps the version');
select is(pg_temp.kept('r')::bigint, pg_temp.v(1), 'VER: record_free_base returns the new version');

select pg_temp.keep('a', pg_temp.v(1)::text);
select lives_ok(
  $$select pg_temp.keep('r', public.substitute(pg_temp.g(1), pg_temp.t(2), pg_temp.p(9), pg_temp.p(10),
      'pinch_hit', null, pg_temp.v(1)) ->> 'version')$$,
  'VER mgr: a substitution at the current version is recorded');
select ok(pg_temp.v(1) > pg_temp.kept('a')::bigint, 'VER: a substitution bumps the version');
select is(pg_temp.kept('r')::bigint, pg_temp.v(1), 'VER: substitute returns the new version');

select pg_temp.keep('a', pg_temp.v(1)::text);
select pg_temp.keep('u', pg_temp.undone(1)::text);
select lives_ok(
  $$select pg_temp.keep('r', public.undo_last(pg_temp.g(1), pg_temp.v(1)) ->> 'version')$$,
  'VER mgr: an undo at the current version is done');
select ok(pg_temp.undone(1) > pg_temp.kept('u')::int, 'VER: the undo marked the substitution undone');
select ok(pg_temp.v(1) > pg_temp.kept('a')::bigint, 'VER: an undo bumps the version');
select is(pg_temp.kept('r')::bigint, pg_temp.v(1), 'VER: undo_last returns the new version');

-- ============================================================
-- STALE on G1: device A is the manager (05), device B the team admin (06),
-- both scoring the same game from the same version.
-- ============================================================
select pg_temp.keep('old', pg_temp.v(1)::text);
select lives_ok($$select public.record_pitch(pg_temp.g(1), 'foul', null, null, pg_temp.kept('old')::bigint)$$,
  'STALE mgr: device A''s pitch at version v is recorded');

set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000006","role":"authenticated"}';
select pg_temp.keep('live', pg_temp.live(1)::text);
select pg_temp.keep('now', pg_temp.v(1)::text);
select throws_ok($$select public.record_pitch(pg_temp.g(1), 'foul', null, null, pg_temp.kept('old')::bigint)$$,
  '40001', null, 'STALE adm: device B''s pitch at the same version v is refused');
select throws_ok($$select public.record_pitch(pg_temp.g(1), 'foul', null, null, pg_temp.kept('old')::bigint)$$,
  '40001', format('game changed: expected version %s, now %s', pg_temp.kept('old'), pg_temp.kept('now')),
  'STALE adm: the refusal names both versions');
select throws_ok(
  $$select public.record_ball_in_play(pg_temp.g(1), 'single', 'ground', null, null, null, null, '[]'::jsonb, 0,
      pg_temp.kept('old')::bigint)$$,
  '40001', null, 'STALE adm: a ball in play at a stale version is refused');
select throws_ok($$select public.record_free_base(pg_temp.g(1), 'hbp', null, null, pg_temp.kept('old')::bigint)$$,
  '40001', null, 'STALE adm: a free base at a stale version is refused');
select throws_ok(
  $$select public.substitute(pg_temp.g(1), pg_temp.t(2), pg_temp.p(9), pg_temp.p(11), 'pinch_hit', null,
      pg_temp.kept('old')::bigint)$$,
  '40001', null, 'STALE adm: a substitution at a stale version is refused');
select throws_ok($$select public.end_game(pg_temp.g(1), pg_temp.kept('old')::bigint)$$,
  '40001', null, 'STALE adm: ending the game at a stale version is refused');
select is(pg_temp.live(1), pg_temp.kept('live')::int, 'STALE: the refused writes added no live event');
select is(pg_temp.v(1), pg_temp.kept('now')::bigint, 'STALE: nor moved the version');
select is(pg_temp.status(1), 'in_progress', 'STALE: the game is still in progress');

-- An undo from a version another write has moved past.
select pg_temp.keep('old', pg_temp.v(1)::text);
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.record_pitch(pg_temp.g(1), 'ball', null, null, pg_temp.kept('old')::bigint)$$,
  'STALE mgr: device A records another pitch');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000006","role":"authenticated"}';
select pg_temp.keep('live', pg_temp.live(1)::text);
select pg_temp.keep('u', pg_temp.undone(1)::text);
select throws_ok($$select public.undo_last(pg_temp.g(1), pg_temp.kept('old')::bigint)$$,
  '40001', null, 'STALE adm: device B''s undo from before that pitch is refused');
select is(pg_temp.undone(1), pg_temp.kept('u')::int, 'STALE: nothing more is undone');
select is(pg_temp.live(1), pg_temp.kept('live')::int, 'STALE: the pitch is still live');

-- Both devices press Undo from the same version: only the first is done.
select pg_temp.keep('old', pg_temp.v(1)::text);
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.undo_last(pg_temp.g(1), pg_temp.kept('old')::bigint)$$,
  'STALE mgr: device A''s undo is done');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000006","role":"authenticated"}';
select pg_temp.keep('u', pg_temp.undone(1)::text);
select pg_temp.keep('live', pg_temp.live(1)::text);
select throws_ok($$select public.undo_last(pg_temp.g(1), pg_temp.kept('old')::bigint)$$,
  '40001', null, 'STALE adm: device B''s second undo from the same version is refused');
select is(pg_temp.undone(1), pg_temp.kept('u')::int, 'STALE: the second undo undid nothing');
select is(pg_temp.live(1), pg_temp.kept('live')::int, 'STALE: and left every live event live');

-- ============================================================
-- NULL on G1
-- ============================================================
select lives_ok($$select public.record_pitch(pg_temp.g(1), 'ball', null, null, null)$$,
  'NULL adm: a null version skips the check');
select lives_ok($$select public.record_pitch(pg_temp.g(1), 'ball')$$,
  'NULL adm: so does leaving it out');
select lives_ok($$select public.undo_last(pg_temp.g(1))$$, 'NULL adm: undo_last without a version');

-- ============================================================
-- END and reopen on G1
-- ============================================================
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000005","role":"authenticated"}';
select pg_temp.keep('a', pg_temp.v(1)::text);
select lives_ok(
  $$select pg_temp.keep('r', public.end_game(pg_temp.g(1), pg_temp.v(1)) ->> 'version')$$,
  'VER mgr: the end at the current version is done');
select ok(pg_temp.v(1) > pg_temp.kept('a')::bigint, 'VER: the end bumps the version');
select is(pg_temp.kept('r')::bigint, pg_temp.v(1), 'VER: end_game returns the new version');
select is(pg_temp.status(1), 'final', 'VER: the game is final');

set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000002","role":"authenticated"}';
select pg_temp.keep('a', pg_temp.v(1)::text);
select lives_ok($$update public.games set status = 'in_progress' where id = pg_temp.g(1)$$,
  'VER comm: staff reopen the game');
select ok(pg_temp.v(1) > pg_temp.kept('a')::bigint,
  'VER: the reopen undoes game_end, which bumps the version through the guard');

-- ============================================================
-- DIR on G3: state_version cannot be written directly
-- ============================================================
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$update public.games set state_version = 99 where id = pg_temp.g(3)$$,
  '42501', null, 'DIR super: a direct state_version update is refused');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$update public.games set state_version = 99 where id = pg_temp.g(3)$$,
  '42501', null, 'DIR comm: refused');
select throws_ok($$update public.games set venue = 'Field 2', state_version = 99 where id = pg_temp.g(3)$$,
  '42501', null, 'DIR comm: refused alongside an allowed change');
select lives_ok($$update public.games set venue = 'Field 2' where id = pg_temp.g(3)$$,
  'DIR comm: the allowed change alone still works');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$update public.games set state_version = 99 where id = pg_temp.g(3)$$,
  '42501', null, 'DIR ladmin: refused');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$update public.games set state_version = 99 where id = pg_temp.g(3)$$,
  '42501', null, 'DIR mgr: refused for the scorer team''s manager');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$update public.games set state_version = 99 where id = pg_temp.g(3)$$,
  '42501', null, 'DIR adm: refused for the scorer team''s team admin');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set state_version = 99 where id = pg_temp.g(3)$$), 0,
  'DIR omgr: a viewer (was the other team''s manager) matches no row');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set state_version = 99 where id = pg_temp.g(3)$$), 0,
  'DIR lview: a viewer matches no row');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set state_version = 99 where id = pg_temp.g(3)$$), 0,
  'DIR other: another league''s commissioner matches no row');
select is(pg_temp.v(3), 0::bigint, 'DIR: G3 is still at version 0');

reset role;
reset request.jwt.claims;
select lives_ok($$update public.games set state_version = 5 where id = pg_temp.g(3)$$,
  'DIR postgres: SQL without a signed-in user may set it');
select is(pg_temp.v(3), 5::bigint, 'DIR postgres: and it is set');

-- ============================================================
-- LIN on G2 (T1: 1 P1 P, 2 P2 C, 3 P3 1B; T2: 1 P7 P, 2 P8 C, 3 P9 1B)
-- ============================================================
select pg_temp.keep('t1', pg_temp.slots(2, 1)::text);
select pg_temp.keep('t2', pg_temp.slots(2, 2)::text);
set local role authenticated;

set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(1),
      pg_temp.mk(array[1, 2, 3], array[1, 2, 4], array['P', 'C', '1B']), pg_temp.kept('t1')::jsonb)$$,
  'LIN mgr: a save whose expected slots match the stored lineup succeeds');
select is(pg_temp.lineup(2, 1), '1:01:P,2:02:C,3:04:1B,4:21:2B,5:22:3B,6:23:SS,7:24:LF,8:25:CF,9:26:RF', 'LIN: the new lineup is stored');

set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(1),
      pg_temp.mk(array[1, 2, 3], array[1, 2, 5], array['P', 'C', '1B']), pg_temp.kept('t1')::jsonb)$$,
  '40001', 'lineup changed', 'LIN adm: a save from the lineup before that one is refused');
select is(pg_temp.lineup(2, 1), '1:01:P,2:02:C,3:04:1B,4:21:2B,5:22:3B,6:23:SS,7:24:LF,8:25:CF,9:26:RF', 'LIN: the stored lineup is unchanged');

select throws_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(1),
      pg_temp.mk(array[1, 2, 3], array[1, 2, 5], array['P', 'C', '1B']),
      pg_temp.mk(array[1, 2, 3], array[1, 2, 4], array['P', 'C', 'SS']))$$,
  '40001', null, 'LIN adm: the same players at another position are a different set');
select throws_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(1),
      pg_temp.mk(array[1, 2, 3], array[1, 2, 5], array['P', 'C', '1B']),
      pg_temp.mk(array[1, 2], array[1, 2], array['P', 'C']))$$,
  '40001', null, 'LIN adm: a subset of the stored slots is a different set');
select lives_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(1),
      pg_temp.mk(array[1, 2, 3], array[1, 2, 5], array['P', 'C', '1B']),
      (select jsonb_agg(e order by (e ->> 'batting_order')::int desc)
         from jsonb_array_elements(pg_temp.slots(2, 1)) e))$$,
  'LIN adm: the matching set in another order saves');
select is(pg_temp.lineup(2, 1), '1:01:P,2:02:C,3:05:1B,4:21:2B,5:22:3B,6:23:SS,7:24:LF,8:25:CF,9:26:RF', 'LIN: the team admin''s lineup is stored');

select lives_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(1),
      pg_temp.mk(array[1, 2, 3], array[1, 2, 3], array['P', 'C', '1B']))$$,
  'LIN adm: without expected slots the save is not checked');
select throws_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(1), '[]'::jsonb, '{}'::jsonb)$$,
  '22023', null, 'LIN adm: expected slots that are not an array are 22023');

-- T2's lineup saved from its own slots, taken before T1 changed: not blocked.
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(2),
      pg_temp.mk(array[1, 2, 3], array[7, 8, 10], array['P', 'C', '1B']), pg_temp.kept('t2')::jsonb)$$,
  'LIN mgr: one team''s saves never block the other team''s');
select is(pg_temp.lineup(2, 2), '1:07:P,2:08:C,3:10:1B,4:31:2B,5:32:3B,6:33:SS,7:34:LF,8:35:CF,9:36:RF', 'LIN: T2''s lineup is stored');

-- League staff: stale is refused, current saves.
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(2),
      pg_temp.mk(array[1, 2, 3], array[7, 8, 11], array['P', 'C', '1B']), pg_temp.kept('t2')::jsonb)$$,
  '40001', null, 'LIN comm: staff get the same refusal from a stale set');
select lives_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(2), '[]'::jsonb, pg_temp.slots(2, 2))$$,
  'LIN comm: staff clear T2''s lineup from the current set');
select lives_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(2),
      pg_temp.mk(array[1, 2, 3], array[7, 8, 9], array['P', 'C', '1B']), '[]'::jsonb)$$,
  'LIN comm: an empty expected set matches an empty lineup');

-- T2 is back to its first lineup (P7, P8, P9), so kept('t2') matches it again: the league
-- admin saves from it, after which kept('t2') is stale for both him and the super admin.
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(2),
      pg_temp.mk(array[1, 2, 3], array[7, 8, 11], array['P', 'C', '1B']), pg_temp.slots(2, 2))$$,
  'LIN ladmin: a league admin saves from the current set');
select throws_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(2),
      pg_temp.mk(array[1, 2, 3], array[7, 8, 12], array['P', 'C', '1B']), pg_temp.kept('t2')::jsonb)$$,
  '40001', 'lineup changed', 'LIN ladmin: and is refused from a stale set');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(2),
      pg_temp.mk(array[1, 2, 3], array[7, 8, 12], array['P', 'C', '1B']), pg_temp.kept('t2')::jsonb)$$,
  '40001', 'lineup changed', 'LIN super: a super admin is refused from a stale set');
select lives_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(2),
      pg_temp.mk(array[1, 2, 3], array[7, 8, 12], array['P', 'C', '1B']), pg_temp.slots(2, 2))$$,
  'LIN super: and saves from the current set');
select is(pg_temp.lineup(2, 2), '1:07:P,2:08:C,3:12:1B,4:31:2B,5:32:3B,6:33:SS,7:34:LF,8:35:CF,9:36:RF', 'LIN: the super admin''s lineup is stored');

-- The permission check still comes first.
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(1), '[]'::jsonb, '[]'::jsonb)$$,
  '42501', null, 'LIN lview: a viewer is refused before any version check');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000008","role":"authenticated"}';
select throws_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(1), '[]'::jsonb, '[]'::jsonb)$$,
  '42501', null, 'LIN other: so is another league''s commissioner');
set local request.jwt.claims = '{"sub":"26000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok(
  $$select public.save_lineup(pg_temp.g(2), pg_temp.t(1), '[]'::jsonb, '[]'::jsonb)$$,
  '42501', null, 'LIN omgr: and a viewer (was the other team''s manager), for T1''s lineup');
select is(pg_temp.lineup(2, 1), '1:01:P,2:02:C,3:03:1B,4:21:2B,5:22:3B,6:23:SS,7:24:LF,8:25:CF,9:26:RF', 'LIN: T1''s lineup is unchanged by the refusals');

select * from finish();
rollback;
