-- ============================================================
-- Phase 1, Task 2: role-based access.
--
-- Removes the single-user owner_id model and replaces every owner_id policy
-- with league/team role policies built on the private.* helpers from
-- 20261023000100_league_tenancy_schema.sql:
--   read  = member of the row's league (private.is_league_member)
--   write = per table, see section 5
--
-- Also recreated, because they referenced owner_id:
--   * the 7 stats views from 20260918000500_stats_views.sql (section 7)
--   * every scoring function whose body inserted owner_id (section 8), from
--     its latest definition, with only the owner_id column and its
--     auth.uid() value removed
--   * public.game_events_append_only() (section 2)
--
-- The scoring RPCs stay SECURITY INVOKER: the policies below now decide who
-- may score a game (private.can_score_game), exactly as owner_id = auth.uid()
-- used to. A caller who may read a game but not score it gets the RPC's
-- existing 'game % not found' (P0002), because the RPCs lock the game with
-- `select ... for update`, which also applies the games UPDATE policy.
--
-- Every policy is `to authenticated`. anon has no USAGE on schema private, so
-- a policy that applied to anon would raise instead of hiding rows; with no
-- policy at all, anon simply sees nothing.
-- ============================================================

-- ============================================================
-- 1. Drop the owner_id policies and the views that read owner_id.
--
-- The views are dropped explicitly (and recreated in section 7) rather than
-- by `drop column ... cascade`, so an unexpected dependency on owner_id fails
-- this migration loudly instead of being dropped silently.
-- ============================================================
do $$
declare t text;
begin
  foreach t in array array[
    'rulesets','leagues','seasons','teams','players','roster_entries',
    'games','half_innings','lineup_slots',
    'game_events','plate_appearances','pitches',
    'plays','hit_locations','runner_advances','fielding_credits','substitutions','pitching_appearances']
  loop
    execute format('drop policy %I on public.%I', t || '_owner', t);
  end loop;
end $$;

drop view public.v_pitcher_workload;
drop view public.v_linescore;
drop view public.v_fielding_stats;
drop view public.v_pitching_stats;
drop view public.v_batting_stats;
drop view public.v_play_pitcher;
drop view public.v_scored_plate_appearances;

-- ============================================================
-- 2. game_events append-only guard, without owner_id.
-- ============================================================
create or replace function public.game_events_append_only()
returns trigger language plpgsql as $$
begin
  if new.id is distinct from old.id
     or new.game_id is distinct from old.game_id
     or new.seq is distinct from old.seq
     or new.event_type is distinct from old.event_type
     or new.half_inning_id is distinct from old.half_inning_id
     or new.recorded_at is distinct from old.recorded_at
     or new.created_by is distinct from old.created_by
     or new.corrects_event_id is distinct from old.corrects_event_id
  then
    raise exception 'game_events is append-only; only undone_at may be modified'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

-- ============================================================
-- 3. Drop owner_id everywhere (its FK and any index go with it).
-- ============================================================
do $$
declare t text;
begin
  foreach t in array array[
    'rulesets','leagues','seasons','teams','players','roster_entries',
    'games','half_innings','lineup_slots',
    'game_events','plate_appearances','pitches',
    'plays','hit_locations','runner_advances','fielding_credits','substitutions','pitching_appearances']
  loop
    execute format('alter table public.%I drop column owner_id', t);
  end loop;
end $$;

-- The insert trigger games_default_scorer_team fills it in; it must never be
-- updatable back to NULL, or private.can_score_game would lose the scorer team.
alter table public.games alter column scorer_team_id set not null;

