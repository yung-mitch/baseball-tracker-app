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

-- The demo owner's login (scripts/seed-demo.js sets demo.owner_email).
create function pg_temp.demo_owner() returns text language sql stable as $$
  select coalesce(nullif(current_setting('demo.owner_email', true), ''), 'demo-owner@example.test');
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
    values (p_league, c_first[(v_k * 7) % 40 + 1], c_last[(v_k * 11 + 3 + v_k / 40) % 40 + 1],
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
  v_owner_email text := pg_temp.demo_owner();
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
  perform pg_temp.demo_team(v_league, array[v_prev, v_cur], 7, 'Harbor City Herons','Herons',  'HCH', '#0369A1', '#BAE6FD', 'Harbor City Park',  0.02,  0.06, -0.02);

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

-- ============================================================
-- The game player
-- ============================================================
-- Who is in each game, by team: the player at each fielding position and the pitcher's
-- running pitch count and the runs on the board when he came in.
create temp table demo_state (
  game_id uuid, team_id uuid, pitcher uuid, pitches int, runs_at_entry int, used_bench uuid[], starter uuid,
  primary key (game_id, team_id)
);

create function pg_temp.demo_adv(p_runner uuid, p_from int, p_to int, p_reason text) returns jsonb
language sql immutable as $$
  select case when p_to is null
    then jsonb_build_object('runner_id', p_runner, 'from_base', p_from, 'is_out', true, 'advance_reason', p_reason)
    else jsonb_build_object('runner_id', p_runner, 'from_base', p_from, 'to_base', p_to, 'is_out', false,
                            'advance_reason', p_reason) end;
$$;

-- Where a ball to fielder p_dir lands, p_depth times as far from home plate (0.5, 0.946) as that
-- fielder's spot (the drawing's coordinates, D-68), nudged sideways by p_wiggle (-1 to 1); a ball to
-- a corner (3B, 1B, LF, RF) is only nudged toward the middle, so it stays fair.
create function pg_temp.demo_spot(p_dir int, p_depth numeric, p_wiggle numeric) returns numeric[]
language sql immutable as $$
  select array[round(least(0.98, greatest(0.02, 0.5 + (x - 0.5) * p_depth
                 + case when p_dir in (5, 7) then abs(p_wiggle) when p_dir in (3, 9) then -abs(p_wiggle)
                        else p_wiggle end * 0.05)), 3),
               round(least(0.98, greatest(0.02, 0.946 + (y - 0.946) * p_depth)), 3)]
    from (select (array[0.50, 0.50, 0.66, 0.60, 0.34, 0.40, 0.22, 0.50, 0.78])[p_dir] as x,
                 (array[0.80, 0.93, 0.70, 0.60, 0.70, 0.60, 0.40, 0.28, 0.40])[p_dir] as y) f;
$$;

-- A pitch location: a ball misses the zone, a strike is in it, the rest are around it.
create function pg_temp.demo_zone(p_kind text, p_key text) returns numeric[] language plpgsql immutable as $$
declare
  u double precision := pg_temp.demo_hash(p_key || 'x');
  v double precision := pg_temp.demo_hash(p_key || 'y');
  side double precision := pg_temp.demo_hash(p_key || 's');
begin
  if p_kind = 'ball' then
    -- Off one edge of the zone, somewhere along it.
    return case
      when side < 0.3 then array[round((-0.35 + u * 0.3)::numeric, 3), round((v * 1.2 - 0.1)::numeric, 3)]
      when side < 0.6 then array[round((1.05 + u * 0.3)::numeric, 3), round((v * 1.2 - 0.1)::numeric, 3)]
      when side < 0.8 then array[round((u * 1.2 - 0.1)::numeric, 3), round((1.05 + v * 0.3)::numeric, 3)]
      else array[round((u * 1.2 - 0.1)::numeric, 3), round((-0.35 + v * 0.3)::numeric, 3)] end;
  elsif p_kind = 'strike' then
    return array[round((0.08 + u * 0.84)::numeric, 3), round((0.08 + v * 0.84)::numeric, 3)];
  else
    return array[round((-0.12 + u * 1.24)::numeric, 3), round((-0.12 + v * 1.24)::numeric, 3)];
  end if;
