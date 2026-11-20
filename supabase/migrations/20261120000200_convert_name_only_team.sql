-- D-155: an owner turns a name-only team into a rostered one and, optionally, credits its past
-- games to real players. Tests: supabase/tests/54_convert_name_only_team_test.sql.
--
--  1. public.name_only_placeholders(p_team): the team's placeholders that appear in a game
--     (Batter n, or the slot-0 pitcher), with how many games each appears in. The convert
--     screen lists them. Security invoker: it reads only what the caller can read.
--  2. public.convert_name_only_team(p_team, p_mappings): owner only. Each mapping names a
--     placeholder and a real player of the league (player_id), or a new one (first_name,
--     last_name). Every row of every game that names the placeholder is re-credited to that
--     player: lineup slots, plate appearances (as batter and pitcher), pitching appearances,
--     runner rows, fielding credits, substitutions, passed balls, rest overrides and watchlist
--     stars. A placeholder left out keeps its rows (and stays out of the stats). Then each
--     mapped player gets a roster entry on the team in the current season and in every
--     non-archived season the team played in, the team's light players become ordinary
--     players, and the team becomes rostered.
--
-- Refused (nothing changes): not an owner (42501); no such team (P0002); not name-only, a
-- placeholder of another team or twice, a player of another league or a placeholder, two
-- batting slots to one player, a player who already played in one of those games in a way the
-- mapping would double up (22023); a scheduled, in-progress or suspended game (55000, as
-- teams_kind_guard).
--
-- The re-credit happens while the team is still name-only, so lineup_slots_position_required
-- accepts its rows (a name-only slot has no fielding position); the kind changes last.

-- ------------------------------------------------------------
-- Where a player appears in a game, for the checks below.
-- ------------------------------------------------------------
create function private.batted_in_game(p_player uuid, p_game uuid, p_team uuid)
returns boolean language sql stable
set search_path = public, pg_temp as $$
  select exists (select 1 from public.lineup_slots ls
                  where ls.game_id = p_game and ls.team_id = p_team and ls.player_id = p_player)
      or exists (select 1 from public.plate_appearances pa
                   join public.half_innings hi on hi.id = pa.half_inning_id
                  where pa.game_id = p_game and hi.batting_team_id = p_team and pa.batter_id = p_player)
      or exists (select 1 from public.substitutions s
                  where s.game_id = p_game and s.team_id = p_team and s.player_in_id = p_player
                    and s.sub_type <> 'pitching_change');
$$;

create function private.pitched_in_game(p_player uuid, p_game uuid, p_team uuid)
returns boolean language sql stable
set search_path = public, pg_temp as $$
  select exists (select 1 from public.pitching_appearances a
                  where a.game_id = p_game and a.team_id = p_team and a.pitcher_id = p_player);
$$;

/** Whether the player appears in the game for any team other than p_team. */
create function private.played_against(p_player uuid, p_game uuid, p_team uuid)
returns boolean language sql stable
set search_path = public, pg_temp as $$
  select exists (select 1 from public.games g
                  cross join lateral (values (g.home_team_id), (g.away_team_id)) t(team_id)
                  where g.id = p_game and t.team_id <> p_team
                    and (private.batted_in_game(p_player, p_game, t.team_id)
                         or private.pitched_in_game(p_player, p_game, t.team_id)));
$$;

revoke all on function private.batted_in_game(uuid, uuid, uuid), private.pitched_in_game(uuid, uuid, uuid),
  private.played_against(uuid, uuid, uuid) from public, anon, authenticated;

