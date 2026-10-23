-- ============================================================
-- Phase 1, Task 3: league, invite and membership RPCs.
--
-- 20261023000200_role_based_access.sql gives league_memberships,
-- team_memberships and invites no write policies and revokes INSERT/UPDATE on
-- them (and INSERT on league_accounts) from authenticated, and leagues has no
-- INSERT policy. Every write to those tables goes through the functions below.
--
-- Shared conventions:
--   * security definer, so they can write the tables the caller cannot;
--     search_path pinned to public, pg_temp (pg_temp last, so a caller's temp
--     objects can never shadow the real ones).
--   * Because they run as the owner, RLS does not apply inside them. Each one
--     therefore authorizes the caller itself, with the private.* helpers from
--     20261023000100_league_tenancy_schema.sql (which read auth.uid(), i.e. the
--     caller, not the definer).
--   * auth.uid() must be set: 42501 otherwise.
--   * Error codes: 42501 permission denied, 22023 bad argument, P0002 unknown
--     id, 55000 wrong state (the last commissioner).
--   * EXECUTE is revoked from public and anon and granted to authenticated.
--
-- Role ranks, used by redeem_invite so that an invite never demotes:
--   league: viewer < league_admin < commissioner
--   team:   viewer < team_admin   < manager
-- ============================================================

