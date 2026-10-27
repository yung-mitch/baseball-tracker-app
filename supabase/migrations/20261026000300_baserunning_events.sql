-- ============================================================
-- Phase 4, Task 3: baserunning events, sac fly, earned runs and stats
-- (D-48, D-49). Tests: supabase/tests/27_baserunning_test.sql.
--
-- 1. CHECKs: plays.play_type gains 'advance_on_error';
--    runner_advances.advance_reason gains 'caught_stealing' and 'pickoff'.
--
-- 2. public.record_runner_event(p_game_id, p_kind, p_advances,
--    p_expected_version default null) returns the game state. Security
--    invoker, so only the game's scorer can write (P0002 for anyone else,
--    as for every scoring RPC). One kind per event (D-48):
--      stolen_base, wild_pitch, passed_ball, defensive_indifference,
--      advance_on_error   at least one row, every runner safe;
--      caught_stealing, pickoff   exactly one row, the runner out;
--      balk               one row per runner on base, each up one base.
--    p_advances is an array of {runner_id, from_base 1-3, to_base 2-4 or
--    null, is_out}; runners not listed stay put. Each runner must be on his
--    from_base now and listed once, a safe runner moves forward, no two
--    runners may end on one base (runners who stay count), and the half may
--    not pass three outs. Every refusal is 22023; a game not in progress is
--    55000; a stale version is 40001 (Task 2's guard, after the lock and
--    before the status check, like the other scoring RPCs).
--    Writes one 'baserunning' event in the current half, one plays row
--    (play_type = the kind, no plate appearance, outs_recorded = the outs)
--    and one runner_advances row per runner (out_number for an out; the
--    reason steal, caught_stealing, wild_pitch, passed_ball, pickoff, balk,
--    defensive_indifference or error). On the third out an open plate
--    appearance is closed as 'inning_ended' with this event as its result
--    event, then _advance_half_if_three_outs flips the half.
--
-- 3. _current_batter: when the batting team's last plate appearance ended
--    'inning_ended', the same slot bats next (he never finished his turn).
--    undo_last needs no change: a baserunning event is undone alone, with
--    its inning_end when it made the third out, and the at-bat it closed
--    reopens because its result event is undone (_open_pa).
--
-- 4. record_ball_in_play (same signature; 20261026000200 plus this): the
--    result is stored as 'sac_fly' when p_result is flyout or lineout (or
--    sac_fly), the batted ball is a fly or a line drive, there were fewer
--    than two out, the batter is the play's only out and a runner other
--    than the batter scores (D-49). A sent 'sac_fly' that fails those is
--    22023 "a sacrifice fly needs a run to score with fewer than two out".
--
-- 5. save_lineup (same signature; 20261026000200 plus this): each element
--    of p_expected_slots must be an object with a number batting_order, a
--    uuid string player_id and a string fielding_position, or it is 22023,
--    before the 40001 comparison (Task 2 review).
--
-- 6. Views (create or replace; columns appended, never reordered):
--    v_pitching_stats: a run is also unearned when it scored on a
--      passed_ball or advance_on_error play, or its advance_reason is
--      passed_ball or error; new columns wp and bk count live wild_pitch and
--      balk plays charged through v_play_pitcher.
--    v_batting_stats: new columns sb (safe rows on stolen_base plays) and
--      cs (out rows on caught_stealing plays); a runner with a steal but no
--      plate appearance gets a row with pa = 0.
-- ============================================================

-- ============================================================
-- 1. CHECKs
-- ============================================================
alter table public.plays drop constraint plays_play_type_check;
alter table public.plays add constraint plays_play_type_check check (play_type in
  ('hit','out','error','fielders_choice','stolen_base','caught_stealing',
   'wild_pitch','passed_ball','balk','pickoff','defensive_indifference',
   'walk','hit_by_pitch','advance_on_error'));

alter table public.runner_advances drop constraint runner_advances_advance_reason_check;
alter table public.runner_advances add constraint runner_advances_advance_reason_check check (advance_reason in
  ('hit','walk','steal','error','wild_pitch','passed_ball','fielders_choice','forced','balk',
   'tag_up','defensive_indifference','caught_stealing','pickoff'));