-- ============================================================
-- 4. More private.* lookups for the policies.
--
-- Same contract as the Task 1 helpers: security definer (they read rows the
-- caller's RLS may hide), stable, search_path pinned, EXECUTE for
-- authenticated only. A policy that looked these up with an inline subquery
-- would run that subquery under the caller's RLS on every row checked.
-- ============================================================
create function private.league_of_game(p_game uuid)
returns uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select g.league_id from public.games g where g.id = p_game;
$$;

create function private.league_of_team(p_team uuid)
returns uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select t.league_id from public.teams t where t.id = p_team;
$$;

create function private.league_of_player(p_player uuid)
returns uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select p.league_id from public.players p where p.id = p_player;
$$;

-- Manager of at least one team in the league (may add players to it).
create function private.is_manager_in_league(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (select 1 from public.team_memberships m
                   join public.teams t on t.id = m.team_id
                  where t.league_id = p_league and m.user_id = auth.uid()
                    and m.role = 'manager');
$$;

-- League staff of the player's league, or manager of a team the player has a
-- live (not soft-deleted) roster entry on.
create function private.can_edit_player(p_player uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(
           (select private.is_league_staff(p.league_id) from public.players p where p.id = p_player),
           false)
      or exists (select 1 from public.roster_entries r
                  where r.player_id = p_player and r.deleted_at is null
                    and private.is_team_manager(r.team_id));
$$;

revoke all on function private.league_of_game(uuid), private.league_of_team(uuid),
                       private.league_of_player(uuid), private.is_manager_in_league(uuid),
                       private.can_edit_player(uuid)
  from public, anon;
grant execute on function private.league_of_game(uuid), private.league_of_team(uuid),
                          private.league_of_player(uuid), private.is_manager_in_league(uuid),
                          private.can_edit_player(uuid)
  to authenticated;

-- ============================================================
-- 5. Policies: <table>_<cmd>, explicit per command, all `to authenticated`.
--
-- UPDATE policies repeat the rule in WITH CHECK so a row cannot be moved out
-- of the caller's reach. Where the rule looks the row up by its own id
-- (teams, players, games), the lookup sees the row as it was before the
-- UPDATE, so teams and players also pin league_id to its current value:
-- otherwise a team manager could move the team, or a player, into another
-- league. games needs the same pin (its composite FKs only make the season and
-- teams agree with whatever league_id the row ends up with, so the whole tuple
-- could still move); 20261023000250_games_update_guard.sql adds it, together
-- with a column guard on games.
-- ============================================================

-- leagues: no INSERT policy (create_league RPC, Task 3). Soft delete is
-- further limited to the commissioner by leagues_soft_delete_guard.
create policy leagues_select on public.leagues for select to authenticated
  using (private.is_league_member(id));
create policy leagues_update on public.leagues for update to authenticated
  using (private.is_league_staff(id)) with check (private.is_league_staff(id));

-- league_accounts: commissioner (or super admin) only. Rows are created by
-- create_league (Task 3); INSERT is revoked below.
create policy league_accounts_select on public.league_accounts for select to authenticated
  using (private.is_commissioner(league_id));
create policy league_accounts_update on public.league_accounts for update to authenticated
  using (private.is_commissioner(league_id)) with check (private.is_commissioner(league_id));

-- rulesets, seasons: league staff write.
create policy rulesets_select on public.rulesets for select to authenticated
  using (private.is_league_member(league_id));
create policy rulesets_insert on public.rulesets for insert to authenticated
  with check (private.is_league_staff(league_id));
create policy rulesets_update on public.rulesets for update to authenticated
  using (private.is_league_staff(league_id)) with check (private.is_league_staff(league_id));

create policy seasons_select on public.seasons for select to authenticated
  using (private.is_league_member(league_id));
create policy seasons_insert on public.seasons for insert to authenticated
  with check (private.is_league_staff(league_id));
create policy seasons_update on public.seasons for update to authenticated
  using (private.is_league_staff(league_id)) with check (private.is_league_staff(league_id));

-- teams: league staff create; the team's manager (or league staff) edits.
create policy teams_select on public.teams for select to authenticated
  using (private.is_league_member(league_id));
create policy teams_insert on public.teams for insert to authenticated
  with check (private.is_league_staff(league_id));
create policy teams_update on public.teams for update to authenticated
  using (private.is_team_manager(id))
  with check (private.is_team_manager(id) and league_id = private.league_of_team(id));

-- team_staff: the team's manager (or league staff).
create policy team_staff_select on public.team_staff for select to authenticated
  using (private.is_league_member(private.league_of_team(team_id)));
create policy team_staff_insert on public.team_staff for insert to authenticated
  with check (private.is_team_manager(team_id));
create policy team_staff_update on public.team_staff for update to authenticated
  using (private.is_team_manager(team_id)) with check (private.is_team_manager(team_id));

-- players: league staff or any manager in the league create; league staff or
-- a manager of a team the player is rostered on edit.
create policy players_select on public.players for select to authenticated
  using (private.is_league_member(league_id));
create policy players_insert on public.players for insert to authenticated
  with check (private.is_league_staff(league_id) or private.is_manager_in_league(league_id));
create policy players_update on public.players for update to authenticated
  using (private.can_edit_player(id))
  with check (private.can_edit_player(id) and league_id = private.league_of_player(id));

-- roster_entries: the team's manager (or league staff). The same-league
-- trigger (Task 1) keeps team, season and player in one league.
create policy roster_entries_select on public.roster_entries for select to authenticated
  using (private.is_league_member(private.league_of_team(team_id)));
create policy roster_entries_insert on public.roster_entries for insert to authenticated
  with check (private.is_team_manager(team_id));
create policy roster_entries_update on public.roster_entries for update to authenticated
  using (private.is_team_manager(team_id)) with check (private.is_team_manager(team_id));

-- memberships and invites: read here, written only by the Task 3
-- security-definer RPCs (INSERT/UPDATE revoked below).
create policy league_memberships_select on public.league_memberships for select to authenticated
  using (private.is_league_member(league_id));
create policy team_memberships_select on public.team_memberships for select to authenticated
  using (private.is_league_member(private.league_of_team(team_id)));
create policy invites_select on public.invites for select to authenticated
  using (private.is_league_staff(league_id)
         or (team_id is not null and private.is_team_manager(team_id)));

-- games: league staff schedule; the game's scorer updates (status changes
-- from start_game/end_game, and the RPCs' `for update` lock).
create policy games_select on public.games for select to authenticated
  using (private.is_league_member(league_id));
create policy games_insert on public.games for insert to authenticated
  with check (private.is_league_staff(league_id));
create policy games_update on public.games for update to authenticated
  using (private.can_score_game(id)) with check (private.can_score_game(id));

-- lineup_slots: the scorer edits both lineups; each team's staff edits its
-- own. The only table with a DELETE grant (pre-game corrections).
create policy lineup_slots_select on public.lineup_slots for select to authenticated
  using (private.is_league_member(private.league_of_game(game_id)));
create policy lineup_slots_insert on public.lineup_slots for insert to authenticated
  with check (private.can_edit_lineup(game_id, team_id));
create policy lineup_slots_update on public.lineup_slots for update to authenticated
  using (private.can_edit_lineup(game_id, team_id)) with check (private.can_edit_lineup(game_id, team_id));
create policy lineup_slots_delete on public.lineup_slots for delete to authenticated
  using (private.can_edit_lineup(game_id, team_id));

-- Game-scoped scoring tables that carry game_id: the game's scorer writes.
do $$
declare t text;
begin
  foreach t in array array['half_innings','game_events','plate_appearances','plays',
                           'substitutions','pitching_appearances']
  loop
    execute format(
      'create policy %I on public.%I for select to authenticated
         using (private.is_league_member(private.league_of_game(game_id)))',
      t || '_select', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated
         with check (private.can_score_game(game_id))',
      t || '_insert', t);
    execute format(
      'create policy %I on public.%I for update to authenticated
         using (private.can_score_game(game_id)) with check (private.can_score_game(game_id))',
      t || '_update', t);
  end loop;
end $$;

-- pitches: no game_id column; resolved through the event.
create policy pitches_select on public.pitches for select to authenticated
  using (private.is_league_member(private.league_of_game(private.game_of_event(event_id))));
create policy pitches_insert on public.pitches for insert to authenticated
  with check (private.can_score_game(private.game_of_event(event_id)));
create policy pitches_update on public.pitches for update to authenticated
  using (private.can_score_game(private.game_of_event(event_id)))
  with check (private.can_score_game(private.game_of_event(event_id)));

-- Play children: no game_id column; resolved through the play.
do $$
declare t text;
begin
  foreach t in array array['hit_locations','runner_advances','fielding_credits']
  loop
    execute format(
      'create policy %I on public.%I for select to authenticated
         using (private.is_league_member(private.league_of_game(private.game_of_play(play_id))))',
      t || '_select', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated
         with check (private.can_score_game(private.game_of_play(play_id)))',
      t || '_insert', t);
    execute format(
      'create policy %I on public.%I for update to authenticated
         using (private.can_score_game(private.game_of_play(play_id)))
         with check (private.can_score_game(private.game_of_play(play_id)))',
      t || '_update', t);
  end loop;
end $$;

-- profiles (policies from Task 1): same rules, with auth.uid() wrapped in a
-- scalar subquery so the planner evaluates it once per statement (initplan)
-- rather than once per row.
drop policy profiles_select on public.profiles;
drop policy profiles_update_self on public.profiles;

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.shares_league(id) or private.is_super_admin());
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- ============================================================
-- 6. Grants on the Task 1 tables.
--
-- Listed per table, not `on all tables in schema public`: that form would
-- re-grant table-level UPDATE on profiles, which Task 1 narrowed to
-- display_name so is_super_admin stays unwritable. DELETE is never granted
-- (soft delete); see 20260918000100_identity_rules_org.sql.
--
-- Memberships, invites and league_accounts INSERT are written only by the
-- Task 3 security-definer RPCs, so the client privilege is removed outright:
-- a direct write fails with 42501 before RLS is even consulted.
-- ============================================================
grant select, insert, update on public.team_staff to authenticated;
grant select, update         on public.league_accounts to authenticated;
grant select on public.league_memberships, public.team_memberships, public.invites to authenticated;

revoke insert, update on public.league_memberships, public.team_memberships, public.invites
  from authenticated, anon;
revoke insert on public.league_accounts from authenticated, anon;

-- ============================================================
-- 7. Stats views, recreated without owner_id.
--
-- Same names, same columns minus owner_id, same security_invoker and grants
-- as 20260918000500_stats_views.sql; read the header there for the shared
-- conventions (undone_at filtering, non-batting terminal results).
--
-- SECURITY: security_invoker = true is what makes the per-table RLS policies
-- above (league membership) apply to view reads. Without it a view created by
-- postgres runs with the owner's privileges and every signed-in user would
-- read every league's box scores through it.
-- ============================================================

-- ============================================================
-- Which plate appearances count toward statistics?
--
-- Defined ONCE, here, and selected from by v_batting_stats, v_pitching_stats
-- and v_linescore. It guarantees exactly three things: the plate appearance is
-- complete, its START event is not undone, and its RESULT event is either
-- absent or not undone. The result join is a LEFT join because result_event_id
-- is nullable (`on delete set null`) even where is_complete is true, and an
-- inner join would silently drop those rows.
--
-- This view exists because that predicate used to be written out three times
-- and the copies disagreed: two gated on the start event, one on the result
-- event. Undoing only the result event — "undo the last play", the commonest
-- undo in real scoring — therefore left the batting line counting a hit the
-- linescore had already dropped. One definition cannot drift from itself.
--
-- Anything reading plate appearances FOR STATISTICS must come through here.
-- Read public.plate_appearances directly only to inspect the raw scorebook.
-- ============================================================

create view public.v_scored_plate_appearances with (security_invoker = true) as
select pa.*
from public.plate_appearances pa
join public.game_events se on se.id = pa.start_event_id and se.undone_at is null
left join public.game_events re on re.id = pa.result_event_id
where pa.is_complete
  and (re.id is null or re.undone_at is null);

-- ============================================================
-- Helper: which pitcher was responsible for each play?
-- Resolved by finding the pitching appearance for the FIELDING team whose
-- entry event precedes the play and whose exit event does not.
--
-- `pitching_appearances_one_active` (unique on (game_id, team_id) where
-- exited_event_id is null) guarantees at most one open appearance per team
-- per game, so this seq window cannot match two appearances at once.
--
-- The join to half_innings below is an INNER join, so an event carrying a null
-- half_inning_id would drop out of this view and out of every pitching
-- aggregate built on it — outs_recorded, ip, r, er, era, whip — silently, with
-- no error and no row.
--
-- That used to be a tolerated failure mode. It no longer is: game_events now
-- carries
--   check (event_type in ('game_start','game_end') or half_inning_id is not null)
-- (20260918000300_event_spine.sql), so an event that could produce a play
-- cannot be written without a half inning in the first place. The silent zero
-- became an insert-time rejection, which is the only point at which anyone can
-- still fix it. The two exempt types are game-level bookends that never carry
-- a play, so the inner join loses nothing real.
--
-- An outer join was never the fix. Without a half inning there is no fielding
-- team, and without a fielding team there is no pitching appearance to match,
-- so the row would come back with a null pitcher_id and be useless to every
-- consumer.
-- ============================================================

create view public.v_play_pitcher with (security_invoker = true) as
select
  pl.id       as play_id,
  pl.game_id,
  hi.id       as half_inning_id,
  app.pitcher_id
from public.plays pl
join public.game_events e   on e.id = pl.event_id and e.undone_at is null
join public.half_innings hi on hi.id = e.half_inning_id
join public.pitching_appearances app
  on app.game_id = e.game_id
 and app.team_id = hi.fielding_team_id
-- An undone pitching change never happened. If the ENTRY event is undone the
-- appearance attributes nothing at all, so that filter is an inner-join
-- condition. If the EXIT event is undone the pitcher is still in the game, so
-- the window must stay OPEN — that filter therefore belongs in the LEFT JOIN
-- condition, never in the WHERE clause, where it would turn the outer join
-- inner and drop every pitcher who has not yet left.
join public.game_events ent
  on ent.id = app.entered_event_id and ent.undone_at is null
left join public.game_events ex
  on ex.id = app.exited_event_id and ex.undone_at is null
where ent.seq <= e.seq
  and (ex.seq is null or ex.seq > e.seq);

-- ============================================================
-- Batting
--
-- RATE COLUMNS ARE PER GAME AND ARE NOT SUMMABLE. avg, obp, slg and ops are
-- computed from this game's counts alone. A season line means summing the
-- COMPONENT COUNTS — h, ab, bb, hbp, sf, singles, doubles, triples, hr — and
-- recomputing the ratios from those totals. Averaging the per-game averages
-- weights a one-at-bat game the same as a five-at-bat game and yields a
-- plausible-looking wrong number, which is the worst kind.
-- ============================================================

create view public.v_batting_stats with (security_invoker = true) as
with counted as (
  select
    pa.game_id,
    pa.batter_id as player_id,
    -- 'inning_ended' means the batter never completed his turn at bat: the
    -- third out was made on the bases. No plate appearance is charged.
    count(*) filter (where pa.result is distinct from 'inning_ended')         as pa,
    -- 'strikeout_dropped_third' is deliberately absent from this exclusion
    -- list: reaching on a dropped third strike is still an at bat.
    count(*) filter (where pa.result not in
      ('walk','intentional_walk','hbp','sac_fly','sac_bunt','catcher_interference',
       'inning_ended'))                                                       as ab,
    -- Hits. 'strikeout_dropped_third' is NOT here: the batter reached, but on
    -- the catcher's miss, not on a hit. Keeping it out is also what makes the
    -- OBP formula below correct, since reaching this way is not an on-base
    -- event under official scoring.
    count(*) filter (where pa.result in ('single','double','triple','home_run')) as h,
    count(*) filter (where pa.result = 'single')      as singles,
    count(*) filter (where pa.result = 'double')      as doubles,
    count(*) filter (where pa.result = 'triple')      as triples,
    count(*) filter (where pa.result = 'home_run')    as hr,
    count(*) filter (where pa.result in ('walk','intentional_walk')) as bb,
    count(*) filter (where pa.result = 'hbp')         as hbp,
    count(*) filter (where pa.result in
      ('strikeout_swinging','strikeout_looking','strikeout_dropped_third'))    as k,
    count(*) filter (where pa.result = 'sac_fly')     as sf,
    coalesce(sum(pa.rbi), 0)                          as rbi
  from public.v_scored_plate_appearances pa
  group by pa.game_id, pa.batter_id
)
select
  c.*,
  round(c.h::numeric / nullif(c.ab, 0), 3) as avg,
  round((c.h + c.bb + c.hbp)::numeric / nullif(c.ab + c.bb + c.hbp + c.sf, 0), 3) as obp,
  round((c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0), 3) as slg,
  -- OPS = OBP + SLG, but SLG is undefined with zero at bats and NULL + x is
  -- NULL. A youth batter who walks four times has 0 AB and a real .1000 OBP,
  -- and the unguarded sum rendered his OPS blank on the app's main screen —
  -- the one number a parent looks at, missing, for a perfect night.
  -- With no at bats the slugging term contributes nothing, which is 0, not
  -- "unknown": coalesce it and OPS correctly equals OBP.
  -- The outer CASE keeps OPS genuinely NULL only when OBP itself is undefined
  -- (no at bats, no walks, no HBP, no sac flies — nothing to rate at all),
  -- rather than reporting a spurious .000.
  case
    when (c.ab + c.bb + c.hbp + c.sf) = 0 then null
    else round(
      (c.h + c.bb + c.hbp)::numeric / (c.ab + c.bb + c.hbp + c.sf)
      + coalesce(
          (c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0),
          0), 3)
  end as ops
from counted c;

-- ============================================================
-- Pitching
--
-- RATE COLUMNS ARE PER GAME AND ARE NOT SUMMABLE. era and whip describe this
-- game only. A season ERA is sum(er) * 27 / sum(outs_recorded); a season WHIP
-- is (sum(bb) + sum(h)) / (sum(outs_recorded) / 3.0). Never the average of the
-- per-game figures — one shutout inning would count as much as a nine-inning
-- start.
--
-- NOTE ON EARNED RUNS: official rule 9.16 requires reconstructing the inning as
-- it would have gone without errors. This view does not do that. What it
-- actually implements, exactly:
--
--   A run is UNEARNED if and only if the PLAY ON WHICH THE RUNNER SCORED was
--   itself of play_type 'error', or carried a fielding_credit of credit_type
--   'error'. Nothing else is inspected.
--
-- That is right for the common case and leaves three known gaps, all of which
-- over-count earned runs. They are deviations from official scoring, not bugs
-- to be patched locally:
--
--   1. HOW THE RUNNER REACHED IS NOT CONSIDERED. A runner who reached base on an
--      error and later scores on a clean hit is charged as EARNED. Fixing this
--      needs per-runner responsibility tracking from the moment he reached.
--   2. AN ERROR THAT MERELY EXTENDS AN INNING is invisible here. Runs scored
--      after a third out that should have been made are charged as earned.
--      Fixing this needs the full rule-9.16 inning reconstruction.
--   3. INHERITED RUNNERS ARE CHARGED TO THE WRONG PITCHER. `r` and `er` resolve
--      through v_play_pitcher, which answers "who was pitching on the play the
--      run scored on". A reliever is therefore charged with every runner he
--      inherited, and the pitcher who put them on base is charged with none.
--      Official scoring charges the runner to the pitcher responsible for him
--      reaching. Fixing this needs the same per-runner responsibility tracking
--      as gap 1.
--
-- Revisit as one piece of work, not three. Until then, box scores from this view
-- will disagree with an official scorer in exactly these situations.
--
-- TWO PITCHER IDENTITIES FEED THIS VIEW. READ THIS BEFORE CHANGING ANY COLUMN.
--
--   Resolved through plate_appearances.pitcher_id — who the SCOREBOOK records
--   as facing this batter:
--       bf, h, bb, k, pitches
--   Resolved through v_play_pitcher, i.e. pitching_appearances — who was on the
--   mound when this PLAY happened:
--       outs_recorded, ip, r, er, era, whip
--
-- Nothing in the schema forces the two to agree, and they legitimately DISAGREE
-- whenever a pitching change happens MID-PLATE-APPEARANCE: the PA is filed
-- under one pitcher while the play that ends it is attributed to another. Both
-- answers are correct — they are answers to different questions — so this view
-- deliberately does NOT collapse them onto one identity. Deciding which one
-- "wins" is a scoring-semantics decision, not a refactor.
--
-- What it DOES guarantee is that the disagreement never eats a row. The key set
-- below is the UNION of every (game_id, pitcher_id) that appears in
-- ANY of the four CTEs, and each CTE is left-joined onto it. So:
--   * a reliever with outs but no completed PA gets a row (bf/h/bb/k = 0),
--     where the old `from batters b left join outs o` produced NO ROW AT ALL;
--   * a pitcher with a PA but no outs gets a row with outs_recorded = 0;
--   * absent contributions read as 0, never NULL and never a missing row.
-- Only era and whip stay NULL, and only where they are mathematically
-- undefined (zero outs recorded), which is the honest answer there.
--
-- Every join below keys on (game_id, pitcher_id). That is a complete key: a
-- game belongs to exactly one league (games.league_id), so no wider tenant
-- column needs carrying, under RLS, service_role or a cross-league reporting
-- job alike. (Before 20261023000200 the joins also keyed on owner_id, which no
-- longer exists.)
-- ============================================================

create view public.v_pitching_stats with (security_invoker = true) as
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
    select (pl.play_type = 'error'
            or exists (select 1 from public.fielding_credits fc
                        where fc.play_id = pl.id and fc.credit_type = 'error')) as unearned
  ) ra_flag(unearned)
  where ra.to_base = 4 and not ra.is_out
  group by vpp.game_id, vpp.pitcher_id
),
batters as (
  select
    pa.game_id, pa.pitcher_id,
    -- Same reasoning as the batter's PA count: a turn at bat abandoned when the
    -- third out was made on the bases is not a batter faced.
    count(*) filter (where pa.result is distinct from 'inning_ended')          as bf,
    count(*) filter (where pa.result in ('single','double','triple','home_run')) as h,
    count(*) filter (where pa.result in ('walk','intentional_walk'))           as bb,
    -- The pitcher is credited with the strikeout even when a dropped third
    -- strike lets the batter reach first.
    count(*) filter (where pa.result in
      ('strikeout_swinging','strikeout_looking','strikeout_dropped_third'))    as k
  from public.v_scored_plate_appearances pa
  group by pa.game_id, pa.pitcher_id
),
pitch_counts as (
  select pa.game_id, pa.pitcher_id, count(p.id) as pitches
  from public.pitches p
  join public.plate_appearances pa on pa.id = p.plate_appearance_id
  join public.game_events e on e.id = p.event_id and e.undone_at is null
  group by pa.game_id, pa.pitcher_id
),
-- Every pitcher with ANY contribution to this game, from either identity.
-- UNION (not UNION ALL) — the same tuple appears in several CTEs by design.
keys as (
  select game_id, pitcher_id from outs
  union
  select game_id, pitcher_id from runs
  union
  select game_id, pitcher_id from batters
  union
  select game_id, pitcher_id from pitch_counts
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
        / nullif(coalesce(o.outs_recorded, 0) / 3.0, 0), 2) as whip
