-- ============================================================
-- Phase 5, Task 2: game totals, standings and team season stats
-- (D-58, D-59). Tests: supabase/tests/32_standings_test.sql.
--
-- Three views, all security_invoker (the reader's RLS on games, teams,
-- roster_entries and the event tables applies, so a member of another
-- league sees no rows), SELECT for authenticated only.
--
-- 1. v_game_totals: one row per non-deleted game, every status. Runs, hits
--    and errors summed from v_linescore, which already ignores undone
--    events (its error lateral joins game_events with undone_at is null, so
--    the fielding_credits rows an undone play leaves behind never count).
--    A half's errors were made by its FIELDING team, so home_errors sums
--    the halves the away team batted. A team with no half yet reads 0;
--    innings is the highest inning with a half, null when none exists.
--
-- 2. v_standings: one row per (season, team) for every non-deleted team
--    with a non-deleted roster entry or a counted game in the season.
--    Counted games (D-58): status final or forfeited, not deleted. A final
--    game is decided by v_game_totals runs (equal runs are a tie). A
--    forfeit is a W for forfeit_winner_team_id and an L for the other team
--    and adds nothing to rs, ra or run_diff, whatever was scored before it.
--    Formulas (D-59): pct = (w + 0.5 t) / gp, unrounded, null at gp 0;
--    gb = ((leader.w - w) + (l - leader.l)) / 2, the leader having the
--    greatest w - l in the season; rank = row_number over pct desc nulls
--    last, w desc, run_diff desc, team name (then id); streak = the latest
--    result and how many counted games in a row, ending at the latest one,
--    share it, ordered by coalesce(scheduled_at, created_at), created_at,
--    id.
--
-- 3. v_team_season_stats: one row per v_standings row. gp, rs and ra come
--    from v_standings (so a forfeit adds no runs here either). The batting
--    and pitching columns sum v_batting_stats and v_pitching_stats over the
--    team's counted games (a forfeited game's plays count, D-58) and
--    recompute the rates from the sums, never averaging per-game rates.
--    A player's team in a game is his lineup slot, an incoming
--    substitution or a pitching appearance (a player is in one team's
--    game roster only). team_e sums v_game_totals errors charged to the
--    team.
-- ============================================================

create view public.v_game_totals with (security_invoker = true) as
select
  g.id                                                                         as game_id,
  g.league_id,
  g.season_id,
  g.status,
  g.home_team_id,
  g.away_team_id,
  coalesce(sum(ls.runs)   filter (where ls.batting_team_id = g.home_team_id), 0)::int as home_runs,
  coalesce(sum(ls.runs)   filter (where ls.batting_team_id = g.away_team_id), 0)::int as away_runs,
  coalesce(sum(ls.hits)   filter (where ls.batting_team_id = g.home_team_id), 0)::int as home_hits,
  coalesce(sum(ls.hits)   filter (where ls.batting_team_id = g.away_team_id), 0)::int as away_hits,
  -- Errors in a half were made by the fielding team.
  coalesce(sum(ls.errors) filter (where ls.batting_team_id = g.away_team_id), 0)::int as home_errors,
  coalesce(sum(ls.errors) filter (where ls.batting_team_id = g.home_team_id), 0)::int as away_errors,
  g.forfeit_winner_team_id,
  max(ls.inning_number)::int                                                   as innings
from public.games g
left join public.v_linescore ls on ls.game_id = g.id
where g.deleted_at is null
group by g.id;

