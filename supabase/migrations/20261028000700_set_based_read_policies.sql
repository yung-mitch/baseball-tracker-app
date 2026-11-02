-- ============================================================
-- Phase 8: set-based read policies (D-80).
--
-- Every league-scoped SELECT policy called private.is_league_member once per
-- row. Since 20261028000400 that goes through private.effective_league_role
-- (direct role folded with the organization role), about 0.4 ms a call, and
-- the stats views scan the event tables many times over: with the Phase 8
-- seed, v_season_pitching made 83,000 calls and took 40 s for a
-- commissioner, past PostgREST's statement timeout.
--
-- The policies now test membership against a set computed once per query:
--   private.member_league_ids()  the leagues the caller is a member of, by
--                                exactly the rules of is_league_member;
--   private.member_game_ids()    the games of those leagues.
-- `x in (select f())` is an uncorrelated subquery, so Postgres runs it once
-- and hashes the result. is_league_member stays for the RPCs and write
-- policies, which check one league at a time.
--
-- Same answers as before: pgTAP 40 compares member_league_ids() with
-- is_league_member for every user, and the persona tests (06, 36, 38) still
-- pass unchanged.
-- ============================================================

-- The leagues the caller is a member of: private.is_league_member(l) is true
-- exactly for these. A league role (direct, or through an organization that
-- is not soft-deleted, as private.effective_league_role), a team membership
-- in the league, or super admin (every league).
create function private.member_league_ids()
returns setof uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select m.league_id from public.league_memberships m
   where m.user_id = auth.uid()
  union
  select l.id from public.leagues l
    join public.organizations o on o.id = l.organization_id and o.deleted_at is null
    join public.organization_memberships om
      on om.organization_id = l.organization_id and om.user_id = auth.uid()
  union
  select t.league_id from public.team_memberships m
    join public.teams t on t.id = m.team_id
   where m.user_id = auth.uid()
  union
  select l.id from public.leagues l where private.is_super_admin();
$$;

-- The games of the caller's leagues.
create function private.member_game_ids()
returns setof uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select g.id from public.games g
   where g.league_id in (select private.member_league_ids());
$$;

revoke all on function private.member_league_ids(), private.member_game_ids() from public, anon;
grant execute on function private.member_league_ids(), private.member_game_ids() to authenticated;

-- ---- League-scoped tables ----------------------------------------------------

alter policy leagues_select on public.leagues
  using (id in (select private.member_league_ids()));
alter policy league_memberships_select on public.league_memberships
  using (league_id in (select private.member_league_ids()));
alter policy rulesets_select on public.rulesets
  using (league_id in (select private.member_league_ids()));
alter policy seasons_select on public.seasons
  using (league_id in (select private.member_league_ids()));
alter policy teams_select on public.teams
  using (league_id in (select private.member_league_ids()));
alter policy players_select on public.players
  using (league_id in (select private.member_league_ids()));
alter policy games_select on public.games
  using (league_id in (select private.member_league_ids()));

-- ---- Team-scoped tables ------------------------------------------------------

alter policy roster_entries_select on public.roster_entries
  using (private.league_of_team(team_id) in (select private.member_league_ids()));
alter policy team_memberships_select on public.team_memberships
  using (private.league_of_team(team_id) in (select private.member_league_ids()));
alter policy team_staff_select on public.team_staff
  using (private.league_of_team(team_id) in (select private.member_league_ids()));

-- ---- Game-scoped tables ------------------------------------------------------

alter policy game_events_select on public.game_events
  using (game_id in (select private.member_game_ids()));
alter policy half_innings_select on public.half_innings
  using (game_id in (select private.member_game_ids()));
alter policy lineup_slots_select on public.lineup_slots
  using (game_id in (select private.member_game_ids()));
alter policy pitcher_rest_overrides_select on public.pitcher_rest_overrides
  using (game_id in (select private.member_game_ids()));
alter policy pitching_appearances_select on public.pitching_appearances
  using (game_id in (select private.member_game_ids()));
alter policy plate_appearances_select on public.plate_appearances
  using (game_id in (select private.member_game_ids()));
alter policy plays_select on public.plays
  using (game_id in (select private.member_game_ids()));
alter policy substitutions_select on public.substitutions
  using (game_id in (select private.member_game_ids()));

-- ---- Event- and play-scoped tables -------------------------------------------

alter policy pitches_select on public.pitches
  using (private.game_of_event(event_id) in (select private.member_game_ids()));
alter policy fielding_credits_select on public.fielding_credits
  using (private.game_of_play(play_id) in (select private.member_game_ids()));
alter policy hit_locations_select on public.hit_locations
  using (private.game_of_play(play_id) in (select private.member_game_ids()));
alter policy runner_advances_select on public.runner_advances
  using (private.game_of_play(play_id) in (select private.member_game_ids()));
