-- ============================================================
-- Phase 4, Task 1: DB integrity carry-overs.
-- Tests: supabase/tests/25_phase4_integrity_test.sql.
--
-- 1. private.roster_player_problem(p_game, p_team, p_player): 'not_on_roster'
--    when the player has no live, active roster entry on that team in the
--    game's season (or is soft-deleted), else null. The roster half of
--    private.lineup_player_problem, which now calls it. Security invoker,
--    like lineup_player_problem.
--
-- 2. substitute: the incoming player must pass roster_player_problem (22023
--    "… not active on this team's roster …"). A re_entry must bring back a
--    player from this team's starting lineup, at the batting order the
--    outgoing player now holds, who has not re-entered already in this game
--    (22023). Until now the DB took a re_entry like a pinch hitter.
--
-- 3. games_start_guard (AFTER UPDATE OF status on games, scheduled ->
--    in_progress, every writer, the service role included). A game starts
--    only through start_game's checks: it needs a live game_start event
--    (55000 "… start the game with start_game"), a P in each lineup (22023)
--    and every lineup player eligible (55000 "… fix the lineup first").
--    start_game writes game_start before its status update and keeps its own
--    pre-checks, which give the first, clearer error. Name order puts it
--    after games_archived_start_guard, so an archived season's game still
--    gets that guard's message.
--
-- 4. Unique index lineup_slots_one_slot_per_player (game_id, team_id,
--    player_id): a player holds one slot in a team's starting lineup (23505).
--
-- 5. Player same-league triggers on the other scoring rows, in the style of
--    lineup_slots_player_same_league (security definer, 23514, every writer):
--    plate_appearances_players_same_league (batter_id, pitcher_id),
--    runner_advances_player_same_league, fielding_credits_player_same_league,
--    pitching_appearances_player_same_league. They fire on insert and on an
--    update of the player or game columns only, since the RPCs update other
--    columns of these rows all the time.
--
-- 6. hit_locations.landing_x / landing_y comments: the app's
--    drawing-relative convention (src/lib/coords.ts, stored since Phase 0).
--
-- 7. The JS String.prototype.trim set in every trim of a CHECK or guard, as
--    one literal (spaces, \t \n \v \f \r, NBSP, Ogham space, U+2000-U+200A,
--    line and paragraph separators, narrow NBSP, math space, ideographic
--    space, BOM). Before, they trimmed only spaces, tabs and line breaks, so
--    a name of one NBSP passed. The seven CHECKs are dropped and re-added;
--    profiles_display_name_guard, update_my_profile, leagues_settings_guard
--    and create_league are redefined with the same signatures.
--
-- 8. seasons_rpc_only_guard (BEFORE INSERT OR UPDATE on seasons): a signed-in
--    client (auth.uid() set, current_user = 'authenticated') may not insert a
--    current or archived season, nor change is_current or archived_at (42501
--    "… use set_current_season / archive_season"). The two RPCs and
--    create_league are security definer, so they run as their owner and pass.
--    Security invoker on purpose: inside a definer function current_user is
--    the owner. SQL and the service role (no auth.uid()) are not bound.
-- ============================================================

-- ============================================================
-- 1. private.roster_player_problem, and lineup_player_problem over it
-- ============================================================
create function private.roster_player_problem(p_game uuid, p_team uuid, p_player uuid)
returns text language sql stable
set search_path = public, pg_temp as $$
  select case
    when not exists (
      select 1
        from public.games g
        join public.roster_entries r on r.season_id = g.season_id
        join public.players p on p.id = r.player_id
       where g.id = p_game
         and r.team_id = p_team
         and r.player_id = p_player
         and r.deleted_at is null
         and r.active
         and p.deleted_at is null)
      then 'not_on_roster'
  end;
$$;

revoke all on function private.roster_player_problem(uuid, uuid, uuid) from public, anon;
grant execute on function private.roster_player_problem(uuid, uuid, uuid) to authenticated;

