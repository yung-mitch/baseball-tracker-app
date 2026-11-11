-- ============================================================
-- Every game lineup fills each of the nine fielding positions once (D-122,
-- superseding the "defaults only" part of D-116).
--
-- save_lineup and start_game now reuse private.missing_fielding_positions
-- (20261109000300). A rostered side's saved lineup must have P C 1B 2B 3B SS
-- LF CF RF each exactly once, DH at most once, EH any number of times; an
-- empty save (clearing a lineup) is still allowed. start_game refuses a
-- rostered side whose stored lineup is short (22023). Name-only sides (null
-- positions, placeholders) are exempt, as before. Signatures and grants are
-- unchanged.
-- ============================================================

-- save_lineup (20261026000300) plus the position rule.
create or replace function public.save_lineup(
  p_game_id        uuid,
  p_team_id        uuid,
  p_slots          jsonb,
  p_expected_slots jsonb default null)
returns void
language plpgsql
set search_path = public, pg_temp as $$
declare
  v_slot      jsonb;
  v_num       numeric;
  v_player    uuid;
  v_pos       text;
  v_status    text;
  v_archived  boolean;
  v_problem   text;
  v_orders    int[]  := '{}';
  v_players   uuid[] := '{}';
  v_positions text[] := '{}';
  v_missing   text[];
