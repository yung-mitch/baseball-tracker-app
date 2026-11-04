-- ============================================================
-- Simple leagues (v2), Task 5: light roster, naming slots and adding slots
-- (docs/superpowers/specs/2026-11-04-simple-leagues-design.md, "Light
-- roster" and "Calls made after review"; D-92, D-93, D-94).
-- Tests: supabase/tests/45_light_roster_test.sql.
--
--  1. substitutions.sub_type adds 'add_slot'; _lineup counts the batting
--     orders that a live add_slot adds beyond the starting slots, so
--     _lineup_slot_after and _current_batter cycle through them.
--  2. private.pending_version_bumps and games_update_guard: the one allowed
--     state_version change that is not an event, made only by
--     name_lineup_slot.
--  3. public.name_lineup_slot: name a name-only side's slot with a light
--     player, re-crediting that slot's earlier rows in this game only.
--  4. public.add_lineup_slot: a substitution event that adds slot n+1.
--  5. public.light_roster: a name-only team's quick picks.
--
-- Light players need no change to private.roster_player_problem: naming a
-- slot gives the player a live, active roster entry on the team in the
-- game's season, which is what it already admits (so substitute and the
-- lineup checks admit them too).
-- ============================================================

-- ============================================================
-- 1. add_slot, and _lineup with added slots.
-- ============================================================
alter table public.substitutions drop constraint substitutions_sub_type_check;
alter table public.substitutions add constraint substitutions_sub_type_check check (sub_type in
  ('pinch_hit','pinch_run','defensive','pitching_change','courtesy_runner','re_entry','add_slot'));

comment on column public.substitutions.sub_type is
  'add_slot (since 20261104000500): add_lineup_slot adds batting order n+1 to a name-only side; player_out_id null, player_in_id its placeholder (or the light player it was named to).';

-- 20261016000300_undo_sub_end.sql plus the added slots. Same signature, so
-- grants are kept.
create or replace function public._lineup(p_game_id uuid, p_team_id uuid)
returns table (batting_order smallint, player_id uuid)
language sql stable set search_path = public, pg_temp as $$
  with orders as (
    select ls.batting_order, ls.player_id
      from public.lineup_slots ls
     where ls.game_id = p_game_id and ls.team_id = p_team_id
    union
    select s.batting_order, null::uuid
      from public.substitutions s
      join public.game_events e on e.id = s.event_id and e.undone_at is null
     where s.game_id = p_game_id and s.team_id = p_team_id and s.sub_type = 'add_slot'
       and not exists (select 1 from public.lineup_slots ls
                        where ls.game_id = p_game_id and ls.team_id = p_team_id
                          and ls.batting_order = s.batting_order)
  )
  select o.batting_order,
         coalesce((select s.player_in_id
                     from public.substitutions s
                     join public.game_events e on e.id = s.event_id and e.undone_at is null
                    where s.game_id = p_game_id and s.team_id = p_team_id
                      and s.batting_order = o.batting_order
                      and s.sub_type <> 'courtesy_runner'
                    order by e.seq desc
                    limit 1), o.player_id)
    from orders o;
$$;

