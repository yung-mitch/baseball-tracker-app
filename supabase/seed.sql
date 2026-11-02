-- Local development seed: runs on `npx supabase db reset` (never in production).
--
-- A fixed script (spec Phase 8, 8.6; D-79): every reset builds the same
-- organizations, leagues, people and games. Nothing is random: ids are
-- generated, but every name, date (relative to today), lineup, pitch and
-- play comes from the tables and game scripts below. Every game is scored
-- through the real scoring RPCs (start_game, record_pitch,
-- record_ball_in_play, record_free_base, record_runner_event, substitute,
-- end_game) acting as that game's scorer (request.jwt.claims).
--
--   Springfield Little League (organization; commish@ owner, orgadmin@
--   admin, orgviewer@ viewer)
--     Springfield Majors: Tigers, Hawks, Bears, Sharks, Eagles. 12 finals
--       over the past three weeks (each team plays 4 or 5, one in extra
--       innings, one ended by the mercy rule), a forfeit, a postponed game,
--       a live game in the 1st, a nearly finished live game (bottom of the
--       6th, home down 1, 2 out, the tying run on second) and six scheduled
--       games. An archived "2025 Season".
--     Springfield Minors: Isotopes and Comets. 2 finals, 3 scheduled games.
--   Shelbyville Little League (dev-test1@ owner)
--     Shelbyville Majors: Lemons and Stingers. 2 finals, 2 scheduled games.
--   Ogdenville LL (mixed@ owner)
--     Ogdenville Rookies: Otters. No games.
--
-- Every login uses the password:  devtest123   (local test-only accounts)
--
--   Login                              Role
--   ---------------------------------  ------------------------------------------
--   super@example.test                 super admin (profiles.is_super_admin)
--   commish@example.test               owner of Springfield LL; commissioner of Majors
--   orgadmin@example.test              admin of Springfield LL (league admin in both leagues)
--   orgviewer@example.test             viewer of Springfield LL (viewer in both leagues)
--   leagueadmin@example.test           league_admin of Springfield Majors
--   viewer@example.test                viewer of Springfield Majors
--   minors.commish@example.test        commissioner of Springfield Minors
--   mixed@example.test                 owner of Ogdenville LL, viewer in Shelbyville
--                                      Majors, commissioner of Springfield Minors (G5)
--   dev-test1@example.test             owner of Shelbyville LL; also commissioner of
--                                      Springfield Majors (kept for continuity)
--   manager.tigers@example.test        manager of the Tigers   (team_memberships)
--   scorer.tigers@example.test         team_admin of the Tigers
--   manager.hawks@example.test         manager of the Hawks
--   scorer.hawks@example.test          team_admin of the Hawks
--   manager.bears@example.test         manager of the Bears
--   scorer.bears@example.test          team_admin of the Bears
--   manager.sharks@example.test        manager of the Sharks
--   scorer.sharks@example.test         team_admin of the Sharks
--   manager.eagles@example.test        manager of the Eagles
--   scorer.eagles@example.test         team_admin of the Eagles
--   dev-test2@example.test             no memberships (for onboarding tests)
--   dev-test3@example.test             no memberships (for onboarding tests)
--
-- public.profiles rows are created automatically by the on_auth_user_created
-- trigger. This script runs as postgres, so it bypasses RLS and writes the
-- organization, league and membership tables directly (the organization RPCs
-- need auth.uid() and give a league default rules). Each organization gets
-- its account row here, as create_organization does.
-- supabase/tests/39_seed_shape_test.sql checks the result.

-- ============================================================
-- People, organizations, leagues, teams and players
-- ============================================================

-- Creates one confirmed email/password user and returns its id.
create function pg_temp.seed_user(p_email text, p_display_name text)
returns uuid
language plpgsql as $$
declare
  uid uuid := gen_random_uuid();
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', p_email,
    crypt('devtest123', gen_salt('bf')),
    now(), '{"provider":"email","providers":["email"]}',
    jsonb_build_object('display_name', p_display_name),
    now(), now(),
    '', '', '', ''
  );

  insert into auth.identities (
    id, user_id, provider_id, provider, identity_data,
    last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), uid, uid::text, 'email',
    jsonb_build_object('sub', uid::text, 'email', p_email, 'email_verified', true),
    now(), now(), now()
  );

  return uid;
end;
$$;

create function pg_temp.seed_uid(p_email text) returns uuid language sql stable as $$
  select u.id from auth.users u where u.email = p_email;
$$;

-- An organization with its account (as create_organization makes it).
create function pg_temp.seed_org(p_name text, p_slug text, p_owner text)
returns uuid language plpgsql as $$
declare
  v_org uuid;
begin
  insert into public.organizations (name, slug, created_by)
  values (p_name, p_slug, pg_temp.seed_uid(p_owner))
  returning id into v_org;
  insert into public.organization_accounts (organization_id) values (v_org);
  insert into public.organization_memberships (organization_id, user_id, role)
  values (v_org, pg_temp.seed_uid(p_owner), 'owner');
  return v_org;
end;
$$;

-- A league in an organization with its ruleset (the seed ladder: 66+ pitches
-- 4 rest days, 51+ 3, 36+ 2, 21+ 1; mercy 10 runs after the 4th) and its
-- current season. p_max_pitches: the pitch limit per outing.
create function pg_temp.seed_league(p_org uuid, p_name text, p_slug text, p_creator text,
                                    p_rules text, p_max_pitches int)
returns uuid language plpgsql as $$
declare
  v_league  uuid;
  v_ruleset uuid;
begin
  insert into public.leagues (name, slug, created_by, organization_id)
  values (p_name, p_slug, pg_temp.seed_uid(p_creator), p_org)
  returning id into v_league;

  insert into public.rulesets (
    league_id, name, regulation_innings,
    mercy_rule_enabled, mercy_run_differential, mercy_after_inning,
    max_pitches_per_outing, pitch_count_rest_rules
  ) values (
    v_league, p_rules, 6,
    true, 10, 4,
    p_max_pitches,
    '[{"min_pitches":66,"rest_days":4},{"min_pitches":51,"rest_days":3},{"min_pitches":36,"rest_days":2},{"min_pitches":21,"rest_days":1}]'::jsonb
  ) returning id into v_ruleset;

  update public.leagues set ruleset_id = v_ruleset where id = v_league;

  insert into public.seasons (league_id, name, is_current)
  values (v_league, extract(year from now())::int || ' Season', true);
  return v_league;
end;
$$;

-- A team with 12 players rostered in the league's current season: jerseys 1
-- to 12 at P, C, 1B, 2B, 3B, SS, LF, CF, RF, DH, P, EH. p_name_base (a
-- multiple of 12) picks the players' names, unique across the seed.
create function pg_temp.seed_team(p_league uuid, p_name text, p_abbr text,
                                  p_primary text, p_secondary text, p_name_base int)
returns uuid language plpgsql as $$
declare
  c_first constant text[] := array[
    'Liam','Noah','Oliver','Elijah','James','William','Benjamin','Lucas','Henry','Theodore',
    'Jack','Levi','Alexander','Mason','Ethan','Daniel','Jacob','Logan','Jackson','Sebastian',
    'Mateo','Owen','Samuel','Gabriel','Carter','Wyatt','Luke','Isaac','Hudson','Caleb'];
  c_last constant text[] := array[
    'Smith','Johnson','Williams','Brown','Jones','Garcia','Miller','Davis','Rodriguez','Martinez',
    'Hernandez','Lopez','Gonzalez','Wilson','Anderson','Thomas','Taylor','Moore','Jackson','Martin',
    'Lee','Perez','Thompson','White','Harris','Sanchez','Clark','Ramirez','Lewis','Robinson'];
  -- Per player slot 1..12: primary position, bats, throws.
  c_pos   constant text[] := array['P','C','1B','2B','3B','SS','LF','CF','RF','DH','P','EH'];
  c_bats  constant text[] := array['R','R','L','R','S','R','L','R','R','L','R','R'];
  c_throw constant text[] := array['R','R','R','R','R','R','L','R','R','R','L','R'];
  v_team   uuid;
  v_season uuid;
  v_player uuid;
  idx      int;
