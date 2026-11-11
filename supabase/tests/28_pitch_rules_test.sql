-- ============================================================
-- Phase 4, Task 4: pitch counts, the pitch limit, rest days and the staff
-- rest override (20261026000400_pitch_rules.sql).
--
--   FN     Signatures, security and grants: start_game(uuid, text),
--          substitute(…, p_rest_override_reason), game_pitcher_rest, the
--          private helpers, the rules guard trigger, and the
--          pitcher_rest_overrides table (grants, RLS, CHECK, unique key,
--          team-in-game and same-league triggers).
--   LOCAL  "league-local game date": a 19:00 game in Los Angeles on
--          2026-06-10 (02:00 UTC on the 11th) counts on the 10th.
--   WORK   70 pitches on the 10th: eligible on 2026-06-15. A start on the
--          14th is 55000 "must rest" and writes nothing; game_pitcher_rest
--          lists him; the 15th is allowed.
--   LIMIT  "limit reached mid-batter" (limit 85): the 85th pitch leaves a
--          3-1 count and the at-bat goes on, the 86th is accepted and ends
--          it; then a pitch, an intentional walk, an HBP and a ball in play
--          are 55000 "pitch limit reached", a stolen base is not; a change
--          lifts it, undoing the change brings it back, and bringing the
--          same pitcher back in is "pitch limit reached". get_game_state's
--          pitcher, pitch_limit, rest_rules and pitcher_change_required.
--   OVR    "override per persona": super admin, commissioner and league
--          admin override with a reason (trimmed, 1-200 characters, stored
--          with who); the scorer team's manager and team admin get 42501;
--          the other team's manager, a viewer and another league's member
--          get P0002; blank and 201 characters are 22023; a reason for a
--          pitcher who is not resting writes nothing; a pitching change to a
--          resting pitcher with a staff reason succeeds, and the row covers
--          re-entry after an undo. The version and roster checks come first.
--          substitute with a reason: a viewer and another league's member get
--          P0002; a super admin's pitching change to a resting pitcher with a
--          reason succeeds and stores his row.
--   RLS    Direct writes to pitcher_rest_overrides: staff (league admin,
--          super admin) may insert; a team admin, the other team's manager, a
--          viewer and another league's member may not; nobody updates or
--          deletes; a viewer reads, another league does not.
--   SNAP   A malformed snapshot: rest_rules [] and no pitch limit.
--
-- Personas (28000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 super   02 comm   03 ladmin   04 lview (L1 viewer)
--   05 mgr     T1 manager (T1 is home and scorer of every game)
--   06 adm     T1 team_admin
--   07 omgr    T2 manager (the other team)
--   08 other   L2 commissioner only
--
-- L1 (28a...01, America/Los_Angeles) with ruleset 28f...01: limit 85, ladder
-- 66:4 51:3 36:2 21:1. L2 28a...02. S1 28b...01. Teams T1, T2, T3 (28d...0N;
-- T3 plays no game). Players 28c...NN: P1-P6 on T1, P7-P12 on T2 in S1, P13
-- in L2.
-- Games (T1 home, T2 away), local dates at 19:00 Los Angeles:
--   G1 06-10   G2 06-14   G3 06-15   G4 06-12   G5 06-13   G6 06-14
--   G7 06-11 (no lineups; the SQL-writer check)
--   Lineups T1: 1 P1 P, 2 P2 C, 3 P3 1B, 4 P4 SS (G4: P2 P, P1 C);
--           T2: 1 P7 P, 2 P8 C, 3 P9 1B, 4 P10 SS.
-- T2 bats first (top), so T1's pitcher is on the mound at the start.
-- ============================================================

begin;
select plan(100);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('28000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('pitchrules-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 8) as n;
update public.profiles set is_super_admin = true where id = '28000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name, timezone) values
  ('28a00000-0000-0000-0000-000000000001', 'Pitch Rules One', 'America/Los_Angeles'),
  ('28a00000-0000-0000-0000-000000000002', 'Pitch Rules Two', 'America/New_York');
insert into public.rulesets (id, league_id, name, max_pitches_per_outing, pitch_count_rest_rules) values
  ('28f00000-0000-0000-0000-000000000001', '28a00000-0000-0000-0000-000000000001', 'R1', 85,
   '[{"min_pitches":66,"rest_days":4},{"min_pitches":51,"rest_days":3},{"min_pitches":36,"rest_days":2},{"min_pitches":21,"rest_days":1}]');
update public.leagues set ruleset_id = '28f00000-0000-0000-0000-000000000001'
 where id = '28a00000-0000-0000-0000-000000000001';
insert into public.seasons (id, league_id, name, is_current) values
  ('28b00000-0000-0000-0000-000000000001', '28a00000-0000-0000-0000-000000000001', 'S1', true);
insert into public.teams (id, league_id, name) values
  ('28d00000-0000-0000-0000-000000000001', '28a00000-0000-0000-0000-000000000001', 'T1'),
  ('28d00000-0000-0000-0000-000000000002', '28a00000-0000-0000-0000-000000000001', 'T2'),
  ('28d00000-0000-0000-0000-000000000003', '28a00000-0000-0000-0000-000000000001', 'T3');

insert into public.league_memberships (league_id, user_id, role) values
  ('28a00000-0000-0000-0000-000000000001', '28000000-0000-0000-0000-000000000002', 'owner'),
  ('28a00000-0000-0000-0000-000000000001', '28000000-0000-0000-0000-000000000003', 'owner'),
  ('28a00000-0000-0000-0000-000000000001', '28000000-0000-0000-0000-000000000004', 'viewer'),
  ('28a00000-0000-0000-0000-000000000002', '28000000-0000-0000-0000-000000000008', 'owner');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('28d00000-0000-0000-0000-000000000001', '28000000-0000-0000-0000-000000000005', 'manager'),
  ('28d00000-0000-0000-0000-000000000001', '28000000-0000-0000-0000-000000000006', 'team_admin'),
  ('28d00000-0000-0000-0000-000000000002', '28000000-0000-0000-0000-000000000007', 'viewer')) v(tm, u, r)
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
select format('28c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       case when n <= 12 then '28a00000-0000-0000-0000-000000000001'::uuid
            else '28a00000-0000-0000-0000-000000000002'::uuid end,
       'P', n::text
from generate_series(1, 13) as n;

insert into public.roster_entries (team_id, season_id, player_id)
select case when n <= 6 then '28d00000-0000-0000-0000-000000000001'::uuid
            else '28d00000-0000-0000-0000-000000000002'::uuid end,
       '28b00000-0000-0000-0000-000000000001',
       format('28c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 12) as n;

-- 19:00 in Los Angeles (PDT, UTC-7) is 02:00 UTC the next day.
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select format('28e00000-0000-0000-0000-0000000000%s', lpad(x.n::text, 2, '0'))::uuid,
       '28a00000-0000-0000-0000-000000000001', '28b00000-0000-0000-0000-000000000001',
       '28d00000-0000-0000-0000-000000000001', '28d00000-0000-0000-0000-000000000002',
       (x.local_day::date + 1)::timestamp at time zone 'UTC' + interval '2 hours'
from (values (1, '2026-06-10'), (2, '2026-06-14'), (3, '2026-06-15'), (4, '2026-06-12'),
             (5, '2026-06-13'), (6, '2026-06-14'), (7, '2026-06-11')) as x(n, local_day);

create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('28c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g(p_n int) returns uuid language sql immutable as $$
  select format('28e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('28d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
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
select pg_temp.g(gs.g), pg_temp.t(x.t), x.o, pg_temp.p(x.p), x.pos
from (values (1), (2), (3), (5), (6)) as gs(g)
cross join (values
  (1, 1, 1, 'P'), (1, 2, 2, 'C'), (1, 3, 3, '1B'), (1, 4, 4, 'SS'),
  (2, 1, 7, 'P'), (2, 2, 8, 'C'), (2, 3, 9, '1B'), (2, 4, 10, 'SS')) as x(t, o, p, pos)
union all
select pg_temp.g(4), pg_temp.t(x.t), x.o, pg_temp.p(x.p), x.pos
from (values
  (1, 1, 2, 'P'), (1, 2, 1, 'C'), (1, 3, 3, '1B'), (1, 4, 4, 'SS'),
  (2, 1, 7, 'P'), (2, 2, 8, 'C'), (2, 3, 9, '1B'), (2, 4, 10, 'SS')) as x(t, o, p, pos);
select pg_temp.topup();

-- Pitch outcomes: a strikeout with n fouls after two called strikes.
create function pg_temp.k(p_fouls int) returns text[] language sql immutable as $$
  select array['called_strike', 'called_strike'] || array_fill('foul'::text, array[p_fouls])
         || array['swinging_strike'];
$$;
-- Throw the outcomes in order, as the current caller; the last state.
create function pg_temp.throw(p_g int, p_outcomes text[]) returns jsonb language plpgsql as $$
declare
  v_o text;
  v_s jsonb;
begin
  foreach v_o in array p_outcomes loop
    v_s := public.record_pitch(pg_temp.g(p_g), v_o);
  end loop;
  return v_s;
end;
$$;
-- The pitch-rule part of a state: "balls-strikes pa:open p:pitcher/pitches req:required".
create function pg_temp.sum(p_s jsonb) returns text language sql immutable as $$
  select format('%s-%s pa:%s p:%s/%s req:%s', p_s ->> 'balls', p_s ->> 'strikes', p_s ->> 'pa_open',
                right(p_s -> 'pitcher' ->> 'player_id', 2), p_s -> 'pitcher' ->> 'pitches',
                p_s ->> 'pitcher_change_required');
$$;
create function pg_temp.state(p_g int) returns text language sql as $$
  select pg_temp.sum(public.get_game_state(pg_temp.g(p_g)));
$$;
create function pg_temp.sub(p_g int, p_out int, p_in int, p_reason text default null) returns jsonb
language plpgsql as $$
begin
  return public.substitute(pg_temp.g(p_g), pg_temp.t(1), pg_temp.p(p_out), pg_temp.p(p_in),
                           'pitching_change', null, null, p_reason);
end;
$$;

-- Read as postgres, whatever the caller's RLS shows.
create function pg_temp.wl(p_g int, p_p int) returns text language sql security definer as $$
  select format('%s/%s/%s/%s', w.game_date, w.pitches_thrown, w.rest_days_required, w.eligible_to_pitch_on)
    from public.v_pitcher_workload w where w.game_id = pg_temp.g(p_g) and w.pitcher_id = pg_temp.p(p_p);
$$;
create function pg_temp.ovr(p_g int) returns text language sql security definer as $$
  select coalesce(string_agg(format('%s:%s:%s:%s', right(o.pitcher_id::text, 2), right(o.team_id::text, 2),
                                    o.reason, right(o.created_by::text, 2)), ',' order by o.pitcher_id), '')
    from public.pitcher_rest_overrides o where o.game_id = pg_temp.g(p_g);
$$;
create function pg_temp.live(p_g int) returns int language sql security definer as $$
  select count(*)::int from public.game_events where game_id = pg_temp.g(p_g) and undone_at is null;
$$;
create function pg_temp.status(p_g int) returns text language sql security definer as $$
  select status from public.games where id = pg_temp.g(p_g);
$$;
create function pg_temp.v(p_g int) returns bigint language sql security definer as $$
  select state_version from public.games where id = pg_temp.g(p_g);
$$;
create function pg_temp.keep(p_name text, p_value text) returns text language sql as $$
  select set_config('pr.' || p_name, p_value, true);
$$;
create function pg_temp.kept(p_name text) returns text language sql stable as $$
  select current_setting('pr.' || p_name);
$$;
create function pg_temp.rest(p_g int) returns text language sql as $$
  select coalesce(string_agg(format('%s:%s:%s', right(r.team_id::text, 2), right(r.player_id::text, 2), r.eligible_on),
                             ',' order by r.team_id, r.player_id), '')
    from public.game_pitcher_rest(pg_temp.g(p_g)) r;
$$;
grant execute on function pg_temp.p(int), pg_temp.g(int), pg_temp.t(int), pg_temp.k(int),
  pg_temp.throw(int, text[]), pg_temp.sum(jsonb), pg_temp.state(int), pg_temp.sub(int, int, int, text),
  pg_temp.wl(int, int), pg_temp.ovr(int), pg_temp.live(int), pg_temp.status(int), pg_temp.v(int),
  pg_temp.rest(int), pg_temp.keep(text, text), pg_temp.kept(text)
  to authenticated;

-- ============================================================
-- FN (as postgres)
-- ============================================================
select ok(
  (select not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and p.pronargdefaults = 1
          and p.proargnames = array['p_game_id', 'p_rest_override_reason']
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
          and not has_function_privilege('public', p.oid, 'execute')
     from pg_proc p where p.oid = to_regprocedure('public.start_game(uuid, text)')),
  'FN: start_game(p_game_id, p_rest_override_reason default null), invoker, path pinned, authenticated only');
select ok(
  (select not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and p.proargnames[8] = 'p_rest_override_reason' and p.pronargdefaults = 3
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
          and not has_function_privilege('public', p.oid, 'execute')
     from pg_proc p
    where p.oid = to_regprocedure('public.substitute(uuid, uuid, uuid, uuid, text, text, bigint, text)')),
  'FN: substitute takes p_rest_override_reason last, invoker, path pinned, authenticated only');
select is(
  (select string_agg(p.proname || ':' || p.pronargs, ',' order by p.proname)
     from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('start_game', 'substitute')),
  'start_game:2,substitute:8', 'FN: start_game and substitute have one overload each');
select ok(
  (select not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
          and not has_function_privilege('public', p.oid, 'execute')
     from pg_proc p where p.oid = to_regprocedure('public.game_pitcher_rest(uuid)')),
  'FN: game_pitcher_rest(uuid), invoker, path pinned, authenticated only');
select is(
  (select count(*)::int from pg_proc p
    where p.oid in (to_regprocedure('private.game_local_date(uuid)'),
                    to_regprocedure('private.pitcher_game_pitches(uuid, uuid)'),
                    to_regprocedure('private.pitch_limit(uuid)'),
                    to_regprocedure('private.pitcher_change_required(uuid)'),
                    to_regprocedure('private.pitcher_rest_until(uuid, uuid)'))
      and not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
      and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute')),
  5, 'FN: the five private helpers exist, invoker, path pinned, authenticated only');
select ok(
  (select p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and not has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
          and not has_function_privilege('public', p.oid, 'execute')
     from pg_proc p where p.oid = to_regprocedure('public.pitching_appearances_rules_guard()')),
  'FN: pitching_appearances_rules_guard is definer with EXECUTE revoked from everyone');
select ok(
  exists (select 1 from pg_trigger tg
           where tg.tgrelid = 'public.pitching_appearances'::regclass
             and tg.tgname = 'pitching_appearances_rules_guard'
             and tg.tgtype & 2 = 2 and tg.tgtype & 4 = 4 and tg.tgtype & (8 | 16) = 0),
  'FN: pitching_appearances_rules_guard fires BEFORE INSERT only');
select ok(
  has_table_privilege('authenticated', 'public.pitcher_rest_overrides', 'select')
  and has_table_privilege('authenticated', 'public.pitcher_rest_overrides', 'insert')
  and not has_table_privilege('authenticated', 'public.pitcher_rest_overrides', 'update')
  and not has_table_privilege('authenticated', 'public.pitcher_rest_overrides', 'delete')
  and not has_table_privilege('anon', 'public.pitcher_rest_overrides', 'select')
  and not has_table_privilege('anon', 'public.pitcher_rest_overrides', 'insert')
  and (select c.relrowsecurity from pg_class c where c.oid = 'public.pitcher_rest_overrides'::regclass),
  'FN: pitcher_rest_overrides: RLS on, authenticated selects and inserts only, anon nothing');
select throws_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(1), pg_temp.t(1), pg_temp.p(1), E' \u00a0\t ')$$,
  '23514', null, 'FN: a reason that is blank after the trim set fails the CHECK');
select throws_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(1), pg_temp.t(1), pg_temp.p(1), repeat('x', 201))$$,
  '23514', null, 'FN: a 201-character reason fails the CHECK');
select throws_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(1), pg_temp.t(3), pg_temp.p(1), 'x')$$,
  '23514', null, 'FN: a team that is not in the game is 23514');