end;
$$;

create function pg_temp.demo_pitch(p_game uuid, p_outcome text, p_key text) returns void language plpgsql as $$
declare
  z numeric[] := pg_temp.demo_zone(case p_outcome when 'ball' then 'ball' when 'called_strike' then 'strike'
                                                  else 'near' end, p_key);
begin
  perform public.record_pitch(p_game, p_outcome, z[1], z[2]);
end;
$$;

-- The pitches before the deciding one: p_balls balls and p_strikes strikes in a shuffled order,
-- with up to two fouls after strike two. Returns how many pitches it threw.
create function pg_temp.demo_count(p_game uuid, p_balls int, p_strikes int, p_key text) returns int
language plpgsql as $$
declare
  v_b int := 0;
  v_s int := 0;
  v_n int := 0;
  v_fouls int := case when p_strikes = 2 then floor(pg_temp.demo_hash(p_key || 'fouls') * 2.4)::int else 0 end;
  v_u double precision;
begin
  while v_b < p_balls or v_s < p_strikes loop
    v_n := v_n + 1;
    v_u := pg_temp.demo_hash(p_key || 'p' || v_n);
    if v_s < p_strikes and (v_b >= p_balls or v_u < 0.55) then
      v_s := v_s + 1;
      perform pg_temp.demo_pitch(p_game,
        case when v_u < 0.2 then 'swinging_strike' when v_u < 0.4 then 'foul' else 'called_strike' end, p_key || v_n);
    else
      v_b := v_b + 1;
      perform pg_temp.demo_pitch(p_game, 'ball', p_key || v_n);
    end if;
  end loop;
  for f in 1..v_fouls loop
    v_n := v_n + 1;
    perform pg_temp.demo_pitch(p_game, 'foul', p_key || 'f' || f);
  end loop;
  return v_n;
end;
$$;

-- One plate appearance for the current batter, chosen from his and the pitcher's skill. Returns
-- the pitches thrown.
create function pg_temp.demo_pa(p_game uuid, p_key text, p_pitcher uuid, p_field double precision)
returns int language plpgsql as $$
declare
  v_half    public.half_innings := public._current_half(p_game);
  v_bases   uuid[] := public._runners(p_game);
  v_outs    int := public._outs(v_half.id);
  v_batter  uuid := (select b.player_id from public._current_batter(p_game) b);
  v_bat     double precision := coalesce((select p.bat from demo_players p where p.player_id = v_batter), -0.2);
  v_arm     double precision := coalesce((select p.arm from demo_players p where p.player_id = p_pitcher), -0.2);
  e         double precision;
  w         double precision[];
  c_kinds   constant text[] := array['K','BB','HBP','1B','2B','3B','HR','E','G','F','P'];
  v_kind    text;
  v_u       double precision := pg_temp.demo_hash(p_key || 'outcome');
  v_acc     double precision := 0;
  v_tot     double precision;
  v_balls   int := floor(pg_temp.demo_hash(p_key || 'balls') * 4)::int;
  v_strikes int := floor(pg_temp.demo_hash(p_key || 'strikes') * 3)::int;
  v_n       int;
  v_dir     int;
  v_adv     jsonb := '[]'::jsonb;
  v_fld     jsonb := null;
  v_runs    int := 0;
  v_rbi     int;
  v_result  text;
  v_type    text;
  v_depth   numeric := 1;
  v_spot    numeric[];
  v_z       numeric[];
  v_to      int;
  v_dig     text;
  b         int;
