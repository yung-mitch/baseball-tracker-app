-- ============================================================
-- Passed balls on the catcher and pitch locations by pitcher (D-148,
-- 20261119000100_passed_balls_pitch_locations.sql).
--
--   PB    A passed ball is charged to the fielding team's catcher at that
--         moment; after a defensive change at C the next one goes to the new
--         catcher. Clients cannot write passed_balls. An undone passed ball
--         stays in the table but leaves v_season_passed_balls. Only counted
--         games count. A viewer of the league reads the rows; another
--         league's member reads none.
--   LOC   v_pitch_locations lists the pitches with a zone mark, with the
--         pitcher who threw them (a reliever's pitches are his), the batter,
--         the outcome and the count; pitches with no mark are left out.
--
-- Personas (53000000-0000-0000-0000-0000000000NN): 01 owner of L1,
--   02 viewer of L1, 03 owner of L2.
-- L1 53a...01, season 53b...01, teams T1 (home) 53d...01, T2 (away) 53d...02.
-- Players 53c...NN in L1: P1-P6 on T1, P7-P12 on T2.
-- G1 53e...01. Lineups T1: 1 P1 P, 2 P2 C, 3 P3 1B, 4 P4 SS;
--                   T2: 1 P7 P, 2 P8 C, 3 P9 1B, 4 P10 SS (plus fillers).
-- T2 bats first, so T1 fields in the top: P1 pitches and P2 catches.
-- ============================================================

begin;
select plan(15);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('53000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('pb-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 3) as n;

insert into public.leagues (id, name) values
  ('53a00000-0000-0000-0000-000000000001', 'PB One'),
  ('53a00000-0000-0000-0000-000000000002', 'PB Two');
insert into public.seasons (id, league_id, name, is_current) values
  ('53b00000-0000-0000-0000-000000000001', '53a00000-0000-0000-0000-000000000001', 'S1', true);
insert into public.teams (id, league_id, name) values
  ('53d00000-0000-0000-0000-000000000001', '53a00000-0000-0000-0000-000000000001', 'T1'),
  ('53d00000-0000-0000-0000-000000000002', '53a00000-0000-0000-0000-000000000001', 'T2');
insert into public.league_memberships (league_id, user_id, role) values
  ('53a00000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000001', 'owner'),
  ('53a00000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000002', 'viewer'),
  ('53a00000-0000-0000-0000-000000000002', '53000000-0000-0000-0000-000000000003', 'owner');

insert into public.players (id, league_id, first_name, last_name)
select format('53c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '53a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 12) as n;
insert into public.roster_entries (team_id, season_id, player_id)
select case when n <= 6 then '53d00000-0000-0000-0000-000000000001'::uuid
            else '53d00000-0000-0000-0000-000000000002'::uuid end,
       '53b00000-0000-0000-0000-000000000001',
       format('53c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 12) as n;

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at) values
  ('53e00000-0000-0000-0000-000000000001', '53a00000-0000-0000-0000-000000000001',
   '53b00000-0000-0000-0000-000000000001', '53d00000-0000-0000-0000-000000000001',
   '53d00000-0000-0000-0000-000000000002', '2026-01-02 18:00+00');

create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('53c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('53d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g() returns uuid language sql immutable as $$
  select '53e00000-0000-0000-0000-000000000001'::uuid;
$$;

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select pg_temp.g(), pg_temp.t(x.t), x.o, pg_temp.p(x.p), x.pos
from (values
  (1, 1, 1, 'P'), (1, 2, 2, 'C'), (1, 3, 3, '1B'), (1, 4, 4, 'SS'),
  (2, 1, 7, 'P'), (2, 2, 8, 'C'), (2, 3, 9, '1B'), (2, 4, 10, 'SS')) as x(t, o, p, pos);

-- Nine-position rule (D-122): fill the open positions with rostered fillers, who bat last.
do $$
declare
  r record;
  v_missing text[];
  v_pid uuid;
  i int;
begin
  for r in
    select s.team_id, max(s.batting_order) as mo, array_agg(s.fielding_position) as pos
      from public.lineup_slots s where s.game_id = pg_temp.g() group by s.team_id
  loop
    v_missing := private.missing_fielding_positions(r.pos);
    for i in 1 .. cardinality(v_missing) loop
      insert into public.players (league_id, first_name, last_name)
      values ('53a00000-0000-0000-0000-000000000001', 'Filler', r.team_id::text || '/' || i)
      returning id into v_pid;
      insert into public.roster_entries (team_id, season_id, player_id)
      values (r.team_id, '53b00000-0000-0000-0000-000000000001', v_pid);
      insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
      values (pg_temp.g(), r.team_id, r.mo + i, v_pid, v_missing[i]);
    end loop;
  end loop;
end;
$$;

-- Scoring steps, as the current caller.
create function pg_temp.leadoff() returns void language plpgsql as $$
begin
  perform public.record_pitch(p_game_id => pg_temp.g(), p_outcome => 'ball', p_zone_x => 0.2, p_zone_y => 0.3);
  perform public.record_pitch(p_game_id => pg_temp.g(), p_outcome => 'called_strike', p_zone_x => 0.5, p_zone_y => 0.5);
  perform public.record_pitch(p_game_id => pg_temp.g(), p_outcome => 'foul');
  perform public.record_free_base(p_game_id => pg_temp.g(), p_kind => 'intentional_walk');
end;
$$;
create function pg_temp.pb_then_undo() returns void language plpgsql as $$
begin
  perform public.record_runner_event(pg_temp.g(), 'passed_ball',
    jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(7), 'from_base', 3, 'to_base', 4, 'is_out', false)));
  perform public.undo_last(pg_temp.g());
