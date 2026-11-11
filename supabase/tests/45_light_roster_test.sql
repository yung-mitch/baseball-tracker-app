-- ============================================================
-- Simple leagues (v2), Task 5: light roster, naming slots and adding slots
-- (20261104000500_light_roster.sql).
--
-- Users (45000000-0000-0000-0000-0000000000NN): 01 owner, 02 scorer, 03 viewer.
-- League L (45a...01, UTC), no ruleset (no pitch limit, no rest).
-- Seasons: S (45b...01, current), S0 (45b...02, an older one).
-- Teams (45d...0N): R rostered (P1-P4, 45c...0N), N name_only.
-- Old Timer (45c...09): a light player of N from S0, jersey 44.
-- Games (45e...0N), all R home, N away, noon UTC:
--   G1 06-10, N bats 3 slots.  G2 06-11, N bats 3 slots.
--   G3 06-12, N bats 9 slots (start_game's default).
--   G4 06-13, scheduled, N prepared with 3 slots.
-- ============================================================
begin;
select plan(83);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('45000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('light-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 3) as n;

insert into public.leagues (id, name, timezone) values
  ('45a00000-0000-0000-0000-000000000001', 'Light Roster', 'UTC');
insert into public.seasons (id, league_id, name, is_current) values
  ('45b00000-0000-0000-0000-000000000001', '45a00000-0000-0000-0000-000000000001', 'S', true),
  ('45b00000-0000-0000-0000-000000000002', '45a00000-0000-0000-0000-000000000001', 'S0', false);
insert into public.league_memberships (league_id, user_id, role) values
  ('45a00000-0000-0000-0000-000000000001', '45000000-0000-0000-0000-000000000001', 'owner'),
  ('45a00000-0000-0000-0000-000000000001', '45000000-0000-0000-0000-000000000002', 'scorer'),
  ('45a00000-0000-0000-0000-000000000001', '45000000-0000-0000-0000-000000000003', 'viewer')
on conflict (league_id, user_id) do update set role = excluded.role;
insert into public.teams (id, league_id, name, kind) values
  ('45d00000-0000-0000-0000-000000000001', '45a00000-0000-0000-0000-000000000001', 'Rost', 'rostered'),
  ('45d00000-0000-0000-0000-000000000002', '45a00000-0000-0000-0000-000000000001', 'Visitors', 'name_only');
insert into public.players (id, league_id, first_name, last_name)
select format('45c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '45a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 5) as n;
insert into public.roster_entries (team_id, season_id, player_id)
select '45d00000-0000-0000-0000-000000000001', '45b00000-0000-0000-0000-000000000001',
       format('45c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 5) as n;
insert into public.players (id, league_id, first_name, last_name, light) values
  ('45c00000-0000-0000-0000-000000000009', '45a00000-0000-0000-0000-000000000001', 'Old', 'Timer', true),
  ('45c00000-0000-0000-0000-000000000008', '45a00000-0000-0000-0000-000000000001', 'Vet', null, true),
  ('45c00000-0000-0000-0000-000000000007', '45a00000-0000-0000-0000-000000000001', 'Ghost', null, true);
-- Old Timer (#44) and Vet (#9) from S0; Ghost has an entry but never played.
insert into public.roster_entries (team_id, season_id, player_id, jersey_number, created_at, updated_at) values
  ('45d00000-0000-0000-0000-000000000002', '45b00000-0000-0000-0000-000000000002',
   '45c00000-0000-0000-0000-000000000009', '44', '2025-06-01', '2025-06-01'),
  ('45d00000-0000-0000-0000-000000000002', '45b00000-0000-0000-0000-000000000002',
   '45c00000-0000-0000-0000-000000000008', '9', '2025-06-01', '2025-06-01'),
  ('45d00000-0000-0000-0000-000000000002', '45b00000-0000-0000-0000-000000000002',
   '45c00000-0000-0000-0000-000000000007', null, '2025-06-01', '2025-06-01');

create function pg_temp.p(n int) returns uuid language sql immutable as $$
  select format('45c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.g(n int) returns uuid language sql immutable as $$
  select format('45e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.t(n int) returns uuid language sql immutable as $$
  select format('45d00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.ph(p_slot int) returns uuid language sql security definer as $$
  select id from public.players where placeholder_team_id = pg_temp.t(2) and placeholder_slot = p_slot $$;
create function pg_temp.ver(p_g int) returns bigint language sql security definer as $$
  select state_version from public.games where id = pg_temp.g(p_g) $$;
create function pg_temp.events(p_g int) returns int language sql security definer as $$
  select count(*)::int from public.game_events where game_id = pg_temp.g(p_g) $$;
-- Plate appearances in a game by (batter | pitcher) = player.
create function pg_temp.pas_by(p_g int, p_batter uuid) returns int language sql security definer as $$
  select count(*)::int from public.plate_appearances where game_id = pg_temp.g(p_g) and batter_id = p_batter $$;
create function pg_temp.pas_against(p_g int, p_pitcher uuid) returns int language sql security definer as $$
  select count(*)::int from public.plate_appearances where game_id = pg_temp.g(p_g) and pitcher_id = p_pitcher $$;
create function pg_temp.runs_by(p_g int, p_runner uuid) returns int language sql security definer as $$
  select count(*)::int from public.runner_advances ra join public.plays pl on pl.id = ra.play_id
   where pl.game_id = pg_temp.g(p_g) and ra.runner_id = p_runner $$;
create function pg_temp.slot(p_g int, p_order int) returns uuid language sql security definer as $$
  select player_id from public.lineup_slots
   where game_id = pg_temp.g(p_g) and team_id = pg_temp.t(2) and batting_order = p_order $$;
create function pg_temp.mound(p_g int) returns uuid language sql security definer as $$
  select pitcher_id from public.pitching_appearances where game_id = pg_temp.g(p_g) and team_id = pg_temp.t(2) $$;
create function pg_temp.light_named(p_first text) returns uuid language sql security definer as $$
  select id from public.players where light and first_name = p_first $$;
-- An owner clears a player's jersey on his current-season entry (as postgres).
create function pg_temp.clear_jersey(p_player uuid) returns void language sql security definer as $$
  update public.roster_entries set jersey_number = null
   where player_id = p_player and season_id = '45b00000-0000-0000-0000-000000000001' $$;

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select pg_temp.g(x.n), '45a00000-0000-0000-0000-000000000001', '45b00000-0000-0000-0000-000000000001',
       pg_temp.t(1), pg_temp.t(2), (x.d::date + time '12:00') at time zone 'UTC'
from (values (1, '2026-06-10'), (2, '2026-06-11'), (3, '2026-06-12'), (4, '2026-06-13')) as x(n, d);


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
from (values (1), (2), (3)) as gs(g)
cross join (values (1, 1, 'P'), (2, 2, 'C'), (3, 3, '1B'), (4, 4, 'SS')) as x(o, p, pos);
select pg_temp.topup();

create function pg_temp.k(p_g int) returns jsonb language plpgsql as $$
declare v_s jsonb;
begin
  for i in 1..3 loop
    v_s := public.record_pitch(pg_temp.g(p_g), 'called_strike');
  end loop;
  return v_s;
end;
$$;
create function pg_temp.ks(p_g int, p_n int) returns jsonb language plpgsql as $$
declare v_s jsonb;
begin
  for i in 1..p_n loop
    v_s := pg_temp.k(p_g);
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
create function pg_temp.up(p_g int) returns int language sql as $$
  select (public.get_game_state(pg_temp.g(p_g)) -> 'batter' ->> 'batting_order')::int $$;

-- ============================================================
-- Shape
-- ============================================================
select has_function('public', 'name_lineup_slot',
  array['uuid', 'uuid', 'integer', 'bigint', 'uuid', 'text', 'text', 'text'], 'name_lineup_slot exists');
select has_function('public', 'add_lineup_slot', array['uuid', 'uuid', 'bigint'], 'add_lineup_slot exists');
select has_function('public', 'light_roster', array['uuid'], 'light_roster exists');
select is((select prosecdef from pg_proc
            where oid = 'public.name_lineup_slot(uuid, uuid, int, bigint, uuid, text, text, text)'::regprocedure),
  true, 'name_lineup_slot is security definer');

-- ============================================================
-- Play G1 (N bats 3 slots) and G2, as the scorer.
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"45000000-0000-0000-0000-000000000002","role":"authenticated"}';
select public.prepare_name_only_lineup(pg_temp.g(1), pg_temp.t(2), 3);
select public.prepare_name_only_lineup(pg_temp.g(2), pg_temp.t(2), 3);
select public.prepare_name_only_lineup(pg_temp.g(4), pg_temp.t(2), 3);
select lives_ok($$select public.start_game(pg_temp.g(1))$$, 'G1 starts');
-- Top 1: K, K, 1B (slot 3), K. Bottom 1: three K.
select pg_temp.ks(1, 2);
select pg_temp.single(1);
select pg_temp.ks(1, 4);
-- Top 2: K, 1B (slot 3), K, K. Bottom 2: three K.
select pg_temp.k(1);
select pg_temp.single(1);
select pg_temp.ks(1, 5);
-- Top 3: slot 3 strikes out.
select is(pg_temp.up(1), 3, 'G1: slot 3 leads off the 3rd');
select pg_temp.k(1);
select is(pg_temp.pas_by(1, pg_temp.ph(3)), 3, 'G1: placeholder 3 has three plate appearances');
select is(pg_temp.pas_against(1, pg_temp.ph(0)), 6, 'G1: R batted six times against placeholder 0');

select lives_ok($$select public.start_game(pg_temp.g(2))$$, 'G2 starts');
select pg_temp.ks(2, 2);
select pg_temp.single(2);
select is(pg_temp.pas_by(2, pg_temp.ph(3)), 1, 'G2: placeholder 3 batted once');

-- How many runner rows placeholder 3 has in G1, before naming.
create temp table g1_before as select pg_temp.runs_by(1, pg_temp.ph(3)) as runs, pg_temp.events(1) as events,
  pg_temp.ver(1) as ver;
grant select on g1_before to authenticated;
select cmp_ok((select runs from g1_before), '>=', 2, 'G1: placeholder 3 has runner rows (his two singles)');

-- ============================================================
-- name_lineup_slot: refusals
-- ============================================================
set local request.jwt.claims = '{"sub":"45000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 3, pg_temp.ver(1), null, 'Jake', null, '7')$$,
  '42501', null, 'NAME: a viewer is refused');
set local request.jwt.claims = '{"sub":"45000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(1), 3, pg_temp.ver(1), null, 'Jake', null, '7')$$,
  '22023', null, 'NAME: a rostered team is refused');
select throws_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 3, pg_temp.ver(1), null, null, null, null)$$,
  '22023', null, 'NAME: no name and no jersey is refused');
select throws_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 3, pg_temp.ver(1), null, '  ', '', ' ')$$,
  '22023', null, 'NAME: blank name and jersey count as none');
