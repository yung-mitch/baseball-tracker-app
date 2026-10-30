-- Local development seed: runs on `npx supabase db reset` (never in production).
--
-- Creates confirmed email/password users and one demo league, "MLLB Demo League",
-- with a ruleset, a current season, five teams, 12 players per team, six
-- scheduled games over the next two weeks and one postponed game. It also has
-- an archived past season, "2025 Season", in which the first four players of
-- each team were rostered. One game is final: yesterday (league-local), the
-- Tigers beat the Bears 1-0 at home. It is played through start_game,
-- record_pitch and end_game, so its log is real. The Tigers' starter (jersey
-- 1, P) threw 70 pitches, so with the seed ladder (66+ pitches: 4 rest days)
-- he may pitch again on yesterday + 5, and the Tigers' game tomorrow shows his
-- rest. More games follow at the end, scored as their scorers: another final
-- (Hawks 1, Sharks 0), a forfeited one, eight older finals across all five
-- teams (jersey 11 pitching, so jersey 1's rest demo is unchanged), one left
-- in progress in the bottom of the 1st today, and a second live game in the
-- bottom of the 6th.
--
-- Every login uses the password:  devtest123   (local test-only accounts)
--
--   Login                              Role
--   ---------------------------------  ------------------------------------------
--   super@example.test                 super admin (profiles.is_super_admin)
--   commish@example.test               league commissioner
--   dev-test1@example.test             league commissioner (kept for continuity)
--   leagueadmin@example.test           league_admin
--   viewer@example.test                league viewer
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
-- membership tables directly instead of calling create_organization_with_league
-- (which needs auth.uid()).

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

do $$
declare
  c_first constant text[] := array[
    'Liam','Noah','Oliver','Elijah','James','William','Benjamin','Lucas','Henry','Theodore',
    'Jack','Levi','Alexander','Mason','Ethan','Daniel','Jacob','Logan','Jackson','Sebastian',
    'Mateo','Owen','Samuel','Gabriel','Carter','Wyatt','Luke','Isaac','Hudson','Caleb'];
  c_last constant text[] := array[
    'Smith','Johnson','Williams','Brown','Jones','Garcia','Miller','Davis','Rodriguez','Martinez',
    'Hernandez','Lopez','Gonzalez','Wilson','Anderson','Thomas','Taylor','Moore','Jackson','Martin',
    'Lee','Perez','Thompson','White','Harris','Sanchez','Clark','Ramirez','Lewis','Robinson'];
  -- Per player slot 1..12: primary position, bats, throws, jersey number.
  c_pos   constant text[] := array['P','C','1B','2B','3B','SS','LF','CF','RF','DH','P','EH'];
  c_bats  constant text[] := array['R','R','L','R','S','R','L','R','R','L','R','R'];
  c_throw constant text[] := array['R','R','R','R','R','R','L','R','R','R','L','R'];
  c_jersey constant text[] := array['1','2','3','4','5','6','7','8','9','10','11','12'];

  c_team_names  constant text[] := array['Tigers','Hawks','Bears','Sharks','Eagles'];
  c_team_abbrs  constant text[] := array['TIG','HAW','BEA','SHA','EAG'];
  c_team_prim   constant text[] := array['#F28C28','#8B1E3F','#6B4423','#1F6FB2','#2E7D32'];
  c_team_second constant text[] := array['#111111','#F2C14E','#F5E6CC','#9FD3F2','#F5F5F5'];

  v_commish    uuid;
  v_dev1       uuid;
  v_admin      uuid;
  v_viewer     uuid;
  v_uid        uuid;
  v_league     uuid := gen_random_uuid();
  v_ruleset    uuid := gen_random_uuid();
  v_season     uuid := gen_random_uuid();
  v_past_season uuid := gen_random_uuid();
  v_teams      uuid[] := array[]::uuid[];
  v_team       uuid;
  v_player     uuid;
  v_snapshot   jsonb;
  v_name       text;
  t            int;
  i            int;
  idx          int;
  g            record;
begin
  -- ---- League-level users --------------------------------------------------
  v_uid := pg_temp.seed_user('super@example.test', 'Super Admin');
  update public.profiles set is_super_admin = true where id = v_uid;

  v_commish := pg_temp.seed_user('commish@example.test', 'Casey Commissioner');
  v_admin   := pg_temp.seed_user('leagueadmin@example.test', 'Alex League Admin');
  v_viewer  := pg_temp.seed_user('viewer@example.test', 'Val Viewer');
  v_dev1    := pg_temp.seed_user('dev-test1@example.test', 'dev-test1');
  perform pg_temp.seed_user('dev-test2@example.test', 'dev-test2');
  perform pg_temp.seed_user('dev-test3@example.test', 'dev-test3');

  -- ---- League, ruleset, current season ---------------------------------------
  -- No organization_id: leagues_transitional_organization gives the league an
  -- organization of its own, with its account (billing lives there, G7).
  insert into public.leagues (id, name, slug, created_by)
  values (v_league, 'MLLB Demo League', 'mllb-demo', v_commish);

  insert into public.rulesets (
    id, league_id, name, regulation_innings,
    mercy_rule_enabled, mercy_run_differential, mercy_after_inning,
    max_pitches_per_outing, pitch_count_rest_rules
  ) values (
    v_ruleset, v_league, 'MLLB rules', 6,
    true, 10, 4,
    85,
    '[{"min_pitches":66,"rest_days":4},{"min_pitches":51,"rest_days":3},{"min_pitches":36,"rest_days":2},{"min_pitches":21,"rest_days":1}]'::jsonb
  );

  update public.leagues set ruleset_id = v_ruleset where id = v_league;

  insert into public.seasons (id, league_id, name, is_current)
  values (v_season, v_league, extract(year from now())::int || ' Season', true);

  insert into public.league_memberships (league_id, user_id, role) values
    (v_league, v_commish, 'commissioner'),
    (v_league, v_dev1,    'commissioner'),
    (v_league, v_admin,   'league_admin'),
    (v_league, v_viewer,  'viewer');

  -- ---- Teams, team users, players, roster entries, staff --------------------
  for t in 1..5 loop
    v_team := gen_random_uuid();
    v_teams := v_teams || v_team;

    insert into public.teams (id, league_id, name, short_name, abbreviation, primary_color, secondary_color)
    values (v_team, v_league, c_team_names[t], c_team_names[t], c_team_abbrs[t],
            c_team_prim[t], c_team_second[t]);

    v_uid := pg_temp.seed_user('manager.' || lower(c_team_names[t]) || '@example.test',
                               c_team_names[t] || ' Manager');
    insert into public.team_memberships (team_id, user_id, role) values (v_team, v_uid, 'manager');

    v_uid := pg_temp.seed_user('scorer.' || lower(c_team_names[t]) || '@example.test',
                               c_team_names[t] || ' Scorer');
    insert into public.team_memberships (team_id, user_id, role) values (v_team, v_uid, 'team_admin');

    for i in 1..12 loop
      idx := (t - 1) * 12 + (i - 1);  -- 0..59, unique full names
      v_player := gen_random_uuid();

      insert into public.players (id, league_id, first_name, last_name, bats, throws)
      values (v_player, v_league,
              c_first[idx % 30 + 1],
              c_last[(idx * 7 + idx / 30) % 30 + 1],
              c_bats[i], c_throw[i]);

      insert into public.roster_entries (team_id, season_id, player_id, jersey_number, primary_position)
      values (v_team, v_season, v_player, c_jersey[i], c_pos[i]);
    end loop;

    insert into public.team_staff (team_id, name, title, email) values
      (v_team, 'Coach ' || c_last[t * 5], 'Head Coach',
       'coach.' || lower(c_team_names[t]) || '@example.test');
    if t <= 2 then
      insert into public.team_staff (team_id, name, title)
      values (v_team, 'Coach ' || c_last[t * 5 + 1], 'Assistant Coach');
    end if;
  end loop;

  -- ---- Six scheduled games over the next two weeks ---------------------------
  select to_jsonb(r) into v_snapshot from public.rulesets r where r.id = v_ruleset;

  for g in
    select * from (values
      (1,  1, 2, 'Memorial Field'),
      (3,  3, 4, 'Riverside Park'),
      (5,  5, 1, 'Memorial Field'),
      (8,  2, 3, 'Oak Street Diamond'),
      (10, 4, 5, 'Riverside Park'),
      (13, 1, 3, 'Oak Street Diamond')
    ) as x(day_offset, home_i, away_i, venue)
  loop
    insert into public.games (
      league_id, season_id, home_team_id, away_team_id,
      scheduled_at, venue, status, ruleset_snapshot
    ) values (
      v_league, v_season, v_teams[g.home_i], v_teams[g.away_i],
      now() + make_interval(days => g.day_offset), g.venue, 'scheduled', v_snapshot
    );
  end loop;

  -- ---- One postponed game (rained out three days ago) -------------------------
  -- Inserted directly as 'postponed'; the status transition table applies only
  -- to updates. No ruleset_snapshot: games_snapshot_ruleset fills it.
  insert into public.games (
    league_id, season_id, home_team_id, away_team_id, scheduled_at, venue, status
  ) values (
    v_league, v_season, v_teams[2], v_teams[5],
    now() - make_interval(days => 3), 'Memorial Field', 'postponed'
  );

  -- ---- Archived past season: "2025 Season" -----------------------------------
  -- The first four players of each team (jerseys 1 to 4) played for the same
  -- team last season. Roster entries go in before the season is archived:
  -- archived_season_guard refuses new entries in an archived season.
  insert into public.seasons (id, league_id, name, starts_on, ends_on, is_current)
  values (v_past_season, v_league, '2025 Season', '2025-04-01', '2025-07-31', false);

  insert into public.roster_entries (team_id, season_id, player_id, jersey_number, primary_position)
  select r.team_id, v_past_season, r.player_id, r.jersey_number, r.primary_position
    from public.roster_entries r
   where r.season_id = v_season and r.jersey_number in ('1', '2', '3', '4');

  update public.seasons set archived_at = '2025-08-01T00:00:00Z' where id = v_past_season;
end $$;

-- ---- A final game yesterday: Tigers 1, Bears 0 ---------------------------------
-- Scored through the RPCs (as postgres, so RLS and auth.uid() do not apply).
-- Top halves: the Tigers' starter strikes out all 18 Bears, 16 on four pitches
-- (ball, called strike, foul, swinging strike) and 2 on three: 70 pitches.
-- Bottom of the 1st: four walks force in a run, then three strikeouts; the
-- 2nd to 5th are three strikeouts each. After the top of the 6th the home team
-- leads, so the game ends there.
do $$
declare
  v_league  uuid;
  v_season  uuid;
  v_tigers  uuid;
  v_bears   uuid;
  v_game    uuid := gen_random_uuid();
  v_tz      text;
  v_pitches text[] := array[]::text[];
  v_outcome text;
  v_batter  int := 0;
  i         int;
  b         int;
begin
  select l.id, l.timezone into v_league, v_tz from public.leagues l where l.slug = 'mllb-demo';
  select s.id into v_season from public.seasons s where s.league_id = v_league and s.is_current;
  select t.id into v_tigers from public.teams t where t.league_id = v_league and t.name = 'Tigers';
  select t.id into v_bears  from public.teams t where t.league_id = v_league and t.name = 'Bears';

  -- 18:00 local, yesterday.
  insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at, venue, status)
  values (v_game, v_league, v_season, v_tigers, v_bears,
          ((now() at time zone v_tz)::date - 1 + time '18:00') at time zone v_tz,
          'Memorial Field', 'scheduled');

  -- Jerseys 1 to 9, each at his primary position (jersey 1 pitches).
  insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
  select v_game, r.team_id, r.jersey_number::int, r.player_id, r.primary_position
    from public.roster_entries r
   where r.season_id = v_season and r.team_id in (v_tigers, v_bears)
     and r.jersey_number in ('1', '2', '3', '4', '5', '6', '7', '8', '9');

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
end $$;

