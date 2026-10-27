-- ============================================================
-- Phase 4, Task 4: pitch counts, the pitch limit, rest days and the staff
-- rest override (D-50, D-51).
-- Tests: supabase/tests/28_pitch_rules_test.sql.
--
-- 1. private.game_local_date(p_game): the game's date in its league's
--    timezone, from coalesce(scheduled_at, created_at). Security invoker.
--
-- 2. v_pitcher_workload (same columns): game_date is the league-local date
--    (it was the UTC date, so an evening game west of UTC counted on the next
--    day), and eligible_to_pitch_on = game_date + rest_days_required + 1. Rest
--    days are full calendar days off, as Little League counts them, so
--    pitching today always blocks another game today.
--
-- 3. Private helpers, security invoker, search_path pinned, EXECUTE for
--    authenticated only (they run inside invoker RPCs):
--    - pitcher_game_pitches(p_game, p_pitcher): live pitches in that game
--      with pa.pitcher_id = p_pitcher, every stint;
--    - pitch_limit(p_game): ruleset_snapshot->'max_pitches_per_outing' when
--      it is a positive whole number, else null;
--    - pitcher_change_required(p_game): the game is in progress, a limit
--      exists, no plate appearance is open, and the fielding team's pitcher
--      is at or over the limit;
--    - pitcher_rest_until(p_game, p_pitcher): the latest eligible_to_pitch_on
--      over his other live (not soft-deleted) games on or before this game's
--      local date, when it is after that date; else null;
--    - rest_override_reason(p_game, p_reason): null for a null reason;
--      otherwise 42501 unless the caller is league staff of the game's
--      league, 22023 unless the reason is 1 to 200 characters after the
--      trim set, and the trimmed reason;
--    - record_rest_override(p_game, p_team, p_pitcher, p_reason): writes the
--      override row when the pitcher is resting and has none in this game.
--
-- 4. Table pitcher_rest_overrides: the record that league staff let a
--    resting pitcher pitch in one game, with the reason, who and when. One
--    per (game, pitcher). Team-in-game and same-league triggers (23514). RLS:
--    league members select; league staff insert, in their own name only. No
--    update or delete grant: an override is never edited or withdrawn.
--
-- 5. pitching_appearances_rules_guard (BEFORE INSERT on pitching_appearances,
--    security definer, every writer): a resting pitcher with no override row
--    is 55000 "pitcher … must rest: eligible on YYYY-MM-DD"; a pitcher who
--    has already thrown pitch_limit pitches in this game is 55000 "pitch
--    limit reached: …". Undo reopens an appearance by UPDATE, so it is never
--    blocked.
--
-- 6. _ensure_pa: before opening a plate appearance, 55000 "pitch limit
--    reached: change pitchers before the next batter" when
--    pitcher_change_required. Every pitch, ball in play and free base opens
--    its plate appearance here; runner events never do, so they are never
--    blocked. The batter at the plate when the limit is reached is finished.
--
-- 7. start_game(p_game_id, p_rest_override_reason text default null) and
--    substitute(…, p_expected_version, p_rest_override_reason text default
--    null): a reason goes through rest_override_reason after every existing
--    check (the lock, the version, the status and the roster checks keep
--    their order), then an override row is written for each incoming pitcher
--    who is resting, before his appearance. On substitute the reason is for a
--    pitching change only (22023 otherwise, with the other argument checks).
--    Dropped and recreated (start_game: 20261025000900; substitute:
--    20261026000200), then granted.
--
-- 8. public.game_pitcher_rest(p_game_id): (team_id, player_id, eligible_on)
--    for each player active on either team's roster in the game's season
--    whose pitcher_rest_until is not null. Security invoker: league members
--    (P0002 when the game is not visible).
--
-- 9. get_game_state adds 'pitcher' ({player_id, pitches} for the fielding
--    team's pitcher, or null), 'pitch_limit', 'rest_rules' (the snapshot's
--    ladder, or [] when it is not an array) and 'pitcher_change_required'.
-- ============================================================

