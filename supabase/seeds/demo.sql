-- Demo seed (D-162): a full league for showing off the app. LOCAL ONLY, never production.
--
-- Loaded by `npm run seed:demo` after `npx supabase db reset`; it is not in config.toml's
-- sql_paths, so a reset and CI never load it. scripts/seed-demo.js sets demo.owner_email first.
--
-- Builds "Metro Youth Baseball 12U" (six-inning games, America/Chicago):
--   8 rostered teams of 12 players, the archived 2025 Season (a single round robin, 28 finals)
--   and the current 2026 Season (a double round robin, 56 games: rounds 1-10 final, round 11
--   today with a live, a postponed, a cancelled and a scheduled game, rounds 12-14 ahead).
-- Every game is scored through the real RPCs as the demo scorer. No random(): every choice
-- comes from pg_temp.demo_hash, so every load gives the same data (D-79). Dates are relative
-- to the day it is loaded.
--
-- Logins (password devtest123, local accounts only):
--   current_setting('demo.owner_email')   original owner (default demo-owner@example.test)
--   demo-scorer@example.test              scorer (my team: the strongest team)
--   demo-viewer@example.test              viewer (my team: the strongest team)

begin;

-- A number in [0, 1) from a key: the seed's only source of variety.
create function pg_temp.demo_hash(p_key text) returns double precision language sql immutable as $$
  select ('x' || substr(md5(p_key), 1, 8))::bit(32)::bigint / 4294967296.0;
$$;

-- A confirmed email/password login; an address that already has a local account is reused.
create function pg_temp.demo_user(p_email text, p_display_name text) returns uuid language plpgsql as $$
declare
  uid uuid;
begin
  select u.id into uid from auth.users u where lower(u.email) = lower(p_email);
  if uid is not null then
    return uid;
  end if;
  uid := gen_random_uuid();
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
    now(), now(), '', '', '', ''
  );
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text, 'email',
          jsonb_build_object('sub', uid::text, 'email', p_email, 'email_verified', true), now(), now(), now());
  return uid;
end;
$$;

-- Acts as a login (null: as postgres, with no auth.uid()).
create function pg_temp.demo_as(p_email text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    coalesce((select jsonb_build_object('sub', u.id, 'role', 'authenticated')::text
                from auth.users u where lower(u.email) = lower(p_email)), ''), false);
end;
$$;

-- What the generator knows about each team and player.
create temp table demo_teams (
  idx int primary key, team_id uuid not null, name text not null, venue text not null,
  hit double precision not null, pitch double precision not null, field double precision not null
);
create temp table demo_players (
  player_id uuid primary key, team_id uuid not null, jersey int not null, position text not null,
  bat double precision not null,   -- -0.5 (weak) to 0.5 (strong) at the plate
  arm double precision not null,   -- the same on the mound (pitchers only matter)
  speed double precision not null  -- 0 to 1, for steals
);
create temp table demo_games (
  n int primary key, season_id uuid not null, game_id uuid not null,
  home uuid not null, away uuid not null, day int not null, state text not null
);

-- A team of 12 with its two seasons' rosters. Jerseys 1, 10 and 11 are the rotation.
create function pg_temp.demo_team(p_league uuid, p_seasons uuid[], p_idx int, p_name text, p_short text,
                                  p_abbr text, p_primary text, p_secondary text, p_venue text,
                                  p_hit double precision, p_pitch double precision, p_field double precision)
returns uuid language plpgsql as $$
declare
  c_first constant text[] := array[
    'Mateo','Owen','Caleb','Isaac','Wyatt','Julian','Hudson','Nolan','Ezra','Miles',
    'Asher','Grayson','Jaxon','Leo','Carter','Eli','Roman','Silas','Declan','Rowan',
    'Gavin','Kai','Brooks','Tucker','Reid','Cole','Bennett','Emmett','Finn','Jude',
    'Avery','Quinn','Riley','Parker','Rory','Dante','Marcus','Andre','Tomas','Niko'];
  c_last constant text[] := array[
    'Alvarez','Brennan','Castillo','Delgado','Ellison','Fairbanks','Gallagher','Hollis','Iverson','Jennings',
    'Kowalski','Lindqvist','Montoya','Navarro','Okafor','Pruitt','Quintero','Ramsey','Salazar','Thornton',
    'Underwood','Vasquez','Whitaker','Yamada','Zimmer','Abernathy','Barlow','Cortez','Dunleavy','Espinoza',
    'Fitzgerald','Greer','Hargrove','Ingram','Jovanovic','Kendrick','Lockhart','Maddox','Novak','Ortega'];
  c_pos constant text[] := array['P','C','1B','2B','3B','SS','LF','CF','RF','P','P','DH'];
  v_team   uuid;
  v_player uuid;
  v_k      int;
  v_bat    double precision;
  v_arm    double precision;
  s        uuid;