-- ---- More games, scored through the RPCs as each game's scorer ---------------
-- The acting user is set through request.jwt.claims (what auth.uid() reads),
-- so game_events.created_by and games_update_guard see the real persona; the
-- script still runs as postgres, so RLS does not apply. Extra finals use
-- jersey 11 as pitcher so they do not change jersey 1's rest. Those outings
-- stay under 36 pitches (at most one rest day, already elapsed).
--
--   2 days ago, final: Hawks 1, Sharks 0 (scored by scorer.hawks). Six
--     innings of one-pitch fly outs, except: top 1st, the Sharks' leadoff
--     man grounds out 6-3 (fielding credits) and the second singles; bottom
--     1st, the Hawks' leadoff man walks, steals second and scores on a
--     single. Ended after the top of the 6th, the home team ahead.
--   4 days ago, forfeited: Eagles vs Sharks, started (scored by
--     scorer.eagles): a single and three outs in the top of the 1st and a
--     single in the bottom, then forfeited to the Eagles by the commissioner.
--   today, in progress: Eagles 1 at Sharks 0 (scored by scorer.sharks).
--     Top 1st: a double, an RBI single, three fly outs. Bottom 1st: a walk,
--     then the next batter has a 1-1 count. Left in the bottom of the 1st.
--   Eight older finals (jersey 11 pitching) and a second live game today in
--     the bottom of the 6th (Hawks trail the Bears 2–3, runner on second).