-- No opponent substitutions on a name-only side (spec, "Calls made after
-- review"): its only lineup change is add_slot, and naming a slot swaps in a
-- player. Every writer, substitute included (22023).
create function public.substitutions_name_only_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if new.sub_type <> 'add_slot' and private.is_name_only(new.team_id) then
    raise exception 'a name-only team has no substitutions; add a slot or name one instead'
      using errcode = '22023';
  end if;
  if new.sub_type = 'add_slot' and not private.is_name_only(new.team_id) then
    raise exception 'only a name-only team adds slots' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger substitutions_name_only_guard
  before insert or update of sub_type, team_id on public.substitutions
  for each row execute function public.substitutions_name_only_guard();

revoke all on function public.substitutions_name_only_guard() from public, anon, authenticated;

-- ============================================================
-- 2. The version bump that is not an event.
--    A row here, for this game and this transaction, lets games_update_guard
--    accept exactly one state_version + 1 with nothing else changed. Only
--    name_lineup_slot (security definer) writes it, and it deletes the row
--    in the same statement sequence. Clients have no grant on the table.
-- ============================================================
create table private.pending_version_bumps (
  game_id uuid   not null references public.games(id) on delete cascade,
  txid    bigint not null default txid_current(),
  primary key (game_id, txid)
);

revoke all on table private.pending_version_bumps from public, anon, authenticated;

create function private.version_bump_pending(p_game uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (select 1 from private.pending_version_bumps b
                  where b.game_id = p_game and b.txid = txid_current());
$$;

revoke all on function private.version_bump_pending(uuid) from public, anon;
grant execute on function private.version_bump_pending(uuid) to authenticated;

-- games_update_guard (20261026000500_game_completion.sql plus the pending
-- bump). Same signature, so the trigger is kept.
create or replace function public.games_update_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  -- state_version moves only through game_events_bump_version, whose own
  -- update runs one trigger level down (D-47), or through name_lineup_slot's
  -- pending bump: one step up, nothing else changed (D-93). Everyone else is
  -- refused, league staff and super admins included.
  if new.state_version is distinct from old.state_version and pg_trigger_depth() < 2 then
    if new.state_version = old.state_version + 1
       and (to_jsonb(new) - 'updated_at' - 'state_version') = (to_jsonb(old) - 'updated_at' - 'state_version')
       and private.version_bump_pending(new.id) then
      return new;
    end if;
    raise exception 'a game''s state_version changes only when its events do'
      using errcode = '42501';
  end if;

  if not private.is_league_staff(old.league_id) then
    if (to_jsonb(new) - 'status' - 'updated_at' - 'state_version')
       is distinct from (to_jsonb(old) - 'status' - 'updated_at' - 'state_version')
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
       ('in_progress', 'forfeited'),
       ('final',       'in_progress'),
       ('final',       'forfeited'),
       ('suspended',   'in_progress'),
       ('suspended',   'forfeited'))
  then
    raise exception 'a game cannot move from % to %', old.status, new.status
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function public.games_update_guard() from public, anon, authenticated;

-- ============================================================
-- 3. public.name_lineup_slot
--   42501  not signed in, or not a scorer or owner of the game's league;
--   P0002  game not found;
--   40001  stale p_expected_version;
--   55000  the game is not scheduled or in progress, or its season is
--          archived;
--   22023  the team not in the game or not name_only; a slot below 0, or
--          not in the team's lineup (slot 0 only once the game has
--          started); a pick that is not a live light player of the team,
--          or a pick with a name; no pick and no name or jersey; the player
--          already holds another slot of this game.
-- Slot 0 is the side's pitcher, slots 1..n its batting orders. A player may
-- hold one batting slot and the pitcher slot (D-92).
-- ============================================================
create function public.name_lineup_slot(
  p_game_id          uuid,
  p_team_id          uuid,
  p_slot             int,
  p_expected_version bigint,
  p_player_id        uuid default null,
  p_first_name       text default null,
  p_last_name        text default null,
  p_jersey           text default null)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_game   public.games;
  v_first  text := nullif(private.trim_name(p_first_name), '');
  v_last   text := nullif(private.trim_name(p_last_name), '');
  v_jersey text := nullif(private.trim_name(p_jersey), '');
  v_from   uuid;
  v_to     uuid;
  v_entry  uuid;