select throws_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(1), pg_temp.t(1), pg_temp.p(13), 'x')$$,
  '23514', null, 'FN: a pitcher from another league is 23514');
select throws_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(7), pg_temp.t(1), pg_temp.p(1), 'a'), (pg_temp.g(7), pg_temp.t(1), pg_temp.p(1), 'b')$$,
  '23505', null, 'FN: one override per game and pitcher');

-- ============================================================
-- LOCAL
-- ============================================================
select is(private.game_local_date(pg_temp.g(1)), '2026-06-10'::date,
  'LOCAL: a 19:00 Los Angeles game on 2026-06-10 (02:00 UTC on the 11th) is on 2026-06-10');
select is((select (scheduled_at at time zone 'UTC')::date from public.games where id = pg_temp.g(1)), '2026-06-11'::date,
  'LOCAL: (its UTC date is the 11th)');

-- ============================================================
-- WORK, as T1's manager
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(1))$$, 'WORK: start G1 on the 10th');
select is(pg_temp.sum(pg_temp.throw(1, pg_temp.k(30) || pg_temp.k(30) || pg_temp.k(1))),
  '0-0 pa:false p:07/0 req:false', 'WORK: P1 throws 70 pitches for three outs; P7 takes the mound');
select lives_ok($$select public.end_game(pg_temp.g(1))$$, 'WORK: end G1');
select is(pg_temp.wl(1, 1), '2026-06-10/70/4/2026-06-15',
  'WORK: 70 pitches on the league-local 10th: 4 rest days, eligible on the 15th');