-- Acts as a seed login (null clears it).
create function pg_temp.seed_as(p_email text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    coalesce((select jsonb_build_object('sub', u.id, 'role', 'authenticated')::text
                from auth.users u where u.email = p_email), ''), false);
end;
$$;

-- A scheduled game at 18:00 league-local, p_days from today.
-- p_pitcher_jersey '1' (default): jerseys 1 to 9, jersey 1 pitches.
-- p_pitcher_jersey '11': jersey 11 pitches and bats 9th; jerseys 2 to 9 bat
-- 1st to 8th. Used for extra games so jersey 1's rest (the Tigers starter)
-- and the same-day rule for today's other live game stay as they were.
create function pg_temp.seed_game(
  p_home text, p_away text, p_days int, p_venue text, p_pitcher_jersey text default '1')
returns uuid language plpgsql as $$
declare
  v_league uuid;
  v_season uuid;
  v_tz     text;
  v_home   uuid;
  v_away   uuid;
  v_game   uuid := gen_random_uuid();
begin
  select l.id, l.timezone into v_league, v_tz from public.leagues l where l.slug = 'mllb-demo';
  select s.id into v_season from public.seasons s where s.league_id = v_league and s.is_current;
  select t.id into v_home from public.teams t where t.league_id = v_league and t.name = p_home;
  select t.id into v_away from public.teams t where t.league_id = v_league and t.name = p_away;

  insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at, venue, status)
  values (v_game, v_league, v_season, v_home, v_away,
          ((now() at time zone v_tz)::date + p_days + time '18:00') at time zone v_tz,
          p_venue, 'scheduled');

  if p_pitcher_jersey = '11' then
    insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    select v_game, r.team_id,
           case when r.jersey_number = '11' then 9 else r.jersey_number::int - 1 end,
           r.player_id,
           case when r.jersey_number = '11' then 'P' else r.primary_position end
      from public.roster_entries r
     where r.season_id = v_season and r.team_id in (v_home, v_away)
       and r.jersey_number in ('2', '3', '4', '5', '6', '7', '8', '9', '11');
  else
    insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
    select v_game, r.team_id, r.jersey_number::int, r.player_id, r.primary_position
      from public.roster_entries r
     where r.season_id = v_season and r.team_id in (v_home, v_away)
       and r.jersey_number in ('1', '2', '3', '4', '5', '6', '7', '8', '9');
  end if;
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

