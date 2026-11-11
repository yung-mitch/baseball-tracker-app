-- ============================================================
-- Simple leagues (v2), Task 4: starting and scoring with name-only sides
-- (20261104000400_name_only_scoring.sql).
--
-- Users (44000000-0000-0000-0000-0000000000NN): 01 owner, 02 scorer, 03 viewer.
-- League L (44a...01, UTC) with ruleset 44f...01: pitch limit 6, ladder 5:2
-- (5 or more pitches: two full days off).
-- Teams (44d...0N): R rostered (P1-P4, 44c...0N), N1 and N2 name_only.
-- Games (44e...0N), noon UTC:
--   G1 06-10 R home, N1 away. R: 1 P1 P, 2 P2 C, 3 P3 1B, 4 P4 SS.
--   G2 06-11 N1 home, N2 away (no lineups).
--   G3 06-11 R home, N2 away. R as G1 (P1 is resting after G1).
--   G4 06-12 R home, N1 away. R: 1 P3 1B (no pitcher).
--   G5 06-12 N1 home, N2 away (the SQL-writer check).
-- ============================================================
begin;
select plan(49);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('44000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('nos-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 3) as n;

insert into public.leagues (id, name, timezone) values
  ('44a00000-0000-0000-0000-000000000001', 'Name Only Scoring', 'UTC');
insert into public.rulesets (id, league_id, name, max_pitches_per_outing, pitch_count_rest_rules) values
  ('44f00000-0000-0000-0000-000000000001', '44a00000-0000-0000-0000-000000000001', 'R44', 6,
   '[{"min_pitches":5,"rest_days":2}]');
update public.leagues set ruleset_id = '44f00000-0000-0000-0000-000000000001'
 where id = '44a00000-0000-0000-0000-000000000001';
insert into public.seasons (id, league_id, name, is_current) values
  ('44b00000-0000-0000-0000-000000000001', '44a00000-0000-0000-0000-000000000001', 'S', true);
insert into public.league_memberships (league_id, user_id, role) values
  ('44a00000-0000-0000-0000-000000000001', '44000000-0000-0000-0000-000000000001', 'owner'),
  ('44a00000-0000-0000-0000-000000000001', '44000000-0000-0000-0000-000000000002', 'scorer'),
  ('44a00000-0000-0000-0000-000000000001', '44000000-0000-0000-0000-000000000003', 'viewer')
on conflict (league_id, user_id) do update set role = excluded.role;
insert into public.teams (id, league_id, name, kind) values
  ('44d00000-0000-0000-0000-000000000001', '44a00000-0000-0000-0000-000000000001', 'Rost', 'rostered'),
  ('44d00000-0000-0000-0000-000000000002', '44a00000-0000-0000-0000-000000000001', 'Nobodies', 'name_only'),
  ('44d00000-0000-0000-0000-000000000003', '44a00000-0000-0000-0000-000000000001', 'Nulls', 'name_only');
