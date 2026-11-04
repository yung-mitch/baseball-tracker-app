-- ============================================================
-- Simple leagues (v2), Task 4: starting and scoring with name-only sides
-- (docs/superpowers/specs/2026-11-04-simple-leagues-design.md, "Games",
-- "Rules and pitching" and "Light roster"; D-89, D-90, D-91).
-- Tests: supabase/tests/44_name_only_scoring_test.sql.
--
-- A name-only side bats with placeholder players 1..n in lineup_slots (no
-- fielding position) and pitches with its slot-0 placeholder, who is not in
-- the batting order. Its fielding is team-level: fielder_at returns null for
-- it, and fielding_credits.player_id is null. Pitch limits and rest never
-- apply to a side whose team in the game is name_only.
--
--  1. lineup_slots.fielding_position and fielding_credits.player_id become
--     nullable. Triggers keep them set for rostered teams (23514).
--  2. private.is_name_only(team), private.name_only_pitcher(team).
--  3. roster_player_problem: a team's own placeholder is eligible for it.
--  4. public.prepare_name_only_lineup(game, team, slots default 9).
--  5. start_game (same signature) and games_start_guard: the name-only
--     exemptions.
--  6. pitching_appearances_rules_guard and pitcher_change_required skip a
--     name-only team.
--  7. fielder_at, fielding_players: team-level credits for a name-only
--     defence. v_fielding_stats leaves out player-less credits.
--  8. games.scorer_team_id: kept, ignored (can_score_game no longer reads it
--     since 20261104000100).
-- ============================================================

-- ============================================================
-- 1. Nullable position and fielder, only for name-only teams.
-- ============================================================
alter table public.lineup_slots alter column fielding_position drop not null;
alter table public.fielding_credits alter column player_id drop not null;