create function pg_temp.seed_double(p_game uuid) returns void language plpgsql as $$
begin
  perform public.record_ball_in_play(p_game, 'double', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_batter(p_game), 0, 2, 'hit')));
end;
$$;

-- Solo home run (one pitch, 1 RBI).
create function pg_temp.seed_hr(p_game uuid) returns void language plpgsql as $$
begin
  perform public.record_ball_in_play(p_game, 'home_run', 'fly', null, null, 0.5, 0.92,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_batter(p_game), 0, 4, 'hit')), 1);
end;
$$;

create function pg_temp.seed_walk(p_game uuid) returns void language plpgsql as $$
begin
  for i in 1..4 loop
    perform public.record_pitch(p_game, 'ball');
  end loop;
end;
$$;

-- Three fly outs in each of innings 2–5 and the top of the 6th (27 outs),
-- then end the game. Home is already ahead, so the bottom of the 6th is not
-- played.
create function pg_temp.seed_end_home_ahead(p_game uuid) returns void language plpgsql as $$
begin
  perform pg_temp.seed_flyouts(p_game, 27);
  perform public.end_game(p_game);
end;
$$;

-- Same quiet innings, then the home team bats in the bottom of the 6th
-- (three fly outs) because they trail or the game is tied.
create function pg_temp.seed_end_away_ahead(p_game uuid) returns void language plpgsql as $$
begin
  perform pg_temp.seed_flyouts(p_game, 27);
  perform pg_temp.seed_flyouts(p_game, 3);
  perform public.end_game(p_game);