from keys k
left join outs         o  on o.game_id     = k.game_id
                         and o.pitcher_id  = k.pitcher_id
left join runs         r  on r.game_id     = k.game_id
                         and r.pitcher_id  = k.pitcher_id
left join batters      b  on b.game_id     = k.game_id
                         and b.pitcher_id  = k.pitcher_id
left join pitch_counts pc on pc.game_id    = k.game_id
                         and pc.pitcher_id = k.pitcher_id;

-- ============================================================
-- Fielding
--
-- RATE COLUMN IS PER GAME AND IS NOT SUMMABLE. fielding_pct describes this game
-- only. A season figure is sum(po + a) / sum(po + a + e), never the average of
-- the per-game percentages.
-- ============================================================

create view public.v_fielding_stats with (security_invoker = true) as
select
  pl.game_id,
  fc.player_id,
  fc.position,
  count(*) filter (where fc.credit_type = 'putout') as po,
  count(*) filter (where fc.credit_type = 'assist') as a,
  count(*) filter (where fc.credit_type = 'error')  as e,
  round(
    (count(*) filter (where fc.credit_type in ('putout','assist')))::numeric
    / nullif(count(*), 0), 3) as fielding_pct
from public.fielding_credits fc
join public.plays pl      on pl.id = fc.play_id
join public.game_events ev on ev.id = pl.event_id and ev.undone_at is null
group by pl.game_id, fc.player_id, fc.position;

