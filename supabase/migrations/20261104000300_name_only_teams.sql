-- ============================================================
-- Simple leagues (v2), Task 3: name-only teams, placeholder players and
-- ad-hoc game creation (docs/superpowers/specs/2026-11-04-simple-leagues-design.md,
-- "Teams", "Light roster" and "Games"; D-88).
--
-- A team is `rostered` (a real roster) or `name_only` (just a name that
-- scorers type when they set up a game). A name-only side is scored with
-- placeholder players: slot 0 is its pitcher, slots 1..n its batters.
-- Light-roster players (created by name_lineup_slot, Task 5) may have no
-- name at all, so the player name checks admit null names when light.
--
-- create_adhoc_game lets a scorer (or owner) create a scheduled game on the
-- spot with existing teams or typed names. games_insert and teams_insert stay
-- owner-only, so it is security definer.
-- ============================================================

-- ============================================================
-- 1. teams.kind and per-league unique live names.
-- ============================================================
alter table public.teams
  add column kind text not null default 'rostered'
    constraint teams_kind_check check (kind in ('rostered','name_only'));

create unique index teams_league_name_unique
  on public.teams (league_id, lower(private.trim_name(name)))
  where deleted_at is null;

-- ============================================================
-- 2. players: light flag, placeholder identity, nullable light names.
-- ============================================================
alter table public.players
  add column light boolean not null default false,
  add column placeholder_team_id uuid,
  add column placeholder_slot int,
  alter column first_name drop not null,
  alter column last_name drop not null,
  drop constraint players_first_name_length,
  drop constraint players_last_name_length,
  add constraint players_first_name_length check (
    case when first_name is null then light
         else char_length(btrim(first_name, E' \t\n\u000b\f\r                 　﻿')) between 1 and 40 end),
  add constraint players_last_name_length check (
    case when last_name is null then light
         else char_length(btrim(last_name, E' \t\n\u000b\f\r                 　﻿')) between 1 and 40 end),
  add constraint players_placeholder_shape check (
    (placeholder_team_id is null and placeholder_slot is null)
    or (placeholder_team_id is not null and placeholder_slot >= 0 and not light)),
  add constraint players_placeholder_team_in_league foreign key (placeholder_team_id, league_id)
    references public.teams (id, league_id) on delete cascade,
  add constraint players_placeholder_unique unique (placeholder_team_id, placeholder_slot);

comment on column public.players.light is
  'A light-roster player made while scoring (name_lineup_slot): first_name and last_name may be null.';
comment on column public.players.placeholder_slot is
  '0 = the name-only team''s pitcher, 1..n = its batting slots. Null for a real player.';

-- ============================================================
-- 3. private.placeholder_player: one stand-in per (team, slot), made on
--    first use.
-- ============================================================
create function private.placeholder_player(p_team uuid, p_slot int)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_league uuid;
  v_id     uuid;
begin
  if p_slot is null or p_slot < 0 then
    raise exception 'placeholder slot must be 0 or more' using errcode = '22023';
  end if;
  select t.league_id into v_league from public.teams t where t.id = p_team;
  if v_league is null then
    raise exception 'unknown team' using errcode = '22023';
  end if;

  select p.id into v_id from public.players p
   where p.placeholder_team_id = p_team and p.placeholder_slot = p_slot;
  if v_id is not null then
    return v_id;
  end if;

  begin
    insert into public.players (league_id, first_name, last_name, placeholder_team_id, placeholder_slot)
    values (v_league,
            case when p_slot = 0 then 'Pitcher' else 'Batter' end,
            p_slot::text, p_team, p_slot)
    returning id into v_id;
  exception when unique_violation then
    select p.id into v_id from public.players p
     where p.placeholder_team_id = p_team and p.placeholder_slot = p_slot;
  end;
  return v_id;
end;
$$;

-- ============================================================
-- 4. private.find_or_create_name_only_team: case-insensitive trimmed match
--    against any live team of the league, else a new name_only team.
-- ============================================================
create function private.find_or_create_name_only_team(p_league uuid, p_name text)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_name text := private.trim_name(p_name);
  v_id   uuid;
begin
  if v_name is null or char_length(v_name) not between 1 and 60 then
    raise exception 'a team name must be 1 to 60 characters' using errcode = '22023';
  end if;

  select t.id into v_id from public.teams t
   where t.league_id = p_league and t.deleted_at is null
     and lower(private.trim_name(t.name)) = lower(v_name);
  if v_id is not null then
    return v_id;
  end if;

  begin
    insert into public.teams (league_id, name, kind)
    values (p_league, v_name, 'name_only')
    returning id into v_id;
  exception when unique_violation then
    select t.id into v_id from public.teams t
     where t.league_id = p_league and t.deleted_at is null
       and lower(private.trim_name(t.name)) = lower(v_name);
  end;
  return v_id;
end;
$$;

revoke all on function private.placeholder_player(uuid, int),
                       private.find_or_create_name_only_team(uuid, text)
  from public, anon, authenticated;

-- ============================================================
-- 5. public.create_adhoc_game.
-- ============================================================
create function public.create_adhoc_game(
  p_season    uuid,
  p_home_team uuid default null,
  p_home_name text default null,
  p_away_team uuid default null,
  p_away_name text default null,
  p_venue     text default null
) returns uuid
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_league uuid;
  v_home   uuid;
  v_away   uuid;
  v_venue  text := nullif(private.trim_name(p_venue), '');
  v_game   uuid;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select s.league_id into v_league from public.seasons s
   where s.id = p_season and s.deleted_at is null;
  if v_league is null then
    raise exception 'unknown season' using errcode = '22023';
  end if;
  if not private.is_league_scorer(v_league) then
    raise exception 'only scorers and owners may create games' using errcode = '42501';
  end if;
  if (p_home_team is null) = (nullif(private.trim_name(p_home_name), '') is null) then
    raise exception 'give the home side either a team or a name' using errcode = '22023';
  end if;
  if (p_away_team is null) = (nullif(private.trim_name(p_away_name), '') is null) then
    raise exception 'give the away side either a team or a name' using errcode = '22023';
  end if;

  if p_home_team is not null then
    if not exists (select 1 from public.teams t where t.id = p_home_team
                    and t.league_id = v_league and t.deleted_at is null) then
      raise exception 'the home team is not a team of this league' using errcode = '22023';
    end if;
    v_home := p_home_team;
  else
    v_home := private.find_or_create_name_only_team(v_league, p_home_name);
  end if;
  if p_away_team is not null then
    if not exists (select 1 from public.teams t where t.id = p_away_team
                    and t.league_id = v_league and t.deleted_at is null) then
      raise exception 'the away team is not a team of this league' using errcode = '22023';
    end if;
    v_away := p_away_team;
  else
    v_away := private.find_or_create_name_only_team(v_league, p_away_name);
  end if;
  if v_home = v_away then
    raise exception 'a team cannot play itself' using errcode = '22023';
  end if;

  insert into public.games (league_id, season_id, home_team_id, away_team_id, scheduled_at, venue)
  values (v_league, p_season, v_home, v_away, now(), v_venue)
  returning id into v_game;
  return v_game;
end;
$$;

revoke all on function public.create_adhoc_game(uuid, uuid, text, uuid, text, text) from public, anon;
grant execute on function public.create_adhoc_game(uuid, uuid, text, uuid, text, text) to authenticated;

-- The unique index on teams calls private.trim_name; every writer of teams
-- evaluates it, so clients need EXECUTE (a pure function, safe to expose).
grant execute on function private.trim_name(text) to authenticated;