-- ============================================================
-- 1. private.game_local_date
-- ============================================================
create function private.game_local_date(p_game uuid)
returns date language sql stable
set search_path = public, pg_temp as $$
  select (coalesce(g.scheduled_at, g.created_at) at time zone l.timezone)::date
    from public.games g
    join public.leagues l on l.id = g.league_id
   where g.id = p_game;
$$;

-- ============================================================
-- 2. v_pitcher_workload (20261023000200_role_based_access.sql plus the
--    league-local date and the "+ 1"). Same columns, so grants are kept.
-- ============================================================
create or replace view public.v_pitcher_workload with (security_invoker = true) as
with appearances as (
  -- Collapse to the (game, pitcher) grain here, BEFORE any pitch counting, so
  -- a re-entering pitcher contributes one key and not one per stint.
  select distinct app.game_id, app.pitcher_id
  from public.pitching_appearances app
  -- An undone pitching change never happened, so the appearance it created must
  -- not produce a workload row either. Same rule as v_play_pitcher.
  join public.game_events ent
    on ent.id = app.entered_event_id and ent.undone_at is null
)
select
  app.game_id,
  app.pitcher_id,
  -- The league-local date (private.game_local_date), inlined so the view
  -- does not call a function per row.
  (coalesce(g.scheduled_at, g.created_at) at time zone l.timezone)::date as game_date,
  coalesce(pc.pitches, 0)                  as pitches_thrown,
  coalesce(rest.rest_days, 0)              as rest_days_required,
  -- Rest days are full calendar days off: 4 days after the 10th is the 15th,
  -- and 0 days still rules out a second game on the same day.
  ((coalesce(g.scheduled_at, g.created_at) at time zone l.timezone)::date
     + coalesce(rest.rest_days, 0) + 1)    as eligible_to_pitch_on
from appearances app
join public.games g on g.id = app.game_id
join public.leagues l on l.id = g.league_id
left join lateral (
  select count(p.id) as pitches
  from public.pitches p
  join public.plate_appearances pa on pa.id = p.plate_appearance_id
  join public.game_events e on e.id = p.event_id and e.undone_at is null
  where pa.game_id = app.game_id and pa.pitcher_id = app.pitcher_id
) pc on true
left join lateral (
  select max((rule->>'rest_days')::int) as rest_days
  -- games.ruleset_snapshot has no shape constraint, so pitch_count_rest_rules
  -- can be anything. jsonb_array_elements throws on a non-array and would take
  -- down every row of the view, so type-check first and fall back to an empty
  -- ladder.
  from jsonb_array_elements(
         case when jsonb_typeof(g.ruleset_snapshot->'pitch_count_rest_rules') = 'array'
              then g.ruleset_snapshot->'pitch_count_rest_rules'
              else '[]'::jsonb
         end) rule
  where (rule->>'min_pitches')::int <= coalesce(pc.pitches, 0)
) rest on true;

-- ============================================================
-- 3. Private helpers
-- ============================================================
create function private.pitcher_game_pitches(p_game uuid, p_pitcher uuid)
returns int language sql stable
set search_path = public, pg_temp as $$
  select count(*)::int
    from public.pitches p
    join public.plate_appearances pa on pa.id = p.plate_appearance_id
    join public.game_events e on e.id = p.event_id and e.undone_at is null
   where pa.game_id = p_game and pa.pitcher_id = p_pitcher;
$$;

create function private.pitch_limit(p_game uuid)
returns int language sql stable
set search_path = public, pg_temp as $$
  select case
           when jsonb_typeof(g.ruleset_snapshot->'max_pitches_per_outing') = 'number'
                and (g.ruleset_snapshot->>'max_pitches_per_outing') ~ '^[1-9][0-9]{0,5}$'
           then (g.ruleset_snapshot->>'max_pitches_per_outing')::int
         end
    from public.games g
   where g.id = p_game;
$$;

