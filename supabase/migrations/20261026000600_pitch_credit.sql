-- ============================================================
-- Phase 4 final review, I2: a pitch is credited to the pitcher who threw it
-- (D-56). Tests: supabase/tests/30_pitch_credit_test.sql.
--
-- Until now a pitch counted for the plate appearance's pitcher_id. substitute
-- keeps that on the old pitcher once a pitch has been thrown in the at-bat
-- (20261016000300_undo_sub_end.sql), so after a mid at-bat pitching change the
-- reliever's pitches went to the pitcher he replaced: the old pitcher's limit
-- and rest tier were overstated, and the reliever's understated, by up to one
-- at-bat's pitches.
--
-- 1. public.v_pitch_pitcher (pitch_id, game_id, half_inning_id,
--    plate_appearance_id, pitcher_id): each live pitch with the pitcher whose
--    appearance for the fielding team was open when it was thrown, by event
--    seq, exactly as v_play_pitcher charges plays. An undone pitching change
--    attributes nothing (its entry is an inner-join condition) and leaves the
--    pitcher it replaced open (its exit is a left-join condition). Security
--    invoker; select for authenticated only.
--
-- 2. private.pitcher_game_pitches(p_game, p_pitcher) counts v_pitch_pitcher.
--    Same signature, so grants are kept. pitching_appearances_rules_guard,
--    pitcher_change_required and get_game_state's pitcher.pitches call it.
--
-- 3. v_pitcher_workload (same columns, 20261026000500_game_completion.sql):
--    pitches_thrown, and with it rest_days_required and eligible_to_pitch_on,
--    from v_pitch_pitcher.
--
-- 4. v_pitching_stats (same columns, 20261026000300_baserunning_events.sql):
--    pitches from v_pitch_pitcher. bf, h, bb and k still follow the plate
--    appearance's pitcher.
--
-- No column is added and no writer changes: the credit is derived from the
-- pitching appearances that already exist, so there is nothing to backfill
-- and nothing for a future writer to forget.
-- ============================================================

-- ============================================================
-- 1. v_pitch_pitcher
-- ============================================================
create view public.v_pitch_pitcher with (security_invoker = true) as
select
  p.id                  as pitch_id,
  e.game_id,
  hi.id                 as half_inning_id,
  p.plate_appearance_id,
  app.pitcher_id
from public.pitches p
join public.game_events e   on e.id = p.event_id and e.undone_at is null
join public.half_innings hi on hi.id = e.half_inning_id
join public.pitching_appearances app
  on app.game_id = e.game_id
 and app.team_id = hi.fielding_team_id
-- As v_play_pitcher: an undone entry attributes nothing (inner join); an
-- undone exit keeps the window open (left join, never the WHERE clause).
join public.game_events ent
  on ent.id = app.entered_event_id and ent.undone_at is null
left join public.game_events ex
  on ex.id = app.exited_event_id and ex.undone_at is null
where ent.seq <= e.seq
  and (ex.seq is null or ex.seq > e.seq);

revoke all on public.v_pitch_pitcher from public, anon, authenticated;
grant select on public.v_pitch_pitcher to authenticated;

-- ============================================================
-- 2. pitcher_game_pitches (20261026000400_pitch_rules.sql, now by who threw
--    the pitch). Same signature, so grants are kept.
-- ============================================================
create or replace function private.pitcher_game_pitches(p_game uuid, p_pitcher uuid)
returns int language sql stable
set search_path = public, pg_temp as $$
  select count(*)::int
    from public.v_pitch_pitcher vp
   where vp.game_id = p_game and vp.pitcher_id = p_pitcher;
$$;

-- ============================================================
-- 3. v_pitcher_workload (20261026000500_game_completion.sql, pitches from
--    v_pitch_pitcher). Same columns, so grants are kept.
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
  -- Each pitch counts for the pitcher who threw it (v_pitch_pitcher, D-56),
  -- not for the plate appearance's pitcher.
  select count(*) as pitches
  from public.v_pitch_pitcher vp
  where vp.game_id = app.game_id and vp.pitcher_id = app.pitcher_id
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
-- 4. v_pitching_stats (20261026000300_baserunning_events.sql, pitches from
--    v_pitch_pitcher). Same columns, so grants are kept.
-- ============================================================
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
  -- Who threw each pitch (D-56), so a mid at-bat change splits the at-bat's
  -- pitches between the two pitchers.
  select vp.game_id, vp.pitcher_id, count(*) as pitches
  from public.v_pitch_pitcher vp
  group by vp.game_id, vp.pitcher_id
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