begin
  select s.id into v_season from public.seasons s where s.league_id = p_league and s.is_current;

  insert into public.teams (league_id, name, short_name, abbreviation, primary_color, secondary_color)
  values (p_league, p_name, p_name, p_abbr, p_primary, p_secondary)
  returning id into v_team;

  for i in 1..12 loop
    idx := p_name_base + (i - 1);  -- 0..119: (first, last) pairs are unique
    insert into public.players (league_id, first_name, last_name, bats, throws)
    values (p_league, c_first[idx % 30 + 1], c_last[(idx * 7 + idx / 30) % 30 + 1], c_bats[i], c_throw[i])
    returning id into v_player;

    insert into public.roster_entries (team_id, season_id, player_id, jersey_number, primary_position)
    values (v_team, v_season, v_player, i::text, c_pos[i]);
  end loop;
  return v_team;
end;
$$;

do $$
declare
  c_team_names  constant text[] := array['Tigers','Hawks','Bears','Sharks','Eagles'];
  c_team_abbrs  constant text[] := array['TIG','HAW','BEA','SHA','EAG'];
  c_team_prim   constant text[] := array['#F28C28','#8B1E3F','#6B4423','#1F6FB2','#2E7D32'];
  c_team_second constant text[] := array['#111111','#F2C14E','#F5E6CC','#9FD3F2','#F5F5F5'];
  c_last        constant text[] := array['Smith','Johnson','Williams','Brown','Jones','Garcia',
                                         'Miller','Davis','Rodriguez','Martinez','Hernandez','Lopez',
                                         'Gonzalez','Wilson','Anderson','Thomas','Taylor','Moore',
                                         'Jackson','Martin','Lee','Perez','Thompson','White',
                                         'Harris','Sanchez','Clark'];

  v_uid         uuid;
  v_springfield uuid;
  v_shelbyville uuid;
  v_ogdenville  uuid;
  v_majors      uuid;
  v_minors      uuid;
  v_shelby      uuid;
  v_ogden       uuid;
  v_season      uuid;
  v_past_season uuid := gen_random_uuid();
  v_teams       uuid[] := array[]::uuid[];
  v_team        uuid;
  t             int;
begin
  -- ---- People ----------------------------------------------------------------
  v_uid := pg_temp.seed_user('super@example.test', 'Super Admin');
  update public.profiles set is_super_admin = true where id = v_uid;

  perform pg_temp.seed_user('commish@example.test', 'Casey Commissioner');
  perform pg_temp.seed_user('orgadmin@example.test', 'Olivia Org Admin');
  perform pg_temp.seed_user('orgviewer@example.test', 'Owen Org Viewer');
  perform pg_temp.seed_user('leagueadmin@example.test', 'Alex League Admin');
  perform pg_temp.seed_user('viewer@example.test', 'Val Viewer');
  perform pg_temp.seed_user('minors.commish@example.test', 'Morgan Minors Commissioner');
  perform pg_temp.seed_user('mixed@example.test', 'Max Mixed');
  perform pg_temp.seed_user('dev-test1@example.test', 'dev-test1');
  perform pg_temp.seed_user('dev-test2@example.test', 'dev-test2');
  perform pg_temp.seed_user('dev-test3@example.test', 'dev-test3');

  -- ---- Organizations (each with its account and owner) ------------------------
  v_springfield := pg_temp.seed_org('Springfield Little League', 'springfield-ll', 'commish@example.test');
  v_shelbyville := pg_temp.seed_org('Shelbyville Little League', 'shelbyville-ll', 'dev-test1@example.test');
  v_ogdenville  := pg_temp.seed_org('Ogdenville LL', 'ogdenville-ll', 'mixed@example.test');

  insert into public.organization_memberships (organization_id, user_id, role) values
    (v_springfield, pg_temp.seed_uid('orgadmin@example.test'),  'admin'),
    (v_springfield, pg_temp.seed_uid('orgviewer@example.test'), 'viewer');

  -- ---- Leagues ----------------------------------------------------------------
  v_majors := pg_temp.seed_league(v_springfield, 'Springfield Majors', 'springfield-majors',
                                  'commish@example.test', 'MLLB rules', 85);
  v_minors := pg_temp.seed_league(v_springfield, 'Springfield Minors', 'springfield-minors',
                                  'commish@example.test', 'Minors rules', 75);
  v_shelby := pg_temp.seed_league(v_shelbyville, 'Shelbyville Majors', 'shelbyville-majors',
                                  'dev-test1@example.test', 'Shelbyville rules', 85);
  v_ogden  := pg_temp.seed_league(v_ogdenville, 'Ogdenville Rookies', 'ogdenville-rookies',
                                  'mixed@example.test', 'Rookie rules', 50);

  -- Direct league roles. An organization owner is also the direct
  -- commissioner of the league they made, as create_league does.
  insert into public.league_memberships (league_id, user_id, role) values
    (v_majors, pg_temp.seed_uid('commish@example.test'),        'commissioner'),
    (v_majors, pg_temp.seed_uid('dev-test1@example.test'),      'commissioner'),
    (v_majors, pg_temp.seed_uid('leagueadmin@example.test'),    'league_admin'),
    (v_majors, pg_temp.seed_uid('viewer@example.test'),         'viewer'),
    (v_minors, pg_temp.seed_uid('minors.commish@example.test'), 'commissioner'),
    (v_minors, pg_temp.seed_uid('mixed@example.test'),          'commissioner'),
    (v_shelby, pg_temp.seed_uid('dev-test1@example.test'),      'commissioner'),
    (v_shelby, pg_temp.seed_uid('mixed@example.test'),          'viewer'),
    (v_ogden,  pg_temp.seed_uid('mixed@example.test'),          'commissioner');

  -- ---- Springfield Majors: teams, team logins, staff ---------------------------
  for t in 1..5 loop
    v_team := pg_temp.seed_team(v_majors, c_team_names[t], c_team_abbrs[t],
                                c_team_prim[t], c_team_second[t], (t - 1) * 12);
    v_teams := v_teams || v_team;

    v_uid := pg_temp.seed_user('manager.' || lower(c_team_names[t]) || '@example.test',
                               c_team_names[t] || ' Manager');
    insert into public.team_memberships (team_id, user_id, role) values (v_team, v_uid, 'manager');

    v_uid := pg_temp.seed_user('scorer.' || lower(c_team_names[t]) || '@example.test',
                               c_team_names[t] || ' Scorer');
    insert into public.team_memberships (team_id, user_id, role) values (v_team, v_uid, 'team_admin');

    insert into public.team_staff (team_id, name, title, email) values
      (v_team, 'Coach ' || c_last[t * 5], 'Head Coach',
       'coach.' || lower(c_team_names[t]) || '@example.test');
    if t <= 2 then
      insert into public.team_staff (team_id, name, title)
      values (v_team, 'Coach ' || c_last[t * 5 + 1], 'Assistant Coach');
    end if;
  end loop;

  -- ---- The other leagues' teams ------------------------------------------------
  perform pg_temp.seed_team(v_minors, 'Isotopes', 'ISO', '#E8A317', '#1B3A6B', 60);
  perform pg_temp.seed_team(v_minors, 'Comets',   'COM', '#5B2C83', '#D8D8D8', 72);
  perform pg_temp.seed_team(v_shelby, 'Lemons',   'LEM', '#F4D03F', '#2E4053', 84);
  perform pg_temp.seed_team(v_shelby, 'Stingers', 'STI', '#C0392B', '#F8F9F9', 96);
  perform pg_temp.seed_team(v_ogden,  'Otters',   'OTT', '#6E4B3A', '#A9DFBF', 108);

  -- ---- Springfield Majors: one postponed game (rained out three days ago) ------
  -- Inserted directly as 'postponed'; the status transition table applies only
  -- to updates. No ruleset_snapshot: games_snapshot_ruleset fills it.
  select s.id into v_season from public.seasons s where s.league_id = v_majors and s.is_current;
  insert into public.games (
    league_id, season_id, home_team_id, away_team_id, scheduled_at, venue, status
  ) values (
    v_majors, v_season, v_teams[2], v_teams[5],
    now() - make_interval(days => 3), 'Memorial Field', 'postponed'
  );

  -- ---- Springfield Majors: archived past season, "2025 Season" -----------------
  -- The first four players of each team (jerseys 1 to 4) played for the same
  -- team last season. Roster entries go in before the season is archived:
  -- archived_season_guard refuses new entries in an archived season.
  insert into public.seasons (id, league_id, name, starts_on, ends_on, is_current)
  values (v_past_season, v_majors, '2025 Season', '2025-04-01', '2025-07-31', false);

  insert into public.roster_entries (team_id, season_id, player_id, jersey_number, primary_position)
  select r.team_id, v_past_season, r.player_id, r.jersey_number, r.primary_position
    from public.roster_entries r
   where r.season_id = v_season and r.jersey_number in ('1', '2', '3', '4');

  update public.seasons set archived_at = '2025-08-01T00:00:00Z' where id = v_past_season;
