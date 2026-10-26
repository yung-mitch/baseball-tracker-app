-- ============================================================
-- Phase 4, Task 2: optimistic concurrency by a per-game state version (D-47).
-- Tests: supabase/tests/26_version_guard_test.sql.
--
-- 1. games.state_version bigint not null default 0. It goes up by one for
--    every game_events row written and every change of an event's undone_at
--    (trigger game_events_bump_version, security definer, every writer), so
--    no write path can forget it: a start, a pitch, a ball in play, a free
--    base, a substitution, an undo, the end, and a reopen (whose
--    games_reopen_undo_game_end marks game_end undone) all move it.
--
-- 2. games_update_guard (same signature, so the trigger is kept): a change
--    of state_version is allowed only one trigger level down
--    (pg_trigger_depth() > 1, the bump trigger's own update). Any other
--    change is 42501 for everyone with auth.uid() set, league staff and super
--    admins included. The non-staff whole-row comparison leaves the column
--    out, so the bump during a scorer's write passes. SQL and the service
--    role (no auth.uid()) are not bound, as before.
--
-- 3. private.check_game_version(p_game, p_expected): 40001 "game changed:
--    expected version X, now Y" when p_expected is not null and differs from
--    the game's state_version. Security invoker (it runs inside the invoker
--    scoring RPCs, after their row lock, so the caller can see the row).
--
-- 4. A new last argument p_expected_version bigint default null on
--    record_pitch, record_ball_in_play, record_free_base, substitute,
--    undo_last and end_game: each calls check_game_version right after its
--    `select … for update` on the game row, before it reads or writes
--    anything else, so a stale call writes nothing. Null (or leaving it out)
--    skips the check, so SQL callers and older clients keep working.
--    Dropped and recreated from their latest definitions (record_pitch,
--    record_ball_in_play, record_free_base: 20261023000200; substitute:
--    20261026000100, its roster and re-entry checks kept; undo_last:
--    20261016000400; end_game: 20261016000300), then re-granted. start_game
--    takes none: a second start already fails with 55000.
--
-- 5. get_game_state returns 'version', the game's state_version, so every
--    scoring RPC's result carries the version the next call should send.
--
-- 6. save_lineup(p_game_id, p_team_id, p_slots, p_expected_slots jsonb
--    default null) (20261025000900 plus this). When p_expected_slots is
--    given, the team's stored slots and it are compared as sets of
--    {batting_order, player_id, fielding_position}; if they differ it is
--    40001 "lineup changed" and nothing is written. Only that team's slots
--    are compared, so one team's save never blocks the other team's. A
--    non-array is 22023. The permission (42501) and state (55000) checks
--    still come first. A transaction-level advisory lock per (game, team)
--    makes concurrent saves of one lineup queue, so the second one compares
--    against the first one's result.
-- ============================================================

-- ============================================================
-- 1. games.state_version and its bump trigger
-- ============================================================
alter table public.games add column state_version bigint not null default 0;

comment on column public.games.state_version is
  'Goes up by one on every game_events insert and undone_at change (trigger game_events_bump_version). Scoring RPCs take it as p_expected_version and refuse a stale one with 40001 (D-47). Clients cannot write it.';

create function public.game_events_bump_version()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.undone_at is not distinct from old.undone_at then
    return null;
  end if;
  update public.games set state_version = state_version + 1 where id = new.game_id;
  return null;
end;
$$;

create trigger game_events_bump_version
  after insert or update of undone_at on public.game_events
  for each row execute function public.game_events_bump_version();

revoke all on function public.game_events_bump_version() from public, anon, authenticated;

-- ============================================================
-- 2. games_update_guard (20261025000200_phase3_league_ops.sql plus the
--    state_version rule). Same signature, so the trigger is kept.
-- ============================================================
create or replace function public.games_update_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  -- state_version moves only through game_events_bump_version, whose own
  -- update runs one trigger level down (D-47). Everyone else is refused,
  -- league staff and super admins included.
  if new.state_version is distinct from old.state_version and pg_trigger_depth() < 2 then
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
-- 3. private.check_game_version
-- ============================================================
create function private.check_game_version(p_game uuid, p_expected bigint)
returns void language plpgsql
set search_path = public, pg_temp as $$
declare
  v_now bigint;
