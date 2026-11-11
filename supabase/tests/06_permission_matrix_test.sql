-- ============================================================
-- Permission matrix: six personas over the capability rows of the simple
-- leagues spec (docs/superpowers/specs/2026-11-04-simple-leagues-design.md,
-- "People and roles"), since 20261104000100_simple_roles.sql.
--
-- Personas:
--   super  profiles.is_super_admin, no membership              ...001
--   orig   League A owner, its creator (leagues.created_by)     ...002
--   own    League A owner (not the creator)                     ...003
--   scor   League A scorer                                      ...004
--   view   League A viewer                                      ...005
--   out    League B owner, nothing in League A                  ...006
--
-- Rows: read (games, stats views, event children); settings, rules and
-- seasons; schedule; teams and rosters; lineups; scoring; rest override;
-- delete the league (original owner, or super admin).
--
-- League A: ruleset RA, season SA, teams T1 and T2, players p11/p12 (T1) and
-- p21/p22 (T2), unrostered players 102..107, slot fillers 2NN (T1) and 3NN
-- (T2). G = T1 vs T2, started by scor before the read cells, so the stats
-- views have rows to hide; G3 = T1 vs T2, never started (lineups are
-- editable only while scheduled). League B: ruleset RB, season SB, teams T3
-- and T4.
--
-- How a deny shows up:
--   INSERT that fails WITH CHECK        -> throws 42501
--   UPDATE the USING clause hides       -> matches 0 rows, no error
--   record_pitch by a non-scorer        -> P0002 (the RPC's `for update`
--                                          applies the games UPDATE policy)
-- ============================================================

begin;
select plan(22);

-- ------------------------------------------------------------
-- Users and fixtures (as postgres)
-- ------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated',
       u.email, 'x', now(), now(), now()
from (values
  ('06000000-0000-0000-0000-000000000001', 'super@example.com'),
  ('06000000-0000-0000-0000-000000000002', 'orig@example.com'),
  ('06000000-0000-0000-0000-000000000003', 'own@example.com'),
  ('06000000-0000-0000-0000-000000000004', 'scor@example.com'),
  ('06000000-0000-0000-0000-000000000005', 'view@example.com'),
  ('06000000-0000-0000-0000-000000000006', 'out@example.com')
) as u(id, email);

update public.profiles set is_super_admin = true
 where id = '06000000-0000-0000-0000-000000000001';

insert into public.leagues (id, name, created_by) values
  ('06a00000-0000-0000-0000-00000000000a', 'League A', '06000000-0000-0000-0000-000000000002'),
  ('06a00000-0000-0000-0000-00000000000b', 'League B', '06000000-0000-0000-0000-000000000006');

insert into public.rulesets (id, league_id, name) values
  ('06b00000-0000-0000-0000-00000000000a', '06a00000-0000-0000-0000-00000000000a', 'A rules'),
  ('06b00000-0000-0000-0000-00000000000b', '06a00000-0000-0000-0000-00000000000b', 'B rules');

insert into public.seasons (id, league_id, name, is_current) values
  ('06c00000-0000-0000-0000-00000000000a', '06a00000-0000-0000-0000-00000000000a', 'A 2026', true),
  ('06c00000-0000-0000-0000-00000000000b', '06a00000-0000-0000-0000-00000000000b', 'B 2026', true);

insert into public.teams (id, league_id, name) values
  ('06d00000-0000-0000-0000-000000000001', '06a00000-0000-0000-0000-00000000000a', 'T1'),
  ('06d00000-0000-0000-0000-000000000002', '06a00000-0000-0000-0000-00000000000a', 'T2'),
  ('06d00000-0000-0000-0000-000000000003', '06a00000-0000-0000-0000-00000000000b', 'T3'),
  ('06d00000-0000-0000-0000-000000000004', '06a00000-0000-0000-0000-00000000000b', 'T4');