begin
  if auth.uid() is null or not private.can_score_game(p_game_id) then
    raise exception 'you may not score this game' using errcode = '42501';
  end if;

  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  perform private.check_game_version(p_game_id, p_expected_version);
  if v_game.status not in ('scheduled', 'in_progress') then
    raise exception 'game % is % and its slots cannot be named', p_game_id, v_game.status using errcode = '55000';
  end if;
  if exists (select 1 from public.seasons s where s.id = v_game.season_id and s.archived_at is not null) then
    raise exception 'the game''s season is archived; its slots cannot be named' using errcode = '55000';
  end if;
  if p_team_id is null or p_team_id not in (v_game.home_team_id, v_game.away_team_id) then
    raise exception 'team % is not in game %', p_team_id, p_game_id using errcode = '22023';
  end if;
  if not private.is_name_only(p_team_id) then
    raise exception 'team % is not a name-only team', p_team_id using errcode = '22023';
  end if;
  if p_slot is null or p_slot < 0 then
    raise exception 'a slot is 0 (the pitcher) or a batting order' using errcode = '22023';
  end if;

  -- Who holds the slot now: the starting row, or the live add_slot.
  if p_slot = 0 then
    select a.pitcher_id into v_from
      from public.pitching_appearances a
      join public.game_events e on e.id = a.entered_event_id
     where a.game_id = p_game_id and a.team_id = p_team_id
     order by e.seq, a.created_at
     limit 1;
    if v_from is null then
      raise exception 'the pitcher slot can be named once the game has started' using errcode = '22023';
    end if;
  else
    select ls.player_id into v_from from public.lineup_slots ls
     where ls.game_id = p_game_id and ls.team_id = p_team_id and ls.batting_order = p_slot;
    if v_from is null then
      select s.player_in_id into v_from
        from public.substitutions s
        join public.game_events e on e.id = s.event_id and e.undone_at is null
       where s.game_id = p_game_id and s.team_id = p_team_id
         and s.sub_type = 'add_slot' and s.batting_order = p_slot
       order by e.seq desc limit 1;
    end if;
    if v_from is null then
      raise exception 'slot % is not in team %''s lineup', p_slot, p_team_id using errcode = '22023';
    end if;
  end if;

  -- The player: a pick, or a new light player.
  if p_player_id is not null then
    if v_first is not null or v_last is not null then
      raise exception 'a picked player keeps his name; give a name only for a new player' using errcode = '22023';
    end if;
    if not exists (select 1 from public.players p
                    join public.roster_entries r on r.player_id = p.id
                   where p.id = p_player_id and p.light and p.deleted_at is null
                     and r.team_id = p_team_id and r.deleted_at is null) then
      raise exception 'player % is not a light-roster player of team %', p_player_id, p_team_id
        using errcode = '22023';
    end if;
    v_to := p_player_id;
  elsif v_first is null and v_last is null and v_jersey is null then
    raise exception 'give a name or a jersey number, or pick a player' using errcode = '22023';
  end if;

  if v_to is not null and v_to = v_from then
    if v_jersey is not null then
      update public.roster_entries r set jersey_number = v_jersey
       where r.player_id = v_to and r.team_id = p_team_id and r.season_id = v_game.season_id
         and r.deleted_at is null;
    end if;
    return v_to;
  end if;

  -- One player, one slot of this game (the pitcher slot aside, D-92).
  if v_to is not null and (
       exists (select 1 from public.lineup_slots ls
                where ls.game_id = p_game_id and ls.player_id = v_to
                  and not (ls.team_id = p_team_id and (ls.batting_order = p_slot or p_slot = 0)))
       or exists (select 1 from public.substitutions s
                    join public.game_events e on e.id = s.event_id and e.undone_at is null
                   where s.game_id = p_game_id and s.player_in_id = v_to and s.sub_type <> 'courtesy_runner'
                     and not (s.team_id = p_team_id
                              and (s.batting_order = p_slot or p_slot = 0 or s.sub_type = 'pitching_change')))
       or exists (select 1 from public.plate_appearances pa
                   where pa.game_id = p_game_id and pa.batter_id = v_to
                     and pa.batting_order <> p_slot and p_slot <> 0)
       or exists (select 1 from public.pitching_appearances a
                   where a.game_id = p_game_id and a.pitcher_id = v_to
                     and (a.team_id <> p_team_id or p_slot = 0))) then
    raise exception 'player % already holds another slot in this game', v_to using errcode = '22023';
  end if;

  if v_to is null then
    insert into public.players (league_id, first_name, last_name, light)
    values (v_game.league_id, v_first, v_last, true)
    returning id into v_to;
  end if;

  -- A roster entry on the team in the game's season.
  select r.id into v_entry from public.roster_entries r
   where r.player_id = v_to and r.team_id = p_team_id and r.season_id = v_game.season_id
     and r.deleted_at is null;
  if v_entry is null then
    -- A pick with no jersey keeps the one from his latest entry on the team.
    insert into public.roster_entries (team_id, season_id, player_id, jersey_number, active)
    values (p_team_id, v_game.season_id, v_to,
            coalesce(v_jersey,
                     (select r.jersey_number from public.roster_entries r
                       where r.player_id = v_to and r.team_id = p_team_id and r.deleted_at is null
                         and r.jersey_number is not null
                       order by r.updated_at desc, r.created_at desc limit 1)),
            true);
  else
    update public.roster_entries r
       set active = true, jersey_number = coalesce(v_jersey, r.jersey_number)
     where r.id = v_entry;
  end if;

  -- Re-credit this game's rows only (placeholders are shared across games).
  if p_slot = 0 then
    update public.pitching_appearances set pitcher_id = v_to
     where game_id = p_game_id and team_id = p_team_id and pitcher_id = v_from;
    update public.plate_appearances pa set pitcher_id = v_to
      from public.half_innings hi
     where pa.game_id = p_game_id and hi.id = pa.half_inning_id
       and hi.fielding_team_id = p_team_id and pa.pitcher_id = v_from;
    update public.substitutions set player_in_id = v_to
     where game_id = p_game_id and team_id = p_team_id and sub_type = 'pitching_change' and player_in_id = v_from;
    update public.substitutions set player_out_id = v_to
     where game_id = p_game_id and team_id = p_team_id and sub_type = 'pitching_change' and player_out_id = v_from;
  else
    update public.lineup_slots set player_id = v_to
     where game_id = p_game_id and team_id = p_team_id and batting_order = p_slot and player_id = v_from;
    update public.plate_appearances pa set batter_id = v_to
      from public.half_innings hi
     where pa.game_id = p_game_id and hi.id = pa.half_inning_id
       and hi.batting_team_id = p_team_id and pa.batting_order = p_slot and pa.batter_id = v_from;
    update public.runner_advances ra set runner_id = v_to
      from public.plays pl
      join public.game_events e on e.id = pl.event_id
      join public.half_innings hi on hi.id = e.half_inning_id
     where ra.play_id = pl.id and pl.game_id = p_game_id
       and hi.batting_team_id = p_team_id and ra.runner_id = v_from;
    update public.substitutions set player_in_id = v_to
     where game_id = p_game_id and team_id = p_team_id and batting_order = p_slot and player_in_id = v_from;
    update public.substitutions set player_out_id = v_to
     where game_id = p_game_id and team_id = p_team_id and batting_order = p_slot and player_out_id = v_from;
  end if;

  -- Other scorers' copies are now stale: one version step, no event (D-93).
  insert into private.pending_version_bumps (game_id) values (p_game_id);
  update public.games set state_version = state_version + 1 where id = p_game_id;
  delete from private.pending_version_bumps where game_id = p_game_id and txid = txid_current();

  return v_to;