select throws_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 3, pg_temp.ver(1) - 1, null, 'Jake', null, '7')$$,
  '40001', null, 'NAME: a stale version is refused');
select throws_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 4, pg_temp.ver(1), null, 'Jake', null, '7')$$,
  '22023', null, 'NAME: a slot not in the lineup is refused');
select throws_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 3, pg_temp.ver(1), pg_temp.p(1))$$,
  '22023', null, 'NAME: a rostered player is not a light player of the team');
select throws_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 3, pg_temp.ver(1), pg_temp.ph(2))$$,
  '22023', null, 'NAME: a placeholder cannot be picked');
select throws_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 3, pg_temp.ver(1), pg_temp.p(9), 'Old', null, null)$$,
  '22023', null, 'NAME: a pick takes no name');
select is(pg_temp.events(1), (select events from g1_before), 'NAME: the refusals wrote nothing');

-- ============================================================
-- Naming slot 3 "Jake #7" re-credits G1 only.
-- ============================================================
select lives_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 3, pg_temp.ver(1), null, 'Jake', null, '7')$$,
  'NAME: the scorer names G1 slot 3 "Jake #7"');
select isnt(pg_temp.light_named('Jake'), null::uuid, 'NAME: Jake is a light player');
select is(pg_temp.slot(1, 3), pg_temp.light_named('Jake'), 'NAME: G1 slot 3 is Jake');
select is(pg_temp.pas_by(1, pg_temp.light_named('Jake')), 3, 'NAME: Jake has slot 3''s three plate appearances');
select is(pg_temp.pas_by(1, pg_temp.ph(3)), 0, 'NAME: placeholder 3 has none left in G1');
select is(pg_temp.runs_by(1, pg_temp.light_named('Jake')), (select runs from g1_before), 'NAME: and all his runner rows');
select is(pg_temp.runs_by(1, pg_temp.ph(3)), 0, 'NAME: placeholder 3 has no runner rows left in G1');
select is(pg_temp.pas_by(2, pg_temp.ph(3)), 1, 'NAME: G2''s slot-3 placeholder plate appearance is unchanged');
select is(pg_temp.runs_by(2, pg_temp.ph(3)), 1, 'NAME: ... and its runner row');
select is(pg_temp.slot(2, 3), pg_temp.ph(3), 'NAME: G2 slot 3 is still the placeholder');
select is(pg_temp.ver(1), (select ver from g1_before) + 1, 'NAME: the version went up by one');
select is(pg_temp.events(1), (select events from g1_before), 'NAME: no game event was written');
select is((select format('%s|%s|%s', r.team_id = pg_temp.t(2), r.season_id = '45b00000-0000-0000-0000-000000000001', r.jersey_number)
             from public.roster_entries r where r.player_id = pg_temp.light_named('Jake')),
  't|t|7', 'NAME: Jake has a roster entry on N in G1''s season, jersey 7');
