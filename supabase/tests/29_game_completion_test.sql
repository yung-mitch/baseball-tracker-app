-- ============================================================
-- Phase 4, Task 5: the end-of-game suggestion and forfeiting a started game
-- (20261026000500_game_completion.sql), plus the two Task 4 refinements.
--
--   FN      private.game_end_reason: invoker, path pinned, authenticated
--           only. pitch_limit accepts an integral number such as 85.0.
--   END     "end_reason table" (R 6, mercy on, D 10, A 4). Every case is
--           built with the scoring RPCs: runs are solo home runs, outs are
--           strikeouts. Mercy after the top of the 4th (home ahead), after
--           the bottom only (away ahead), reached mid-bottom; regulation
--           after the top of the 6th, a walk-off lead, a tie going to extra
--           innings (an away lead mid-top of the 7th is not an end), and an
--           away lead after the bottom of the 7th; mercy off; a suspended
--           and a final game.
--   FFT     Forfeiting a started game: the commissioner, the league admin and
--           the super admin forfeit in-progress, suspended and final games;
--           the events are kept and no game_end is written or undone;
--           record_pitch afterwards is 55000. The scorer team's manager and
--           team admin get 42501; the other team's manager, a viewer and
--           another league's member update nothing. No winner is 23514;
--           forfeited has no way out (23514).
--   REST    The same-day rule (D-51 revised): with an empty ladder and no
--           max a pitcher starts a second game on the same day; with a
--           ladder a pitcher who threw a pitch is blocked the same day, one
--           relieved before throwing one is not; a max alone also blocks.
--
-- Personas (29000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 super   02 comm   03 ladmin   04 lview (L1 viewer)
--   05 mgr     T1 manager (T1 is home and scorer of every L1 game)
--   06 adm     T1 team_admin
--   07 omgr    T2 manager (the other team)
--   08 other   L2 commissioner only
--   09 h3mgr   T3 manager (T3 is home and scorer of every L2 game)
--
-- L1 (29a...01) ruleset 29f...01: regulation 6, mercy on (10 runs after the
-- 4th), no pitch limit, empty ladder. Teams T1 (players 1-4) and T2 (5-8).
-- Games G1-G15 (29e...NN), all on 2026-08-01: P1 and P5 start every one.
-- L2 (29a...02) ruleset 29f...02: ladder 21:1, no limit. Teams T3 (9-12)
-- and T4 (13-16). Games H1-H3 (29e...2N), all on 2026-07-01.
-- ============================================================

begin;
select plan(77);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('29000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('completion-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 9) as n;
update public.profiles set is_super_admin = true where id = '29000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name, timezone) values
  ('29a00000-0000-0000-0000-000000000001', 'Completion One', 'America/New_York'),
  ('29a00000-0000-0000-0000-000000000002', 'Completion Two', 'America/New_York');
insert into public.rulesets (id, league_id, name, regulation_innings, mercy_rule_enabled, mercy_run_differential,
                             mercy_after_inning, max_pitches_per_outing, pitch_count_rest_rules) values
  ('29f00000-0000-0000-0000-000000000001', '29a00000-0000-0000-0000-000000000001', 'R1', 6, true, 10, 4, null, '[]'),
  ('29f00000-0000-0000-0000-000000000002', '29a00000-0000-0000-0000-000000000002', 'R2', 6, false, null, null, null,
   '[{"min_pitches":21,"rest_days":1}]');
update public.leagues set ruleset_id = '29f00000-0000-0000-0000-000000000001' where id = '29a00000-0000-0000-0000-000000000001';
update public.leagues set ruleset_id = '29f00000-0000-0000-0000-000000000002' where id = '29a00000-0000-0000-0000-000000000002';
insert into public.seasons (id, league_id, name, is_current) values
  ('29b00000-0000-0000-0000-000000000001', '29a00000-0000-0000-0000-000000000001', 'S1', true),
  ('29b00000-0000-0000-0000-000000000002', '29a00000-0000-0000-0000-000000000002', 'S2', true);
insert into public.teams (id, league_id, name) values
  ('29d00000-0000-0000-0000-000000000001', '29a00000-0000-0000-0000-000000000001', 'T1'),
  ('29d00000-0000-0000-0000-000000000002', '29a00000-0000-0000-0000-000000000001', 'T2'),
  ('29d00000-0000-0000-0000-000000000003', '29a00000-0000-0000-0000-000000000002', 'T3'),
  ('29d00000-0000-0000-0000-000000000004', '29a00000-0000-0000-0000-000000000002', 'T4');

insert into public.league_memberships (league_id, user_id, role) values
  ('29a00000-0000-0000-0000-000000000001', '29000000-0000-0000-0000-000000000002', 'owner'),
  ('29a00000-0000-0000-0000-000000000001', '29000000-0000-0000-0000-000000000003', 'owner'),
  ('29a00000-0000-0000-0000-000000000001', '29000000-0000-0000-0000-000000000004', 'viewer'),
  ('29a00000-0000-0000-0000-000000000002', '29000000-0000-0000-0000-000000000008', 'owner');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('29d00000-0000-0000-0000-000000000001', '29000000-0000-0000-0000-000000000005', 'manager'),
  ('29d00000-0000-0000-0000-000000000001', '29000000-0000-0000-0000-000000000006', 'team_admin'),
  ('29d00000-0000-0000-0000-000000000002', '29000000-0000-0000-0000-000000000007', 'viewer'),
  ('29d00000-0000-0000-0000-000000000003', '29000000-0000-0000-0000-000000000009', 'manager')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;
-- 07 was the other team's staff, refused because their team was not the
-- scorer team. Since 20261104000100 any scorer scores any game of the league, so
-- they are a viewer here to keep the refused cells.

create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('29c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g(p_n int) returns uuid language sql immutable as $$
  select format('29e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('29d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;

insert into public.players (id, league_id, first_name, last_name)
select pg_temp.p(n),
       case when n <= 8 then '29a00000-0000-0000-0000-000000000001'::uuid
            else '29a00000-0000-0000-0000-000000000002'::uuid end,
       'P', n::text
from generate_series(1, 16) as n;
insert into public.roster_entries (team_id, season_id, player_id)
select pg_temp.t((n - 1) / 4 + 1),
       case when n <= 8 then '29b00000-0000-0000-0000-000000000001'::uuid
            else '29b00000-0000-0000-0000-000000000002'::uuid end,
       pg_temp.p(n)
from generate_series(1, 16) as n;

-- L1: G1-G15 at 12:00 + n minutes on 2026-08-01 in New York (16:00 UTC).
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select pg_temp.g(n), '29a00000-0000-0000-0000-000000000001', '29b00000-0000-0000-0000-000000000001',
       pg_temp.t(1), pg_temp.t(2), '2026-08-01 16:00:00+00'::timestamptz + make_interval(mins => n)
from generate_series(1, 15) as n;
-- L2: H1-H3 (games 21-23) on 2026-07-01 in New York.
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select pg_temp.g(20 + n), '29a00000-0000-0000-0000-000000000002', '29b00000-0000-0000-0000-000000000002',
       pg_temp.t(3), pg_temp.t(4), '2026-07-01 16:00:00+00'::timestamptz + make_interval(hours => n)
from generate_series(1, 3) as n;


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
from generate_series(1, 14) as gs(g)
cross join (values
  (1, 1, 1, 'P'), (1, 2, 2, 'C'), (1, 3, 3, '1B'), (1, 4, 4, 'SS'),
  (2, 1, 5, 'P'), (2, 2, 6, 'C'), (2, 3, 7, '1B'), (2, 4, 8, 'SS')) as x(t, o, p, pos)
union all
-- H1 and H2: P9 for T3. H1: P13 for T4; H2: P15 for T4.
select pg_temp.g(gs.g), pg_temp.t(x.t), x.o, pg_temp.p(x.p), x.pos
from (values (21), (22)) as gs(g)
cross join (values
  (3, 1, 9, 'P'), (3, 2, 10, 'C'), (3, 3, 11, '1B'), (3, 4, 12, 'SS')) as x(t, o, p, pos)
union all
select pg_temp.g(x.g), pg_temp.t(4), x.o, pg_temp.p(x.p), x.pos
from (values
  (21, 1, 13, 'P'), (21, 2, 14, 'C'), (21, 3, 15, '1B'), (21, 4, 16, 'SS'),
  (22, 1, 15, 'P'), (22, 2, 14, 'C'), (22, 3, 13, '1B'), (22, 4, 16, 'SS'),
  -- H3: P10 for T3 (fresh), P13 for T4 (relieved in H1 before throwing a pitch).
  (23, 1, 13, 'P'), (23, 2, 14, 'C'), (23, 3, 15, '1B'), (23, 4, 16, 'SS')) as x(g, o, p, pos)
union all
select pg_temp.g(23), pg_temp.t(3), x.o, pg_temp.p(x.p), x.pos
from (values (1, 10, 'P'), (2, 11, 'C'), (3, 12, '1B'), (4, 9, 'SS')) as x(o, p, pos);
select pg_temp.topup();

-- n strikeouts, three called strikes each.
create function pg_temp.ks(p_g int, p_n int) returns void language plpgsql as $$
begin
  for i in 1..p_n * 3 loop
    perform public.record_pitch(pg_temp.g(p_g), 'called_strike');
  end loop;
end;
$$;
-- n solo home runs.
create function pg_temp.hrs(p_g int, p_n int) returns void language plpgsql as $$
declare v_batter uuid;
begin
  for i in 1..p_n loop
    v_batter := (public.get_game_state(pg_temp.g(p_g)) -> 'batter' ->> 'player_id')::uuid;
    perform public.record_ball_in_play(pg_temp.g(p_g), 'home_run', 'fly', 0.5, 0.5, 0.9, 0.9,
      jsonb_build_array(jsonb_build_object('runner_id', v_batter, 'from_base', 0, 'to_base', 4,
                                           'is_out', false, 'advance_reason', 'hit')), 1);
  end loop;
end;
$$;
-- "home-away half inning: end_reason" from get_game_state.
create function pg_temp.er(p_g int) returns text language sql as $$
  select format('%s-%s %s%s: %s', s -> 'score' ->> 'home', s -> 'score' ->> 'away', s ->> 'half', s ->> 'inning',
                coalesce(s ->> 'end_reason', 'null'))
    from public.get_game_state(pg_temp.g(p_g)) s;
$$;
-- Patch a game's snapshot as SQL (no auth.uid(), so games_update_guard does not bind).
create function pg_temp.snap(p_g int, p_patch jsonb) returns void language plpgsql security definer as $$
declare v_claims text := current_setting('request.jwt.claims', true);
begin
  perform set_config('request.jwt.claims', '', true);
  update public.games set ruleset_snapshot = ruleset_snapshot || p_patch where id = pg_temp.g(p_g);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
end;
$$;
create function pg_temp.n_rows(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;
create function pg_temp.forfeit(p_g int, p_winner int) returns int language sql as $$
  select pg_temp.n_rows(format('update public.games set status = %L, forfeit_winner_team_id = %L where id = %L',
                               'forfeited', pg_temp.t(p_winner), pg_temp.g(p_g)));
$$;
create function pg_temp.status(p_g int) returns text language sql security definer as $$
  select status || coalesce('/' || right(forfeit_winner_team_id::text, 2), '') from public.games where id = pg_temp.g(p_g);
$$;
create function pg_temp.live(p_g int) returns int language sql security definer as $$
  select count(*)::int from public.game_events where game_id = pg_temp.g(p_g) and undone_at is null;
$$;
create function pg_temp.ends(p_g int) returns text language sql security definer as $$
  select count(*) filter (where undone_at is null) || ' live/' || count(*) filter (where undone_at is not null) || ' undone'
    from public.game_events where game_id = pg_temp.g(p_g) and event_type = 'game_end';
$$;
create function pg_temp.wl(p_g int, p_p int) returns text language sql security definer as $$
  select format('%s/%s/%s/%s', w.game_date, w.pitches_thrown, w.rest_days_required, w.eligible_to_pitch_on)
    from public.v_pitcher_workload w where w.game_id = pg_temp.g(p_g) and w.pitcher_id = pg_temp.p(p_p);
$$;
create temporary table ev (g int primary key, n int, ends text);
grant all on ev to authenticated;
grant execute on function pg_temp.p(int), pg_temp.g(int), pg_temp.t(int), pg_temp.ks(int, int), pg_temp.hrs(int, int),
  pg_temp.er(int), pg_temp.snap(int, jsonb), pg_temp.n_rows(text), pg_temp.forfeit(int, int), pg_temp.status(int),
  pg_temp.live(int), pg_temp.ends(int), pg_temp.wl(int, int)
  to authenticated;

-- ============================================================
-- FN (as postgres)
-- ============================================================
select ok(
  (select not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'] and p.provolatile = 's'
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
          and not has_function_privilege('public', p.oid, 'execute')
     from pg_proc p where p.oid = to_regprocedure('private.game_end_reason(uuid)')),
  'FN: private.game_end_reason(uuid), stable invoker, path pinned, authenticated only');

select pg_temp.snap(15, '{"max_pitches_per_outing":85.0}');
select is(private.pitch_limit(pg_temp.g(15)), 85, 'FN: a limit of 85.0 is 85');
select pg_temp.snap(15, '{"max_pitches_per_outing":85.5}');
select is(private.pitch_limit(pg_temp.g(15)), null, 'FN: a limit of 85.5 is no limit');
select pg_temp.snap(15, '{"max_pitches_per_outing":0}');
select is(private.pitch_limit(pg_temp.g(15)), null, 'FN: a limit of 0 is no limit');
select pg_temp.snap(15, '{"max_pitches_per_outing":"85"}');
select is(private.pitch_limit(pg_temp.g(15)), null, 'FN: a string limit is no limit');
select pg_temp.snap(15, '{"max_pitches_per_outing":85}');
select is(private.pitch_limit(pg_temp.g(15)), 85, 'FN: a limit of 85 is 85');
select is(private.game_end_reason(pg_temp.g(15)), null, 'FN: a scheduled game has no end reason');

-- ============================================================
-- END, as T1's manager. T2 bats first.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(n)) from generate_series(1, 14) n$$,
  'REST: with an empty ladder and no max, P1 and P5 start fourteen games on one day');
select is(pg_temp.er(1), '0-0 top1: null', 'END: a new game has no end reason');

-- G1: home 10-0 after the 1st.
select pg_temp.ks(1, 3);
select pg_temp.hrs(1, 10);
select pg_temp.ks(1, 3 * 4);
select is(pg_temp.er(1), '10-0 bottom3: null', 'END: home 10-0 after the top of the 3rd: no mercy before the 4th');
select pg_temp.ks(1, 3 * 2);
select is(pg_temp.er(1), '10-0 bottom4: mercy', 'END: home 10-0 after the top of the 4th: mercy');
select pg_temp.hrs(1, 5);
select is(pg_temp.er(1), '15-0 bottom4: mercy', 'END: scoring goes on after a mercy end; still mercy at 15-0');
select is(private.game_end_reason(pg_temp.g(1)), 'mercy', 'END: private.game_end_reason agrees');
select pg_temp.snap(1, '{"mercy_rule_enabled":false}');
select is(pg_temp.er(1), '15-0 bottom4: null', 'END: mercy off: null at 15-0');
select pg_temp.snap(1, '{"mercy_rule_enabled":true}');
select lives_ok($$select public.end_game(pg_temp.g(1))$$, 'END: the scorer ends G1');
select is(public.get_game_state(pg_temp.g(1)) -> 'end_reason', 'null'::jsonb, 'END: a final game: null');

-- G2: away 10-0 in the top of the 1st.
select pg_temp.hrs(2, 10);
select pg_temp.ks(2, 3 * 7);
select is(pg_temp.er(2), '0-10 bottom4: null', 'END: away 10-0 after the top of the 4th: null (home bats)');
select pg_temp.ks(2, 2);
select is(pg_temp.er(2), '0-10 bottom4: null', 'END: and still null with two out in the bottom of the 4th');
select pg_temp.ks(2, 1);
select is(pg_temp.er(2), '0-10 top5: mercy', 'END: away 10-0 after the bottom of the 4th: mercy');
select pg_temp.ks(2, 3);
select is(pg_temp.er(2), '0-10 bottom5: mercy', 'END: declined, the away mercy end still stands in the bottom of the 5th');

-- G3: 11-2 after the 1st, 12-2 mid-bottom of the 4th.
select pg_temp.hrs(3, 2);
select pg_temp.ks(3, 3);
select pg_temp.hrs(3, 11);
select pg_temp.ks(3, 3 * 6);
select is(pg_temp.er(3), '11-2 bottom4: null', 'END: home 11-2 after the top of the 4th: a 9-run lead is not mercy');
select pg_temp.ks(3, 1);
select pg_temp.hrs(3, 1);
select is(pg_temp.er(3), '12-2 bottom4: mercy', 'END: home 12-2 reached mid-bottom of the 4th: mercy');

-- G4: home 3-2 after the 1st.
select pg_temp.hrs(4, 2);
select pg_temp.ks(4, 3);
select pg_temp.hrs(4, 3);
select pg_temp.ks(4, 3 * 8);
select is(pg_temp.er(4), '3-2 bottom5: null', 'END: home 3-2 after the top of the 5th: before regulation, null');
select pg_temp.ks(4, 3 * 2);
select is(pg_temp.er(4), '3-2 bottom6: regulation', 'END: home 3-2 after the top of the 6th: regulation');

-- G5: away 3-2 after the 1st; home takes the lead in the bottom of the 6th.
select pg_temp.hrs(5, 3);
select pg_temp.ks(5, 3);
select pg_temp.hrs(5, 2);
select pg_temp.ks(5, 3 * 10);
select is(pg_temp.er(5), '2-3 bottom6: null', 'END: 2-3 after the top of the 6th: null');
select pg_temp.hrs(5, 1);
select is(pg_temp.er(5), '3-3 bottom6: null', 'END: tied mid-bottom of the 6th: null');
select pg_temp.hrs(5, 1);
select is(pg_temp.er(5), '4-3 bottom6: regulation', 'END: home takes a 4-3 lead mid-bottom of the 6th: regulation (walk-off)');

-- G6: 3-3 after the 6th, then extra innings.
select pg_temp.hrs(6, 3);
select pg_temp.ks(6, 3);
select pg_temp.hrs(6, 3);
select pg_temp.ks(6, 3 * 11);
select is(pg_temp.er(6), '3-3 top7: null', 'END: 3-3 after the bottom of the 6th: null (extra innings)');
select pg_temp.hrs(6, 1);
select is(pg_temp.er(6), '3-4 top7: null', 'END: away 4-3 mid-top of the 7th: null (home still bats)');
select pg_temp.ks(6, 3);
select is(pg_temp.er(6), '3-4 bottom7: null', 'END: away 4-3 after the top of the 7th: null');
select pg_temp.ks(6, 3);
select is(pg_temp.er(6), '3-4 top8: regulation', 'END: away 4-3 after the bottom of the 7th: regulation');
select pg_temp.ks(6, 3);
select is(pg_temp.er(6), '3-4 bottom8: regulation', 'END: declined, the away regulation end still stands in the bottom of the 8th');
select pg_temp.hrs(6, 1);
select is(pg_temp.er(6), '4-4 bottom8: regulation', 'END: and still stands on the inning-7 score when play goes on');

-- ============================================================
-- FFT: forfeiting a started game
-- ============================================================
-- G7-G14 in progress with a pitch each; G8 and G11 suspended; G9 and G12 final.
select pg_temp.ks(n, 1) from generate_series(7, 14) n;
select lives_ok($$select public.end_game(pg_temp.g(n)) from (values (9), (12)) v(n)$$,
  'FFT: the scorer ends G9 and G12');
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.games set status = 'suspended' where id in (pg_temp.g(8), pg_temp.g(11))$$), 2,
  'FFT: the commissioner suspends G8 and G11');
select is(pg_temp.er(8), '0-0 top1: null', 'END: a suspended game: null');
insert into ev select n, pg_temp.live(n), pg_temp.ends(n) from generate_series(7, 14) n;

-- Refusals on G14 (in progress).
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select pg_temp.forfeit(14, 2)$$, '42501', null,
  'FFT mgr: the scorer team''s manager may not forfeit a started game');
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select pg_temp.forfeit(14, 2)$$, '42501', null,
  'FFT adm: the scorer team''s team admin may not forfeit a started game');
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.forfeit(14, 2), 0, 'FFT omgr: a viewer (was the other team''s manager) updates nothing');
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.forfeit(14, 2), 0, 'FFT lview: a viewer updates nothing');
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is(pg_temp.forfeit(14, 2), 0, 'FFT other: another league''s commissioner updates nothing');
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$update public.games set status = 'forfeited' where id = pg_temp.g(14)$$, '23514', null,
  'FFT comm: a forfeit without a winner is 23514');