-- ============================================================
-- 0. private.can_issue_invite: may p_user issue an invite for p_role at this
--    scope (p_team null = league scope)?
--
-- The single statement of create_invite's permission table, parameterized by
-- user so that redeem_invite can re-check the invite's CREATOR at redeem time
-- (the other private.* helpers read auth.uid(), i.e. the caller). Without that
-- re-check, a league_admin or commissioner who was later removed or demoted
-- could restore their own access with an invite they minted beforehand.
--
--   commissioner                commissioner of the league
--   league_admin, league viewer league staff (commissioner or league_admin)
--   team manager                league staff
--   team_admin, team viewer     league staff, or manager of p_team
--   (a super admin may issue anything in an existing league)
--
-- Same contract as the other helpers: non-null boolean, false for unknown ids.
-- Only the security-definer RPCs below call it, so no role gets EXECUTE (it
-- would otherwise let anyone probe another user's roles).
-- ============================================================
create function private.can_issue_invite(p_user uuid, p_league uuid, p_team uuid, p_role text)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  with ctx as (
    select
      exists (select 1 from public.leagues l where l.id = p_league) as league_exists,
      coalesce((select p.is_super_admin from public.profiles p where p.id = p_user), false) as is_super,
      (select m.role from public.league_memberships m
        where m.league_id = p_league and m.user_id = p_user) as league_role,
      (select m.role from public.team_memberships m
         join public.teams t on t.id = m.team_id and t.league_id = p_league
        where m.team_id = p_team and m.user_id = p_user) as team_role
  )
  select coalesce(
           ctx.league_exists
           and (ctx.is_super
                or case
                     when p_team is null and p_role = 'commissioner'
                       then ctx.league_role = 'commissioner'
                     when (p_team is null and p_role in ('league_admin','viewer'))
                       or (p_team is not null and p_role = 'manager')
                       then ctx.league_role in ('commissioner','league_admin')
                     when p_team is not null and p_role in ('team_admin','viewer')
                       then ctx.league_role in ('commissioner','league_admin')
                            or ctx.team_role = 'manager'
                     else false
                   end),
           false)
    from ctx;
$$;

revoke all on function private.can_issue_invite(uuid, uuid, uuid, text) from public, anon, authenticated;

-- ============================================================
-- 1. create_league
--
-- Anyone signed in may create a league; they become its commissioner. The
-- league starts with its league_accounts row, a 'Default rules' ruleset (also
-- the league's ruleset_id) and a current '<year> Season'.
-- ============================================================
create function public.create_league(p_name text, p_timezone text default 'America/New_York')
returns uuid
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_league  uuid;
  v_ruleset uuid;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_name is null or btrim(p_name) = '' then
    raise exception 'league name is required' using errcode = '22023';
  end if;
  if p_timezone is null or not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'unknown timezone: %', p_timezone using errcode = '22023';
  end if;

  insert into public.leagues (name, timezone, created_by)
  values (btrim(p_name), p_timezone, v_uid)
  returning id into v_league;

  insert into public.league_accounts (league_id) values (v_league);

  insert into public.rulesets (league_id, name)
  values (v_league, 'Default rules')
  returning id into v_ruleset;

  update public.leagues set ruleset_id = v_ruleset where id = v_league;

  insert into public.seasons (league_id, name, is_current)
  values (v_league, extract(year from now())::int || ' Season', true);

  insert into public.league_memberships (league_id, user_id, role)
  values (v_league, v_uid, 'commissioner');

  return v_league;
end;
$$;

-- ============================================================
-- 2. create_invite
--
-- The scope comes from p_team: null is a league invite (commissioner,
-- league_admin or viewer), non-null a team invite (manager, team_admin or
-- viewer) for a live team in p_league.
--
-- Who may create it: private.can_issue_invite (section 0) for the caller.
--
-- Bounded: max_uses 1..500 and a lifetime of more than 0 and at most 90 days,
-- so a stockpiled invite cannot outlive its purpose indefinitely.
--
-- The code is 8 characters from an alphabet without 0/O/1/I, drawn from
-- gen_random_bytes (a bearer token, so not random()). 256 is a multiple of 32,
-- so `byte % 32` is unbiased. A collision on invites.code is retried.
-- ============================================================
create function public.create_invite(
  p_league     uuid,
  p_role       text,
  p_team       uuid     default null,
  p_max_uses   int      default 1,
  p_expires_in interval default '14 days')
returns table (id uuid, code text)
language plpgsql security definer
set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  c_alphabet   constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_uid        uuid := auth.uid();
  v_bytes      bytea;
  v_code       text;
  v_id         uuid;
  v_attempt    int := 0;
  v_constraint text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_role is null then
    raise exception 'role is required' using errcode = '22023';
  end if;
  if p_team is null and p_role not in ('commissioner','league_admin','viewer') then
    raise exception '% is not a league role (team roles need a team)', p_role using errcode = '22023';
  end if;
  if p_team is not null and p_role not in ('manager','team_admin','viewer') then
    raise exception '% is not a team role', p_role using errcode = '22023';
  end if;
  if p_max_uses is null or p_max_uses not between 1 and 500 then
    raise exception 'max_uses must be between 1 and 500' using errcode = '22023';
  end if;
  if p_expires_in is null or p_expires_in <= interval '0' or p_expires_in > interval '90 days' then
    raise exception 'expiry must be more than 0 and at most 90 days' using errcode = '22023';
  end if;
  if not exists (select 1 from public.leagues l where l.id = p_league and l.deleted_at is null) then
    raise exception 'league % not found', p_league using errcode = 'P0002';
  end if;
  if p_team is not null
     and not exists (select 1 from public.teams t
                      where t.id = p_team and t.league_id = p_league and t.deleted_at is null) then
    raise exception 'team % is not a team in league %', p_team, p_league using errcode = '22023';
  end if;

  if not private.can_issue_invite(v_uid, p_league, p_team, p_role) then
    raise exception 'not allowed to create a % invite here', p_role using errcode = '42501';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_bytes   := extensions.gen_random_bytes(8);
    select string_agg(substr(c_alphabet, get_byte(v_bytes, i) % 32 + 1, 1), '' order by i)
      into v_code
      from generate_series(0, 7) as i;
    begin
      insert into public.invites (code, league_id, team_id, role, created_by, expires_at, max_uses)
      values (v_code, p_league, p_team, p_role, v_uid, now() + p_expires_in, p_max_uses)
      returning public.invites.id into v_id;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint is distinct from 'invites_code_key' or v_attempt >= 10 then
        raise;
      end if;
    end;
  end loop;

  return query select v_id, v_code;
end;
$$;

-- ============================================================
-- 3. redeem_invite
--
-- The code is matched case-insensitively with surrounding whitespace (spaces,
-- tabs, newlines) trimmed. The invite row is locked (`for update`) so
-- concurrent redemptions are serialised and use_count can never pass max_uses.
--
-- The invite's creator must STILL be allowed to issue it
-- (private.can_issue_invite, against the creator's current memberships and
-- is_super_admin). If not, the invite is dead, exactly like a revoked one:
-- 22023 and no use counted. An invite with no creator (made by service role
-- or a seed, or whose creator's profile was deleted) is not re-checked.
--
-- The membership is upserted at the invite's scope and never demoted: when the
-- caller already holds an equal or higher role there, nothing changes, the
-- existing role is returned, and the use is NOT counted (it granted nothing).
-- A team invite creates only the team membership; that alone makes the user a
-- league member (private.is_league_member).
-- ============================================================
create function public.redeem_invite(p_code text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid  uuid := auth.uid();
  v_inv  public.invites;
  v_role text;
  v_changed boolean;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select * into v_inv from public.invites i
   where i.code = upper(regexp_replace(p_code, '^\s+|\s+$', '', 'g'))
   for update;
  if not found then
    raise exception 'invite code not recognised' using errcode = '22023';
  end if;
  if v_inv.revoked_at is not null then
    raise exception 'this invite has been revoked' using errcode = '22023';
  end if;
  if v_inv.expires_at <= now() then
    raise exception 'this invite has expired' using errcode = '22023';
  end if;
  if v_inv.use_count >= v_inv.max_uses then
    raise exception 'this invite has been used up' using errcode = '22023';
  end if;
  if not exists (select 1 from public.leagues l where l.id = v_inv.league_id and l.deleted_at is null)
     or (v_inv.team_id is not null
         and not exists (select 1 from public.teams t where t.id = v_inv.team_id and t.deleted_at is null)) then
    raise exception 'this invite is for a league or team that no longer exists' using errcode = '22023';
  end if;
  if v_inv.created_by is not null
     and not private.can_issue_invite(v_inv.created_by, v_inv.league_id, v_inv.team_id, v_inv.role) then
    raise exception 'this invite is no longer valid: its creator can no longer grant that role'
      using errcode = '22023';
  end if;

  if v_inv.team_id is null then
    insert into public.league_memberships as m (league_id, user_id, role)
    values (v_inv.league_id, v_uid, v_inv.role)
    on conflict (league_id, user_id) do update set role = excluded.role
      where array_position(array['viewer','league_admin','commissioner'], m.role)
          < array_position(array['viewer','league_admin','commissioner'], excluded.role)
    returning m.role into v_role;
    v_changed := v_role is not null;
    if not v_changed then
      select m.role into v_role from public.league_memberships m
       where m.league_id = v_inv.league_id and m.user_id = v_uid;
    end if;
  else
    insert into public.team_memberships as m (team_id, user_id, role)
    values (v_inv.team_id, v_uid, v_inv.role)
    on conflict (team_id, user_id) do update set role = excluded.role
      where array_position(array['viewer','team_admin','manager'], m.role)
          < array_position(array['viewer','team_admin','manager'], excluded.role)
    returning m.role into v_role;
    v_changed := v_role is not null;
    if not v_changed then
      select m.role into v_role from public.team_memberships m
       where m.team_id = v_inv.team_id and m.user_id = v_uid;
    end if;
  end if;

  if v_changed then
    update public.invites set use_count = use_count + 1 where id = v_inv.id;
  end if;

  return jsonb_build_object('league_id', v_inv.league_id, 'team_id', v_inv.team_id, 'role', v_role);
end;
$$;

-- ============================================================
-- 4. revoke_invite
--
-- Allowed for the invite's creator, league staff, or (team invites) the
-- team's manager. Revoking an already revoked invite keeps the first
-- revoked_at.
-- ============================================================
create function public.revoke_invite(p_invite uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_inv public.invites;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select * into v_inv from public.invites i where i.id = p_invite for update;
  if not found then
    raise exception 'invite % not found', p_invite using errcode = 'P0002';
  end if;

  if not (coalesce(v_inv.created_by = v_uid, false)
          or private.is_league_staff(v_inv.league_id)
          or (v_inv.team_id is not null and private.is_team_manager(v_inv.team_id))) then
    raise exception 'not allowed to revoke this invite' using errcode = '42501';
  end if;

  update public.invites set revoked_at = coalesce(revoked_at, now()) where id = p_invite;
end;
$$;

-- ============================================================
-- 5. League roles.
--
-- League staff required, except that anyone may remove themselves. Only a
-- commissioner (or super admin) may grant, change or remove a commissioner,
-- and a league must always keep one: demoting or removing the last is 55000.
--
-- Both functions lock the league row (FOR NO KEY UPDATE, which does not block
-- FK inserts that reference the league) so that two commissioners demoting
-- each other concurrently cannot both pass the last-commissioner check.
--
-- set_league_role upserts: staff may add any existing user (profiles) to the
-- league directly. A soft-deleted league can still be managed (its
-- commissioner may need to restore it).
-- ============================================================
create function public.set_league_role(p_league uuid, p_user uuid, p_role text)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_current text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('commissioner','league_admin','viewer') then
    raise exception '% is not a league role', p_role using errcode = '22023';
  end if;

  perform 1 from public.leagues l where l.id = p_league for no key update;
  if not found then
    raise exception 'league % not found', p_league using errcode = 'P0002';
  end if;
  if not private.is_league_staff(p_league) then
    raise exception 'only league staff may set league roles' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'user % not found', p_user using errcode = 'P0002';
  end if;

  select m.role into v_current from public.league_memberships m
   where m.league_id = p_league and m.user_id = p_user;

  if (p_role = 'commissioner' or coalesce(v_current = 'commissioner', false))
     and not private.is_commissioner(p_league) then
    raise exception 'only a commissioner may grant, change or remove a commissioner' using errcode = '42501';
  end if;
  if v_current = 'commissioner' and p_role <> 'commissioner'
     and not exists (select 1 from public.league_memberships m
                      where m.league_id = p_league and m.role = 'commissioner' and m.user_id <> p_user) then
    raise exception 'a league must keep at least one commissioner' using errcode = '55000';
  end if;

  insert into public.league_memberships (league_id, user_id, role)
  values (p_league, p_user, p_role)
  on conflict (league_id, user_id) do update set role = excluded.role;
end;
$$;

create function public.remove_league_member(p_league uuid, p_user uuid)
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
  if not found then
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
end;
$$;

-- ============================================================
-- 6. Team roles.
--
-- private.is_team_manager(p_team) required (the team's manager, or league
-- staff), except that any member may remove themselves from a team, as at
-- league scope. A manager who is not league staff may only grant team_admin or
-- viewer, and may not change or remove another manager (they may change or
-- remove themselves). League staff may do anything at team scope.
-- ============================================================
create function public.set_team_role(p_team uuid, p_user uuid, p_role text)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_league  uuid;
  v_current text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('manager','team_admin','viewer') then
    raise exception '% is not a team role', p_role using errcode = '22023';
  end if;

  select t.league_id into v_league from public.teams t where t.id = p_team;
  if not found then
    raise exception 'team % not found', p_team using errcode = 'P0002';
  end if;
  if not private.is_team_manager(p_team) then
    raise exception 'only the team''s manager or league staff may set team roles' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'user % not found', p_user using errcode = 'P0002';
  end if;

  select m.role into v_current from public.team_memberships m
   where m.team_id = p_team and m.user_id = p_user
   for update;

  if not private.is_league_staff(v_league)
     and (p_role = 'manager'
          or (coalesce(v_current = 'manager', false) and p_user <> v_uid)) then
    raise exception 'a manager may grant only team_admin or viewer, and may not change another manager'
      using errcode = '42501';
  end if;

  insert into public.team_memberships (team_id, user_id, role)
  values (p_team, p_user, p_role)
  on conflict (team_id, user_id) do update set role = excluded.role;
end;
$$;

create function public.remove_team_member(p_team uuid, p_user uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_self    boolean := p_user is not distinct from auth.uid();
  v_league  uuid;
  v_current text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select t.league_id into v_league from public.teams t where t.id = p_team;
  if not found then
    raise exception 'team % not found', p_team using errcode = 'P0002';
  end if;
  if not v_self and not private.is_team_manager(p_team) then
    raise exception 'only the team''s manager or league staff may remove team members' using errcode = '42501';
  end if;

  select m.role into v_current from public.team_memberships m
   where m.team_id = p_team and m.user_id = p_user
   for update;
  if not found then
    raise exception 'user % is not a member of team %', p_user, p_team using errcode = 'P0002';
  end if;

  if v_current = 'manager' and not v_self and not private.is_league_staff(v_league) then
    raise exception 'a manager may not remove another manager' using errcode = '42501';
  end if;

  delete from public.team_memberships m
   where m.team_id = p_team and m.user_id = p_user;
end;
$$;

-- ============================================================
-- 7. my_memberships
--
-- The app's "where do I belong" call:
--   {"is_super_admin": bool,
--    "leagues": [{"id", "name", "role" (league role or null),
--                 "teams": [{"id", "name", "role"}]}]}
-- A league is listed when the caller has a league role in it or a team role on
-- one of its live teams; a super admin gets every live league. Soft-deleted
-- leagues and teams are left out. Leagues and teams are ordered by name.
-- ============================================================
create function public.my_memberships()
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_super   boolean;
  v_leagues jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  v_super := private.is_super_admin();

  select coalesce(
           jsonb_agg(jsonb_build_object(
                       'id',    l.id,
                       'name',  l.name,
                       'role',  lm.role,
                       'teams', coalesce(tm.teams, '[]'::jsonb))
                     order by l.name, l.id),
           '[]'::jsonb)
    into v_leagues
    from public.leagues l
    left join public.league_memberships lm
      on lm.league_id = l.id and lm.user_id = v_uid
    left join lateral (
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'role', m.role)
                       order by t.name, t.id) as teams
        from public.team_memberships m
        join public.teams t on t.id = m.team_id
       where m.user_id = v_uid and t.league_id = l.id and t.deleted_at is null
    ) tm on true
   where l.deleted_at is null
     and (v_super or lm.role is not null or tm.teams is not null);

  return jsonb_build_object('is_super_admin', v_super, 'leagues', v_leagues);
end;
$$;

-- ============================================================
-- Grants.
-- ============================================================
revoke all on function
  public.create_league(text, text),
  public.create_invite(uuid, text, uuid, int, interval),
  public.redeem_invite(text),
  public.revoke_invite(uuid),
  public.set_league_role(uuid, uuid, text),
  public.remove_league_member(uuid, uuid),
  public.set_team_role(uuid, uuid, text),
  public.remove_team_member(uuid, uuid),
  public.my_memberships()
  from public, anon;

grant execute on function
  public.create_league(text, text),
  public.create_invite(uuid, text, uuid, int, interval),
  public.redeem_invite(text),
  public.revoke_invite(uuid),
  public.set_league_role(uuid, uuid, text),
  public.remove_league_member(uuid, uuid),
  public.set_team_role(uuid, uuid, text),
  public.remove_team_member(uuid, uuid),
  public.my_memberships()
  to authenticated;
