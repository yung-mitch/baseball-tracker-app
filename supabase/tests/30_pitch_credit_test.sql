-- ============================================================
-- Phase 4 final review, I2: each pitch is credited to the pitcher who threw
-- it (20261026000600_pitch_credit.sql, D-56).
--
--   FN     v_pitch_pitcher is security invoker, select for authenticated
--          only; pitcher_game_pitches is still invoker with its path pinned.
--   MID    The reviewer's probe (limit 3): P1 throws three balls, a pitching
--          change brings in P5 from the bench, and P5 throws three strikes.
--          Each pitcher has 3: in get_game_state while the at-bat is open,
--          in pitcher_game_pitches, v_pitch_pitcher, v_pitching_stats (the
--          strikeout goes to P5, who was pitching when the at-bat ended,
--          since 20261027000300, D-61)
--          and v_pitcher_workload.
--   LIMIT  The reliever is at his limit after that batter: a change is
--          required and the next pitch is 55000 "pitch limit reached".
--          Bringing P1 back names his own 3 pitches, not 6.
--   REST   Rest days from the corrected count: both are eligible on the 12th
--          (3 pitches, 1 day), and game_pitcher_rest lists both for a game
--          on the 11th.
--   UNDO   Undoing P5's pitches and then the change gives P1 back his
--          at-bat with his own 3 pitches; P5 has no pitch and no workload
--          row. P1 finishes the batter (D-50).
--   END    end_game with an at-bat open (as after a walk-off on a runner
--          event, D-52): the game is final, the at-bat stays open with no
--          result, and the batter is charged with no plate appearance.
--   READ   A league viewer reads v_pitch_pitcher; a user outside the league
--          reads nothing.
--
-- Personas (30000000-0000-0000-0000-0000000000NN):
--   (Since 20261104000100 the roles below are mapped: commissioner and
--   league_admin -> owner; manager and team_admin -> scorer with my_team_id;
--   team viewer -> viewer. One role per user per league.)
--   01 mgr    T1 manager (T1 is home and scorer)
--   02 lview  L1 viewer
--   03 out    no membership
--
-- L1 (30a...01, America/Los_Angeles) with ruleset 30f...01: limit 3, ladder
-- 5:2 3:1. S1 30b...01. Teams T1, T2 (30d...0N). Players 30c...NN: P1-P6 on
-- T1, P7-P10 on T2. Games (T1 home, T2 away) at 19:00 Los Angeles:
-- G1 06-10, G2 06-11. Lineups in G1: T1 1 P1 P, 2 P2 C, 3 P3 1B, 4 P4 SS;
-- T2 1 P7 P, 2 P8 C, 3 P9 1B, 4 P10 SS. P5 and P6 are on T1's bench.
-- T2 bats first, so T1's pitcher is on the mound.
-- ============================================================

begin;
select plan(35);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('30000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('pitchcredit-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 3) as n;

insert into public.leagues (id, name, timezone) values
  ('30a00000-0000-0000-0000-000000000001', 'Pitch Credit', 'America/Los_Angeles');
insert into public.rulesets (id, league_id, name, max_pitches_per_outing, pitch_count_rest_rules) values
  ('30f00000-0000-0000-0000-000000000001', '30a00000-0000-0000-0000-000000000001', 'R1', 3,
   '[{"min_pitches":5,"rest_days":2},{"min_pitches":3,"rest_days":1}]');
update public.leagues set ruleset_id = '30f00000-0000-0000-0000-000000000001'
 where id = '30a00000-0000-0000-0000-000000000001';
insert into public.seasons (id, league_id, name, is_current) values
  ('30b00000-0000-0000-0000-000000000001', '30a00000-0000-0000-0000-000000000001', 'S1', true);
insert into public.teams (id, league_id, name) values
  ('30d00000-0000-0000-0000-000000000001', '30a00000-0000-0000-0000-000000000001', 'T1'),
  ('30d00000-0000-0000-0000-000000000002', '30a00000-0000-0000-0000-000000000001', 'T2');