end;
$$;

-- Read as postgres, whatever the caller's RLS shows.
create function pg_temp.charged() returns text language sql security definer as $$
  select coalesce(string_agg(right(pb.catcher_id::text, 2), ',' order by e.seq), '')
    from public.passed_balls pb
    join public.plays p on p.id = pb.play_id
    join public.game_events e on e.id = p.event_id
   where pb.game_id = pg_temp.g();
$$;
create function pg_temp.season_pb() returns text language sql security definer as $$
  select coalesce(string_agg(right(player_id::text, 2) || '=' || pb, ',' order by player_id), '')
    from public.v_season_passed_balls where season_id = '53b00000-0000-0000-0000-000000000001';
$$;

-- ============================================================
-- PB
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"53000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g())$$, 'start G1');

-- P7 leads off: two marked pitches, one unmarked, then a walk on an intentional walk.
select lives_ok($$select pg_temp.leadoff()$$, 'LOC: P7 sees three pitches, two of them marked, and walks');

select lives_ok($$select public.record_runner_event(pg_temp.g(), 'passed_ball',
  jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(7), 'from_base', 1, 'to_base', 2, 'is_out', false)))$$,
  'PB: a passed ball moves P7 to second');
select is(pg_temp.charged(), '02', 'PB: charged to P2, the catcher');

select throws_ok($$insert into public.passed_balls (play_id, game_id, catcher_id)
  select p.id, p.game_id, pg_temp.p(3) from public.plays p where p.game_id = pg_temp.g() limit 1$$,
  '42501', null, 'PB: a client cannot write passed_balls');

-- A new catcher: P5 replaces P2 behind the plate.
select lives_ok($$select public.substitute(pg_temp.g(), pg_temp.t(1), pg_temp.p(2), pg_temp.p(5), 'defensive', 'C')$$,
  'PB: P5 comes in to catch');
select lives_ok($$select public.record_runner_event(pg_temp.g(), 'passed_ball',
  jsonb_build_array(jsonb_build_object('runner_id', pg_temp.p(7), 'from_base', 2, 'to_base', 3, 'is_out', false)))$$,
  'PB: a second passed ball moves P7 to third');
select is(pg_temp.charged(), '02,05', 'PB: the second goes to P5, the catcher now');

-- A third, undone.
select lives_ok($$select pg_temp.pb_then_undo()$$, 'PB: a third passed ball, undone');

select is(pg_temp.season_pb(), '', 'PB: nothing counts while the game is in progress');
select lives_ok($$select public.end_game(pg_temp.g())$$, 'PB: end G1');
select is(pg_temp.season_pb(), '02=1,05=1', 'PB: a final game counts its live passed balls, one each');

-- ============================================================
-- LOC, and who reads it
-- ============================================================
set local request.jwt.claims = '{"sub":"53000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  (select string_agg(format('%s:%s:%s:%s-%s', right(pitcher_id::text, 2), right(batter_id::text, 2), outcome,
                            balls_before, strikes_before), ',' order by balls_before, strikes_before)
     from public.v_pitch_locations where game_id = pg_temp.g()),
  '01:07:ball:0-0,01:07:called_strike:1-0',
  'LOC: a viewer reads the two marked pitches, thrown by P1 to P7, with the count before each');
select is(
  (select string_agg(pitch_number::text, ',' order by pitch_number) || ':' || count(distinct plate_appearance_id)::text
     from public.v_pitch_locations where game_id = pg_temp.g()),
  '1,2:1',
  'LOC: each marked pitch names its plate appearance and its number in it (D-154)');

set local request.jwt.claims = '{"sub":"53000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(
  (select count(*)::int from public.passed_balls) + (select count(*)::int from public.v_pitch_locations),
  0, 'PB, LOC: another league''s owner reads nothing');

select * from finish();
rollback;
