-- get_game_state for a game with no half-inning yet (scheduled, postponed, cancelled).
-- 20261026000500 read the batter, on-deck and in-the-hole records without ever assigning
-- them, which Postgres refuses ("record is not assigned yet"), so the game screen of any
-- game that had not started failed to load. Same signature, so grants are kept.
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
  else
    select null::uuid as player_id, null::smallint as batting_order into v_batter;
    select null::uuid as player_id, null::smallint as batting_order into v_deck;
    select null::uuid as player_id, null::smallint as batting_order into v_hole;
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
    'pitcher_change_required', private.pitcher_change_required(p_game_id),
    'end_reason',         private.game_end_reason(p_game_id)
  );
end;
$$;