select is(pg_temp.wl(1, 7), '2026-06-10/0/0/2026-06-10',
  'WORK: P7 threw no pitch: he may pitch again on the 10th (D-51)');

select throws_ok($$select public.start_game(pg_temp.g(2))$$,
  '55000', 'pitcher 28c00000-0000-0000-0000-000000000001 must rest: eligible on 2026-06-15',
  'WORK: a start on the 14th is refused: P1 must rest');
select is(pg_temp.status(2) || '/' || pg_temp.live(2), 'scheduled/0', 'WORK: the refused start wrote nothing');
select is(pg_temp.rest(2), '01:01:2026-06-15', 'WORK: game_pitcher_rest lists P1 with his date');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.rest(2), '01:01:2026-06-15', 'WORK: a viewer reads game_pitcher_rest');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000008","role":"authenticated"}';
select throws_ok($$select pg_temp.rest(2)$$, 'P0002', null,
  'WORK: another league''s member gets P0002 from game_pitcher_rest');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(3))$$, 'WORK: a start on the 15th is allowed');

-- ============================================================
-- LIMIT on G3 (limit 85), as T1's manager. "limit reached mid-batter"
-- ============================================================
select is(pg_temp.sum(pg_temp.throw(3, pg_temp.k(78))), '0-0 pa:false p:01/81 req:false',
  'LIMIT: P1 strikes out P7 on 81 pitches');
