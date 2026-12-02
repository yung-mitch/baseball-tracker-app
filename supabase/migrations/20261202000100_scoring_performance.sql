-- ============================================================
-- Scoring performance (issue 8, D-164): record_pitch and the other scoring
-- RPCs cost the same however many games a league has played.
--
-- Three things grew with the history:
--   1. every game-scoped SELECT policy built the set of ALL the caller's games
--      (private.member_game_ids) in every query that touched the table;
--   2. _current_half, the line score and _lineup scanned game_events, plays,
--      plate_appearances and substitutions whole;
--   3. member_league_ids and is_super_admin, as SQL functions, were planned
--      again on every call.
--
-- Same rows and same answers as before; only the plans change.
-- ============================================================

-- 1. Indexes ------------------------------------------------------------------

-- _current_half asks, per half inning, whether a live inning_end exists.
create index game_events_live_inning_end_idx on public.game_events (half_inning_id)
  where event_type = 'inning_end' and undone_at is null;
-- v_linescore counts hits per half inning.
create index plate_appearances_half_inning_id_idx on public.plate_appearances (half_inning_id);
-- _lineup, _lineup_slot_after and _runners read one game's substitutions.
create index substitutions_game_id_team_id_idx on public.substitutions (game_id, team_id);

-- 2. Views: join on the game too, so one game's rows are read ------------------

create or replace view public.v_linescore with (security_invoker = true) as
select
  hi.game_id,
  hi.inning_number,
  hi.half,
  hi.batting_team_id,
  coalesce(r.runs, 0)    as runs,
  coalesce(h.hits, 0)    as hits,
  coalesce(er.errors, 0) as errors
from public.half_innings hi
left join lateral (
  select count(*) as runs
  from public.game_events e
  join public.plays pl            on pl.event_id = e.id and pl.game_id = hi.game_id
  join public.runner_advances ra  on ra.play_id = pl.id
  where e.half_inning_id = hi.id and e.undone_at is null
    and ra.to_base = 4 and not ra.is_out
) r on true
left join lateral (
  select count(*) as hits
  from public.v_scored_plate_appearances pa
  where pa.half_inning_id = hi.id
    and pa.result in ('single','double','triple','home_run')
) h on true
left join lateral (
  select count(*) as errors
  from public.game_events e
  join public.plays pl           on pl.event_id = e.id and pl.game_id = hi.game_id
  join public.fielding_credits fc on fc.play_id = pl.id
  where e.half_inning_id = hi.id and e.undone_at is null
    and fc.credit_type = 'error'
) er on true;

create or replace view public.v_pitch_pitcher with (security_invoker = true) as
select
  p.id                  as pitch_id,
  e.game_id,
  hi.id                 as half_inning_id,
  p.plate_appearance_id,
  app.pitcher_id
from public.pitches p
join public.game_events e   on e.id = p.event_id and e.undone_at is null
join public.half_innings hi on hi.id = e.half_inning_id and hi.game_id = e.game_id
join public.pitching_appearances app
  on app.game_id = e.game_id
 and app.team_id = hi.fielding_team_id
join public.game_events ent
  on ent.id = app.entered_event_id and ent.undone_at is null
left join public.game_events ex
  on ex.id = app.exited_event_id and ex.undone_at is null
where ent.seq <= e.seq
  and (ex.seq is null or ex.seq > e.seq);

-- 3. Helpers whose plans are kept ---------------------------------------------

-- As in 20261104000100 (member_league_ids) and 20261023000100 (is_super_admin),
-- in plpgsql, which keeps its plan for the session. Grants are kept.
create or replace function private.member_league_ids()
returns setof uuid language plpgsql stable security definer rows 5
set search_path = public, pg_temp as $$
begin
  return query
  select m.league_id from public.league_memberships m
   where m.user_id = auth.uid()
  union
  select l.id from public.leagues l where private.is_super_admin();
end;
$$;
create or replace function private.is_super_admin()
returns boolean language plpgsql stable security definer
set search_path = public, pg_temp as $$
begin
  return coalesce(
    (select p.is_super_admin from public.profiles p where p.id = auth.uid()),
    false);
end;
$$;

-- As in 20261016000100, but the result event is looked up per plate appearance
-- (offset 0 stops the join being flattened), never by scanning game_events.
create or replace function public._open_pa(p_game_id uuid)
returns public.plate_appearances language sql stable set search_path = public, pg_temp as $$
  select pa.*
    from public.plate_appearances pa
    join public.game_events se on se.id = pa.start_event_id and se.undone_at is null
    left join lateral (select e.undone_at from public.game_events e
                        where e.id = pa.result_event_id offset 0) re on true
   where pa.game_id = p_game_id
     and (not pa.is_complete or re.undone_at is not null)
   order by pa.pa_number_in_game desc
   limit 1;
$$;

-- 4. Game-scoped read policies -------------------------------------------------

-- A row is readable when the caller can read its parent: games_select (D-80)
-- still decides, as `league_id in (select private.member_league_ids())`. As an
-- EXISTS, Postgres can look up the one parent for a few rows and still hash all
-- of them for a large scan (stats and standings).
alter policy game_events_select on public.game_events
  using (exists (select 1 from public.games g where g.id = game_events.game_id));
alter policy half_innings_select on public.half_innings
  using (exists (select 1 from public.games g where g.id = half_innings.game_id));
alter policy lineup_slots_select on public.lineup_slots
  using (exists (select 1 from public.games g where g.id = lineup_slots.game_id));
alter policy plate_appearances_select on public.plate_appearances
  using (exists (select 1 from public.games g where g.id = plate_appearances.game_id));
alter policy plays_select on public.plays
  using (exists (select 1 from public.games g where g.id = plays.game_id));
alter policy substitutions_select on public.substitutions
  using (exists (select 1 from public.games g where g.id = substitutions.game_id));
alter policy pitching_appearances_select on public.pitching_appearances
  using (exists (select 1 from public.games g where g.id = pitching_appearances.game_id));
alter policy pitcher_rest_overrides_select on public.pitcher_rest_overrides
  using (exists (select 1 from public.games g where g.id = pitcher_rest_overrides.game_id));
alter policy passed_balls_select on public.passed_balls
  using (exists (select 1 from public.games g where g.id = passed_balls.game_id));
alter policy pitches_select on public.pitches
  using (exists (select 1 from public.game_events e where e.id = pitches.event_id));
alter policy hit_locations_select on public.hit_locations
  using (exists (select 1 from public.plays p where p.id = hit_locations.play_id));
alter policy runner_advances_select on public.runner_advances
  using (exists (select 1 from public.plays p where p.id = runner_advances.play_id));
alter policy fielding_credits_select on public.fielding_credits
  using (exists (select 1 from public.plays p where p.id = fielding_credits.play_id));

-- Nothing uses it now (20261028000700 added it for these policies).
drop function private.member_game_ids();