-- ------------------------------------------------------------
-- 1. The placeholders the convert screen lists.
-- ------------------------------------------------------------
create function public.name_only_placeholders(p_team uuid)
returns table (player_id uuid, slot int, games int)
language sql stable security invoker
set search_path = public, pg_temp as $$
  with ph as (
    select p.id, p.placeholder_slot
      from public.players p
     where p.placeholder_team_id = p_team and p.deleted_at is null
  ), seen as (
    select ls.player_id, ls.game_id from public.lineup_slots ls join ph on ph.id = ls.player_id
    union select pa.batter_id, pa.game_id from public.plate_appearances pa join ph on ph.id = pa.batter_id
    union select pa.pitcher_id, pa.game_id from public.plate_appearances pa join ph on ph.id = pa.pitcher_id
    union select a.pitcher_id, a.game_id from public.pitching_appearances a join ph on ph.id = a.pitcher_id
    union select s.player_in_id, s.game_id from public.substitutions s join ph on ph.id = s.player_in_id
  )
  select ph.id, ph.placeholder_slot::int, count(distinct g.id)::int
    from ph
    join seen on seen.player_id = ph.id
    join public.games g on g.id = seen.game_id and g.deleted_at is null
   group by ph.id, ph.placeholder_slot
   order by (ph.placeholder_slot = 0), ph.placeholder_slot;
$$;

revoke all on function public.name_only_placeholders(uuid) from public, anon;
grant execute on function public.name_only_placeholders(uuid) to authenticated;

-- ------------------------------------------------------------
-- 2. The conversion.
-- ------------------------------------------------------------
create function public.convert_name_only_team(p_team uuid, p_mappings jsonb default '[]'::jsonb)
returns void language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_team     public.teams;
  v_items    jsonb := coalesce(p_mappings, '[]'::jsonb);
  v_item     jsonb;
  v_ph       uuid;
  v_slot     int;
  v_to       uuid;
  v_first    text;
  v_last     text;
  v_seen_ph  uuid[] := '{}';
  v_seen_bat uuid[] := '{}';
  v_pairs    jsonb := '[]'::jsonb;
  v_pair     jsonb;
  v_season   uuid;
