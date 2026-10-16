-- ============================================================
-- Scoring core RPCs: start_game, record_pitch, get_game_state.
--
-- WHY RPCs: recording one pitch touches half_innings, game_events,
-- plate_appearances, pitches, plays and runner_advances. Doing that from the
-- client is a multi-statement write that can fail halfway and leave a pitch
-- without its plate appearance. Each function here is one transaction.
--
-- SECURITY INVOKER throughout: every statement runs as the calling user, so the
-- `owner_id = auth.uid()` policies still decide what can be read and written.
-- Nothing in this file bypasses RLS. Rows are stamped with auth.uid().
--
-- UNDO: every count, out, runner and score below is derived from events with
-- `undone_at is null`. Nothing is cached in a column that undo would have to
-- remember to rewind, so an undo is simply an UPDATE of game_events.undone_at.
-- That includes whether a plate appearance is open: see _open_pa.
--
-- GRANTS: the three public functions are granted to `authenticated` only. The
-- `_` helpers are revoked from public and anon. They ARE executable by
-- `authenticated`, and have to be: a SECURITY INVOKER function runs as its
-- caller, and Postgres checks EXECUTE on every function it calls against that
-- caller, so a helper revoked from `authenticated` could not be reached from
-- the RPCs at all. That is harmless, because a helper only ever does what the
-- caller could already do with plain INSERTs under the same RLS policies.
-- ============================================================

-- ------------------------------------------------------------
-- Walks and hit-by-pitches are plays, so their forced runner advances have a
-- plays row to hang off. runner_advances.play_id is NOT NULL and there was no
-- play_type for them.
-- ------------------------------------------------------------
alter table public.plays drop constraint plays_play_type_check;
alter table public.plays add constraint plays_play_type_check check (play_type in
  ('hit','out','error','fielders_choice','stolen_base','caught_stealing',
   'wild_pitch','passed_ball','balk','pickoff','defensive_indifference',
   'walk','hit_by_pitch'));

-- ============================================================
-- Internal helpers
-- ============================================================

-- Next sequence number for the game's event log. Counts undone events too:
-- unique (game_id, seq) spans the whole log, undone rows included.
create function public._next_seq(p_game_id uuid)
returns bigint language sql stable set search_path = public, pg_temp as $$
  select coalesce(max(seq), 0) + 1 from public.game_events where game_id = p_game_id;
$$;

-- Append one event to the log and return its id.
create function public._new_event(p_game_id uuid, p_event_type text, p_half_inning_id uuid)
returns uuid language plpgsql set search_path = public, pg_temp as $$
declare
  v_id uuid;
