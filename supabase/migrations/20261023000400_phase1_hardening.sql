-- ============================================================
-- Phase 1 hardening: fixes from the final whole-branch review
-- (.superpowers/sdd/2026-10-23-phase1-league-tenancy/final-review.md).
-- Tests: supabase/tests/13_phase1_hardening_test.sql.
--
--   C1  invites_select showed every invite in the league (code included) to
--       all league staff, and every team invite to the team's manager. A
--       league_admin could read a pending commissioner invite's code and
--       redeem it; a manager could hand out a manager invite. An invite is
--       now visible only to its creator and to callers who could issue that
--       same invite now.
--   I1  lineup_slots holds the STARTING lineup that _lineup replays
--       substitutions over, so it is writable only while the game is
--       'scheduled'. No RPC writes lineup_slots (start_game only reads it);
--       substitutions go through the substitutions table.
--   I2  games_update_guard exempted the whole status column. A scorer who is
--       not league staff may now only start (scheduled -> in_progress) and
--       end (in_progress -> final) a game, the two transitions the RPCs make.
--   I3  remove_league_member also removes the user's team roles on the
--       league's teams (private.is_league_member counts those), and accepts a
--       user who has only team roles there.
--   I4  A manager could roster another team's player (then edit him through
--       private.can_edit_player) and soft-delete players and their own team.
--       Rostering a player who is active on another team this season, and
--       soft-deleting or restoring players and teams, are now league staff
--       only.
--   M1  league_accounts.plan and .status are super admin only.
--
-- Guard triggers follow leagues_soft_delete_guard and games_update_guard:
-- they check only when auth.uid() is set, so postgres and service_role
-- (seeds, migrations, admin tooling) bypass them.
-- ============================================================