insert into public.league_memberships (league_id, user_id, role) values
  ('06a00000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000002', 'owner'),
  ('06a00000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000003', 'owner'),
  ('06a00000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000004', 'scorer'),
  ('06a00000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000005', 'viewer'),
  ('06a00000-0000-0000-0000-00000000000b', '06000000-0000-0000-0000-000000000006', 'owner');

insert into public.players (id, league_id, first_name, last_name) values
  ('06e00000-0000-0000-0000-000000000011', '06a00000-0000-0000-0000-00000000000a', 'P', 'Eleven'),
  ('06e00000-0000-0000-0000-000000000012', '06a00000-0000-0000-0000-00000000000a', 'P', 'Twelve'),
  ('06e00000-0000-0000-0000-000000000021', '06a00000-0000-0000-0000-00000000000a', 'P', 'TwentyOne'),
  ('06e00000-0000-0000-0000-000000000022', '06a00000-0000-0000-0000-00000000000a', 'P', 'TwentyTwo');

-- One unrostered player per persona's roster cell (one live entry per team,
-- season and player), and one slot filler per persona's lineup cell.
insert into public.players (id, league_id, first_name, last_name)
select format('06e00000-0000-0000-0000-000000000%s', n)::uuid,
       '06a00000-0000-0000-0000-00000000000a'::uuid, 'Free', 'Agent ' || n
from generate_series(101, 106) as n
union all
select format('06e00000-0000-0000-0000-000000000%s', n)::uuid,
       '06a00000-0000-0000-0000-00000000000a', 'Slot', 'Filler ' || n
from generate_series(211, 216) as n
union all
select format('06e00000-0000-0000-0000-000000000%s', n)::uuid,
       '06a00000-0000-0000-0000-00000000000a', 'Slot', 'Filler ' || n
from generate_series(311, 316) as n;