select is(private.roster_player_problem(pg_temp.g(1), pg_temp.t(2), pg_temp.light_named('Jake')), null,
  'ELIG: Jake is eligible for N');
select is(private.roster_player_problem(pg_temp.g(1), pg_temp.t(1), pg_temp.light_named('Jake')), 'not_on_roster',
  'ELIG: not for R');
select is((public.get_game_state(pg_temp.g(1)) -> 'batter' ->> 'batting_order')::int, 1,
  'NAME: the batting order goes on (slot 1 is up)');

-- One player, two slots: refused.
select throws_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 1, pg_temp.ver(1), pg_temp.light_named('Jake'))$$,
  '22023', null, 'TWO: Jake cannot also take slot 1');

-- Renaming slot 3 to a new player moves the at-bats again; picking Jake moves them back.
select lives_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 3, pg_temp.ver(1), null, 'Jim', 'Smith')$$,
  'RENAME: slot 3 becomes Jim Smith');
select is(format('%s|%s', pg_temp.pas_by(1, pg_temp.light_named('Jim')), pg_temp.pas_by(1, pg_temp.light_named('Jake'))),
  '3|0', 'RENAME: Jim has the three plate appearances, Jake none');
select lives_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 1, pg_temp.ver(1), pg_temp.light_named('Jake'))$$,
  'RENAME: Jake, now free, is picked for slot 1');