end $$;

-- ============================================================
-- Game helpers
-- ============================================================

-- Acts as a seed login (null clears it). The acting user is set through
-- request.jwt.claims (what auth.uid() reads), so game_events.created_by and
-- games_update_guard see the real persona; the script still runs as
-- postgres, so RLS does not apply.
create function pg_temp.seed_as(p_email text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    coalesce((select jsonb_build_object('sub', u.id, 'role', 'authenticated')::text
                from auth.users u where u.email = p_email), ''), false);
end;
$$;

-- A game in a league (by slug) at p_hour:00 league-local, p_days from today,
-- with both lineups saved. p_pitcher_jersey '1' (the original layout):
-- jerseys 1 to 9 bat in jersey order at their primary positions, jersey 1
-- pitching. Any other jersey: jerseys 2 to 9 bat 1st to 8th at their
-- primary positions (C to RF) and that jersey pitches and bats 9th, so
-- jerseys 1, 10, 11 and 12 not in the lineup are the bench arms.
create function pg_temp.seed_game(
  p_home text, p_away text, p_days int, p_venue text, p_pitcher_jersey text default '1',
  p_league text default 'springfield-majors', p_hour int default 18,
  p_away_pitcher_jersey text default null, p_lineups boolean default true)
returns uuid language plpgsql as $$
declare
  v_league uuid;
  v_season uuid;
  v_tz     text;
  v_home   uuid;
  v_away   uuid;
  v_game   uuid := gen_random_uuid();
  v_team   uuid;
  v_jersey text;
begin
  select l.id, l.timezone into v_league, v_tz from public.leagues l where l.slug = p_league;
  select s.id into v_season from public.seasons s where s.league_id = v_league and s.is_current;
  select t.id into v_home from public.teams t where t.league_id = v_league and t.name = p_home;
  select t.id into v_away from public.teams t where t.league_id = v_league and t.name = p_away;

  insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at, venue, status)
  values (v_game, v_league, v_season, v_home, v_away,
          ((now() at time zone v_tz)::date + p_days + make_time(p_hour, 0, 0)) at time zone v_tz,
          p_venue, 'scheduled');

  if not p_lineups then
    return v_game;
  end if;

  foreach v_team in array array[v_home, v_away] loop
    v_jersey := case when v_team = v_away then coalesce(p_away_pitcher_jersey, p_pitcher_jersey)
                     else p_pitcher_jersey end;
    if v_jersey = '1' then
      insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
      select v_game, r.team_id, r.jersey_number::int, r.player_id, r.primary_position
        from public.roster_entries r
       where r.season_id = v_season and r.team_id = v_team
         and r.jersey_number in ('1', '2', '3', '4', '5', '6', '7', '8', '9');
    else
      insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
      select v_game, r.team_id,
             case when r.jersey_number = v_jersey then 9 else r.jersey_number::int - 1 end,
             r.player_id,
             case when r.jersey_number = v_jersey then 'P' else r.primary_position end
        from public.roster_entries r
       where r.season_id = v_season and r.team_id = v_team
         and r.jersey_number in ('2', '3', '4', '5', '6', '7', '8', '9', v_jersey);
    end if;
  end loop;
  return v_game;
end;
$$;

-- The batter now up, the runner on a base, and an advance row (p_to null:
-- out).
create function pg_temp.seed_batter(p_game uuid) returns uuid language sql as $$
  select player_id from public._current_batter(p_game);
$$;
create function pg_temp.seed_runner(p_game uuid, p_base int) returns uuid language sql as $$
  select (public._runners(p_game))[p_base];
$$;
create function pg_temp.seed_adv(p_runner uuid, p_from int, p_to int, p_reason text) returns jsonb
language sql as $$
  select case when p_to is null
    then jsonb_build_object('runner_id', p_runner, 'from_base', p_from, 'is_out', true,
                            'advance_reason', p_reason)
    else jsonb_build_object('runner_id', p_runner, 'from_base', p_from, 'to_base', p_to,
                            'is_out', false, 'advance_reason', p_reason) end;
$$;

-- p_n one-pitch fly outs (runners stay where they are).
create function pg_temp.seed_flyouts(p_game uuid, p_n int) returns void language plpgsql as $$
begin
  for i in 1..p_n loop
    perform public.record_ball_in_play(p_game, 'flyout', 'fly', null, null, null, null,
      jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_batter(p_game), 0, null, 'tag_up')));
  end loop;
end;
$$;

-- A one-pitch single, the bases empty.
create function pg_temp.seed_single(p_game uuid) returns void language plpgsql as $$
begin
  perform public.record_ball_in_play(p_game, 'single', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_batter(p_game), 0, 1, 'hit')));
end;
$$;

-- ============================================================
-- The game-script player
-- ============================================================
-- pg_temp.seed_play(game, script, start) plays a script of whitespace-
-- separated tokens through the scoring RPCs, as whoever seed_as set. Each
-- plate appearance takes a few pitches first, from a fixed list of count
-- patterns walked in order from `start` (only the pitches the count allows),
-- so pitch counts vary but every reset is the same.
--
-- Plate appearances (digits are scorebook positions, 1 P to 9 RF; the
-- first is where the ball went, for the hit location; for outs the last is
-- the putout and the others assists):
--   K  KL     strikeout swinging / looking
--   BB HBP    walk / hit by pitch (after a few pitches); IBB intentional walk
--   1B7 2B8 3B9 HR7   hits. Runners: a single scores runners from 2nd and
--             3rd and moves a runner on 1st to 2nd; a double scores 2nd and
--             3rd and moves 1st to 3rd; a triple or home run scores everyone.
--             RBI = runs scored.
--   G63 F8 L6 P4      groundout, flyout, lineout, popout. On a groundout with
--             fewer than two out every runner moves up one (a run scoring
--             is an RBI); on the others runners hold.
--   SF9       sacrifice fly: the runner on 3rd scores (needs one, < 2 out).
--   SH13      sacrifice bunt: every runner moves up one.
--   E6 E6T    reached on an error (fielding / throwing) by that fielder;
--             every runner moves up one. No RBI.
--   DP643     double play: the runner on 1st is out at 2nd and the batter at
--             1st (credits a, b putout, b assist, c putout); with none out
--             the other runners move up one.
--   FC64      fielder's choice: the runner on 1st is out at 2nd, the batter
--             is safe at 1st, the others hold.
-- Between plate appearances:
--   SB2 SB3   stolen base of 2nd / 3rd
--   CS CS3    caught stealing at 2nd (2-6) / at 3rd (2-5)
--   WP PB     a ball, then every runner moves up one on a wild pitch /
--             passed ball
--   PC11      pitching change: the fielding team brings in jersey 11
--   PH10      pinch hitter: jersey 10 bats for the batter now up
--   ~bcsf     exactly these pitches (b ball, c called strike, s swinging
--             strike, f foul), for leaving a count
--   |         the half inning must be over here (catches script mistakes)
--   END       end_game; refused unless get_game_state suggests an end
--             (regulation or mercy), so a final is always a real result
-- ============================================================