-- ============================================================
-- C1. Invite visibility follows issuing rights.
--
-- private.can_issue_invite takes a user argument (redeem_invite re-checks the
-- invite's creator), so it stays unexecutable by clients: it would let anyone
-- probe another user's roles. This wrapper pins the user to the caller.
-- ============================================================
create function private.caller_can_issue_invite(p_league uuid, p_team uuid, p_role text)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.can_issue_invite(auth.uid(), p_league, p_team, p_role);
$$;

revoke all on function private.caller_can_issue_invite(uuid, uuid, text) from public, anon;
grant execute on function private.caller_can_issue_invite(uuid, uuid, text) to authenticated;

drop policy invites_select on public.invites;
create policy invites_select on public.invites for select to authenticated
  using (created_by = (select auth.uid())
         or private.caller_can_issue_invite(league_id, team_id, role));

-- ============================================================
-- I1. Lineups are editable only before the game starts.
--
-- Applies to everyone who reaches these policies, the scorer, league staff and
-- super admins included. UPDATE checks the game both before (USING) and after
-- (WITH CHECK), so a slot cannot be moved into a started game either.
-- ============================================================
create function private.game_is_scheduled(p_game uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce((select g.status = 'scheduled' from public.games g where g.id = p_game), false);
$$;

revoke all on function private.game_is_scheduled(uuid) from public, anon;
grant execute on function private.game_is_scheduled(uuid) to authenticated;

drop policy lineup_slots_insert on public.lineup_slots;
drop policy lineup_slots_update on public.lineup_slots;
drop policy lineup_slots_delete on public.lineup_slots;

create policy lineup_slots_insert on public.lineup_slots for insert to authenticated
  with check (private.can_edit_lineup(game_id, team_id) and private.game_is_scheduled(game_id));
create policy lineup_slots_update on public.lineup_slots for update to authenticated
  using (private.can_edit_lineup(game_id, team_id) and private.game_is_scheduled(game_id))
  with check (private.can_edit_lineup(game_id, team_id) and private.game_is_scheduled(game_id));
create policy lineup_slots_delete on public.lineup_slots for delete to authenticated
  using (private.can_edit_lineup(game_id, team_id) and private.game_is_scheduled(game_id));

-- ============================================================
-- I2. games_update_guard: status transitions for non-league-staff scorers.
--
-- Same function as 20261023000250_games_update_guard.sql plus the status
-- rule. An UPDATE that leaves status unchanged is still allowed. League staff
-- (forfeit, suspend, postpone, reopen) are unrestricted.
-- ============================================================
create or replace function public.games_update_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or private.is_league_staff(old.league_id) then
    return new;
  end if;

  if (to_jsonb(new) - 'status' - 'updated_at')
     is distinct from (to_jsonb(old) - 'status' - 'updated_at')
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
end;
$$;

revoke all on function public.games_update_guard() from public, anon, authenticated;

-- ============================================================
-- I3. remove_league_member covers team roles in the league.
--
-- Same authorization as 20261023000300 (league staff, or the user
-- themselves; commissioner rules unchanged). A user is a member when they
-- hold a league role or a team role on any of the league's teams
-- (soft-deleted teams included); otherwise P0002. Both kinds of role are
-- removed. Team roles in other leagues are untouched.
-- ============================================================
create or replace function public.remove_league_member(p_league uuid, p_user uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_self    boolean := p_user is not distinct from auth.uid();
  v_current text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  perform 1 from public.leagues l where l.id = p_league for no key update;
  if not found then
    raise exception 'league % not found', p_league using errcode = 'P0002';
  end if;
  if not v_self and not private.is_league_staff(p_league) then
    raise exception 'only league staff may remove league members' using errcode = '42501';
  end if;

  select m.role into v_current from public.league_memberships m
   where m.league_id = p_league and m.user_id = p_user;
  if v_current is null
     and not exists (select 1 from public.team_memberships m
                       join public.teams t on t.id = m.team_id
                      where t.league_id = p_league and m.user_id = p_user) then
    raise exception 'user % is not a member of league %', p_user, p_league using errcode = 'P0002';
  end if;

  if v_current = 'commissioner' and not v_self and not private.is_commissioner(p_league) then
    raise exception 'only a commissioner may grant, change or remove a commissioner' using errcode = '42501';
  end if;
  if v_current = 'commissioner'
     and not exists (select 1 from public.league_memberships m
                      where m.league_id = p_league and m.role = 'commissioner' and m.user_id <> p_user) then
    raise exception 'a league must keep at least one commissioner' using errcode = '55000';
  end if;

  delete from public.league_memberships m
   where m.league_id = p_league and m.user_id = p_user;

  delete from public.team_memberships m
   using public.teams t
   where t.id = m.team_id and t.league_id = p_league and m.user_id = p_user;
end;
$$;

-- ============================================================
-- I4a. No poaching.
--
-- A caller who is not league staff may not insert, reactivate (deleted_at to
-- null, or active to true) or re-point (team, season or player changed) a
-- roster entry so that it is live while the player has a live, active entry
-- on a DIFFERENT team in the same season (the row being updated does not
-- count against itself). Editing an entry that was already
-- live is not re-checked, so league staff can still put a player on two teams
-- (transfers come in Phase 3) without locking the managers out of those rows.
--
-- With this, private.can_edit_player's "manager of a team the player is
-- rostered on" branch can no longer be reached by rostering someone else's
-- player.
--
-- security definer so the check sees every roster entry regardless of the
-- caller's RLS. The player row is locked so two managers rostering the same
-- player at once are serialised and the second one sees the first entry.
-- ============================================================
create function public.roster_entries_no_poach()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  -- Only the team's (non-league-staff) manager is checked: anyone else who is
  -- not league staff is refused by the roster_entries RLS policies anyway, and
  -- must not learn from this error where another league's player is rostered.
  if auth.uid() is null
     or new.deleted_at is not null
     or not new.active
     or not private.is_team_manager(new.team_id)
     or private.is_league_staff(private.league_of_team(new.team_id)) then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.deleted_at is null and old.active
     and new.team_id = old.team_id and new.season_id = old.season_id and new.player_id = old.player_id then
    return new;
  end if;

  perform 1 from public.players p where p.id = new.player_id for no key update;

  if exists (select 1 from public.roster_entries r
              where r.id <> new.id
                and r.player_id = new.player_id
                and r.season_id = new.season_id
                and r.team_id <> new.team_id
                and r.deleted_at is null
                and r.active) then
    raise exception 'player % is already active on another team this season; only league staff may roster them on a second team',
      new.player_id
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger roster_entries_no_poach
  before insert or update on public.roster_entries
  for each row execute function public.roster_entries_no_poach();

-- ============================================================
-- I4b. Soft-deleting or restoring a player or team is league staff only.
--
-- Same shape as leagues_soft_delete_guard: runs as the caller, fires only
-- when deleted_at changes. Managers keep editing their team's details and
-- their rostered players' other columns through the existing policies.
-- ============================================================
create function public.players_soft_delete_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and not private.is_league_staff(old.league_id) then
    raise exception 'only league staff may delete or restore a player' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger players_soft_delete_guard
  before update on public.players
  for each row
  when (new.deleted_at is distinct from old.deleted_at)
  execute function public.players_soft_delete_guard();

create function public.teams_soft_delete_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and not private.is_league_staff(old.league_id) then
    raise exception 'only league staff may delete or restore a team' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger teams_soft_delete_guard
  before update on public.teams
  for each row
  when (new.deleted_at is distinct from old.deleted_at)
  execute function public.teams_soft_delete_guard();

-- ============================================================
-- M1. league_accounts.plan and .status are super admin only.
--
-- The commissioner keeps billing_contact_name, billing_email and notes
-- (league_accounts_update policy). Until a payment processor writes these
-- columns, only a super admin (or service role) changes the plan.
-- ============================================================
create function public.league_accounts_billing_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and not private.is_super_admin() then
    raise exception 'only a super admin may change a league''s plan or account status' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger league_accounts_billing_guard
  before update on public.league_accounts
  for each row
  when (new.plan is distinct from old.plan or new.status is distinct from old.status)
  execute function public.league_accounts_billing_guard();

-- Trigger functions are never called directly; firing a trigger does not
-- check EXECUTE.
revoke all on function public.roster_entries_no_poach(),
                       public.players_soft_delete_guard(),
                       public.teams_soft_delete_guard(),
                       public.league_accounts_billing_guard()
  from public, anon, authenticated;