insert into public.roster_entries (team_id, season_id, player_id) values
  ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000011'),
  ('06d00000-0000-0000-0000-000000000001', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000012'),
  ('06d00000-0000-0000-0000-000000000002', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000021'),
  ('06d00000-0000-0000-0000-000000000002', '06c00000-0000-0000-0000-00000000000a', '06e00000-0000-0000-0000-000000000022');

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, ruleset_snapshot) values
  ('06f00000-0000-0000-0000-000000000001', '06a00000-0000-0000-0000-00000000000a',
   '06c00000-0000-0000-0000-00000000000a', '06d00000-0000-0000-0000-000000000001',
   '06d00000-0000-0000-0000-000000000002', '{}'::jsonb),
  ('06f00000-0000-0000-0000-000000000003', '06a00000-0000-0000-0000-00000000000a',
   '06c00000-0000-0000-0000-00000000000a', '06d00000-0000-0000-0000-000000000001',
   '06d00000-0000-0000-0000-000000000002', '{}'::jsonb);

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

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select g, t, o, p::uuid, pos
from (values ('06f00000-0000-0000-0000-000000000001'::uuid), ('06f00000-0000-0000-0000-000000000003'::uuid)) gs(g)
cross join (values
  ('06d00000-0000-0000-0000-000000000001'::uuid, 1, '06e00000-0000-0000-0000-000000000011', 'P'),
  ('06d00000-0000-0000-0000-000000000001'::uuid, 2, '06e00000-0000-0000-0000-000000000012', 'C'),
  ('06d00000-0000-0000-0000-000000000002'::uuid, 1, '06e00000-0000-0000-0000-000000000021', 'P'),
  ('06d00000-0000-0000-0000-000000000002'::uuid, 2, '06e00000-0000-0000-0000-000000000022', 'C')
) s(t, o, p, pos);
select pg_temp.topup();

-- Run one statement as the caller and return how many rows it touched.
create function pg_temp.n_rows(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Soft-delete League A, report the rows touched, then restore it.
create function pg_temp.soft_delete_league_a() returns int language plpgsql as $$
declare n int;
begin
  update public.leagues set deleted_at = now() where id = '06a00000-0000-0000-0000-00000000000a';
  get diagnostics n = row_count;
  update public.leagues set deleted_at = null  where id = '06a00000-0000-0000-0000-00000000000a';
  return n;
end;
$$;

-- Every capability row for one persona. p_n picks the persona's own fixture
-- rows (free agent 10N, slot fillers 2(10+N) and 3(10+N), rest-override
-- pitcher). Returns one text line per cell, "<cell>: allowed" or
-- "<cell>: denied", so a persona's whole row is one assertion against the
-- spec. A cell that fails with anything but the expected deny raises.
create function pg_temp.cells(p_n int, p_pitcher uuid) returns setof text language plpgsql as $$
declare
  n int;
  c_league constant uuid := '06a00000-0000-0000-0000-00000000000a';
  c_t1     constant uuid := '06d00000-0000-0000-0000-000000000001';
  c_t2     constant uuid := '06d00000-0000-0000-0000-000000000002';
  c_season constant uuid := '06c00000-0000-0000-0000-00000000000a';
  c_g      constant uuid := '06f00000-0000-0000-0000-000000000001';
  c_g3     constant uuid := '06f00000-0000-0000-0000-000000000003';
begin
  -- read
  return next 'read games: '
    || case when exists (select 1 from public.games where id = c_g) then 'allowed' else 'denied' end;
  return next 'read stats views: '
    || case when exists (select 1 from public.v_linescore where game_id = c_g)
             and exists (select 1 from public.v_pitcher_workload where game_id = c_g)
            then 'allowed' else 'denied' end;
  return next 'read pitches: '
    || case when exists (select 1 from public.pitches p join public.game_events e on e.id = p.event_id
                          where e.game_id = c_g) then 'allowed' else 'denied' end;

  -- settings, rules, seasons
  update public.leagues set name = 'League A' where id = c_league;
  get diagnostics n = row_count;
  return next 'league settings: ' || case when n = 1 then 'allowed' else 'denied' end;
  update public.rulesets set name = 'A rules' where id = '06b00000-0000-0000-0000-00000000000a';
  get diagnostics n = row_count;
  return next 'rules: ' || case when n = 1 then 'allowed' else 'denied' end;
  begin
    insert into public.seasons (league_id, name) values (c_league, 'season ' || p_n);
    return next 'seasons: allowed';
  exception when insufficient_privilege then return next 'seasons: denied';
  end;

  -- schedule
  begin
    insert into public.games (league_id, season_id, home_team_id, away_team_id, ruleset_snapshot)
    values (c_league, c_season, c_t2, c_t1, '{}'::jsonb);
    return next 'schedule a game: allowed';
  exception when insufficient_privilege then return next 'schedule a game: denied';
  end;
  -- A scorer can update the game row (status only), so games_update_guard
  -- refuses it (42501); anyone else matches no row.
  begin
    update public.games set venue = 'Field ' || p_n where id = c_g3;
    get diagnostics n = row_count;
    return next 'reschedule a game: ' || case when n = 1 then 'allowed' else 'denied' end;
  exception when insufficient_privilege then return next 'reschedule a game: denied';
  end;

  -- teams and rosters
  begin
    insert into public.teams (league_id, name) values (c_league, 'team ' || p_n);
    return next 'create a team: allowed';
  exception when insufficient_privilege then return next 'create a team: denied';
  end;
  update public.teams set primary_color = '#00000' || p_n where id = c_t1;
  get diagnostics n = row_count;
  return next 'edit a team: ' || case when n = 1 then 'allowed' else 'denied' end;
  begin
    insert into public.team_staff (team_id, name) values (c_t1, 'staff ' || p_n);
    return next 'coaching staff: allowed';
  exception when insufficient_privilege then return next 'coaching staff: denied';
  end;
  begin
    insert into public.players (league_id, first_name, last_name) values (c_league, 'New', 'Player ' || p_n);
    return next 'create a player: allowed';
  exception when insufficient_privilege then return next 'create a player: denied';
  end;
  update public.players set first_name = 'P' where id = '06e00000-0000-0000-0000-000000000011';
  get diagnostics n = row_count;
  return next 'edit a player: ' || case when n = 1 then 'allowed' else 'denied' end;
  begin
    insert into public.roster_entries (team_id, season_id, player_id)
    values (c_t1, c_season, format('06e00000-0000-0000-0000-00000000010%s', p_n)::uuid);
    return next 'roster a player: allowed';
  exception when insufficient_privilege then return next 'roster a player: denied';
  end;

  -- lineups (both teams)
  begin
    insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values (c_g3, c_t1, 10 + p_n, format('06e00000-0000-0000-0000-0000000002%s', 10 + p_n)::uuid, 'EH');
    return next 'home lineup: allowed';
  exception when insufficient_privilege then return next 'home lineup: denied';
  end;
  begin
    insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    values (c_g3, c_t2, 10 + p_n, format('06e00000-0000-0000-0000-0000000003%s', 10 + p_n)::uuid, 'EH');
    return next 'away lineup: allowed';
  exception when insufficient_privilege then return next 'away lineup: denied';
  end;

  -- scoring
  begin
    perform public.record_pitch(c_g, 'foul');
    return next 'score a game: allowed';
  exception when no_data_found then return next 'score a game: denied';
  end;

  -- rest override
  begin
    insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
    values (c_g3, c_t1, p_pitcher, 'tournament exception');
    return next 'override rest: allowed';
  exception when insufficient_privilege then return next 'override rest: denied';
  end;

  -- delete the league
  begin
    return next 'delete the league: '
      || case when pg_temp.soft_delete_league_a() = 1 then 'allowed' else 'denied' end;
  exception when insufficient_privilege then return next 'delete the league: denied';
  end;
end;
$$;

create function pg_temp.expect(p_allowed text[]) returns text[] language sql as $$
  select array_agg(c || ': ' || case when c = any (p_allowed) then 'allowed' else 'denied' end order by o)
    from unnest(array['read games','read stats views','read pitches','league settings','rules','seasons',
                      'schedule a game','reschedule a game','create a team','edit a team','coaching staff',
                      'create a player','edit a player','roster a player','home lineup','away lineup',
                      'score a game','override rest','delete the league']) with ordinality as x(c, o);
$$;

-- ------------------------------------------------------------
-- Structure
-- ------------------------------------------------------------
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and roles <> '{authenticated}'::name[]),
  0,
  'every public RLS policy is scoped to authenticated (anon has no usage on private)');

