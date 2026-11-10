-- ============================================================
-- create_adhoc_game: at least one side must be a rostered team (D-120).
-- A game between two name_only sides has no roster to score from. The
-- check runs on the resolved teams, so a typed name that matches a
-- rostered team counts as that team. Otherwise unchanged from
-- 20261104000300_name_only_teams.sql.
-- ============================================================
create or replace function public.create_adhoc_game(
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
  if not exists (select 1 from public.teams t where t.id in (v_home, v_away) and t.kind = 'rostered') then
    raise exception 'a game needs at least one team with a roster' using errcode = '22023';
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