end;
$$;

-- 2 days ago, final: Hawks 1, Sharks 0.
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

-- 4 days ago, forfeited to the Eagles after it started.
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

-- Today, in progress: Eagles 1 at Sharks 0, bottom of the 1st.
do $$
declare
  v_game uuid := pg_temp.seed_game('Sharks', 'Eagles', 0, 'Riverside Park');
begin
  -- It started an hour ago (18:00 today may still be ahead).
  update public.games set scheduled_at = now() - interval '1 hour' where id = v_game;

  perform pg_temp.seed_as('scorer.sharks@example.test');
  perform public.start_game(v_game);

  -- Top 1st: a double, an RBI single, three fly outs.
  perform public.record_ball_in_play(v_game, 'double', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_batter(v_game), 0, 2, 'hit')));
  perform public.record_ball_in_play(v_game, 'single', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_runner(v_game, 2), 2, 4, 'hit'),
                      pg_temp.seed_adv(pg_temp.seed_batter(v_game), 0, 1, 'hit')), 1);
  perform pg_temp.seed_flyouts(v_game, 3);

  -- Bottom 1st: a walk, then a ball and a called strike.
  for i in 1..5 loop
    perform public.record_pitch(v_game, 'ball');
  end loop;
  perform public.record_pitch(v_game, 'called_strike');
  perform pg_temp.seed_as(null);
end $$;

-- ---- Eight older finals (jersey 11) so every team has several games ----------
-- Kept as one-pitch hits and fly outs so each outing stays under 36 pitches.

-- 5 days ago, final: Bears 2, Hawks 1.
do $$
declare
  v_game uuid := pg_temp.seed_game('Bears', 'Hawks', -5, 'Riverside Park', '11');
