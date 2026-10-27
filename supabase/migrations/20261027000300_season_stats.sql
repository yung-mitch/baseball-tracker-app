-- ============================================================
-- Phase 5, Task 3: player season and career stats, 9.16(h) walks, pitcher
-- eligibility (D-60 to D-63). Tests: supabase/tests/33_season_stats_test.sql.
--
-- Every view is security_invoker (the reader's RLS on games, rosters and the
-- event tables applies, so a member of another league sees no rows), SELECT
-- for authenticated only.
--
-- 1. v_pitching_stats (same columns, 20261026000600_pitch_credit.sql): bf, h,
--    bb and k go to the pitcher whose appearance for the fielding team was
--    open at the plate appearance's result event (by event seq, as
--    v_play_pitcher charges plays), not to plate_appearances.pitcher_id
--    (D-61). One exception, official rule 9.16(h): when the plate appearance
--    spans a pitching change, the count when the reliever came in was 2-0,
--    2-1, 3-0, 3-1 or 3-2, and the result is a walk or intentional walk, the
--    batter faced and the walk go to the pitcher who left (the one who threw
--    the last pitch before the change). The count at the change is rebuilt
--    from that pitch: its balls_before/strikes_before plus its own outcome
--    (a foul adds a strike below two only, as _pa_count). With no result
--    event or no open appearance (rows written outside the RPCs) the plate
--    appearance's pitcher_id is kept. pitches are unchanged (v_pitch_pitcher).
--
-- 2. v_game_player_team (game_id, team_id, player_id): a player's team in a
--    game is his lineup slot, an incoming substitution or a pitching
--    appearance. Extracted from v_team_season_stats, which now reads it
--    (same columns), so the season views and game logs map players exactly
--    as the team stats do.
--
-- 3. v_game_batting_log / v_game_pitching_log: one row per (game, player,
--    team) from v_batting_stats / v_pitching_stats, every status, non-deleted
--    games only, with the league-local game date (private.game_local_date,
--    inlined), opponent_team_id, is_home and status.
--
-- 4. v_season_batting / v_season_pitching / v_season_fielding: one row per
--    (season, team, player) over counted games (D-58: final or forfeited,
--    not deleted). Rates are recomputed from the summed counts. A transferred
--    player has a row per team (D-62). qualified (D-60): pa >= 2 * gp, outs
--    >= 1.5 * gp, gp being v_standings.gp of that team and season. g counts
--    the games with a batting (pitching) line; gs the counted games the
--    pitcher entered on game_start. Fielding sums v_fielding_stats, which
--    ignores the credits of undone plays.
--
-- 5. v_career_batting / v_career_pitching: one row per (league, player),
--    the season rows summed, rates recomputed, no qualified column.
--
-- 6. v_pitcher_eligibility: one row per active, non-deleted roster entry of
--    a non-deleted player and team in a non-archived, non-deleted season
--    (D-63). last_pitched_on / last_pitches: his latest non-deleted game in
--    the league in which he threw a pitch (v_pitcher_workload). eligible_on:
--    the max eligible_to_pitch_on over every non-deleted game in the league,
--    null if he never appeared. today: the league-local current date.
--    available_today: eligible_on is null or eligible_on <= today. Rest
--    overrides are per game and are not shown.
-- ============================================================

-- ============================================================
-- 1. v_pitching_stats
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

-- ============================================================
-- 2. v_game_player_team, and v_team_season_stats reading it (same columns)
-- ============================================================
create view public.v_game_player_team with (security_invoker = true) as
select ls.game_id, ls.team_id, ls.player_id from public.lineup_slots ls
union
select su.game_id, su.team_id, su.player_in_id from public.substitutions su
union
select pa.game_id, pa.team_id, pa.pitcher_id from public.pitching_appearances pa;