end;
$$;

revoke all on function public.name_lineup_slot(uuid, uuid, int, bigint, uuid, text, text, text) from public, anon;
grant execute on function public.name_lineup_slot(uuid, uuid, int, bigint, uuid, text, text, text) to authenticated;

-- ============================================================
-- 4. public.add_lineup_slot
--   42501  not signed in, or not a scorer or owner of the game's league;
--   P0002  game not found;
--   40001  stale p_expected_version;
--   55000  the game is not in progress;
--   22023  the team not in the game or not name_only; already 30 slots.
-- Writes a substitution event: sub_type add_slot, player_out_id null,
-- player_in_id = placeholder (team, n + 1), batting_order n + 1. Undo takes
-- it back like any substitution. Returns n + 1. Security definer:
-- placeholders are players, which only owners insert.
-- ============================================================
create function public.add_lineup_slot(p_game_id uuid, p_team_id uuid, p_expected_version bigint)
returns int language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_game  public.games;
  v_half  public.half_innings;
  v_n     int;
  v_event uuid;
begin
  if auth.uid() is null or not private.can_score_game(p_game_id) then
    raise exception 'you may not score this game' using errcode = '42501';
  end if;

  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  perform private.check_game_version(p_game_id, p_expected_version);
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and is not being scored', p_game_id, v_game.status using errcode = '55000';
  end if;
  if p_team_id is null or p_team_id not in (v_game.home_team_id, v_game.away_team_id) then
    raise exception 'team % is not in game %', p_team_id, p_game_id using errcode = '22023';
  end if;
  if not private.is_name_only(p_team_id) then
    raise exception 'team % is not a name-only team', p_team_id using errcode = '22023';
  end if;

  select coalesce(max(l.batting_order), 0) into v_n from public._lineup(p_game_id, p_team_id) l;
  if v_n >= 30 then
    raise exception 'a name-only lineup has at most 30 slots' using errcode = '22023';
  end if;

  v_half  := public._current_half(p_game_id);
  v_event := public._new_event(p_game_id, 'substitution', v_half.id);
  insert into public.substitutions
    (event_id, game_id, team_id, player_out_id, player_in_id, batting_order, new_position, sub_type)
  values (v_event, p_game_id, p_team_id, null, private.placeholder_player(p_team_id, v_n + 1), v_n + 1, null, 'add_slot');

  return v_n + 1;