-- ============================================================
-- Linescore
-- ============================================================

-- Each metric is computed in its own lateral. A single flat join would fan out:
-- one play with two runner_advances would duplicate the plate_appearance row
-- and double-count hits.
create view public.v_linescore with (security_invoker = true) as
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
  join public.plays pl            on pl.event_id = e.id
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
  join public.plays pl           on pl.event_id = e.id
  join public.fielding_credits fc on fc.play_id = pl.id
  where e.half_inning_id = hi.id and e.undone_at is null
    and fc.credit_type = 'error'
) er on true;

-- ============================================================
-- Pitcher workload — a compliance artifact, not a vanity stat.
-- Most youth leagues mandate pitch limits and required rest days.
-- pitching_appearances stores only the FACT of entering and leaving; the pitch
-- count and the rest ladder are derived here, against the ruleset frozen onto
-- the game.
--
-- ONE ROW PER GAME-DAY AND PITCHER — NOT PER OUTING. This is deliberate and it
-- is the whole point of the view. Youth rest rules key off the pitcher's DAILY
-- pitch total: throw 66 pitches and you sit four days, whether that was one
-- outing or three. The grain therefore has to match the rule being enforced.
--
-- The previous version emitted one row per pitching_appearances row while
-- computing pitches per GAME, so a pitcher who started, came out, and re-entered
-- produced TWO rows each showing the FULL game total — and sum(pitches_thrown)
-- read exactly double. For a compliance artifact, an over-count is not a
-- harmless rounding error: it is an accusation of a violation that never
-- happened, and an under-count on the same mechanism would be worse.
--
-- If per-outing detail is ever wanted (how long was his second stint?), that is
-- a SEPARATE view over pitching_appearances with pitches attributed by event
-- seq window. Do not reintroduce it here by widening the grain — nothing that
-- enforces a daily limit can be allowed to see a pitcher twice in a day.
--
-- game_date falls back to created_at when scheduled_at is null. games.scheduled_at
-- is nullable (a pickup game scored on the spot has no schedule), and taking it
-- straight made game_date AND eligible_to_pitch_on both NULL — so a pitcher who
-- had just thrown 80 pitches showed no eligibility date at all, and the one
-- check this view exists to support silently evaporated for exactly the casual
-- games most likely to skip it.
-- ============================================================