select is(pg_temp.status(14), 'in_progress', 'FFT: G14 is still in progress');

-- Commissioner: in progress, suspended, final.
select is(pg_temp.forfeit(7, 1), 1, 'FFT comm: forfeits an in-progress game');
select is(pg_temp.forfeit(8, 2), 1, 'FFT comm: forfeits a suspended game');
select is(pg_temp.forfeit(9, 1), 1, 'FFT comm: forfeits a final game');
-- League admin.
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.forfeit(10, 2), 1, 'FFT ladmin: forfeits an in-progress game');
select is(pg_temp.forfeit(11, 1), 1, 'FFT ladmin: forfeits a suspended game');
select is(pg_temp.forfeit(12, 2), 1, 'FFT ladmin: forfeits a final game');
-- Super admin.
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(pg_temp.forfeit(13, 1), 1, 'FFT super: forfeits an in-progress game');
-- G14 (the refusals' game, still in progress) suspended, and G6 (the END game) ended.
select is(pg_temp.n_rows($$update public.games set status = 'suspended' where id = pg_temp.g(14)$$), 1,
  'FFT super: suspends G14');
select is(pg_temp.forfeit(14, 2), 1, 'FFT super: forfeits a suspended game');
select lives_ok($$select public.end_game(pg_temp.g(6))$$, 'FFT super: ends G6');
select is(pg_temp.forfeit(6, 1), 1, 'FFT super: forfeits a final game');
select is(pg_temp.status(14) || ',' || pg_temp.status(6) || ' ' || pg_temp.ends(6), 'forfeited/02,forfeited/01 1 live/0 undone',
  'FFT super: both name their winner, and the final game keeps its game_end');

select is(
  (select string_agg(pg_temp.status(n), ',' order by n) from generate_series(7, 13) n),
  'forfeited/01,forfeited/02,forfeited/01,forfeited/02,forfeited/01,forfeited/02,forfeited/01',
  'FFT: every forfeited game names its winner');
select is(
  (select count(*)::int from ev where g between 7 and 13 and (n, ends) is distinct from (pg_temp.live(g), pg_temp.ends(g))),
  0, 'FFT: the events are kept; no game_end is written or undone');
select is(pg_temp.ends(9) || ',' || pg_temp.ends(7), '1 live/0 undone,0 live/0 undone',
  'FFT: the final game keeps its one game_end; the in-progress one gets none');
select is(public.get_game_state(pg_temp.g(7)) ->> 'status', 'forfeited', 'FFT: get_game_state shows forfeited');
select is(public.get_game_state(pg_temp.g(7)) -> 'end_reason', 'null'::jsonb, 'FFT: and no end reason');

set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select public.record_pitch(pg_temp.g(7), 'ball')$$, '55000', null,
  'FFT mgr: record_pitch on a forfeited game is 55000');
