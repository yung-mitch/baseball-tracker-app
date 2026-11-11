-- ============================================================
-- Simple leagues (v2), Task 6: placeholder-aware stats and the placeholder
-- guard trigger (20261104000600_placeholder_stats.sql).
--
-- Users (46000000-0000-0000-0000-0000000000NN): 01 owner, 02 scorer.
-- League L (46a...01, UTC), regulation 1 inning. Teams: R rostered (home,
-- players P1-P6 = 46c...01-06, batting 1-6, P1 pitches), N name_only (away),
-- X rostered with no roster and no game, Y name_only with no game.
-- Game G (noon UTC, 2026-06-10), scored by the scorer:
--   top 1  N bats: ph1 single, ph2 double (ph1 scores), ph3-ph5 fly out.
--          Then slot 1 is named "Lefty" (a light player), so his single is
--          re-credited to him.
--   bot 1  R bats: P1 reaches on a fielding error by N's defence (a
--          team-level credit), P2 single, P3 home run (3 runs), P4-P6 fly
--          out. R wins 3-1.
-- ============================================================
begin;
select plan(35);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('46000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('ph-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 2) as n;

insert into public.leagues (id, name, timezone) values
  ('46a00000-0000-0000-0000-000000000001', 'Placeholder Stats', 'UTC');
insert into public.rulesets (id, league_id, name, regulation_innings) values
  ('46f00000-0000-0000-0000-000000000001', '46a00000-0000-0000-0000-000000000001', 'R46', 1);
update public.leagues set ruleset_id = '46f00000-0000-0000-0000-000000000001'
 where id = '46a00000-0000-0000-0000-000000000001';
insert into public.seasons (id, league_id, name, is_current) values
  ('46b00000-0000-0000-0000-000000000001', '46a00000-0000-0000-0000-000000000001', 'S', true);
insert into public.league_memberships (league_id, user_id, role) values
  ('46a00000-0000-0000-0000-000000000001', '46000000-0000-0000-0000-000000000001', 'owner'),
  ('46a00000-0000-0000-0000-000000000001', '46000000-0000-0000-0000-000000000002', 'scorer')
on conflict (league_id, user_id) do update set role = excluded.role;
insert into public.teams (id, league_id, name, kind) values
  ('46d00000-0000-0000-0000-000000000001', '46a00000-0000-0000-0000-000000000001', 'R', 'rostered'),
  ('46d00000-0000-0000-0000-000000000002', '46a00000-0000-0000-0000-000000000001', 'N', 'name_only'),
  ('46d00000-0000-0000-0000-000000000003', '46a00000-0000-0000-0000-000000000001', 'X', 'rostered'),
  ('46d00000-0000-0000-0000-000000000004', '46a00000-0000-0000-0000-000000000001', 'Y', 'name_only');