select is(
  (select count(*)::int from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
      and c.relname in ('v_scored_plate_appearances','v_play_pitcher','v_batting_stats',
                        'v_pitching_stats','v_fielding_stats','v_linescore','v_pitcher_workload')
      and 'security_invoker=true' = any (c.reloptions)),
  7,
  'all 7 stats views exist and are security_invoker');

set local role authenticated;

-- ------------------------------------------------------------
-- The scorer starts G and throws the first pitch.
-- ------------------------------------------------------------
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000004","role":"authenticated"}';
select lives_ok($$select public.start_game('06f00000-0000-0000-0000-000000000001')$$, 'scor: start_game');
select lives_ok($$select public.record_pitch('06f00000-0000-0000-0000-000000000001', 'foul')$$,
  'scor: first record_pitch');

-- ============================================================
-- The matrix, one persona at a time.
-- ============================================================
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(array(select pg_temp.cells(1, '06e00000-0000-0000-0000-000000000011')),
  pg_temp.expect(array['read games','read stats views','read pitches','league settings','rules','seasons',
                       'schedule a game','reschedule a game','create a team','edit a team','coaching staff',
                       'create a player','edit a player','roster a player','home lineup','away lineup',
                       'score a game','override rest','delete the league']),
  'super admin: everything, with no membership');