select throws_ok($$select public.record_pitch(pg_temp.g(9), 'ball')$$, '55000', null,
  'FFT mgr: on a forfeited final game too');
select throws_ok($$select public.end_game(pg_temp.g(10))$$, '55000', null,
  'FFT mgr: end_game on a forfeited game is 55000');

set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$update public.games set status = 'in_progress', forfeit_winner_team_id = null where id = pg_temp.g(7)$$,
  '23514', null, 'FFT comm: forfeited -> in_progress is 23514');
select throws_ok($$update public.games set status = 'final', forfeit_winner_team_id = null where id = pg_temp.g(9)$$,
  '23514', null, 'FFT comm: forfeited -> final is 23514');
select throws_ok($$update public.games set status = 'suspended', forfeit_winner_team_id = null where id = pg_temp.g(8)$$,
  '23514', null, 'FFT comm: forfeited -> suspended is 23514');
select is(pg_temp.ends(9), '1 live/0 undone', 'FFT: the refused moves undid nothing');

-- ============================================================
-- REST: the same-day rule, in L2 (ladder 21:1), as T3's manager.
-- ============================================================
set local request.jwt.claims = '{"sub":"29000000-0000-0000-0000-000000000009","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(21))$$, 'REST: start H1');
select lives_ok(
  $$select public.substitute(pg_temp.g(21), pg_temp.t(4), pg_temp.p(13), pg_temp.p(14), 'pitching_change')$$,
  'REST: P14 relieves P13 before P13 throws a pitch');
