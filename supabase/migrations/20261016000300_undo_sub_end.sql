-- ============================================================
-- Undo, substitution and end-game RPCs: undo_last, substitute, end_game.
--
-- Same rules as 20261016000100_scoring_rpcs.sql and 20261016000200_play_rpcs.sql,
-- whose helpers these reuse: SECURITY INVOKER (RLS decides what is written, rows
-- are stamped with auth.uid()), one transaction per call, granted to
-- `authenticated` only, state derived from events with `undone_at is null`.
--
-- ERROR CODES
--   P0002  unknown game
--   55000  the game is not in the state the call needs (not started, or final)
--   02000  undo_last with nothing to undo (only game_start is live)
--   22023  a bad argument: unknown sub_type / position, a player who is not where
--          the call says he is, a player already in the lineup, a team that is
--          not in the game
--
-- WHAT UNDO UNDOES
--   undo_last takes back the most recent live "unit", last in first out:
--     * a lone pitch, a pa_start, a substitution: that one event;
--     * the event that closes a plate appearance (pa_end): the pa_end together
--       with the pitch that closed it (ball four, strike three, the ball in
--       play, the hit by pitch). They are separate events, and undoing only the
--       pa_end would leave a full count with no pitch to explain it. An
--       intentional walk has no closing pitch, so a pitch thrown before it stays;
--     * a plate appearance that is left with no pitch at all by that (it was
--       closed by its very first pitch, or was an intentional walk on a fresh
--       count) also loses its pa_start: nobody wants to undo twice to get an
--       empty at-bat out of the way;
--     * an inning_end: it goes together with the unit that made the third out.
--   Nothing is deleted and nothing cached is rewound. The half inning that was
--   current is simply the earliest one without a live inning_end (_current_half),
--   so the later half_innings row stays behind and is reused if the inning ends
--   again (_advance_half_if_three_outs).
--
-- LINEUP CHANGES
--   lineup_slots holds the STARTING lineup only. _lineup replays the live
--   substitutions over it, and the helpers below that used to read lineup_slots
--   directly (_lineup_slot_after, _current_batter) are redefined here to read it
--   instead. _runners is redefined so a pinch or courtesy runner takes over his
--   base. Redefined with CREATE OR REPLACE rather than by editing the earlier
--   migrations: signatures and grants are unchanged.
-- ============================================================

-- ============================================================
-- Internal helpers
-- ============================================================

-- A team's lineup right now: the starting lineup with every live substitution
-- replayed over it. The latest live substitution at a batting order decides who
-- holds it. A courtesy runner runs for a player without replacing him, so it
-- never changes the lineup.
create function public._lineup(p_game_id uuid, p_team_id uuid)
returns table (batting_order smallint, player_id uuid)
language sql stable set search_path = public, pg_temp as $$
  select ls.batting_order,
         coalesce((select s.player_in_id
                     from public.substitutions s
                     join public.game_events e on e.id = s.event_id and e.undone_at is null
                    where s.game_id = ls.game_id and s.team_id = ls.team_id
                      and s.batting_order = ls.batting_order
                      and s.sub_type <> 'courtesy_runner'
                    order by e.seq desc
                    limit 1), ls.player_id)
    from public.lineup_slots ls
   where ls.game_id = p_game_id and ls.team_id = p_team_id;
$$;

-- As in 20261016000100, but over _lineup instead of lineup_slots.
create or replace function public._lineup_slot_after(p_game_id uuid, p_team_id uuid, p_order int, p_offset int)
returns table (player_id uuid, batting_order smallint)
language sql stable set search_path = public, pg_temp as $$
  with s as (
    select l.player_id, l.batting_order,
           row_number() over (order by l.batting_order) as rn,
           count(*) over () as n
      from public._lineup(p_game_id, p_team_id) l
  )
  select s.player_id, s.batting_order
    from s
   where s.rn = ((select s2.rn from s s2 where s2.batting_order = p_order) - 1 + p_offset) % s.n + 1;
$$;

-- As in 20261016000100, but the leadoff man comes from _lineup.
create or replace function public._current_batter(p_game_id uuid)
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

  -- See 20261016000100: no RPC closes a plate appearance as 'inning_ended', so
  -- "the last PA's slot" never skips a batter.
  select pa.batting_order into v_last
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
    return query select * from public._lineup_slot_after(p_game_id, v_half.batting_team_id, v_last, 1);
  end if;
end;
$$;

-- As in 20261016000100, but a live pinch_run / courtesy_runner substitution
-- moves its runner's base to the new player at the point in the half inning where
-- it happened, so later plays can name the pinch runner as the man on that base.
create or replace function public._runners(p_game_id uuid)
returns uuid[] language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_half  public.half_innings;
  v_bases uuid[] := array[null, null, null]::uuid[];
  v_item  record;
  v_adv   record;
  i       int;