select is(pg_temp.sum(pg_temp.throw(3, array['ball', 'ball', 'called_strike'])), '2-1 pa:true p:01/84 req:false',
  'LIMIT: 84 pitches, a 2-1 count on P8');
select is(pg_temp.sum(pg_temp.throw(3, array['ball'])), '3-1 pa:true p:01/85 req:false',
  'LIMIT: the 85th pitch is a ball; the at-bat continues at 3-1');
select is((public.get_game_state(pg_temp.g(3)) ->> 'pitch_limit')::int, 85, 'LIMIT: get_game_state pitch_limit is 85');
select is(public.get_game_state(pg_temp.g(3)) -> 'rest_rules',
  '[{"min_pitches":66,"rest_days":4},{"min_pitches":51,"rest_days":3},{"min_pitches":36,"rest_days":2},{"min_pitches":21,"rest_days":1}]'::jsonb,
  'LIMIT: get_game_state rest_rules is the snapshot ladder');
select is((public.get_game_state(pg_temp.g(3)) -> 'pitcher' ->> 'pitches')::int,
  (select w.pitches_thrown::int from public.v_pitcher_workload w where w.game_id = pg_temp.g(3) and w.pitcher_id = pg_temp.p(1)),
  'LIMIT: pitcher.pitches matches v_pitcher_workload.pitches_thrown');
