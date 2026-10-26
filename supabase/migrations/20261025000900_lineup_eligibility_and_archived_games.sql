-- ============================================================
-- Phase 3 final review fixes (.superpowers/sdd/2026-10-24-phase3-league-ops/
-- final-review.md: I1, Minor 1, Minor 9).
-- Tests: supabase/tests/24_lineup_eligibility_test.sql.
--
-- 1. private.lineup_player_problem(p_game, p_team, p_player): why a player
--    may not be in a team's lineup for a game, or null when they may. They
--    must have a live, active roster entry on that team in the game's season
--    (and be a live player), and must not be in the other team's lineup for
--    the game. A transfer deactivates the old entry, so a player transferred
--    after a lineup was saved stops being eligible for the old team at once.
--    security invoker: it reads only what the caller's RLS shows, and every
--    caller (save_lineup, start_game) is a member of the game's league.
--
-- 2. private.game_lineup_writable(p_game, p_clearing): whether lineup_slots
--    of a game may be written. Only while the game is 'scheduled', or, when
--    clearing (a delete), while it is 'postponed' too, so the advice "clear
--    both lineups first" works for a postponed game whose teams must change.
--    Never for a game in an archived season. The lineup_slots policies use it
--    in place of private.game_is_scheduled (kept: nothing else changes).
--
-- 3. save_lineup: an archived season is 55000; a postponed game accepts only
--    an empty array (a clear); a player who is not eligible (1) is 22023
--    with the reason in the message. Grants and search_path as before.
--
-- 4. start_game: an archived season is 55000; once every side has a pitcher,
--    any slot whose player is not eligible (1) is 55000 ("… fix the lineup
--    first"), before anything is written. A lineup saved before a transfer
--    therefore cannot start until it is fixed.
--
-- 5. games_archived_start_guard (AFTER UPDATE OF status on games,
--    scheduled -> in_progress): a game in an archived season cannot be
--    started by any writer, the service role included (55000), like
--    archived_season_guard. AFTER, so a caller the policy or games_update_guard
--    refuses still gets their own 42501 first.
--
-- 6. private.can_edit_lineup: each team's own manager or team admin edits its
--    lineup, and league staff edit either; the scorer team's staff no longer
--    edit the opponent's (the product owner's decision).
--
-- 7. games_update_snapshot_ruleset: the ruleset snapshot is taken again when
--    a game starts (the product owner's decision).
-- ============================================================

-- ============================================================
-- 1. private.lineup_player_problem
-- ============================================================
create function private.lineup_player_problem(p_game uuid, p_team uuid, p_player uuid)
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
    when exists (
      select 1 from public.lineup_slots s
       where s.game_id = p_game and s.team_id <> p_team and s.player_id = p_player)
      then 'other_lineup'
  end;
$$;

revoke all on function private.lineup_player_problem(uuid, uuid, uuid) from public, anon;
grant execute on function private.lineup_player_problem(uuid, uuid, uuid) to authenticated;

-- ============================================================
-- 2. private.game_lineup_writable and the lineup_slots policies
-- ============================================================
create function private.game_lineup_writable(p_game uuid, p_clearing boolean)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce((
    select (g.status = 'scheduled' or (p_clearing and g.status = 'postponed'))
           and s.archived_at is null
      from public.games g
      join public.seasons s on s.id = g.season_id
     where g.id = p_game), false);
$$;

revoke all on function private.game_lineup_writable(uuid, boolean) from public, anon;
grant execute on function private.game_lineup_writable(uuid, boolean) to authenticated;

drop policy lineup_slots_insert on public.lineup_slots;
drop policy lineup_slots_update on public.lineup_slots;
drop policy lineup_slots_delete on public.lineup_slots;

create policy lineup_slots_insert on public.lineup_slots for insert to authenticated
  with check (private.can_edit_lineup(game_id, team_id) and private.game_lineup_writable(game_id, false));
create policy lineup_slots_update on public.lineup_slots for update to authenticated
  using (private.can_edit_lineup(game_id, team_id) and private.game_lineup_writable(game_id, false))
  with check (private.can_edit_lineup(game_id, team_id) and private.game_lineup_writable(game_id, false));
create policy lineup_slots_delete on public.lineup_slots for delete to authenticated
  using (private.can_edit_lineup(game_id, team_id) and private.game_lineup_writable(game_id, true));

-- ============================================================
-- 3. save_lineup
--
-- In order:
--   42501  the caller may not edit that lineup (private.can_edit_lineup);
--   55000  the game's season is archived; or the game is not 'scheduled'
--          (a 'postponed' game accepts only [], which clears the lineup);
--   22023  p_slots is not an array of objects; a batting_order that is not a
--          whole number from 1 to 32767; a player_id that is not a uuid; a
--          position that is not one of the eleven; a repeated batting order or
--          player; a player not active on this team's roster in the game's
--          season, or already in the other team's lineup for this game.
-- The old slots are deleted and the new ones inserted in one transaction.
-- ============================================================
create or replace function public.save_lineup(p_game_id uuid, p_team_id uuid, p_slots jsonb)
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
begin
  if auth.uid() is null or not private.can_edit_lineup(p_game_id, p_team_id) then
    raise exception 'you may not edit this lineup' using errcode = '42501';
  end if;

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

  delete from public.lineup_slots s where s.game_id = p_game_id and s.team_id = p_team_id;

  insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
  select p_game_id, p_team_id, u.batting_order, u.player_id, u.fielding_position
    from unnest(v_orders, v_players, v_positions) as u(batting_order, player_id, fielding_position);
end;
$$;

-- ============================================================
-- 4. start_game (20261023000200_role_based_access.sql plus the season and
--    lineup eligibility checks).
-- ============================================================
create or replace function public.start_game(p_game_id uuid)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game    public.games;
  v_event   uuid;
  v_team    uuid;
  v_pitcher uuid;
  v_slot    record;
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

  -- Check every starting pitcher before writing anything.
  foreach v_team in array array[v_game.home_team_id, v_game.away_team_id] loop
    if not exists (select 1 from public.lineup_slots
                    where game_id = p_game_id and team_id = v_team and fielding_position = 'P') then
      raise exception 'team % has no pitcher in the lineup', v_team using errcode = '22023';
    end if;
  end loop;

  -- And every player: a lineup saved before a transfer (or a deactivation)
  -- cannot start until it is fixed.
  for v_slot in
    select s.team_id, s.player_id from public.lineup_slots s
     where s.game_id = p_game_id order by s.team_id, s.batting_order
  loop
    case private.lineup_player_problem(p_game_id, v_slot.team_id, v_slot.player_id)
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

  v_event := public._new_event(p_game_id, 'game_start', null);

  -- Top of the 1st: the away team bats, the home team fields.
  insert into public.half_innings (game_id, inning_number, half, batting_team_id, fielding_team_id)
  values (p_game_id, 1, 'top', v_game.away_team_id, v_game.home_team_id);

  foreach v_team in array array[v_game.home_team_id, v_game.away_team_id] loop
    select player_id into v_pitcher from public.lineup_slots
     where game_id = p_game_id and team_id = v_team and fielding_position = 'P'
     order by batting_order limit 1;
    insert into public.pitching_appearances (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values (p_game_id, v_team, v_pitcher, v_event, 1);
  end loop;

  update public.games set status = 'in_progress' where id = p_game_id;

  return public.get_game_state(p_game_id);
end;
$$;

-- ============================================================
-- 5. games_archived_start_guard
-- ============================================================
create function public.games_archived_start_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.seasons s where s.id = new.season_id and s.archived_at is not null) then
    raise exception 'season % is archived; a game in it cannot be started', new.season_id
      using errcode = '55000';
  end if;
  return null;
end;
$$;

create trigger games_archived_start_guard
  after update of status on public.games
  for each row
  when (old.status = 'scheduled' and new.status = 'in_progress')
  execute function public.games_archived_start_guard();

revoke all on function public.games_archived_start_guard() from public, anon, authenticated;

-- ============================================================
-- 6. private.can_edit_lineup: each team edits only its own lineup, plus
--    league staff (the product owner's decision at the Phase 3 final review;
--    D-43). Until now the game's scorer (the scorer team's manager or team
--    admin) could edit both lineups. Now: the team must play in the game, and
--    the caller must be that team's manager or team admin, or league staff of
--    its league (private.is_team_staff; super admins count as staff). Used by
--    save_lineup and the lineup_slots write policies; scoring and starting a
--    game still follow private.can_score_game. Same signature, so the grants
--    and the policies that call it are kept.
-- ============================================================
create or replace function private.can_edit_lineup(p_game uuid, p_team uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(
    (select p_team in (g.home_team_id, g.away_team_id) and private.is_team_staff(p_team)
       from public.games g where g.id = p_game),
    false);
$$;

-- ============================================================
-- 7. games_update_snapshot_ruleset (BEFORE UPDATE OF status on games,
--    scheduled -> in_progress): the ruleset snapshot is taken again when the
--    game starts (the product owner's decision; D-26), so a scheduled game
--    picks up rule edits made after it was created. A game already started
--    (in progress, suspended, final) keeps its snapshot: this fires only on
--    the start, and editing the rules never touches games. A league with no
--    ruleset keeps the snapshot the game has.
--
--    A trigger rather than a line in start_game, so a plain status update
--    (staff, the service role) re-snapshots too. Its name sorts after
--    games_update_guard (BEFORE row triggers fire in name order): the guard
--    compares the row a non-staff scorer sends with the old one, and must see
--    only the status change they made, not this trigger's. security definer so
--    the ruleset is read whatever the caller's RLS shows. Applies to every
--    writer, the service role included.
-- ============================================================
create function public.games_update_snapshot_ruleset()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  new.ruleset_snapshot := coalesce(
    (select to_jsonb(r) from public.leagues l
       join public.rulesets r on r.id = l.ruleset_id
      where l.id = new.league_id),
    new.ruleset_snapshot);
  return new;
end;
$$;

create trigger games_update_snapshot_ruleset
  before update of status on public.games
  for each row
  when (old.status = 'scheduled' and new.status = 'in_progress')
  execute function public.games_update_snapshot_ruleset();

revoke all on function public.games_update_snapshot_ruleset() from public, anon, authenticated;