begin
  insert into public.teams (league_id, name, short_name, abbreviation, primary_color, secondary_color)
  values (p_league, p_name, p_short, p_abbr, p_primary, p_secondary)
  returning id into v_team;
  insert into demo_teams values (p_idx, v_team, p_name, p_venue, p_hit, p_pitch, p_field);
  for j in 1..12 loop
    v_k := p_idx * 12 + j - 1;
    insert into public.players (league_id, first_name, last_name, bats, throws)
    values (p_league, c_first[(v_k * 7) % 40 + 1], c_last[(v_k * 11 + 3) % 40 + 1],
            case when pg_temp.demo_hash('bats' || v_k) < 0.25 then 'L'
                 when pg_temp.demo_hash('bats' || v_k) < 0.30 then 'S' else 'R' end,
            case when pg_temp.demo_hash('throws' || v_k) < 0.2 then 'L' else 'R' end)
    returning id into v_player;
    foreach s in array p_seasons loop
      insert into public.roster_entries (team_id, season_id, player_id, jersey_number, primary_position)
      values (v_team, s, v_player, j::text, c_pos[j]);
    end loop;
    -- Starters bat better than the bench; the team's profile shifts everyone.
    v_bat := p_hit + (pg_temp.demo_hash('bat' || v_k) - 0.5) * 0.5 - case when j >= 10 then 0.15 else 0 end;
    v_arm := p_pitch + (pg_temp.demo_hash('arm' || v_k) - 0.5) * 0.4 + case when j = 1 then 0.1 else 0 end;
    insert into demo_players values (v_player, v_team, j, c_pos[j],
      greatest(-0.5, least(0.5, v_bat)), greatest(-0.5, least(0.5, v_arm)), pg_temp.demo_hash('speed' || v_k));
  end loop;
  return v_team;
end;
$$;

-- A game at 18:00 league time, p_day days from today, created as the scorer.
create function pg_temp.demo_game(p_n int, p_season uuid, p_home int, p_away int, p_day int, p_state text)
returns uuid language plpgsql as $$
declare
  v_home demo_teams;
  v_away demo_teams;
  v_game uuid;
begin
  select * into v_home from demo_teams where idx = p_home;
  select * into v_away from demo_teams where idx = p_away;
  perform pg_temp.demo_as('demo-scorer@example.test');
  v_game := public.create_adhoc_game(p_season, v_home.team_id, null, v_away.team_id, null, v_home.venue);
  perform pg_temp.demo_as(null);
  update public.games
     set scheduled_at = ((now() at time zone 'America/Chicago')::date + p_day + make_time(18, 0, 0))
                        at time zone 'America/Chicago'
   where id = v_game;
  insert into demo_games values (p_n, p_season, v_game, v_home.team_id, v_away.team_id, p_day, p_state);
  return v_game;
end;
$$;

-- ============================================================
-- People, league, teams and the schedule
-- ============================================================
do $$
declare
  v_owner_email text := coalesce(nullif(current_setting('demo.owner_email', true), ''), 'demo-owner@example.test');
  v_scorer uuid;
  v_viewer uuid;
  v_league uuid;
  v_cur    uuid;
  v_prev   uuid;
  v_today  date := (now() at time zone 'America/Chicago')::date;
  v_order  int[];
  v_n      int := 0;
  v_round  int;
  a        int;
  b        int;
  v_state  text;