create function private.is_name_only(p_team uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce((select t.kind = 'name_only' from public.teams t where t.id = p_team), false);
$$;

revoke all on function private.is_name_only(uuid) from public, anon;
grant execute on function private.is_name_only(uuid) to authenticated;

create function public.lineup_slots_position_required()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if new.fielding_position is null and not private.is_name_only(new.team_id) then
    raise exception 'a rostered team''s lineup slot needs a fielding position' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger lineup_slots_position_required
  before insert or update on public.lineup_slots
  for each row execute function public.lineup_slots_position_required();

-- A credit with no player is a name-only defence's: the play's half inning
-- is fielded by a name_only team.
create function public.fielding_credits_team_level_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if new.player_id is null and not exists (
       select 1
         from public.plays pl
         join public.game_events e on e.id = pl.event_id
         join public.half_innings hi on hi.id = e.half_inning_id
         join public.teams t on t.id = hi.fielding_team_id
        where pl.id = new.play_id and t.kind = 'name_only') then
    raise exception 'a fielding credit needs a player unless the defence is a name-only team'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger fielding_credits_team_level_guard
  before insert or update of play_id, player_id on public.fielding_credits
  for each row execute function public.fielding_credits_team_level_guard();

revoke all on function public.lineup_slots_position_required(),
                       public.fielding_credits_team_level_guard()
  from public, anon, authenticated;

-- ============================================================
-- 2. private.name_only_pitcher: the slot-0 placeholder of a name-only team.
--    Security definer (placeholder_player writes players); private is not
--    exposed through the API, and a placeholder per (team, slot) is made at
--    most once, so authenticated may run it inside start_game.
-- ============================================================
create function private.name_only_pitcher(p_team uuid)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if not private.is_name_only(p_team) then
    raise exception 'team % is not a name-only team', p_team using errcode = '22023';
  end if;
  return private.placeholder_player(p_team, 0);
end;
$$;

revoke all on function private.name_only_pitcher(uuid) from public, anon;
grant execute on function private.name_only_pitcher(uuid) to authenticated;

-- ============================================================
-- 3. roster_player_problem (20261026000100_phase4_integrity.sql): a team's
--    own placeholder needs no roster entry. Same signature, grants kept.
-- ============================================================
create or replace function private.roster_player_problem(p_game uuid, p_team uuid, p_player uuid)
returns text language sql stable
set search_path = public, pg_temp as $$
  select case
    when exists (
      select 1 from public.players p
       where p.id = p_player and p.placeholder_team_id = p_team and p.deleted_at is null)
      then null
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

-- ============================================================
-- 4. public.prepare_name_only_lineup
--   42501  the caller may not edit the team's lineup (can_edit_lineup: a
--          scorer or owner of the game's league, the team in the game);
--   22023  p_slots not 1 to 30; the team not name_only; the game not
--          scheduled;
--   55000  the game's season is archived.
-- Replaces the team's lineup_slots with placeholders 1..n (no position),
-- and makes the slot-0 pitcher placeholder. Security definer: placeholders
-- are players, which only owners insert.
-- ============================================================
create function public.prepare_name_only_lineup(p_game_id uuid, p_team_id uuid, p_slots int default 9)
returns void language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_status   text;
  v_archived boolean;
begin
  if auth.uid() is null or not private.can_edit_lineup(p_game_id, p_team_id) then
    raise exception 'you may not edit this lineup' using errcode = '42501';
  end if;
  if p_slots is null or p_slots not between 1 and 30 then
    raise exception 'a name-only lineup has 1 to 30 slots' using errcode = '22023';
  end if;
  if not private.is_name_only(p_team_id) then
    raise exception 'team % is not a name-only team', p_team_id using errcode = '22023';
  end if;

  -- Queues with save_lineup on the same lineup.
  perform pg_advisory_xact_lock(hashtextextended('save_lineup:' || p_game_id::text || ':' || p_team_id::text, 0));

  select g.status, coalesce(s.archived_at is not null, false) into v_status, v_archived
    from public.games g left join public.seasons s on s.id = g.season_id
   where g.id = p_game_id and g.deleted_at is null;
  if v_archived then
    raise exception 'the game''s season is archived; its lineups cannot change' using errcode = '55000';
  end if;
  if v_status is distinct from 'scheduled' then
    raise exception 'a name-only lineup can be prepared only while the game is scheduled' using errcode = '22023';
  end if;

  perform private.placeholder_player(p_team_id, 0);
  delete from public.lineup_slots s where s.game_id = p_game_id and s.team_id = p_team_id;
  insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
  select p_game_id, p_team_id, n, private.placeholder_player(p_team_id, n), null
    from generate_series(1, p_slots) as n;
end;
$$;

revoke all on function public.prepare_name_only_lineup(uuid, uuid, int) from public, anon;
grant execute on function public.prepare_name_only_lineup(uuid, uuid, int) to authenticated;

-- ============================================================
-- 5. start_game (20261026000400_pitch_rules.sql plus the name-only side).
--    Same signature, grants kept. A name-only side: no pitcher-in-lineup or
--    eligibility check, no rest override; with no lineup it gets 9
--    placeholders (prepare_name_only_lineup, after every check); its
--    pitching appearance is its slot-0 placeholder.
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

  -- And every rostered side's player: a lineup saved before a transfer (or a
  -- deactivation) cannot start until it is fixed.
  for v_slot in
    select s.team_id, s.player_id from public.lineup_slots s
     where s.game_id = p_game_id and not private.is_name_only(s.team_id)
     order by s.team_id, s.batting_order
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

-- games_start_guard (20261026000100_phase4_integrity.sql): a name-only side
-- needs a lineup but no pitcher in it, and its players are not checked.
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
     where s.game_id = new.id and not private.is_name_only(s.team_id)
     order by s.team_id, s.batting_order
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

-- ============================================================
-- 6. Pitch rules skip a name-only team (20261026000400_pitch_rules.sql).
--    Same signatures, grants kept.
-- ============================================================
create or replace function public.pitching_appearances_rules_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_until  date;
  v_limit  int;
  v_thrown int;
