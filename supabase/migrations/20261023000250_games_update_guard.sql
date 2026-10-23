-- ============================================================
-- Phase 1, Task 2 fix round 1: tighten UPDATE on games and leagues.
--
-- 1. games_update pins league_id. private.can_score_game(id) looks the game up
--    by id and sees the row as it was before the UPDATE, and the composite FKs
--    only require the new season and teams to share the NEW league_id. So a
--    scorer who was a member of another league could move the whole game
--    (season, teams, scorer team) into it. Same pin as teams_update and
--    players_update in 20261023000200_role_based_access.sql.
--
-- 2. games_update_guard: a scorer who is not league staff may change only
--    status (and updated_at, which set_updated_at rewrites on every UPDATE).
--    The games UPDATE policy has to admit the scorer, because the scoring RPCs
--    lock the game with `select ... for update` and start_game/end_game set
--    status; but the spec gives the schedule (date, venue, teams, scorer team,
--    soft delete) to league staff only. Swapping home/away teams after
--    lineups or half innings exist would also break the team-in-game
--    invariant, which the child-table triggers check only when the child row
--    is written.
--    The RPCs update exactly one games column: start_game sets
--    status = 'in_progress' (20261016000100), end_game sets status = 'final'
--    (20261016000300). No other function updates games.
--    Any column added to games later is guarded by default: the comparison
--    is over the whole row minus the allowed columns.
--
-- 3. leagues_update: league staff may point ruleset_id only at one of the
--    league's own rulesets (or null). The FK checks only that the ruleset
--    exists, so before this a league could reference another league's.
-- ============================================================

-- ============================================================
-- 1 and 3. Policies.
-- ============================================================
create function private.league_of_ruleset(p_ruleset uuid)
returns uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select r.league_id from public.rulesets r where r.id = p_ruleset;
$$;

revoke all on function private.league_of_ruleset(uuid) from public, anon;
grant execute on function private.league_of_ruleset(uuid) to authenticated;

drop policy games_update on public.games;
create policy games_update on public.games for update to authenticated
  using (private.can_score_game(id))
  with check (private.can_score_game(id) and league_id = private.league_of_game(id));

drop policy leagues_update on public.leagues;
create policy leagues_update on public.leagues for update to authenticated
  using (private.is_league_staff(id))
  with check (private.is_league_staff(id)
              and (ruleset_id is null or private.league_of_ruleset(ruleset_id) = id));

-- ============================================================
-- 2. Column guard on games.
--
-- Not security definer: it runs as the caller, so auth.uid() and the private
-- helpers see the caller. postgres and service_role (auth.uid() null) bypass
-- it, like leagues_soft_delete_guard.
-- ============================================================
create or replace function public.games_update_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null
     and not private.is_league_staff(old.league_id)
     and (to_jsonb(new) - 'status' - 'updated_at')
         is distinct from (to_jsonb(old) - 'status' - 'updated_at')
  then
    raise exception 'only league staff may change a game''s schedule, teams or scorer; scorers may change its status only'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger games_update_guard
  before update on public.games
  for each row execute function public.games_update_guard();

-- Trigger functions are never called directly; firing a trigger does not
-- check EXECUTE.
revoke all on function public.games_update_guard() from public, anon, authenticated;
