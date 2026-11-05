-- Local development seed: runs on `npx supabase db reset` (never in production).
--
-- A fixed script (simple leagues v2, Task 6; D-79, D-96): every reset builds
-- the same data, with no random(). Dates are relative to the day of the
-- reset. Games are scored through the real RPCs, as the scorer persona (the
-- request.jwt.claims are set; the script itself runs as postgres).
--
--   Riverside Rec 10U (original owner: owner@). One rostered team, the
--     Riverside Rockets (11 players), and four name-only opponents:
--       Cedar Park Cubs     final 9 days ago: Rockets 5, Cubs 1. Cubs
--                           slots 1 and 7 are named (Lefty Lopez #7 and Sam
--                           Cho #12, light-roster players) after their first
--                           at-bats, which are re-credited to them; the
--                           other slots stay anonymous. The Cubs' defence
--                           makes an error (a team-level fielding credit).
--       Maple Mavericks     final 4 days ago: Maple 2, Rockets 1, all slots
--                           anonymous.
--       Oak Street Owls     scheduled tomorrow, Rockets at home.
--       Pine Hill Panthers  scheduled in 9 days, Panthers at home.
--   Hawks Spring 2026 (original owner: solo@). A single-team league: the
--     Hawks (11 players) and a scheduled game in 2 days against the
--     name-only Lakeside.
--
-- Every login uses the password:  devtest123   (local test-only accounts)
--
--   Login                     Role
--   ------------------------  ---------------------------------------------
--   super@example.test        super admin (profiles.is_super_admin)
--   owner@example.test        original owner of Riverside Rec 10U
--   owner2@example.test       owner of Riverside Rec 10U (not the original)
--   scorer@example.test       scorer of Riverside Rec 10U (my team: Rockets)
--   viewer@example.test       viewer of Riverside Rec 10U (my team: Rockets)
--   solo@example.test         original owner of Hawks Spring 2026; viewer
--                             of Riverside Rec 10U
--   dev-test1@example.test    no memberships (for onboarding tests)
--   dev-test2@example.test    no memberships
--   dev-test3@example.test    no memberships
--
-- public.profiles rows are created by the on_auth_user_created trigger.
-- supabase/tests/39_seed_shape_test.sql checks the result.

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

-- Acts as a seed login (null clears it): the request claims are what
-- auth.uid() reads, so the RPCs see the persona. The script still runs as
-- postgres, so RLS does not apply.
create function pg_temp.seed_as(p_email text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    coalesce((select jsonb_build_object('sub', u.id, 'role', 'authenticated')::text
                from auth.users u where u.email = p_email), ''), false);
end;
$$;

-- A rostered team with 11 players on the current season's roster: jerseys 1
-- to 11 at primary positions P C 1B 2B 3B SS LF CF RF DH P (jersey 1 pitches).
create function pg_temp.seed_team(p_league uuid, p_name text, p_abbr text, p_name_base int)
returns uuid language plpgsql as $$
declare
  c_first constant text[] := array[
    'Liam','Noah','Oliver','Elijah','James','William','Benjamin','Lucas','Henry','Theodore',
    'Jack','Levi','Alexander','Mason','Ethan','Daniel','Jacob','Logan','Jackson','Sebastian'];
  c_last constant text[] := array[
    'Smith','Johnson','Williams','Brown','Jones','Garcia','Miller','Davis','Rodriguez','Martinez',
    'Hernandez','Kim','Gonzalez','Wilson','Anderson','Thomas','Taylor','Moore','Nguyen','Martin'];
  c_pos constant text[] := array['P','C','1B','2B','3B','SS','LF','CF','RF','DH','P'];
  v_team   uuid;
  v_season uuid;
  v_player uuid;
  idx      int;
begin
  select s.id into v_season from public.seasons s where s.league_id = p_league and s.is_current;
  insert into public.teams (league_id, name, short_name, abbreviation)
  values (p_league, p_name, left(p_name, 8), p_abbr)
  returning id into v_team;
  for i in 1..11 loop
    idx := p_name_base + i - 1;
    insert into public.players (league_id, first_name, last_name)
    values (p_league, c_first[idx % 20 + 1], c_last[(idx * 7 + idx / 20) % 20 + 1])
    returning id into v_player;
    insert into public.roster_entries (team_id, season_id, player_id, jersey_number, primary_position)
    values (v_team, v_season, v_player, i::text, c_pos[i]);
  end loop;
  return v_team;
end;
$$;

-- An ad-hoc game (as the acting persona) at 18:00 league-local, p_days from
-- today. Returns the game id.
create function pg_temp.seed_adhoc(p_season uuid, p_home uuid, p_home_name text,
                                   p_away uuid, p_away_name text, p_days int, p_venue text)
returns uuid language plpgsql as $$
declare
  v_game uuid;
  v_tz   text;
  v_who  text := current_setting('request.jwt.claims', true);
begin
  v_game := public.create_adhoc_game(p_season, p_home, p_home_name, p_away, p_away_name, p_venue);
  select l.timezone into v_tz from public.leagues l join public.seasons s on s.league_id = l.id where s.id = p_season;
  -- games_update_guard binds a signed-in persona; set the date as postgres.
  perform set_config('request.jwt.claims', '', false);
  update public.games
     set scheduled_at = ((now() at time zone v_tz)::date + p_days + make_time(18, 0, 0)) at time zone v_tz
   where id = v_game;
  perform set_config('request.jwt.claims', coalesce(v_who, ''), false);
  return v_game;
end;
$$;

-- The Rockets' lineup for a game: jerseys 1 to 9 bat in order at their
-- primary positions.
create function pg_temp.seed_lineup(p_game uuid, p_team uuid) returns void language sql as $$
  insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
  select p_game, r.team_id, r.jersey_number::int, r.player_id, r.primary_position
    from public.roster_entries r
    join public.games g on g.id = p_game
   where r.team_id = p_team and r.season_id = g.season_id and r.jersey_number::int between 1 and 9;
$$;

-- ============================================================
-- The game-script player
-- ============================================================
-- Tokens (digits are scorebook positions, 1 P to 9 RF; for outs the last is
-- the putout and the others assists):
--   K       strikeout swinging (three pitches)
--   BB      walk (four balls)
--   1B7 2B8 3B9 HR7    hits. A single scores runners from 2nd and 3rd and
--           moves 1st to 2nd; a double scores 2nd and 3rd and moves 1st to
--           3rd; a triple or home run scores everyone. RBI = runs scored.
--   F8 G63  flyout, groundout. On a groundout with fewer than two out every
--           runner moves up one (a run scoring is an RBI).
--   E6      reached on a fielding error by that fielder; every runner moves
--           up one. No RBI.
--   |       the half inning must be over here (catches script mistakes)
create function pg_temp.seed_adv(p_runner uuid, p_from int, p_to int, p_reason text) returns jsonb
language sql as $$
  select case when p_to is null
    then jsonb_build_object('runner_id', p_runner, 'from_base', p_from, 'is_out', true,
                            'advance_reason', p_reason)
    else jsonb_build_object('runner_id', p_runner, 'from_base', p_from, 'to_base', p_to,
                            'is_out', false, 'advance_reason', p_reason) end;
$$;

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

create function pg_temp.seed_in_play(p_game uuid, p_kind text, p_dig text)
returns void language plpgsql as $$
declare
  v_half   public.half_innings := public._current_half(p_game);
  v_bases  uuid[] := public._runners(p_game);
  v_outs   int := public._outs(v_half.id);
  v_batter uuid := (public._current_batter(p_game)).player_id;
  v_dir    int := substr(p_dig, 1, 1)::int;
  v_adv    jsonb := '[]'::jsonb;
  v_fld    jsonb := null;
  v_runs   int := 0;
  v_result text;
  v_type   text;
  v_depth  numeric := 1;
  v_spot   numeric[];
  v_to     int;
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
    v_result := case p_kind when '1B' then 'single' when '2B' then 'double'
                            when '3B' then 'triple' else 'home_run' end;
    v_type := case when p_kind = '1B' and v_dir <= 6 then 'ground'
                   when p_kind = 'HR' then 'fly' else 'line' end;
    v_depth := case p_kind when '1B' then 1.05 when '2B' then 1.25 when '3B' then 1.35 else 1.7 end;

  elsif p_kind in ('G', 'F') then
    v_adv := v_adv || pg_temp.seed_adv(v_batter, 0, null, case when p_kind = 'G' then 'forced' else 'tag_up' end);
    if p_kind = 'G' and v_outs < 2 then
      for b in reverse 3..1 loop
        if v_bases[b] is not null then
          v_adv := v_adv || pg_temp.seed_adv(v_bases[b], b, b + 1, 'forced');
          if b = 3 then v_runs := v_runs + 1; end if;
        end if;
      end loop;
    end if;
    v_result := case p_kind when 'G' then 'groundout' else 'flyout' end;
    v_type := case p_kind when 'G' then 'ground' else 'fly' end;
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
    v_fld := jsonb_build_array(jsonb_build_object('position', v_dir, 'credit', 'error', 'error_type', 'fielding'));
  else
    raise exception 'unknown play %', p_kind;
  end if;

  v_spot := pg_temp.seed_spot(v_dir, v_depth);
  perform public.record_ball_in_play(p_game, v_result, v_type, null, null, v_spot[1], v_spot[2],
                                     v_adv, v_runs, null, v_fld);
end;
$$;

create function pg_temp.seed_play(p_game uuid, p_script text) returns void language plpgsql as $$
declare
  v_tok  text;
  v_m    text[];
  v_last uuid := (public._current_half(p_game)).id;
  v_half public.half_innings;
begin
  foreach v_tok in array regexp_split_to_array(btrim(regexp_replace(p_script, '\s+', ' ', 'g')), ' ') loop
    begin
      if v_tok = '|' then
        v_half := public._current_half(p_game);
        if v_half.id = v_last then
          raise exception 'the half inning is not over';
        end if;
        v_last := v_half.id;
      elsif v_tok = 'K' then
        perform public.record_pitch(p_game, 'called_strike');
        perform public.record_pitch(p_game, 'foul');
        perform public.record_pitch(p_game, 'swinging_strike');
      elsif v_tok = 'BB' then
        for j in 1..4 loop
          perform public.record_pitch(p_game, 'ball');
        end loop;
      else
        v_m := regexp_match(v_tok, '^(1B|2B|3B|HR|G|F|E)([1-9]+)$');
        if v_m is null then
          raise exception 'unknown token';
        end if;
        perform public.record_pitch(p_game, 'ball');
        perform pg_temp.seed_in_play(p_game, v_m[1], v_m[2]);
      end if;
    exception when others then
      raise exception 'seed script, game %, token "%": %', p_game, v_tok, sqlerrm;
    end;
  end loop;
end;
$$;

-- Saves the Rockets' lineup and starts the game, as the acting persona. A
-- name-only side with no lineup gets nine placeholder slots from start_game.
create function pg_temp.seed_start(p_game uuid, p_rockets uuid) returns void language plpgsql as $$
begin
  perform pg_temp.seed_lineup(p_game, p_rockets);
  perform public.start_game(p_game);
end;
$$;

create function pg_temp.seed_version(p_game uuid) returns bigint language sql as $$
  select state_version from public.games where id = p_game;
$$;

-- ============================================================
-- People, leagues, teams and games
-- ============================================================
do $$
declare
  v_super  uuid;
  v_owner2 uuid;
  v_scorer uuid;
  v_viewer uuid;
  v_solo   uuid;
  v_riv    uuid;   -- Riverside Rec 10U
  v_season uuid;
  v_rock   uuid;
  v_haw    uuid;
  v_hawl   uuid;   -- Hawks Spring 2026
  v_hseas  uuid;
  v_g1     uuid;   -- final vs the Cubs
  v_g2     uuid;   -- final vs the Mavericks
  v_cubs   uuid;
begin
  v_super := pg_temp.seed_user('super@example.test', 'Super Admin');
  update public.profiles set is_super_admin = true where id = v_super;

  perform pg_temp.seed_user('owner@example.test', 'Olive Owner');
  v_owner2 := pg_temp.seed_user('owner2@example.test', 'Omar Owner');
  v_scorer := pg_temp.seed_user('scorer@example.test', 'Sam Scorer');
  v_viewer := pg_temp.seed_user('viewer@example.test', 'Val Viewer');
  v_solo   := pg_temp.seed_user('solo@example.test', 'Sol Solo');
  perform pg_temp.seed_user('dev-test1@example.test', 'dev-test1');
  perform pg_temp.seed_user('dev-test2@example.test', 'dev-test2');
  perform pg_temp.seed_user('dev-test3@example.test', 'dev-test3');

  -- Riverside Rec 10U: four-inning games (10U rec ball).
  perform pg_temp.seed_as('owner@example.test');
  v_riv := public.create_league('Riverside Rec 10U', 'America/New_York');
  perform public.set_league_role(v_riv, v_owner2, 'owner');
  perform public.set_league_role(v_riv, v_scorer, 'scorer');
  perform public.set_league_role(v_riv, v_viewer, 'viewer');
  perform public.set_league_role(v_riv, v_solo, 'viewer');
  perform pg_temp.seed_as(null);
  update public.rulesets set regulation_innings = 4
   where id = (select l.ruleset_id from public.leagues l where l.id = v_riv);
  select s.id into v_season from public.seasons s where s.league_id = v_riv and s.is_current;
  v_rock := pg_temp.seed_team(v_riv, 'Riverside Rockets', 'ROC', 0);

  perform pg_temp.seed_as('scorer@example.test');
  perform public.set_my_team(v_riv, v_rock);
  perform pg_temp.seed_as('viewer@example.test');
  perform public.set_my_team(v_riv, v_rock);

  -- The Rockets' default lineup: jerseys 1 to 9 at their primary positions
  -- (written directly; the seed has no auth.uid() for save_default_lineup).
  insert into public.team_default_lineups (team_id, league_id, slots)
  select r.team_id, v_riv,
         jsonb_agg(jsonb_build_object('player_id', r.player_id, 'fielding_position', r.primary_position)
                   order by r.jersey_number::int)
    from public.roster_entries r
   where r.team_id = v_rock and r.season_id = v_season and r.jersey_number::int between 1 and 9
   group by r.team_id;

  -- The scheduled games (the opponents are made by name).
  perform pg_temp.seed_as('scorer@example.test');
  perform pg_temp.seed_adhoc(v_season, v_rock, null, null, 'Oak Street Owls', 1, 'Memorial Field');
  perform pg_temp.seed_adhoc(v_season, null, 'Pine Hill Panthers', v_rock, null, 9, 'Pine Hill Park');

  -- Final, 9 days ago: Rockets 5, Cedar Park Cubs 1.
  v_g1 := pg_temp.seed_adhoc(v_season, v_rock, null, null, 'Cedar Park Cubs', -9, 'Memorial Field');
  select t.id into v_cubs from public.teams t where t.league_id = v_riv and t.name = 'Cedar Park Cubs';
  perform pg_temp.seed_start(v_g1, v_rock);
  perform pg_temp.seed_play(v_g1, '1B7 1B8 K F9 K |');                -- top 1: stranded
  perform pg_temp.seed_play(v_g1, 'BB 1B8 2B7 G63 F8 K |');           -- bottom 1: two runs
  perform pg_temp.seed_play(v_g1, 'K HR7 F8 1B6 K |');                -- top 2: a home run by slot 7
  -- Two Cubs slots get names; their earlier at-bats are re-credited.
  perform public.name_lineup_slot(v_g1, v_cubs, 1, pg_temp.seed_version(v_g1), null, 'Lefty', 'Lopez', '7');
  perform public.name_lineup_slot(v_g1, v_cubs, 7, pg_temp.seed_version(v_g1), null, 'Sam', 'Cho', '12');
  perform pg_temp.seed_play(v_g1, '1B9 K 1B7 F7 F8 |');               -- bottom 2
  perform pg_temp.seed_play(v_g1, 'BB G43 K F9 |');                   -- top 3
  perform pg_temp.seed_play(v_g1, 'E6 1B8 HR7 F9 K F8 |');            -- bottom 3: an error by the Cubs, then three runs
  perform pg_temp.seed_play(v_g1, '1B7 K 1B9 G54 K |');               -- top 4
  perform public.end_game(v_g1);

  -- Final, 4 days ago: Maple Mavericks 2, Rockets 1; every slot anonymous.
  v_g2 := pg_temp.seed_adhoc(v_season, v_rock, null, null, 'Maple Mavericks', -4, 'Riverside Park');
  perform pg_temp.seed_start(v_g2, v_rock);
  perform pg_temp.seed_play(v_g2, 'K F8 K |');
  perform pg_temp.seed_play(v_g2, '1B8 K 1B7 F9 K |');
  perform pg_temp.seed_play(v_g2, '2B7 1B9 K F8 G63 |');              -- Maple scores 1
  perform pg_temp.seed_play(v_g2, 'BB BB 1B8 F9 K F8 |');             -- Rockets score 1
  perform pg_temp.seed_play(v_g2, 'HR8 K F9 K |');                    -- Maple 2-1
  perform pg_temp.seed_play(v_g2, 'K G54 F8 |');
  perform pg_temp.seed_play(v_g2, '1B7 F8 K G63 |');
  perform pg_temp.seed_play(v_g2, '1B9 2B8 F7 K G43 |');
  perform public.end_game(v_g2);
  perform pg_temp.seed_as(null);

  -- Hawks Spring 2026: a single-team league.
  perform pg_temp.seed_as('solo@example.test');
  v_hawl := public.create_league('Hawks Spring 2026', 'America/Chicago');
  perform pg_temp.seed_as(null);
  select s.id into v_hseas from public.seasons s where s.league_id = v_hawl and s.is_current;
  v_haw := pg_temp.seed_team(v_hawl, 'Hawks', 'HAW', 11);
  perform pg_temp.seed_as('solo@example.test');
  perform pg_temp.seed_adhoc(v_hseas, v_haw, null, null, 'Lakeside', 2, 'Hawks Field');
  perform pg_temp.seed_as(null);
end $$;
