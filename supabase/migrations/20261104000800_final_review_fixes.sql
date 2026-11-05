-- ============================================================
-- Simple leagues (v2), final review fixes.
-- Tests: supabase/tests/48_final_review_fixes_test.sql.
--
--  1. I-1: a name-only side's lineup holds only its own players: the team's
--     placeholders, and its light players with a live roster entry in the
--     game's season. private.name_only_roster_problem and
--     private.lineup_slot_problem; the lineup_slots_name_only_guard trigger
--     (signed-in users, 22023); start_game and games_start_guard check
--     name-only sides too (same 55000 codes as rostered sides).
--  2. I-2 (D-105): teams_kind_guard also refuses any kind change while the
--     team has a scheduled, in-progress or suspended game (55000).
--  3. M-1: redeem_invite refuses an invite with no creator (22023).
--  4. M-5: players_placeholder_guard pins a placeholder's names (42501).
-- ============================================================

-- ============================================================
-- 1. Name-only lineup players
-- ============================================================
create function private.name_only_roster_problem(p_game uuid, p_team uuid, p_player uuid)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  select case
    when exists (select 1 from public.players p
                  where p.id = p_player and p.placeholder_team_id = p_team and p.deleted_at is null)
      then null
    when exists (
      select 1
        from public.games g
        join public.roster_entries r on r.season_id = g.season_id
        join public.players p on p.id = r.player_id
       where g.id = p_game
         and r.team_id = p_team
         and r.player_id = p_player
         and r.deleted_at is null
         and p.light
         and p.deleted_at is null)
      then null
    else 'not_on_roster'
  end;
$$;

revoke all on function private.name_only_roster_problem(uuid, uuid, uuid) from public, anon;
grant execute on function private.name_only_roster_problem(uuid, uuid, uuid) to authenticated;

-- Why a lineup slot's player is refused: a rostered side uses
-- lineup_player_problem; a name-only side admits its placeholders and light
-- players, and still refuses a player in both lineups.
create function private.lineup_slot_problem(p_game uuid, p_team uuid, p_player uuid)
returns text language sql stable
set search_path = public, pg_temp as $$
  select case
    when private.is_name_only(p_team) then
      coalesce(
        private.name_only_roster_problem(p_game, p_team, p_player),
        case when exists (
          select 1 from public.lineup_slots s
           where s.game_id = p_game and s.team_id <> p_team and s.player_id = p_player)
          then 'other_lineup' end)
    else private.lineup_player_problem(p_game, p_team, p_player)
  end;
$$;

revoke all on function private.lineup_slot_problem(uuid, uuid, uuid) from public, anon;
grant execute on function private.lineup_slot_problem(uuid, uuid, uuid) to authenticated;

-- Direct writes: a signed-in client cannot put a stranger in a name-only
-- slot. Security invoker, so the definer scoring functions (current_user is
-- the owner) and SQL / the service role (no auth.uid()) are not bound.
create function public.lineup_slots_name_only_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or current_user <> 'authenticated' then
    return new;
  end if;
  if private.is_name_only(new.team_id)
     and private.name_only_roster_problem(new.game_id, new.team_id, new.player_id) is not null then
    raise exception 'player % is not one of team %''s placeholders or light players', new.player_id, new.team_id
      using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger lineup_slots_name_only_guard
  before insert or update of team_id, player_id on public.lineup_slots
  for each row execute function public.lineup_slots_name_only_guard();

revoke all on function public.lineup_slots_name_only_guard() from public, anon, authenticated;

