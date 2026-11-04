-- ============================================================
-- Simple leagues (v2), Task 6: placeholder-aware stats and the placeholder
-- guards (docs/superpowers/specs/2026-11-04-simple-leagues-design.md, "Stats
-- and standings" and "Light roster"; D-96, D-97).
-- Tests: supabase/tests/46_placeholder_stats_test.sql.
--
--  1. Player-level views leave placeholder players out: the two game logs
--     (so v_season_batting, v_season_pitching and the career views, which
--     read them), v_season_fielding and v_pitcher_eligibility. Team-level
--     views (v_game_totals, v_linescore, v_standings, v_team_season_stats)
--     are unchanged: they read v_batting_stats and v_pitching_stats, which
--     keep placeholder rows, so a name-only team keeps its at-bats.
--  2. players_placeholder_guard: a signed-in client can't set light or the
--     placeholder columns, or soft-delete a placeholder.
--  3. teams_kind_guard: a team with a roster entry or a game can't become
--     name_only.
-- ============================================================

-- ============================================================
-- 1. Player-level views. Same columns as before, so the views that read them
--    (and their grants) are kept.
-- ============================================================
create or replace view public.v_game_batting_log with (security_invoker = true) as
select
  b.game_id,
  b.player_id,
  pt.team_id,
  g.league_id,
  g.season_id,
  (coalesce(g.scheduled_at, g.created_at) at time zone l.timezone)::date          as game_date,
  case when pt.team_id = g.home_team_id then g.away_team_id else g.home_team_id end as opponent_team_id,
  pt.team_id = g.home_team_id                                                       as is_home,
  g.status,
  b.pa, b.ab, b.h, b.singles, b.doubles, b.triples, b.hr, b.bb, b.hbp, b.k, b.sf, b.rbi,
  b.avg, b.obp, b.slg, b.ops, b.sb, b.cs
from public.v_batting_stats b
join public.games g                on g.id = b.game_id and g.deleted_at is null
join public.leagues l              on l.id = g.league_id
join public.players pl             on pl.id = b.player_id and pl.placeholder_team_id is null
join public.v_game_player_team pt on pt.game_id = b.game_id and pt.player_id = b.player_id;

create or replace view public.v_game_pitching_log with (security_invoker = true) as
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
join public.players pl             on pl.id = p.player_id and pl.placeholder_team_id is null
join public.v_game_player_team pt on pt.game_id = p.game_id and pt.player_id = p.player_id;

create or replace view public.v_season_fielding with (security_invoker = true) as
with sums as (
  select
    g.season_id, pt.team_id, f.player_id, g.league_id,
    sum(f.po)::int as po,
    sum(f.a)::int  as a,
    sum(f.e)::int  as e
  from public.v_fielding_stats f
  join public.games g on g.id = f.game_id and g.deleted_at is null and g.status in ('final', 'forfeited')
  join public.players pl on pl.id = f.player_id and pl.placeholder_team_id is null
  join public.v_game_player_team pt on pt.game_id = f.game_id and pt.player_id = f.player_id
  group by g.season_id, pt.team_id, f.player_id, g.league_id
)
select
  c.season_id, c.team_id, c.player_id, c.league_id,
  c.po, c.a, c.e,
  round((c.po + c.a)::numeric / nullif(c.po + c.a + c.e, 0), 3) as fielding_pct
from sums c;

create or replace view public.v_pitcher_eligibility with (security_invoker = true) as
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
join public.players pl on pl.id = re.player_id and pl.deleted_at is null and pl.placeholder_team_id is null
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

-- ============================================================
-- 2. players_placeholder_guard
--   42501  a signed-in client (auth.uid() set, current_user = 'authenticated')
--          inserts a player with light, placeholder_team_id or
--          placeholder_slot set, changes any of the three, or sets
--          deleted_at on a placeholder.
-- Security invoker on purpose: inside a definer function current_user is the
-- owner, so name_lineup_slot and private.placeholder_player (the only
-- writers of those columns) pass. SQL, the seed and the service role (no
-- auth.uid()) are not bound, like the other permission guards.
-- ============================================================
create function public.players_placeholder_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or current_user <> 'authenticated' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.light or new.placeholder_team_id is not null or new.placeholder_slot is not null then
      raise exception 'light and placeholder players are made by the scoring functions only'
        using errcode = '42501';
    end if;
  else
    if new.light is distinct from old.light
       or new.placeholder_team_id is distinct from old.placeholder_team_id
       or new.placeholder_slot is distinct from old.placeholder_slot then
      raise exception 'a player''s light and placeholder flags cannot be changed'
        using errcode = '42501';
    end if;
    if old.placeholder_team_id is not null and new.deleted_at is distinct from old.deleted_at then
      raise exception 'a placeholder player cannot be deleted'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger players_placeholder_guard
  before insert or update on public.players
  for each row execute function public.players_placeholder_guard();

-- ============================================================
-- 3. teams_kind_guard
--   55000  a signed-in client changes a team from rostered to name_only
--          once it has a roster entry (any, deleted or not) or a game.
--          name_only to rostered is allowed. Security invoker, as above; only
--          an owner updates teams, and an owner's RLS shows the whole team.
-- ============================================================
create function public.teams_kind_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or current_user <> 'authenticated' then
    return new;
  end if;
  if old.kind = 'rostered' and new.kind = 'name_only'
     and (exists (select 1 from public.roster_entries r where r.team_id = new.id)
          or exists (select 1 from public.games g
                      where g.home_team_id = new.id or g.away_team_id = new.id)) then
    raise exception 'a team with a roster or games cannot become name-only'
      using errcode = '55000';
  end if;
  return new;
end;
$$;

create trigger teams_kind_guard
  before update of kind on public.teams
  for each row execute function public.teams_kind_guard();

revoke all on function public.players_placeholder_guard(), public.teams_kind_guard()
  from public, anon, authenticated;