-- ============================================================
-- 2. record_runner_event
-- ============================================================
create function public.record_runner_event(
  p_game_id          uuid,
  p_kind             text,
  p_advances         jsonb,
  p_expected_version bigint default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game        public.games;
  v_half        public.half_innings;
  v_pa          public.plate_appearances;
  v_elem        jsonb;
  v_runner      uuid;
  v_from        numeric;
  v_to          numeric;
  v_out         boolean;
  v_runners     uuid[]    := array[]::uuid[];
  v_froms       int[]     := array[]::int[];
  v_tos         int[]     := array[]::int[];
  v_is_out      boolean[] := array[]::boolean[];
  v_n           int;
  v_bases       uuid[];
  v_after       uuid[];
  v_outs_before int;
  v_outs        int := 0;
  v_runs        int := 0;
  v_out_no      int := 0;
  v_event       uuid;
  v_play        uuid;
  v_reason      text;
  i             int;
begin
  if p_kind is null or p_kind not in
       ('stolen_base','caught_stealing','wild_pitch','passed_ball','pickoff','balk',
        'defensive_indifference','advance_on_error') then
    raise exception 'unknown runner event: %', p_kind using errcode = '22023';
  end if;
  if p_advances is null or jsonb_typeof(p_advances) <> 'array' then
    raise exception 'p_advances must be a JSON array' using errcode = '22023';
  end if;

  -- Each row on its own: its shape, a forward move for a safe runner, no
  -- runner twice. Checked before the lock: these depend on the arguments only.
  for v_elem in select e.value from jsonb_array_elements(p_advances) as e loop
    if jsonb_typeof(v_elem) <> 'object'
       or jsonb_typeof(v_elem -> 'runner_id') is distinct from 'string'
       or jsonb_typeof(v_elem -> 'from_base') is distinct from 'number'
       or coalesce(jsonb_typeof(v_elem -> 'to_base'), 'null') not in ('number', 'null')
       or coalesce(jsonb_typeof(v_elem -> 'is_out'), 'null') not in ('boolean', 'null')
    then
      raise exception 'each row needs a runner_id, a from_base, a to_base (or null) and is_out'
        using errcode = '22023';
    end if;

    begin
      v_runner := (v_elem ->> 'runner_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'runner_id must be a uuid' using errcode = '22023';
    end;
    v_from := (v_elem ->> 'from_base')::numeric;
    v_to   := (v_elem ->> 'to_base')::numeric;
    v_out  := coalesce((v_elem ->> 'is_out')::boolean, false);

    if v_from not in (1, 2, 3) then
      raise exception 'from_base must be 1, 2 or 3' using errcode = '22023';
    end if;
    if v_runner = any (v_runners) then
      raise exception 'runner % appears more than once', v_runner using errcode = '22023';
    end if;
    if v_out then
      if v_to is not null then
        raise exception 'a runner who is out has no to_base' using errcode = '22023';
      end if;
    else
      if v_to is null or v_to not in (2, 3, 4) then
        raise exception 'a runner who is safe needs a to_base of 2, 3 or 4' using errcode = '22023';
      end if;
      if v_to <= v_from then
        raise exception 'runner % must move forward from base %', v_runner, v_from using errcode = '22023';
      end if;
    end if;

    v_runners := v_runners || v_runner;
    v_froms   := v_froms || v_from::int;
    v_tos     := v_tos || v_to::int;
    v_is_out  := v_is_out || v_out;
    if v_out then
      v_outs := v_outs + 1;
    elsif v_to = 4 then
      v_runs := v_runs + 1;
    end if;
  end loop;
  v_n := coalesce(array_length(v_runners, 1), 0);

  -- The rows a kind allows (D-48: one kind per event).
  if p_kind in ('caught_stealing', 'pickoff') then
    if v_n <> 1 or v_outs <> 1 then
      raise exception 'a % has exactly one row, the runner put out', replace(p_kind, '_', ' ')
        using errcode = '22023';
    end if;
  else
    if v_n = 0 then
      raise exception 'a % needs at least one runner', replace(p_kind, '_', ' ') using errcode = '22023';
    end if;
    if v_outs > 0 then
      raise exception 'no runner is out on a %', replace(p_kind, '_', ' ') using errcode = '22023';
    end if;
    if p_kind = 'balk' then
      for i in 1..v_n loop
        if v_tos[i] <> v_froms[i] + 1 then
          raise exception 'on a balk each runner moves up exactly one base' using errcode = '22023';
        end if;
      end loop;
    end if;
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
  if v_half.id is null then
    raise exception 'game % has no half inning in progress', p_game_id using errcode = '55000';
  end if;
  v_bases       := public._runners(p_game_id);
  v_after       := v_bases;
  v_outs_before := public._outs(v_half.id);

  -- Against the bases now: everyone listed is where the row says, a balk
  -- moves every runner, and the moves leave one runner per base.
  for i in 1..v_n loop
    if v_bases[v_froms[i]] is distinct from v_runners[i] then
      raise exception 'runner % is not on base %', v_runners[i], v_froms[i] using errcode = '22023';
    end if;
    v_after[v_froms[i]] := null;
  end loop;
  if p_kind = 'balk'
     and v_n <> (select count(*) from unnest(v_bases) as b(runner) where b.runner is not null) then
    raise exception 'on a balk every runner on base moves up one' using errcode = '22023';
  end if;
  for i in 1..v_n loop
    if not v_is_out[i] and v_tos[i] between 1 and 3 then
      if v_after[v_tos[i]] is not null then
        raise exception 'two runners cannot be on base %', v_tos[i] using errcode = '22023';
      end if;
      v_after[v_tos[i]] := v_runners[i];
    end if;
  end loop;
  if v_outs_before + v_outs > 3 then
    raise exception 'this event would make % outs in the half inning', v_outs_before + v_outs
      using errcode = '22023';
  end if;

  -- Everything checks out: write.
  v_event := public._new_event(p_game_id, 'baserunning', v_half.id);
  insert into public.plays (game_id, event_id, plate_appearance_id, play_type, outs_recorded, runs_scored)
  values (p_game_id, v_event, null, p_kind, v_outs, v_runs)
  returning id into v_play;

  v_reason := case p_kind
    when 'stolen_base'      then 'steal'
    when 'advance_on_error' then 'error'
    else p_kind end;
  for i in 1..v_n loop
    if v_is_out[i] then
      v_out_no := v_out_no + 1;
      insert into public.runner_advances
        (play_id, runner_id, from_base, to_base, is_out, out_number, advance_reason)
      values (v_play, v_runners[i], v_froms[i], null, true, v_outs_before + v_out_no, v_reason);
    else
      insert into public.runner_advances
        (play_id, runner_id, from_base, to_base, is_out, advance_reason)
      values (v_play, v_runners[i], v_froms[i], v_tos[i], false, v_reason);
    end if;
  end loop;

  -- The third out on the bases ends the batter's turn unfinished: his
  -- at-bat closes as 'inning_ended' on this event, and he leads off when
  -- his team next bats (_current_batter). Undoing this event reopens it.
  if v_outs_before + v_outs >= 3 then
    v_pa := public._open_pa(p_game_id);
    if v_pa.id is not null then
      perform public._close_pa(v_pa.id, 'inning_ended', v_event, 0);
    end if;
    perform public._advance_half_if_three_outs(p_game_id);
  end if;

  return public.get_game_state(p_game_id);
end;
$$;

revoke all on function public.record_runner_event(uuid, text, jsonb, bigint) from public, anon;
grant execute on function public.record_runner_event(uuid, text, jsonb, bigint) to authenticated;

-- ============================================================
-- 3. _current_batter (20261016000300_undo_sub_end.sql plus the
--    'inning_ended' rule). Same signature, so grants are kept.
-- ============================================================
create or replace function public._current_batter(p_game_id uuid)
returns table (player_id uuid, batting_order smallint)
language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_half   public.half_innings;
  v_pa     public.plate_appearances;
  v_last   smallint;
  v_result text;
begin
  v_half := public._current_half(p_game_id);
  if v_half.id is null then
    return;
  end if;

  v_pa := public._open_pa(p_game_id);
  if v_pa.id is not null then
    return query select v_pa.batter_id, v_pa.batting_order;
    return;
  end if;

  -- The batting team's last plate appearance decides who is up: the next
  -- slot, or the same slot when it ended 'inning_ended' (record_runner_event
  -- made the third out on the bases while he batted, so he never finished).
  select pa.batting_order, pa.result into v_last, v_result
    from public.plate_appearances pa
    join public.half_innings hi on hi.id = pa.half_inning_id
    join public.game_events se on se.id = pa.start_event_id and se.undone_at is null
   where pa.game_id = p_game_id and hi.batting_team_id = v_half.batting_team_id
   order by pa.pa_number_in_game desc
   limit 1;

  if v_last is null then
    return query
      select l.player_id, l.batting_order from public._lineup(p_game_id, v_half.batting_team_id) l
       order by l.batting_order limit 1;
  else
    return query select * from public._lineup_slot_after(p_game_id, v_half.batting_team_id, v_last,
                                                          case when v_result = 'inning_ended' then 0 else 1 end);
  end if;
end;
$$;

-- ============================================================
-- 4. record_ball_in_play classifies the sac fly (20261026000200 plus the
--    classification). Same signature, so grants are kept.
-- ============================================================
create or replace function public.record_ball_in_play(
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
  v_batter_out boolean := false;
  v_runner_runs int := 0;
  v_sac_fly    boolean;
  v_result     text;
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
        if v_adv.from_base > 0 then
          v_runner_runs := v_runner_runs + 1;
        end if;
      end if;
    end if;

    if v_adv.from_base = 0 then
      if v_adv.runner_id <> v_pa.batter_id then
        raise exception 'the from_base 0 row must be the batter at the plate' using errcode = '22023';
      end if;
      v_batter_rows := v_batter_rows + 1;
      v_batter_out  := coalesce(v_adv.is_out, false);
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

  -- The server decides what a sacrifice fly is (D-49): a fly ball or line
  -- drive caught for the play's only out, the batter's, with fewer than two
  -- out before it and a runner other than the batter scoring.
  v_sac_fly := coalesce(
    p_result in ('flyout', 'lineout', 'sac_fly')
      and p_batted_ball_type in ('fly', 'line')
      and v_outs_before < 2
      and v_outs = 1
      and v_batter_out
      and v_runner_runs >= 1,
    false);
  if p_result = 'sac_fly' and not v_sac_fly then
    raise exception 'a sacrifice fly needs a run to score with fewer than two out' using errcode = '22023';
  end if;
  v_result := case when v_sac_fly then 'sac_fly' else p_result end;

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

  perform public._close_pa(v_pa.id, v_result, v_pa_event, p_rbi);
  perform public._advance_half_if_three_outs(p_game_id);

  return public.get_game_state(p_game_id);
end;
$$;

-- ============================================================
-- 5. save_lineup shape-checks p_expected_slots (20261026000200 plus that
--    check). Same signature, so grants are kept.
-- ============================================================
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

  delete from public.lineup_slots s where s.game_id = p_game_id and s.team_id = p_team_id;

  insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
  select p_game_id, p_team_id, u.batting_order, u.player_id, u.fielding_position
    from unnest(v_orders, v_players, v_positions) as u(batting_order, player_id, fielding_position);
end;
$$;

-- ============================================================
-- 6. Stats views (20261023000200_role_based_access.sql plus the columns
--    below). create or replace keeps the grants and the column order, so the
--    new columns go last. Read the comments there for the conventions; only
--    what changed is described here.
-- ============================================================

-- Batting: sb and cs come from the runner rows of live stolen_base and
-- caught_stealing plays. A runner can have them without a plate appearance
-- (a pinch or courtesy runner), so the keys are the union of batters and
-- runners, and a runner-only row reads 0 for every plate appearance count.
create or replace view public.v_batting_stats with (security_invoker = true) as
with counted as (
  select
    pa.game_id,
    pa.batter_id as player_id,
    -- 'inning_ended' means the batter never completed his turn at bat: the
    -- third out was made on the bases. No plate appearance is charged.
    count(*) filter (where pa.result is distinct from 'inning_ended')         as pa,
    -- 'strikeout_dropped_third' is deliberately absent from this exclusion
    -- list: reaching on a dropped third strike is still an at bat.
    count(*) filter (where pa.result not in
      ('walk','intentional_walk','hbp','sac_fly','sac_bunt','catcher_interference',
       'inning_ended'))                                                       as ab,
    count(*) filter (where pa.result in ('single','double','triple','home_run')) as h,
    count(*) filter (where pa.result = 'single')      as singles,
    count(*) filter (where pa.result = 'double')      as doubles,
    count(*) filter (where pa.result = 'triple')      as triples,
    count(*) filter (where pa.result = 'home_run')    as hr,
    count(*) filter (where pa.result in ('walk','intentional_walk')) as bb,
    count(*) filter (where pa.result = 'hbp')         as hbp,
    count(*) filter (where pa.result in
      ('strikeout_swinging','strikeout_looking','strikeout_dropped_third'))    as k,
    count(*) filter (where pa.result = 'sac_fly')     as sf,
    coalesce(sum(pa.rbi), 0)                          as rbi
  from public.v_scored_plate_appearances pa
  group by pa.game_id, pa.batter_id
),
running as (
  select
    pl.game_id,
    ra.runner_id as player_id,
    count(*) filter (where pl.play_type = 'stolen_base' and not ra.is_out)  as sb,
    count(*) filter (where pl.play_type = 'caught_stealing' and ra.is_out)  as cs
  from public.runner_advances ra
  join public.plays pl       on pl.id = ra.play_id
  join public.game_events e  on e.id = pl.event_id and e.undone_at is null
  where pl.play_type in ('stolen_base', 'caught_stealing')
  group by pl.game_id, ra.runner_id
),
keys as (
  select game_id, player_id from counted
  union
  select game_id, player_id from running
),
c as (
  select
    ky.game_id,
    ky.player_id,
    coalesce(t.pa, 0)      as pa,
    coalesce(t.ab, 0)      as ab,
    coalesce(t.h, 0)       as h,
    coalesce(t.singles, 0) as singles,
    coalesce(t.doubles, 0) as doubles,
    coalesce(t.triples, 0) as triples,
    coalesce(t.hr, 0)      as hr,
    coalesce(t.bb, 0)      as bb,
    coalesce(t.hbp, 0)     as hbp,
    coalesce(t.k, 0)       as k,
    coalesce(t.sf, 0)      as sf,
    coalesce(t.rbi, 0)     as rbi
  from keys ky
  left join counted t on t.game_id = ky.game_id and t.player_id = ky.player_id
)
select
  c.*,
  round(c.h::numeric / nullif(c.ab, 0), 3) as avg,
  round((c.h + c.bb + c.hbp)::numeric / nullif(c.ab + c.bb + c.hbp + c.sf, 0), 3) as obp,
  round((c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0), 3) as slg,
  case
    when (c.ab + c.bb + c.hbp + c.sf) = 0 then null
    else round(
      (c.h + c.bb + c.hbp)::numeric / (c.ab + c.bb + c.hbp + c.sf)
      + coalesce(
          (c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0),
          0), 3)
  end as ops,
  coalesce(r.sb, 0) as sb,
  coalesce(r.cs, 0) as cs
from c
left join running r on r.game_id = c.game_id and r.player_id = c.player_id;

-- Pitching: a run is also unearned when it scored on a passed ball or on an
-- advance on an error (as its own baserunning event, D-48), or when its own
-- advance_reason says passed_ball or error. These need no fielding credit:
-- the app does not record fielding credits yet. wp and bk count live
-- wild_pitch and balk plays, charged like outs and runs to whoever was on the
-- mound when the play happened (v_play_pitcher).
create or replace view public.v_pitching_stats with (security_invoker = true) as
with outs as (
  select vpp.game_id, vpp.pitcher_id, sum(pl.outs_recorded) as outs_recorded
  from public.plays pl
  join public.v_play_pitcher vpp on vpp.play_id = pl.id
  group by vpp.game_id, vpp.pitcher_id
),
runs as (
  select
    vpp.game_id, vpp.pitcher_id,
    count(*)                                          as r,
    count(*) filter (where not ra_flag.unearned)      as er
  from public.runner_advances ra
  join public.plays pl on pl.id = ra.play_id
  join public.v_play_pitcher vpp on vpp.play_id = pl.id
  cross join lateral (
    select (pl.play_type in ('error', 'passed_ball', 'advance_on_error')
            or ra.advance_reason in ('passed_ball', 'error')
            or exists (select 1 from public.fielding_credits fc
                        where fc.play_id = pl.id and fc.credit_type = 'error')) as unearned
  ) ra_flag(unearned)
  where ra.to_base = 4 and not ra.is_out
  group by vpp.game_id, vpp.pitcher_id
),
batters as (
  select
    pa.game_id, pa.pitcher_id,
    count(*) filter (where pa.result is distinct from 'inning_ended')          as bf,
    count(*) filter (where pa.result in ('single','double','triple','home_run')) as h,
    count(*) filter (where pa.result in ('walk','intentional_walk'))           as bb,
    count(*) filter (where pa.result in
      ('strikeout_swinging','strikeout_looking','strikeout_dropped_third'))    as k
  from public.v_scored_plate_appearances pa
  group by pa.game_id, pa.pitcher_id
),
pitch_counts as (
  select pa.game_id, pa.pitcher_id, count(p.id) as pitches
  from public.pitches p
  join public.plate_appearances pa on pa.id = p.plate_appearance_id
  join public.game_events e on e.id = p.event_id and e.undone_at is null
  group by pa.game_id, pa.pitcher_id
),
mound as (
  select
    vpp.game_id, vpp.pitcher_id,
    count(*) filter (where pl.play_type = 'wild_pitch') as wp,
    count(*) filter (where pl.play_type = 'balk')       as bk
  from public.plays pl
  join public.v_play_pitcher vpp on vpp.play_id = pl.id
  where pl.play_type in ('wild_pitch', 'balk')
  group by vpp.game_id, vpp.pitcher_id
),
keys as (
  select game_id, pitcher_id from outs
  union
  select game_id, pitcher_id from runs
  union
  select game_id, pitcher_id from batters
  union
  select game_id, pitcher_id from pitch_counts
  union
  select game_id, pitcher_id from mound
)
select
  k.game_id,
  k.pitcher_id                                  as player_id,
  coalesce(o.outs_recorded, 0)                  as outs_recorded,
  round(coalesce(o.outs_recorded, 0) / 3.0, 1)  as ip,
  coalesce(b.bf, 0)                             as bf,
  coalesce(b.h, 0)                              as h,
  coalesce(b.bb, 0)                             as bb,
  coalesce(b.k, 0)                              as k,
  coalesce(pc.pitches, 0)                       as pitches,
  coalesce(r.r, 0)                              as r,
  coalesce(r.er, 0)                             as er,
  round(coalesce(r.er, 0) * 27.0 / nullif(coalesce(o.outs_recorded, 0), 0), 2) as era,
  round((coalesce(b.bb, 0) + coalesce(b.h, 0))::numeric
        / nullif(coalesce(o.outs_recorded, 0) / 3.0, 0), 2) as whip,
  coalesce(m.wp, 0)                             as wp,
  coalesce(m.bk, 0)                             as bk
from keys k
left join outs         o  on o.game_id     = k.game_id
                         and o.pitcher_id  = k.pitcher_id
left join runs         r  on r.game_id     = k.game_id
                         and r.pitcher_id  = k.pitcher_id
left join batters      b  on b.game_id     = k.game_id
                         and b.pitcher_id  = k.pitcher_id
left join pitch_counts pc on pc.game_id    = k.game_id
                         and pc.pitcher_id = k.pitcher_id
left join mound        m  on m.game_id     = k.game_id
                         and m.pitcher_id  = k.pitcher_id;