begin
  e := greatest(-0.4, least(0.4, (v_bat - v_arm) * 0.6));
  w := array[0.20 * (1 - e), 0.085 * (1 + 0.5 * e), 0.012, 0.158 * (1 + e), 0.052 * (1 + 1.5 * e),
             0.012 * (1 + e), greatest(0.002, 0.012 * (1 + 2 * e)), greatest(0.01, 0.05 * (1 - 2 * p_field)),
             0.21, 0.13, 0.04];
  select sum(x) into v_tot from unnest(w) as x;
  for i in 1..array_length(w, 1) loop
    v_acc := v_acc + w[i] / v_tot;
    if v_u < v_acc or i = array_length(w, 1) then v_kind := c_kinds[i]; exit; end if;
  end loop;

  if v_kind = 'K' then
    v_n := pg_temp.demo_count(p_game, v_balls, 2, p_key);
    perform pg_temp.demo_pitch(p_game, case when pg_temp.demo_hash(p_key || 'look') < 0.3 then 'called_strike'
                                            else 'swinging_strike' end, p_key || 'last');
    return v_n + 1;
  elsif v_kind = 'BB' then
    v_n := pg_temp.demo_count(p_game, 3, v_strikes, p_key);
    perform pg_temp.demo_pitch(p_game, 'ball', p_key || 'last');
    return v_n + 1;
  elsif v_kind = 'HBP' then
    v_n := pg_temp.demo_count(p_game, least(v_balls, 3), v_strikes, p_key);
    v_z := pg_temp.demo_zone('ball', p_key || 'last');
    perform public.record_free_base(p_game, 'hbp', v_z[1], v_z[2]);
    return v_n + 1;
  end if;

  -- In play. A ground ball with a runner on first and fewer than two out is sometimes two.
  if v_kind = 'G' and v_bases[1] is not null and v_outs < 2 and pg_temp.demo_hash(p_key || 'dp') < 0.35 then
    v_kind := 'DP';
  end if;
  v_n := pg_temp.demo_count(p_game, least(v_balls, 3), v_strikes, p_key);
  v_u := pg_temp.demo_hash(p_key || 'dir');

  if v_kind in ('1B', '2B', '3B', 'HR') then
    v_dir := case v_kind when '1B' then (array[7, 8, 9, 6, 4, 8, 7, 9, 5, 3])[1 + floor(v_u * 10)::int]
                         when 'HR' then (array[7, 8, 9, 7, 8])[1 + floor(v_u * 5)::int]
                         else (array[7, 8, 9, 7, 9])[1 + floor(v_u * 5)::int] end;
    for b in reverse 3..1 loop
      if v_bases[b] is not null then
        v_to := case v_kind
          when '1B' then case when b >= 2 then 4
                              when v_bases[3] is null and pg_temp.demo_hash(p_key || 'xb') < 0.3 then 3 else 2 end
          when '2B' then case when b >= 2 then 4 when pg_temp.demo_hash(p_key || 'xb') < 0.4 then 4 else 3 end
          else 4 end;
        v_adv := v_adv || pg_temp.demo_adv(v_bases[b], b, v_to, 'hit');
        if v_to = 4 then v_runs := v_runs + 1; end if;
      end if;
    end loop;
    v_to := case v_kind when '1B' then 1 when '2B' then 2 when '3B' then 3 else 4 end;
    v_adv := v_adv || pg_temp.demo_adv(v_batter, 0, v_to, 'hit');
    if v_to = 4 then v_runs := v_runs + 1; end if;
    v_rbi := v_runs;
    v_result := case v_kind when '1B' then 'single' when '2B' then 'double' when '3B' then 'triple' else 'home_run' end;
    v_type := case when v_kind = '1B' and v_dir <= 6 then 'ground'
                   when v_kind = 'HR' then 'fly'
                   when pg_temp.demo_hash(p_key || 'traj') < 0.6 then 'line' else 'fly' end;
    v_depth := case v_kind when '1B' then case when v_dir <= 6 then 1.1 else 0.95 end
                           when '2B' then 1.3 when '3B' then 1.4 else 1.75 end;

  elsif v_kind = 'DP' then
    v_dig := (array['643', '463', '543', '163'])[1 + floor(v_u * 4)::int];
    v_dir := substr(v_dig, 1, 1)::int;
    v_adv := v_adv || pg_temp.demo_adv(v_bases[1], 1, null, 'forced')
                   || pg_temp.demo_adv(v_batter, 0, null, 'forced');
    v_result := 'double_play';
    v_type := 'ground';
    v_rbi := 0;
    v_fld := jsonb_build_array(
      jsonb_build_object('position', substr(v_dig, 1, 1)::int, 'credit', 'assist'),
      jsonb_build_object('position', substr(v_dig, 2, 1)::int, 'credit', 'putout'),
      jsonb_build_object('position', substr(v_dig, 2, 1)::int, 'credit', 'assist'),
      jsonb_build_object('position', substr(v_dig, 3, 1)::int, 'credit', 'putout'));
    v_depth := 0.9;

  elsif v_kind in ('G', 'F', 'P') then
    v_dig := case v_kind
      when 'G' then (array['63', '43', '53', '3', '13', '63', '43', '31'])[1 + floor(v_u * 8)::int]
      when 'F' then (array['7', '8', '9', '8', '7', '9'])[1 + floor(v_u * 6)::int]
      else (array['2', '3', '4', '5', '6', '1'])[1 + floor(v_u * 6)::int] end;
    v_dir := substr(v_dig, 1, 1)::int;
    v_adv := v_adv || pg_temp.demo_adv(v_batter, 0, null, case when v_kind = 'G' then 'forced' else 'tag_up' end);
    if v_kind = 'G' and v_outs < 2 then
      for b in reverse 3..1 loop
        if v_bases[b] is not null then
          v_adv := v_adv || pg_temp.demo_adv(v_bases[b], b, b + 1, 'forced');
          if b = 3 then v_runs := v_runs + 1; end if;
        end if;
      end loop;
    end if;
    v_rbi := v_runs;
    v_result := case v_kind when 'G' then 'groundout' when 'F' then 'flyout' else 'popout' end;
    v_type := case v_kind when 'G' then 'ground' when 'F' then 'fly' else 'popup' end;
    v_fld := (select coalesce(jsonb_agg(jsonb_build_object(
                'position', substr(v_dig, i, 1)::int,
                'credit', case when i = length(v_dig) then 'putout' else 'assist' end) order by i), '[]'::jsonb)
                from generate_series(1, length(v_dig)) as i);
    v_depth := case v_kind when 'G' then 0.8 when 'F' then 1.05 else 0.6 end;

  else  -- 'E'
    v_dir := (array[6, 5, 4, 3, 6, 7, 9, 1])[1 + floor(v_u * 8)::int];
    for b in reverse 3..1 loop
      if v_bases[b] is not null then
        v_adv := v_adv || pg_temp.demo_adv(v_bases[b], b, b + 1, 'error');
      end if;
    end loop;
    v_adv := v_adv || pg_temp.demo_adv(v_batter, 0, 1, 'error');
    v_rbi := 0;
    v_result := 'reached_on_error';
    v_type := case when v_dir <= 6 then 'ground' else 'fly' end;
    v_fld := jsonb_build_array(jsonb_build_object('position', v_dir, 'credit', 'error', 'error_type', 'fielding'));
    v_depth := case when v_dir <= 6 then 0.85 else 1 end;
  end if;

  v_spot := pg_temp.demo_spot(v_dir, v_depth, (pg_temp.demo_hash(p_key || 'wig') * 2 - 1)::numeric);
  v_z := pg_temp.demo_zone('strike', p_key || 'last');
  perform public.record_ball_in_play(p_game_id := p_game, p_result := v_result, p_batted_ball_type := v_type,
    p_zone_x := v_z[1], p_zone_y := v_z[2], p_landing_x := v_spot[1], p_landing_y := v_spot[2],
    p_advances := v_adv, p_rbi := v_rbi, p_fielding := v_fld);
  return v_n + 1;