insert into public.players (id, league_id, first_name, last_name)
select format('46c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '46a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 6) as n;
insert into public.roster_entries (team_id, season_id, player_id)
select '46d00000-0000-0000-0000-000000000001', '46b00000-0000-0000-0000-000000000001',
       format('46c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 6) as n;

create function pg_temp.p(n int) returns uuid language sql immutable as $$
  select format('46c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.t(n int) returns uuid language sql immutable as $$
  select format('46d00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.ph(p_slot int) returns uuid language sql security definer as $$
  select id from public.players where placeholder_team_id = pg_temp.t(2) and placeholder_slot = p_slot $$;

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
values ('46e00000-0000-0000-0000-000000000001', '46a00000-0000-0000-0000-000000000001',
        '46b00000-0000-0000-0000-000000000001', pg_temp.t(1), pg_temp.t(2),
        timestamptz '2026-06-10 12:00+00');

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
select '46e00000-0000-0000-0000-000000000001', pg_temp.t(1), x.o, pg_temp.p(x.o), x.pos
from (values (1, 'P'), (2, 'C'), (3, '1B'), (4, '2B'), (5, '3B'), (6, 'SS')) as x(o, pos);
select pg_temp.topup();

-- A one-advance helper: the batter (or a named runner) to a base, or out.
create function pg_temp.adv(p_runner uuid, p_from int, p_to int, p_reason text) returns jsonb
language sql as $$
  select case when p_to is null
    then jsonb_build_object('runner_id', p_runner, 'from_base', p_from, 'is_out', true, 'advance_reason', p_reason)
    else jsonb_build_object('runner_id', p_runner, 'from_base', p_from, 'to_base', p_to,
                            'is_out', false, 'advance_reason', p_reason) end;
$$;
create function pg_temp.batter() returns uuid language sql as $$
  select (public.get_game_state('46e00000-0000-0000-0000-000000000001') -> 'batter' ->> 'player_id')::uuid $$;
create function pg_temp.fly() returns void language plpgsql as $$
begin
  perform public.record_ball_in_play('46e00000-0000-0000-0000-000000000001', 'flyout', 'fly', null, null, null, null,
    jsonb_build_array(pg_temp.adv(pg_temp.batter(), 0, null, 'tag_up')));
end;
$$;
create function pg_temp.version() returns bigint language sql security definer as $$
  select state_version from public.games where id = '46e00000-0000-0000-0000-000000000001' $$;

-- ============================================================
-- Score the game as the scorer.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"46000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.start_game('46e00000-0000-0000-0000-000000000001')$$, 'SETUP: the scorer starts the game');

select lives_ok($$
  select public.record_ball_in_play('46e00000-0000-0000-0000-000000000001', 'single', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.adv(pg_temp.ph(1), 0, 1, 'hit')));
  select public.record_ball_in_play('46e00000-0000-0000-0000-000000000001', 'double', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.adv(pg_temp.ph(1), 1, 4, 'hit'), pg_temp.adv(pg_temp.ph(2), 0, 2, 'hit')), 1);
  select pg_temp.fly();
  select pg_temp.fly();
  select pg_temp.fly();
$$, 'SETUP: top 1, N scores a run on a single and a double');

-- Name slot 1: his single is re-credited to a light player.
select lives_ok($$select public.name_lineup_slot('46e00000-0000-0000-0000-000000000001', pg_temp.t(2), 1,
                          pg_temp.version(), null, 'Lefty', 'Lopez', '7')$$,
  'SETUP: slot 1 is named Lefty');

select lives_ok($$
  select public.record_ball_in_play('46e00000-0000-0000-0000-000000000001', 'reached_on_error', 'ground', null, null, null, null,
    jsonb_build_array(pg_temp.adv(pg_temp.p(1), 0, 1, 'error')), 0, null,
    '[{"position":6,"credit":"error","error_type":"fielding"}]'::jsonb);
  select public.record_ball_in_play('46e00000-0000-0000-0000-000000000001', 'single', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.adv(pg_temp.p(1), 1, 2, 'hit'), pg_temp.adv(pg_temp.p(2), 0, 1, 'hit')));
  select public.record_ball_in_play('46e00000-0000-0000-0000-000000000001', 'home_run', 'fly', null, null, null, null,
    jsonb_build_array(pg_temp.adv(pg_temp.p(2), 1, 4, 'hit'), pg_temp.adv(pg_temp.p(1), 2, 4, 'hit'),
                      pg_temp.adv(pg_temp.p(3), 0, 4, 'hit')), 3);
  select pg_temp.fly();
  select pg_temp.fly();
  select pg_temp.fly();
$$, 'SETUP: bottom 1, R scores three');
select lives_ok($$select public.end_game('46e00000-0000-0000-0000-000000000001')$$, 'SETUP: the game ends');
reset role;

-- ============================================================
-- Player-level views leave placeholders out
-- ============================================================
select is((select count(*)::int from public.v_game_batting_log l join public.players p on p.id = l.player_id
            where l.game_id = '46e00000-0000-0000-0000-000000000001' and p.placeholder_team_id is not null),
  0, 'v_game_batting_log has no placeholder rows');
select is((select count(*)::int from public.v_game_batting_log where game_id = '46e00000-0000-0000-0000-000000000001'),
  7, 'v_game_batting_log: six rostered batters and Lefty');
select is((select count(*)::int from public.v_game_pitching_log l join public.players p on p.id = l.player_id
            where l.game_id = '46e00000-0000-0000-0000-000000000001' and p.placeholder_team_id is not null),
  0, 'v_game_pitching_log has no placeholder rows');
select is((select count(*)::int from public.v_season_batting s join public.players p on p.id = s.player_id
            where s.season_id = '46b00000-0000-0000-0000-000000000001' and p.placeholder_team_id is not null),
  0, 'v_season_batting has no placeholder rows');
select is((select count(*)::int from public.v_season_batting where season_id = '46b00000-0000-0000-0000-000000000001'),
  7, 'v_season_batting: six rostered batters and Lefty');
select is((select format('%s %s %s', ab, h, g) from public.v_season_batting
            where season_id = '46b00000-0000-0000-0000-000000000001' and team_id = pg_temp.t(2)
              and player_id not in (select id from public.players where placeholder_team_id is not null)),
  '1 1 1', 'Lefty (once ph1) keeps the single: 1 AB, 1 H, 1 G');
select is((select count(*)::int from public.v_season_pitching s join public.players p on p.id = s.player_id
            where s.season_id = '46b00000-0000-0000-0000-000000000001' and p.placeholder_team_id is not null),
  0, 'v_season_pitching has no placeholder rows');
select is((select count(*)::int from public.v_season_pitching where season_id = '46b00000-0000-0000-0000-000000000001'),
  1, 'v_season_pitching: only R''s pitcher');
select is((select count(*)::int from public.v_season_fielding s join public.players p on p.id = s.player_id
            where s.season_id = '46b00000-0000-0000-0000-000000000001' and p.placeholder_team_id is not null),
  0, 'v_season_fielding has no placeholder rows');