select is(format('%s|%s', pg_temp.slot(1, 1) = pg_temp.light_named('Jake'), pg_temp.pas_by(1, pg_temp.light_named('Jake'))),
  't|3', 'RENAME: slot 1 is Jake, with slot 1''s three plate appearances');
create temp table g1_ver as select pg_temp.ver(1) as ver;
select lives_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 3, pg_temp.ver(1), pg_temp.light_named('Jim'))$$,
  'RENAME: picking the slot''s own player again');
select is(pg_temp.ver(1), (select ver from g1_ver), 'RENAME: ... is a no-op (no version bump)');

-- A pick from an older season gets a roster entry in this season.
select lives_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 2, pg_temp.ver(1), pg_temp.p(9), null, null, '45')$$,
  'PICK: Old Timer (season S0) is picked for slot 2 with jersey 45');
select is((select string_agg(format('%s:%s', s.name, r.jersey_number), ',' order by s.name)
             from public.roster_entries r join public.seasons s on s.id = r.season_id
            where r.player_id = pg_temp.p(9)),
  'S:45,S0:44', 'PICK: he now has an entry in S (45) beside his S0 one (44)');

-- ============================================================
-- The pitcher slot.
-- ============================================================
select lives_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 0, pg_temp.ver(1), null, 'Big', 'Arm')$$,
  'PITCHER: G1 slot 0 becomes Big Arm');