select is(pg_temp.sum(pg_temp.throw(3, array['ball'])), '0-0 pa:false p:01/86 req:true',
  'LIMIT: the 86th pitch is accepted and walks P8; now a change is required');

select pg_temp.keep('v3', pg_temp.v(3)::text);
select throws_ok($$select public.record_pitch(pg_temp.g(3), 'ball')$$,
  '55000', 'pitch limit reached: change pitchers before the next batter', 'LIMIT: the next pitch is refused');
select throws_ok($$select public.record_free_base(pg_temp.g(3), 'intentional_walk')$$,
  '55000', 'pitch limit reached: change pitchers before the next batter', 'LIMIT: so is an intentional walk');
select throws_ok($$select public.record_free_base(pg_temp.g(3), 'hbp')$$,
  '55000', 'pitch limit reached: change pitchers before the next batter', 'LIMIT: and a hit by pitch');
select throws_ok(
  $$select public.record_ball_in_play(pg_temp.g(3), 'groundout', 'ground', null, null, null, null, '[]'::jsonb)$$,
  '55000', 'pitch limit reached: change pitchers before the next batter', 'LIMIT: and a ball in play');
select is(pg_temp.v(3), pg_temp.kept('v3')::bigint, 'LIMIT: the refused calls wrote nothing');
select lives_ok(
  $$select public.record_runner_event(pg_temp.g(3), 'stolen_base',
      jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(8), 'from_base', 1, 'to_base', 2, 'is_out', false)))$$,
  'LIMIT: a stolen base is still accepted');