begin
  -- A name-only side's pitcher (its slot-0 placeholder, or a light player
  -- later) has no limit and no rest.
  if private.is_name_only(new.team_id) then
    return new;
  end if;

  v_until := private.pitcher_rest_until(new.game_id, new.pitcher_id);
  if v_until is not null
     and not exists (select 1 from public.pitcher_rest_overrides o
                      where o.game_id = new.game_id and o.pitcher_id = new.pitcher_id) then
    raise exception 'pitcher % must rest: eligible on %', new.pitcher_id, to_char(v_until, 'YYYY-MM-DD')
      using errcode = '55000';
  end if;

  v_limit := private.pitch_limit(new.game_id);
  if v_limit is not null then
    v_thrown := private.pitcher_game_pitches(new.game_id, new.pitcher_id);
    if v_thrown >= v_limit then
      raise exception 'pitch limit reached: pitcher % has thrown % pitches in this game (limit %)',
        new.pitcher_id, v_thrown, v_limit using errcode = '55000';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.pitcher_change_required(p_game uuid)
returns boolean language plpgsql stable
set search_path = public, pg_temp as $$
declare
  v_limit   int;
  v_half    public.half_innings;
  v_pitcher uuid;
begin
  if not exists (select 1 from public.games g where g.id = p_game and g.status = 'in_progress') then
    return false;
  end if;
  v_limit := private.pitch_limit(p_game);
  if v_limit is null or (public._open_pa(p_game)).id is not null then
    return false;
  end if;
  v_half := public._current_half(p_game);
  if v_half.id is null or private.is_name_only(v_half.fielding_team_id) then
    return false;
  end if;
  select a.pitcher_id into v_pitcher from public.pitching_appearances a
   where a.game_id = p_game and a.team_id = v_half.fielding_team_id and a.exited_event_id is null;
  if v_pitcher is null then
    return false;
  end if;
  return private.pitcher_game_pitches(p_game, v_pitcher) >= v_limit;
end;
$$;

-- ============================================================
-- 7. Team-level fielding for a name-only defence
--    (20261027000100_fielding_credits.sql). Same signatures, grants kept.
-- ============================================================
create or replace function private.fielder_at(p_game uuid, p_team uuid, p_position text)
returns uuid language sql stable set search_path = public, pg_temp as $$
  with pitcher as (
    select pa.pitcher_id
      from public.pitching_appearances pa
     where pa.game_id = p_game and pa.team_id = p_team and pa.exited_event_id is null
     limit 1
  )
  select case
    when private.is_name_only(p_team) then null
    when p_position = 'P' then (select pitcher_id from pitcher)
    else (
      select cur.player_id
        from public.lineup_slots ls
        cross join lateral (
          select coalesce((select s.player_in_id
                             from public.substitutions s
                             join public.game_events e on e.id = s.event_id and e.undone_at is null
                            where s.game_id = ls.game_id and s.team_id = ls.team_id
                              and s.batting_order = ls.batting_order
                              and s.sub_type <> 'courtesy_runner'
                            order by e.seq desc
                            limit 1), ls.player_id) as player_id) cur
        left join lateral (
          select s.new_position, e.seq
            from public.substitutions s
            join public.game_events e on e.id = s.event_id and e.undone_at is null
           where s.game_id = ls.game_id and s.team_id = ls.team_id
             and s.batting_order = ls.batting_order
             and s.sub_type <> 'courtesy_runner'
             and s.new_position is not null
           order by e.seq desc
           limit 1) pos on true
       where ls.game_id = p_game and ls.team_id = p_team
         and coalesce(pos.new_position, ls.fielding_position) = p_position
         and cur.player_id is distinct from (select pitcher_id from pitcher)
       order by coalesce(pos.seq, 0) desc, ls.batting_order
       limit 1)
  end;
$$;

create or replace function private.fielding_players(
  p_game     uuid,
  p_team     uuid,
  p_fielding jsonb,
  p_outs     int,
  p_error    boolean)
returns uuid[] language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_elem       jsonb;
  v_pos_num    numeric;
  v_pos        text;
  v_credit     text;
  v_putouts    int := 0;
  v_errors     int := 0;
  v_player     uuid;
  v_players    uuid[] := array[]::uuid[];
  v_team_level boolean := private.is_name_only(p_team);
  v_letters    constant text[] := array['P','C','1B','2B','3B','SS','LF','CF','RF'];
