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
-- rest.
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
-- membership tables directly instead of calling create_league (which needs
-- auth.uid()).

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

  -- ---- League, account, ruleset, current season -----------------------------
  insert into public.leagues (id, name, slug, created_by)
  values (v_league, 'MLLB Demo League', 'mllb-demo', v_commish);

  insert into public.league_accounts (league_id) values (v_league);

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
