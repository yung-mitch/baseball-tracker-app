-- ============================================================
-- Phase 5, Task 1: fielding credits on the scoring RPCs (D-57).
-- Tests: supabase/tests/31_fielding_credits_test.sql.
--
-- 1. private.fielder_at(p_game, p_team, p_position) returns the player
--    holding a fielding position for a team now, or null:
--      'P'  the team's open pitching appearance (exited_event_id null);
--      else the lineup slot whose position is p_position. A slot's player
--           is its latest live non-courtesy substitution's player_in (as
--           _lineup replays it), else the starter; its position is the
--           latest live non-courtesy substitution's non-null new_position
--           on that slot, else the starting fielding_position (a pinch
--           hitter keeps the slot's position). The current pitcher never
--           holds another position (a fielder who came in to pitch leaves
--           his old position empty). When two slots claim one position,
--           the later change wins.
--    Security invoker, stable, EXECUTE for authenticated only.
--
-- 2. private.fielding_players(p_game, p_team, p_fielding, p_outs, p_error)
--    validates a p_fielding array as a whole and returns the fielders'
--    player ids in order (22023 for every refusal, nothing written):
--      not a JSON array; an element that is not an object; a position that
--      is not a whole number 1 to 9; a credit other than putout, assist or
--      error; an error_type other than fielding, throwing or catching, or
--      one on a credit that is not an error; more putouts than p_outs; no
--      error credit when p_error; a position no fielder holds now.
--    Positions are scorebook numbers: 1 P, 2 C, 3 1B, 4 2B, 5 3B, 6 SS,
--    7 LF, 8 CF, 9 RF. Security invoker, stable, authenticated only.
--
-- 3. record_ball_in_play gains a last argument p_fielding jsonb default
--    null; record_runner_event too. Dropped and recreated from their latest
--    bodies (20261026000300), unchanged but for: p_fielding is checked after
--    the plays row's outs are known and before anything is written for the
--    play (an error credit is required when the result is reached_on_error
--    or the kind advance_on_error), and one fielding_credits row per element
--    is written after the plays row, sequence = the element's index from 1,
--    position stored as its letters. The fielders are the fielding team's
--    (the half inning's fielding_team_id). Null p_fielding writes no
--    credits (the Phase 4 behaviour). Undo needs no change: v_fielding_stats
--    and v_pitching_stats ignore plays whose event is undone. The pitch-rule
--    phrases ("pitch limit reached", "must rest") live in _ensure_pa and
--    pitching_appearances_rules_guard, which this migration does not touch.
-- ============================================================

-- ============================================================
-- 1. private.fielder_at
-- ============================================================
create function private.fielder_at(p_game uuid, p_team uuid, p_position text)
returns uuid language sql stable set search_path = public, pg_temp as $$
  with pitcher as (
    select pa.pitcher_id
      from public.pitching_appearances pa
     where pa.game_id = p_game and pa.team_id = p_team and pa.exited_event_id is null
     limit 1
  )
  select case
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

revoke all on function private.fielder_at(uuid, uuid, text) from public, anon;
grant execute on function private.fielder_at(uuid, uuid, text) to authenticated;

-- ============================================================
-- 2. private.fielding_players
-- ============================================================
create function private.fielding_players(
  p_game     uuid,
  p_team     uuid,
  p_fielding jsonb,
  p_outs     int,
  p_error    boolean)
returns uuid[] language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_elem     jsonb;
  v_pos_num  numeric;
  v_pos      text;
  v_credit   text;
  v_putouts  int := 0;
  v_errors   int := 0;
  v_player   uuid;
  v_players  uuid[] := array[]::uuid[];
  v_letters  constant text[] := array['P','C','1B','2B','3B','SS','LF','CF','RF'];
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

  -- Then who holds each position now.
  for v_elem in select e.value from jsonb_array_elements(p_fielding) with ordinality as e(value, ordinality)
                 order by e.ordinality loop
    v_pos    := v_letters[(v_elem ->> 'position')::int];
    v_player := private.fielder_at(p_game, p_team, v_pos);
    if v_player is null then
      raise exception 'no fielder is at position % (%)', (v_elem ->> 'position')::int, v_pos
        using errcode = '22023';
    end if;
    v_players := v_players || v_player;
  end loop;

  return v_players;
end;
$$;

revoke all on function private.fielding_players(uuid, uuid, jsonb, int, boolean) from public, anon;
grant execute on function private.fielding_players(uuid, uuid, jsonb, int, boolean) to authenticated;

-- Writes the credits for a play, after fielding_players has checked them.
create function private.write_fielding(p_play uuid, p_fielding jsonb, p_players uuid[])
returns void language sql set search_path = public, pg_temp as $$
  insert into public.fielding_credits (play_id, player_id, position, credit_type, error_type, sequence)
  select p_play,
         p_players[e.ordinality],
         (array['P','C','1B','2B','3B','SS','LF','CF','RF'])[(e.value ->> 'position')::int],
         e.value ->> 'credit',
         nullif(e.value ->> 'error_type', ''),
         e.ordinality
    from jsonb_array_elements(p_fielding) with ordinality as e(value, ordinality);
$$;

revoke all on function private.write_fielding(uuid, jsonb, uuid[]) from public, anon;
grant execute on function private.write_fielding(uuid, jsonb, uuid[]) to authenticated;

-- ============================================================
-- 3. The RPCs take p_fielding. A new argument list needs drop + create.
-- ============================================================
drop function public.record_ball_in_play(uuid, text, text, numeric, numeric, numeric, numeric, jsonb, int, bigint);
drop function public.record_runner_event(uuid, text, jsonb, bigint);

-- record_ball_in_play: 20261026000300 plus p_fielding.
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
  p_expected_version bigint default null,
  p_fielding         jsonb  default null)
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
  v_fielders   uuid[];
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
  if p_fielding is not null and jsonb_typeof(p_fielding) <> 'array' then
    raise exception 'p_fielding must be a JSON array' using errcode = '22023';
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

  -- Fielding credits (D-57): the whole array is checked, and each position
  -- resolved to the fielding team's player there now, before anything is
  -- written for the play. A reached-on-error play needs an error credit.
  if p_fielding is not null then
    v_fielders := private.fielding_players(p_game_id, v_half.fielding_team_id, p_fielding, v_outs,
                                           p_result = 'reached_on_error');
  end if;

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

  if p_fielding is not null then
    perform private.write_fielding(v_play, p_fielding, v_fielders);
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


revoke all on function
  public.record_ball_in_play(uuid, text, text, numeric, numeric, numeric, numeric, jsonb, int, bigint, jsonb)
  from public, anon;
grant execute on function
  public.record_ball_in_play(uuid, text, text, numeric, numeric, numeric, numeric, jsonb, int, bigint, jsonb)
  to authenticated;

-- record_runner_event: 20261026000300 plus p_fielding.
create function public.record_runner_event(
  p_game_id          uuid,
  p_kind             text,
  p_advances         jsonb,
  p_expected_version bigint default null,
  p_fielding         jsonb  default null)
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
  v_fielders    uuid[];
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
  if p_fielding is not null and jsonb_typeof(p_fielding) <> 'array' then
    raise exception 'p_fielding must be a JSON array' using errcode = '22023';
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

  -- Fielding credits (D-57), checked as a whole before anything is written.
  -- An advance on an error needs an error credit.
  if p_fielding is not null then
    v_fielders := private.fielding_players(p_game_id, v_half.fielding_team_id, p_fielding, v_outs,
                                           p_kind = 'advance_on_error');
  end if;

  -- Everything checks out: write.
  v_event := public._new_event(p_game_id, 'baserunning', v_half.id);
  insert into public.plays (game_id, event_id, plate_appearance_id, play_type, outs_recorded, runs_scored)
  values (p_game_id, v_event, null, p_kind, v_outs, v_runs)
  returning id into v_play;
  if p_fielding is not null then
    perform private.write_fielding(v_play, p_fielding, v_fielders);
  end if;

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

revoke all on function public.record_runner_event(uuid, text, jsonb, bigint, jsonb) from public, anon;
grant execute on function public.record_runner_event(uuid, text, jsonb, bigint, jsonb) to authenticated;
