-- ============================================================
-- Final fixes to undo_last and substitute (20261016000300_undo_sub_end.sql).
--
-- Redefined with CREATE OR REPLACE: same signatures, still SECURITY INVOKER with
-- search_path = public, pg_temp. CREATE OR REPLACE keeps the existing ACL
-- (EXECUTE for `authenticated`, revoked from public and anon), so no grants are
-- repeated here.
--
-- 1. undo_last: a lone pitch takes its empty plate appearance with it.
--    Undoing the only live pitch of an open plate appearance used to leave its
--    pa_start live: the batter stayed at the plate on 0-0 and the next Undo
--    "did nothing" visible (it took back the pa_start). Now the pa_start goes in
--    the same unit, exactly as it already did for a plate appearance closed by
--    its first pitch.
--
--    In both cases the pa_start is only taken when nothing else live lies
--    between it and the unit being undone. Undo is last in, first out: a live
--    substitution made after the pa_start (which can happen on data written
--    before this migration, when an empty plate appearance could be left open)
--    must not be jumped over. The pa_start then stays live, and the following
--    undos take back the substitution and then the pa_start, in order.
--
-- 2. substitute: a pitching change may bring in a player who is already in the
--    lineup (the shortstop goes to pitch).
--    For a pitching change the player going out is checked against the team's
--    OPEN pitching appearance (as before), never against the lineup, so a
--    pitcher who has no batting slot (he was pinch-hit for, or a DH-style
--    lineup) can be replaced too.
--    Representation: when the player coming in is already in that team's
--    current lineup, the substitutions row is written with batting_order NULL.
--    _lineup only replays rows by batting order, so a NULL row changes nobody's
--    slot: the lineup keeps its size, the new pitcher keeps his own slot and the
--    old pitcher keeps his (he stays in the game at another position). The
--    pitching appearances still change hands, which is all the pitching views
--    read. A bench player coming in keeps the old rule: he takes the old
--    pitcher's batting slot (NULL when the old pitcher had none).
--    Every other sub type keeps its rules, including "a player already in the
--    lineup cannot come in".
-- ============================================================

-- ============================================================
-- undo_last
-- ============================================================
create or replace function public.undo_last(p_game_id uuid)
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

-- ============================================================
-- substitute
--
-- As in 20261016000300, except for a pitching change whose incoming player is
-- already in the team's lineup: allowed, and recorded with batting_order NULL so
-- nobody's batting slot changes (see the header).
-- ============================================================
create or replace function public.substitute(
  p_game_id      uuid,
  p_team_id      uuid,
  p_player_out   uuid,
  p_player_in    uuid,
  p_sub_type     text,
  p_new_position text default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game     public.games;
  v_half     public.half_innings;
  v_pa       public.plate_appearances;
  v_app      public.pitching_appearances;
  v_order    smallint;
  v_event    uuid;
  v_in_order smallint;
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
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and is not being scored', p_game_id, v_game.status using errcode = '55000';
  end if;
  if p_team_id not in (v_game.home_team_id, v_game.away_team_id) then
    raise exception 'team % is not in game %', p_team_id, p_game_id using errcode = '22023';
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

  if p_sub_type in ('pinch_run', 'courtesy_runner')
     and not coalesce(p_player_out = any (public._runners(p_game_id)), false) then
    raise exception 'player % is not on base', p_player_out using errcode = '22023';
  end if;

  v_event := public._new_event(p_game_id, 'substitution', v_half.id);
  insert into public.substitutions
    (owner_id, event_id, game_id, team_id, player_out_id, player_in_id, batting_order, new_position, sub_type)
  values (auth.uid(), v_event, p_game_id, p_team_id, p_player_out, p_player_in, v_order, p_new_position, p_sub_type);

  v_pa := public._open_pa(p_game_id);

  if p_sub_type = 'pitching_change' then
    update public.pitching_appearances set exited_event_id = v_event where id = v_app.id;
    insert into public.pitching_appearances
      (owner_id, game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values (auth.uid(), p_game_id, p_team_id, p_player_in, v_event, v_half.inning_number);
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