create function private.pitcher_change_required(p_game uuid)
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
  if v_half.id is null then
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

create function private.pitcher_rest_until(p_game uuid, p_pitcher uuid)
returns date language sql stable
set search_path = public, pg_temp as $$
  with d as (select private.game_local_date(p_game) as day)
  select case when w.until > d.day then w.until end
    from d
    cross join lateral (
      select max(v.eligible_to_pitch_on) as until
        from public.v_pitcher_workload v
        join public.games g on g.id = v.game_id and g.deleted_at is null
       where v.pitcher_id = p_pitcher
         and v.game_id <> p_game
         and v.game_date <= d.day) w;
$$;

create function private.rest_override_reason(p_game uuid, p_reason text)
returns text language plpgsql stable
set search_path = public, pg_temp as $$
declare
  v_reason text;
begin
  if p_reason is null then
    return null;
  end if;
  if not private.is_league_staff(private.league_of_game(p_game)) then
    raise exception 'only league staff may override a pitcher''s rest' using errcode = '42501';
  end if;
  v_reason := btrim(p_reason, E' \t\n\u000b\f\r                 　﻿');
  if char_length(v_reason) not between 1 and 200 then
    raise exception 'a rest override reason must be 1 to 200 characters' using errcode = '22023';
  end if;
  return v_reason;
end;
$$;

-- ============================================================
-- 4. pitcher_rest_overrides
-- ============================================================
create table public.pitcher_rest_overrides (
  id          uuid primary key default gen_random_uuid(),
  game_id     uuid not null references public.games(id) on delete cascade,
  team_id     uuid not null references public.teams(id) on delete restrict,
  pitcher_id  uuid not null references public.players(id) on delete restrict,
  reason      text not null,
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  constraint pitcher_rest_overrides_reason_length check (
    char_length(btrim(reason, E' \t\n\u000b\f\r                 　﻿')) between 1 and 200),
  constraint pitcher_rest_overrides_one_per_pitcher unique (game_id, pitcher_id)
);

comment on table public.pitcher_rest_overrides is
  'League staff let a resting pitcher pitch in one game (D-51). Written by start_game / substitute with p_rest_override_reason; pitching_appearances_rules_guard lets an appearance through when a row exists for (game_id, pitcher_id). Never updated or deleted.';

create index on public.pitcher_rest_overrides (pitcher_id);

alter table public.pitcher_rest_overrides enable row level security;

create policy pitcher_rest_overrides_select on public.pitcher_rest_overrides for select to authenticated
  using (private.is_league_member(private.league_of_game(game_id)));
create policy pitcher_rest_overrides_insert on public.pitcher_rest_overrides for insert to authenticated
  with check (private.is_league_staff(private.league_of_game(game_id))
              and created_by = (select auth.uid()));

revoke all on public.pitcher_rest_overrides from anon, authenticated;
grant select, insert on public.pitcher_rest_overrides to authenticated;

create function public.pitcher_rest_overrides_team_in_game()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare g public.games%rowtype;
begin
  select * into g from public.games where id = new.game_id;
  if found and new.team_id not in (g.home_team_id, g.away_team_id) then
    raise exception 'rest override team must be the home or away team of the game'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger pitcher_rest_overrides_team_in_game
  before insert or update on public.pitcher_rest_overrides
  for each row execute function public.pitcher_rest_overrides_team_in_game();

create function public.pitcher_rest_overrides_player_same_league()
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

create trigger pitcher_rest_overrides_player_same_league
  before insert or update on public.pitcher_rest_overrides
  for each row execute function public.pitcher_rest_overrides_player_same_league();

create function private.record_rest_override(p_game uuid, p_team uuid, p_pitcher uuid, p_reason text)
returns void language plpgsql
set search_path = public, pg_temp as $$
begin
  if p_reason is null or private.pitcher_rest_until(p_game, p_pitcher) is null then
    return;
  end if;
  insert into public.pitcher_rest_overrides (game_id, team_id, pitcher_id, reason)
  values (p_game, p_team, p_pitcher, p_reason)
  on conflict (game_id, pitcher_id) do nothing;