create or replace view public.v_team_season_stats with (security_invoker = true) as
with counted as (
  select gt.game_id, gt.season_id, gt.home_team_id, gt.away_team_id, gt.home_errors, gt.away_errors
  from public.v_game_totals gt
  where gt.status in ('final', 'forfeited')
),
batting as (
  select
    c.season_id, pt.team_id,
    sum(b.ab)::int  as ab,
    sum(b.h)::int   as h,
    sum(b.singles + 2 * b.doubles + 3 * b.triples + 4 * b.hr)::int as tb,
    sum(b.hr)::int  as hr,
    sum(b.bb)::int  as bb,
    sum(b.hbp)::int as hbp,
    sum(b.sf)::int  as sf,
    sum(b.k)::int   as k,
    sum(b.sb)::int  as sb
  from public.v_batting_stats b
  join counted c                     on c.game_id = b.game_id
  join public.v_game_player_team pt on pt.game_id = b.game_id and pt.player_id = b.player_id
  group by c.season_id, pt.team_id
),
pitching as (
  select
    c.season_id, pt.team_id,
    sum(p.outs_recorded)::int as outs,
    sum(p.er)::int            as er,
    sum(p.h)::int             as h,
    sum(p.bb)::int            as bb
  from public.v_pitching_stats p
  join counted c                     on c.game_id = p.game_id
  join public.v_game_player_team pt on pt.game_id = p.game_id and pt.player_id = p.player_id
  group by c.season_id, pt.team_id
),
fielding as (
  select x.season_id, x.team_id, sum(x.e)::int as e
  from (
    select c.season_id, c.home_team_id as team_id, c.home_errors as e from counted c
    union all
    select c.season_id, c.away_team_id, c.away_errors from counted c
  ) x
  group by x.season_id, x.team_id
)
select
  s.season_id,
  s.team_id,
  s.gp,
  s.rs,
  s.ra,
  coalesce(b.ab, 0) as ab,
  coalesce(b.h, 0)  as h,
  coalesce(b.hr, 0) as hr,
  coalesce(b.bb, 0) as bb,
  coalesce(b.k, 0)  as k,
  coalesce(b.sb, 0) as sb,
  round(b.h::numeric / nullif(b.ab, 0), 3)                                          as avg,
  round((b.h + b.bb + b.hbp)::numeric / nullif(b.ab + b.bb + b.hbp + b.sf, 0), 3)   as obp,
  round(b.tb::numeric / nullif(b.ab, 0), 3)                                         as slg,
  coalesce(p.outs, 0)                                                               as team_outs_pitched,
  coalesce(p.er, 0)                                                                 as team_er,
  round(p.er * 27.0 / nullif(p.outs, 0), 2)                                         as team_era,
  round((p.bb + p.h)::numeric / nullif(p.outs / 3.0, 0), 2)                         as team_whip,
  coalesce(f.e, 0)                                                                  as team_e
from public.v_standings s
left join batting  b on b.season_id = s.season_id and b.team_id = s.team_id
left join pitching p on p.season_id = s.season_id and p.team_id = s.team_id
left join fielding f on f.season_id = s.season_id and f.team_id = s.team_id;

-- ============================================================
-- 3. Game logs, every status
-- ============================================================
create view public.v_game_batting_log with (security_invoker = true) as
select
  b.game_id,
  b.player_id,
  pt.team_id,
  g.league_id,
  g.season_id,
  -- private.game_local_date, inlined so the view does not call a function per row.
  (coalesce(g.scheduled_at, g.created_at) at time zone l.timezone)::date          as game_date,
  case when pt.team_id = g.home_team_id then g.away_team_id else g.home_team_id end as opponent_team_id,
  pt.team_id = g.home_team_id                                                       as is_home,
  g.status,
  b.pa, b.ab, b.h, b.singles, b.doubles, b.triples, b.hr, b.bb, b.hbp, b.k, b.sf, b.rbi,
  b.avg, b.obp, b.slg, b.ops, b.sb, b.cs
from public.v_batting_stats b
join public.games g                on g.id = b.game_id and g.deleted_at is null
join public.leagues l              on l.id = g.league_id
join public.v_game_player_team pt on pt.game_id = b.game_id and pt.player_id = b.player_id;

create view public.v_game_pitching_log with (security_invoker = true) as
select
  p.game_id,
  p.player_id,
  pt.team_id,
  g.league_id,
  g.season_id,
  (coalesce(g.scheduled_at, g.created_at) at time zone l.timezone)::date          as game_date,
  case when pt.team_id = g.home_team_id then g.away_team_id else g.home_team_id end as opponent_team_id,
  pt.team_id = g.home_team_id                                                       as is_home,
  g.status,
  p.outs_recorded, p.ip, p.bf, p.h, p.bb, p.k, p.pitches, p.r, p.er, p.era, p.whip, p.wp, p.bk
from public.v_pitching_stats p
join public.games g                on g.id = p.game_id and g.deleted_at is null
join public.leagues l              on l.id = g.league_id
join public.v_game_player_team pt on pt.game_id = p.game_id and pt.player_id = p.player_id;