create view public.v_pitcher_workload with (security_invoker = true) as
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
  coalesce(g.scheduled_at::date, g.created_at::date)   as game_date,
  coalesce(pc.pitches, 0)                  as pitches_thrown,
  coalesce(rest.rest_days, 0)              as rest_days_required,
  (coalesce(g.scheduled_at::date, g.created_at::date)
     + coalesce(rest.rest_days, 0))        as eligible_to_pitch_on
from appearances app
join public.games g on g.id = app.game_id
left join lateral (
  select count(p.id) as pitches
  from public.pitches p
  join public.plate_appearances pa on pa.id = p.plate_appearance_id
  join public.game_events e on e.id = p.event_id and e.undone_at is null
  where pa.game_id = app.game_id and pa.pitcher_id = app.pitcher_id
) pc on true
left join lateral (
  select max((rule->>'rest_days')::int) as rest_days
  -- games.ruleset_snapshot is `jsonb not null` with no shape constraint, so
  -- pitch_count_rest_rules can legally be an object, a string or a number.
  -- jsonb_array_elements throws on anything but an array, and because this is a
  -- view that error would take down EVERY row of v_pitcher_workload — not just
  -- the game with the malformed snapshot. Type-check first and fall back to an
  -- empty ladder, so one bad snapshot costs that game its rest days and nothing
  -- more.
  from jsonb_array_elements(
         case when jsonb_typeof(g.ruleset_snapshot->'pitch_count_rest_rules') = 'array'
              then g.ruleset_snapshot->'pitch_count_rest_rules'
              else '[]'::jsonb
         end) rule
  where (rule->>'min_pitches')::int <= coalesce(pc.pitches, 0)
) rest on true;

-- Views need their own select grant; they are not covered by the table grants.
grant select on public.v_scored_plate_appearances, public.v_play_pitcher,
                public.v_batting_stats, public.v_pitching_stats,
                public.v_fielding_stats, public.v_linescore, public.v_pitcher_workload
  to authenticated;

-- ============================================================
-- 8. Scoring functions that wrote owner_id, recreated without it.
--
-- Each is the LATEST prior definition (20261016000100..0400; substitute from
-- 20261016000400_final_fixes.sql), byte for byte except that owner_id is gone
-- from the column list and its auth.uid() from the values. game_events keeps
-- created_by = auth.uid() for audit. CREATE OR REPLACE keeps each function's
-- ACL (EXECUTE for authenticated, revoked from public and anon), so no grants
-- are repeated.
--
-- Still SECURITY INVOKER: the policies in section 5 decide who may write, so
-- these functions score a game only for a caller private.can_score_game
-- allows. Functions that never referenced owner_id (undo_last, end_game,
-- get_game_state and the read-only helpers) are untouched.
-- ============================================================