begin
  insert into public.game_events (owner_id, game_id, seq, event_type, half_inning_id, created_by)
  values (auth.uid(), p_game_id, public._next_seq(p_game_id), p_event_type, p_half_inning_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- The half inning in progress: the earliest one with no live inning_end event.
-- Deriving it from inning_end events (rather than "the newest half_innings row")
-- means undoing an inning_end puts the game back in the earlier half without
-- anyone having to delete the later half_innings row.
create function public._current_half(p_game_id uuid)
returns public.half_innings language sql stable set search_path = public, pg_temp as $$
  select hi.*
    from public.half_innings hi
   where hi.game_id = p_game_id
     and not exists (select 1 from public.game_events e
                      where e.half_inning_id = hi.id
                        and e.event_type = 'inning_end'
                        and e.undone_at is null)
   order by hi.inning_number, (hi.half = 'bottom')
   limit 1;
$$;

-- Outs recorded so far in one half inning, from live plays only.
create function public._outs(p_half_inning_id uuid)
returns int language sql stable set search_path = public, pg_temp as $$
  select coalesce(sum(pl.outs_recorded), 0)::int
    from public.plays pl
    join public.game_events e on e.id = pl.event_id and e.undone_at is null
   where e.half_inning_id = p_half_inning_id;
$$;

-- Who is on base in the current half inning: {first, second, third}, null when
-- empty. Replays the live runner_advances of this half in event order. Within a
-- single play every moving runner is lifted off the bases before any is
-- placed, so a play that shifts two runners at once cannot overwrite itself.
create function public._runners(p_game_id uuid)
returns uuid[] language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_half  public.half_innings;
  v_bases uuid[] := array[null, null, null]::uuid[];
  v_play  record;
  v_adv   record;
  i       int;
begin
  v_half := public._current_half(p_game_id);
  if v_half.id is null then
    return v_bases;
  end if;

  for v_play in
    select pl.id
      from public.plays pl
      join public.game_events e on e.id = pl.event_id and e.undone_at is null
     where e.half_inning_id = v_half.id
     order by e.seq
  loop
    for v_adv in select runner_id from public.runner_advances where play_id = v_play.id loop
      for i in 1..3 loop
        if v_bases[i] = v_adv.runner_id then v_bases[i] := null; end if;
      end loop;
    end loop;
    for v_adv in select runner_id, to_base from public.runner_advances
                  where play_id = v_play.id and not is_out and to_base between 1 and 3 loop
      v_bases[v_adv.to_base] := v_adv.runner_id;
    end loop;
  end loop;

  return v_bases;
end;
$$;

-- The lineup slot p_offset places after p_order in the batting order, wrapping.
create function public._lineup_slot_after(p_game_id uuid, p_team_id uuid, p_order int, p_offset int)
returns table (player_id uuid, batting_order smallint)
language sql stable set search_path = public, pg_temp as $$
  with s as (
    select ls.player_id, ls.batting_order,
           row_number() over (order by ls.batting_order) as rn,
           count(*) over () as n
      from public.lineup_slots ls
     where ls.game_id = p_game_id and ls.team_id = p_team_id
  )
  select s.player_id, s.batting_order
    from s
   where s.rn = ((select s2.rn from s s2 where s2.batting_order = p_order) - 1 + p_offset) % s.n + 1;
$$;

-- The batter now at the plate for the current half inning: the open plate
-- appearance's batter if there is one, otherwise whoever follows the last
-- hitter this team sent up (in ANY earlier inning), otherwise the leadoff man.
create function public._current_batter(p_game_id uuid)
returns table (player_id uuid, batting_order smallint)
language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_half public.half_innings;
  v_pa   public.plate_appearances;
  v_last smallint;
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

  -- No RPC closes a plate appearance as 'inning_ended' (a third out always
  -- closes the batter's own PA with its real result), so "the last PA's slot"
  -- never skips a batter. A future abandon-on-the-bases path must not leave a
  -- PA with that result here without changing this query to ignore it.
  select pa.batting_order into v_last
    from public.plate_appearances pa
    join public.half_innings hi on hi.id = pa.half_inning_id
    join public.game_events se on se.id = pa.start_event_id and se.undone_at is null
   where pa.game_id = p_game_id and hi.batting_team_id = v_half.batting_team_id
   order by pa.pa_number_in_game desc
   limit 1;

  if v_last is null then
    return query
      select ls.player_id, ls.batting_order from public.lineup_slots ls
       where ls.game_id = p_game_id and ls.team_id = v_half.batting_team_id
       order by ls.batting_order limit 1;
  else
    return query select * from public._lineup_slot_after(p_game_id, v_half.batting_team_id, v_last, 1);
  end if;
end;
$$;

-- The plate appearance in progress, or a null row when none is open.
--
-- Open = its start event is live AND it is not complete, where complete means
-- the same thing it means in v_scored_plate_appearances: is_complete with a
-- result event that is absent or not undone. Undoing the pa_end event of a walk
-- or strikeout therefore reopens the PA (its live pitches give the count back)
-- with no column to rewind; _close_pa then overwrites result/result_event_id.
create function public._open_pa(p_game_id uuid)
returns public.plate_appearances language sql stable set search_path = public, pg_temp as $$
  select pa.*
    from public.plate_appearances pa
    join public.game_events se on se.id = pa.start_event_id and se.undone_at is null
    left join public.game_events re on re.id = pa.result_event_id
   where pa.game_id = p_game_id
     and (not pa.is_complete or re.undone_at is not null)
   order by pa.pa_number_in_game desc
   limit 1;
$$;

-- The live count of a plate appearance, replayed pitch by pitch. A foul is a
-- strike only while the batter has fewer than two; a foul tip is always one.
create function public._pa_count(p_pa_id uuid)
returns table (balls int, strikes int, fouls int, pitches int)
language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_pitch record;
begin
  balls := 0; strikes := 0; fouls := 0; pitches := 0;
  for v_pitch in
    select p.outcome
      from public.pitches p
      join public.game_events e on e.id = p.event_id and e.undone_at is null
     where p.plate_appearance_id = p_pa_id
     order by p.pitch_number
  loop
    pitches := pitches + 1;
    case v_pitch.outcome
      when 'ball' then balls := balls + 1;
      when 'called_strike', 'swinging_strike', 'foul_tip' then strikes := strikes + 1;
      when 'foul' then
        fouls := fouls + 1;
        if strikes < 2 then strikes := strikes + 1; end if;
      else null;
    end case;
  end loop;
  return next;
end;
$$;

-- Complete a plate appearance.
create function public._close_pa(p_pa_id uuid, p_result text, p_result_event_id uuid, p_rbi int default 0)
returns void language sql set search_path = public, pg_temp as $$
  update public.plate_appearances
     set result = p_result, result_event_id = p_result_event_id,
         rbi = p_rbi, is_complete = true
   where id = p_pa_id;
$$;

-- The plate appearance in progress, opening one for the batter at the plate when
-- none is open. Shared by every RPC that records something a batter does
-- (pitch, ball in play, hit by pitch, intentional walk) so they cannot disagree
-- about who is up or which pitcher he faces.
create function public._ensure_pa(p_game_id uuid)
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

  v_half := public._current_half(p_game_id);
  select * into v_batter from public._current_batter(p_game_id);
  select pitcher_id into v_pitcher from public.pitching_appearances
   where game_id = p_game_id and team_id = v_half.fielding_team_id and exited_event_id is null;
  if v_pitcher is null or v_batter.player_id is null then
    raise exception 'game % has no pitcher or batter available', p_game_id using errcode = '55000';
  end if;

  v_event := public._new_event(p_game_id, 'pa_start', v_half.id);
  insert into public.plate_appearances
    (owner_id, game_id, half_inning_id, start_event_id, batter_id, pitcher_id, batting_order, pa_number_in_game)
  values (auth.uid(), p_game_id, v_half.id, v_event, v_batter.player_id, v_pitcher, v_batter.batting_order,
          (select coalesce(max(pa_number_in_game), 0) + 1 from public.plate_appearances where game_id = p_game_id))
  returning * into v_pa;
  return v_pa;
end;
$$;

-- A batter awarded first base: walk, intentional walk or hit by pitch. Records
-- the result event, a plays row, the batter's 0 -> 1 advance and every runner
-- the batter forces along, and closes the plate appearance. Runners with an
-- open base in front of them do not move. Returns the result event id.
--
-- The result event is 'pa_end': the schema's event for "this plate appearance
-- is over" when no ball was put in play. Reused by the free-base RPC in the
-- next migration.
create function public._record_forced_walk(p_game_id uuid, p_pa_id uuid, p_result text)
returns uuid language plpgsql set search_path = public, pg_temp as $$
declare
  v_pa     public.plate_appearances;
  v_bases  uuid[];
  v_event  uuid;
  v_play   uuid;
  v_reason text;
  v_runs   int;
begin
  if p_result not in ('walk', 'intentional_walk', 'hbp') then
    raise exception 'not a free-base result: %', p_result using errcode = '22023';
  end if;

  v_pa := public._open_pa(p_game_id);
  if v_pa.id is distinct from p_pa_id then
    raise exception 'no open plate appearance %', p_pa_id using errcode = '55000';
  end if;

  v_bases  := public._runners(p_game_id);
  v_reason := case when p_result = 'hbp' then 'forced' else 'walk' end;
  v_runs   := (v_bases[1] is not null and v_bases[2] is not null and v_bases[3] is not null)::int;

  v_event := public._new_event(p_game_id, 'pa_end', v_pa.half_inning_id);

  insert into public.plays (owner_id, game_id, event_id, plate_appearance_id, play_type, runs_scored)
  values (auth.uid(), p_game_id, v_event, p_pa_id,
          case when p_result = 'hbp' then 'hit_by_pitch' else 'walk' end, v_runs)
  returning id into v_play;

  insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, advance_reason)
  values (auth.uid(), v_play, v_pa.batter_id, 0, 1, v_reason);
  if v_bases[1] is not null then
    insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, advance_reason)
    values (auth.uid(), v_play, v_bases[1], 1, 2, v_reason);
    if v_bases[2] is not null then
      insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, advance_reason)
      values (auth.uid(), v_play, v_bases[2], 2, 3, v_reason);
      if v_bases[3] is not null then
        insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, advance_reason)
        values (auth.uid(), v_play, v_bases[3], 3, 4, v_reason);
      end if;
    end if;
  end if;

  perform public._close_pa(p_pa_id, p_result, v_event, v_runs);
  return v_event;