set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(array(select pg_temp.cells(2, '06e00000-0000-0000-0000-000000000012')),
  pg_temp.expect(array['read games','read stats views','read pitches','league settings','rules','seasons',
                       'schedule a game','reschedule a game','create a team','edit a team','coaching staff',
                       'create a player','edit a player','roster a player','home lineup','away lineup',
                       'score a game','override rest','delete the league']),
  'original owner: everything');

set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(array(select pg_temp.cells(3, '06e00000-0000-0000-0000-000000000021')),
  pg_temp.expect(array['read games','read stats views','read pitches','league settings','rules','seasons',
                       'schedule a game','reschedule a game','create a team','edit a team','coaching staff',
                       'create a player','edit a player','roster a player','home lineup','away lineup',
                       'score a game','override rest']),
  'owner: everything but deleting the league');
select throws_ok($$select pg_temp.soft_delete_league_a()$$, '42501',
  'only the original owner may delete or restore a league',
  'owner: the soft-delete guard names the original owner');

set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(array(select pg_temp.cells(4, '06e00000-0000-0000-0000-000000000022')),
  pg_temp.expect(array['read games','read stats views','read pitches','home lineup','away lineup','score a game']),
  'scorer: reads, edits either lineup and scores; nothing else');

set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(array(select pg_temp.cells(5, '06e00000-0000-0000-0000-000000000022')),
  pg_temp.expect(array['read games','read stats views','read pitches']),
  'viewer: reads everything, writes nothing');

set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is(array(select pg_temp.cells(6, '06e00000-0000-0000-0000-000000000022')),
  pg_temp.expect(array[]::text[]),
  'outsider (another league''s owner): nothing in League A');

-- ============================================================
-- Extras
-- ============================================================

-- A scorer starts and ends games but changes nothing else on the game row.
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$update public.games set status = 'postponed' where id = '06f00000-0000-0000-0000-000000000003'$$,
  '42501', null, 'scor: cannot postpone a game (owner only)');
select throws_ok($$update public.games set scheduled_at = now() where id = '06f00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'scor: cannot reschedule the game it scores');
select throws_ok($$select private.rest_override_reason('06f00000-0000-0000-0000-000000000001', 'because')$$,
  '42501', null, 'scor: the rest override reason is refused (owner only)');
select lives_ok($$select public.end_game('06f00000-0000-0000-0000-000000000001')$$, 'scor: end_game');

-- The viewer reads the league's memberships.
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.league_memberships), 4, 'view: reads League A''s memberships');

-- Memberships are written only by the RPCs.
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$insert into public.league_memberships (league_id, user_id, role)
                   values ('06a00000-0000-0000-0000-00000000000a', '06000000-0000-0000-0000-000000000006', 'viewer')$$,
  '42501', null, 'orig: cannot insert league_memberships directly (RPCs only)');
select throws_ok($$insert into public.leagues (name) values ('direct insert')$$, '42501', null,
  'orig: cannot insert a league directly (create_league only)');
select throws_ok($$update public.leagues set ruleset_id = '06b00000-0000-0000-0000-00000000000b' where id = '06a00000-0000-0000-0000-00000000000a'$$,
  '42501', 'new row violates row-level security policy for table "leagues"',
  'orig: cannot point League A at League B''s ruleset');

-- The outsider sees nothing of League A.
set local request.jwt.claims = '{"sub":"06000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is((select count(*)::int from public.league_memberships where league_id = '06a00000-0000-0000-0000-00000000000a'), 0,
  'out: reads no League A memberships');
select is((select count(*)::int from public.teams where league_id = '06a00000-0000-0000-0000-00000000000a'), 0,
  'out: reads no League A teams');

-- Not signed in: nothing.
reset role;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is((select count(*)::int from public.games), 0, 'anon: reads no games');

select * from finish();
rollback;