insert into public.players (id, league_id, first_name, last_name)
select format('44c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '44a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 4) as n;
insert into public.roster_entries (team_id, season_id, player_id)
select '44d00000-0000-0000-0000-000000000001', '44b00000-0000-0000-0000-000000000001',
       format('44c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 4) as n;

create function pg_temp.p(n int) returns uuid language sql immutable as $$
  select format('44c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.g(n int) returns uuid language sql immutable as $$
  select format('44e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.t(n int) returns uuid language sql immutable as $$
  select format('44d00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
-- A team's placeholder for a slot (read as postgres).
create function pg_temp.ph(p_team int, p_slot int) returns uuid language sql security definer as $$
  select id from public.players where placeholder_team_id = pg_temp.t(p_team) and placeholder_slot = p_slot $$;

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select pg_temp.g(x.n), '44a00000-0000-0000-0000-000000000001', '44b00000-0000-0000-0000-000000000001',
       pg_temp.t(x.h), pg_temp.t(x.a), (x.d::date + time '12:00') at time zone 'UTC'
from (values (1, 1, 2, '2026-06-10'), (2, 2, 3, '2026-06-11'), (3, 1, 3, '2026-06-11'),
             (4, 1, 2, '2026-06-12'), (5, 2, 3, '2026-06-12')) as x(n, h, a, d);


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
select pg_temp.g(gs.g), pg_temp.t(1), x.o, pg_temp.p(x.p), x.pos
from (values (1), (3)) as gs(g)
cross join (values (1, 1, 'P'), (2, 2, 'C'), (3, 3, '1B'), (4, 4, 'SS')) as x(o, p, pos)
union all
select pg_temp.g(4), pg_temp.t(1), 1, pg_temp.p(3), '1B';
select pg_temp.topup();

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
create function pg_temp.single(p_g int) returns jsonb language plpgsql as $$
declare v_batter uuid := (public.get_game_state(pg_temp.g(p_g)) -> 'batter' ->> 'player_id')::uuid;
begin
  return public.record_ball_in_play(pg_temp.g(p_g), 'single', 'line', null, null, null, null,
    jsonb_build_array(jsonb_build_object('runner_id', v_batter, 'from_base', 0, 'to_base', 1, 'advance_reason', 'hit')));
end;
$$;
create function pg_temp.slots(p_g int, p_t int) returns text language sql security definer as $$
  select coalesce(string_agg(format('%s:%s:%s', s.batting_order, coalesce(p.placeholder_slot::text, 'real'),
                                    coalesce(s.fielding_position, '-')), ',' order by s.batting_order), '')
    from public.lineup_slots s join public.players p on p.id = s.player_id
   where s.game_id = pg_temp.g(p_g) and s.team_id = pg_temp.t(p_t)
     and (p.placeholder_team_id is null or p.placeholder_team_id = pg_temp.t(p_t));
$$;
create function pg_temp.mound(p_g int) returns text language sql security definer as $$
  select string_agg(format('%s=%s', right(a.team_id::text, 1),
                           coalesce('ph' || p.placeholder_slot::text, right(p.id::text, 2))), ',' order by a.team_id)
    from public.pitching_appearances a join public.players p on p.id = a.pitcher_id
   where a.game_id = pg_temp.g(p_g) and a.exited_event_id is null;
$$;

-- ============================================================
-- Shape
-- ============================================================
select has_function('public', 'prepare_name_only_lineup', array['uuid', 'uuid', 'integer'],
  'prepare_name_only_lineup(uuid, uuid, int) exists');
select is((select prosecdef from pg_proc where oid = 'public.prepare_name_only_lineup(uuid, uuid, int)'::regprocedure),
  true, 'prepare_name_only_lineup is security definer');
select col_is_null('public', 'fielding_credits', 'player_id', 'fielding_credits.player_id is nullable');
select col_is_null('public', 'lineup_slots', 'fielding_position', 'lineup_slots.fielding_position is nullable');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values (pg_temp.g(4), pg_temp.t(1), 2, pg_temp.p(4), null)$$,
  '23514', null, 'a rostered team''s lineup slot still needs a position');

-- ============================================================
-- prepare_name_only_lineup
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"44000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.prepare_name_only_lineup(pg_temp.g(2), pg_temp.t(3), 4)$$,
  '42501', null, 'PREP: a viewer is refused');
set local request.jwt.claims = '{"sub":"44000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.prepare_name_only_lineup(pg_temp.g(1), pg_temp.t(1), 9)$$,
  '22023', null, 'PREP: a rostered team is refused');
select throws_ok($$select public.prepare_name_only_lineup(pg_temp.g(2), pg_temp.t(3), 0)$$,
  '22023', null, 'PREP: 0 slots is refused');
select throws_ok($$select public.prepare_name_only_lineup(pg_temp.g(2), pg_temp.t(3), 31)$$,
  '22023', null, 'PREP: 31 slots is refused');
select throws_ok($$select public.prepare_name_only_lineup(pg_temp.g(1), pg_temp.t(3), 9)$$,
  '42501', null, 'PREP: a team not in the game is refused');
select lives_ok($$select public.prepare_name_only_lineup(pg_temp.g(2), pg_temp.t(3), 4)$$,
  'PREP: a scorer prepares 4 placeholder slots');
select is(pg_temp.slots(2, 3), '1:1:-,2:2:-,3:3:-,4:4:-', 'PREP: slots 1..4 hold placeholders 1..4, no position');
select lives_ok($$select public.prepare_name_only_lineup(pg_temp.g(2), pg_temp.t(3), 3)$$,
  'PREP: preparing again');
select is(pg_temp.slots(2, 3), '1:1:-,2:2:-,3:3:-', 'PREP: ... replaces the lineup');

-- Eligibility: a team's own placeholder is eligible for it, not for another team.
select is(private.roster_player_problem(pg_temp.g(2), pg_temp.t(3), pg_temp.ph(3, 1)), null,
  'ELIG: a placeholder is eligible for its own team');
select is(private.roster_player_problem(pg_temp.g(2), pg_temp.t(2), pg_temp.ph(3, 1)), 'not_on_roster',
  'ELIG: not for another team');

-- ============================================================
-- G1: rostered vs name-only
-- ============================================================
select lives_ok($$select public.start_game(pg_temp.g(1))$$, 'G1: a scorer starts rostered vs name-only');
select is(pg_temp.slots(1, 2), '1:1:-,2:2:-,3:3:-,4:4:-,5:5:-,6:6:-,7:7:-,8:8:-,9:9:-',
  'G1: the name-only side gets 9 placeholder slots');
select is(pg_temp.mound(1), '1=01,2=ph0', 'G1: R''s P1 and N1''s slot-0 placeholder are on the mound');
select is((public.get_game_state(pg_temp.g(1)) -> 'batter' ->> 'player_id')::uuid, pg_temp.ph(2, 1),
  'G1: N1''s placeholder 1 leads off');
select is((pg_temp.single(1) -> 'runners' ->> 'first')::uuid, pg_temp.ph(2, 1),
  'G1: the placeholder singles and stands on first');
select is((select hits::int from public.v_linescore where game_id = pg_temp.g(1) and inning_number = 1 and half = 'top'), 1,
  'G1: the linescore counts the hit');

-- The rostered pitcher hits the limit (6): 1 + 3 + 3 = 7 pitches.
select pg_temp.throw(1, array['called_strike','called_strike','called_strike']);
select is(pg_temp.throw(1, array['called_strike','called_strike','called_strike']) ->> 'pitcher_change_required', 'true',
  'LIMIT: the rostered pitcher at 7 pitches must be changed');
select throws_like($$select public.record_pitch(pg_temp.g(1), 'ball')$$,
  'pitch limit reached%', 'LIMIT: the next pitch is refused');
select lives_ok($$select public.substitute(pg_temp.g(1), pg_temp.t(1), pg_temp.p(1), pg_temp.p(2), 'pitching_change', 'P')$$,
  'LIMIT: a pitching change');
select is(pg_temp.throw(1, array['called_strike','called_strike','called_strike']) ->> 'half', 'bottom',
  'G1: three out, bottom of the first');
select is(pg_temp.mound(1), '1=02,2=ph0', 'G1: N1''s placeholder pitches the bottom half');

-- The name-only pitcher is never limited: two walks are 8 pitches.
select is(pg_temp.throw(1, array['ball','ball','ball','ball','ball','ball','ball','ball']) ->> 'pitcher_change_required', 'false',
  'LIMIT: the name-only pitcher at 8 pitches need not be changed');
select lives_ok($$select public.record_pitch(pg_temp.g(1), 'ball')$$, 'LIMIT: ... and the 9th pitch is taken');

-- An error by the name-only defence: a team-level credit.
select lives_ok($$select public.record_ball_in_play(pg_temp.g(1), 'reached_on_error', 'ground', null, null, null, null,
    jsonb_build_array(
      jsonb_build_object('runner_id', pg_temp.p(1), 'from_base', 2, 'to_base', 3, 'advance_reason', 'forced'),
      jsonb_build_object('runner_id', pg_temp.p(2), 'from_base', 1, 'to_base', 2, 'advance_reason', 'forced'),
      jsonb_build_object('runner_id', pg_temp.p(3), 'from_base', 0, 'to_base', 1, 'advance_reason', 'error')),
    0, null, '[{"position":6,"credit":"error","error_type":"throwing"}]'::jsonb)$$,
  'ERR: E6 by the name-only defence is recorded');
select is((select string_agg(format('%s:%s:%s:%s', coalesce(fc.player_id::text, 'null'), fc.position, fc.credit_type, fc.error_type), ',')
             from public.fielding_credits fc join public.plays pl on pl.id = fc.play_id
            where pl.game_id = pg_temp.g(1)),
  'null:SS:error:throwing', 'ERR: the credit has no player');
select is((select errors::int from public.v_linescore where game_id = pg_temp.g(1) and inning_number = 1 and half = 'bottom'), 1,
  'ERR: v_linescore counts the error');
select is((select format('%s/%s', home_errors, away_errors) from public.v_game_totals where game_id = pg_temp.g(1)), '0/1',
  'ERR: v_game_totals charges it to the name-only (away) side');
select is((select count(*)::int from public.v_fielding_stats where game_id = pg_temp.g(1) and player_id is null), 0,
  'ERR: v_fielding_stats has no player-less row');
select throws_ok($$select public.record_ball_in_play(pg_temp.g(1), 'groundout', 'ground', null, null, null, null,
    jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(4), 'from_base', 0, 'is_out', true, 'advance_reason', 'forced')),
    0, null, '[{"position":6,"credit":"assist"},{"position":3,"credit":"putout"},{"position":10,"credit":"putout"}]'::jsonb)$$,
  '22023', null, 'ERR: the shape checks still apply to a name-only defence');