end;
$$;

-- When the current half inning has three outs, close it with an inning_end
-- event and open the next one (top -> bottom of the same inning with the teams
-- swapped, bottom -> top of the next). Returns whether it flipped. Reuses a
-- next half_innings row left behind by an undone inning_end rather than
-- violating unique (game_id, inning_number, half).
create function public._advance_half_if_three_outs(p_game_id uuid)
returns boolean language plpgsql set search_path = public, pg_temp as $$
declare
  v_half   public.half_innings;
  v_inning smallint;
  v_next   text;
begin
  v_half := public._current_half(p_game_id);
  if v_half.id is null or public._outs(v_half.id) < 3 then
    return false;
  end if;

  perform public._new_event(p_game_id, 'inning_end', v_half.id);

  v_inning := case when v_half.half = 'top' then v_half.inning_number else v_half.inning_number + 1 end;
  v_next   := case when v_half.half = 'top' then 'bottom' else 'top' end;

  if not exists (select 1 from public.half_innings
                  where game_id = p_game_id and inning_number = v_inning and half = v_next) then
    insert into public.half_innings (owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
    values (auth.uid(), p_game_id, v_inning, v_next, v_half.fielding_team_id, v_half.batting_team_id);
  end if;
  return true;
end;
$$;

-- ============================================================
-- get_game_state
-- ============================================================
create function public.get_game_state(p_game_id uuid)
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
-- start_game
-- ============================================================
create function public.start_game(p_game_id uuid)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game   public.games;
  v_event  uuid;
  v_team   uuid;
  v_pitcher uuid;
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

  -- Check every starting pitcher before writing anything.
  foreach v_team in array array[v_game.home_team_id, v_game.away_team_id] loop
    if not exists (select 1 from public.lineup_slots
                    where game_id = p_game_id and team_id = v_team and fielding_position = 'P') then
      raise exception 'team % has no pitcher in the lineup', v_team using errcode = '22023';
    end if;
  end loop;

  v_event := public._new_event(p_game_id, 'game_start', null);

  -- Top of the 1st: the away team bats, the home team fields.
  insert into public.half_innings (owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
  values (auth.uid(), p_game_id, 1, 'top', v_game.away_team_id, v_game.home_team_id);

  foreach v_team in array array[v_game.home_team_id, v_game.away_team_id] loop
    select player_id into v_pitcher from public.lineup_slots
     where game_id = p_game_id and team_id = v_team and fielding_position = 'P'
     order by batting_order limit 1;
    insert into public.pitching_appearances (owner_id, game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values (auth.uid(), p_game_id, v_team, v_pitcher, v_event, 1);
  end loop;

  update public.games set status = 'in_progress' where id = p_game_id;

  return public.get_game_state(p_game_id);
end;
$$;

-- ============================================================
-- record_pitch
-- ============================================================
create function public.record_pitch(
  p_game_id uuid,
  p_outcome text,
  p_zone_x  numeric default null,
  p_zone_y  numeric default null)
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
    (owner_id, event_id, plate_appearance_id, pitch_number, outcome, zone_x, zone_y, balls_before, strikes_before)
  values (auth.uid(), v_event, v_pa.id, v_pitch_no, p_outcome, p_zone_x, p_zone_y, v_count.balls, v_count.strikes);

  if p_outcome = 'ball' and v_count.balls = 3 then
    perform public._record_forced_walk(p_game_id, v_pa.id, 'walk');
  elsif p_outcome in ('called_strike','swinging_strike','foul_tip') and v_count.strikes = 2 then
    v_result := case when p_outcome = 'called_strike' then 'strikeout_looking' else 'strikeout_swinging' end;
    -- A strikeout is an out, so it needs a plays row: v_pitching_stats sums
    -- plays.outs_recorded for innings pitched.
    v_pa_event := public._new_event(p_game_id, 'pa_end', v_half.id);
    insert into public.plays (owner_id, game_id, event_id, plate_appearance_id, play_type, outs_recorded)
    values (auth.uid(), p_game_id, v_pa_event, v_pa.id, 'out', 1);
    perform public._close_pa(v_pa.id, v_result, v_pa_event, 0);
    perform public._advance_half_if_three_outs(p_game_id);
  end if;

  return public.get_game_state(p_game_id);
end;
$$;

-- ============================================================
-- Grants
-- ============================================================
revoke execute on function
  public._next_seq(uuid), public._new_event(uuid, text, uuid), public._current_half(uuid),
  public._outs(uuid), public._runners(uuid), public._lineup_slot_after(uuid, uuid, int, int),
  public._current_batter(uuid), public._open_pa(uuid), public._pa_count(uuid),
  public._close_pa(uuid, text, uuid, int), public._record_forced_walk(uuid, uuid, text),
  public._ensure_pa(uuid), public._advance_half_if_three_outs(uuid),
  public.get_game_state(uuid), public.start_game(uuid),
  public.record_pitch(uuid, text, numeric, numeric)
  from public, anon;

grant execute on function
  public._next_seq(uuid), public._new_event(uuid, text, uuid), public._current_half(uuid),
  public._outs(uuid), public._runners(uuid), public._lineup_slot_after(uuid, uuid, int, int),
  public._current_batter(uuid), public._open_pa(uuid), public._pa_count(uuid),
  public._close_pa(uuid, text, uuid, int), public._record_forced_walk(uuid, uuid, text),
  public._ensure_pa(uuid), public._advance_half_if_three_outs(uuid),
  public.get_game_state(uuid), public.start_game(uuid),
  public.record_pitch(uuid, text, numeric, numeric)
  to authenticated;
