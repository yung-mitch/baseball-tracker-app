-- ============================================================
-- Phase 5, Task 3: player season and career stats, 9.16(h) walks, pitcher
-- eligibility (20261027000300_season_stats.sql, D-60 to D-63).
--
--   FN     every new view is security invoker, select for authenticated only;
--          anon reading any of them (or v_pitching_stats) is 42501;
--          v_pitching_stats orders the pitcher at the result event before its
--          limit 1 (20261028000200_season_stats_order.sql).
--   916    "9.16(h) attribution table": changes at 2-0 then a single (to the
--          reliever), 2-1 then a walk (to the old pitcher), 1-1 then a walk
--          (to the reliever), 3-2 then a strikeout (to the reliever); bf, h,
--          bb, k and pitches for both pitchers each time.
--   LOG    "game logs carry opponent and is_home"; every status.
--   SEA    "season batting sums two final games", "in-progress game not in
--          season batting", "forfeited game plays count", "qualified threshold
--          edge", "transfer gives two season rows", "season fielding from
--          credits" (an undone credit adds nothing), season pitching.
--   CAR    "career sums two seasons", batting and pitching.
--   ELIG   "eligibility today" (a game yesterday, 1-day rest tier: not
--          available today, available tomorrow), "never pitched is
--          available", a 0-pitch appearance, an archived season has no rows.
--   VIS    a viewer sees rows; another league sees no rows in each view.
--
-- Every game is built with the scoring RPCs as the commissioner of L1 and L3.
--
-- Personas (33000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   02 comm (L1 and L3 commissioner)   04 lview (L1 viewer)   08 other (L2 commissioner)
--
-- L1 33a...01 (no ruleset): S1 33b...01 (current), S2 33b...02 (an earlier
-- season). Teams (33d...0N): A 1, B 2, C 3. Players 33c...NN. S1 rosters:
-- A 1-4 and relievers 13-16, B 5-8, C 9-12 (P8 moves from B to C mid-season).
-- S2 rosters: A 1-4, B 5-8. Lineups: 1 P, 2 C, 3 1B, 4 SS; the away team
-- bats first.
--   G1 A-B S1 final: the 9.16(h) table   G2 B-A S1 final   G3 A-B S1 in progress
--   G4 C-A S1 forfeited to C after plays  G5 A-B S2 final
-- L2 33a...02: other league. L3 33a...03 (Los Angeles, ruleset: 1+ pitches
-- rest 1 day): S3 33b...03 (current), S4 33b...04 (archived). Teams X 4
-- (17-20), Y 5 (21-24). G6 X-Y S3 yesterday (league-local), final.
-- ============================================================

begin;
select plan(62);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('33000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('seasonstats-%s@example.com', n), 'x', now(), now(), now()
from (values (2), (4), (8)) as v(n);

insert into public.leagues (id, name, timezone) values
  ('33a00000-0000-0000-0000-000000000001', 'Season One', 'America/Los_Angeles'),
  ('33a00000-0000-0000-0000-000000000002', 'Season Two', 'America/Los_Angeles'),
  ('33a00000-0000-0000-0000-000000000003', 'Season Three', 'America/Los_Angeles');
insert into public.rulesets (id, league_id, name, max_pitches_per_outing, pitch_count_rest_rules) values
  ('33f00000-0000-0000-0000-000000000003', '33a00000-0000-0000-0000-000000000003', 'R3', 50,
   '[{"min_pitches":1,"rest_days":1}]');
update public.leagues set ruleset_id = '33f00000-0000-0000-0000-000000000003'
 where id = '33a00000-0000-0000-0000-000000000003';
insert into public.seasons (id, league_id, name, is_current) values
  ('33b00000-0000-0000-0000-000000000001', '33a00000-0000-0000-0000-000000000001', 'S1', true),
  ('33b00000-0000-0000-0000-000000000002', '33a00000-0000-0000-0000-000000000001', 'S2', false),
  ('33b00000-0000-0000-0000-000000000003', '33a00000-0000-0000-0000-000000000003', 'S3', true),
  ('33b00000-0000-0000-0000-000000000004', '33a00000-0000-0000-0000-000000000003', 'S4', false);
insert into public.league_memberships (league_id, user_id, role) values
  ('33a00000-0000-0000-0000-000000000001', '33000000-0000-0000-0000-000000000002', 'owner'),
  ('33a00000-0000-0000-0000-000000000003', '33000000-0000-0000-0000-000000000002', 'owner'),
  ('33a00000-0000-0000-0000-000000000001', '33000000-0000-0000-0000-000000000004', 'viewer'),
  ('33a00000-0000-0000-0000-000000000002', '33000000-0000-0000-0000-000000000008', 'owner');

create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('33c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g(p_n int) returns uuid language sql immutable as $$
  select format('33e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('33d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.s(p_n int) returns uuid language sql immutable as $$
  select format('33b00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'America/Los_Angeles')::date;
$$;

insert into public.teams (id, league_id, name)
select pg_temp.t(x.n), x.league::uuid, x.name
from (values (1, '33a00000-0000-0000-0000-000000000001', 'A'), (2, '33a00000-0000-0000-0000-000000000001', 'B'),
             (3, '33a00000-0000-0000-0000-000000000001', 'C'), (4, '33a00000-0000-0000-0000-000000000003', 'X'),
             (5, '33a00000-0000-0000-0000-000000000003', 'Y')) as x(n, league, name);

insert into public.players (id, league_id, first_name, last_name)
select pg_temp.p(n),
       case when n <= 16 then '33a00000-0000-0000-0000-000000000001'::uuid
            else '33a00000-0000-0000-0000-000000000003'::uuid end,
       'P', n::text
from generate_series(1, 24) as n;

insert into public.roster_entries (team_id, season_id, player_id)
select pg_temp.t(x.t), pg_temp.s(x.s), pg_temp.p(n)
from (values (1, 1, 1, 4), (1, 1, 13, 16), (2, 1, 5, 8), (3, 1, 9, 12),
             (1, 2, 1, 4), (2, 2, 5, 8), (4, 3, 17, 20), (5, 3, 21, 24), (4, 4, 17, 17)) as x(t, s, lo, hi)
cross join lateral generate_series(x.lo, x.hi) as n;
update public.seasons set archived_at = now() where id = pg_temp.s(4);

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select pg_temp.g(x.g), x.league::uuid, pg_temp.s(x.s), pg_temp.t(x.h), pg_temp.t(x.a), x.at
from (values
  (1, '33a00000-0000-0000-0000-000000000001', 1, 1, 2, '2026-03-02 18:00+00'::timestamptz),
  (2, '33a00000-0000-0000-0000-000000000001', 1, 2, 1, '2026-03-03 18:00+00'),
  (3, '33a00000-0000-0000-0000-000000000001', 1, 1, 2, '2026-03-04 18:00+00'),
  (4, '33a00000-0000-0000-0000-000000000001', 1, 3, 1, '2026-03-05 18:00+00'),
  (5, '33a00000-0000-0000-0000-000000000001', 2, 1, 2, '2025-03-02 18:00+00'),
  -- Yesterday at noon in Los Angeles.
  (6, '33a00000-0000-0000-0000-000000000003', 3, 4, 5,
   ((pg_temp.today() - 1) + time '12:00') at time zone 'America/Los_Angeles')) as x(g, league, s, h, a, at);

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

-- G4's lineups wait for P8's transfer to C.
create function pg_temp.lineup(p_g int) returns void language sql as $$
  insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
  select gm.id, tm.team_id, o.o,
         pg_temp.p(case when gm.id = pg_temp.g(4) and tm.team_id = pg_temp.t(3) and o.o = 4 then 8
                        when right(tm.team_id::text, 1)::int <= 3 then (right(tm.team_id::text, 1)::int - 1) * 4 + o.o
                        else (right(tm.team_id::text, 1)::int - 4) * 4 + 16 + o.o end),
         o.pos
  from public.games gm
  cross join lateral (values (gm.home_team_id), (gm.away_team_id)) as tm(team_id)
  cross join (values (1, 'P'), (2, 'C'), (3, '1B'), (4, 'SS')) as o(o, pos)
  where gm.id = pg_temp.g(p_g);
  select pg_temp.topup();
$$;
select pg_temp.lineup(n) from (values (1), (2), (3), (5), (6)) v(n);

create function pg_temp.throw(p_g int, p_outcomes text[]) returns void language plpgsql as $$
declare v_o text;
begin
  foreach v_o in array p_outcomes loop
    perform public.record_pitch(pg_temp.g(p_g), v_o);
  end loop;
end;
$$;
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
create function pg_temp.single(p_g int) returns void language plpgsql as $$
declare v_batter uuid;
begin
  v_batter := (public.get_game_state(pg_temp.g(p_g)) -> 'batter' ->> 'player_id')::uuid;
  perform public.record_ball_in_play(pg_temp.g(p_g), 'single', 'ground', null, null, null, null,
    jsonb_build_array(jsonb_build_object('runner_id', v_batter, 'from_base', 0, 'to_base', 1,
                                         'is_out', false, 'advance_reason', 'hit')));
end;
$$;
-- The batter grounds out 6-3.
create function pg_temp.go63(p_g int) returns void language plpgsql as $$
declare v_batter uuid;
begin
  v_batter := (public.get_game_state(pg_temp.g(p_g)) -> 'batter' ->> 'player_id')::uuid;
  perform public.record_ball_in_play(pg_temp.g(p_g), 'groundout', 'ground', null, null, null, null,
    jsonb_build_array(jsonb_build_object('runner_id', v_batter, 'from_base', 0, 'is_out', true,
                                         'advance_reason', 'forced')), 0, null,
    jsonb_build_array(jsonb_build_object('position', 6, 'credit', 'assist'),
                      jsonb_build_object('position', 3, 'credit', 'putout')));
end;
$$;
create function pg_temp.sub(p_g int, p_team int, p_out int, p_in int) returns void language plpgsql as $$
begin
  perform public.substitute(pg_temp.g(p_g), pg_temp.t(p_team), pg_temp.p(p_out), pg_temp.p(p_in), 'pitching_change');
end;
$$;
-- "bf/h/bb/k/pitches" in one game.
create function pg_temp.ps(p_g int, p_p int) returns text language sql as $$
  select format('%s/%s/%s/%s/%s', s.bf, s.h, s.bb, s.k, s.pitches)
    from public.v_pitching_stats s where s.game_id = pg_temp.g(p_g) and s.player_id = pg_temp.p(p_p);
$$;
-- "g pa ab h 1b hr bb k rbi avg obp slg ops q"
create function pg_temp.sb(p_s int, p_t int, p_p int) returns text language sql as $$
  select format('g%s pa%s ab%s h%s 1b%s hr%s bb%s k%s rbi%s %s/%s/%s/%s q:%s', g, pa, ab, h, singles, hr, bb, k, rbi,
                coalesce(avg::text, 'null'), coalesce(obp::text, 'null'), coalesce(slg::text, 'null'),
                coalesce(ops::text, 'null'), qualified::text)
    from public.v_season_batting
   where season_id = pg_temp.s(p_s) and team_id = pg_temp.t(p_t) and player_id = pg_temp.p(p_p);
$$;
-- "g gs outs ip bf h bb k pitches r er wp bk era whip q"
create function pg_temp.sp(p_s int, p_t int, p_p int) returns text language sql as $$
  select format('g%s gs%s outs%s ip%s bf%s h%s bb%s k%s p%s r%s er%s wp%s bk%s era%s whip%s q:%s', g, gs,
                outs_recorded, ip, bf, h, bb, k, pitches, r, er, wp, bk, coalesce(era::text, 'null'),
                coalesce(whip::text, 'null'), qualified::text)
    from public.v_season_pitching
   where season_id = pg_temp.s(p_s) and team_id = pg_temp.t(p_t) and player_id = pg_temp.p(p_p);
$$;
create function pg_temp.elig(p_p int) returns text language sql as $$
  select format('%s/%s/%s/%s', coalesce(last_pitched_on::text, 'null'), coalesce(last_pitches::text, 'null'),
                coalesce(eligible_on::text, 'null'), available_today::text)
    from public.v_pitcher_eligibility where season_id = pg_temp.s(3) and player_id = pg_temp.p(p_p);
$$;
grant execute on function pg_temp.p(int), pg_temp.g(int), pg_temp.t(int), pg_temp.s(int), pg_temp.today(),
  pg_temp.lineup(int), pg_temp.throw(int, text[]), pg_temp.ks(int, int), pg_temp.hrs(int, int),
  pg_temp.single(int), pg_temp.go63(int), pg_temp.sub(int, int, int, int), pg_temp.ps(int, int),
  pg_temp.sb(int, int, int), pg_temp.sp(int, int, int), pg_temp.elig(int)
  to authenticated;

-- ============================================================
-- FN (as postgres)
-- ============================================================
select ok(
  (select c.reloptions @> array['security_invoker=true']
          and has_table_privilege('authenticated', c.oid, 'select')
          and not has_table_privilege('authenticated', c.oid, 'insert')
          and not has_table_privilege('anon', c.oid, 'select')
     from pg_class c where c.oid = format('public.%s', v)::regclass),
  format('FN: %s is security invoker, select for authenticated only', v))
from unnest(array['v_game_player_team', 'v_game_batting_log', 'v_game_pitching_log', 'v_season_batting',
                  'v_season_pitching', 'v_season_fielding', 'v_career_batting', 'v_career_pitching',
                  'v_pitcher_eligibility']) as v;
set local role anon;
select throws_ok(format('select count(*) from public.%I', v), '42501', null,
  format('FN anon: reading %s is refused', v))
from unnest(array['v_game_player_team', 'v_game_batting_log', 'v_game_pitching_log', 'v_season_batting',
                  'v_season_pitching', 'v_season_fielding', 'v_career_batting', 'v_career_pitching',
                  'v_pitcher_eligibility', 'v_pitching_stats']) as v;
reset role;
-- 20261028000200: the pitcher at a plate appearance's result is picked in a set order.
select ok(
  (select c.reloptions @> array['security_invoker=true']
          and has_table_privilege('authenticated', 'public.v_pitching_stats', 'select')
          and pg_get_viewdef('public.v_pitching_stats'::regclass) ~* 'order by ent\.seq desc, app\.id\s+limit 1'
     from pg_class c where c.oid = 'public.v_pitching_stats'::regclass),
  'FN: v_pitching_stats is still invoker and readable, and orders the pitcher at the result before its limit 1');

-- ============================================================
-- 916: G1, as the commissioner. B bats first against P1.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"33000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(n)) from (values (1), (2), (3)) v(n)$$,
  'the commissioner starts G1-G3');

-- 2-0, P13 relieves P1, P5 singles.
select pg_temp.throw(1, array['ball', 'ball']);
select pg_temp.sub(1, 1, 1, 13);
select pg_temp.single(1);
select is(pg_temp.ps(1, 1) || ' | ' || pg_temp.ps(1, 13), '0/0/0/0/2 | 1/1/0/0/1',
  '916: 2-0 then a single: the batter and the hit go to the reliever');
-- 2-1, P14 relieves P13, P6 walks on two more balls.
select pg_temp.throw(1, array['ball', 'ball', 'called_strike']);
select pg_temp.sub(1, 1, 13, 14);
select pg_temp.throw(1, array['ball', 'ball']);
select is(pg_temp.ps(1, 13) || ' | ' || pg_temp.ps(1, 14), '2/1/1/0/4 | 0/0/0/0/2',
  '916: 2-1 then a walk: the batter and the walk go to the pitcher who left (9.16(h))');
-- 1-1, P15 relieves P14, P7 walks on three more balls.
select pg_temp.throw(1, array['ball', 'called_strike']);
select pg_temp.sub(1, 1, 14, 15);
select pg_temp.throw(1, array['ball', 'ball', 'ball']);
select is(pg_temp.ps(1, 14) || ' | ' || pg_temp.ps(1, 15), '0/0/0/0/4 | 1/0/1/0/3',
  '916: 1-1 then a walk: the batter and the walk go to the reliever');
-- 3-2, P16 relieves P15, P8 strikes out swinging.
select pg_temp.throw(1, array['ball', 'ball', 'ball', 'called_strike', 'called_strike']);
select pg_temp.sub(1, 1, 15, 16);
select pg_temp.throw(1, array['swinging_strike']);
select is(pg_temp.ps(1, 15) || ' | ' || pg_temp.ps(1, 16), '1/0/1/0/8 | 1/0/0/1/1',
  '916: 3-2 then a strikeout: the batter and the strikeout go to the reliever');
select is((select sum(bf)::int || '/' || sum(bb)::int || '/' || sum(pitches)::int
             from public.v_pitching_stats where game_id = pg_temp.g(1)), '4/2/19',
  '916: G1 totals: 4 batters, 2 walks, 19 pitches, each charged once');
select lives_ok($$select public.end_game(pg_temp.g(1))$$, 'G1 ends');

-- G2: A at B. P1 homers, P2 grounds out 6-3 (undone once), P3 and P4 strike
-- out; P5 homers off P1 in the bottom.
select pg_temp.hrs(2, 1);
select pg_temp.go63(2);
select lives_ok($$select public.undo_last(pg_temp.g(2))$$, 'G2: undo the 6-3 ground out');
select pg_temp.go63(2);
select pg_temp.ks(2, 2);
select pg_temp.hrs(2, 1);
select lives_ok($$select public.end_game(pg_temp.g(2))$$, 'G2 ends');

-- G3: B at A, P5 homers. G3 stays in progress.
select pg_temp.hrs(3, 1);

-- P8 moves from B to C.
reset role;
update public.roster_entries set active = false
 where team_id = pg_temp.t(2) and season_id = pg_temp.s(1) and player_id = pg_temp.p(8);
insert into public.roster_entries (team_id, season_id, player_id) values (pg_temp.t(3), pg_temp.s(1), pg_temp.p(8));
select pg_temp.lineup(4);
set local role authenticated;
set local request.jwt.claims = '{"sub":"33000000-0000-0000-0000-000000000002","role":"authenticated"}';

-- G4: A at C. Top 1: P1 homers, P2-P4 strike out. Bottom 1: P9 homers, P10,
-- P11 and P8 strike out. Top 2: three strikeouts. Bottom 2: P9 homers. Then
-- C wins by forfeit.
select lives_ok($$select public.start_game(pg_temp.g(4))$$, 'G4 starts with P8 in C''s lineup');
select pg_temp.hrs(4, 1);
select pg_temp.ks(4, 3);
select pg_temp.hrs(4, 1);
select pg_temp.ks(4, 3);
select pg_temp.ks(4, 3);
select pg_temp.hrs(4, 1);
select lives_ok($$update public.games set status = 'forfeited', forfeit_winner_team_id = pg_temp.t(3)
                   where id = pg_temp.g(4)$$, 'G4 is forfeited to C');

-- G5 (S2): B at A, P1 strikes out P5.
select lives_ok($$select public.start_game(pg_temp.g(5))$$, 'G5 starts');
select pg_temp.ks(5, 1);
select lives_ok($$select public.end_game(pg_temp.g(5))$$, 'G5 ends');

-- G6 (L3, yesterday): Y at X, P17 strikes out P21 on three pitches.
select lives_ok($$select public.start_game(pg_temp.g(6))$$, 'G6 starts');
select pg_temp.ks(6, 1);
select lives_ok($$select public.end_game(pg_temp.g(6))$$, 'G6 ends');

-- ============================================================
-- LOG
-- ============================================================
select is((select format('%s %s %s %s %s pa%s h%s', right(team_id::text, 1), right(opponent_team_id::text, 1),
                         is_home::text, status, game_date, pa, h)
             from public.v_game_batting_log where game_id = pg_temp.g(1) and player_id = pg_temp.p(5)),
  '2 1 false final 2026-03-02 pa1 h1',
  'LOG: "game logs carry opponent and is_home": P5''s G1 batting row is B at A');
select is((select format('%s %s %s %s bf%s p%s', right(team_id::text, 1), right(opponent_team_id::text, 1),
                         is_home::text, status, bf, pitches)
             from public.v_game_pitching_log where game_id = pg_temp.g(1) and player_id = pg_temp.p(13)),
  '1 2 true final bf2 p4',
  'LOG: P13''s G1 pitching row is A at home against B');
select is((select status || ' hr' || hr from public.v_game_batting_log
            where game_id = pg_temp.g(3) and player_id = pg_temp.p(5)),
  'in_progress hr1', 'LOG: an in-progress game has its log row (every status)');
select is((select count(*)::int from public.v_game_batting_log where game_id = pg_temp.g(4) and player_id = pg_temp.p(8)
              and team_id = pg_temp.t(3) and opponent_team_id = pg_temp.t(1) and is_home), 1,
  'LOG: after the transfer P8''s G4 row is C''s');

-- ============================================================
-- SEA
-- ============================================================
select is(pg_temp.sb(1, 2, 5), 'g2 pa2 ab2 h2 1b1 hr1 bb0 k0 rbi1 1.000/1.000/2.500/3.500 q:false',
  'SEA: "season batting sums two final games" and "in-progress game not in season batting": P5 has G1''s single and G2''s home run, not G3''s');
select is(pg_temp.sb(1, 1, 1), 'g2 pa3 ab3 h2 1b0 hr2 bb0 k1 rbi2 0.667/0.667/2.667/3.333 q:false',
  'SEA: "forfeited game plays count": P1 has G2''s home run and G4''s home run and strikeout');
select is((select league_id from public.v_season_batting
            where season_id = pg_temp.s(1) and player_id = pg_temp.p(1)), '33a00000-0000-0000-0000-000000000001'::uuid,
  'SEA: the season row carries the league');
select is((select gp from public.v_standings where season_id = pg_temp.s(1) and team_id = pg_temp.t(3)), 1,
  'SEA: C has one counted game (G4)');
select is(pg_temp.sb(1, 3, 9), 'g1 pa2 ab2 h2 1b0 hr2 bb0 k0 rbi2 1.000/1.000/4.000/5.000 q:true',
  'SEA: "qualified threshold edge": P9 has exactly 2 PA per team game and qualifies');
select is(pg_temp.sb(1, 3, 10), 'g1 pa1 ab1 h0 1b0 hr0 bb0 k1 rbi0 0.000/0.000/0.000/0.000 q:false',
  'SEA: "qualified threshold edge": P10, one PA fewer, does not');
select is((select string_agg(right(team_id::text, 1) || ':pa' || pa || 'k' || k, ',' order by team_id)
             from public.v_season_batting where season_id = pg_temp.s(1) and player_id = pg_temp.p(8)),
  '2:pa1k1,3:pa1k1', 'SEA: "transfer gives two season rows": P8 has a line for B and one for C');
select is((select string_agg(format('%s:%s/%s/%s/%s', right(player_id::text, 1), po, a, e, fielding_pct), ','
                             order by player_id)
             from public.v_season_fielding where season_id = pg_temp.s(1) and team_id = pg_temp.t(2)),
  '7:1/0/0/1.000,8:0/1/0/1.000',
  'SEA: "season fielding from credits": B''s 1B a putout and SS an assist, the undone 6-3 adds nothing');
select is(pg_temp.sp(1, 1, 1), 'g3 gs3 outs3 ip1.0 bf6 h3 bb0 k3 p14 r3 er3 wp0 bk0 era27.00 whip3.00 q:false',
  'SEA: P1''s season pitching over G1, G2 and G4 (G3 in progress not counted), 3 outs short of 1.5 per team game');
select is(pg_temp.sp(1, 3, 9), 'g1 gs1 outs6 ip2.0 bf7 h1 bb0 k6 p19 r1 er1 wp0 bk0 era4.50 whip0.50 q:true',
  'SEA: P9 (C) qualifies with 6 outs in C''s one game');
select is(pg_temp.sp(1, 1, 13), 'g1 gs0 outs0 ip0.0 bf2 h1 bb1 k0 p4 r0 er0 wp0 bk0 eranull whipnull q:false',
  'SEA: a reliever has no start, and no rates with no outs');

-- ============================================================
-- CAR
-- ============================================================
select is((select format('g%s pa%s ab%s h%s hr%s k%s %s', g, pa, ab, h, hr, k, avg)
             from public.v_career_batting where league_id = '33a00000-0000-0000-0000-000000000001'
                                            and player_id = pg_temp.p(5)),
  'g3 pa3 ab3 h2 hr1 k1 0.667', 'CAR: "career sums two seasons": P5 adds S2''s strikeout');
select is((select format('g%s gs%s outs%s ip%s bf%s h%s k%s p%s er%s %s %s', g, gs, outs_recorded, ip, bf, h, k,
                         pitches, er, era, whip)
             from public.v_career_pitching where league_id = '33a00000-0000-0000-0000-000000000001'
                                             and player_id = pg_temp.p(1)),
  'g4 gs4 outs4 ip1.3 bf7 h3 k4 p17 er3 20.25 2.25', 'CAR: P1''s career pitching adds G5');
select is((select count(*)::int from public.v_career_batting where player_id = pg_temp.p(8)), 1,
  'CAR: one career row per league, whatever the team stints');

-- ============================================================
-- ELIG
-- ============================================================
select is(pg_temp.elig(17), format('%s/3/%s/false', pg_temp.today() - 1, pg_temp.today() + 1),
  'ELIG: "eligibility today": P17 threw 3 yesterday, 1 rest day: not available today, available tomorrow');
select is((select today from public.v_pitcher_eligibility where player_id = pg_temp.p(17) limit 1), pg_temp.today(),
  'ELIG: today is the league-local date');
select is(pg_temp.elig(18), 'null/null/null/true', 'ELIG: "never pitched is available"');
select is(pg_temp.elig(21), format('null/null/%s/true', pg_temp.today() - 1),
  'ELIG: a starter who threw no pitch has not pitched and is available');
select is((select count(*)::int || '/' || count(*) filter (where season_id = pg_temp.s(4))::int
             from public.v_pitcher_eligibility where league_id = '33a00000-0000-0000-0000-000000000003'), '18/0',
  'ELIG: one row per active roster entry (the start_game fillers included); an archived season has none');

-- ============================================================
-- VIS
-- ============================================================
set local request.jwt.claims = '{"sub":"33000000-0000-0000-0000-000000000004","role":"authenticated"}';
select ok((select count(*) from public.v_season_batting where season_id = pg_temp.s(1)) > 0
          and (select count(*) from public.v_pitcher_eligibility where season_id = pg_temp.s(1)) > 0,
  'VIS: a league viewer reads the season views and the eligibility board');
set local request.jwt.claims = '{"sub":"33000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is((select count(*)::int from public.v_game_player_team)
          + (select count(*)::int from public.v_game_batting_log)
          + (select count(*)::int from public.v_game_pitching_log), 0,
  'VIS: another league sees no rows in v_game_player_team and the game logs');
select is((select count(*)::int from public.v_season_batting)
          + (select count(*)::int from public.v_season_pitching)
          + (select count(*)::int from public.v_season_fielding), 0,
  'VIS: another league sees no rows in the season views');
select is((select count(*)::int from public.v_career_batting)
          + (select count(*)::int from public.v_career_pitching)
          + (select count(*)::int from public.v_pitcher_eligibility), 0,
  'VIS: another league sees no rows in the career views and the eligibility board');

select * from finish();
rollback;