begin
  if p_expected is null then
    return;
  end if;
  select g.state_version into v_now from public.games g where g.id = p_game;
  if v_now is distinct from p_expected then
    raise exception 'game changed: expected version %, now %', p_expected, v_now
      using errcode = '40001';
  end if;
end;
$$;

revoke all on function private.check_game_version(uuid, bigint) from public, anon;
grant execute on function private.check_game_version(uuid, bigint) to authenticated;

-- ============================================================
-- 4. The scoring RPCs take p_expected_version. A new argument list needs
--    drop + create (create or replace would add an overload).
-- ============================================================
drop function public.record_pitch(uuid, text, numeric, numeric);
drop function public.record_ball_in_play(uuid, text, text, numeric, numeric, numeric, numeric, jsonb, int);
drop function public.record_free_base(uuid, text, numeric, numeric);
drop function public.substitute(uuid, uuid, uuid, uuid, text, text);
drop function public.undo_last(uuid);
drop function public.end_game(uuid);

create function public.record_pitch(
  p_game_id uuid,
  p_outcome text,
  p_zone_x  numeric default null,
  p_zone_y  numeric default null,
  p_expected_version bigint default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game     public.games;
  v_half     public.half_innings;
  v_pa       public.plate_appearances;
  v_count    record;
  v_pitch_no int;
  v_pa_event uuid;
  v_event    uuid;
  v_result   text;
begin
  if p_outcome is null or p_outcome not in ('ball','called_strike','swinging_strike','foul','foul_tip') then
    raise exception 'unknown pitch outcome: %', p_outcome using errcode = '22023';
  end if;

  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  perform private.check_game_version(p_game_id, p_expected_version);
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and is not being scored', p_game_id, v_game.status using errcode = '55000';
  end if;

  v_half := public._current_half(p_game_id);
  v_pa   := public._ensure_pa(p_game_id);

  select * into v_count from public._pa_count(v_pa.id);
  -- Numbered past undone pitches too: unique (plate_appearance_id, pitch_number).
  select coalesce(max(pitch_number), 0) + 1 into v_pitch_no from public.pitches where plate_appearance_id = v_pa.id;

  v_event := public._new_event(p_game_id, 'pitch', v_half.id);
  insert into public.pitches
    (event_id, plate_appearance_id, pitch_number, outcome, zone_x, zone_y, balls_before, strikes_before)
  values (v_event, v_pa.id, v_pitch_no, p_outcome, p_zone_x, p_zone_y, v_count.balls, v_count.strikes);

  if p_outcome = 'ball' and v_count.balls = 3 then
    perform public._record_forced_walk(p_game_id, v_pa.id, 'walk');
  elsif p_outcome in ('called_strike','swinging_strike','foul_tip') and v_count.strikes = 2 then
    v_result := case when p_outcome = 'called_strike' then 'strikeout_looking' else 'strikeout_swinging' end;
    -- A strikeout is an out, so it needs a plays row: v_pitching_stats sums
    -- plays.outs_recorded for innings pitched.
    v_pa_event := public._new_event(p_game_id, 'pa_end', v_half.id);
    insert into public.plays (game_id, event_id, plate_appearance_id, play_type, outs_recorded)
    values (p_game_id, v_pa_event, v_pa.id, 'out', 1);
    perform public._close_pa(v_pa.id, v_result, v_pa_event, 0);
    perform public._advance_half_if_three_outs(p_game_id);
  end if;

  return public.get_game_state(p_game_id);
end;
$$;

create function public.record_ball_in_play(
  p_game_id          uuid,
  p_result           text,
  p_batted_ball_type text,
  p_zone_x           numeric,
  p_zone_y           numeric,
  p_landing_x        numeric,
  p_landing_y        numeric,
  p_advances         jsonb,
  p_rbi              int default 0,
  p_expected_version bigint default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game       public.games;
  v_half       public.half_innings;
  v_pa         public.plate_appearances;
  v_play_type  text;
  v_count      record;
  v_pitch_no   int;
  v_bases      uuid[];
  v_after      uuid[];
  v_seen       uuid[] := array[]::uuid[];
  v_adv        record;
  v_outs_before int;
  v_outs       int := 0;
  v_runs       int := 0;
  v_batter_rows int := 0;
  v_play       uuid;
  v_pitch_event uuid;
  v_pa_event   uuid;
begin
  if p_result is null or p_result not in
       ('single','double','triple','home_run','groundout','flyout','lineout','popout',
        'sac_fly','sac_bunt','fielders_choice','reached_on_error','double_play','triple_play') then
    raise exception 'unknown result: %', p_result using errcode = '22023';
  end if;
  if p_batted_ball_type is not null and p_batted_ball_type not in ('ground','line','fly','popup','bunt') then
    raise exception 'unknown batted ball type: %', p_batted_ball_type using errcode = '22023';
  end if;
  if p_rbi is null or p_rbi not between 0 and 4 then
    raise exception 'rbi must be between 0 and 4' using errcode = '22023';
  end if;
  if p_advances is null or jsonb_typeof(p_advances) <> 'array' then
    raise exception 'p_advances must be a JSON array' using errcode = '22023';
  end if;

  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  perform private.check_game_version(p_game_id, p_expected_version);
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and is not being scored', p_game_id, v_game.status using errcode = '55000';
  end if;

  v_play_type := case
    when p_result in ('single','double','triple','home_run') then 'hit'
    when p_result = 'fielders_choice' then 'fielders_choice'
    when p_result = 'reached_on_error' then 'error'
    else 'out' end;

  -- Opening the plate appearance writes rows, so it comes after every check
  -- that depends only on the arguments. The advances are validated against the
  -- batter and the bases below, still before anything else is written; a
  -- refusal rolls the whole call back, including a plate appearance opened here.
  v_half := public._current_half(p_game_id);
  v_pa   := public._ensure_pa(p_game_id);

  v_bases       := public._runners(p_game_id);
  v_after       := v_bases;
  v_outs_before := public._outs(v_half.id);

  -- Pass 1: check each row on its own and lift every moving runner off the
  -- bases, so a runner may take the base another runner is leaving.
  for v_adv in
    select a.*
      from jsonb_to_recordset(p_advances)
             as a(runner_id uuid, from_base smallint, to_base smallint, is_out boolean, advance_reason text)
  loop
    if v_adv.runner_id is null or v_adv.from_base is null or v_adv.from_base not between 0 and 3 then
      raise exception 'each advance needs a runner_id and a from_base of 0 to 3' using errcode = '22023';
    end if;
    if v_adv.runner_id = any (v_seen) then
      raise exception 'runner % appears more than once', v_adv.runner_id using errcode = '22023';
    end if;
    v_seen := v_seen || v_adv.runner_id;
    if v_adv.advance_reason is null or v_adv.advance_reason not in
         ('hit','walk','steal','error','wild_pitch','passed_ball','fielders_choice','forced','balk',
          'tag_up','defensive_indifference') then
      raise exception 'unknown advance_reason: %', v_adv.advance_reason using errcode = '22023';
    end if;

    if coalesce(v_adv.is_out, false) then
      v_outs := v_outs + 1;
    else
      if v_adv.to_base is null or v_adv.to_base not between 1 and 4 then
        raise exception 'a runner who is not out needs a to_base of 1 to 4' using errcode = '22023';
      end if;
      if v_adv.to_base < v_adv.from_base then
        raise exception 'runner % cannot move backwards from base % to %',
          v_adv.runner_id, v_adv.from_base, v_adv.to_base using errcode = '22023';
      end if;
      if v_adv.to_base = 4 then
        v_runs := v_runs + 1;
      end if;
    end if;

    if v_adv.from_base = 0 then
      if v_adv.runner_id <> v_pa.batter_id then
        raise exception 'the from_base 0 row must be the batter at the plate' using errcode = '22023';
      end if;
      v_batter_rows := v_batter_rows + 1;
    else
      if v_bases[v_adv.from_base] is distinct from v_adv.runner_id then
        raise exception 'runner % is not on base %', v_adv.runner_id, v_adv.from_base using errcode = '22023';
      end if;
      v_after[v_adv.from_base] := null;
    end if;
  end loop;

  if v_batter_rows <> 1 then
    raise exception 'p_advances needs exactly one row for the batter (from_base 0)' using errcode = '22023';
  end if;
  if v_outs_before + v_outs > 3 then
    raise exception 'this play would make % outs in the half inning', v_outs_before + v_outs using errcode = '22023';
  end if;

  -- Pass 2: put the safe runners on their new bases; nobody may share one.
  for v_adv in
    select a.*
      from jsonb_to_recordset(p_advances)
             as a(runner_id uuid, from_base smallint, to_base smallint, is_out boolean, advance_reason text)
     where not coalesce(a.is_out, false) and a.to_base between 1 and 3
  loop
    if v_after[v_adv.to_base] is not null then
      raise exception 'two runners cannot be on base %', v_adv.to_base using errcode = '22023';
    end if;
    v_after[v_adv.to_base] := v_adv.runner_id;
  end loop;

  -- Everything checks out: write.
  select * into v_count from public._pa_count(v_pa.id);
  select coalesce(max(pitch_number), 0) + 1 into v_pitch_no from public.pitches where plate_appearance_id = v_pa.id;

  v_pitch_event := public._new_event(p_game_id, 'ball_in_play', v_half.id);
  insert into public.pitches
    (event_id, plate_appearance_id, pitch_number, outcome, zone_x, zone_y, balls_before, strikes_before)
  values (v_pitch_event, v_pa.id, v_pitch_no, 'in_play',
          p_zone_x, p_zone_y,  -- as given: outside 0..1 means off the plate, same as record_pitch
          v_count.balls, v_count.strikes);

  v_pa_event := public._new_event(p_game_id, 'pa_end', v_half.id);
  insert into public.plays
    (game_id, event_id, plate_appearance_id, play_type, batted_ball_type, outs_recorded, runs_scored)
  values (p_game_id, v_pa_event, v_pa.id, v_play_type, p_batted_ball_type, v_outs, v_runs)
  returning id into v_play;

  -- A hit location needs all three of where it landed and how it travelled.
  -- Landing coordinates off the field are clamped to the edge, never refused: a scorer
  -- tapping just outside the drawn diamond should still get the play recorded.
  if p_landing_x is not null and p_landing_y is not null and p_batted_ball_type is not null then
    insert into public.hit_locations (play_id, landing_x, landing_y, trajectory)
    values (v_play, greatest(0, least(1, p_landing_x)), greatest(0, least(1, p_landing_y)),
            p_batted_ball_type);
  end if;

  v_outs := 0;
  for v_adv in
    select (e.elem->>'runner_id')::uuid                      as runner_id,
           (e.elem->>'from_base')::smallint                  as from_base,
           (e.elem->>'to_base')::smallint                    as to_base,
           coalesce((e.elem->>'is_out')::boolean, false)     as is_out,
           e.elem->>'advance_reason'                         as advance_reason
      from jsonb_array_elements(p_advances) with ordinality as e(elem, ord)
     order by e.ord
  loop
    if coalesce(v_adv.is_out, false) then
      v_outs := v_outs + 1;
      insert into public.runner_advances
        (play_id, runner_id, from_base, to_base, is_out, out_number, advance_reason)
      values (v_play, v_adv.runner_id, v_adv.from_base, null, true,
              v_outs_before + v_outs, v_adv.advance_reason);
    else
      insert into public.runner_advances
        (play_id, runner_id, from_base, to_base, is_out, advance_reason)
      values (v_play, v_adv.runner_id, v_adv.from_base, v_adv.to_base, false, v_adv.advance_reason);
    end if;
  end loop;

  perform public._close_pa(v_pa.id, p_result, v_pa_event, p_rbi);
  perform public._advance_half_if_three_outs(p_game_id);

  return public.get_game_state(p_game_id);
end;
$$;

create function public.record_free_base(
  p_game_id uuid,
  p_kind    text,
  p_zone_x  numeric default null,
  p_zone_y  numeric default null,
  p_expected_version bigint default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game     public.games;
  v_half     public.half_innings;
  v_pa       public.plate_appearances;
  v_count    record;
  v_pitch_no int;
  v_event    uuid;
begin
  if p_kind is null or p_kind not in ('intentional_walk', 'hbp') then
    raise exception 'unknown free base kind: %', p_kind using errcode = '22023';
  end if;

  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  perform private.check_game_version(p_game_id, p_expected_version);
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and is not being scored', p_game_id, v_game.status using errcode = '55000';
  end if;

  v_half := public._current_half(p_game_id);
  v_pa   := public._ensure_pa(p_game_id);

  if p_kind = 'hbp' then
    select * into v_count from public._pa_count(v_pa.id);
    select coalesce(max(pitch_number), 0) + 1 into v_pitch_no from public.pitches where plate_appearance_id = v_pa.id;
    v_event := public._new_event(p_game_id, 'pitch', v_half.id);
    insert into public.pitches
      (event_id, plate_appearance_id, pitch_number, outcome, zone_x, zone_y, balls_before, strikes_before)
    values (v_event, v_pa.id, v_pitch_no, 'hit_by_pitch', p_zone_x, p_zone_y,
            v_count.balls, v_count.strikes);
  end if;

  perform public._record_forced_walk(p_game_id, v_pa.id, p_kind);

  return public.get_game_state(p_game_id);
end;
$$;

create function public.substitute(
  p_game_id      uuid,
  p_team_id      uuid,
  p_player_out   uuid,
  p_player_in    uuid,
  p_sub_type     text,
  p_new_position text default null,
  p_expected_version bigint default null)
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

  v_event := public._new_event(p_game_id, 'substitution', v_half.id);
  insert into public.substitutions
    (event_id, game_id, team_id, player_out_id, player_in_id, batting_order, new_position, sub_type)
  values (v_event, p_game_id, p_team_id, p_player_out, p_player_in, v_order, p_new_position, p_sub_type);

  v_pa := public._open_pa(p_game_id);

  if p_sub_type = 'pitching_change' then
    update public.pitching_appearances set exited_event_id = v_event where id = v_app.id;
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

create function public.undo_last(p_game_id uuid, p_expected_version bigint default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game  public.games;
  v_last  public.game_events;
  v_cause public.game_events;
  v_ids   uuid[];
  v_pa    public.plate_appearances;
  v_pitch uuid;
  v_sub   public.substitutions;
  v_start public.game_events;
begin
  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  perform private.check_game_version(p_game_id, p_expected_version);
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and is not being scored', p_game_id, v_game.status using errcode = '55000';
  end if;

  select * into v_last from public.game_events
   where game_id = p_game_id and undone_at is null
   order by seq desc limit 1;
  if v_last.id is null or v_last.event_type = 'game_start' then
    raise exception 'game % has nothing to undo', p_game_id using errcode = '02000';
  end if;

  v_ids   := array[v_last.id];
  v_cause := v_last;

  -- An inning_end is the tail of the event that made the third out: undo both.
  if v_last.event_type = 'inning_end' then
    select * into v_cause from public.game_events
     where game_id = p_game_id and undone_at is null and seq < v_last.seq
     order by seq desc limit 1;
    if v_cause.id is null or v_cause.event_type = 'game_start' then
      v_cause := v_last;
    else
      v_ids := v_ids || v_cause.id;
    end if;
  end if;

  if v_cause.event_type = 'pa_end' then
    -- A pa_end closes a plate appearance; take its closing pitch with it.
    select * into v_pa from public.plate_appearances where result_event_id = v_cause.id;
    if v_pa.id is not null and v_pa.result is distinct from 'intentional_walk' then
      select e.id into v_pitch
        from public.pitches p
        join public.game_events e on e.id = p.event_id and e.undone_at is null
       where p.plate_appearance_id = v_pa.id
       order by e.seq desc limit 1;
      if v_pitch is not null then
        v_ids := v_ids || v_pitch;
      end if;
    end if;
  elsif v_cause.event_type in ('pitch', 'ball_in_play') then
    -- A lone pitch: the plate appearance it belongs to (open, since nothing
    -- closed it after this pitch).
    select pa.* into v_pa
      from public.pitches p
      join public.plate_appearances pa on pa.id = p.plate_appearance_id
     where p.event_id = v_cause.id;
  end if;

  -- Nothing left of the at-bat but its start: take that too, unless something
  -- live (a substitution) happened after the pa_start; undo never jumps over it.
  if v_pa.id is not null then
    select * into v_start from public.game_events
     where id = v_pa.start_event_id and undone_at is null;
    if v_start.id is not null
       and not exists (select 1
                         from public.pitches p
                         join public.game_events e on e.id = p.event_id and e.undone_at is null
                        where p.plate_appearance_id = v_pa.id and e.id <> all (v_ids))
       and not exists (select 1
                         from public.game_events e
                        where e.game_id = p_game_id and e.undone_at is null
                          and e.seq > v_start.seq and e.id <> all (v_ids)) then
      v_ids := v_ids || v_start.id;
    end if;
  end if;

  -- A substitution changed rows that are not derived from undone_at: put them back.
  if v_last.event_type = 'substitution' then
    select * into v_sub from public.substitutions where event_id = v_last.id;
    if v_sub.id is not null then
      v_pa := public._open_pa(p_game_id);
      if v_sub.sub_type = 'pitching_change' then
        -- The new appearance is closed on its own entry event, which is undone:
        -- v_play_pitcher and v_pitcher_workload both ignore it. Only then can
        -- the old appearance be open again (one open appearance per team).
        update public.pitching_appearances
           set exited_event_id = entered_event_id
         where entered_event_id = v_last.id;
        update public.pitching_appearances
           set exited_event_id = null
         where exited_event_id = v_last.id and entered_event_id <> v_last.id;
        if v_pa.id is not null and v_pa.pitcher_id = v_sub.player_in_id then
          update public.plate_appearances set pitcher_id = v_sub.player_out_id where id = v_pa.id;
        end if;
      elsif v_sub.sub_type in ('pinch_hit', 'defensive', 're_entry') then
        if v_pa.id is not null and v_pa.batter_id = v_sub.player_in_id then
          update public.plate_appearances set batter_id = v_sub.player_out_id where id = v_pa.id;
        end if;
      end if;
    end if;
  end if;

  update public.game_events set undone_at = now() where id = any (v_ids);

  return public.get_game_state(p_game_id);
end;
$$;

create function public.end_game(p_game_id uuid, p_expected_version bigint default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game public.games;
begin
  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  perform private.check_game_version(p_game_id, p_expected_version);
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and cannot be ended', p_game_id, v_game.status using errcode = '55000';
  end if;

  perform public._new_event(p_game_id, 'game_end', null);
  update public.games set status = 'final' where id = p_game_id;

  return public.get_game_state(p_game_id);
end;
$$;

revoke all on function
  public.record_pitch(uuid, text, numeric, numeric, bigint),
  public.record_ball_in_play(uuid, text, text, numeric, numeric, numeric, numeric, jsonb, int, bigint),
  public.record_free_base(uuid, text, numeric, numeric, bigint),
  public.substitute(uuid, uuid, uuid, uuid, text, text, bigint),
  public.undo_last(uuid, bigint),
  public.end_game(uuid, bigint)
  from public, anon;
grant execute on function
  public.record_pitch(uuid, text, numeric, numeric, bigint),
  public.record_ball_in_play(uuid, text, text, numeric, numeric, numeric, numeric, jsonb, int, bigint),
  public.record_free_base(uuid, text, numeric, numeric, bigint),
  public.substitute(uuid, uuid, uuid, uuid, text, text, bigint),
  public.undo_last(uuid, bigint),
  public.end_game(uuid, bigint)
  to authenticated;

-- ============================================================
-- 5. get_game_state returns 'version' (20261016000100_scoring_rpcs.sql plus
--    that key). Same signature, so grants are kept.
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
    'pitch_number_in_pa', v_count.pitches
  );
end;
$$;

-- ============================================================
-- 6. save_lineup takes p_expected_slots (20261025000900 plus the lock and
--    the expected-slots check).
-- ============================================================
drop function public.save_lineup(uuid, uuid, jsonb);

create function public.save_lineup(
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
  -- compared as a set of slots (D-47).
  if p_expected_slots is not null then
    if jsonb_typeof(p_expected_slots) <> 'array' then
      raise exception 'p_expected_slots must be a JSON array' using errcode = '22023';
    end if;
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

  delete from public.lineup_slots s where s.game_id = p_game_id and s.team_id = p_team_id;

  insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
  select p_game_id, p_team_id, u.batting_order, u.player_id, u.fielding_position
    from unnest(v_orders, v_players, v_positions) as u(batting_order, player_id, fielding_position);
end;
$$;

revoke all on function public.save_lineup(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_lineup(uuid, uuid, jsonb, jsonb) to authenticated;