select is(pg_temp.mound(1), pg_temp.light_named('Big'), 'PITCHER: N''s G1 pitching appearance is Big Arm');
select is(pg_temp.pas_against(1, pg_temp.light_named('Big')), 6, 'PITCHER: R''s six G1 plate appearances were against him');
select is(pg_temp.pas_against(1, pg_temp.ph(0)), 0, 'PITCHER: none left against placeholder 0 in G1');
select is(pg_temp.mound(2), pg_temp.ph(0), 'PITCHER: G2 still has placeholder 0 on the mound');
select lives_ok($$select public.name_lineup_slot(pg_temp.g(1), pg_temp.t(2), 0, pg_temp.ver(1), pg_temp.light_named('Jake'))$$,
  'PITCHER: a batter of the side may also be named its pitcher');
select is(format('%s|%s|%s', pg_temp.mound(1) = pg_temp.light_named('Jake'),
                 pg_temp.pas_against(1, pg_temp.light_named('Jake')), pg_temp.pas_by(1, pg_temp.light_named('Jake'))),
  't|6|3', 'PITCHER: Jake pitches (six PAs against him) and keeps his three at-bats');

-- Fix 2: no substitutions on a name-only side.
select throws_ok($$select public.substitute(pg_temp.g(1), pg_temp.t(2), pg_temp.light_named('Jake'),
                     pg_temp.light_named('Jim'), 'pitching_change', 'P')$$,
  '22023', 'a name-only team has no substitutions; add a slot or name one instead',
  'NOSUB: a pitching change on the name-only side is refused');
select throws_ok($$select public.substitute(pg_temp.g(1), pg_temp.t(2), pg_temp.light_named('Jim'),
                     pg_temp.p(8), 'pinch_hit')$$,
  '22023', null, 'NOSUB: so is a pinch hitter');
select lives_ok($$select public.substitute(pg_temp.g(1), pg_temp.t(1), pg_temp.p(4), pg_temp.p(5), 'defensive', 'SS')$$,
  'NOSUB: the rostered side still substitutes');

-- A scheduled game: only lineup_slots, and no pitcher slot yet.
select lives_ok($$select public.name_lineup_slot(pg_temp.g(4), pg_temp.t(2), 2, pg_temp.ver(4), null, null, null, '12')$$,
  'SCHED: a scheduled game''s slot 2 gets a jersey-only player');
select is((select format('%s|%s|%s', p.light, coalesce(p.first_name, '-'), r.jersey_number)
             from public.players p join public.roster_entries r on r.player_id = p.id
            where p.id = pg_temp.slot(4, 2)),
  't|-|12', 'SCHED: slot 2 is a nameless light player, jersey 12');
select throws_ok($$select public.name_lineup_slot(pg_temp.g(4), pg_temp.t(2), 0, pg_temp.ver(4), null, 'Ace')$$,
  '22023', null, 'SCHED: the pitcher slot cannot be named before the game starts');

-- The version is the guard's only allowed path: clients still cannot bump it.
select throws_ok($$update public.games set state_version = state_version + 1 where id = pg_temp.g(1)$$,
  '42501', null, 'GUARD: a client cannot bump state_version');
set local request.jwt.claims = '{"sub":"45000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$update public.games set state_version = state_version + 1 where id = pg_temp.g(1)$$,
  '42501', null, 'GUARD: nor can an owner');
select throws_ok($$insert into private.pending_version_bumps (game_id) values (pg_temp.g(1))$$,
  '42501', null, 'GUARD: nor write the bump token');
set local request.jwt.claims = '{"sub":"45000000-0000-0000-0000-000000000002","role":"authenticated"}';

-- ============================================================
-- add_lineup_slot: G3 bats 9 slots.
-- ============================================================
select lives_ok($$select public.start_game(pg_temp.g(3))$$, 'G3 starts with 9 slots');
set local request.jwt.claims = '{"sub":"45000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.add_lineup_slot(pg_temp.g(3), pg_temp.t(2), pg_temp.ver(3))$$,
  '42501', null, 'ADD: a viewer is refused');
set local request.jwt.claims = '{"sub":"45000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.add_lineup_slot(pg_temp.g(3), pg_temp.t(1), pg_temp.ver(3))$$,
  '22023', null, 'ADD: a rostered team is refused');