end;
$$;

-- Runs the home and away teams have scored (from the live plays: cheaper than v_game_totals,
-- which this asks once per plate appearance).
create function pg_temp.demo_score(p_game uuid, out home int, out away int) language sql as $$
  select coalesce(sum(pl.runs_scored) filter (where h.batting_team_id = g.home_team_id), 0)::int,
         coalesce(sum(pl.runs_scored) filter (where h.batting_team_id = g.away_team_id), 0)::int
    from public.games g
    left join public.plays pl on pl.game_id = g.id
    left join public.game_events e on e.id = pl.event_id and e.undone_at is null
    left join public.half_innings h on h.id = e.half_inning_id
   where g.id = p_game;
$$;

-- A team's lineup for its k-th game of the season: jerseys 2 to 9 in the field, the most rested
-- rotation arm (jersey 1, 10, 11) the rest rules allow on the mound, and every fourth game the DH
-- (jersey 12) plays an outfield spot. Batting order: best hitters third and fourth. Returns false
-- when no rotation arm is rested (the game then starts with a rest override, as a real one would).
create function pg_temp.demo_lineup(p_game uuid, p_team uuid, p_k int) returns boolean language plpgsql as $$
declare
  v_starter uuid;
  v_rested  boolean;
  v_date    date := (select (g.scheduled_at at time zone 'America/Chicago')::date from public.games g where g.id = p_game);
  v_sit     int := case when p_k % 4 = 3 then 7 + p_k % 3 else null end;
  c_slot    constant int[] := array[3, 4, 2, 5, 1, 6, 7, 8, 9];