begin
  if p_fielding is null or jsonb_typeof(p_fielding) <> 'array' then
    raise exception 'p_fielding must be a JSON array' using errcode = '22023';
  end if;

  -- Shapes first, so a bad element anywhere is refused before any lookup.
  for v_elem in select e.value from jsonb_array_elements(p_fielding) as e loop
    if jsonb_typeof(v_elem) <> 'object' then
      raise exception 'each fielding credit must be an object' using errcode = '22023';
    end if;
    if jsonb_typeof(v_elem -> 'position') is distinct from 'number' then
      raise exception 'each fielding credit needs a position from 1 to 9' using errcode = '22023';
    end if;
    v_pos_num := (v_elem ->> 'position')::numeric;
    if v_pos_num <> trunc(v_pos_num) or v_pos_num not between 1 and 9 then
      raise exception 'position must be a whole number from 1 to 9, not %', v_pos_num using errcode = '22023';
    end if;
    v_credit := case when jsonb_typeof(v_elem -> 'credit') = 'string' then v_elem ->> 'credit' end;
    if v_credit is null or v_credit not in ('putout', 'assist', 'error') then
      raise exception 'unknown fielding credit: %', v_elem -> 'credit' using errcode = '22023';
    end if;
    if coalesce(jsonb_typeof(v_elem -> 'error_type'), 'null') <> 'null' then
      if v_credit <> 'error' then
        raise exception 'an error_type is only for an error credit' using errcode = '22023';
      end if;
      if jsonb_typeof(v_elem -> 'error_type') <> 'string'
         or (v_elem ->> 'error_type') not in ('fielding', 'throwing', 'catching') then
        raise exception 'unknown error_type: %', v_elem -> 'error_type' using errcode = '22023';
      end if;
    end if;
    if v_credit = 'putout' then
      v_putouts := v_putouts + 1;
    elsif v_credit = 'error' then
      v_errors := v_errors + 1;
    end if;
  end loop;

  if v_putouts > coalesce(p_outs, 0) then
    raise exception 'this play has % putouts but makes % outs', v_putouts, coalesce(p_outs, 0)
      using errcode = '22023';
  end if;
  if p_error and v_errors = 0 then
    raise exception 'a play on an error needs an error credit' using errcode = '22023';
  end if;

  -- Then who holds each position now. A name-only defence's credits are
  -- team-level: a null player for every position.
  for v_elem in select e.value from jsonb_array_elements(p_fielding) with ordinality as e(value, ordinality)
                 order by e.ordinality loop
    v_pos    := v_letters[(v_elem ->> 'position')::int];
    v_player := private.fielder_at(p_game, p_team, v_pos);
    if v_player is null and not v_team_level then
      raise exception 'no fielder is at position % (%)', (v_elem ->> 'position')::int, v_pos
        using errcode = '22023';
    end if;
    v_players := array_append(v_players, v_player);
  end loop;

  return v_players;
end;
$$;

-- v_fielding_stats (20261023000200_role_based_access.sql): per-player rows
-- only. A name-only defence's credits still count in v_linescore.errors.
create or replace view public.v_fielding_stats with (security_invoker = true) as
select
  pl.game_id,
  fc.player_id,
  fc.position,
  count(*) filter (where fc.credit_type = 'putout') as po,
  count(*) filter (where fc.credit_type = 'assist') as a,
  count(*) filter (where fc.credit_type = 'error')  as e,
  round(
    (count(*) filter (where fc.credit_type in ('putout','assist')))::numeric
    / nullif(count(*), 0), 3) as fielding_pct
from public.fielding_credits fc
join public.plays pl      on pl.id = fc.play_id
join public.game_events ev on ev.id = pl.event_id and ev.undone_at is null
where fc.player_id is not null
group by pl.game_id, fc.player_id, fc.position;

-- ============================================================
-- 8. games.scorer_team_id
-- ============================================================
comment on column public.games.scorer_team_id is
  'Kept for old rows, ignored: since 20261104000100 any scorer or owner of the league scores any of its games (private.can_score_game).';
comment on column public.lineup_slots.fielding_position is
  'Null only for a name-only team''s placeholder slots (trigger lineup_slots_position_required).';
comment on column public.fielding_credits.player_id is
  'Null for a name-only defence: a team-level credit (trigger fielding_credits_team_level_guard).';