end;
$$;

revoke all on function public.add_lineup_slot(uuid, uuid, bigint) from public, anon;
grant execute on function public.add_lineup_slot(uuid, uuid, bigint) to authenticated;

-- ============================================================
-- 5. public.light_roster: the quick picks for a name-only team's slots.
--    Every live light player with a live roster entry on the team, in any
--    season, who holds a slot of the team in at least one live game (a
--    player renamed away everywhere drops out, D-95). jersey_number: the
--    most recently changed non-null jersey of those entries. last_seen: the
--    latest such game (date in the league's time zone). Newest first.
--    Security invoker: the reader's RLS on players, roster entries and
--    games applies.
-- ============================================================
create function public.light_roster(p_team uuid)
returns table (player_id uuid, first_name text, last_name text, jersey_number text, last_seen date)
language sql stable set search_path = public, pg_temp as $$
  with lights as (
    select distinct p.id, p.first_name, p.last_name
      from public.players p
      join public.roster_entries r on r.player_id = p.id
     where r.team_id = p_team and r.deleted_at is null
       and p.light and p.deleted_at is null and p.placeholder_team_id is null
  ),
  seen as (
    select x.player_id, max((g.scheduled_at at time zone l.timezone)::date) as last_seen
      from (select ls.game_id, ls.player_id from public.lineup_slots ls where ls.team_id = p_team
            union
            select s.game_id, s.player_in_id from public.substitutions s where s.team_id = p_team
            union
            select a.game_id, a.pitcher_id from public.pitching_appearances a where a.team_id = p_team
            union
            select pa.game_id, pa.batter_id from public.plate_appearances pa
              join public.half_innings hi on hi.id = pa.half_inning_id
             where hi.batting_team_id = p_team) x
      join public.games g on g.id = x.game_id and g.deleted_at is null
      join public.leagues l on l.id = g.league_id
     group by x.player_id
  )
  select lt.id, lt.first_name, lt.last_name,
         (select r.jersey_number from public.roster_entries r
           where r.player_id = lt.id and r.team_id = p_team and r.deleted_at is null
             and r.jersey_number is not null
           order by r.updated_at desc, r.created_at desc limit 1),
         se.last_seen
    from lights lt
    join seen se on se.player_id = lt.id
   order by se.last_seen desc, lt.last_name nulls last, lt.first_name nulls last, lt.id;
$$;

revoke all on function public.light_roster(uuid) from public, anon;
grant execute on function public.light_roster(uuid) to authenticated;