begin
  if auth.uid() is null or not private.can_edit_lineup(p_game_id, p_team_id) then
    raise exception 'you may not edit this lineup' using errcode = '42501';
  end if;

  -- Saves of one team's lineup queue here, so the expected-slots check
  -- below sees what the previous save wrote.
  perform pg_advisory_xact_lock(hashtextextended('save_lineup:' || p_game_id::text || ':' || p_team_id::text, 0));

  select g.status, s.archived_at is not null into v_status, v_archived
    from public.games g join public.seasons s on s.id = g.season_id
   where g.id = p_game_id;
  if v_archived then
    raise exception 'the game''s season is archived; its lineups cannot change' using errcode = '55000';
  end if;
  if v_status is distinct from 'scheduled'
     and not (v_status = 'postponed' and jsonb_typeof(p_slots) = 'array' and jsonb_array_length(p_slots) = 0)
  then
    raise exception 'lineups can be changed only while the game is scheduled (a postponed game''s can only be cleared)'
      using errcode = '55000';
  end if;
  if p_slots is null or jsonb_typeof(p_slots) <> 'array' then
    raise exception 'p_slots must be a JSON array' using errcode = '22023';
  end if;

  -- The lineup this save was made from must still be the stored one,
  -- compared as a set of slots (D-47). A malformed expected slot is the
  -- caller's mistake (22023), not a changed lineup: reloading would not fix it.
  if p_expected_slots is not null then
    if jsonb_typeof(p_expected_slots) <> 'array' then
      raise exception 'p_expected_slots must be a JSON array' using errcode = '22023';
    end if;
    for v_slot in select e.value from jsonb_array_elements(p_expected_slots) as e loop
      if jsonb_typeof(v_slot) <> 'object'
         or jsonb_typeof(v_slot -> 'batting_order') is distinct from 'number'
         or jsonb_typeof(v_slot -> 'player_id') is distinct from 'string'
         or jsonb_typeof(v_slot -> 'fielding_position') is distinct from 'string'
      then
        raise exception 'each expected slot needs batting_order, player_id and fielding_position'
          using errcode = '22023';
      end if;
      begin
        v_player := (v_slot ->> 'player_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'an expected slot''s player_id must be a uuid' using errcode = '22023';
      end;
    end loop;
    if exists (
         (select jsonb_build_object('batting_order', s.batting_order, 'player_id', s.player_id::text,
                                    'fielding_position', s.fielding_position)
            from public.lineup_slots s where s.game_id = p_game_id and s.team_id = p_team_id)
         except
         (select jsonb_build_object('batting_order', e.value -> 'batting_order', 'player_id', lower(e.value ->> 'player_id'),
                                    'fielding_position', e.value -> 'fielding_position')
            from jsonb_array_elements(p_expected_slots) as e))
       or exists (
         (select jsonb_build_object('batting_order', e.value -> 'batting_order', 'player_id', lower(e.value ->> 'player_id'),
                                    'fielding_position', e.value -> 'fielding_position')
            from jsonb_array_elements(p_expected_slots) as e)
         except
         (select jsonb_build_object('batting_order', s.batting_order, 'player_id', s.player_id::text,
                                    'fielding_position', s.fielding_position)
            from public.lineup_slots s where s.game_id = p_game_id and s.team_id = p_team_id))
    then
      raise exception 'lineup changed' using errcode = '40001';
    end if;
  end if;

  for v_slot in select e.value from jsonb_array_elements(p_slots) as e loop
    if jsonb_typeof(v_slot) <> 'object'
       or jsonb_typeof(v_slot -> 'batting_order') is distinct from 'number'
       or jsonb_typeof(v_slot -> 'player_id') is distinct from 'string'
       or jsonb_typeof(v_slot -> 'fielding_position') is distinct from 'string'
    then
      raise exception 'each slot needs batting_order, player_id and fielding_position' using errcode = '22023';
    end if;

    v_num := (v_slot ->> 'batting_order')::numeric;
    if v_num <> trunc(v_num) or v_num < 1 or v_num > 32767 then
      raise exception 'batting_order must be a whole number from 1 to 32767' using errcode = '22023';
    end if;

    begin
      v_player := (v_slot ->> 'player_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'player_id must be a uuid' using errcode = '22023';
    end;

    v_pos := v_slot ->> 'fielding_position';
    if v_pos not in ('P','C','1B','2B','3B','SS','LF','CF','RF','DH','EH') then
      raise exception 'unknown fielding position %', v_pos using errcode = '22023';
    end if;

    if v_num::int = any(v_orders) then
      raise exception 'batting order % is used twice', v_num::int using errcode = '22023';
    end if;
    if v_player = any(v_players) then
      raise exception 'player % is listed twice', v_player using errcode = '22023';
    end if;

    v_problem := private.lineup_player_problem(p_game_id, p_team_id, v_player);
    if v_problem = 'not_on_roster' then
      raise exception 'player % is not active on this team''s roster in the game''s season', v_player
        using errcode = '22023';
    elsif v_problem = 'other_lineup' then
      raise exception 'player % is already in the other team''s lineup for this game', v_player
        using errcode = '22023';
    end if;

    v_orders    := v_orders || v_num::int;
    v_players   := v_players || v_player;
    v_positions := v_positions || v_pos;
  end loop;

  -- A rostered side's lineup, unless it is being cleared, fills all nine positions (D-122).
  if cardinality(v_positions) > 0 and not private.is_name_only(p_team_id) then
    v_missing := private.missing_fielding_positions(v_positions);
    if cardinality(v_missing) > 0 then
      raise exception 'every fielding position needs a player; missing: %', array_to_string(v_missing, ', ')
        using errcode = '22023';
    end if;
    if exists (select 1 from unnest(v_positions) as u(p) where u.p <> 'EH' group by u.p having count(*) > 1) then
      raise exception 'a fielding position is used more than once' using errcode = '22023';
    end if;
  end if;

  delete from public.lineup_slots s where s.game_id = p_game_id and s.team_id = p_team_id;

  insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
  select p_game_id, p_team_id, u.batting_order, u.player_id, u.fielding_position
    from unnest(v_orders, v_players, v_positions) as u(batting_order, player_id, fielding_position);
end;
$$;

-- start_game (20261104000800) plus the position rule.
create or replace function public.start_game(p_game_id uuid, p_rest_override_reason text default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game    public.games;
  v_event   uuid;
  v_team    uuid;
  v_pitcher uuid;
  v_slot    record;
  v_reason  text;
  v_missing text[];
begin
  -- The row lock serialises concurrent scorers of one game, so two devices
  -- cannot both start it, or both be handed the same seq.
  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  if v_game.status <> 'scheduled' then
    raise exception 'game % is % and cannot be started', p_game_id, v_game.status using errcode = '55000';
  end if;
  if exists (select 1 from public.seasons s where s.id = v_game.season_id and s.archived_at is not null) then
    raise exception 'the game''s season is archived; it cannot be started' using errcode = '55000';
  end if;

  -- Check every rostered side's starting pitcher before writing anything.
  foreach v_team in array array[v_game.home_team_id, v_game.away_team_id] loop
    if not private.is_name_only(v_team)
       and not exists (select 1 from public.lineup_slots
                        where game_id = p_game_id and team_id = v_team and fielding_position = 'P') then
      raise exception 'team % has no pitcher in the lineup', v_team using errcode = '22023';
    end if;
    if not private.is_name_only(v_team) then
      v_missing := private.missing_fielding_positions(array(
        select s.fielding_position from public.lineup_slots s
         where s.game_id = p_game_id and s.team_id = v_team));
      if cardinality(v_missing) > 0 then
        raise exception 'team % lineup is missing fielding positions: %', v_team, array_to_string(v_missing, ', ')
          using errcode = '22023';
      end if;
    end if;
  end loop;

  -- And every side's player: a lineup saved before a transfer (or a
  -- deactivation) cannot start until it is fixed.
  for v_slot in
    select s.team_id, s.player_id from public.lineup_slots s
     where s.game_id = p_game_id
     order by s.team_id, s.batting_order
  loop
    case private.lineup_slot_problem(p_game_id, v_slot.team_id, v_slot.player_id)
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

  -- A rest override: league owner only (42501), 1 to 200 characters (22023).
  v_reason := private.rest_override_reason(p_game_id, p_rest_override_reason);

  -- A name-only side with no lineup bats placeholders 1..9.
  foreach v_team in array array[v_game.home_team_id, v_game.away_team_id] loop
    if private.is_name_only(v_team)
       and not exists (select 1 from public.lineup_slots where game_id = p_game_id and team_id = v_team) then
      perform public.prepare_name_only_lineup(p_game_id, v_team, 9);
    end if;
  end loop;

  v_event := public._new_event(p_game_id, 'game_start', null);

  -- Top of the 1st: the away team bats, the home team fields.
  insert into public.half_innings (game_id, inning_number, half, batting_team_id, fielding_team_id)
  values (p_game_id, 1, 'top', v_game.away_team_id, v_game.home_team_id);

  -- pitching_appearances_rules_guard refuses a resting rostered starter with
  -- no override row (55000 "must rest").
  foreach v_team in array array[v_game.home_team_id, v_game.away_team_id] loop
    if private.is_name_only(v_team) then
      v_pitcher := private.name_only_pitcher(v_team);
    else
      select player_id into v_pitcher from public.lineup_slots
       where game_id = p_game_id and team_id = v_team and fielding_position = 'P'
       order by batting_order limit 1;
      perform private.record_rest_override(p_game_id, v_team, v_pitcher, v_reason);
    end if;
    insert into public.pitching_appearances (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values (p_game_id, v_team, v_pitcher, v_event, 1);
  end loop;

  update public.games set status = 'in_progress' where id = p_game_id;

  return public.get_game_state(p_game_id);
end;
$$;