select throws_ok($$select public.add_lineup_slot(pg_temp.g(3), pg_temp.t(2), pg_temp.ver(3) - 1)$$,
  '40001', null, 'ADD: a stale version is refused');
select throws_ok($$select public.add_lineup_slot(pg_temp.g(4), pg_temp.t(2), pg_temp.ver(4))$$,
  '55000', null, 'ADD: a scheduled game is refused');
select is(public.add_lineup_slot(pg_temp.g(3), pg_temp.t(2), pg_temp.ver(3)), 10, 'ADD: the new slot is 10');
select is((select format('%s|%s|%s', s.player_out_id is null, s.player_in_id = pg_temp.ph(10), s.batting_order)
             from public.substitutions s where s.game_id = pg_temp.g(3) and s.sub_type = 'add_slot'),
  't|t|10', 'ADD: an add_slot substitution brings placeholder 10 in at order 10');
select is((select count(*)::int from public._lineup(pg_temp.g(3), pg_temp.t(2))), 10, 'ADD: N''s lineup has 10 slots');
select lives_ok($$select public.undo_last(pg_temp.g(3))$$, 'UNDO: undo the added slot');
select is((select count(*)::int from public._lineup(pg_temp.g(3), pg_temp.t(2))), 9, 'UNDO: N''s lineup is back to 9');
select is(public.add_lineup_slot(pg_temp.g(3), pg_temp.t(2), null), 10, 'ADD: adding again gives slot 10');
-- Fix 1: a pick with no jersey keeps the one from his latest entry.
select lives_ok($$select public.name_lineup_slot(pg_temp.g(3), pg_temp.t(2), 5, null, pg_temp.p(8))$$,
  'JERSEY: Vet (season S0, #9) is picked for G3 slot 5 with no jersey');
select is((select r.jersey_number from public.roster_entries r
            where r.player_id = pg_temp.p(8) and r.season_id = '45b00000-0000-0000-0000-000000000001'),
  '9', 'JERSEY: his new S entry carries #9 over');
-- Slots 1-9 strike out over three innings (R's halves too).
select pg_temp.ks(3, 3 + 3 + 3 + 3 + 3 + 3);
select is(pg_temp.up(3), 10, 'CYCLE: slot 10 leads off the 4th');
select is((public.get_game_state(pg_temp.g(3)) -> 'batter' ->> 'player_id')::uuid, pg_temp.ph(10),
  'CYCLE: placeholder 10 is up');
select lives_ok($$select public.name_lineup_slot(pg_temp.g(3), pg_temp.t(2), 10, pg_temp.ver(3), null, 'Late', 'Arrival')$$,
  'CYCLE: the added slot can be named');
select is((select s.player_in_id from public.substitutions s where s.game_id = pg_temp.g(3) and s.sub_type = 'add_slot'
            order by s.created_at desc limit 1),
  pg_temp.light_named('Late'), 'CYCLE: ... which rewrites its add_slot substitution');
select pg_temp.k(3);
select is(pg_temp.up(3), 1, 'CYCLE: after slot 10 the order wraps to slot 1');

-- ============================================================
-- light_roster: quick picks from every season, no placeholders.
-- ============================================================
-- Fix 1: a newer entry with no jersey does not hide the older #9.
select pg_temp.clear_jersey(pg_temp.p(8));
select is((select string_agg(coalesce(first_name, '-') || ':' || coalesce(jersey_number, '-'), ',' order by first_name nulls first)
             from public.light_roster(pg_temp.t(2))),
  '-:12,Jake:7,Jim:-,Late:-,Old:45,Vet:9',
  'ROSTER: the light players of N with a game, latest non-null jersey (Big renamed away and Ghost never played are left out)');
select is((select count(*)::int from public.light_roster(pg_temp.t(2)) lr
             join public.players p on p.id = lr.player_id where p.placeholder_team_id is not null),
  0, 'ROSTER: no placeholders');
select is((select first_name from public.light_roster(pg_temp.t(2)) limit 1), null::text,
  'ROSTER: newest first (the jersey-only player of G4, 06-13)');

select * from finish();
rollback;