-- The count of the plate appearance now open (0-0 when none is).
create function pg_temp.seed_count(p_game uuid, out balls int, out strikes int)
language plpgsql as $$
declare
  v_pa public.plate_appearances := public._open_pa(p_game);
begin
  balls := 0;
  strikes := 0;
  if v_pa.id is not null then
    select c.balls, c.strikes into balls, strikes from public._pa_count(v_pa.id) c;
  end if;
end;
$$;

create function pg_temp.seed_pitch(p_game uuid, p_code text) returns void language plpgsql as $$
begin
  perform public.record_pitch(p_game, case p_code
    when 'b' then 'ball' when 'c' then 'called_strike' when 's' then 'swinging_strike'
    when 'f' then 'foul' end);
end;
$$;

-- The pitches of pattern p_n before the plate appearance's last pitch,
-- skipping any the count does not allow (a fourth ball, a third strike).
create function pg_temp.seed_pre(p_game uuid, p_n int) returns void language plpgsql as $$
declare
  c_patterns constant text[] := array[
    '', 'b', 'cf', 'bc', 'c', 'bbc', '', 'cbf', 'f', 'bcbf', 'cb', 'b', 'bfb', 'fc', 'bbcf', ''];
  v_pat   text := c_patterns[p_n % array_length(c_patterns, 1) + 1];
  v_count record;
  v_ch    text;
begin
  for i in 1..length(v_pat) loop
    v_ch := substr(v_pat, i, 1);
    v_count := pg_temp.seed_count(p_game);
    if (v_ch = 'b' and v_count.balls < 3) or (v_ch in ('c', 's') and v_count.strikes < 2) or v_ch = 'f' then
      perform pg_temp.seed_pitch(p_game, v_ch);
    end if;
  end loop;
end;
$$;

-- Fielding credits from scorebook digits: the last is the putout, the
-- others assists ('63' is 6 assist, 3 putout).
create function pg_temp.seed_credits(p_dig text) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'position', substr(p_dig, i, 1)::int,
           'credit', case when i = length(p_dig) then 'putout' else 'assist' end) order by i), '[]'::jsonb)
    from generate_series(1, length(p_dig)) as i;
$$;

-- Where a ball to fielder p_dir lands, p_depth times as far from home plate
-- (0.5, 0.946) as that fielder's spot (the drawing's coordinates, D-68).
create function pg_temp.seed_spot(p_dir int, p_depth numeric) returns numeric[] language sql immutable as $$
  select array[round(0.5 + (x - 0.5) * p_depth, 3), round(0.946 + (y - 0.946) * p_depth, 3)]
    from (select (array[0.50, 0.50, 0.66, 0.60, 0.34, 0.40, 0.22, 0.50, 0.78])[p_dir] as x,
                 (array[0.80, 0.93, 0.70, 0.60, 0.70, 0.60, 0.40, 0.28, 0.40])[p_dir] as y) f;
$$;

-- One ball in play (see the token list above).
create function pg_temp.seed_in_play(p_game uuid, p_kind text, p_dig text, p_throw boolean)
returns void language plpgsql as $$
declare
  v_half   public.half_innings := public._current_half(p_game);
  v_bases  uuid[] := public._runners(p_game);
  v_outs   int := public._outs(v_half.id);
  v_batter uuid := pg_temp.seed_batter(p_game);
  v_dir    int := substr(p_dig, 1, 1)::int;
  v_adv    jsonb := '[]'::jsonb;
  v_fld    jsonb;
  v_runs   int := 0;
  v_rbi    int := 0;
  v_result text;
  v_type   text;
  v_depth  numeric := 1;
  v_spot   numeric[];
  v_to     int;
  v_a      int;
  v_b      int;
  b        int;
begin
  if p_kind in ('1B', '2B', '3B', 'HR') then
    for b in reverse 3..1 loop
      if v_bases[b] is not null then
        v_to := case p_kind when '1B' then case when b >= 2 then 4 else 2 end
                            when '2B' then case when b >= 2 then 4 else 3 end
                            else 4 end;
        v_adv := v_adv || pg_temp.seed_adv(v_bases[b], b, v_to, 'hit');
        if v_to = 4 then v_runs := v_runs + 1; end if;
      end if;
    end loop;
    v_to := case p_kind when '1B' then 1 when '2B' then 2 when '3B' then 3 else 4 end;
    v_adv := v_adv || pg_temp.seed_adv(v_batter, 0, v_to, 'hit');
    if v_to = 4 then v_runs := v_runs + 1; end if;
    v_rbi := v_runs;
    v_result := case p_kind when '1B' then 'single' when '2B' then 'double'
                            when '3B' then 'triple' else 'home_run' end;
    v_type := case when p_kind = '1B' and v_dir <= 6 then 'ground'
                   when p_kind = 'HR' then 'fly' else 'line' end;
    v_depth := case p_kind when '1B' then 1.05 when '2B' then 1.25 when '3B' then 1.35 else 1.7 end;

  elsif p_kind in ('G', 'F', 'L', 'P') then
    v_adv := v_adv || pg_temp.seed_adv(v_batter, 0, null, case when p_kind = 'G' then 'forced' else 'tag_up' end);
    if p_kind = 'G' and v_outs < 2 then
      for b in reverse 3..1 loop
        if v_bases[b] is not null then
          v_adv := v_adv || pg_temp.seed_adv(v_bases[b], b, b + 1, 'forced');
          if b = 3 then v_runs := v_runs + 1; end if;
        end if;
      end loop;
    end if;
    v_rbi := v_runs;
    v_result := case p_kind when 'G' then 'groundout' when 'F' then 'flyout'
                            when 'L' then 'lineout' else 'popout' end;
    v_type := case p_kind when 'G' then 'ground' when 'F' then 'fly' when 'L' then 'line' else 'popup' end;
    v_fld := pg_temp.seed_credits(p_dig);

  elsif p_kind = 'SF' then
    if v_bases[3] is null or v_outs >= 2 then
      raise exception 'a sac fly needs a runner on third and fewer than two out';
    end if;
    v_adv := jsonb_build_array(pg_temp.seed_adv(v_bases[3], 3, 4, 'tag_up'),
                               pg_temp.seed_adv(v_batter, 0, null, 'tag_up'));
    v_rbi := 1;
    v_result := 'sac_fly';
    v_type := 'fly';
    v_fld := pg_temp.seed_credits(p_dig);

  elsif p_kind = 'SH' then
    v_adv := v_adv || pg_temp.seed_adv(v_batter, 0, null, 'forced');
    for b in reverse 3..1 loop
      if v_bases[b] is not null then
        v_adv := v_adv || pg_temp.seed_adv(v_bases[b], b, b + 1, 'forced');
        if b = 3 then v_runs := v_runs + 1; end if;
      end if;
    end loop;
    v_rbi := v_runs;
    v_result := 'sac_bunt';
    v_type := 'bunt';
    v_depth := 0.6;
    v_fld := pg_temp.seed_credits(p_dig);

  elsif p_kind = 'E' then
    for b in reverse 3..1 loop
      if v_bases[b] is not null then
        v_adv := v_adv || pg_temp.seed_adv(v_bases[b], b, b + 1, 'error');
      end if;
    end loop;
    v_adv := v_adv || pg_temp.seed_adv(v_batter, 0, 1, 'error');
    v_result := 'reached_on_error';
    v_type := case when v_dir <= 6 then 'ground' else 'fly' end;
    v_fld := jsonb_build_array(jsonb_build_object(
      'position', v_dir, 'credit', 'error',
      'error_type', case when p_throw then 'throwing' else 'fielding' end));

  elsif p_kind = 'DP' then
    if v_bases[1] is null or v_outs > 1 or length(p_dig) <> 3 then
      raise exception 'a double play needs a runner on first, at most one out and three fielders';
    end if;
    v_adv := jsonb_build_array(pg_temp.seed_adv(v_bases[1], 1, null, 'forced'),
                               pg_temp.seed_adv(v_batter, 0, null, 'forced'));
    if v_outs = 0 then
      for b in reverse 3..2 loop
        if v_bases[b] is not null then
          v_adv := v_adv || pg_temp.seed_adv(v_bases[b], b, b + 1, 'forced');
        end if;
      end loop;
    end if;
    v_a := substr(p_dig, 1, 1)::int;
    v_b := substr(p_dig, 2, 1)::int;
    v_fld := jsonb_build_array(
      jsonb_build_object('position', v_a, 'credit', 'assist'),
      jsonb_build_object('position', v_b, 'credit', 'putout'),
      jsonb_build_object('position', v_b, 'credit', 'assist'),
      jsonb_build_object('position', substr(p_dig, 3, 1)::int, 'credit', 'putout'));
    v_result := 'double_play';
    v_type := 'ground';

  elsif p_kind = 'FC' then
    if v_bases[1] is null then
      raise exception 'a fielder''s choice needs a runner on first';
    end if;
    v_adv := jsonb_build_array(pg_temp.seed_adv(v_bases[1], 1, null, 'forced'),
                               pg_temp.seed_adv(v_batter, 0, 1, 'fielders_choice'));
    v_result := 'fielders_choice';
    v_type := 'ground';
    v_fld := pg_temp.seed_credits(p_dig);
  else
    raise exception 'unknown play %', p_kind;
  end if;

  v_spot := pg_temp.seed_spot(v_dir, v_depth);
  perform public.record_ball_in_play(p_game, v_result, v_type, null, null, v_spot[1], v_spot[2],
                                     v_adv, v_rbi, null, v_fld);
