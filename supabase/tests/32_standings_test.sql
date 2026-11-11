-- ============================================================
-- Phase 5, Task 2: game totals, standings and team season stats
-- (20261027000200_standings.sql, D-58, D-59).
--
--   FN     v_game_totals, v_standings and v_team_season_stats are security
--          invoker, select for authenticated only; anon reading them is
--          42501.
--   TOT   "v_game_totals hits and errors match v_linescore"; an undone
--          error play adds no error; a scheduled game reads 0 with no
--          innings; a forfeit keeps the runs scored before it.
--   STD    "final W/L/T and pct", "gb vs leader", "home/away split",
--          "streak W2 then L1", "forfeit counts W/L, not runs" (a scheduled
--          forfeit and a started one with runs kept), "in-progress game not
--          in standings", "team with roster entry but no games" (gp 0, pct
--          null, rank last); a deleted team has no row.
--   TSS    "avg and team_era over two games", then the whole season; a
--          forfeited game's plays count, its runs do not.
--   VIS    a viewer sees every row; "another league sees no rows".
--   STR    "streak across a forfeit": G8 (C-A, added after VIS) gives C W3
--          over two forfeit wins and a played win.
--
-- Every game is built with the scoring RPCs as L1's commissioner: runs are
-- solo home runs, outs are strikeouts, an error is a reach on error charged
-- to the shortstop (position 6).
--
-- Personas (32000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   02 comm (L1 commissioner)   04 lview (L1 viewer)   08 other (L2 commissioner)
--
-- L1 32a...01 with a new season S1 32b...01; L2 32a...02. Teams (32d...0N):
-- A 1 (players 1-4), B 2 (5-8), C 3 (9-12), D 4 (13-14, roster only),
-- E 5 (15, roster only, deleted). Lineups: 1 P, 2 C, 3 1B, 4 SS.
-- Games (32e...0N), game N on day N, the away team bats first:
--   G1 A-B final 2-1      G2 B-A final 0-3      G3 C-A final 1-0 (E6)
--   G4 A-C final 1-1      G5 B-C forfeit to C, never started
--   G6 C-B forfeit to C after B's 2 runs        G7 A-B in progress, B 1 run
-- ============================================================

begin;
select plan(52);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('32000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('standings-%s@example.com', n), 'x', now(), now(), now()
from (values (2), (4), (8)) as v(n);

insert into public.leagues (id, name) values
  ('32a00000-0000-0000-0000-000000000001', 'Standings One'),
  ('32a00000-0000-0000-0000-000000000002', 'Standings Two');
insert into public.seasons (id, league_id, name, is_current) values
  ('32b00000-0000-0000-0000-000000000001', '32a00000-0000-0000-0000-000000000001', 'S1', true);
insert into public.league_memberships (league_id, user_id, role) values
  ('32a00000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000002', 'owner'),
  ('32a00000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000004', 'viewer'),
  ('32a00000-0000-0000-0000-000000000002', '32000000-0000-0000-0000-000000000008', 'owner');

create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('32c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g(p_n int) returns uuid language sql immutable as $$
  select format('32e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('32d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.s() returns uuid language sql immutable as $$
  select '32b00000-0000-0000-0000-000000000001'::uuid;
$$;

insert into public.teams (id, league_id, name, deleted_at)
select pg_temp.t(n), '32a00000-0000-0000-0000-000000000001', x.name, x.deleted
from (values (1, 'A', null::timestamptz), (2, 'B', null), (3, 'C', null), (4, 'D', null), (5, 'E', now()))
  as x(n, name, deleted);

insert into public.players (id, league_id, first_name, last_name)
select pg_temp.p(n), '32a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 15) as n;
insert into public.roster_entries (team_id, season_id, player_id)
select pg_temp.t(case when n <= 12 then (n - 1) / 4 + 1 when n <= 14 then 4 else 5 end), pg_temp.s(), pg_temp.p(n)
from generate_series(1, 15) as n;

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select pg_temp.g(x.g), '32a00000-0000-0000-0000-000000000001', pg_temp.s(), pg_temp.t(x.h), pg_temp.t(x.a),
       '2026-03-01 18:00+00'::timestamptz + make_interval(days => x.g)
from (values (1, 1, 2), (2, 2, 1), (3, 3, 1), (4, 1, 3), (5, 2, 3), (6, 3, 2), (7, 1, 2)) as x(g, h, a);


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
select gm.id, tm.team_id, o.o, pg_temp.p((right(tm.team_id::text, 2)::int - 1) * 4 + o.o), o.pos
from public.games gm
cross join lateral (values (gm.home_team_id), (gm.away_team_id)) as tm(team_id)
cross join (values (1, 'P'), (2, 'C'), (3, '1B'), (4, 'SS')) as o(o, pos)
where gm.season_id = pg_temp.s() and gm.id <> pg_temp.g(5);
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
-- The batter reaches first on the shortstop's error (E6).
create function pg_temp.roe(p_g int) returns void language plpgsql as $$
declare v_batter uuid;
begin
  v_batter := (public.get_game_state(pg_temp.g(p_g)) -> 'batter' ->> 'player_id')::uuid;
  perform public.record_ball_in_play(pg_temp.g(p_g), 'reached_on_error', 'ground', null, null, null, null,
    jsonb_build_array(jsonb_build_object('runner_id', v_batter, 'from_base', 0, 'to_base', 1,
                                         'is_out', false, 'advance_reason', 'error')), 0, null,
    jsonb_build_array(jsonb_build_object('position', 6, 'credit', 'error', 'error_type', 'fielding')));
end;
$$;
create function pg_temp.forfeit(p_g int, p_winner int) returns void language sql as $$
  update public.games set status = 'forfeited', forfeit_winner_team_id = pg_temp.t(p_winner) where id = pg_temp.g(p_g);
$$;
-- "status home-away h home-away e home-away inn N win W"
create function pg_temp.tot(p_g int) returns text language sql as $$
  select format('%s %s-%s h %s-%s e %s-%s inn %s win %s', status, home_runs, away_runs, home_hits, away_hits,
                home_errors, away_errors, coalesce(innings::text, 'null'),
                coalesce(right(forfeit_winner_team_id::text, 1), 'null'))
    from public.v_game_totals where game_id = pg_temp.g(p_g);
$$;
-- "gp w-l-t rs-ra diff streak home w-l-t away w-l-t #rank"
create function pg_temp.st(p_t int) returns text language sql as $$
  select format('%s %s-%s-%s %s-%s %s %s home %s-%s-%s away %s-%s-%s #%s', gp, w, l, t, rs, ra, run_diff,
                coalesce(streak, 'null'), home_w, home_l, home_t, away_w, away_l, away_t, rank)
    from public.v_standings where season_id = pg_temp.s() and team_id = pg_temp.t(p_t);
$$;
-- "gp rs-ra ab h hr bb k sb avg obp slg outs er era whip e"
create function pg_temp.tss(p_t int) returns text language sql as $$
  select format('%s %s-%s ab %s h %s hr %s bb %s k %s sb %s avg %s obp %s slg %s outs %s er %s era %s whip %s e %s',
                gp, rs, ra, ab, h, hr, bb, k, sb, coalesce(avg::text, 'null'), coalesce(obp::text, 'null'),
                coalesce(slg::text, 'null'), team_outs_pitched, team_er, coalesce(team_era::text, 'null'),
                coalesce(team_whip::text, 'null'), team_e)
    from public.v_team_season_stats where season_id = pg_temp.s() and team_id = pg_temp.t(p_t);
$$;
grant execute on function pg_temp.p(int), pg_temp.g(int), pg_temp.t(int), pg_temp.s(), pg_temp.ks(int, int),
  pg_temp.hrs(int, int), pg_temp.roe(int), pg_temp.forfeit(int, int), pg_temp.tot(int), pg_temp.st(int),
  pg_temp.tss(int)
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
from unnest(array['v_game_totals', 'v_standings', 'v_team_season_stats']) as v;
set local role anon;
select throws_ok(format('select count(*) from public.%I', v), '42501', null,
  format('FN anon: reading %s is refused', v))
from unnest(array['v_game_totals', 'v_standings', 'v_team_season_stats']) as v;
reset role;

-- ============================================================
-- Games, as L1's commissioner
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"32000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(n)) from (values (1), (2), (3), (4), (6), (7)) v(n)$$,
  'the commissioner starts G1-G4, G6 and G7');

select is(pg_temp.st(4), '0 0-0-0 0-0 0 null home 0-0-0 away 0-0-0 #4',
  'STD: before any game ends, nobody has played (in-progress games are not counted)');

-- G1: B 1 in the top of the 1st, A 2 in the bottom. A wins 2-1.
select pg_temp.hrs(1, 1);
select pg_temp.ks(1, 3);
select pg_temp.hrs(1, 2);
select lives_ok($$select public.end_game(pg_temp.g(1))$$, 'G1 ends 2-1');
-- G2: A 3 in the top of the 1st at B. A wins 3-0.
select pg_temp.hrs(2, 3);
select pg_temp.ks(2, 3);
select lives_ok($$select public.end_game(pg_temp.g(2))$$, 'G2 ends 0-3');

select is((select streak from public.v_standings where team_id = pg_temp.t(1)), 'W2',
  'STD: streak W2 then L1: W2 after two wins');
select is(pg_temp.tss(1),
  '2 5-1 ab 8 h 5 hr 5 bb 0 k 3 sb 0 avg 0.625 obp 0.625 slg 2.500 outs 3 er 1 era 9.00 whip 1.00 e 0',
  'TSS: avg and team_era over two games');

-- G3: A reaches on E6 (once undone, once kept) and strikes out three times;
-- C hits a home run in the bottom of the 1st. C wins 1-0.
select pg_temp.roe(3);
select is((select sum(errors)::int from public.v_linescore where game_id = pg_temp.g(3)), 1,
  'TOT: the error counts while its play is live');
select lives_ok($$select public.undo_last(pg_temp.g(3))$$, 'G3: undo the reach on error');
select is(pg_temp.tot(3), 'in_progress 0-0 h 0-0 e 0-0 inn 1 win null',
  'TOT: an undone error play adds no error');
select pg_temp.roe(3);
select pg_temp.ks(3, 3);
select pg_temp.hrs(3, 1);
select lives_ok($$select public.end_game(pg_temp.g(3))$$, 'G3 ends 1-0');
select is((select streak from public.v_standings where team_id = pg_temp.t(1)), 'L1',
  'STD: streak W2 then L1: L1 after the loss');

-- G4: C 1 in the top, A 1 in the bottom. A 1-1 tie.
select pg_temp.hrs(4, 1);
select pg_temp.ks(4, 3);
select pg_temp.hrs(4, 1);
select lives_ok($$select public.end_game(pg_temp.g(4))$$, 'G4 ends 1-1');

-- G6: B scores 2 at C, then the game is forfeited to C. G5 is forfeited to C
-- before it starts. G7 stays in progress with B 1 run up.
select pg_temp.hrs(6, 2);
select lives_ok($$select pg_temp.forfeit(6, 3)$$, 'G6 (in progress, B 2-0 up) is forfeited to C');
select lives_ok($$select pg_temp.forfeit(5, 3)$$, 'G5 (scheduled) is forfeited to C');
select pg_temp.hrs(7, 1);

-- ============================================================
-- TOT
-- ============================================================
select is(pg_temp.tot(1), 'final 2-1 h 2-1 e 0-0 inn 1 win null', 'TOT: G1 totals');
select is(pg_temp.tot(3), 'final 1-0 h 1-0 e 1-0 inn 1 win null',
  'TOT: G3 totals; C (home) made the error A batted against');
select is(pg_temp.tot(5), 'forfeited 0-0 h 0-0 e 0-0 inn null win 3',
  'TOT: a game with no half reads 0 and no innings');
select is(pg_temp.tot(6), 'forfeited 0-2 h 0-2 e 0-0 inn 1 win 3',
  'TOT: a started forfeit keeps the runs scored before it');
select is(pg_temp.tot(7), 'in_progress 0-1 h 0-1 e 0-0 inn 1 win null', 'TOT: an in-progress game has a row');
select is((select count(*)::int from public.v_game_totals where season_id = pg_temp.s()), 7,
  'TOT: one row per game, every status');
select is(
  (select array_agg(format('%s %s/%s %s/%s %s/%s', right(gt.game_id::text, 1), gt.home_runs, gt.away_runs,
                           gt.home_hits, gt.away_hits, gt.home_errors, gt.away_errors) order by gt.game_id)
     from public.v_game_totals gt where gt.season_id = pg_temp.s()),
  (select array_agg(x.line order by x.id) from (
     select g.id, format('%s %s/%s %s/%s %s/%s', right(g.id::text, 1),
                         coalesce(sum(ls.runs) filter (where ls.batting_team_id = g.home_team_id), 0),
                         coalesce(sum(ls.runs) filter (where ls.batting_team_id = g.away_team_id), 0),
                         coalesce(sum(ls.hits) filter (where ls.batting_team_id = g.home_team_id), 0),
                         coalesce(sum(ls.hits) filter (where ls.batting_team_id = g.away_team_id), 0),
                         coalesce(sum(ls.errors) filter (where ls.batting_team_id = g.away_team_id), 0),
                         coalesce(sum(ls.errors) filter (where ls.batting_team_id = g.home_team_id), 0)) as line
       from public.games g left join public.v_linescore ls on ls.game_id = g.id
      where g.season_id = pg_temp.s() group by g.id) x),
  'TOT: v_game_totals hits and errors match v_linescore');

-- ============================================================
-- STD
-- ============================================================
select is(pg_temp.st(1), '4 2-1-1 6-3 3 T1 home 1-0-1 away 1-1-0 #2',
  'STD: final W/L/T and pct: A is 2-1-1, home/away split, ranked 2nd');
select is((select pct from public.v_standings where team_id = pg_temp.t(1)), 0.625::numeric,
  'STD: final W/L/T and pct: A pct = (2 + 0.5) / 4 = .625');
select is(pg_temp.st(3), '4 3-0-1 2-1 1 W2 home 2-0-0 away 1-0-1 #1',
  'STD: forfeit counts W/L, not runs: C is 3-0-1 with 2-1 runs (both forfeit wins add none)');
select is((select pct from public.v_standings where team_id = pg_temp.t(3)), 0.875::numeric,
  'STD: C pct = (3 + 0.5) / 4 = .875');
select is(pg_temp.st(2), '4 0-4-0 1-5 -4 L4 home 0-2-0 away 0-2-0 #3',
  'STD: forfeit counts W/L, not runs: B loses both forfeits and keeps 1 run scored (not G6''s 2)');
select is((select pct from public.v_standings where team_id = pg_temp.t(2)), 0::numeric, 'STD: B pct = 0');
select is((select array_agg(gb order by rank) from public.v_standings where season_id = pg_temp.s()),
  array[0, 1, 3.5, 1.5]::numeric[],
  'STD: gb vs leader: C 0, A ((3-2)+(1-0))/2 = 1, B 3.5, D 1.5');
select is((select gp + 0 from public.v_standings where team_id = pg_temp.t(1)), 4,
  'STD: in-progress game not in standings: A has 4 games, not 5');
select is((select ra from public.v_standings where team_id = pg_temp.t(1)), 3,
  'STD: in-progress game not in standings: G7''s run is not in A''s ra');
select is(pg_temp.st(4), '0 0-0-0 0-0 0 null home 0-0-0 away 0-0-0 #4',
  'STD: team with roster entry but no games: gp 0, no streak, rank last');
select is((select pct from public.v_standings where team_id = pg_temp.t(4)), null::numeric,
  'STD: team with roster entry but no games: pct null');
select is((select count(*)::int from public.v_standings where season_id = pg_temp.s()), 4,
  'STD: one row per team; the deleted team E has none');
select is((select count(*)::int from public.v_standings where season_id = pg_temp.s() and league_id <> '32a00000-0000-0000-0000-000000000001'), 0,
  'STD: league_id is the team''s league');

-- ============================================================
-- TSS
-- ============================================================
select is(pg_temp.tss(1),
  '4 6-3 ab 13 h 6 hr 6 bb 0 k 6 sb 0 avg 0.462 obp 0.462 slg 1.846 outs 6 er 3 era 13.50 whip 1.50 e 0',
  'TSS: A over the season (G1-G4; the reach on error is an at-bat, the undone one is not)');
select is(pg_temp.tss(2),
  '4 1-5 ab 6 h 3 hr 3 bb 0 k 3 sb 0 avg 0.500 obp 0.500 slg 2.000 outs 3 er 5 era 45.00 whip 5.00 e 0',
  'TSS: B counts G6''s two home runs (a forfeit''s plays count) but not its runs');
select is(pg_temp.tss(3),
  '4 2-1 ab 5 h 2 hr 2 bb 0 k 3 sb 0 avg 0.400 obp 0.400 slg 1.600 outs 3 er 3 era 27.00 whip 3.00 e 1',
  'TSS: C: the forfeit''s runs are earned runs against C''s pitching; one error');
select is(pg_temp.tss(4),
  '0 0-0 ab 0 h 0 hr 0 bb 0 k 0 sb 0 avg null obp null slg null outs 0 er 0 era null whip null e 0',
  'TSS: a team with no games reads 0 and null rates');
select is((select count(*)::int from public.v_team_season_stats where season_id = pg_temp.s()), 4,
  'TSS: one row per standings row');

-- ============================================================
-- VIS
-- ============================================================
set local request.jwt.claims = '{"sub":"32000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(
  (select format('%s/%s/%s',
     (select count(*) from public.v_game_totals where season_id = pg_temp.s()),
     (select count(*) from public.v_standings where season_id = pg_temp.s()),
     (select count(*) from public.v_team_season_stats where season_id = pg_temp.s()))),
  '7/4/4', 'VIS: a viewer sees every game, standings and team stats row');
select is(pg_temp.st(1), '4 2-1-1 6-3 3 T1 home 1-0-1 away 1-1-0 #2', 'VIS: and the viewer reads the same line');

set local request.jwt.claims = '{"sub":"32000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is((select count(*)::int from public.v_game_totals where season_id = pg_temp.s()), 0,
  'VIS: another league sees no rows in v_game_totals');
select is((select count(*)::int from public.v_standings where season_id = pg_temp.s()), 0,
  'VIS: another league sees no rows in v_standings');
select is((select count(*)::int from public.v_team_season_stats where season_id = pg_temp.s()), 0,
  'VIS: another league sees no rows in v_team_season_stats');

-- ============================================================
-- STR: a streak across a forfeit. C won G3, tied G4, then won G5 and G6 by
-- forfeit (W2). G8 (C at home to A, day 8) is added now and C wins it 1-0.
-- ============================================================
reset role;
set local request.jwt.claims = '';
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
values (pg_temp.g(8), '32a00000-0000-0000-0000-000000000001', pg_temp.s(), pg_temp.t(3), pg_temp.t(1),
        '2026-03-09 18:00+00');
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select pg_temp.g(8), pg_temp.t(x.t), o.o, pg_temp.p((x.t - 1) * 4 + o.o), o.pos
from (values (1), (3)) as x(t)
cross join (values (1, 'P'), (2, 'C'), (3, '1B'), (4, 'SS')) as o(o, pos);
select pg_temp.topup();
set local role authenticated;
set local request.jwt.claims = '{"sub":"32000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(8)); select pg_temp.ks(8, 3); select pg_temp.hrs(8, 1);
                  select public.end_game(pg_temp.g(8))$$,
  'STR: G8 ends C 1, A 0');
select is((select streak from public.v_standings where team_id = pg_temp.t(3)), 'W3',
  'STR: streak across a forfeit: the two forfeit wins and G8 make W3');

select * from finish();
rollback;