end;
$$;

-- ============================================================
-- 5. pitching_appearances_rules_guard
-- ============================================================
create function public.pitching_appearances_rules_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_until  date;
  v_limit  int;
  v_thrown int;
begin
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

create trigger pitching_appearances_rules_guard
  before insert on public.pitching_appearances
  for each row execute function public.pitching_appearances_rules_guard();

-- ============================================================
-- 6. _ensure_pa (20261023000200_role_based_access.sql plus the limit check).
--    Same signature, so grants are kept.
-- ============================================================
create or replace function public._ensure_pa(p_game_id uuid)
returns public.plate_appearances language plpgsql set search_path = public, pg_temp as $$
declare
  v_half    public.half_innings;
  v_pa      public.plate_appearances;
  v_batter  record;
  v_pitcher uuid;
  v_event   uuid;
begin
  v_pa := public._open_pa(p_game_id);
  if v_pa.id is not null then
    return v_pa;
  end if;

  -- The pitch limit (D-50): the batter at the plate is finished, the next one
  -- waits for a pitching change.
  if private.pitcher_change_required(p_game_id) then
    raise exception 'pitch limit reached: change pitchers before the next batter' using errcode = '55000';
  end if;

  v_half := public._current_half(p_game_id);
  select * into v_batter from public._current_batter(p_game_id);
  select pitcher_id into v_pitcher from public.pitching_appearances
   where game_id = p_game_id and team_id = v_half.fielding_team_id and exited_event_id is null;
  if v_pitcher is null or v_batter.player_id is null then
    raise exception 'game % has no pitcher or batter available', p_game_id using errcode = '55000';
  end if;

  v_event := public._new_event(p_game_id, 'pa_start', v_half.id);
  insert into public.plate_appearances
    (game_id, half_inning_id, start_event_id, batter_id, pitcher_id, batting_order, pa_number_in_game)
  values (p_game_id, v_half.id, v_event, v_batter.player_id, v_pitcher, v_batter.batting_order,
          (select coalesce(max(pa_number_in_game), 0) + 1 from public.plate_appearances where game_id = p_game_id))
  returning * into v_pa;
  return v_pa;
end;
$$;

-- ============================================================
-- 7. start_game and substitute take p_rest_override_reason. A new argument
--    list needs drop + create (create or replace would add an overload).
-- ============================================================
drop function public.start_game(uuid);
drop function public.substitute(uuid, uuid, uuid, uuid, text, text, bigint);

