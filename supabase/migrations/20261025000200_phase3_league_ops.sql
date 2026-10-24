-- ============================================================
-- Phase 3, Task 2: league operations schema.
-- Tests: supabase/tests/16_phase3_league_ops_test.sql.
--
--   1. Seasons can be archived (seasons.archived_at). A season is never both
--      current and archived. set_current_season and archive_season are the
--      staff RPCs for both flags.
--   2. archived_season_guard: no game or roster entry is added to, or moved
--      into, an archived season, by anyone (55000). Unarchive first.
--   3. games.status gains 'postponed' and 'cancelled'; a forfeit names its
--      winner (games.forfeit_winner_team_id, one of the game's two teams).
--   4. games_update_guard enforces a fixed status transition table for league
--      staff (23514); the non-staff scorer limits are unchanged (42501).
--   5. games_snapshot_ruleset: a game inserted with no snapshot (null or '{}')
--      gets a copy of the league's current ruleset.
--   6. transfer_player: league staff move a player to another team for a
--      season in one call.
--   7. save_lineup: atomically replace one team's starting lineup.
--
-- Conventions as in 20261023000300_league_membership_rpcs.sql: search_path
-- pinned to public, pg_temp; RPC EXECUTE revoked from public and anon and
-- granted to authenticated; trigger functions revoked from everyone. Errors:
-- 42501 not allowed, 22023 bad argument, 55000 wrong state, 23514 integrity.
-- ============================================================

-- ============================================================
-- 1. seasons.archived_at
-- ============================================================
alter table public.seasons
  add column archived_at timestamptz,
  add constraint seasons_current_not_archived check (not (is_current and archived_at is not null));

-- ============================================================
-- 1a. set_current_season(p_season)
--
-- League staff of the season's league only (42501; an unknown season is
-- 42501 too, so the call cannot probe which ids exist). An archived or
-- soft-deleted season cannot be made current (55000). The league's other
-- current season is unset and this one set, in this one transaction; the
-- league row is locked so two concurrent calls are serialised (otherwise the
-- second could hit seasons_one_current_per_league). Making the current season
-- current again is a no-op.
--
-- security definer: seasons_update would allow staff anyway, but the RPC is
-- the one place both rows change together.
-- ============================================================
create function public.set_current_season(p_season uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_league uuid := private.league_of_season(p_season);
  v_season public.seasons%rowtype;
begin
  if auth.uid() is null or v_league is null or not private.is_league_staff(v_league) then
    raise exception 'only league staff may change the current season' using errcode = '42501';
  end if;

  perform 1 from public.leagues l where l.id = v_league for no key update;
  select * into v_season from public.seasons s where s.id = p_season for update;

  if v_season.archived_at is not null or v_season.deleted_at is not null then
    raise exception 'an archived or deleted season cannot be made current' using errcode = '55000';
  end if;

  update public.seasons s set is_current = false
   where s.league_id = v_league and s.is_current and s.id <> p_season;
  update public.seasons s set is_current = true
   where s.id = p_season and not s.is_current;
end;
$$;

revoke all on function public.set_current_season(uuid) from public, anon;
grant execute on function public.set_current_season(uuid) to authenticated;

-- ============================================================
-- 1b. archive_season(p_season, p_archived)
--
-- League staff only (42501, unknown season included). p_archived true sets
-- archived_at (keeping the first time if already archived), false clears it;
-- null is 22023. The current season cannot be archived (55000). Locks the
-- league row first, like set_current_season, so the two cannot interleave.
-- ============================================================
create function public.archive_season(p_season uuid, p_archived boolean)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_league uuid := private.league_of_season(p_season);
  v_season public.seasons%rowtype;
begin
  if auth.uid() is null or v_league is null or not private.is_league_staff(v_league) then
    raise exception 'only league staff may archive a season' using errcode = '42501';
  end if;
  if p_archived is null then
    raise exception 'p_archived must be true or false' using errcode = '22023';
  end if;

  perform 1 from public.leagues l where l.id = v_league for no key update;
  select * into v_season from public.seasons s where s.id = p_season for update;

  if p_archived and v_season.is_current then
    raise exception 'the current season cannot be archived; make another season current first'
      using errcode = '55000';
  end if;

  update public.seasons s
     set archived_at = case when p_archived then coalesce(s.archived_at, now()) end
   where s.id = p_season;
end;
$$;

revoke all on function public.archive_season(uuid, boolean) from public, anon;
grant execute on function public.archive_season(uuid, boolean) to authenticated;

-- ============================================================
-- 2. archived_season_guard on games and roster_entries.
--
-- Fires on INSERT and when season_id changes. Editing a row that is already
-- in an archived season (deactivating a roster entry, correcting a game) is
-- not blocked, so transfer_player's deactivation and set_current_season are
-- unaffected. Applies to every role, the service role included: archiving is
-- a state of the data, not a permission. security definer so the season is
-- read whatever the caller's RLS shows.
-- ============================================================
create function public.archived_season_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if (tg_op = 'INSERT' or new.season_id is distinct from old.season_id)
     and exists (select 1 from public.seasons s where s.id = new.season_id and s.archived_at is not null)
  then
    raise exception 'season % is archived; unarchive it first', new.season_id using errcode = '55000';
  end if;
  return new;
end;
$$;

create trigger archived_season_guard
  before insert or update of season_id on public.games
  for each row execute function public.archived_season_guard();

create trigger archived_season_guard
  before insert or update of season_id on public.roster_entries
  for each row execute function public.archived_season_guard();

-- ============================================================
-- 3. Statuses and forfeits.
--
-- The forfeit winner is checked the way scorer_team_id is (a CHECK against
-- the row's own home and away teams, which are FKs). A winner is present
-- exactly when the game is forfeited.
-- ============================================================
alter table public.games drop constraint games_status_check;
alter table public.games
  add constraint games_status_check check (status in
    ('scheduled','in_progress','final','suspended','forfeited','postponed','cancelled')),
  add column forfeit_winner_team_id uuid,
  add constraint games_forfeit_winner_in_game
    check (forfeit_winner_team_id in (home_team_id, away_team_id)),
  add constraint games_forfeit_winner_iff_forfeited
    check ((status = 'forfeited') = (forfeit_winner_team_id is not null));

-- ============================================================
-- 4. games_update_guard: the status transition table.
--
--   from         allowed next statuses
--   scheduled    in_progress (scorer or staff); postponed, cancelled, forfeited (staff)
--   postponed    scheduled, cancelled (staff)
--   cancelled    scheduled (staff: "restore")
--   in_progress  final (scorer or staff); suspended (staff)
--   suspended    in_progress (staff)
--   final        in_progress (staff: reopen a game ended by mistake)
--   forfeited    none
--
-- The non-staff branch is exactly 20261023000400_phase1_hardening.sql (I2):
-- a scorer who is not league staff may change only status (any new column,
-- forfeit_winner_team_id included, is guarded by the whole-row comparison),
-- and only scheduled -> in_progress or in_progress -> final (42501). Those
-- two moves are rows of the table, so non-staff are a subset of staff (a
-- scorer cannot reopen a final game). League staff, super admins included, may make any move in the table and
-- nothing else (23514). An UPDATE that leaves status unchanged is not a
-- transition, so staff can still correct a final game's venue or a forfeit's
-- winner. postgres and service_role (auth.uid() null) bypass the guard.
-- ============================================================
create or replace function public.games_update_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if not private.is_league_staff(old.league_id) then
    if (to_jsonb(new) - 'status' - 'updated_at')
       is distinct from (to_jsonb(old) - 'status' - 'updated_at')
    then
      raise exception 'only league staff may change a game''s schedule, teams or scorer; scorers may change its status only'
        using errcode = '42501';
    end if;

    if new.status is distinct from old.status
       and (old.status, new.status) not in (('scheduled', 'in_progress'), ('in_progress', 'final'))
    then
      raise exception 'only league staff may move a game from % to %; scorers may only start and end it',
        old.status, new.status
        using errcode = '42501';
    end if;

    return new;
  end if;

  if new.status is distinct from old.status
     and (old.status, new.status) not in (
       ('scheduled',   'in_progress'),
       ('scheduled',   'postponed'),
       ('scheduled',   'cancelled'),
       ('scheduled',   'forfeited'),
       ('postponed',   'scheduled'),
       ('postponed',   'cancelled'),
       ('cancelled',   'scheduled'),
       ('in_progress', 'final'),
       ('in_progress', 'suspended'),
       ('final',       'in_progress'),
       ('suspended',   'in_progress'))
  then
    raise exception 'a game cannot move from % to %', old.status, new.status
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function public.games_update_guard() from public, anon, authenticated;

-- ============================================================
-- 5. games_snapshot_ruleset: freeze the rules on insert.
--
-- When ruleset_snapshot is null or '{}', copy to_jsonb() of the league's
-- current ruleset (leagues.ruleset_id). A league with no ruleset gets '{}'
-- (the column stays not null). A non-empty snapshot is kept as given. Never
-- fires on UPDATE, so editing the rules later changes only new games.
-- security definer so the ruleset is read whatever the caller's RLS shows.
--
-- The column also defaults to '{}', so a client may leave it out of an
-- insert (and the generated types make it optional); the trigger then
-- replaces the default.
-- ============================================================
alter table public.games alter column ruleset_snapshot set default '{}'::jsonb;

create function public.games_snapshot_ruleset()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if new.ruleset_snapshot is null or new.ruleset_snapshot = '{}'::jsonb then
    new.ruleset_snapshot := coalesce(
      (select to_jsonb(r) from public.leagues l
         join public.rulesets r on r.id = l.ruleset_id
        where l.id = new.league_id),
      '{}'::jsonb);
  end if;
  return new;
end;
$$;

create trigger games_snapshot_ruleset
  before insert on public.games
  for each row execute function public.games_snapshot_ruleset();

revoke all on function public.archived_season_guard(),
                       public.games_snapshot_ruleset()
  from public, anon, authenticated;

-- ============================================================
-- 6. transfer_player(p_player, p_to_team, p_season, p_jersey_number, p_primary_position)
--
-- League staff of p_to_team's league only (42501, checked explicitly; an
-- unknown team is 42501 too). The player and season must be in that league,
-- and the player and p_to_team must not be soft-deleted (22023, the same code
-- as "not in this league"). An archived or soft-deleted season is 55000. A
-- player already active on p_to_team that season is 22023. A blank jersey or
-- position counts as not given.
--
-- In one transaction: every live, active entry of the player on another team
-- that season is deactivated (active = false; never deleted), and the player
-- gets a live, active entry on p_to_team: the existing live entry there is
-- reactivated if there is one (roster_entries_unique_active allows only one),
-- otherwise a new one is inserted. Jersey and position default to the old
-- entry's (the most recently updated one), then to the reactivated entry's.
-- Returns the p_to_team entry's id.
--
-- Nothing else changes: lineups and games already played or started keep
-- whoever they had (a transfer never touches a started game).
--
-- security invoker: the roster_entries policies and triggers apply (staff
-- pass them all). The player row is locked so two transfers of one player
-- are serialised.
-- ============================================================
create function public.transfer_player(
  p_player uuid,
  p_to_team uuid,
  p_season uuid,
  p_jersey_number text default null,
  p_primary_position text default null)
returns uuid
language plpgsql
set search_path = public, pg_temp as $$
declare
  v_league uuid := private.league_of_team(p_to_team);
  v_season public.seasons%rowtype;
  v_old    public.roster_entries%rowtype;
  v_target public.roster_entries%rowtype;
  v_jersey text := nullif(btrim(p_jersey_number), '');
  v_pos    text := nullif(btrim(p_primary_position), '');
  v_id     uuid;
begin
  if auth.uid() is null or v_league is null or not private.is_league_staff(v_league) then
    raise exception 'only league staff may transfer players' using errcode = '42501';
  end if;

  if exists (select 1 from public.teams t where t.id = p_to_team and t.deleted_at is not null) then
    raise exception 'team % is deleted', p_to_team using errcode = '22023';
  end if;

  perform 1 from public.players p
   where p.id = p_player and p.league_id = v_league and p.deleted_at is null
     for no key update;
  if not found then
    raise exception 'player % is not a live player of this league', p_player using errcode = '22023';
  end if;

  select * into v_season from public.seasons s where s.id = p_season and s.league_id = v_league;
  if not found then
    raise exception 'season % is not in this league', p_season using errcode = '22023';
  end if;
  if v_season.archived_at is not null or v_season.deleted_at is not null then
    raise exception 'season % is archived or deleted', p_season using errcode = '55000';
  end if;

  if exists (select 1 from public.roster_entries r
              where r.player_id = p_player and r.season_id = p_season and r.team_id = p_to_team
                and r.deleted_at is null and r.active) then
    raise exception 'player % is already active on that team', p_player using errcode = '22023';
  end if;

  select * into v_old from public.roster_entries r
   where r.player_id = p_player and r.season_id = p_season and r.team_id <> p_to_team
     and r.deleted_at is null and r.active
   order by r.updated_at desc, r.created_at desc, r.id
   limit 1;

  update public.roster_entries r set active = false
   where r.player_id = p_player and r.season_id = p_season and r.team_id <> p_to_team
     and r.deleted_at is null and r.active;

  select * into v_target from public.roster_entries r
   where r.player_id = p_player and r.season_id = p_season and r.team_id = p_to_team
     and r.deleted_at is null;

  if found then
    update public.roster_entries r
       set active = true,
           jersey_number    = coalesce(v_jersey, v_old.jersey_number, v_target.jersey_number),
           primary_position = coalesce(v_pos, v_old.primary_position, v_target.primary_position)
     where r.id = v_target.id
    returning r.id into v_id;
  else
    insert into public.roster_entries (team_id, season_id, player_id, jersey_number, primary_position, active)
    values (p_to_team, p_season, p_player,
            coalesce(v_jersey, v_old.jersey_number),
            coalesce(v_pos, v_old.primary_position),
            true)
    returning id into v_id;
  end if;

  return v_id;
end;
$$;

revoke all on function public.transfer_player(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.transfer_player(uuid, uuid, uuid, text, text) to authenticated;

-- ============================================================
-- 7. save_lineup(p_game_id, p_team_id, p_slots)
--
-- Replaces the team's starting lineup for the game with p_slots, a JSON
-- array of {batting_order, player_id, fielding_position} (other keys are
-- ignored; an empty array clears the lineup). In order:
--   42501  the caller may not edit that lineup (private.can_edit_lineup);
--   55000  the game is not 'scheduled' (lineups lock at the first pitch, and
--          for postponed, cancelled and forfeited games);
--   22023  p_slots is not an array of objects; a batting_order that is not a
--          whole number from 1 to 32767; a player_id that is not a uuid; a
--          position that is not one of the eleven; a repeated batting order or
--          player.
-- The old slots are deleted and the new ones inserted in this one
-- transaction, so any failure (including the integrity triggers' 23514 for a
-- team not in the game or a player from another league) leaves the previous
-- lineup intact.
--
-- security invoker: the lineup_slots policies (can_edit_lineup and
-- game_is_scheduled) still apply to the delete and the inserts; the explicit
-- checks only give clear errors.
-- ============================================================
create function public.save_lineup(p_game_id uuid, p_team_id uuid, p_slots jsonb)
returns void
language plpgsql
set search_path = public, pg_temp as $$
declare
  v_slot      jsonb;
  v_num       numeric;
  v_player    uuid;
  v_pos       text;
  v_orders    int[]  := '{}';
  v_players   uuid[] := '{}';
  v_positions text[] := '{}';
begin
  if auth.uid() is null or not private.can_edit_lineup(p_game_id, p_team_id) then
    raise exception 'you may not edit this lineup' using errcode = '42501';
  end if;
  if not private.game_is_scheduled(p_game_id) then
    raise exception 'lineups can be changed only while the game is scheduled' using errcode = '55000';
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

revoke all on function public.save_lineup(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_lineup(uuid, uuid, jsonb) to authenticated;