begin
  v_half := public._current_half(p_game_id);
  if v_half.id is null then
    return v_bases;
  end if;

  for v_item in
    select e.seq, pl.id as play_id, null::uuid as sub_out, null::uuid as sub_in
      from public.plays pl
      join public.game_events e on e.id = pl.event_id and e.undone_at is null
     where e.half_inning_id = v_half.id
    union all
    select e.seq, null::uuid, s.player_out_id, s.player_in_id
      from public.substitutions s
      join public.game_events e on e.id = s.event_id and e.undone_at is null
     where e.half_inning_id = v_half.id and s.sub_type in ('pinch_run', 'courtesy_runner')
    order by seq
  loop
    if v_item.play_id is null then
      for i in 1..3 loop
        if v_bases[i] = v_item.sub_out then v_bases[i] := v_item.sub_in; end if;
      end loop;
    else
      for v_adv in select runner_id from public.runner_advances where play_id = v_item.play_id loop
        for i in 1..3 loop
          if v_bases[i] = v_adv.runner_id then v_bases[i] := null; end if;
        end loop;
      end loop;
      for v_adv in select runner_id, to_base from public.runner_advances
                    where play_id = v_item.play_id and not is_out and to_base between 1 and 3 loop
        v_bases[v_adv.to_base] := v_adv.runner_id;
      end loop;
    end if;
  end loop;

  return v_bases;
end;
$$;

-- ============================================================
-- undo_last
-- ============================================================
create function public.undo_last(p_game_id uuid)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game  public.games;
  v_last  public.game_events;
  v_cause public.game_events;
  v_ids   uuid[];
  v_pa    public.plate_appearances;
  v_pitch uuid;
  v_sub   public.substitutions;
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

  -- A pa_end closes a plate appearance; take its closing pitch with it.
  if v_cause.event_type = 'pa_end' then
    select * into v_pa from public.plate_appearances where result_event_id = v_cause.id;
    if v_pa.id is not null then
      if v_pa.result is distinct from 'intentional_walk' then
        select e.id into v_pitch
          from public.pitches p
          join public.game_events e on e.id = p.event_id and e.undone_at is null
         where p.plate_appearance_id = v_pa.id
         order by e.seq desc limit 1;
        if v_pitch is not null then
          v_ids := v_ids || v_pitch;
        end if;
      end if;

      -- Nothing left of the at-bat but its start: take that too.
      if not exists (select 1
                       from public.pitches p
                       join public.game_events e on e.id = p.event_id and e.undone_at is null
                      where p.plate_appearance_id = v_pa.id and e.id <> all (v_ids)) then
        v_ids := v_ids || v_pa.start_event_id;
      end if;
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
-- p_sub_type is a substitutions.sub_type. The row is written at the batting
-- order the replaced player holds, so replaying the live substitutions over the
-- starting lineup (_lineup) gives the lineup at any moment.
--
--   pinch_hit / defensive / re_entry   p_player_out must be in the lineup. If he
--        is the batter at the plate his open plate appearance becomes the new
--        player's, and the count carries over.
--   pinch_run / courtesy_runner        p_player_out must be on base; the new
--        player takes the base (see _runners). A courtesy runner does not take
--        the lineup spot.
--   pitching_change                    p_player_out must be the team's pitcher
--        in the game. His appearance is closed and a new one is opened, so
--        exactly one stays open per team. If his team's open plate appearance has
--        no pitch yet, it is the new pitcher's. If pitches were already thrown
--        in it they stay his: pitches records no pitcher of its own.
--
-- A player already in the lineup cannot come in at another slot (the one
-- exception is a pitching change whose pitcher has no batting slot: a DH lineup).
-- ============================================================
create function public.substitute(
  p_game_id      uuid,
  p_team_id      uuid,
  p_player_out   uuid,
  p_player_in    uuid,
  p_sub_type     text,
  p_new_position text default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game  public.games;
  v_half  public.half_innings;
  v_pa    public.plate_appearances;
  v_app   public.pitching_appearances;
  v_order smallint;
  v_event uuid;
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

  if p_sub_type = 'pitching_change' then
    select * into v_app from public.pitching_appearances
     where game_id = p_game_id and team_id = p_team_id and exited_event_id is null;
    if v_app.id is null or v_app.pitcher_id <> p_player_out then
      raise exception 'player % is not the pitcher in the game for team %', p_player_out, p_team_id
        using errcode = '22023';
    end if;
  elsif v_order is null then
    raise exception 'player % is not in the lineup of team %', p_player_out, p_team_id using errcode = '22023';
  end if;

  if v_order is not null and exists (select 1 from public._lineup(p_game_id, p_team_id) l
                                      where l.player_id = p_player_in) then
    raise exception 'player % is already in the lineup', p_player_in using errcode = '22023';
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

-- ============================================================
-- end_game: a game_end event, and the game is final.
--
-- Allowed at any point of an in-progress game (a mercy rule, a time limit, a
-- called game). Nothing is checked about the score. A final game takes no more
-- scoring calls, undo_last included: there is no "reopen".
-- ============================================================
create function public.end_game(p_game_id uuid)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game public.games;
begin
  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and cannot be ended', p_game_id, v_game.status using errcode = '55000';
  end if;

  perform public._new_event(p_game_id, 'game_end', null);
  update public.games set status = 'final' where id = p_game_id;

  return public.get_game_state(p_game_id);
end;
$$;

-- ============================================================
-- Grants
-- ============================================================
revoke execute on function
  public._lineup(uuid, uuid),
  public.undo_last(uuid),
  public.substitute(uuid, uuid, uuid, uuid, text, text),
  public.end_game(uuid)
  from public, anon;

grant execute on function
  public._lineup(uuid, uuid),
  public.undo_last(uuid),
  public.substitute(uuid, uuid, uuid, uuid, text, text),
  public.end_game(uuid)
  to authenticated;