-- ============================================================
-- 1b. start_game and games_start_guard (20261104000400): every side's
--     players are checked, name-only sides through lineup_slot_problem.
-- ============================================================
create or replace function public.start_game(p_game_id uuid, p_rest_override_reason text default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game    public.games;
  v_event   uuid;
  v_team    uuid;
  v_pitcher uuid;
  v_slot    record;
  v_reason  text;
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

create or replace function public.games_start_guard()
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
    if private.is_name_only(v_team) then
      if not exists (select 1 from public.lineup_slots where game_id = new.id and team_id = v_team) then
        raise exception 'team % has no lineup', v_team using errcode = '22023';
      end if;
    elsif not exists (select 1 from public.lineup_slots
                       where game_id = new.id and team_id = v_team and fielding_position = 'P') then
      raise exception 'team % has no pitcher in the lineup', v_team using errcode = '22023';
    end if;
  end loop;

  for v_slot in
    select s.team_id, s.player_id from public.lineup_slots s
     where s.game_id = new.id
     order by s.team_id, s.batting_order
  loop
    case private.lineup_slot_problem(new.id, v_slot.team_id, v_slot.player_id)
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

-- ============================================================
-- 2. redeem_invite (20261104000200): an invite with no creator cannot grant
--    anything (22023). Same signature, grants kept.
-- ============================================================
create or replace function public.redeem_invite(p_code text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_inv     public.invites;
  v_current text;
  v_changed boolean;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select * into v_inv from public.invites i
   where i.code = upper(regexp_replace(p_code, '^\s+|\s+$', '', 'g'))
   for update;
  if not found then
    raise exception 'invite code not recognised' using errcode = '22023';
  end if;
  if v_inv.revoked_at is not null then
    raise exception 'this invite has been revoked' using errcode = '22023';
  end if;
  if v_inv.expires_at <= now() then
    raise exception 'this invite has expired' using errcode = '22023';
  end if;
  if v_inv.use_count >= v_inv.max_uses then
    raise exception 'this invite has been used up' using errcode = '22023';
  end if;
  if not exists (select 1 from public.leagues l where l.id = v_inv.league_id and l.deleted_at is null) then
    raise exception 'this invite is for a league that no longer exists' using errcode = '22023';
  end if;
  if v_inv.created_by is null
     or not private.invite_creator_can_grant(v_inv.created_by, v_inv.league_id, v_inv.role) then
    raise exception 'this invite is no longer valid: its creator can no longer grant that role'
      using errcode = '22023';
  end if;

  select m.role into v_current from public.league_memberships m
   where m.league_id = v_inv.league_id and m.user_id = v_uid;
  v_changed := coalesce(private.league_role_rank(v_current), 0) < private.league_role_rank(v_inv.role);
  if v_changed then
    insert into public.league_memberships (league_id, user_id, role)
    values (v_inv.league_id, v_uid, v_inv.role)
    on conflict (league_id, user_id) do update set role = excluded.role;
    update public.invites set use_count = use_count + 1 where id = v_inv.id;
  end if;

  return jsonb_build_object('league_id', v_inv.league_id,
                            'role',      case when v_changed then v_inv.role else v_current end,
                            'changed',   v_changed);
end;
$$;


-- ============================================================
-- 3. teams_kind_guard (20261104000600) and players_placeholder_guard
--    Same signatures; the triggers and revokes stay.
-- ============================================================
create or replace function public.teams_kind_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or current_user <> 'authenticated' then
    return new;
  end if;
  -- D-105: no kind change under a game that is still to be played or scored.
  if new.kind is distinct from old.kind
     and exists (select 1 from public.games g
                  where (g.home_team_id = new.id or g.away_team_id = new.id)
                    and g.deleted_at is null
                    and g.status in ('scheduled', 'in_progress', 'suspended')) then
    raise exception 'a team with a scheduled, in-progress or suspended game cannot change kind'
      using errcode = '55000';
  end if;
  if old.kind = 'rostered' and new.kind = 'name_only'
     and (exists (select 1 from public.roster_entries r where r.team_id = new.id)
          or exists (select 1 from public.games g
                      where g.home_team_id = new.id or g.away_team_id = new.id)) then
    raise exception 'a team with a roster or games cannot become name-only'
      using errcode = '55000';
  end if;
  return new;
end;
$$;

create or replace function public.players_placeholder_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or current_user <> 'authenticated' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.light or new.placeholder_team_id is not null or new.placeholder_slot is not null then
      raise exception 'light and placeholder players are made by the scoring functions only'
        using errcode = '42501';
    end if;
  else
    if new.light is distinct from old.light
       or new.placeholder_team_id is distinct from old.placeholder_team_id
       or new.placeholder_slot is distinct from old.placeholder_slot then
      raise exception 'a player''s light and placeholder flags cannot be changed'
        using errcode = '42501';
    end if;
    if old.placeholder_team_id is not null then
      if new.deleted_at is distinct from old.deleted_at then
        raise exception 'a placeholder player cannot be deleted'
          using errcode = '42501';
      end if;
      -- M-5: the name is the placeholder's identity too.
      if new.first_name is distinct from old.first_name or new.last_name is distinct from old.last_name then
        raise exception 'a placeholder player''s name cannot be changed'
          using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end;
$$;