end;
$$;

-- Every runner moves up one base on a runner event (a wild pitch, a passed
-- ball), after a ball.
create function pg_temp.seed_all_up(p_game uuid, p_kind text) returns void language plpgsql as $$
declare
  v_bases uuid[] := public._runners(p_game);
  v_adv   jsonb := '[]'::jsonb;
begin
  if (pg_temp.seed_count(p_game)).balls >= 3 then
    raise exception 'a % here would be ball four', p_kind;
  end if;
  perform public.record_pitch(p_game, 'ball');
  for b in reverse 3..1 loop
    if v_bases[b] is not null then
      v_adv := v_adv || pg_temp.seed_adv(v_bases[b], b, b + 1, p_kind);
    end if;
  end loop;
  perform public.record_runner_event(p_game, p_kind, v_adv);
end;
$$;

-- A team's player by jersey, in the game's season.
create function pg_temp.seed_jersey(p_game uuid, p_team uuid, p_jersey text) returns uuid
language sql stable as $$
  select r.player_id from public.roster_entries r
    join public.games g on g.id = p_game
   where r.team_id = p_team and r.season_id = g.season_id and r.jersey_number = p_jersey;
$$;

create function pg_temp.seed_play(p_game uuid, p_script text, p_start int default 0)
returns void language plpgsql as $$
declare
  v_tokens text[] := regexp_split_to_array(btrim(regexp_replace(p_script, '\s+', ' ', 'g')), ' ');
  v_tok    text;
  v_i      int := 0;
  v_n      int := p_start;  -- the next count pattern
  v_half   public.half_innings;
  v_last   uuid := (public._current_half(p_game)).id;
  v_m      text[];
  v_count  record;
  v_team   uuid;
  v_out    uuid;
  v_bases  uuid[];
  v_state  jsonb;
begin
  foreach v_tok in array v_tokens loop
    v_i := v_i + 1;
    begin
      if v_tok = '|' then
        v_half := public._current_half(p_game);
        if v_half.id = v_last then
          raise exception 'the half inning is not over';
        end if;
        v_last := v_half.id;

      elsif v_tok = 'END' then
        v_state := public.get_game_state(p_game);
        if v_state ->> 'end_reason' is null then
          raise exception 'the game is not over (% %, % - %)', v_state ->> 'half', v_state ->> 'inning',
            v_state #>> '{score,home}', v_state #>> '{score,away}';
        end if;
        perform public.end_game(p_game);

      elsif v_tok in ('K', 'KL') then
        perform pg_temp.seed_pre(p_game, v_n);
        v_n := v_n + 1;
        loop
          v_count := pg_temp.seed_count(p_game);
          exit when v_count.strikes >= 2;
          perform pg_temp.seed_pitch(p_game, case when v_count.strikes = 0 then 'c' else 'f' end);
        end loop;
        perform pg_temp.seed_pitch(p_game, case when v_tok = 'K' then 's' else 'c' end);

      elsif v_tok = 'BB' then
        perform pg_temp.seed_pre(p_game, v_n);
        v_n := v_n + 1;
        for j in 1..(4 - (pg_temp.seed_count(p_game)).balls) loop
          perform pg_temp.seed_pitch(p_game, 'b');
        end loop;

      elsif v_tok = 'HBP' then
        perform pg_temp.seed_pre(p_game, v_n);
        v_n := v_n + 1;
        perform public.record_free_base(p_game, 'hbp');

      elsif v_tok = 'IBB' then
        perform public.record_free_base(p_game, 'intentional_walk');

      elsif v_tok in ('WP', 'PB') then
        perform pg_temp.seed_all_up(p_game, case v_tok when 'WP' then 'wild_pitch' else 'passed_ball' end);

      elsif v_tok in ('SB2', 'SB3') then
        v_bases := public._runners(p_game);
        if v_tok = 'SB2' then
          perform public.record_runner_event(p_game, 'stolen_base',
            jsonb_build_array(pg_temp.seed_adv(v_bases[1], 1, 2, 'steal')));
        else
          perform public.record_runner_event(p_game, 'stolen_base',
            jsonb_build_array(pg_temp.seed_adv(v_bases[2], 2, 3, 'steal')));
        end if;

      elsif v_tok in ('CS', 'CS3') then
        v_bases := public._runners(p_game);
        perform public.record_runner_event(p_game, 'caught_stealing',
          jsonb_build_array(pg_temp.seed_adv(v_bases[case when v_tok = 'CS' then 1 else 2 end],
                                             case when v_tok = 'CS' then 1 else 2 end, null, 'steal')),
          null,
          case when v_tok = 'CS' then pg_temp.seed_credits('26') else pg_temp.seed_credits('25') end);

      elsif v_tok ~ '^PC[0-9]+$' then
        v_half := public._current_half(p_game);
        v_team := v_half.fielding_team_id;
        select a.pitcher_id into v_out from public.pitching_appearances a
         where a.game_id = p_game and a.team_id = v_team and a.exited_event_id is null;
        perform public.substitute(p_game, v_team, v_out,
                                  pg_temp.seed_jersey(p_game, v_team, substr(v_tok, 3)), 'pitching_change');

      elsif v_tok ~ '^PH[0-9]+$' then
        v_half := public._current_half(p_game);
        v_team := v_half.batting_team_id;
        v_out := pg_temp.seed_batter(p_game);
        if exists (select 1 from public.pitching_appearances a
                    where a.game_id = p_game and a.team_id = v_team and a.pitcher_id = v_out
                      and a.exited_event_id is null) then
          raise exception 'the batter now up is his team''s pitcher';
        end if;
        perform public.substitute(p_game, v_team, v_out,
                                  pg_temp.seed_jersey(p_game, v_team, substr(v_tok, 3)), 'pinch_hit');

      elsif v_tok ~ '^~[bcsf]+$' then
        for j in 2..length(v_tok) loop
          perform pg_temp.seed_pitch(p_game, substr(v_tok, j, 1));
        end loop;

      else
        v_m := regexp_match(v_tok, '^(1B|2B|3B|HR|SF|SH|DP|FC|G|F|L|P|E)([1-9]+)(T?)$');
        if v_m is null then
          raise exception 'unknown token';
        end if;
        perform pg_temp.seed_pre(p_game, v_n);
        v_n := v_n + 1;
        perform pg_temp.seed_in_play(p_game, v_m[1], v_m[2], v_m[3] = 'T');
      end if;
    exception when others then
      raise exception 'seed script, game %, token % "%": %', p_game, v_i, v_tok, sqlerrm;
    end;
  end loop;