begin
  select p.player_id, (r.eligible_on is null or r.eligible_on <= v_date) into v_starter, v_rested
    from demo_players p
    left join public.game_pitcher_rest(p_game) r on r.player_id = p.player_id
   where p.team_id = p_team and p.jersey in (1, 10, 11)
   order by (r.eligible_on is null or r.eligible_on <= v_date) desc,
            (select max(d.day) from public.pitching_appearances pa join demo_games d on d.game_id = pa.game_id
              where pa.pitcher_id = p.player_id) asc nulls first,
            p.jersey
   limit 1;
  insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
  select p_game, p_team, c_slot[row_number() over (order by x.bat desc, x.jersey)], x.player_id, x.position
    from (select p.player_id, p.bat, p.jersey,
                 case when p.jersey = 12 then (select q.position from demo_players q where q.team_id = p_team and q.jersey = v_sit)
                      else p.position end as position
            from demo_players p
           where p.team_id = p_team
             and (p.jersey between 2 and 9 and p.jersey is distinct from v_sit
                  or p.player_id = v_starter
                  or (p.jersey = 12 and v_sit is not null))) x;
  update public.lineup_slots set fielding_position = 'P' where game_id = p_game and player_id = v_starter;
  insert into demo_state values (p_game, p_team, v_starter, 0, 0, array[]::uuid[], v_starter);
  return v_rested;
end;
$$;

-- Brings in a reliever when the starter reaches 75 pitches, a reliever 50, or the pitcher has given
-- up five runs. The candidates are the bench rotation arms, then the DH, never one already in the
-- game. One the rest rules refuse is skipped; if none is rested and the pitcher is near the day's
-- limit (which the database enforces), the change goes in with a rest override, as a short-handed
-- team would do.
create function pg_temp.demo_bullpen(p_game uuid, p_team uuid, p_runs_against int, p_key text)
returns void language plpgsql as $$
declare
  st demo_state;
  c  record;
  v_limit int;