-- ============================================================
-- 4. Season views, counted games only (D-58)
-- ============================================================
create view public.v_season_batting with (security_invoker = true) as
with sums as (
  select
    lg.season_id, lg.team_id, lg.player_id, lg.league_id,
    count(*)::int        as g,
    sum(lg.pa)::int      as pa,
    sum(lg.ab)::int      as ab,
    sum(lg.h)::int       as h,
    sum(lg.singles)::int as singles,
    sum(lg.doubles)::int as doubles,
    sum(lg.triples)::int as triples,
    sum(lg.hr)::int      as hr,
    sum(lg.bb)::int      as bb,
    sum(lg.hbp)::int     as hbp,
    sum(lg.k)::int       as k,
    sum(lg.sf)::int      as sf,
    sum(lg.rbi)::int     as rbi,
    sum(lg.sb)::int      as sb,
    sum(lg.cs)::int      as cs
  from public.v_game_batting_log lg
  where lg.status in ('final', 'forfeited')
  group by lg.season_id, lg.team_id, lg.player_id, lg.league_id
)
select
  c.season_id, c.team_id, c.player_id, c.league_id,
  c.g, c.pa, c.ab, c.h, c.singles, c.doubles, c.triples, c.hr, c.bb, c.hbp, c.k, c.sf, c.rbi, c.sb, c.cs,
  round(c.h::numeric / nullif(c.ab, 0), 3) as avg,
  round((c.h + c.bb + c.hbp)::numeric / nullif(c.ab + c.bb + c.hbp + c.sf, 0), 3) as obp,
  round((c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0), 3) as slg,
  case
    when (c.ab + c.bb + c.hbp + c.sf) = 0 then null
    else round(
      (c.h + c.bb + c.hbp)::numeric / (c.ab + c.bb + c.hbp + c.sf)
      + coalesce((c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0), 0), 3)
  end as ops,
  coalesce(c.pa >= 2 * st.gp, false) as qualified
from sums c
left join public.v_standings st on st.season_id = c.season_id and st.team_id = c.team_id;

create view public.v_season_pitching with (security_invoker = true) as
with sums as (
  select
    lg.season_id, lg.team_id, lg.player_id, lg.league_id,
    count(*)::int              as g,
    count(*) filter (where exists (
      select 1
      from public.pitching_appearances app
      join public.game_events e on e.id = app.entered_event_id and e.undone_at is null
      where app.game_id = lg.game_id
        and app.team_id = lg.team_id
        and app.pitcher_id = lg.player_id
        and e.event_type = 'game_start'))::int as gs,
    sum(lg.outs_recorded)::int as outs_recorded,
    sum(lg.bf)::int            as bf,
    sum(lg.h)::int             as h,
    sum(lg.bb)::int            as bb,
    sum(lg.k)::int             as k,
    sum(lg.pitches)::int       as pitches,
    sum(lg.r)::int             as r,
    sum(lg.er)::int            as er,
    sum(lg.wp)::int            as wp,
    sum(lg.bk)::int            as bk
  from public.v_game_pitching_log lg
  where lg.status in ('final', 'forfeited')
  group by lg.season_id, lg.team_id, lg.player_id, lg.league_id
)
select
  c.season_id, c.team_id, c.player_id, c.league_id,
  c.g, c.gs, c.outs_recorded,
  round(c.outs_recorded / 3.0, 1)                                       as ip,
  c.bf, c.h, c.bb, c.k, c.pitches, c.r, c.er, c.wp, c.bk,
  round(c.er * 27.0 / nullif(c.outs_recorded, 0), 2)                    as era,
  round((c.bb + c.h)::numeric / nullif(c.outs_recorded / 3.0, 0), 2)    as whip,
  coalesce(c.outs_recorded >= 1.5 * st.gp, false)                        as qualified
from sums c
left join public.v_standings st on st.season_id = c.season_id and st.team_id = c.team_id;

create view public.v_season_fielding with (security_invoker = true) as
with sums as (
  select
    g.season_id, pt.team_id, f.player_id, g.league_id,
    sum(f.po)::int as po,
    sum(f.a)::int  as a,
    sum(f.e)::int  as e
  from public.v_fielding_stats f
  join public.games g on g.id = f.game_id and g.deleted_at is null and g.status in ('final', 'forfeited')
  join public.v_game_player_team pt on pt.game_id = f.game_id and pt.player_id = f.player_id
  group by g.season_id, pt.team_id, f.player_id, g.league_id
)
select
  c.season_id, c.team_id, c.player_id, c.league_id,
  c.po, c.a, c.e,
  round((c.po + c.a)::numeric / nullif(c.po + c.a + c.e, 0), 3) as fielding_pct
from sums c;