select is((select count(*)::int from public.v_career_batting c join public.players p on p.id = c.player_id
            where c.league_id = '46a00000-0000-0000-0000-000000000001' and p.placeholder_team_id is not null),
  0, 'v_career_batting has no placeholder rows');
select is((select count(*)::int from public.v_career_pitching c join public.players p on p.id = c.player_id
            where c.league_id = '46a00000-0000-0000-0000-000000000001' and p.placeholder_team_id is not null),
  0, 'v_career_pitching has no placeholder rows');

-- v_pitcher_eligibility reads roster entries, so give a placeholder one.
insert into public.roster_entries (team_id, season_id, player_id)
values (pg_temp.t(2), '46b00000-0000-0000-0000-000000000001', pg_temp.ph(2));
select is((select count(*)::int from public.v_pitcher_eligibility
            where season_id = '46b00000-0000-0000-0000-000000000001' and player_id = pg_temp.ph(2)),
  0, 'v_pitcher_eligibility leaves out a placeholder, even with a roster entry');
select is((select count(*)::int from public.v_pitcher_eligibility
            where season_id = '46b00000-0000-0000-0000-000000000001' and team_id = pg_temp.t(1)),
  9, 'v_pitcher_eligibility keeps the rostered players');

-- ============================================================
-- Team-level views keep their at-bats
-- ============================================================
select is((select format('%s %s', ab, h) from public.v_team_season_stats
            where season_id = '46b00000-0000-0000-0000-000000000001' and team_id = pg_temp.t(2)),
  '5 2', 'v_team_season_stats: the name-only team keeps its 5 at-bats and 2 hits (placeholders and Lefty)');
select is((select format('%s %s', ab, h) from public.v_team_season_stats
            where season_id = '46b00000-0000-0000-0000-000000000001' and team_id = pg_temp.t(1)),
  '6 2', 'v_team_season_stats: the rostered team, 6 at-bats and 2 hits');
select is((select format('%s %s %s %s %s', gp, w, l, rs, ra) from public.v_standings
            where season_id = '46b00000-0000-0000-0000-000000000001' and team_id = pg_temp.t(2)),
  '1 0 1 1 3', 'a name-only team has a v_standings row: 1 GP, 0-1, RS 1, RA 3');
select is((select team_e from public.v_team_season_stats
            where season_id = '46b00000-0000-0000-0000-000000000001' and team_id = pg_temp.t(2)),
  1, 'the name-only defence''s error is charged to the team');
select is((select home_runs || '-' || away_runs from public.v_game_totals
            where game_id = '46e00000-0000-0000-0000-000000000001'),
  '3-1', 'v_game_totals includes the name-only side');

-- ============================================================
-- placeholders_guard (signed-in users only)
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"46000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$update public.players set light = true where id = pg_temp.p(2)$$,
  '42501', null, 'GUARD: an owner cannot set light on a player');
select throws_ok($$update public.players set placeholder_slot = 9 where id = pg_temp.ph(2)$$,
  '42501', null, 'GUARD: an owner cannot change a placeholder slot');
select throws_ok($$update public.players set placeholder_team_id = null, placeholder_slot = null where id = pg_temp.ph(2)$$,
  '42501', null, 'GUARD: an owner cannot turn a placeholder into a real player');
select throws_ok($$update public.players set placeholder_team_id = pg_temp.t(4), placeholder_slot = 1 where id = pg_temp.p(2)$$,
  '42501', null, 'GUARD: an owner cannot turn a real player into a placeholder');
select throws_ok($$insert into public.players (league_id, first_name, last_name, placeholder_team_id, placeholder_slot)
                   values ('46a00000-0000-0000-0000-000000000001', 'Batter', '1', pg_temp.t(4), 1)$$,
  '42501', null, 'GUARD: a client cannot insert a placeholder');
select throws_ok($$insert into public.players (league_id, first_name, last_name, light)
                   values ('46a00000-0000-0000-0000-000000000001', 'A', 'B', true)$$,
  '42501', null, 'GUARD: a client cannot insert a light player directly');
select throws_ok($$update public.players set deleted_at = now() where id = pg_temp.ph(2)$$,
  '42501', null, 'GUARD: a placeholder cannot be soft-deleted');
select lives_ok($$update public.players set first_name = 'Pat' where id = pg_temp.p(2)$$,
  'GUARD: an ordinary player edit still works');
select throws_ok($$update public.teams set kind = 'name_only' where id = pg_temp.t(1)$$,
  '55000', null, 'GUARD: a team with a roster or games cannot become name_only');
select lives_ok($$update public.teams set kind = 'name_only' where id = pg_temp.t(3)$$,
  'GUARD: an empty rostered team can become name_only');
select lives_ok($$update public.teams set kind = 'rostered' where id = pg_temp.t(2)$$,
  'GUARD: name_only becomes rostered freely');
reset role;
-- Postgres (the service role, the seed) is not bound.
select lives_ok($$update public.players set light = true where id = pg_temp.p(6)$$,
  'GUARD: SQL with no signed-in user is not bound');

select * from finish();
rollback;