begin
  if exists (select 1 from public.leagues l where l.name = 'Metro Youth Baseball 12U' and l.deleted_at is null) then
    raise exception 'The demo league is already loaded. Run `npx supabase db reset` first.';
  end if;

  perform pg_temp.demo_user(v_owner_email, 'Demo Owner');
  v_scorer := pg_temp.demo_user('demo-scorer@example.test', 'Demo Scorer');
  v_viewer := pg_temp.demo_user('demo-viewer@example.test', 'Demo Viewer');

  perform pg_temp.demo_as(v_owner_email);
  v_league := public.create_league('Metro Youth Baseball 12U', 'America/Chicago');
  perform public.set_league_role(v_league, v_scorer, 'scorer');
  perform public.set_league_role(v_league, v_viewer, 'viewer');
  perform pg_temp.demo_as(null);

  -- 12U rules: six innings, 85 pitches a day, Little League style rest days.
  update public.rulesets
     set regulation_innings = 6,
         max_pitches_per_outing = 85,
         pitch_count_rest_rules = '[{"min_pitches":66,"rest_days":4},{"min_pitches":51,"rest_days":3},
                                    {"min_pitches":36,"rest_days":2},{"min_pitches":21,"rest_days":1}]'::jsonb
   where id = (select l.ruleset_id from public.leagues l where l.id = v_league);

  select s.id into v_cur from public.seasons s where s.league_id = v_league and s.is_current;
  update public.seasons
     set name = '2026 Season', starts_on = v_today - 36, ends_on = v_today + 14
   where id = v_cur;
  insert into public.seasons (league_id, name, is_current, starts_on, ends_on)
  values (v_league, '2025 Season', false, v_today - 365, v_today - 330)
  returning id into v_prev;

  perform pg_temp.demo_team(v_league, array[v_prev, v_cur], 0, 'Northside Thunder', 'Thunder', 'NST', '#1E3A8A', '#FACC15', 'Northside Park',  0.12,  0.08,  0.05);
  perform pg_temp.demo_team(v_league, array[v_prev, v_cur], 1, 'Riverbend Otters',  'Otters',  'RBO', '#0F766E', '#F1F5F9', 'Riverbend Field', 0.05, -0.06,  0.00);
  perform pg_temp.demo_team(v_league, array[v_prev, v_cur], 2, 'Lakeview Lynx',     'Lynx',    'LVL', '#6D28D9', '#E9D5FF', 'Lakeview Diamond',-0.08,  0.10,  0.04);
  perform pg_temp.demo_team(v_league, array[v_prev, v_cur], 3, 'Cedar Ridge Comets','Comets',  'CRC', '#B91C1C', '#FDE68A', 'Cedar Ridge Park', 0.10, -0.02, -0.03);
  perform pg_temp.demo_team(v_league, array[v_prev, v_cur], 4, 'Southgate Stingers','Stingers','SGS', '#CA8A04', '#111827', 'Southgate Field', -0.12,  0.04,  0.02);
  perform pg_temp.demo_team(v_league, array[v_prev, v_cur], 5, 'Westwood Wolves',   'Wolves',  'WWW', '#374151', '#D1D5DB', 'Westwood Park',    0.00, -0.10, -0.05);
  perform pg_temp.demo_team(v_league, array[v_prev, v_cur], 6, 'Maple Grove Mustangs','Mustangs','MGM','#9A3412', '#FED7AA', 'Maple Grove Field', 0.06,  0.00,  0.03);
  perform pg_temp.demo_team(v_league, array[v_prev, v_cur], 7, 'Harbor City Herons','Herons',  'HCH', '#0369A1', '#BAE6FD', 'Harbor City Park', -0.04,  0.06, -0.02);

  -- Round robins by the circle method: team 0 stays put, the others rotate.
  -- 2025: rounds 0-6, four days apart, ending 336 days ago. 2026: rounds 0-13, home and away
  -- swapped in the second half, three or four days apart, round 10 today.
  for v_season_pass in 0..1 loop
    v_order := array[0, 1, 2, 3, 4, 5, 6, 7];
    for r in 0..(case when v_season_pass = 0 then 6 else 13 end) loop
      if r = 7 then v_order := array[0, 1, 2, 3, 4, 5, 6, 7]; end if;
      v_round := r % 7;
      for i in 0..3 loop
        a := v_order[i + 1];
        b := v_order[8 - i];
        if (v_round + i) % 2 = 1 then a := v_order[8 - i]; b := v_order[i + 1]; end if;
        if r >= 7 then a := a + b; b := a - b; a := a - b; end if;  -- swap: the return game
        v_n := v_n + 1;
        if v_season_pass = 0 then
          perform pg_temp.demo_game(v_n, v_prev, a, b, -360 + r * 4, 'final');
        else
          v_state := case
            when r < 10 then 'final'
            when r = 10 then (array['live', 'postponed', 'cancelled', 'scheduled'])[i + 1]
            else 'scheduled' end;
          perform pg_temp.demo_game(v_n, v_cur, a, b, floor((r - 10) * 3.5)::int, v_state);
        end if;
      end loop;
      v_order := array[v_order[1], v_order[8]] || v_order[2:7];
    end loop;
  end loop;
end $$;

commit;