end;
$$;

-- A whole game from a script, as its scorer. p_start_ago: for a game left
-- in progress today, how long ago it started (18:00 today may be ahead).
create function pg_temp.seed_scored(p_game uuid, p_scorer text, p_script text, p_start int,
                                    p_start_ago interval default null)
returns void language plpgsql as $$
begin
  if p_start_ago is not null then
    update public.games set scheduled_at = now() - p_start_ago where id = p_game;
  end if;
  perform pg_temp.seed_as(p_scorer);
  perform public.start_game(p_game);
  perform pg_temp.seed_play(p_game, p_script, p_start);
  perform pg_temp.seed_as(null);
end;
$$;

-- ============================================================
-- Springfield Majors: six scheduled games over the next two weeks
-- ============================================================
-- No lineups: each team's staff saves its own. The Tigers' game tomorrow
-- falls inside their starter's rest (yesterday's 70 pitches).
do $$
declare
  g record;
begin
  for g in
    select * from (values
      (1,  'Tigers', 'Hawks',   'Memorial Field'),
      (3,  'Bears',  'Sharks',  'Riverside Park'),
      (5,  'Eagles', 'Tigers',  'Memorial Field'),
      (8,  'Hawks',  'Bears',   'Oak Street Diamond'),
      (10, 'Sharks', 'Eagles',  'Riverside Park'),
      (13, 'Tigers', 'Bears',   'Oak Street Diamond')
    ) as x(day_offset, home, away, venue)
  loop
    perform pg_temp.seed_game(g.home, g.away, g.day_offset, g.venue, p_lineups => false);
  end loop;
end $$;

-- ============================================================
-- Springfield Majors: ten finals, 19 to 6 days ago (a round robin)
-- ============================================================
-- Each script is one half inning per line. Starters and relievers rotate
-- (jerseys 1, 10, 11 and 12) so every pitcher has had his rest before he
-- pitches again; the rest ladder and the 85-pitch limit are enforced by
-- the RPCs, so a script that broke them would stop the reset.
--
--   -19  Tigers 5, Hawks 3        -13  Sharks 11, Eagles 1 (mercy, 4 inn.)
--   -18  Sharks 4, Bears 2        -12  Bears 3, Tigers 2
--   -16  Eagles 6, Tigers 5       -10  Hawks 4, Sharks 3 (7 innings)
--        (walk-off)                -9  Eagles 6, Bears 4
--   -15  Hawks 9, Bears 2          -7  Tigers 7, Sharks 3
--                                  -6  Eagles 3, Hawks 2

do $$
begin
  -- 19 days ago: Tigers 5, Hawks 3. Starters jersey 1; relievers 10 (Tigers)
  -- and 12 (Hawks).
  perform pg_temp.seed_scored(pg_temp.seed_game('Tigers', 'Hawks', -19, 'Memorial Field', '1', p_hour => 10),
    'scorer.tigers@example.test', $s$
    1B8 SB2 K G43 F9                      |
    BB 2B7 SF8 G63 KL                     |
    K L6 1B9 FC64                         |
    HR7 P4 K E6 F8                        |
    BB BB DP643 WP K                      |
    1B5 SH13 1B8 CS G53                   |
    2B9 1B7 K DP463                       |
    F7 BB K L4                            |
    PC10 HBP F8 3B8 K G63                 |
    PC12 1B6 1B7 2B8 SF9 K F8             |
    K E5T PB KL F7                        |
    END $s$, 0);

  -- 18 days ago: Sharks 4, Bears 2 (the Bears bat in the 6th).
  perform pg_temp.seed_scored(pg_temp.seed_game('Bears', 'Sharks', -18, 'Oak Street Diamond', '1'),
    'scorer.bears@example.test', $s$
    K 1B4 HR8 F9 G31                      |
    1B9 SB2 KL 1B5 DP643                  |
    G63 P5 BB F8                          |
    K K 2B7 G43                           |
    1B8 BB SH13 1B6 K F7                  |
    E4 1B8 F9 2B9 K P6                    |
    K L5 HBP SB2 G53                      |
    PC10 F8 BB CS K                       |
    PC10 1B7 F9 DP643                     |
    G63 1B4 WP F7 KL                      |
    K F8 G43                              |
    BB K F9 L6                            |
    END $s$, 3);

  -- 16 days ago: Eagles 6, Tigers 5, a walk-off single in the 6th. Scored by
  -- the Eagles' manager.
  perform pg_temp.seed_scored(pg_temp.seed_game('Eagles', 'Tigers', -16, 'Oak Street Diamond', '1',
                                                p_away_pitcher_jersey => '11'),
    'manager.eagles@example.test', $s$
    2B8 G43 SF7 K                         |
    HR9 K 1B6 FC64 G63                    |
    BB 1B9 1B8 K DP643                    |
    K E6 2B7 1B4 F8 KL                    |
    F9 HR7 L4 3B9 WP G53                  |
    P3 BB SB2 K G43                       |
    K K 1B5 CS                            |
    PC12 1B8 SH14 1B9 F7 F8               |
    PC10 BB G63 K F9                      |
    K L8 HBP F7                           |
    1B7 SB2 G63 SF8 K                     |
    BB 2B9 IBB K 1B7 END $s$, 6);

  -- 15 days ago: Hawks 9, Bears 2.
  perform pg_temp.seed_scored(pg_temp.seed_game('Hawks', 'Bears', -15, 'Memorial Field', '11'),
    'scorer.hawks@example.test', $s$
    K G63 1B8 F9                          |
    1B7 2B8 1B9 HR7 K G43 F8              |
    BB K 2B7 G63 KL                       |
    F9 E5 SB2 1B6 L6 P4                   |
    HR8 K K F7                            |
    K BB BB 3B9 SF8 G53                   |
    1B9 DP643 G43                         |
    PC12 K 1B5 WP 1B8 FC64 K              |
    PC10 F8 HBP F7 K                      |
    G63 P5 L9                             |
    1B4 K CS G31                          |
    END $s$, 9);

  -- 13 days ago: Sharks 11, Eagles 1, ended by the mercy rule in the bottom
  -- of the 4th (10 runs after the 4th). Three Eagles pitchers.
  perform pg_temp.seed_scored(pg_temp.seed_game('Sharks', 'Eagles', -13, 'Riverside Park', '11'),
    'scorer.sharks@example.test', $s$
    1B8 K DP643                           |
    BB 1B9 2B7 1B8 K HR9 F8 G63           |
    K HR7 F8 P6                           |
    PC12 E6T BB WP 1B4 SB2 K 2B8 L5 K     |
    G43 K BB F9                           |
    K F7 1B6 F8                           |
    1B5 FC64 K G53                        |
    PC10 3B8 1B7 HR8 END $s$, 12);

  -- 12 days ago: Bears 3, Tigers 2 (the Tigers bat in the 6th).
  perform pg_temp.seed_scored(pg_temp.seed_game('Tigers', 'Bears', -12, 'Memorial Field', '12',
                                                p_away_pitcher_jersey => '1'),
    'scorer.tigers@example.test', $s$
    K 1B6 SB2 KL 1B9 F8                   |
    G63 K 2B9 F7                          |
    F9 G43 K                              |
    BB SH13 1B7 DP643                     |
    HR7 1B8 CS K P2                       |
    K L6 HBP G63                          |
    BB F8 K E3 F7                         |
    1B5 1B8 K G43 KL                      |
    PC10 K 2B8 G63 G53                    |
    PC10 3B7 SF9 K F8                     |
    1B9 WP 1B7 DP643 K                    |
    K BB F9 G43                           |
    END $s$, 15);

  -- 10 days ago: Hawks 4, Sharks 3 in 7 innings (tied after 6), a walk-off
  -- single after a pinch hitter.
  perform pg_temp.seed_scored(pg_temp.seed_game('Hawks', 'Sharks', -10, 'Memorial Field', '1',
                                                p_away_pitcher_jersey => '12'),
    'scorer.hawks@example.test', $s$
    BB K 2B8 G63 F9                       |
    1B4 F8 HR7 K L5                       |
    K 1B8 SB2 P3 KL                       |
    G43 BB K CS                           |
    HR9 F7 E6 DP643                       |
    1B9 SH13 K F8                         |
    1B7 1B6 K 1B8 G63 K                   |
    PC10 2B7 G43 SF8 K                    |
    PC12 K F9 BB F8                       |
    K L6 1B5 K                            |
    G63 1B4 PB K G53                      |
    BB DP643 F7                           |
    K 2B9 IBB F8 G43                      |
    1B8 SH13 PH10 1B7 END $s$, 18);

  -- 9 days ago: Eagles 6, Bears 4 (the Bears bat in the 6th). Scored by the
  -- Bears' manager.
  perform pg_temp.seed_scored(pg_temp.seed_game('Bears', 'Eagles', -9, 'Oak Street Diamond', '11',
                                                p_away_pitcher_jersey => '12'),
    'manager.bears@example.test', $s$
    1B6 1B9 HR8 K G63 F7                  |
    K BB 2B7 G43 K                        |
    F8 K L4                               |
    HR8 1B5 SB2 K F9 G63                  |
    BB E5T K 2B9 SF8 KL                   |
    G43 P6 1B8 CS                         |
    K HBP DP643                           |
    PC10 1B9 1B7 WP 1B4 K DP643           |
    PC12 3B7 K G53 F8                     |
    K K BB F9                             |
    G63 1B8 F7 K                          |
    2B8 K G43 L6                          |
    END $s$, 21);

  -- 7 days ago: Tigers 7, Sharks 3 (the Sharks bat in the 6th).
  perform pg_temp.seed_scored(pg_temp.seed_game('Sharks', 'Tigers', -7, 'Riverside Park', '11'),
    'scorer.sharks@example.test', $s$
    1B7 K 1B8 3B9 G63 K                   |
    F8 2B7 K 1B9 F7                       |
    K G63 HR8 P4                          |
    BB DP463 K                            |
    E4 SB2 K 1B5 FC64 F9                  |
    1B6 HR9 K L5 G53                      |
    K F7 BB K                             |
    K HBP WP F8 KL                        |
    PC1 2B7 SH13 SF9 G43                  |
    PC10 G63 1B4 CS K                     |
    HR7 K F8 G63                          |
    1B8 K DP643                           |
    END $s$, 24);

  -- 6 days ago: Eagles 3, Hawks 2. The Eagles' jersey 1 closes (under 21
  -- pitches, so he can start the forfeited game two days later).
  perform pg_temp.seed_scored(pg_temp.seed_game('Eagles', 'Hawks', -6, 'Oak Street Diamond', '11'),
    'scorer.eagles@example.test', $s$
    K 1B4 F8 G63                          |
    2B9 SH13 SF7 F8                       |
    HR7 K L6 BB F9                        |
    K 1B5 CS K                            |
    G43 G63 P5                            |
    BB 1B7 K 1B8 DP643                    |
    1B9 SB2 K 1B7 K F8                    |
    F9 K L4                               |
    K E6 F7 G43                           |
    PC10 1B8 WP G63 1B9 K F7              |
    PC1 BB K F8 KL                        |
    END $s$, 27);