select pg_temp.ks(21, 1);
select lives_ok($$select public.end_game(pg_temp.g(21))$$, 'REST: P9 throws 3 pitches; end H1');
select is(pg_temp.wl(21, 9), '2026-07-01/3/0/2026-07-02',
  'REST: with a ladder, P9 (3 pitches, no rest days) is not eligible again on the same day');
select is(pg_temp.wl(21, 13), '2026-07-01/0/0/2026-07-01',
  'REST: P13, relieved with 0 pitches, is eligible the same day');
select throws_ok($$select public.start_game(pg_temp.g(22))$$,
  '55000', 'pitcher 29c00000-0000-0000-0000-000000000009 must rest: eligible on 2026-07-02',
  'REST: so P9 cannot start H2 the same day');
select lives_ok($$select public.start_game(pg_temp.g(23))$$,
  'REST: P13 starts H3 the same day');
select pg_temp.snap(21, '{"pitch_count_rest_rules":[],"max_pitches_per_outing":85}');
select is(pg_temp.wl(21, 9), '2026-07-01/3/0/2026-07-02', 'REST: a pitch limit alone still blocks the same day');
select pg_temp.snap(21, '{"pitch_count_rest_rules":[],"max_pitches_per_outing":null}');
select is(pg_temp.wl(21, 9), '2026-07-01/3/0/2026-07-01', 'REST: an empty ladder and no max: eligible the same day');
select lives_ok($$select public.start_game(pg_temp.g(22))$$, 'REST: so P9 now starts H2 the same day');

select * from finish();
rollback;