select is(pg_temp.state(3), '0-0 pa:false p:01/86 req:true', 'LIMIT: and the change is still required');

select is(pg_temp.sum(pg_temp.sub(3, 1, 5)), '0-0 pa:false p:05/0 req:false', 'LIMIT: P5 relieves P1');
select is(pg_temp.sum(pg_temp.throw(3, array['ball'])), '1-0 pa:true p:05/1 req:false',
  'LIMIT: pitches are accepted again');
select lives_ok($$select public.undo_last(pg_temp.g(3))$$, 'LIMIT: undo the pitch');
select is(pg_temp.sum(public.undo_last(pg_temp.g(3))), '0-0 pa:false p:01/86 req:true',
  'LIMIT: undo the change: P1 is back and a change is required again');
select throws_ok($$select public.record_pitch(pg_temp.g(3), 'ball')$$,
  '55000', 'pitch limit reached: change pitchers before the next batter', 'LIMIT: so the next pitch is refused again');
select lives_ok($$select pg_temp.sub(3, 1, 5)$$, 'LIMIT: P5 relieves P1 again');
select throws_ok($$select pg_temp.sub(3, 5, 1)$$,
  '55000', 'pitch limit reached: pitcher 28c00000-0000-0000-0000-000000000001 has thrown 86 pitches in this game (limit 85)',
  'LIMIT: bringing P1 back in is refused');

-- ============================================================
-- OVR: "override per persona"
-- ============================================================
-- G4 on the 12th: P2 starts for T1, P7 for T2; neither is resting.
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(4), 'Rainout makeup')$$,
  'OVR super: the super admin starts G4 with a reason');
select is(pg_temp.ovr(4), '', 'OVR: a reason for pitchers who are not resting writes nothing');

set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select pg_temp.sub(4, 2, 1)$$,
  '55000', 'pitcher 28c00000-0000-0000-0000-000000000001 must rest: eligible on 2026-06-15',
  'OVR mgr: a pitching change to resting P1 is refused');
-- The exact wording is pinned: the app matches it (REST_OVERRIDE_STAFF_ONLY_PHRASE and
-- REST_REASON_PHRASE in src/lib/pitch-rules.ts, read by startGameErrorMessage in src/lib/lineup.ts;
-- substitutionErrorMessage in src/lib/substitution.ts; "must rest" and "pitch limit reached" in
-- src/lib/scoring-errors.ts and src/lib/substitution.ts).
select throws_ok($$select pg_temp.sub(4, 2, 1, 'Needed')$$, '42501', 'only league staff may override a pitcher''s rest',
  'OVR mgr: the scorer team''s manager may not override');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select pg_temp.sub(4, 2, 1, 'Needed')$$, '42501', 'only league staff may override a pitcher''s rest',
  'OVR adm: the scorer team''s team admin may not override');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.substitute(pg_temp.g(4), pg_temp.t(1), pg_temp.p(2), pg_temp.p(1), 'pitching_change', null,
      pg_temp.v(4) - 1, 'Needed')$$,
  '40001', null, 'OVR comm: a stale version is still 40001 first');
select throws_ok($$select pg_temp.sub(4, 2, 7, 'Needed')$$, '22023',
  'player 28c00000-0000-0000-0000-000000000007 is not active on this team''s roster in the game''s season',
  'OVR comm: and the roster check still comes before the override');
select throws_ok($$select pg_temp.sub(4, 2, 1, '   ')$$, '22023', 'a rest override reason must be 1 to 200 characters',
  'OVR comm: a blank reason is refused');
select throws_ok($$select pg_temp.sub(4, 2, 1, repeat('x', 201))$$, '22023', 'a rest override reason must be 1 to 200 characters',
  'OVR comm: a 201-character reason is refused');
select throws_ok(
  $$select public.substitute(pg_temp.g(4), pg_temp.t(1), pg_temp.p(3), pg_temp.p(6), 'defensive', '1B', null, 'Needed')$$,
  '22023', null, 'OVR comm: a reason on a substitution that is not a pitching change is 22023');
select is(pg_temp.sum(pg_temp.sub(4, 2, 1, 'Ace needed')), '0-0 pa:false p:01/0 req:false',
  'OVR comm: a pitching change to resting P1 with a staff reason succeeds');