create or replace function private.lineup_player_problem(p_game uuid, p_team uuid, p_player uuid)
returns text language sql stable
set search_path = public, pg_temp as $$
  select coalesce(
    private.roster_player_problem(p_game, p_team, p_player),
    case when exists (
      select 1 from public.lineup_slots s
       where s.game_id = p_game and s.team_id <> p_team and s.player_id = p_player)
      then 'other_lineup' end);
$$;

-- ============================================================
-- 2. substitute (20261023000200_role_based_access.sql plus the roster check
--    and the re-entry rule). Same signature, so grants are kept.
-- ============================================================
create or replace function public.substitute(
  p_game_id      uuid,
  p_team_id      uuid,
  p_player_out   uuid,
  p_player_in    uuid,
  p_sub_type     text,
  p_new_position text default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game     public.games;
  v_half     public.half_innings;
  v_pa       public.plate_appearances;
  v_app      public.pitching_appearances;
  v_order    smallint;
  v_event    uuid;
  v_in_order smallint;
  v_start    smallint;
begin
  if p_sub_type is null or p_sub_type not in
       ('pinch_hit','pinch_run','defensive','pitching_change','courtesy_runner','re_entry') then
    raise exception 'unknown sub_type: %', p_sub_type using errcode = '22023';
  end if;
  if p_new_position is not null and p_new_position not in
       ('P','C','1B','2B','3B','SS','LF','CF','RF','DH','EH') then
    raise exception 'unknown position: %', p_new_position using errcode = '22023';
  end if;
  if p_team_id is null or p_player_out is null or p_player_in is null then
    raise exception 'a team, a player going out and a player coming in are required' using errcode = '22023';
  end if;
  if p_player_out = p_player_in then
    raise exception 'a player cannot replace himself' using errcode = '22023';
  end if;

  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and is not being scored', p_game_id, v_game.status using errcode = '55000';
  end if;
  if p_team_id not in (v_game.home_team_id, v_game.away_team_id) then
    raise exception 'team % is not in game %', p_team_id, p_game_id using errcode = '22023';
  end if;
  if private.roster_player_problem(p_game_id, p_team_id, p_player_in) is not null then
    raise exception 'player % is not active on this team''s roster in the game''s season', p_player_in
      using errcode = '22023';
  end if;

  v_half := public._current_half(p_game_id);
  select l.batting_order into v_order from public._lineup(p_game_id, p_team_id) l
   where l.player_id = p_player_out;
  select l.batting_order into v_in_order from public._lineup(p_game_id, p_team_id) l
   where l.player_id = p_player_in;

  if p_sub_type = 'pitching_change' then
    select * into v_app from public.pitching_appearances
     where game_id = p_game_id and team_id = p_team_id and exited_event_id is null;
    if v_app.id is null or v_app.pitcher_id <> p_player_out then
      raise exception 'player % is not the pitcher in the game for team %', p_player_out, p_team_id
        using errcode = '22023';
    end if;
    -- A player already in the lineup keeps his own slot; the old pitcher keeps his.
    if v_in_order is not null then
      v_order := null;
    end if;
  else
    if v_order is null then
      raise exception 'player % is not in the lineup of team %', p_player_out, p_team_id using errcode = '22023';
    end if;
    if v_in_order is not null then
      raise exception 'player % is already in the lineup', p_player_in using errcode = '22023';
    end if;
  end if;

  -- A re-entry brings a starter back to his own batting order, once.
  if p_sub_type = 're_entry' then
    select ls.batting_order into v_start from public.lineup_slots ls
     where ls.game_id = p_game_id and ls.team_id = p_team_id and ls.player_id = p_player_in;
    if v_start is null then
      raise exception 'player % was not in team %''s starting lineup and cannot re-enter', p_player_in, p_team_id
        using errcode = '22023';
    end if;
    if v_start <> v_order then
      raise exception 'player % can re-enter only at his own batting order (%)', p_player_in, v_start
        using errcode = '22023';
    end if;
    if exists (select 1 from public.substitutions s
                 join public.game_events e on e.id = s.event_id and e.undone_at is null
                where s.game_id = p_game_id and s.team_id = p_team_id
                  and s.player_in_id = p_player_in and s.sub_type = 're_entry') then
      raise exception 'player % has already re-entered this game', p_player_in using errcode = '22023';
    end if;
  end if;

  if p_sub_type in ('pinch_run', 'courtesy_runner')
     and not coalesce(p_player_out = any (public._runners(p_game_id)), false) then
    raise exception 'player % is not on base', p_player_out using errcode = '22023';
  end if;

  v_event := public._new_event(p_game_id, 'substitution', v_half.id);
  insert into public.substitutions
    (event_id, game_id, team_id, player_out_id, player_in_id, batting_order, new_position, sub_type)
  values (v_event, p_game_id, p_team_id, p_player_out, p_player_in, v_order, p_new_position, p_sub_type);

  v_pa := public._open_pa(p_game_id);

  if p_sub_type = 'pitching_change' then
    update public.pitching_appearances set exited_event_id = v_event where id = v_app.id;
    insert into public.pitching_appearances
      (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values (p_game_id, p_team_id, p_player_in, v_event, v_half.inning_number);
    if v_pa.id is not null and v_pa.pitcher_id = p_player_out
       and (select c.pitches from public._pa_count(v_pa.id) c) = 0 then
      update public.plate_appearances set pitcher_id = p_player_in where id = v_pa.id;
    end if;
  elsif p_sub_type in ('pinch_hit', 'defensive', 're_entry') then
    if v_pa.id is not null and v_pa.batter_id = p_player_out then
      update public.plate_appearances set batter_id = p_player_in where id = v_pa.id;
    end if;
  end if;

  return public.get_game_state(p_game_id);
end;
$$;

-- ============================================================
-- 3. games_start_guard
-- ============================================================
create function public.games_start_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_team uuid;
  v_slot record;
begin
  if not exists (select 1 from public.game_events e
                  where e.game_id = new.id and e.event_type = 'game_start' and e.undone_at is null) then
    raise exception 'game % has no game_start event; start the game with start_game', new.id
      using errcode = '55000';
  end if;

  foreach v_team in array array[new.home_team_id, new.away_team_id] loop
    if not exists (select 1 from public.lineup_slots
                    where game_id = new.id and team_id = v_team and fielding_position = 'P') then
      raise exception 'team % has no pitcher in the lineup', v_team using errcode = '22023';
    end if;
  end loop;

  for v_slot in
    select s.team_id, s.player_id from public.lineup_slots s
     where s.game_id = new.id order by s.team_id, s.batting_order
  loop
    case private.lineup_player_problem(new.id, v_slot.team_id, v_slot.player_id)
      when 'not_on_roster' then
        raise exception 'player % in team %''s lineup is not active on its roster this season; fix the lineup first',
          v_slot.player_id, v_slot.team_id using errcode = '55000';
      when 'other_lineup' then
        raise exception 'player % is in both lineups; fix the lineup first', v_slot.player_id
          using errcode = '55000';
      else
        null;
    end case;
  end loop;

  return null;
end;
$$;

create trigger games_start_guard
  after update of status on public.games
  for each row
  when (old.status = 'scheduled' and new.status = 'in_progress')
  execute function public.games_start_guard();

-- ============================================================
-- 4. One slot per player in a team's starting lineup
-- ============================================================
create unique index lineup_slots_one_slot_per_player
  on public.lineup_slots (game_id, team_id, player_id);

-- ============================================================
-- 5. Players in the other scoring rows belong to the game's league
-- ============================================================
create function public.plate_appearances_players_same_league()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_game_league uuid;
begin
  select league_id into v_game_league from public.games where id = new.game_id;
  if v_game_league is not null and exists (
       select 1 from public.players p
        where p.id in (new.batter_id, new.pitcher_id) and p.league_id <> v_game_league)
  then
    raise exception 'plate appearance players must belong to the same league as the game'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger plate_appearances_players_same_league
  before insert or update of game_id, batter_id, pitcher_id on public.plate_appearances
  for each row execute function public.plate_appearances_players_same_league();

create function public.runner_advances_player_same_league()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_game_league   uuid;
  v_player_league uuid;
begin
  select g.league_id into v_game_league
    from public.plays pl join public.games g on g.id = pl.game_id where pl.id = new.play_id;
  select league_id into v_player_league from public.players where id = new.runner_id;
  if v_game_league is not null and v_player_league is not null and v_game_league <> v_player_league then
    raise exception 'runner must belong to the same league as the game' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger runner_advances_player_same_league
  before insert or update of play_id, runner_id on public.runner_advances
  for each row execute function public.runner_advances_player_same_league();

create function public.fielding_credits_player_same_league()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_game_league   uuid;
  v_player_league uuid;
begin
  select g.league_id into v_game_league
    from public.plays pl join public.games g on g.id = pl.game_id where pl.id = new.play_id;
  select league_id into v_player_league from public.players where id = new.player_id;
  if v_game_league is not null and v_player_league is not null and v_game_league <> v_player_league then
    raise exception 'fielder must belong to the same league as the game' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger fielding_credits_player_same_league
  before insert or update of play_id, player_id on public.fielding_credits
  for each row execute function public.fielding_credits_player_same_league();

create function public.pitching_appearances_player_same_league()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_game_league   uuid;
  v_player_league uuid;
begin
  select league_id into v_game_league   from public.games   where id = new.game_id;
  select league_id into v_player_league from public.players where id = new.pitcher_id;
  if v_game_league is not null and v_player_league is not null and v_game_league <> v_player_league then
    raise exception 'pitcher must belong to the same league as the game' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger pitching_appearances_player_same_league
  before insert or update of game_id, pitcher_id on public.pitching_appearances
  for each row execute function public.pitching_appearances_player_same_league();

-- ============================================================
-- 6. hit_locations coordinate comments
-- ============================================================
comment on column public.hit_locations.landing_x is
  'Where the ball landed, across the field drawing: 0 at its left edge to 1 at its right. The app''s drawing-relative convention (src/lib/coords.ts): 0 to 1 across and down the field drawing, origin top left, y down, home plate about (0.5, 1). record_ball_in_play clamps to 0..1.';
comment on column public.hit_locations.landing_y is
  'Where the ball landed, down the field drawing: 0 at its top edge to 1 at its bottom. The app''s drawing-relative convention (src/lib/coords.ts): 0 to 1 across and down the field drawing, origin top left, y down, home plate about (0.5, 1). record_ball_in_play clamps to 0..1.';

-- ============================================================
-- 7. The JS trim set. In the E'' literal only \t \n \u000b \f \r are
--    escapes; the space and every other character (NBSP through BOM) are
--    written raw. Its value is exactly the brief's set.
-- ============================================================
alter table public.teams
  drop constraint teams_name_length,
  drop constraint teams_short_name_length,
  add constraint teams_name_length check (
    char_length(btrim(name, E' \t\n\u000b\f\r                 　﻿')) between 1 and 60),
  add constraint teams_short_name_length check (
    short_name is null
    or char_length(btrim(short_name, E' \t\n\u000b\f\r                 　﻿')) between 1 and 8);

alter table public.team_staff
  drop constraint team_staff_name_length,
  drop constraint team_staff_title_length,
  add constraint team_staff_name_length check (
    char_length(btrim(name, E' \t\n\u000b\f\r                 　﻿')) between 1 and 80),
  add constraint team_staff_title_length check (
    title is null
    or char_length(btrim(title, E' \t\n\u000b\f\r                 　﻿')) between 1 and 60);

alter table public.players
  drop constraint players_first_name_length,
  drop constraint players_last_name_length,
  add constraint players_first_name_length check (
    char_length(btrim(first_name, E' \t\n\u000b\f\r                 　﻿')) between 1 and 40),
  add constraint players_last_name_length check (
    char_length(btrim(last_name, E' \t\n\u000b\f\r                 　﻿')) between 1 and 40);

alter table public.games
  drop constraint games_venue_length,
  add constraint games_venue_length check (
    venue is null
    or char_length(btrim(venue, E' \t\n\u000b\f\r                 　﻿')) between 1 and 80);

create or replace function public.profiles_display_name_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  new.display_name := btrim(new.display_name, E' \t\n\u000b\f\r                 　﻿');
  if new.display_name is null or char_length(new.display_name) not between 1 and 60 then
    raise exception 'display name must be 1 to 60 characters' using errcode = '22023';
  end if;
  return new;
end;
$$;

create or replace function public.update_my_profile(p_display_name text)
returns void
language plpgsql
set search_path = public, pg_temp as $$
declare
  v_uid  uuid := auth.uid();
  v_name text := btrim(p_display_name, E' \t\n\u000b\f\r                 　﻿');
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) not between 1 and 60 then
    raise exception 'display name must be 1 to 60 characters' using errcode = '22023';
  end if;

  update public.profiles set display_name = v_name where id = v_uid;
  if not found then
    raise exception 'profile % not found', v_uid using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.leagues_settings_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if (tg_op = 'INSERT' or new.timezone is distinct from old.timezone)
     and (new.timezone is null
          or not exists (select 1 from pg_timezone_names where name = new.timezone))
  then
    raise exception 'unknown timezone: %', new.timezone using errcode = '22023';
  end if;
  if tg_op = 'INSERT' or new.name is distinct from old.name then
    new.name := btrim(new.name, E' \t\n\u000b\f\r                 　﻿');
    if new.name is null or char_length(new.name) not between 1 and 100 then
      raise exception 'league name must be 1 to 100 characters' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.create_league(p_name text, p_timezone text default 'America/New_York')
returns uuid
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_name    text := btrim(p_name, E' \t\n\u000b\f\r                 　﻿');
  v_league  uuid;
  v_ruleset uuid;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if v_name is null or v_name = '' then
    raise exception 'league name is required' using errcode = '22023';
  end if;
  if p_timezone is null or not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'unknown timezone: %', p_timezone using errcode = '22023';
  end if;

  insert into public.leagues (name, timezone, created_by)
  values (v_name, p_timezone, v_uid)
  returning id into v_league;

  insert into public.league_accounts (league_id) values (v_league);

  insert into public.rulesets (league_id, name)
  values (v_league, 'Default rules')
  returning id into v_ruleset;

  update public.leagues set ruleset_id = v_ruleset where id = v_league;

  insert into public.seasons (league_id, name, is_current)
  values (v_league, extract(year from now())::int || ' Season', true);

  insert into public.league_memberships (league_id, user_id, role)
  values (v_league, v_uid, 'commissioner');

  return v_league;
end;
$$;

-- ============================================================
-- 8. seasons_rpc_only_guard
-- ============================================================
create function public.seasons_rpc_only_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or current_user <> 'authenticated' then
    return new;
  end if;
  if (tg_op = 'INSERT' and (new.is_current or new.archived_at is not null))
     or (tg_op = 'UPDATE' and (new.is_current is distinct from old.is_current
                               or new.archived_at is distinct from old.archived_at))
  then
    raise exception 'a season''s current and archived flags change only through the RPCs; use set_current_season / archive_season'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger seasons_rpc_only_guard
  before insert or update on public.seasons
  for each row execute function public.seasons_rpc_only_guard();

-- Trigger functions are never called directly; firing a trigger does not
-- check EXECUTE.
revoke all on function public.games_start_guard(),
                       public.plate_appearances_players_same_league(),
                       public.runner_advances_player_same_league(),
                       public.fielding_credits_player_same_league(),
                       public.pitching_appearances_player_same_league(),
                       public.seasons_rpc_only_guard()
  from public, anon, authenticated;
