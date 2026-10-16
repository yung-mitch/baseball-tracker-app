-- ============================================================
-- Play RPCs: record_ball_in_play and record_free_base.
--
-- Same rules as 20261016000100_scoring_rpcs.sql, whose helpers these reuse:
-- SECURITY INVOKER (RLS decides what is written, rows are stamped with
-- auth.uid()), everything derived from events with `undone_at is null`, one
-- transaction per call, granted to `authenticated` only.
--
-- (plays.play_type already allows 'walk' and 'hit_by_pitch': the previous
-- migration widened it for the forced-walk path.)
--
-- HOW A BALL IN PLAY IS LOGGED, AND WHY IT IS TWO EVENTS
--   ball_in_play  carries the `in_play` pitch row (it is a pitch: it bumps the
--                 pitch count and the pitcher's workload).
--   pa_end        is the plate appearance's RESULT event, and the play,
--                 its hit location and its runner advances hang off it.
-- Counts, outs, runners and score all read the play through its event's
-- undone_at, and _open_pa reads the plate appearance's state through its
-- result event's undone_at. Hanging the play off pa_end ties the two together:
-- undoing that one event takes the outs and runs back AND reopens the plate
-- appearance, so the state can never be half-undone. This is the same shape
-- walks (_record_forced_walk) and strikeouts (record_pitch) already use.
-- ============================================================

-- ============================================================
-- record_ball_in_play
--
-- p_advances is [{runner_id, from_base 0..3, to_base 1..4 | null, is_out,
-- advance_reason}], one element per runner who moves or is put out; the batter
-- is from_base 0. A runner who stays where he is can simply be left out.
-- to_base 4 means scored; an out has no to_base.
--
-- This function trusts the scorer's account of what happened and only refuses
-- what is impossible: a runner who is not where the row says, two runners on
-- one base, a runner going backwards, more than three outs. It does not decide
-- forces, timing plays or earned runs; runs are counted exactly as the stats
-- views count them, from rows with to_base = 4 and not is_out.
-- ============================================================
create function public.record_ball_in_play(
  p_game_id          uuid,
  p_result           text,
  p_batted_ball_type text,
  p_zone_x           numeric,
  p_zone_y           numeric,
  p_landing_x        numeric,
  p_landing_y        numeric,
  p_advances         jsonb,
  p_rbi              int default 0)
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
    (owner_id, event_id, plate_appearance_id, pitch_number, outcome, zone_x, zone_y, balls_before, strikes_before)
  values (auth.uid(), v_pitch_event, v_pa.id, v_pitch_no, 'in_play',
          case when p_zone_x is null then null else greatest(0, least(1, p_zone_x)) end,
          case when p_zone_y is null then null else greatest(0, least(1, p_zone_y)) end,
          v_count.balls, v_count.strikes);

  v_pa_event := public._new_event(p_game_id, 'pa_end', v_half.id);
  insert into public.plays
    (owner_id, game_id, event_id, plate_appearance_id, play_type, batted_ball_type, outs_recorded, runs_scored)
  values (auth.uid(), p_game_id, v_pa_event, v_pa.id, v_play_type, p_batted_ball_type, v_outs, v_runs)
  returning id into v_play;

  -- A hit location needs all three of where it landed and how it travelled.
  -- Coordinates off the field are clamped to the edge, never refused: a scorer
  -- tapping just outside the drawn diamond should still get the play recorded.
  if p_landing_x is not null and p_landing_y is not null and p_batted_ball_type is not null then
    insert into public.hit_locations (owner_id, play_id, landing_x, landing_y, trajectory)
    values (auth.uid(), v_play, greatest(0, least(1, p_landing_x)), greatest(0, least(1, p_landing_y)),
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
        (owner_id, play_id, runner_id, from_base, to_base, is_out, out_number, advance_reason)
      values (auth.uid(), v_play, v_adv.runner_id, v_adv.from_base, null, true,
              v_outs_before + v_outs, v_adv.advance_reason);
    else
      insert into public.runner_advances
        (owner_id, play_id, runner_id, from_base, to_base, is_out, advance_reason)
      values (auth.uid(), v_play, v_adv.runner_id, v_adv.from_base, v_adv.to_base, false, v_adv.advance_reason);
    end if;
  end loop;

  perform public._close_pa(v_pa.id, p_result, v_pa_event, p_rbi);
  perform public._advance_half_if_three_outs(p_game_id);

  return public.get_game_state(p_game_id);
end;
$$;

-- ============================================================
-- record_free_base: intentional walk or hit by pitch.
--
-- A hit by pitch is a pitch (it is counted in the pitch number, the pitcher's
-- workload and the count snapshot) and so inserts a hit_by_pitch pitch row. An
-- intentional walk throws no pitches. Both then award first base through
-- _record_forced_walk, which forces along only the runners with a runner
-- behind them and scores a run if the bases were loaded.
-- ============================================================
create function public.record_free_base(
  p_game_id uuid,
  p_kind    text,
  p_zone_x  numeric default null,
  p_zone_y  numeric default null)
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
      (owner_id, event_id, plate_appearance_id, pitch_number, outcome, zone_x, zone_y, balls_before, strikes_before)
    values (auth.uid(), v_event, v_pa.id, v_pitch_no, 'hit_by_pitch', p_zone_x, p_zone_y,
            v_count.balls, v_count.strikes);
  end if;

  perform public._record_forced_walk(p_game_id, v_pa.id, p_kind);

  return public.get_game_state(p_game_id);
end;
$$;

-- ============================================================
-- Grants
-- ============================================================
revoke execute on function
  public.record_ball_in_play(uuid, text, text, numeric, numeric, numeric, numeric, jsonb, int),
  public.record_free_base(uuid, text, numeric, numeric)
  from public, anon;

grant execute on function
  public.record_ball_in_play(uuid, text, text, numeric, numeric, numeric, numeric, jsonb, int),
  public.record_free_base(uuid, text, numeric, numeric)
  to authenticated;