end $$;

-- ============================================================
-- Springfield Majors: the forfeit, two finals and two live games
-- ============================================================

-- 4 days ago, forfeited to the Eagles after it started: a single and three
-- outs in the top of the 1st and a single in the bottom (scorer.eagles),
-- then forfeited by the commissioner.
do $$
declare
  v_game   uuid := pg_temp.seed_game('Eagles', 'Sharks', -4, 'Oak Street Diamond');
  v_eagles uuid;
begin
  select home_team_id into v_eagles from public.games where id = v_game;

  perform pg_temp.seed_as('scorer.eagles@example.test');
  perform public.start_game(v_game);
  perform pg_temp.seed_single(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_single(v_game);

  perform pg_temp.seed_as('commish@example.test');
  update public.games set status = 'forfeited', forfeit_winner_team_id = v_eagles where id = v_game;
  perform pg_temp.seed_as(null);
end $$;

-- 2 days ago, final: Hawks 1, Sharks 0 (scored by scorer.hawks). Six innings
-- of one-pitch fly outs, except: top 1st, the Sharks' leadoff man grounds
-- out 6-3 (fielding credits) and the second singles; bottom 1st, the Hawks'
-- leadoff man walks, steals second and scores on a single. Ended after the
-- top of the 6th, the home team ahead. Both starters (jersey 1) throw fewer
-- than 21 pitches.
do $$
declare
  v_game uuid := pg_temp.seed_game('Hawks', 'Sharks', -2, 'Riverside Park');
begin
  perform pg_temp.seed_as('scorer.hawks@example.test');
  perform public.start_game(v_game);

  -- Top 1st: a 6-3 ground out, a single, two fly outs.
  perform public.record_ball_in_play(v_game, 'groundout', 'ground', null, null, null, null,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_batter(v_game), 0, null, 'forced')), 0, null,
    '[{"position":6,"credit":"assist"},{"position":3,"credit":"putout"}]'::jsonb);
  perform pg_temp.seed_single(v_game);
  perform pg_temp.seed_flyouts(v_game, 2);

  -- Bottom 1st: a walk, a steal of second, an RBI single, three fly outs.
  for i in 1..4 loop
    perform public.record_pitch(v_game, 'ball');
  end loop;
  perform public.record_runner_event(v_game, 'stolen_base',
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_runner(v_game, 1), 1, 2, 'steal')));
  perform public.record_ball_in_play(v_game, 'single', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_runner(v_game, 2), 2, 4, 'hit'),
                      pg_temp.seed_adv(pg_temp.seed_batter(v_game), 0, 1, 'hit')), 1);
  perform pg_temp.seed_flyouts(v_game, 3);

  -- 2nd to 5th, and the top of the 6th: three fly outs a half.
  perform pg_temp.seed_flyouts(v_game, 27);

  perform public.end_game(v_game);
  perform pg_temp.seed_as(null);
end $$;

-- Yesterday, final: Tigers 1, Bears 0 (scored by scorer.tigers), jerseys 1
-- to 9, jersey 1 pitching. Top halves: the Tigers' starter strikes out all
-- 18 Bears, 16 on four pitches (ball, called strike, foul, swinging strike)
-- and 2 on three: 70 pitches, so with the seed ladder (66+ pitches: 4 rest
-- days) he may pitch again on yesterday + 5, and the Tigers' game tomorrow
-- shows his rest. Bottom of the 1st: four walks force in a run, then three
-- strikeouts; the 2nd to 5th are three strikeouts each (the Bears' starter:
-- 61 pitches). After the top of the 6th the home team leads, so the game
-- ends there.
do $$
declare
  v_game    uuid := pg_temp.seed_game('Tigers', 'Bears', -1, 'Memorial Field');
  v_pitches text[] := array[]::text[];
  v_outcome text;
  v_batter  int := 0;
  i         int;
  b         int;