begin
  perform pg_temp.seed_as('scorer.bears@example.test');
  perform public.start_game(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_end_home_ahead(v_game);
  perform pg_temp.seed_as(null);
end $$;

-- 6 days ago, final: Sharks 3, Tigers 1.
do $$
declare
  v_game uuid := pg_temp.seed_game('Sharks', 'Tigers', -6, 'Riverside Park', '11');
begin
  perform pg_temp.seed_as('scorer.sharks@example.test');
  perform public.start_game(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_end_home_ahead(v_game);
  perform pg_temp.seed_as(null);
end $$;

-- 7 days ago, final: Eagles 2, Tigers 0.
do $$
declare
  v_game uuid := pg_temp.seed_game('Eagles', 'Tigers', -7, 'Oak Street Diamond', '11');
begin
  perform pg_temp.seed_as('scorer.eagles@example.test');
  perform public.start_game(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_end_home_ahead(v_game);
  perform pg_temp.seed_as(null);
end $$;

-- 8 days ago, final: Hawks 3, Eagles 2 (a double and a triple in the 1st).
do $$
declare
  v_game uuid := pg_temp.seed_game('Hawks', 'Eagles', -8, 'Memorial Field', '11');
begin
  perform pg_temp.seed_as('scorer.hawks@example.test');
  perform public.start_game(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_double(v_game);
  perform public.record_ball_in_play(v_game, 'triple', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_runner(v_game, 2), 2, 4, 'hit'),
                      pg_temp.seed_adv(pg_temp.seed_batter(v_game), 0, 3, 'hit')), 1);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_end_home_ahead(v_game);
  perform pg_temp.seed_as(null);
end $$;

-- 9 days ago, final: Sharks 5, Bears 1 (away win; bottom of the 6th is played).
do $$
declare
  v_game uuid := pg_temp.seed_game('Bears', 'Sharks', -9, 'Oak Street Diamond', '11');
begin
  perform pg_temp.seed_as('scorer.bears@example.test');
  perform public.start_game(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_end_away_ahead(v_game);
  perform pg_temp.seed_as(null);
end $$;

-- 10 days ago, final: Tigers 3, Hawks 2.
do $$
declare
  v_game uuid := pg_temp.seed_game('Tigers', 'Hawks', -10, 'Memorial Field', '11');
begin
  perform pg_temp.seed_as('scorer.tigers@example.test');
  perform public.start_game(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_end_home_ahead(v_game);
  perform pg_temp.seed_as(null);
end $$;

-- 11 days ago, final: Eagles 1, Bears 0 (walk, steal, RBI single).
do $$
declare
  v_game uuid := pg_temp.seed_game('Eagles', 'Bears', -11, 'Oak Street Diamond', '11');
begin
  perform pg_temp.seed_as('scorer.eagles@example.test');
  perform public.start_game(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_walk(v_game);
  perform public.record_runner_event(v_game, 'stolen_base',
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_runner(v_game, 1), 1, 2, 'steal')));
  perform public.record_ball_in_play(v_game, 'single', 'line', null, null, null, null,
    jsonb_build_array(pg_temp.seed_adv(pg_temp.seed_runner(v_game, 2), 2, 4, 'hit'),
                      pg_temp.seed_adv(pg_temp.seed_batter(v_game), 0, 1, 'hit')), 1);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_end_home_ahead(v_game);
  perform pg_temp.seed_as(null);
end $$;

-- 12 days ago, final: Hawks 2, Sharks 1 (away win).
do $$
declare
  v_game uuid := pg_temp.seed_game('Sharks', 'Hawks', -12, 'Riverside Park', '11');
begin
  perform pg_temp.seed_as('scorer.sharks@example.test');
  perform public.start_game(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_end_away_ahead(v_game);
  perform pg_temp.seed_as(null);
end $$;

-- Today, in progress: Bears 3 at Hawks 2, bottom of the 6th (regulation).
-- Jersey 11 pitches so today's Sharks–Eagles starters and the Tigers/Bears
-- rest from yesterday are untouched. Left with one out, a runner on second
-- and a 1-1 count: a walk-off situation for the Home / live screens.
do $$
declare
  v_game uuid := pg_temp.seed_game('Hawks', 'Bears', 0, 'Memorial Field', '11');
begin
  update public.games set scheduled_at = now() - interval '2 hours' where id = v_game;

  perform pg_temp.seed_as('scorer.hawks@example.test');
  perform public.start_game(v_game);

  -- Top 1st: Bears 1. Bottom 1st: Hawks 1.
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);

  -- 2nd: Bears quiet, Hawks 2.
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);

  -- 3rd: Bears 2. Bottom 3rd through bottom 5th quiet (five halves).
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_flyouts(v_game, 15);

  -- Top 6th: Bears 3. Bottom 6th: double, fly out, then 1-1 on the next batter.
  perform pg_temp.seed_hr(v_game);
  perform pg_temp.seed_flyouts(v_game, 3);
  perform pg_temp.seed_double(v_game);
  perform pg_temp.seed_flyouts(v_game, 1);
  perform public.record_pitch(v_game, 'ball');
  perform public.record_pitch(v_game, 'called_strike');
  perform pg_temp.seed_as(null);
end $$;