select lives_ok($$select public.undo_last(pg_temp.g(1))$$, 'ERR: undo the error');
select is((select errors::int from public.v_linescore where game_id = pg_temp.g(1) and inning_number = 1 and half = 'bottom'), 0,
  'ERR: undone, the error no longer counts');

-- ============================================================
-- Rest: a rostered pitcher still rests; the override is owner-only.
-- ============================================================
select throws_like($$select public.start_game(pg_temp.g(3))$$, '%must rest%',
  'REST: P1 (7 pitches on 06-10) cannot start on 06-11');
select throws_ok($$select public.start_game(pg_temp.g(3), 'tournament')$$,
  '42501', null, 'REST: a scorer may not override rest');
set local request.jwt.claims = '{"sub":"44000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(3), 'tournament')$$, 'REST: the owner overrides');
select is((select format('%s:%s', right(o.pitcher_id::text, 2), right(o.created_by::text, 2))
             from public.pitcher_rest_overrides o where o.game_id = pg_temp.g(3)),
  '01:01', 'REST: the override row names P1 and the owner');
select is(pg_temp.mound(3), '1=01,3=ph0', 'REST: G3 starts with P1 and N2''s placeholder pitcher');

-- ============================================================
-- G2: name-only vs name-only (N1's placeholder pitched 9 times yesterday).
-- ============================================================
set local request.jwt.claims = '{"sub":"44000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(2))$$, 'G2: a scorer starts name-only vs name-only');
select is(format('%s|%s', (select count(*) from public.lineup_slots where game_id = pg_temp.g(2) and team_id = pg_temp.t(2)),
                          (select count(*) from public.lineup_slots where game_id = pg_temp.g(2) and team_id = pg_temp.t(3))),
  '9|3', 'G2: N1 gets 9 slots, N2 keeps its prepared 3');
select is(pg_temp.mound(2), '2=ph0,3=ph0', 'G2: both slot-0 placeholders pitch');
select is((pg_temp.single(2) -> 'runners' ->> 'first')::uuid, pg_temp.ph(3, 1),
  'G2: N2''s placeholder 1 singles');

-- ============================================================
-- Unchanged rules for rostered sides, and the SQL writer.
-- ============================================================
select throws_ok($$select public.start_game(pg_temp.g(4))$$, '22023', 'team 44d00000-0000-0000-0000-000000000001 has no pitcher in the lineup',
  'G4: a rostered side still needs a pitcher');
select throws_ok($$select public.prepare_name_only_lineup(pg_temp.g(1), pg_temp.t(2), 9)$$,
  '22023', null, 'PREP: a game that is not scheduled is refused');
reset role;
select throws_like($$update public.games set status = 'in_progress' where id = pg_temp.g(5)$$,
  '%start the game with start_game%', 'GUARD: a name-only game still starts only through start_game');

select * from finish();
rollback;
