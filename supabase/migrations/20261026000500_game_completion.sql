-- ============================================================
-- Phase 4, Task 5: the end-of-game suggestion and forfeiting a started game
-- (D-52, D-53), plus two refinements of Task 4's pitch rules (D-51 revised).
-- Tests: supabase/tests/29_game_completion_test.sql.
--
-- 1. Snapshot readers, immutable, search_path pinned, EXECUTE for
--    authenticated only (v_pitcher_workload and the invoker RPCs call them):
--    - private.snapshot_int(p_snap, p_key): the key's value when it is a JSON
--      number with no fractional part that fits an int (85 and 85.0 alike),
--      else null;
--    - private.snapshot_pitch_limit(p_snap): snapshot_int of
--      max_pitches_per_outing when it is 1 to 999999, else null;
--    - private.snapshot_has_pitch_rules(p_snap): a non-empty
--      pitch_count_rest_rules array, or a snapshot_pitch_limit.
--
-- 2. private.pitch_limit(p_game) reads snapshot_pitch_limit, so 85.0 is a
--    limit of 85 (it was no limit: the old text match wanted digits only).
--
-- 3. v_pitcher_workload (same columns): the "+ 1" that rules out a second
--    game on the same local day applies only when that game's snapshot has
--    pitch rules (snapshot_has_pitch_rules) and the pitcher threw at least one
--    pitch in it. A league with no ladder and no limit, or a starter relieved
--    before his first pitch, may pitch again the same day.
--
-- 4. private.game_end_reason(p_game): 'mercy', 'regulation' or null; null
--    unless the game is in_progress. Read from games.ruleset_snapshot (D-26):
--    R = regulation_innings (6 when missing), mercy only when
--    mercy_rule_enabled is true and mercy_run_differential (D) and
--    mercy_after_inning (A) are set. With h and a the home and away runs, in
--    the current half inning (inning N):
--    - the bottom of N (the top of N is over; home bats):
--        mercy       N >= A and h - a >= D;
--        regulation  N >= R and h > a (home leads after the top half, or a
--                    walk-off);
--      and, N > 1, the top-half rules below for N - 1 on the score inning
--      N - 1 ended on (this inning's runs, both halves, taken off), so an
--      end reached then still stands while this inning is scored.
--    - the top of N, N > 1 (the bottom of N - 1 is over; away bats): with
--      a' = a minus the away runs of this half, the score when the bottom
--      half ended,
--        mercy       N - 1 >= A and |h - a'| >= D;
--        regulation  N - 1 >= R and h <> a'.
--    Mercy is checked first. A tie after regulation is null (extra innings),
--    and so is an away lead taken in the top of an extra inning: the home team
--    still bats. Judging by the score an inning ended on keeps a suggestion
--    standing through the whole next inning while a scorer who declined it
--    scores on (after that the live score decides again). Security
--    invoker, stable.
--
-- 5. get_game_state adds 'end_reason'. Nothing is ever ended automatically:
--    end_game is unchanged, and scoring goes on if the scorer declines.
--
-- 6. games_update_guard (same signature, so the trigger is kept): the staff
--    table gains in_progress, suspended and final -> forfeited. The winner is
--    set in the same update (games_forfeit_winner_iff_forfeited, 23514). The
--    game's events are kept: no game_end is written or undone
--    (games_reopen_undo_game_end fires only on final -> in_progress).
--    forfeited still has no way out (D-27). Non-staff are unchanged (42501).
-- ============================================================

-- ============================================================
-- 1. Snapshot readers
-- ============================================================
create function private.snapshot_int(p_snap jsonb, p_key text)
returns int language sql immutable
set search_path = public, pg_temp as $$
  select case when jsonb_typeof(p_snap -> p_key) = 'number' then
           case when (p_snap ->> p_key)::numeric = trunc((p_snap ->> p_key)::numeric)
                     and abs((p_snap ->> p_key)::numeric) <= 2147483647
                then (p_snap ->> p_key)::numeric::int end
         end;
$$;

create function private.snapshot_pitch_limit(p_snap jsonb)
returns int language sql immutable
set search_path = public, pg_temp as $$
  select case when v between 1 and 999999 then v end
    from (select private.snapshot_int(p_snap, 'max_pitches_per_outing') as v) x;
$$;

create function private.snapshot_has_pitch_rules(p_snap jsonb)
returns boolean language sql immutable
set search_path = public, pg_temp as $$
  select coalesce(case when jsonb_typeof(p_snap -> 'pitch_count_rest_rules') = 'array'
                       then jsonb_array_length(p_snap -> 'pitch_count_rest_rules') > 0 end, false)
         or private.snapshot_pitch_limit(p_snap) is not null;
$$;

-- ============================================================
-- 2. pitch_limit (20261026000400_pitch_rules.sql, now any integral number).
--    Same signature, so grants are kept.
-- ============================================================
create or replace function private.pitch_limit(p_game uuid)
returns int language sql stable
set search_path = public, pg_temp as $$
  select private.snapshot_pitch_limit(g.ruleset_snapshot)
    from public.games g
   where g.id = p_game;
$$;

-- ============================================================
-- 3. v_pitcher_workload (20261026000400_pitch_rules.sql; the "+ 1" only with
--    pitch rules and a pitch thrown). Same columns, so grants are kept.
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
  -- Rest days are full calendar days off: 4 days after the 10th is the 15th.
  -- In a game with pitch rules, a pitcher who threw a pitch is also done for
  -- the day (the "+ 1", even at 0 rest days). With no rules, or no pitch, he
  -- may pitch again the same day (D-51).
  ((coalesce(g.scheduled_at, g.created_at) at time zone l.timezone)::date
     + coalesce(rest.rest_days, 0)
     + case when coalesce(pc.pitches, 0) >= 1 and private.snapshot_has_pitch_rules(g.ruleset_snapshot)
            then 1 else 0 end)             as eligible_to_pitch_on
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
-- 4. private.game_end_reason
-- ============================================================
create function private.game_end_reason(p_game uuid)
returns text language plpgsql stable
set search_path = public, pg_temp as $$
declare
  v_game    public.games;
  v_half    public.half_innings;
  v_reg     int;
  v_diff    int;
  v_after   int;
  v_mercy   boolean;
  v_home    int;
  v_away    int;
  v_half_r  int;
  v_settled int;
  v_done    int;
begin
  select * into v_game from public.games where id = p_game;
  if not found or v_game.status <> 'in_progress' then
    return null;
  end if;
  v_half := public._current_half(p_game);
  if v_half.id is null then
    return null;
  end if;

  v_reg   := coalesce(private.snapshot_int(v_game.ruleset_snapshot, 'regulation_innings'), 6);
  v_diff  := private.snapshot_int(v_game.ruleset_snapshot, 'mercy_run_differential');
  v_after := private.snapshot_int(v_game.ruleset_snapshot, 'mercy_after_inning');
  v_mercy := coalesce(v_game.ruleset_snapshot -> 'mercy_rule_enabled' = 'true'::jsonb, false)
             and v_diff >= 1 and v_after >= 1;
  v_mercy := coalesce(v_mercy, false);

  select coalesce(sum(l.runs) filter (where l.batting_team_id = v_game.home_team_id), 0)::int,
         coalesce(sum(l.runs) filter (where l.batting_team_id = v_game.away_team_id), 0)::int,
         coalesce(sum(l.runs) filter (where l.inning_number = v_half.inning_number and l.half = v_half.half), 0)::int
    into v_home, v_away, v_half_r
    from public.v_linescore l where l.game_id = p_game;

  if v_half.half = 'bottom' then
    -- The top of this inning is over and the home team bats.
    if v_mercy and v_half.inning_number >= v_after and v_home - v_away >= v_diff then
      return 'mercy';
    end if;
    if v_half.inning_number >= v_reg and v_home > v_away then
      return 'regulation';
    end if;
    -- An end reached when the previous inning ended still stands while this
    -- inning is scored: judge the score that inning ended on (this inning's
    -- runs, both halves, taken off).
    if v_half.inning_number > 1 then
      v_done := v_half.inning_number - 1;
      select coalesce(sum(l.runs) filter (where l.batting_team_id = v_game.away_team_id), 0)::int
        into v_settled
        from public.v_linescore l
       where l.game_id = p_game and l.inning_number = v_half.inning_number;
      v_settled := v_away - v_settled;            -- away runs when inning N - 1 ended
      v_half_r  := v_home - v_half_r;             -- home runs when inning N - 1 ended
      if v_mercy and v_done >= v_after and abs(v_half_r - v_settled) >= v_diff then
        return 'mercy';
      end if;
      if v_done >= v_reg and v_half_r <> v_settled then
        return 'regulation';
      end if;
    end if;
  elsif v_half.inning_number > 1 then
    -- The bottom of the previous inning is over; judge the score it ended on.
    v_done    := v_half.inning_number - 1;
    v_settled := v_away - v_half_r;
    if v_mercy and v_done >= v_after and abs(v_home - v_settled) >= v_diff then
      return 'mercy';
    end if;
    if v_done >= v_reg and v_home <> v_settled then
      return 'regulation';
    end if;
  end if;
  return null;
end;
$$;

-- ============================================================
-- 5. get_game_state (20261026000400_pitch_rules.sql plus 'end_reason').
--    Same signature, so grants are kept.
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
    'pitcher_change_required', private.pitcher_change_required(p_game_id),
    'end_reason',         private.game_end_reason(p_game_id)
  );
