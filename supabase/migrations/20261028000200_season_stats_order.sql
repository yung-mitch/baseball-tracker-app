-- ============================================================
-- Phase 6, Task 5: an order for the pitcher at a plate appearance's result.
-- Tests: supabase/tests/33_season_stats_test.sql.
--
-- v_pitching_stats (20261027000300_season_stats.sql, D-61) found the pitcher
-- on the mound at a plate appearance's result event with a `limit 1` and no
-- `order by`. The RPCs keep one open appearance per team, so it matched one
-- row, but rows written outside them could give two and an arbitrary pick.
-- The lateral now orders by the appearance's entry event, latest first (the
-- pitcher who came in last is the one on the mound), then by id. Same
-- columns, same rows when there is one open appearance; the grants and the
-- views that read it (v_game_pitching_log, v_team_season_stats and the
-- season and career lines) are unchanged.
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
charged as (
  -- Who is charged with each scored plate appearance (D-61).
  select
    pa.game_id,
    pa.result,
    case
      when pre.pitcher_id is not null
       and pa.result in ('walk', 'intentional_walk')
       and (pre.balls, pre.strikes) in ((2, 0), (2, 1), (3, 0), (3, 1), (3, 2))
      then pre.pitcher_id                       -- 9.16(h): the pitcher who left
      else coalesce(fin.pitcher_id, pa.pitcher_id)
    end as pitcher_id
  from public.v_scored_plate_appearances pa
  join public.half_innings hi on hi.id = pa.half_inning_id
  left join public.game_events re on re.id = pa.result_event_id
  -- The pitcher on the mound at the result event, as v_play_pitcher.
  left join lateral (
    select app.pitcher_id, ent.seq as entered_seq
    from public.pitching_appearances app
    join public.game_events ent
      on ent.id = app.entered_event_id and ent.undone_at is null
    left join public.game_events ex
      on ex.id = app.exited_event_id and ex.undone_at is null
    where app.game_id = pa.game_id
      and app.team_id = hi.fielding_team_id
      and ent.seq <= re.seq
      and (ex.seq is null or ex.seq > re.seq)
    order by ent.seq desc, app.id
    limit 1
  ) fin on true
  -- The last pitch of this plate appearance before that pitcher came in,
  -- thrown by someone else, and the count it left.
  left join lateral (
    select
      vp.pitcher_id,
      pi.balls_before + case when pi.outcome = 'ball' then 1 else 0 end as balls,
      least(2, pi.strikes_before
               + case when pi.outcome in ('called_strike', 'swinging_strike', 'foul_tip', 'foul')
                      then 1 else 0 end) as strikes
    from public.pitches pi
    join public.game_events e on e.id = pi.event_id and e.undone_at is null
    join public.v_pitch_pitcher vp on vp.pitch_id = pi.id
    where pi.plate_appearance_id = pa.id
      and e.seq < fin.entered_seq
      and vp.pitcher_id <> fin.pitcher_id
    order by e.seq desc
    limit 1
  ) pre on true
),
batters as (
  select
    c.game_id, c.pitcher_id,
    count(*) filter (where c.result is distinct from 'inning_ended')          as bf,
    count(*) filter (where c.result in ('single','double','triple','home_run')) as h,
    count(*) filter (where c.result in ('walk','intentional_walk'))           as bb,
    count(*) filter (where c.result in
      ('strikeout_swinging','strikeout_looking','strikeout_dropped_third'))   as k
  from charged c
  group by c.game_id, c.pitcher_id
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