create or replace function public._new_event(p_game_id uuid, p_event_type text, p_half_inning_id uuid)
returns uuid language plpgsql set search_path = public, pg_temp as $$
declare
  v_id uuid;
begin
  insert into public.game_events (game_id, seq, event_type, half_inning_id, created_by)
  values (p_game_id, public._next_seq(p_game_id), p_event_type, p_half_inning_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public._ensure_pa(p_game_id uuid)
returns public.plate_appearances language plpgsql set search_path = public, pg_temp as $$
declare
  v_half    public.half_innings;
  v_pa      public.plate_appearances;
  v_batter  record;
  v_pitcher uuid;
  v_event   uuid;
begin
  v_pa := public._open_pa(p_game_id);
  if v_pa.id is not null then
    return v_pa;
  end if;

  v_half := public._current_half(p_game_id);
  select * into v_batter from public._current_batter(p_game_id);
  select pitcher_id into v_pitcher from public.pitching_appearances
   where game_id = p_game_id and team_id = v_half.fielding_team_id and exited_event_id is null;
  if v_pitcher is null or v_batter.player_id is null then
    raise exception 'game % has no pitcher or batter available', p_game_id using errcode = '55000';
  end if;

  v_event := public._new_event(p_game_id, 'pa_start', v_half.id);
  insert into public.plate_appearances
    (game_id, half_inning_id, start_event_id, batter_id, pitcher_id, batting_order, pa_number_in_game)
  values (p_game_id, v_half.id, v_event, v_batter.player_id, v_pitcher, v_batter.batting_order,
          (select coalesce(max(pa_number_in_game), 0) + 1 from public.plate_appearances where game_id = p_game_id))
  returning * into v_pa;
  return v_pa;
end;
$$;

create or replace function public._record_forced_walk(p_game_id uuid, p_pa_id uuid, p_result text)
returns uuid language plpgsql set search_path = public, pg_temp as $$
declare
  v_pa     public.plate_appearances;
  v_bases  uuid[];
  v_event  uuid;
  v_play   uuid;
  v_reason text;
  v_runs   int;
begin
  if p_result not in ('walk', 'intentional_walk', 'hbp') then
    raise exception 'not a free-base result: %', p_result using errcode = '22023';
  end if;

  v_pa := public._open_pa(p_game_id);
  if v_pa.id is distinct from p_pa_id then
    raise exception 'no open plate appearance %', p_pa_id using errcode = '55000';
  end if;

  v_bases  := public._runners(p_game_id);
  v_reason := case when p_result = 'hbp' then 'forced' else 'walk' end;
  v_runs   := (v_bases[1] is not null and v_bases[2] is not null and v_bases[3] is not null)::int;

  v_event := public._new_event(p_game_id, 'pa_end', v_pa.half_inning_id);

  insert into public.plays (game_id, event_id, plate_appearance_id, play_type, runs_scored)
  values (p_game_id, v_event, p_pa_id,
          case when p_result = 'hbp' then 'hit_by_pitch' else 'walk' end, v_runs)
  returning id into v_play;

  insert into public.runner_advances (play_id, runner_id, from_base, to_base, advance_reason)
  values (v_play, v_pa.batter_id, 0, 1, v_reason);
  if v_bases[1] is not null then
    insert into public.runner_advances (play_id, runner_id, from_base, to_base, advance_reason)
    values (v_play, v_bases[1], 1, 2, v_reason);
    if v_bases[2] is not null then
      insert into public.runner_advances (play_id, runner_id, from_base, to_base, advance_reason)
      values (v_play, v_bases[2], 2, 3, v_reason);
      if v_bases[3] is not null then
        insert into public.runner_advances (play_id, runner_id, from_base, to_base, advance_reason)
        values (v_play, v_bases[3], 3, 4, v_reason);
      end if;
    end if;
  end if;

  perform public._close_pa(p_pa_id, p_result, v_event, v_runs);
  return v_event;
end;
$$;

create or replace function public._advance_half_if_three_outs(p_game_id uuid)
returns boolean language plpgsql set search_path = public, pg_temp as $$
declare
  v_half   public.half_innings;
  v_inning smallint;
  v_next   text;
begin
  v_half := public._current_half(p_game_id);
  if v_half.id is null or public._outs(v_half.id) < 3 then
    return false;
  end if;

  perform public._new_event(p_game_id, 'inning_end', v_half.id);

  v_inning := case when v_half.half = 'top' then v_half.inning_number else v_half.inning_number + 1 end;
  v_next   := case when v_half.half = 'top' then 'bottom' else 'top' end;

  if not exists (select 1 from public.half_innings
                  where game_id = p_game_id and inning_number = v_inning and half = v_next) then
    insert into public.half_innings (game_id, inning_number, half, batting_team_id, fielding_team_id)
    values (p_game_id, v_inning, v_next, v_half.fielding_team_id, v_half.batting_team_id);
  end if;
  return true;
end;
$$;

create or replace function public.start_game(p_game_id uuid)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game   public.games;
  v_event  uuid;
  v_team   uuid;
  v_pitcher uuid;
begin
  -- The row lock serialises concurrent scorers of one game, so two devices
  -- cannot both start it, or both be handed the same seq.
  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  if v_game.status <> 'scheduled' then
    raise exception 'game % is % and cannot be started', p_game_id, v_game.status using errcode = '55000';
  end if;

  -- Check every starting pitcher before writing anything.
  foreach v_team in array array[v_game.home_team_id, v_game.away_team_id] loop
    if not exists (select 1 from public.lineup_slots
                    where game_id = p_game_id and team_id = v_team and fielding_position = 'P') then
      raise exception 'team % has no pitcher in the lineup', v_team using errcode = '22023';
    end if;
  end loop;

  v_event := public._new_event(p_game_id, 'game_start', null);

  -- Top of the 1st: the away team bats, the home team fields.
  insert into public.half_innings (game_id, inning_number, half, batting_team_id, fielding_team_id)
  values (p_game_id, 1, 'top', v_game.away_team_id, v_game.home_team_id);

  foreach v_team in array array[v_game.home_team_id, v_game.away_team_id] loop
    select player_id into v_pitcher from public.lineup_slots
     where game_id = p_game_id and team_id = v_team and fielding_position = 'P'
     order by batting_order limit 1;
    insert into public.pitching_appearances (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values (p_game_id, v_team, v_pitcher, v_event, 1);
  end loop;

  update public.games set status = 'in_progress' where id = p_game_id;

  return public.get_game_state(p_game_id);
end;
$$;

create or replace function public.record_pitch(
  p_game_id uuid,
  p_outcome text,
  p_zone_x  numeric default null,
  p_zone_y  numeric default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game     public.games;
  v_half     public.half_innings;
  v_pa       public.plate_appearances;
  v_count    record;
  v_pitch_no int;
  v_pa_event uuid;
  v_event    uuid;
  v_result   text;
begin
  if p_outcome is null or p_outcome not in ('ball','called_strike','swinging_strike','foul','foul_tip') then
    raise exception 'unknown pitch outcome: %', p_outcome using errcode = '22023';
  end if;

  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and is not being scored', p_game_id, v_game.status using errcode = '55000';
  end if;

  v_half := public._current_half(p_game_id);
  v_pa   := public._ensure_pa(p_game_id);

  select * into v_count from public._pa_count(v_pa.id);
  -- Numbered past undone pitches too: unique (plate_appearance_id, pitch_number).
  select coalesce(max(pitch_number), 0) + 1 into v_pitch_no from public.pitches where plate_appearance_id = v_pa.id;

  v_event := public._new_event(p_game_id, 'pitch', v_half.id);
  insert into public.pitches
    (event_id, plate_appearance_id, pitch_number, outcome, zone_x, zone_y, balls_before, strikes_before)
  values (v_event, v_pa.id, v_pitch_no, p_outcome, p_zone_x, p_zone_y, v_count.balls, v_count.strikes);

  if p_outcome = 'ball' and v_count.balls = 3 then
    perform public._record_forced_walk(p_game_id, v_pa.id, 'walk');
  elsif p_outcome in ('called_strike','swinging_strike','foul_tip') and v_count.strikes = 2 then
    v_result := case when p_outcome = 'called_strike' then 'strikeout_looking' else 'strikeout_swinging' end;
    -- A strikeout is an out, so it needs a plays row: v_pitching_stats sums
    -- plays.outs_recorded for innings pitched.
    v_pa_event := public._new_event(p_game_id, 'pa_end', v_half.id);
    insert into public.plays (game_id, event_id, plate_appearance_id, play_type, outs_recorded)
    values (p_game_id, v_pa_event, v_pa.id, 'out', 1);
    perform public._close_pa(v_pa.id, v_result, v_pa_event, 0);
    perform public._advance_half_if_three_outs(p_game_id);
  end if;

  return public.get_game_state(p_game_id);
end;
$$;

create or replace function public.record_ball_in_play(
  p_game_id          uuid,
  p_result           text,
  p_batted_ball_type text,
  p_zone_x           numeric,
  p_zone_y           numeric,
  p_landing_x        numeric,
  p_landing_y        numeric,
  p_advances         jsonb,
  p_rbi              int default 0)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game       public.games;
  v_half       public.half_innings;
  v_pa         public.plate_appearances;
  v_play_type  text;
  v_count      record;
  v_pitch_no   int;
  v_bases      uuid[];
  v_after      uuid[];
  v_seen       uuid[] := array[]::uuid[];
  v_adv        record;
  v_outs_before int;
  v_outs       int := 0;
  v_runs       int := 0;
  v_batter_rows int := 0;
  v_play       uuid;
  v_pitch_event uuid;
  v_pa_event   uuid;
begin
  if p_result is null or p_result not in
       ('single','double','triple','home_run','groundout','flyout','lineout','popout',
        'sac_fly','sac_bunt','fielders_choice','reached_on_error','double_play','triple_play') then
    raise exception 'unknown result: %', p_result using errcode = '22023';
  end if;
  if p_batted_ball_type is not null and p_batted_ball_type not in ('ground','line','fly','popup','bunt') then
    raise exception 'unknown batted ball type: %', p_batted_ball_type using errcode = '22023';
  end if;
  if p_rbi is null or p_rbi not between 0 and 4 then
    raise exception 'rbi must be between 0 and 4' using errcode = '22023';
  end if;
  if p_advances is null or jsonb_typeof(p_advances) <> 'array' then
    raise exception 'p_advances must be a JSON array' using errcode = '22023';
  end if;

  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and is not being scored', p_game_id, v_game.status using errcode = '55000';
  end if;

  v_play_type := case
    when p_result in ('single','double','triple','home_run') then 'hit'
    when p_result = 'fielders_choice' then 'fielders_choice'
    when p_result = 'reached_on_error' then 'error'
    else 'out' end;

  -- Opening the plate appearance writes rows, so it comes after every check
  -- that depends only on the arguments. The advances are validated against the
  -- batter and the bases below, still before anything else is written; a
  -- refusal rolls the whole call back, including a plate appearance opened here.
  v_half := public._current_half(p_game_id);
  v_pa   := public._ensure_pa(p_game_id);

  v_bases       := public._runners(p_game_id);
  v_after       := v_bases;
  v_outs_before := public._outs(v_half.id);

  -- Pass 1: check each row on its own and lift every moving runner off the
  -- bases, so a runner may take the base another runner is leaving.
  for v_adv in
    select a.*
      from jsonb_to_recordset(p_advances)
             as a(runner_id uuid, from_base smallint, to_base smallint, is_out boolean, advance_reason text)
  loop
    if v_adv.runner_id is null or v_adv.from_base is null or v_adv.from_base not between 0 and 3 then
      raise exception 'each advance needs a runner_id and a from_base of 0 to 3' using errcode = '22023';
    end if;
    if v_adv.runner_id = any (v_seen) then
      raise exception 'runner % appears more than once', v_adv.runner_id using errcode = '22023';
    end if;
    v_seen := v_seen || v_adv.runner_id;
    if v_adv.advance_reason is null or v_adv.advance_reason not in
         ('hit','walk','steal','error','wild_pitch','passed_ball','fielders_choice','forced','balk',
          'tag_up','defensive_indifference') then
      raise exception 'unknown advance_reason: %', v_adv.advance_reason using errcode = '22023';
    end if;

    if coalesce(v_adv.is_out, false) then
      v_outs := v_outs + 1;
    else
      if v_adv.to_base is null or v_adv.to_base not between 1 and 4 then
        raise exception 'a runner who is not out needs a to_base of 1 to 4' using errcode = '22023';
      end if;
      if v_adv.to_base < v_adv.from_base then
        raise exception 'runner % cannot move backwards from base % to %',
          v_adv.runner_id, v_adv.from_base, v_adv.to_base using errcode = '22023';
      end if;
      if v_adv.to_base = 4 then
        v_runs := v_runs + 1;
      end if;
    end if;

    if v_adv.from_base = 0 then
      if v_adv.runner_id <> v_pa.batter_id then
        raise exception 'the from_base 0 row must be the batter at the plate' using errcode = '22023';
      end if;
      v_batter_rows := v_batter_rows + 1;
    else
      if v_bases[v_adv.from_base] is distinct from v_adv.runner_id then
        raise exception 'runner % is not on base %', v_adv.runner_id, v_adv.from_base using errcode = '22023';
      end if;
      v_after[v_adv.from_base] := null;
    end if;
  end loop;

  if v_batter_rows <> 1 then
    raise exception 'p_advances needs exactly one row for the batter (from_base 0)' using errcode = '22023';
  end if;
  if v_outs_before + v_outs > 3 then
    raise exception 'this play would make % outs in the half inning', v_outs_before + v_outs using errcode = '22023';
  end if;

  -- Pass 2: put the safe runners on their new bases; nobody may share one.
  for v_adv in
    select a.*
      from jsonb_to_recordset(p_advances)
             as a(runner_id uuid, from_base smallint, to_base smallint, is_out boolean, advance_reason text)
     where not coalesce(a.is_out, false) and a.to_base between 1 and 3
  loop
    if v_after[v_adv.to_base] is not null then
      raise exception 'two runners cannot be on base %', v_adv.to_base using errcode = '22023';
    end if;
    v_after[v_adv.to_base] := v_adv.runner_id;
  end loop;

  -- Everything checks out: write.
  select * into v_count from public._pa_count(v_pa.id);
  select coalesce(max(pitch_number), 0) + 1 into v_pitch_no from public.pitches where plate_appearance_id = v_pa.id;

  v_pitch_event := public._new_event(p_game_id, 'ball_in_play', v_half.id);
  insert into public.pitches
    (event_id, plate_appearance_id, pitch_number, outcome, zone_x, zone_y, balls_before, strikes_before)
  values (v_pitch_event, v_pa.id, v_pitch_no, 'in_play',
          p_zone_x, p_zone_y,  -- as given: outside 0..1 means off the plate, same as record_pitch
          v_count.balls, v_count.strikes);

  v_pa_event := public._new_event(p_game_id, 'pa_end', v_half.id);
  insert into public.plays
    (game_id, event_id, plate_appearance_id, play_type, batted_ball_type, outs_recorded, runs_scored)
  values (p_game_id, v_pa_event, v_pa.id, v_play_type, p_batted_ball_type, v_outs, v_runs)
  returning id into v_play;

  -- A hit location needs all three of where it landed and how it travelled.
  -- Landing coordinates off the field are clamped to the edge, never refused: a scorer
  -- tapping just outside the drawn diamond should still get the play recorded.
  if p_landing_x is not null and p_landing_y is not null and p_batted_ball_type is not null then
    insert into public.hit_locations (play_id, landing_x, landing_y, trajectory)
    values (v_play, greatest(0, least(1, p_landing_x)), greatest(0, least(1, p_landing_y)),
            p_batted_ball_type);
  end if;

  v_outs := 0;
  for v_adv in
    select (e.elem->>'runner_id')::uuid                      as runner_id,
           (e.elem->>'from_base')::smallint                  as from_base,
           (e.elem->>'to_base')::smallint                    as to_base,
           coalesce((e.elem->>'is_out')::boolean, false)     as is_out,
           e.elem->>'advance_reason'                         as advance_reason
      from jsonb_array_elements(p_advances) with ordinality as e(elem, ord)
     order by e.ord
  loop
    if coalesce(v_adv.is_out, false) then
      v_outs := v_outs + 1;
      insert into public.runner_advances
        (play_id, runner_id, from_base, to_base, is_out, out_number, advance_reason)
      values (v_play, v_adv.runner_id, v_adv.from_base, null, true,
              v_outs_before + v_outs, v_adv.advance_reason);
    else
      insert into public.runner_advances
        (play_id, runner_id, from_base, to_base, is_out, advance_reason)
      values (v_play, v_adv.runner_id, v_adv.from_base, v_adv.to_base, false, v_adv.advance_reason);
    end if;
  end loop;

  perform public._close_pa(v_pa.id, p_result, v_pa_event, p_rbi);
  perform public._advance_half_if_three_outs(p_game_id);

  return public.get_game_state(p_game_id);
end;
$$;

create or replace function public.record_free_base(
  p_game_id uuid,
  p_kind    text,
  p_zone_x  numeric default null,
  p_zone_y  numeric default null)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_game     public.games;
  v_half     public.half_innings;
  v_pa       public.plate_appearances;
  v_count    record;
  v_pitch_no int;
  v_event    uuid;
begin
  if p_kind is null or p_kind not in ('intentional_walk', 'hbp') then
    raise exception 'unknown free base kind: %', p_kind using errcode = '22023';
  end if;

  select * into v_game from public.games where id = p_game_id and deleted_at is null for update;
  if not found then
    raise exception 'game % not found', p_game_id using errcode = 'P0002';
  end if;
  if v_game.status <> 'in_progress' then
    raise exception 'game % is % and is not being scored', p_game_id, v_game.status using errcode = '55000';
  end if;

  v_half := public._current_half(p_game_id);
  v_pa   := public._ensure_pa(p_game_id);

  if p_kind = 'hbp' then
    select * into v_count from public._pa_count(v_pa.id);
    select coalesce(max(pitch_number), 0) + 1 into v_pitch_no from public.pitches where plate_appearance_id = v_pa.id;
    v_event := public._new_event(p_game_id, 'pitch', v_half.id);
    insert into public.pitches
      (event_id, plate_appearance_id, pitch_number, outcome, zone_x, zone_y, balls_before, strikes_before)
    values (v_event, v_pa.id, v_pitch_no, 'hit_by_pitch', p_zone_x, p_zone_y,
            v_count.balls, v_count.strikes);
  end if;

  perform public._record_forced_walk(p_game_id, v_pa.id, p_kind);

  return public.get_game_state(p_game_id);
end;
$$;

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
    (event_id, game_id, team_id, player_out_id, player_in_id, batting_order, new_position, sub_type)
  values (v_event, p_game_id, p_team_id, p_player_out, p_player_in, v_order, p_new_position, p_sub_type);

  v_pa := public._open_pa(p_game_id);

  if p_sub_type = 'pitching_change' then
    update public.pitching_appearances set exited_event_id = v_event where id = v_app.id;
    insert into public.pitching_appearances
      (game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
    values (p_game_id, p_team_id, p_player_in, v_event, v_half.inning_number);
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
-- FINAL SWEEP (same as 20260918000500_stats_views.sql): no client role may
-- TRUNCATE or MAINTAIN any table or view, including the views recreated above.
-- ============================================================
revoke truncate, maintain on all tables in schema public from authenticated, anon;