end;
$$;

-- ============================================================
-- 6. games_update_guard (20261026000200_scoring_version_guard.sql plus the
--    three moves to forfeited). Same signature, so the trigger is kept.
--
--   from         allowed next statuses
--   scheduled    in_progress (scorer or staff); postponed, cancelled, forfeited (staff)
--   postponed    scheduled, cancelled (staff)
--   cancelled    scheduled (staff: "restore")
--   in_progress  final (scorer or staff); suspended, forfeited (staff)
--   suspended    in_progress, forfeited (staff)
--   final        in_progress (staff: reopen), forfeited (staff)
--   forfeited    none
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
       ('in_progress', 'forfeited'),
       ('final',       'in_progress'),
       ('final',       'forfeited'),
       ('suspended',   'in_progress'),
       ('suspended',   'forfeited'))
  then
    raise exception 'a game cannot move from % to %', old.status, new.status
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function public.games_update_guard() from public, anon, authenticated;

-- ============================================================
-- Grants
-- ============================================================
revoke all on function
  private.snapshot_int(jsonb, text),
  private.snapshot_pitch_limit(jsonb),
  private.snapshot_has_pitch_rules(jsonb),
  private.game_end_reason(uuid)
  from public, anon;
grant execute on function
  private.snapshot_int(jsonb, text),
  private.snapshot_pitch_limit(jsonb),
  private.snapshot_has_pitch_rules(jsonb),
  private.game_end_reason(uuid)
  to authenticated;