select is(pg_temp.ovr(4), '01:01:Ace needed:02', 'OVR comm: the override row has the pitcher, team, reason and who');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.undo_last(pg_temp.g(4))$$, 'OVR mgr: undo the change');
select is(pg_temp.sum(pg_temp.sub(4, 2, 1)), '0-0 pa:false p:01/0 req:false',
  'OVR mgr: redoing it needs no reason: the override row covers re-entry after an undo');
select is(pg_temp.ovr(4), '01:01:Ace needed:02', 'OVR: still one override row');

-- substitute with a reason, for the personas who may not score G4 and a super admin.
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select pg_temp.sub(4, 1, 2, 'Needed')$$, 'P0002', null,
  'OVR lview: a viewer''s substitute with a reason gets P0002');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000008","role":"authenticated"}';
select throws_ok($$select pg_temp.sub(4, 1, 2, 'Needed')$$, 'P0002', null,
  'OVR other: so does another league''s commissioner''s');
-- Drop the commissioner's row (as postgres) so P1 needs a reason again, then the super admin
-- undoes the change to P1 and makes it himself.
reset role;
set local request.jwt.claims = '';
delete from public.pitcher_rest_overrides where game_id = pg_temp.g(4);
set local role authenticated;
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.undo_last(pg_temp.g(4))$$, 'OVR super: undo the change, P2 is back');
select is(pg_temp.sum(pg_temp.sub(4, 2, 1, 'Super call')), '0-0 pa:false p:01/0 req:false',
  'OVR super: a pitching change to resting P1 with a super admin''s reason succeeds');
select is(pg_temp.ovr(4), '01:01:Super call:01', 'OVR super: the row has his reason and his id');

-- G5 on the 13th and G6 on the 14th: P1 is resting until the 15th.
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(5), E'  \u00a0Playoff game \t ')$$,
  'OVR comm: the commissioner starts G5 with a padded reason');
select is(pg_temp.ovr(5), '01:01:Playoff game:02', 'OVR comm: the row stores the trimmed reason, who and the pitcher');
select ok((select o.created_at is not null from public.pitcher_rest_overrides o where o.game_id = pg_temp.g(5)),
  'OVR comm: and when');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(6), '   District rule   ')$$,
  'OVR ladmin: the league admin starts G6 with a padded reason');
select is(pg_temp.ovr(6), '01:01:District rule:03', 'OVR ladmin: the row stores the trimmed reason, who and the pitcher');

-- G2 on the 14th: P1 rests until the 15th, and P7 throws a pitch in G6 the same day
-- (with pitch rules, one pitch rules out a second game that day; D-51).
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000005","role":"authenticated"}';
select pg_temp.throw(6, pg_temp.k(0) || pg_temp.k(0) || pg_temp.k(0) || array['ball']);
select throws_ok($$select public.start_game(pg_temp.g(2), 'Needed')$$, '42501', null,
  'OVR mgr: the scorer team''s manager starting with a reason gets 42501');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.start_game(pg_temp.g(2), 'Needed')$$, '42501', null,
  'OVR adm: the scorer team''s team admin starting with a reason gets 42501');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select public.start_game(pg_temp.g(2), 'Needed')$$, 'P0002', null,
  'OVR omgr: a viewer (was the other team''s manager) gets P0002');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select public.start_game(pg_temp.g(2), 'Needed')$$, 'P0002', null,
  'OVR lview: a viewer gets P0002');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000008","role":"authenticated"}';
select throws_ok($$select public.start_game(pg_temp.g(2), 'Needed')$$, 'P0002', null,
  'OVR other: another league''s commissioner gets P0002');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.start_game(pg_temp.g(2), E' \u00a0 ')$$, '22023', null,
  'OVR comm: a reason that is blank after trimming is 22023');
select throws_ok($$select public.start_game(pg_temp.g(2), repeat('x', 201))$$, '22023', null,
  'OVR comm: a 201-character reason is 22023');
select is(pg_temp.status(2) || '/' || pg_temp.live(2) || '/' || pg_temp.ovr(2), 'scheduled/0/',
  'OVR: the refused starts wrote nothing');
select lives_ok($$select public.start_game(pg_temp.g(2), repeat('y', 200))$$,
  'OVR comm: a 200-character reason is accepted');