create view public.v_standings with (security_invoker = true) as
with team_games as (
  select
    gt.season_id,
    gt.game_id,
    s.team_id,
    s.is_home,
    g.created_at,
    coalesce(g.scheduled_at, g.created_at) as played_at,
    case
      when gt.status = 'forfeited' then
        case when gt.forfeit_winner_team_id = s.team_id then 'W' else 'L' end
      when s.own > s.opp then 'W'
      when s.own < s.opp then 'L'
      else 'T'
    end as result,
    case when gt.status = 'forfeited' then 0 else s.own end as rs,
    case when gt.status = 'forfeited' then 0 else s.opp end as ra
  from public.v_game_totals gt
  join public.games g on g.id = gt.game_id
  cross join lateral (values
    (gt.home_team_id, true,  gt.home_runs, gt.away_runs),
    (gt.away_team_id, false, gt.away_runs, gt.home_runs)
  ) s(team_id, is_home, own, opp)
  where gt.status in ('final', 'forfeited')
),
members as (
  select re.season_id, re.team_id
  from public.roster_entries re
  where re.deleted_at is null
  union
  select tg.season_id, tg.team_id
  from team_games tg
),
agg as (
  select
    m.season_id,
    m.team_id,
    count(tg.game_id)::int                                                 as gp,
    count(*) filter (where tg.result = 'W')::int                           as w,
    count(*) filter (where tg.result = 'L')::int                           as l,
    count(*) filter (where tg.result = 'T')::int                           as t,
    coalesce(sum(tg.rs), 0)::int                                           as rs,
    coalesce(sum(tg.ra), 0)::int                                           as ra,
    count(*) filter (where tg.is_home and tg.result = 'W')::int            as home_w,
    count(*) filter (where tg.is_home and tg.result = 'L')::int            as home_l,
    count(*) filter (where tg.is_home and tg.result = 'T')::int            as home_t,
    count(*) filter (where not tg.is_home and tg.result = 'W')::int        as away_w,
    count(*) filter (where not tg.is_home and tg.result = 'L')::int        as away_l,
    count(*) filter (where not tg.is_home and tg.result = 'T')::int        as away_t
  from members m
  left join team_games tg on tg.season_id = m.season_id and tg.team_id = m.team_id
  group by m.season_id, m.team_id
),
ordered as (
  select
    tg.season_id,
    tg.team_id,
    tg.result,
    row_number() over (partition by tg.season_id, tg.team_id
                       order by tg.played_at desc, tg.created_at desc, tg.game_id desc) as rn
  from team_games tg
),
streaks as (
  -- The latest result, and the first earlier game (by rn) with another one.
  select
    o.season_id,
    o.team_id,
    o.result,
    (select min(o2.rn) from ordered o2
      where o2.season_id = o.season_id and o2.team_id = o.team_id
        and o2.result <> o.result) as first_other
  from ordered o
  where o.rn = 1
),
lined as (
  select
    a.season_id,
    tm.id                                                    as team_id,
    tm.league_id,
    tm.name,
    a.gp, a.w, a.l, a.t,
    case when a.gp = 0 then null
         else (a.w + 0.5 * a.t) / a.gp end                   as pct,
    ((max(a.w - a.l) over (partition by a.season_id)) - (a.w - a.l)) / 2.0 as gb,
    a.rs, a.ra,
    a.rs - a.ra                                              as run_diff,
    case when st.result is null then null
         else st.result || (coalesce(st.first_other, a.gp + 1) - 1)::text end as streak,
    a.home_w, a.home_l, a.home_t, a.away_w, a.away_l, a.away_t
  from agg a
  join public.teams tm on tm.id = a.team_id and tm.deleted_at is null
  left join streaks st on st.season_id = a.season_id and st.team_id = a.team_id
)
select
  ln.season_id,
  ln.team_id,
  ln.league_id,
  ln.gp, ln.w, ln.l, ln.t,
  ln.pct,
  ln.gb,
  ln.rs, ln.ra, ln.run_diff,
  ln.streak,
  ln.home_w, ln.home_l, ln.home_t, ln.away_w, ln.away_l, ln.away_t,
  (row_number() over (partition by ln.season_id
                      order by ln.pct desc nulls last, ln.w desc, ln.run_diff desc, ln.name, ln.team_id))::int as rank
from lined ln;

create view public.v_team_season_stats with (security_invoker = true) as
with counted as (
  select gt.game_id, gt.season_id, gt.home_team_id, gt.away_team_id, gt.home_errors, gt.away_errors
  from public.v_game_totals gt
  where gt.status in ('final', 'forfeited')
),
player_team as (
  select ls.game_id, ls.team_id, ls.player_id from public.lineup_slots ls
  union
  select su.game_id, su.team_id, su.player_in_id from public.substitutions su
  union
  select pa.game_id, pa.team_id, pa.pitcher_id from public.pitching_appearances pa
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
  join counted c      on c.game_id = b.game_id
  join player_team pt on pt.game_id = b.game_id and pt.player_id = b.player_id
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
  join counted c      on c.game_id = p.game_id
  join player_team pt on pt.game_id = p.game_id and pt.player_id = p.player_id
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

revoke all on public.v_game_totals, public.v_standings, public.v_team_season_stats
  from public, anon, authenticated;
grant select on public.v_game_totals, public.v_standings, public.v_team_season_stats
  to authenticated;