begin
  if auth.uid() is null then
    raise exception 'sign in to convert a team' using errcode = '42501';
  end if;

  select * into v_team from public.teams where id = p_team and deleted_at is null for update;
  if not found then
    raise exception 'team % not found', p_team using errcode = 'P0002';
  end if;
  if not private.is_league_owner(v_team.league_id) then
    raise exception 'only an owner can convert a team' using errcode = '42501';
  end if;
  if v_team.kind <> 'name_only' then
    raise exception 'team % is not a name-only team', p_team using errcode = '22023';
  end if;
  if exists (select 1 from public.games g
              where (g.home_team_id = p_team or g.away_team_id = p_team)
                and g.deleted_at is null
                and g.status in ('scheduled', 'in_progress', 'suspended')) then
    raise exception 'a team with a scheduled, in-progress or suspended game cannot change kind'
      using errcode = '55000';
  end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) > 31 then
    raise exception 'give at most 31 placeholder mappings as a list' using errcode = '22023';
  end if;

  -- Check every mapping (and make any new player) before re-crediting anything.
  for v_item in select value from jsonb_array_elements(v_items) loop
    v_ph := nullif(v_item ->> 'placeholder_id', '')::uuid;
    select p.placeholder_slot into v_slot
      from public.players p
     where p.id = v_ph and p.placeholder_team_id = p_team and p.deleted_at is null;
    if not found then
      raise exception 'player % is not one of team %''s placeholders', v_ph, p_team using errcode = '22023';
    end if;
    if v_ph = any (v_seen_ph) then
      raise exception 'placeholder % is mapped twice', v_ph using errcode = '22023';
    end if;
    v_seen_ph := v_seen_ph || v_ph;

    v_to := nullif(v_item ->> 'player_id', '')::uuid;
    v_first := nullif(private.trim_name(v_item ->> 'first_name'), '');
    v_last := nullif(private.trim_name(v_item ->> 'last_name'), '');
    if v_to is not null then
      if v_first is not null or v_last is not null then
        raise exception 'a picked player keeps their name; give a name only for a new player' using errcode = '22023';
      end if;
      if not exists (select 1 from public.players p
                      where p.id = v_to and p.league_id = v_team.league_id
                        and p.deleted_at is null and p.placeholder_team_id is null) then
        raise exception 'player % is not a player of this league', v_to using errcode = '22023';
      end if;
    elsif v_first is null and v_last is null then
      raise exception 'give a name or pick a player for each placeholder' using errcode = '22023';
    else
      insert into public.players (league_id, first_name, last_name)
      values (v_team.league_id, v_first, v_last)
      returning id into v_to;
    end if;

    -- One player, one batting slot; the pitcher may also hold one (D-92).
    if v_slot > 0 then
      if v_to = any (v_seen_bat) then
        raise exception 'player % is picked for two batting slots', v_to using errcode = '22023';
      end if;
      v_seen_bat := v_seen_bat || v_to;
    end if;

    -- Nobody plays twice in one game: not for the other side, and not in a second slot of ours.
    if exists (
      select 1
        from public.games g
       where (g.home_team_id = p_team or g.away_team_id = p_team) and g.deleted_at is null
         and (case when v_slot = 0 then private.pitched_in_game(v_ph, g.id, p_team)
                   else private.batted_in_game(v_ph, g.id, p_team) end)
         and (private.played_against(v_to, g.id, p_team)
              or (case when v_slot = 0 then private.pitched_in_game(v_to, g.id, p_team)
                       else private.batted_in_game(v_to, g.id, p_team) end))) then
      raise exception 'player % already played in one of the games placeholder % played in', v_to, v_ph
        using errcode = '22023';
    end if;

    v_pairs := v_pairs || jsonb_build_object('from', v_ph, 'to', v_to);
  end loop;

  -- Re-credit, while the team is still name-only.
  for v_pair in select value from jsonb_array_elements(v_pairs) loop
    v_ph := (v_pair ->> 'from')::uuid;
    v_to := (v_pair ->> 'to')::uuid;
    update public.lineup_slots set player_id = v_to where player_id = v_ph;
    update public.plate_appearances set batter_id = v_to where batter_id = v_ph;
    update public.plate_appearances set pitcher_id = v_to where pitcher_id = v_ph;
    update public.pitching_appearances set pitcher_id = v_to where pitcher_id = v_ph;
    update public.runner_advances set runner_id = v_to where runner_id = v_ph;
    update public.fielding_credits set player_id = v_to where player_id = v_ph;
    update public.substitutions set player_in_id = v_to where player_in_id = v_ph;
    update public.substitutions set player_out_id = v_to where player_out_id = v_ph;
    update public.passed_balls set catcher_id = v_to where catcher_id = v_ph;
    delete from public.pitcher_rest_overrides o
     where o.pitcher_id = v_ph
       and exists (select 1 from public.pitcher_rest_overrides o2 where o2.game_id = o.game_id and o2.pitcher_id = v_to);
    update public.pitcher_rest_overrides set pitcher_id = v_to where pitcher_id = v_ph;
    delete from public.pitcher_watchlist w
     where w.player_id = v_ph
       and exists (select 1 from public.pitcher_watchlist w2
                    where w2.user_id = w.user_id and w2.league_id = w.league_id and w2.player_id = v_to);
    update public.pitcher_watchlist set player_id = v_to where player_id = v_ph;

    -- On the roster: the current season and each live season the team played in.
    for v_season in
      select s.id from public.seasons s
       where s.league_id = v_team.league_id and s.archived_at is null
         and (s.is_current
              or exists (select 1 from public.games g
                          where g.season_id = s.id and g.deleted_at is null
                            and (g.home_team_id = p_team or g.away_team_id = p_team)))
    loop
      if not exists (select 1 from public.roster_entries r
                      where r.team_id = p_team and r.season_id = v_season and r.player_id = v_to
                        and r.deleted_at is null) then
        insert into public.roster_entries (team_id, season_id, player_id, active)
        values (p_team, v_season, v_to, true);
      end if;
    end loop;
  end loop;

  -- The team's light players become ordinary players of its roster.
  update public.players p set light = false
   where p.light and p.deleted_at is null
     and exists (select 1 from public.roster_entries r
                  where r.player_id = p.id and r.team_id = p_team and r.deleted_at is null);

  update public.teams set kind = 'rostered' where id = p_team;
end;
$$;

revoke all on function public.convert_name_only_team(uuid, jsonb) from public, anon;
grant execute on function public.convert_name_only_team(uuid, jsonb) to authenticated;