select is((select string_agg(right(o.pitcher_id::text, 2) || ':' || char_length(o.reason), ',' order by o.pitcher_id)
             from public.pitcher_rest_overrides o where o.game_id = pg_temp.g(2)),
  '01:200,07:200', 'OVR comm: one row for each incoming pitcher who is resting');

-- ============================================================
-- SNAP: a malformed snapshot, as the commissioner (staff may edit a game row)
-- ============================================================
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000002","role":"authenticated"}';
update public.games
   set ruleset_snapshot = '{"pitch_count_rest_rules":{"oops":true},"max_pitches_per_outing":"85"}'::jsonb
 where id = pg_temp.g(3);
select is(public.get_game_state(pg_temp.g(3)) -> 'rest_rules', '[]'::jsonb, 'SNAP: a non-array ladder is []');
select is(public.get_game_state(pg_temp.g(3)) -> 'pitch_limit', 'null'::jsonb, 'SNAP: a non-number limit is no limit');
select is((public.get_game_state(pg_temp.g(3)) -> 'pitcher_change_required')::boolean, false,
  'SNAP: and no change is required');


-- ============================================================
-- The guard binds SQL writers too (as postgres). G7 is on the 11th.
-- ============================================================
reset role;
set local request.jwt.claims = '';
select throws_ok(
  $$with e as (insert into public.game_events (game_id, seq, event_type) values (pg_temp.g(7), 1, 'game_start') returning id)
    insert into public.pitching_appearances (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    select pg_temp.g(7), pg_temp.t(1), pg_temp.p(1), e.id, 1 from e$$,
  '55000', 'pitcher 28c00000-0000-0000-0000-000000000001 must rest: eligible on 2026-06-15',
  'GUARD: a direct insert of a resting pitcher with no override is refused for SQL too');
set local role authenticated;

-- ============================================================
-- RLS: direct writes to pitcher_rest_overrides
-- ============================================================
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(7), pg_temp.t(1), pg_temp.p(1), 'Direct')$$,
  '42501', null, 'RLS adm: a team admin''s direct insert is refused');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(7), pg_temp.t(2), pg_temp.p(7), 'Direct')$$,
  '42501', null, 'RLS omgr: a viewer (was the other team''s manager)''s direct insert is refused');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason, created_by)
    values (pg_temp.g(7), pg_temp.t(1), pg_temp.p(1), 'Direct', '28000000-0000-0000-0000-000000000002')$$,
  '42501', null, 'RLS ladmin: an override in someone else''s name is refused');
select lives_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(7), pg_temp.t(1), pg_temp.p(1), 'Direct')$$,
  'RLS ladmin: league staff may insert directly');
select is(pg_temp.ovr(7), '01:01:Direct:03', 'RLS ladmin: created_by defaults to the caller');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(7), pg_temp.t(2), pg_temp.p(7), 'Direct')$$,
  '42501', null, 'RLS lview: a viewer''s direct insert is refused');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000008","role":"authenticated"}';
select throws_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(7), pg_temp.t(2), pg_temp.p(7), 'Direct')$$,
  '42501', null, 'RLS other: another league''s commissioner''s direct insert is refused');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$update public.pitcher_rest_overrides set reason = 'Changed' where game_id = pg_temp.g(7)$$,
  '42501', null, 'RLS comm: nobody updates an override');
select throws_ok($$delete from public.pitcher_rest_overrides where game_id = pg_temp.g(7)$$,
  '42501', null, 'RLS comm: nobody deletes an override');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.pitcher_rest_overrides), 6, 'RLS lview: a viewer reads the league''s overrides');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is((select count(*)::int from public.pitcher_rest_overrides), 0, 'RLS other: another league reads none');
set local request.jwt.claims = '{"sub":"28000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (pg_temp.g(7), pg_temp.t(2), pg_temp.p(7), 'Direct')$$,
  'RLS super: a super admin may insert directly');
select is(pg_temp.ovr(7), '01:01:Direct:03,07:02:Direct:01', 'RLS super: his row is stored in his name');

-- With ladmin's override row (RLS above), the same insert passes.
reset role;
set local request.jwt.claims = '';
select lives_ok(
  $$with e as (insert into public.game_events (game_id, seq, event_type) values (pg_temp.g(7), 1, 'game_start') returning id)
    insert into public.pitching_appearances (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    select pg_temp.g(7), pg_temp.t(1), pg_temp.p(1), e.id, 1 from e$$,
  'GUARD: with an override row the same insert passes');

select * from finish();
rollback;