begin
  perform pg_temp.seed_as('scorer.tigers@example.test');
  perform public.start_game(v_game);

  for i in 1..6 loop
    -- Top: the Tigers' starter.
    for b in 1..3 loop
      v_batter := v_batter + 1;
      v_pitches := v_pitches || case when v_batter <= 16
        then array['ball', 'called_strike', 'foul', 'swinging_strike']
        else array['called_strike', 'called_strike', 'swinging_strike'] end;
    end loop;
    -- Bottom (not in the 6th): the Bears' starter.
    if i = 1 then
      v_pitches := v_pitches || array_fill('ball'::text, array[16]);
    end if;
    if i <= 5 then
      for b in 1..3 loop
        v_pitches := v_pitches || array['called_strike', 'called_strike', 'swinging_strike'];
      end loop;
    end if;
  end loop;

  foreach v_outcome in array v_pitches loop
    perform public.record_pitch(v_game, v_outcome);
  end loop;

  perform public.end_game(v_game);
  perform pg_temp.seed_as(null);
end $$;

-- Today, in progress (started an hour ago): Eagles 1 at Sharks 0, bottom of
-- the 1st (scored by scorer.sharks). Top 1st: a double, an RBI single, three
-- fly outs. Bottom 1st: a walk, then the next batter has a 1-1 count.
do $$
declare
  v_game uuid := pg_temp.seed_game('Sharks', 'Eagles', 0, 'Riverside Park');
begin
  update public.games set scheduled_at = now() - interval '1 hour' where id = v_game;

  perform pg_temp.seed_as('scorer.sharks@example.test');
  perform public.start_game(v_game);

  perform public.record_ball_in_play(v_game, 'double', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_batter(v_game), 0, 2, 'hit')));
  perform public.record_ball_in_play(v_game, 'single', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_runner(v_game, 2), 2, 4, 'hit'),
                      pg_temp.seed_adv(pg_temp.seed_batter(v_game), 0, 1, 'hit')), 1);
  perform pg_temp.seed_flyouts(v_game, 3);

  for i in 1..5 loop
    perform public.record_pitch(v_game, 'ball');
  end loop;
  perform public.record_pitch(v_game, 'called_strike');
  perform pg_temp.seed_as(null);
end $$;

-- Today, in progress (started two hours ago), nearly finished: Bears 3 at
-- Hawks 2, bottom of the 6th, two out, the tying run on second and a 1-1
-- count (scored by scorer.hawks). Hawks: jersey 12 starts, 10 relieves;
-- Bears: jersey 11 starts, 10 relieves.
do $$
begin
  perform pg_temp.seed_scored(pg_temp.seed_game('Hawks', 'Bears', 0, 'Memorial Field', '12',
                                                p_away_pitcher_jersey => '11'),
    'scorer.hawks@example.test', $s$
    1B8 K HR7 F9 G63                      |
    BB SB2 G43 SF8 K                      |
    K F7 P6                               |
    1B9 DP643 L5                          |
    2B9 G63 K F8                          |
    HR9 K G53 F7                          |
    E5 1B7 K 2B8 KL G43                   |
    K BB CS F9                            |
    PC10 K 1B6 F8 K                       |
    PC10 1B4 K F7 G63                     |
    G43 BB WP K F9                        |
    K 2B7 F8 ~bc $s$, 30, interval '2 hours');
end $$;

-- ============================================================
-- Springfield Minors: two finals and three scheduled games
-- ============================================================
-- Scored by minors.commish. A 75-pitch limit.
do $$
begin
  -- 8 days ago: Isotopes 6, Comets 4.
  perform pg_temp.seed_scored(pg_temp.seed_game('Isotopes', 'Comets', -8, 'Evergreen Field', '1',
                                                'springfield-minors', 17),
    'minors.commish@example.test', $s$
    BB 1B8 K 2B7 G63 F9                   |
    1B6 E4 3B8 K G43 K                    |
    K KL G63                              |
    BB WP F7 1B9 DP643                    |
    HR8 F7 1B5 SB2 K L6                   |
    K F8 HBP G53                          |
    PC11 1B4 F9 2B8 SF7 K                 |
    PC11 2B9 SH13 1B7 CS K                |
    K G43 F8                              |
    HR7 K P3 F9                           |
    BB DP643 K                            |
    END $s$, 33);

  -- 5 days ago: Comets 6, Isotopes 4, a walk-off in the 6th.
  perform pg_temp.seed_scored(pg_temp.seed_game('Comets', 'Isotopes', -5, 'Evergreen Field', '11',
                                                'springfield-minors', 17),
    'minors.commish@example.test', $s$
    K 1B7 HR9 G63 F8                      |
    1B4 SB2 K 1B8 FC64 K                  |
    F9 BB K G43                           |
    2B7 G63 SF9 L6                        |
    E6 1B8 1B9 K DP643                    |
    K HBP F7 F8                           |
    PC12 3B8 G43 K P4                     |
    PC12 BB 2B9 G63 K F7                  |
    K L5 G63                              |
    F8 K 1B6 CS                           |
    1B7 DP643 K                           |
    BB 1B8 F9 2B7 IBB K 1B5 END $s$, 36);

  perform pg_temp.seed_game('Isotopes', 'Comets', 2, 'Evergreen Field', p_league => 'springfield-minors',
                            p_hour => 17, p_lineups => false);
  perform pg_temp.seed_game('Comets', 'Isotopes', 6, 'Evergreen Field', p_league => 'springfield-minors',
                            p_hour => 17, p_lineups => false);
  perform pg_temp.seed_game('Isotopes', 'Comets', 9, 'Evergreen Field', p_league => 'springfield-minors',
                            p_hour => 17, p_lineups => false);
end $$;

-- ============================================================
-- Shelbyville Majors: two finals and two scheduled games
-- ============================================================
-- Scored by dev-test1 (the organization's owner).
do $$
begin
  -- 11 days ago: Lemons 3, Stingers 1.
  perform pg_temp.seed_scored(pg_temp.seed_game('Lemons', 'Stingers', -11, 'Shelbyville Park', '1',
                                                'shelbyville-majors'),
    'dev-test1@example.test', $s$
    K 1B8 G63 F7                          |
    HR8 BB DP643 K                        |
    BB SB2 1B9 K DP643                    |
    1B7 1B4 SH13 SF8 G53                  |
    K F9 L4                               |
    K 2B9 WP G43 K                        |
    PC11 E5 K F8 G63                      |
    PC11 F7 K P6                          |
    1B6 CS K G43                          |
    BB K F9 K                             |
    2B7 K F8 G63                          |
    END $s$, 39);

  -- 4 days ago: Lemons 7, Stingers 5 (the Stingers bat in the 6th).
  perform pg_temp.seed_scored(pg_temp.seed_game('Stingers', 'Lemons', -4, 'Shelbyville Park', '11',
                                                'shelbyville-majors'),
    'dev-test1@example.test', $s$
    1B5 2B8 G63 SF7 K                     |
    BB HR7 K G43 F9                       |
    K HR9 F8 G53                          |
    1B6 1B8 1B7 K DP643                   |
    E6T BB 3B8 G43 K F7                   |
    K F8 1B9 F7                           |
    PC1 K 1B4 SB2 F9 K                    |
    PC1 2B9 G63 SF8 K                     |
    HR7 K G63 P4                          |
    BB WP 1B5 K DP643                     |
    K K F8                                |
    1B7 F8 K G43                          |
    END $s$, 42);

  perform pg_temp.seed_game('Lemons', 'Stingers', 4, 'Shelbyville Park', p_league => 'shelbyville-majors',
                            p_lineups => false);
  perform pg_temp.seed_game('Stingers', 'Lemons', 11, 'Shelbyville Park', p_league => 'shelbyville-majors',
                            p_lineups => false);
end $$;