begin
  select * into st from demo_state where game_id = p_game and team_id = p_team;
  v_limit := case when st.pitcher = st.starter then 75 else 50 end;
  if st.pitches < v_limit and p_runs_against - st.runs_at_entry < 5 then return; end if;
  for pass in 1..2 loop
    exit when pass = 2 and st.pitches < 70;
    for c in
      select p.player_id from demo_players p
       where p.team_id = p_team and p.jersey in (1, 10, 11, 12) and p.player_id <> st.pitcher
         and not exists (select 1 from public.lineup_slots l where l.game_id = p_game and l.player_id = p.player_id)
         and not exists (select 1 from public.substitutions su where su.game_id = p_game and su.player_in_id = p.player_id)
       order by case when p.jersey = 12 then 1 else 0 end, pg_temp.demo_hash(p_key || p.jersey)
    loop
      begin
        -- Only league staff may override a pitcher's rest: the owner makes that call.
        if pass = 2 then perform pg_temp.demo_as(pg_temp.demo_owner()); end if;
        perform public.substitute(p_game_id := p_game, p_team_id := p_team, p_player_out := st.pitcher,
                                  p_player_in := c.player_id, p_sub_type := 'pitching_change', p_new_position := 'P',
                                  p_rest_override_reason := case when pass = 2 then 'Short-handed bullpen' end);
        update demo_state set pitcher = c.player_id, pitches = 0, runs_at_entry = p_runs_against
         where game_id = p_game and team_id = p_team;
        perform pg_temp.demo_as('demo-scorer@example.test');
        return;
      exception when others then
        perform pg_temp.demo_as('demo-scorer@example.test');  -- not rested, or not allowed: try the next one
      end;
    end loop;
  end loop;
end;
$$;

-- Plays a game from its lineups to the end (or, with p_stop_inning, until that inning's top
-- half has a runner on, leaving it in progress). p_k is the teams' game numbers this season.
create function pg_temp.demo_play_game(p_n int, p_home_k int, p_away_k int, p_stop_inning int default null)
returns void language plpgsql as $$
declare
  g       demo_games;
  v_half  public.half_innings;
  v_last  uuid;
  v_pas   int := 0;
  v_pa_no int := 0;
  v_key   text;
  v_fteam uuid;
  v_st    demo_state;
  v_field double precision;
  v_score record;
  v_runs_against int;
  v_bases uuid[];
  v_outs  int;
  v_ph    boolean;
  v_slot  record;
  v_pitches int;
  v_rested boolean;