-- 20261025000900_lineup_eligibility_and_archived_games.sql plus the reason.
create function public.start_game(p_game_id uuid, p_rest_override_reason text default null)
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

  -- A rest override: league staff only (42501), 1 to 200 characters (22023).
  v_reason := private.rest_override_reason(p_game_id, p_rest_override_reason);

  v_event := public._new_event(p_game_id, 'game_start', null);

  -- Top of the 1st: the away team bats, the home team fields.
  insert into public.half_innings (game_id, inning_number, half, batting_team_id, fielding_team_id)
  values (p_game_id, 1, 'top', v_game.away_team_id, v_game.home_team_id);

  -- pitching_appearances_rules_guard refuses a resting starter with no
  -- override row (55000 "must rest").
  foreach v_team in array array[v_game.home_team_id, v_game.away_team_id] loop
    select player_id into v_pitcher from public.lineup_slots
     where game_id = p_game_id and team_id = v_team and fielding_position = 'P'
     order by batting_order limit 1;
    perform private.record_rest_override(p_game_id, v_team, v_pitcher, v_reason);
    insert into public.pitching_appearances (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values (p_game_id, v_team, v_pitcher, v_event, 1);
  end loop;

  update public.games set status = 'in_progress' where id = p_game_id;

  return public.get_game_state(p_game_id);
end;
$$;

-- 20261026000200_scoring_version_guard.sql plus the reason.
create function public.substitute(
  p_game_id      uuid,
  p_team_id      uuid,
  p_player_out   uuid,
  p_player_in    uuid,
  p_sub_type     text,
  p_new_position text default null,
  p_expected_version bigint default null,
  p_rest_override_reason text default null)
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
  v_reason   text;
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
  if p_rest_override_reason is not null and p_sub_type <> 'pitching_change' then
    raise exception 'a rest override is for a pitching change only' using errcode = '22023';
  end if;

  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  perform private.check_game_version(p_game_id, p_expected_version);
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

  -- A rest override: league staff only (42501), 1 to 200 characters (22023).
  v_reason := private.rest_override_reason(p_game_id, p_rest_override_reason);

  v_event := public._new_event(p_game_id, 'substitution', v_half.id);
  insert into public.substitutions
    (event_id, game_id, team_id, player_out_id, player_in_id, batting_order, new_position, sub_type)
  values (v_event, p_game_id, p_team_id, p_player_out, p_player_in, v_order, p_new_position, p_sub_type);

  v_pa := public._open_pa(p_game_id);

  if p_sub_type = 'pitching_change' then
    update public.pitching_appearances set exited_event_id = v_event where id = v_app.id;
    -- pitching_appearances_rules_guard refuses a resting pitcher with no
    -- override row ("must rest") and one already at the limit ("pitch limit
    -- reached").
    perform private.record_rest_override(p_game_id, p_team_id, p_player_in, v_reason);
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
-- 8. game_pitcher_rest
-- ============================================================
create function public.game_pitcher_rest(p_game_id uuid)
returns table (team_id uuid, player_id uuid, eligible_on date)
language plpgsql stable
set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_game public.games;
begin
  select * into v_game from public.games g where g.id = p_game_id and g.deleted_at is null;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;

  return query
    select r.team_id, r.player_id, x.until
      from public.roster_entries r
      join public.players p on p.id = r.player_id and p.deleted_at is null
      cross join lateral (select private.pitcher_rest_until(p_game_id, r.player_id) as until) x
     where r.season_id = v_game.season_id
       and r.team_id in (v_game.home_team_id, v_game.away_team_id)
       and r.active
       and r.deleted_at is null
       and x.until is not null
     order by r.team_id, r.player_id;
end;
$$;

-- ============================================================
-- 9. get_game_state (20261026000200_scoring_version_guard.sql plus the pitch
--    rule fields). Same signature, so grants are kept.
-- ============================================================
create or replace function public.get_game_state(p_game_id uuid)
returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_game    public.games;
  v_half    public.half_innings;
  v_pa      public.plate_appearances;
  v_count   record;
  v_bases   uuid[];
  v_batter  record;
  v_deck    record;
  v_hole    record;
  v_home    int;
  v_away    int;
  v_line    jsonb;
  v_pitcher uuid;
begin
  select * into v_game from public.games where id = p_game_id;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;

  v_half  := public._current_half(p_game_id);
  v_pa    := public._open_pa(p_game_id);
  v_bases := public._runners(p_game_id);

  if v_pa.id is not null then
    select * into v_count from public._pa_count(v_pa.id);
  else
    select 0 as balls, 0 as strikes, 0 as fouls, 0 as pitches into v_count;
  end if;

  select coalesce(sum(runs) filter (where batting_team_id = v_game.home_team_id), 0)::int,
         coalesce(sum(runs) filter (where batting_team_id = v_game.away_team_id), 0)::int
    into v_home, v_away
    from public.v_linescore where game_id = p_game_id;

  select coalesce(jsonb_agg(jsonb_build_object('inning', l.inning_number, 'half', l.half, 'runs', l.runs)
                            order by l.inning_number, (l.half = 'bottom')), '[]'::jsonb)
    into v_line
    from public.v_linescore l
   where l.game_id = p_game_id
     and v_half.id is not null
     and (l.inning_number, (l.half = 'bottom')) <= (v_half.inning_number, (v_half.half = 'bottom'));

  if v_half.id is not null then
    select * into v_batter from public._current_batter(p_game_id);
    select * into v_deck   from public._lineup_slot_after(p_game_id, v_half.batting_team_id, v_batter.batting_order, 1);
    select * into v_hole   from public._lineup_slot_after(p_game_id, v_half.batting_team_id, v_batter.batting_order, 2);
    select a.pitcher_id into v_pitcher from public.pitching_appearances a
     where a.game_id = p_game_id and a.team_id = v_half.fielding_team_id and a.exited_event_id is null;
  end if;

  return jsonb_build_object(
    'status',             v_game.status,
    'version',            v_game.state_version,
    'inning',             v_half.inning_number,
    'half',               v_half.half,
    'outs',               case when v_half.id is null then 0 else public._outs(v_half.id) end,
    'balls',              v_count.balls,
    'strikes',            v_count.strikes,
    'fouls',              v_count.fouls,
    'score',              jsonb_build_object('home', v_home, 'away', v_away),
    'linescore',          v_line,
    'runners',            jsonb_build_object('first', v_bases[1], 'second', v_bases[2], 'third', v_bases[3]),
    'batting_team_id',    v_half.batting_team_id,
    'fielding_team_id',   v_half.fielding_team_id,
    'batter',  case when v_batter.player_id is null then null
                    else jsonb_build_object('player_id', v_batter.player_id, 'batting_order', v_batter.batting_order) end,
    'on_deck', case when v_deck.player_id is null then null
                    else jsonb_build_object('player_id', v_deck.player_id, 'batting_order', v_deck.batting_order) end,
    'in_hole', case when v_hole.player_id is null then null
                    else jsonb_build_object('player_id', v_hole.player_id, 'batting_order', v_hole.batting_order) end,
    'pa_open',            v_pa.id is not null,
    'pitch_number_in_pa', v_count.pitches,
    'pitcher', case when v_pitcher is null then null
                    else jsonb_build_object('player_id', v_pitcher,
                                            'pitches', private.pitcher_game_pitches(p_game_id, v_pitcher)) end,
    'pitch_limit',        private.pitch_limit(p_game_id),
    'rest_rules',         case when jsonb_typeof(v_game.ruleset_snapshot->'pitch_count_rest_rules') = 'array'
                               then v_game.ruleset_snapshot->'pitch_count_rest_rules'
                               else '[]'::jsonb end,
    'pitcher_change_required', private.pitcher_change_required(p_game_id)
  );
end;
$$;

-- ============================================================
-- Grants
-- ============================================================
revoke all on function
  private.game_local_date(uuid),
  private.pitcher_game_pitches(uuid, uuid),
  private.pitch_limit(uuid),
  private.pitcher_change_required(uuid),
  private.pitcher_rest_until(uuid, uuid),
  private.rest_override_reason(uuid, text),
  private.record_rest_override(uuid, uuid, uuid, text),
  public.start_game(uuid, text),
  public.substitute(uuid, uuid, uuid, uuid, text, text, bigint, text),
  public.game_pitcher_rest(uuid)
  from public, anon;
grant execute on function
  private.game_local_date(uuid),
  private.pitcher_game_pitches(uuid, uuid),
  private.pitch_limit(uuid),
  private.pitcher_change_required(uuid),
  private.pitcher_rest_until(uuid, uuid),
  private.rest_override_reason(uuid, text),
  private.record_rest_override(uuid, uuid, uuid, text),
  public.start_game(uuid, text),
  public.substitute(uuid, uuid, uuid, uuid, text, text, bigint, text),
  public.game_pitcher_rest(uuid)
  to authenticated;

-- Trigger functions are never called directly; firing a trigger does not
-- check EXECUTE.
revoke all on function public.pitching_appearances_rules_guard(),
                       public.pitcher_rest_overrides_team_in_game(),
                       public.pitcher_rest_overrides_player_same_league()
  from public, anon, authenticated;
