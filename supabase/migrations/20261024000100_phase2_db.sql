-- ============================================================
-- Phase 2, Task 1: DB carry-over fix and member-directory reads.
-- Tests: supabase/tests/14_phase2_db_test.sql.
--
--   I4r  Residual of Phase 1 finding I4 (.superpowers/sdd/
--        2026-10-23-phase1-league-tenancy/final-rereview.md): a manager could
--        insert an INACTIVE roster entry for another team's active player
--        (roster_entries_no_poach skipped inactive rows) and then edit that
--        player, because private.can_edit_player counted inactive entries.
--        Both sides are closed: can_edit_player needs an ACTIVE entry, and
--        the no-poach trigger checks inactive inserts and updates too.
--   1.   public.league_members(p_league): the league's member directory.
--   2.   public.v_invites: the invite list for the invites screen.
--   3.   public.update_my_profile(p_display_name): validated rename.
--
-- Conventions as in 20261023000300_league_membership_rpcs.sql: search_path
-- pinned to public, pg_temp; EXECUTE revoked from public and anon and granted
-- to authenticated; errors 42501 permission, 22023 bad argument, P0002
-- unknown.
-- ============================================================

-- ============================================================
-- I4r (a). can_edit_player: a non-staff manager edits a player only through
-- an ACTIVE, not soft-deleted roster entry on their team.
--
-- League staff are unchanged (any player in their league). A manager who
-- deactivates a player on their own roster loses edit rights over him until
-- the entry is re-activated, which the no-poach trigger re-checks.
-- create or replace keeps the existing grants (authenticated only).
-- ============================================================
create or replace function private.can_edit_player(p_player uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(
           (select private.is_league_staff(p.league_id) from public.players p where p.id = p_player),
           false)
      or exists (select 1 from public.roster_entries r
                  where r.player_id = p_player
                    and r.deleted_at is null
                    and r.active
                    and private.is_team_manager(r.team_id));
$$;

-- ============================================================
-- I4r (b). roster_entries_no_poach covers inactive entries.
--
-- Same function as 20261023000400_phase1_hardening.sql (I4a), except:
--   * a row inserted or updated with active = false is no longer skipped, so
--     a manager cannot create, un-delete or re-point an entry of ANY activity
--     for a player who is active on a different team this season;
--   * an UPDATE of an entry that was already live (not soft-deleted) is
--     re-checked only when it re-points (team, season or player) or goes from
--     inactive to active. Editing a live entry that stays inactive, or
--     deactivating one, is not re-checked, so pre-existing inactive entries
--     (made by league staff) stay editable by the team's manager.
-- The conflict test is unchanged: the OTHER team's entry must be live AND
-- active; an inactive entry elsewhere blocks nothing.
-- ============================================================
create or replace function public.roster_entries_no_poach()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  -- Only the team's (non-league-staff) manager is checked: anyone else who is
  -- not league staff is refused by the roster_entries RLS policies anyway, and
  -- must not learn from this error where another league's player is rostered.
  if auth.uid() is null
     or new.deleted_at is not null
     or not private.is_team_manager(new.team_id)
     or private.is_league_staff(private.league_of_team(new.team_id)) then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.deleted_at is null
     and (old.active or not new.active)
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

-- ============================================================
-- 1. league_members(p_league)
--
-- One row per user who holds a league role in p_league or a team role on any
-- of its teams, ordered by display_name (nulls last), then user_id:
--   user_id, display_name,
--   email        auth.users.email, only when the caller is league staff
--                (commissioner, league_admin, or super admin); else null
--   league_role  commissioner | league_admin | viewer | null
--   team_roles   [{team_id, team_name, role}] on p_league's teams, by name
--
-- Roles on soft-deleted teams are included: private.is_league_member still
-- counts them (the user can still read the league), so staff must be able to
-- see them in order to remove them (remove_league_member handles them).
--
-- The caller must be a member of p_league (private.is_league_member, which
-- includes super admins), otherwise 42501. An unknown league is also 42501,
-- so the call cannot be used to probe which league ids exist.
--
-- security definer: it reads auth.users, which no client role can read.
-- ============================================================
create function public.league_members(p_league uuid)
returns table (user_id uuid, display_name text, email text, league_role text, team_roles jsonb)
language plpgsql stable security definer
set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_staff boolean;
begin
  if auth.uid() is null or not private.is_league_member(p_league) then
    raise exception 'not a member of league %', p_league using errcode = '42501';
  end if;

  v_staff := private.is_league_staff(p_league);

  return query
    with mem as (
      select lm.user_id as uid from public.league_memberships lm where lm.league_id = p_league
      union
      select tm.user_id from public.team_memberships tm
        join public.teams t on t.id = tm.team_id
       where t.league_id = p_league
    )
    select p.id,
           p.display_name,
           case when v_staff then u.email::text end,
           lm.role,
           coalesce((select jsonb_agg(jsonb_build_object('team_id', t.id, 'team_name', t.name, 'role', tm.role)
                                      order by t.name, t.id)
                       from public.team_memberships tm
                       join public.teams t on t.id = tm.team_id
                      where tm.user_id = mem.uid and t.league_id = p_league),
                    '[]'::jsonb)
      from mem
      join public.profiles p on p.id = mem.uid
      left join auth.users u on u.id = mem.uid
      left join public.league_memberships lm on lm.league_id = p_league and lm.user_id = mem.uid
     order by p.display_name nulls last, p.id;
end;
$$;

revoke all on function public.league_members(uuid) from public, anon;
grant execute on function public.league_members(uuid) to authenticated;

-- ============================================================
-- 2. v_invites: the invites list.
--
-- A security_invoker view, so the invites_select policy from
-- 20261023000400_phase1_hardening.sql (C1) decides which rows a caller sees:
-- invites they created, and invites they could issue now. A league_admin
-- therefore never sees a commissioner invite (or its code), and a manager
-- sees only their team's team_admin/viewer invites. No security-definer
-- function is needed.
--
-- team_name and created_by_name are joined under the caller's RLS as well
-- (teams: league members; profiles: users who share a league), so
-- created_by_name is null once the creator has left every league the caller
-- is in. Filter by league_id. Rows are ordered newest first; clients that
-- add their own filters should still order by created_at desc explicitly.
--
-- With joins the view is not auto-updatable; only SELECT is granted.
-- ============================================================
create view public.v_invites with (security_invoker = true) as
select i.id,
       i.league_id,
       i.code,
       i.role,
       i.team_id,
       t.name         as team_name,
       i.created_by,
       p.display_name as created_by_name,
       i.expires_at,
       i.max_uses,
       i.use_count,
       i.revoked_at,
       i.created_at
  from public.invites i
  left join public.teams t on t.id = i.team_id
  left join public.profiles p on p.id = i.created_by
 order by i.created_at desc, i.id;

revoke all on public.v_invites from public, anon, authenticated;
grant select on public.v_invites to authenticated;

-- ============================================================
-- 3. update_my_profile(p_display_name)
--
-- Sets the caller's display_name to the trimmed name, which must be 1-60
-- characters (22023 otherwise, null included). 42501 when not signed in.
--
-- Chosen over a CHECK constraint on profiles.display_name because:
--   * a CHECK can reject but not trim, so every client would have to trim;
--   * on_auth_user_created (20260918000100) fills display_name from sign-up
--     metadata or the email's local part, so a CHECK would turn an over-long
--     or blank sign-up name into an opaque "Database error saving new user"
--     instead of a clear validation error;
--   * existing rows would have to be cleaned before the constraint applied.
-- Direct UPDATE of profiles.display_name stays granted (own row only, via
-- profiles_update_self); the app uses this function for edits.
--
-- security invoker: the caller may already update their own display_name,
-- so the function needs no extra privilege and stays subject to RLS.
-- ============================================================
create function public.update_my_profile(p_display_name text)
returns void
language plpgsql
set search_path = public, pg_temp as $$
declare
  v_uid  uuid := auth.uid();
  v_name text := btrim(p_display_name, E' \t\r\n');
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) not between 1 and 60 then
    raise exception 'display name must be 1 to 60 characters' using errcode = '22023';
  end if;

  update public.profiles set display_name = v_name where id = v_uid;
  if not found then
    raise exception 'profile % not found', v_uid using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.update_my_profile(text) from public, anon;
grant execute on function public.update_my_profile(text) to authenticated;