insert into public.league_memberships (league_id, user_id, role) values
  ('30a00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'viewer');
-- Team roles are gone (20261104000100): a manager or team_admin is a league
-- scorer, a team viewer a league viewer, with my_team_id = the team.
insert into public.league_memberships (league_id, user_id, role, my_team_id)
select distinct on (t.league_id, v.u::uuid) t.league_id, v.u::uuid,
       case v.r when 'viewer' then 'viewer' else 'scorer' end, t.id
  from (values
  ('30d00000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'manager')) v(tm, u, r)
  join public.teams t on t.id = v.tm::uuid
 order by t.league_id, v.u::uuid, v.r = 'viewer'
on conflict (league_id, user_id) do update
  set role = case when league_memberships.role = 'owner' or excluded.role = 'viewer'
                  then league_memberships.role else excluded.role end,
      my_team_id = excluded.my_team_id;

insert into public.players (id, league_id, first_name, last_name)
select format('30c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '30a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 10) as n;

insert into public.roster_entries (team_id, season_id, player_id)
select case when n <= 6 then '30d00000-0000-0000-0000-000000000001'::uuid
            else '30d00000-0000-0000-0000-000000000002'::uuid end,
       '30b00000-0000-0000-0000-000000000001',
       format('30c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 10) as n;

-- 19:00 in Los Angeles (PDT, UTC-7) is 02:00 UTC the next day.
insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select format('30e00000-0000-0000-0000-0000000000%s', lpad(x.n::text, 2, '0'))::uuid,
       '30a00000-0000-0000-0000-000000000001', '30b00000-0000-0000-0000-000000000001',
       '30d00000-0000-0000-0000-000000000001', '30d00000-0000-0000-0000-000000000002',
       (x.local_day::date + 1)::timestamp at time zone 'UTC' + interval '2 hours'
from (values (1, '2026-06-10'), (2, '2026-06-11')) as x(n, local_day);

create function pg_temp.p(p_n int) returns uuid language sql immutable as $$
  select format('30c00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.g(p_n int) returns uuid language sql immutable as $$
  select format('30e00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(p_n int) returns uuid language sql immutable as $$
  select format('30d00000-0000-0000-0000-0000000000%s', lpad(p_n::text, 2, '0'))::uuid;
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
select pg_temp.g(1), pg_temp.t(x.t), x.o, pg_temp.p(x.p), x.pos
from (values
  (1, 1, 1, 'P'), (1, 2, 2, 'C'), (1, 3, 3, '1B'), (1, 4, 4, 'SS'),
  (2, 1, 7, 'P'), (2, 2, 8, 'C'), (2, 3, 9, '1B'), (2, 4, 10, 'SS')) as x(t, o, p, pos);
select pg_temp.topup();

create function pg_temp.throw(p_outcomes text[]) returns jsonb language plpgsql as $$
declare
  v_o text;
  v_s jsonb;
begin
  foreach v_o in array p_outcomes loop
    v_s := public.record_pitch(pg_temp.g(1), v_o);
  end loop;
  return v_s;
end;
$$;
-- "balls-strikes pa:open p:pitcher/pitches req:required".
create function pg_temp.sum(p_s jsonb) returns text language sql immutable as $$
  select format('%s-%s pa:%s p:%s/%s req:%s', p_s ->> 'balls', p_s ->> 'strikes', p_s ->> 'pa_open',
                right(p_s -> 'pitcher' ->> 'player_id', 2), p_s -> 'pitcher' ->> 'pitches',
                p_s ->> 'pitcher_change_required');
$$;
create function pg_temp.state() returns text language sql as $$
  select pg_temp.sum(public.get_game_state(pg_temp.g(1)));
$$;
create function pg_temp.sub(p_out int, p_in int) returns jsonb language plpgsql as $$
begin
  return public.substitute(pg_temp.g(1), pg_temp.t(1), pg_temp.p(p_out), pg_temp.p(p_in), 'pitching_change');
end;
$$;
-- The pitchers of the live pitches, in the order they were thrown.
create function pg_temp.credits() returns text language sql as $$
  select coalesce(string_agg(right(vp.pitcher_id::text, 2), ',' order by e.seq), '')
    from public.v_pitch_pitcher vp
    join public.pitches pi on pi.id = vp.pitch_id
    join public.game_events e on e.id = pi.event_id
   where vp.game_id = pg_temp.g(1);
$$;
-- Read as postgres, whatever the caller's RLS shows.
create function pg_temp.wl(p_p int) returns text language sql security definer as $$
  select format('%s/%s/%s/%s', w.game_date, w.pitches_thrown, w.rest_days_required, w.eligible_to_pitch_on)
    from public.v_pitcher_workload w where w.game_id = pg_temp.g(1) and w.pitcher_id = pg_temp.p(p_p);
$$;
create function pg_temp.ps(p_p int) returns text language sql security definer as $$
  select format('%s/%s/%s', s.pitches, s.bf, s.k)
    from public.v_pitching_stats s where s.game_id = pg_temp.g(1) and s.player_id = pg_temp.p(p_p);
$$;
create function pg_temp.gp(p_p int) returns int language sql security definer as $$
  select private.pitcher_game_pitches(pg_temp.g(1), pg_temp.p(p_p));
$$;
create function pg_temp.rest(p_g int) returns text language sql as $$
  select coalesce(string_agg(format('%s:%s:%s', right(r.team_id::text, 2), right(r.player_id::text, 2), r.eligible_on),
                             ',' order by r.team_id, r.player_id), '')
    from public.game_pitcher_rest(pg_temp.g(p_g)) r;
$$;
grant execute on function pg_temp.p(int), pg_temp.g(int), pg_temp.t(int), pg_temp.throw(text[]),
  pg_temp.sum(jsonb), pg_temp.state(), pg_temp.sub(int, int), pg_temp.credits(), pg_temp.wl(int),
  pg_temp.ps(int), pg_temp.gp(int), pg_temp.rest(int)
  to authenticated;

-- ============================================================
-- FN (as postgres)
-- ============================================================
select ok(
  (select c.reloptions @> array['security_invoker=true']
          and has_table_privilege('authenticated', c.oid, 'select')
          and not has_table_privilege('authenticated', c.oid, 'insert')
          and not has_table_privilege('anon', c.oid, 'select')
     from pg_class c where c.oid = 'public.v_pitch_pitcher'::regclass),
  'FN: v_pitch_pitcher is security invoker, select for authenticated only');
select ok(
  (select not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
     from pg_proc p where p.oid = to_regprocedure('private.pitcher_game_pitches(uuid, uuid)')),
  'FN: pitcher_game_pitches is still invoker, path pinned, authenticated only');

-- ============================================================
-- MID, as T1's manager
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"30000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(1))$$, 'MID: start G1');
select is(pg_temp.sum(pg_temp.throw(array['ball', 'ball', 'ball'])), '3-0 pa:true p:01/3 req:false',
  'MID: P1 throws three balls and reaches the limit; the at-bat goes on');
select is(pg_temp.sum(pg_temp.sub(1, 5)), '3-0 pa:true p:05/0 req:false',
  'MID: a pitching change mid at-bat brings in P5 with no pitches');
select is(pg_temp.sum(pg_temp.throw(array['called_strike'])), '3-1 pa:true p:05/1 req:false',
  'MID: the reliever''s first pitch is his, shown while the at-bat is open');
select is(pg_temp.sum(pg_temp.throw(array['called_strike', 'swinging_strike'])), '0-0 pa:false p:05/3 req:true',
  'MID: three strikes from P5 end the at-bat; P5 has 3');
select is(pg_temp.gp(1) || '/' || pg_temp.gp(5), '3/3',
  'MID: pitcher_game_pitches: P1 3, P5 3 (it was 6 and 0)');
select is(pg_temp.credits(), '01,01,01,05,05,05', 'MID: v_pitch_pitcher credits each pitch to who threw it');
select is(pg_temp.ps(1), '3/0/0',
  'MID: v_pitching_stats P1: 3 pitches; the strikeout is not his (D-61, 20261027000300)');
select is(pg_temp.ps(5), '3/1/1',
  'MID: v_pitching_stats P5: 3 pitches, and the batter and strikeout go to the pitcher at the end of the at-bat (D-61)');

-- ============================================================
-- LIMIT
-- ============================================================
select throws_ok($$select public.record_pitch(pg_temp.g(1), 'ball')$$,
  '55000', 'pitch limit reached: change pitchers before the next batter',
  'LIMIT: the reliever is at his own limit: the next batter waits for a change');
select throws_ok($$select pg_temp.sub(5, 1)$$,
  '55000', 'pitch limit reached: pitcher 30c00000-0000-0000-0000-000000000001 has thrown 3 pitches in this game (limit 3)',
  'LIMIT: bringing P1 back names his own 3 pitches');
select lives_ok($$select pg_temp.sub(5, 6)$$, 'LIMIT: a change to P6 is allowed');
select is(pg_temp.state(), '0-0 pa:false p:06/0 req:false', 'LIMIT: P6 is on the mound with no pitches');
select lives_ok($$select public.undo_last(pg_temp.g(1))$$, 'LIMIT: undo the change to P6');

-- ============================================================
-- REST
-- ============================================================
select is(pg_temp.wl(1), '2026-06-10/3/1/2026-06-12',
  'REST: P1 threw 3: 1 rest day, eligible on the 12th (it was 6: 2 days, the 13th)');
select is(pg_temp.wl(5), '2026-06-10/3/1/2026-06-12',
  'REST: P5 threw 3: 1 rest day, eligible on the 12th (it was 0: the same day)');
select is(pg_temp.rest(2), '01:01:2026-06-12,01:05:2026-06-12',
  'REST: game_pitcher_rest for the 11th lists P1 and P5 until the 12th');

-- ============================================================
-- UNDO
-- ============================================================
select lives_ok($$select public.undo_last(pg_temp.g(1)); select public.undo_last(pg_temp.g(1));
                  select public.undo_last(pg_temp.g(1))$$,
  'UNDO: undo P5''s three pitches');
select is(pg_temp.state(), '3-0 pa:true p:05/0 req:false', 'UNDO: P5 is back to 0 with the count at 3-0');
select is(pg_temp.sum(public.undo_last(pg_temp.g(1))), '3-0 pa:true p:01/3 req:false',
  'UNDO: undo the change: P1 is back with his own 3 pitches and the at-bat open');
select is(pg_temp.credits(), '01,01,01', 'UNDO: v_pitch_pitcher credits the live pitches to P1');
select is(pg_temp.wl(5), null, 'UNDO: P5 has no workload row');
select is(pg_temp.ps(5), null, 'UNDO: P5 has no pitching line');
select is(pg_temp.sum(pg_temp.throw(array['ball'])), '0-0 pa:false p:01/4 req:true',
  'UNDO: P1 finishes the batter with ball four (D-50); then a change is required');
select is(pg_temp.wl(1), '2026-06-10/4/1/2026-06-12', 'UNDO: P1''s workload is his 4 pitches');

-- ============================================================
-- END
-- ============================================================
select lives_ok($$select pg_temp.sub(1, 6)$$, 'END: P6 relieves P1');
select is(pg_temp.sum(pg_temp.throw(array['ball'])), '1-0 pa:true p:06/1 req:false', 'END: P6 throws a ball to P8');
select lives_ok($$select public.end_game(pg_temp.g(1))$$, 'END: end_game accepts a game with an at-bat open');
select is((select g.status || '/' || count(pa.id) || '/' || coalesce(string_agg(right(pa.batter_id::text, 2), ','), '')
             from public.games g
             left join public.plate_appearances pa
               on pa.game_id = g.id and pa.result is null and not pa.is_complete
            where g.id = pg_temp.g(1) group by g.status),
  'final/1/08', 'END: the game is final and P8''s at-bat stays open with no result');
select is((select coalesce(sum(b.pa), 0)::int from public.v_batting_stats b
            where b.game_id = pg_temp.g(1) and b.player_id = pg_temp.p(8)), 0,
  'END: P8 is charged with no plate appearance');

-- ============================================================
-- READ
-- ============================================================
set local request.jwt.claims = '{"sub":"30000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.v_pitch_pitcher where game_id = pg_temp.g(1)), 5,
  'READ: a league viewer reads v_pitch_pitcher');
set local request.jwt.claims = '{"sub":"30000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.v_pitch_pitcher where game_id = pg_temp.g(1)), 0,
  'READ: a user outside the league reads nothing');
reset role;
select is((select count(*)::int from public.v_pitch_pitcher vp
            join public.pitches pi on pi.id = vp.pitch_id
            join public.game_events e on e.id = pi.event_id and e.undone_at is not null), 0,
  'READ: an undone pitch is credited to nobody');

select * from finish();
rollback;