begin
  select * into g from demo_games where n = p_n;
  v_rested := pg_temp.demo_lineup(g.game_id, g.home, p_home_k);
  v_rested := pg_temp.demo_lineup(g.game_id, g.away, p_away_k) and v_rested;
  -- A rest override is the owner's call; the scorer starts every other game.
  perform pg_temp.demo_as(case when v_rested then 'demo-scorer@example.test' else pg_temp.demo_owner() end);
  perform public.start_game(g.game_id, case when v_rested then null else 'Short-handed: no rested starter' end);
  perform pg_temp.demo_as('demo-scorer@example.test');

  loop
    v_half := public._current_half(g.game_id);
    select * into v_score from pg_temp.demo_score(g.game_id);
    if v_half.id is distinct from v_last then
      -- A new half: is the game over?
      if v_half.inning_number >= 6 and v_half.half = 'bottom' and v_score.home > v_score.away then exit; end if;
      if v_half.inning_number >= 7 and v_half.half = 'top' and v_score.home <> v_score.away then exit; end if;
      if v_half.inning_number >= 10 then exit; end if;  -- a tie after nine
      v_last := v_half.id;
      v_pas := 0;
    end if;
    if v_half.half = 'bottom' and v_half.inning_number >= 6 and v_score.home > v_score.away then exit; end if;  -- walk-off
    if p_stop_inning is not null and v_half.inning_number = p_stop_inning and v_half.half = 'top'
       and array_length(array_remove(public._runners(g.game_id), null), 1) > 0 then
      perform pg_temp.demo_as(null);
      return;
    end if;
    v_pas := v_pas + 1;
    if v_pas > 20 then
      raise exception 'demo game %: inning % % never ended', p_n, v_half.inning_number, v_half.half;
    end if;
    v_pa_no := v_pa_no + 1;
    v_key := 'g' || p_n || 'pa' || v_pa_no;
    v_fteam := v_half.fielding_team_id;
    v_runs_against := case when v_fteam = g.home then v_score.away else v_score.home end;

    begin
      perform pg_temp.demo_bullpen(g.game_id, v_fteam, v_runs_against, v_key);

      -- A pinch hitter, about one game in three: the DH bats for the 7th to 9th hitter in the 5th.
      v_ph := v_half.inning_number = 5
              and pg_temp.demo_hash('ph' || p_n || (select t.idx from demo_teams t where t.team_id = v_half.batting_team_id)) < 0.35;
      if v_ph then
        select l.player_id, l.fielding_position, p12.player_id as dh into v_slot
          from public._current_batter(g.game_id) b
          join public.lineup_slots l on l.game_id = g.game_id and l.player_id = b.player_id
          join demo_players p12 on p12.team_id = v_half.batting_team_id and p12.jersey = 12
         where b.batting_order >= 7 and l.fielding_position not in ('P')
           and not exists (select 1 from public.lineup_slots x where x.game_id = g.game_id and x.player_id = p12.player_id)
           and not exists (select 1 from public.substitutions s where s.game_id = g.game_id and s.player_in_id = p12.player_id);
        if found then
          perform public.substitute(p_game_id := g.game_id, p_team_id := v_half.batting_team_id,
                                    p_player_out := v_slot.player_id, p_player_in := v_slot.dh,
                                    p_sub_type := 'pinch_hit', p_new_position := v_slot.fielding_position);
        end if;
      end if;

      -- A steal attempt: a runner on first, second open, fewer than two out.
      v_bases := public._runners(g.game_id);
      v_outs := public._outs(v_half.id);
      if v_bases[1] is not null and v_bases[2] is null and v_outs < 2
         and pg_temp.demo_hash(v_key || 'steal')
             < 0.10 + 0.08 * coalesce((select p.speed from demo_players p where p.player_id = v_bases[1]), 0) then
        if pg_temp.demo_hash(v_key || 'caught') < 0.25 then
          perform public.record_runner_event(p_game_id := g.game_id, p_kind := 'caught_stealing',
            p_advances := jsonb_build_array(pg_temp.demo_adv(v_bases[1], 1, null, 'caught_stealing')),
            p_fielding := jsonb_build_array(jsonb_build_object('position', 2, 'credit', 'assist'),
                                            jsonb_build_object('position', 6, 'credit', 'putout')));
          continue;  -- the same batter is still up (the out may have ended the half)
        else
          perform public.record_runner_event(p_game_id := g.game_id, p_kind := 'stolen_base',
            p_advances := jsonb_build_array(pg_temp.demo_adv(v_bases[1], 1, 2, 'stolen_base')));
        end if;
      end if;

      select * into v_st from demo_state where game_id = g.game_id and team_id = v_fteam;
      select t.field into v_field from demo_teams t where t.team_id = v_fteam;
      v_pitches := pg_temp.demo_pa(g.game_id, v_key, v_st.pitcher, v_field);
      update demo_state set pitches = pitches + v_pitches where game_id = g.game_id and team_id = v_fteam;
    exception when others then
      raise exception 'demo game %, inning % %, %: %', p_n, v_half.inning_number, v_half.half, v_key, sqlerrm;
    end;
  end loop;

  perform public.end_game(g.game_id);
  perform pg_temp.demo_as(null);
end;
$$;

-- Plays every final game in date order (2025 first), counting each team's games for the rotation.
do $$
declare
  g  demo_games;
  k  jsonb := '{}'::jsonb;
  hk int;
  ak int;
  played int := 0;