-- ============================================================
-- 5. Career views: the season rows summed per league
-- ============================================================
create view public.v_career_batting with (security_invoker = true) as
with c as (
  select
    s.league_id, s.player_id,
    sum(s.g)::int  as g,  sum(s.pa)::int as pa, sum(s.ab)::int as ab, sum(s.h)::int as h,
    sum(s.singles)::int as singles, sum(s.doubles)::int as doubles, sum(s.triples)::int as triples,
    sum(s.hr)::int as hr, sum(s.bb)::int as bb, sum(s.hbp)::int as hbp, sum(s.k)::int as k,
    sum(s.sf)::int as sf, sum(s.rbi)::int as rbi, sum(s.sb)::int as sb, sum(s.cs)::int as cs
  from public.v_season_batting s
  group by s.league_id, s.player_id
)
select
  c.league_id, c.player_id,
  c.g, c.pa, c.ab, c.h, c.singles, c.doubles, c.triples, c.hr, c.bb, c.hbp, c.k, c.sf, c.rbi, c.sb, c.cs,
  round(c.h::numeric / nullif(c.ab, 0), 3) as avg,
  round((c.h + c.bb + c.hbp)::numeric / nullif(c.ab + c.bb + c.hbp + c.sf, 0), 3) as obp,
  round((c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0), 3) as slg,
  case
    when (c.ab + c.bb + c.hbp + c.sf) = 0 then null
    else round(
      (c.h + c.bb + c.hbp)::numeric / (c.ab + c.bb + c.hbp + c.sf)
      + coalesce((c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0), 0), 3)
  end as ops
from c;

create view public.v_career_pitching with (security_invoker = true) as
with c as (
  select
    s.league_id, s.player_id,
    sum(s.g)::int as g, sum(s.gs)::int as gs, sum(s.outs_recorded)::int as outs_recorded,
    sum(s.bf)::int as bf, sum(s.h)::int as h, sum(s.bb)::int as bb, sum(s.k)::int as k,
    sum(s.pitches)::int as pitches, sum(s.r)::int as r, sum(s.er)::int as er,
    sum(s.wp)::int as wp, sum(s.bk)::int as bk
  from public.v_season_pitching s
  group by s.league_id, s.player_id
)
select
  c.league_id, c.player_id,
  c.g, c.gs, c.outs_recorded,
  round(c.outs_recorded / 3.0, 1)                                       as ip,
  c.bf, c.h, c.bb, c.k, c.pitches, c.r, c.er, c.wp, c.bk,
  round(c.er * 27.0 / nullif(c.outs_recorded, 0), 2)                    as era,
  round((c.bb + c.h)::numeric / nullif(c.outs_recorded / 3.0, 0), 2)    as whip
from c;

-- ============================================================
-- 6. v_pitcher_eligibility (D-63)
-- ============================================================
create view public.v_pitcher_eligibility with (security_invoker = true) as
select
  re.season_id,
  re.team_id,
  re.player_id,
  s.league_id,
  lp.game_date                                                 as last_pitched_on,
  lp.pitches_thrown                                            as last_pitches,
  el.eligible_on,
  td.today,
  (el.eligible_on is null or el.eligible_on <= td.today)       as available_today
from public.roster_entries re
join public.seasons s  on s.id = re.season_id and s.archived_at is null and s.deleted_at is null
join public.teams tm   on tm.id = re.team_id and tm.deleted_at is null
join public.players pl on pl.id = re.player_id and pl.deleted_at is null
join public.leagues l  on l.id = s.league_id
cross join lateral (select (now() at time zone l.timezone)::date as today) td
left join lateral (
  select w.game_date, w.pitches_thrown
  from public.v_pitcher_workload w
  join public.games g on g.id = w.game_id and g.deleted_at is null and g.league_id = s.league_id
  where w.pitcher_id = re.player_id
    and w.pitches_thrown >= 1
  order by w.game_date desc, coalesce(g.scheduled_at, g.created_at) desc, g.created_at desc, g.id desc
  limit 1
) lp on true
left join lateral (
  select max(w.eligible_to_pitch_on) as eligible_on
  from public.v_pitcher_workload w
  join public.games g on g.id = w.game_id and g.deleted_at is null and g.league_id = s.league_id
  where w.pitcher_id = re.player_id
) el on true
where re.active
  and re.deleted_at is null;

revoke all on public.v_game_player_team, public.v_game_batting_log, public.v_game_pitching_log,
  public.v_season_batting, public.v_season_pitching, public.v_season_fielding,
  public.v_career_batting, public.v_career_pitching, public.v_pitcher_eligibility
  from public, anon, authenticated;
grant select on public.v_game_player_team, public.v_game_batting_log, public.v_game_pitching_log,
  public.v_season_batting, public.v_season_pitching, public.v_season_fielding,
  public.v_career_batting, public.v_career_pitching, public.v_pitcher_eligibility
  to authenticated;