begin
  for g in select * from demo_games where state = 'final' order by day, n loop
    hk := coalesce((k ->> (g.season_id::text || g.home))::int, 0);
    ak := coalesce((k ->> (g.season_id::text || g.away))::int, 0);
    begin
      perform pg_temp.demo_play_game(g.n, hk, ak);
    exception when others then
      -- Name the game and its starters' recent outings, so a rest refusal can be traced.
      raise exception 'demo game % (day %): % | %', g.n, g.day, sqlerrm, (
        select string_agg(format('%s #%s: %s', t.name, p.jersey,
                 (select string_agg(format('day %s, %s pitches', d.day,
                           (select count(*) from public.v_pitch_pitcher vp where vp.game_id = d.game_id and vp.pitcher_id = p.player_id)),
                         ', ' order by d.day)
                    from public.pitching_appearances pa join demo_games d on d.game_id = pa.game_id
                   where pa.pitcher_id = p.player_id)), ' ; ')
          from demo_players p join demo_teams t on t.team_id = p.team_id
         where p.player_id::text = substring(sqlerrm from 'pitcher ([0-9a-f-]{36})'));
    end;
    k := k || jsonb_build_object(g.season_id::text || g.home, hk + 1, g.season_id::text || g.away, ak + 1);
    -- The seed is one transaction, so autovacuum cannot see its rows. Without fresh statistics
    -- the planner takes the scorebook tables for empty and scans them whole (D-164).
    played := played + 1;
    if played in (1, 4) or played % 12 = 0 then
      analyze public.game_events, public.half_innings, public.plate_appearances, public.pitches,
              public.plays, public.runner_advances, public.fielding_credits, public.substitutions,
              public.pitching_appearances, public.lineup_slots, public.games;
    end if;
  end loop;
end $$;

-- ============================================================
-- Today's games, the archive and the personal touches
-- ============================================================
do $$
declare
  v_owner  text := pg_temp.demo_owner();
  v_league uuid := (select l.id from public.leagues l where l.name = 'Metro Youth Baseball 12U' and l.deleted_at is null);
  v_prev   uuid := (select s.id from public.seasons s where s.league_id = v_league and not s.is_current);
  v_cur    uuid := (select s.id from public.seasons s where s.league_id = v_league and s.is_current);
  v_best   uuid;
  g        demo_games;
  hk       int;
  ak       int;
begin
  -- The live game: under way, top of the 4th with a runner on.
  select * into g from demo_games where state = 'live';
  select count(*) into hk from demo_games d where d.season_id = g.season_id and d.state = 'final' and g.home in (d.home, d.away);
  select count(*) into ak from demo_games d where d.season_id = g.season_id and d.state = 'final' and g.away in (d.home, d.away);
  perform pg_temp.demo_play_game(g.n, hk, ak, 4);

  -- Postponed and cancelled, as the owner moves them on the game page.
  perform pg_temp.demo_as(v_owner);
  update public.games set status = 'postponed' where id = (select d.game_id from demo_games d where d.state = 'postponed');
  update public.games set status = 'cancelled' where id = (select d.game_id from demo_games d where d.state = 'cancelled');
  perform public.archive_season(v_prev, true);
  perform pg_temp.demo_as(null);

  -- The scorer and viewer follow the 2026 leaders.
  select st.team_id into v_best from public.v_standings st join demo_teams t on t.team_id = st.team_id
   where st.season_id = v_cur order by st.rank, st.w desc, t.idx limit 1;
  perform pg_temp.demo_as('demo-scorer@example.test');
  perform public.set_my_team(v_league, v_best);
  perform pg_temp.demo_as('demo-viewer@example.test');
  perform public.set_my_team(v_league, v_best);
  perform pg_temp.demo_as(null);

  -- The owner watches the three best 2026 starters by ERA (at least 15 innings).
  insert into public.pitcher_watchlist (user_id, league_id, player_id)
  select u.id, v_league, sp.player_id
    from public.v_season_pitching sp
    cross join (select id from auth.users where lower(email) = lower(v_owner)) u
   where sp.season_id = v_cur and sp.outs_recorded >= 45
   order by sp.era, sp.outs_recorded desc, (select p.last_name || p.first_name from public.players p where p.id = sp.player_id)
   limit 3;

  -- Each team's saved default lineup: jerseys 1 to 9 at their positions (written directly; the
  -- seed has no auth.uid() for save_default_lineup).
  insert into public.team_default_lineups (team_id, league_id, slots)
  select p.team_id, v_league,
         jsonb_agg(jsonb_build_object('player_id', p.player_id, 'fielding_position', p.position) order by p.jersey)
    from demo_players p
   where p.jersey between 1 and 9
   group by p.team_id;
end $$;

commit;
