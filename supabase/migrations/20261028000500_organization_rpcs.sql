-- ============================================================
-- Phase 8, Task 2: organization RPCs, memberships, billing on the
-- organization and the last-owner guard (spec Phase 8, 8.2; G4, G7, G8, G9;
-- D-77, D-78).
--
--   * create_organization, create_organization_with_league (onboarding, one
--     transaction) and create_league(p_organization, ...) for organization
--     owners and admins. The two-argument create_league is dropped.
--   * set_organization_role and remove_organization_member follow the G9
--     ladder: owners grant owner, admin or viewer; admins grant admin or
--     viewer and never touch an owner; viewers grant nothing. An
--     organization's last owner cannot be demoted, removed or leave (55000,
--     "last owner: ...", pinned in 37_org_rpcs_test.sql).
--   * organization_members(p_org); league_members gains inherited_role and
--     inherited_from; my_memberships gains organizations and, per league,
--     organization_id, effective_role and role_source.
--   * Billing belongs to the organization (G7): league_accounts, its
--     policies and its billing guard are dropped. Its rows were copied to
--     organization_accounts by 20261028000400.
--
-- Carry-overs from the Task 1 review:
--   * organization_accounts: UPDATE is granted only on the editable columns
--     (billing_contact_name, billing_email, notes, plan, status), so a client
--     can never repoint organization_id or rewrite the timestamps.
--   * A soft-deleted organization (deleted_at set) grants nothing: org_role
--     is null there, is_org_member, is_org_owner and can_read_org are false
--     (a super admin included), and its roles no longer reach its leagues
--     (effective_league_role, leagues_of_user, shares_league). The RPCs below
--     treat it as not found.
-- ============================================================

-- ============================================================
-- 0. private.trim_name(text): the JS trim set (as in 20261026000100), so
--    the organization RPCs trim names exactly as the CHECKs expect.
-- ============================================================
create function private.trim_name(p_value text)
returns text language sql immutable
set search_path = public, pg_temp as $$
  select btrim(p_value, E' \t\n\u000b\f\r                 　﻿');
$$;

revoke all on function private.trim_name(text) from public, anon, authenticated;

-- ============================================================
-- 1. organization_accounts: column-level UPDATE (Task 1 review, finding 1).
-- ============================================================
revoke update on public.organization_accounts from authenticated;
grant update (billing_contact_name, billing_email, notes, plan, status)
  on public.organization_accounts to authenticated;

-- ============================================================
-- 2. Soft-deleted organizations grant nothing (Task 1 review, finding 3).
-- ============================================================
create or replace function private.org_role(p_org uuid)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  select m.role
    from public.organization_memberships m
    join public.organizations o on o.id = m.organization_id and o.deleted_at is null
   where m.organization_id = p_org and m.user_id = auth.uid();
$$;

create or replace function private.is_org_member(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.org_role(p_org) is not null
      or (private.is_super_admin()
          and exists (select 1 from public.organizations o where o.id = p_org and o.deleted_at is null));
$$;

create or replace function private.is_org_owner(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.org_role(p_org) = 'owner', false)
      or (private.is_super_admin()
          and exists (select 1 from public.organizations o where o.id = p_org and o.deleted_at is null));
$$;

create or replace function private.can_read_org(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (select 1 from public.organizations o where o.id = p_org and o.deleted_at is null)
     and (private.is_org_member(p_org)
          or exists (select 1 from public.leagues l
                      where l.organization_id = p_org and private.is_league_member(l.id)));
$$;

create or replace function private.effective_league_role(p_user uuid, p_league uuid)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  select r.role
    from (select m.role
            from public.league_memberships m
           where m.league_id = p_league and m.user_id = p_user
          union all
          select case om.role
                   when 'owner'  then 'commissioner'
                   when 'admin'  then 'league_admin'
                   when 'viewer' then 'viewer'
                 end
            from public.leagues l
            join public.organizations o
              on o.id = l.organization_id and o.deleted_at is null
            join public.organization_memberships om
              on om.organization_id = l.organization_id and om.user_id = p_user
           where l.id = p_league) r
   order by array_position(array['viewer','league_admin','commissioner'], r.role) desc nulls last
   limit 1;
$$;

create or replace function private.leagues_of_user(p_user uuid)
returns setof uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select m.league_id from public.league_memberships m where m.user_id = p_user
  union
  select t.league_id from public.team_memberships m
    join public.teams t on t.id = m.team_id where m.user_id = p_user
  union
  select l.id from public.organization_memberships om
    join public.organizations o on o.id = om.organization_id and o.deleted_at is null
    join public.leagues l on l.organization_id = om.organization_id where om.user_id = p_user;
$$;

create or replace function private.shares_league(p_user uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (select 1
                   from private.leagues_of_user(auth.uid()) as mine(league_id)
                   join private.leagues_of_user(p_user) as theirs(league_id) using (league_id))
      or exists (select 1
                   from public.organization_memberships a
                   join public.organizations o on o.id = a.organization_id and o.deleted_at is null
                   join public.organization_memberships b on b.organization_id = a.organization_id
                  where a.user_id = auth.uid() and b.user_id = p_user);
$$;

-- ============================================================
-- 3. Billing on the organization (G7, D-77): retire league_accounts.
--    Dropping the table drops its policies and triggers. The data migration
--    no longer copies accounts (the copy ran in 20261028000400); a league it
--    migrates now gets a default organization account.
-- ============================================================
drop table public.league_accounts;
drop function public.league_accounts_billing_guard();

create or replace function private.migrate_leagues_to_organizations()
returns int
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  l       record;
  v_org   uuid;
  v_count int := 0;
begin
  for l in select * from public.leagues where organization_id is null order by created_at, id loop
    v_org := private.new_league_organization(l.name, l.slug, l.created_by);

    update public.leagues set organization_id = v_org where id = l.id;

    insert into public.organization_memberships (organization_id, user_id, role)
    select v_org, m.user_id, 'owner'
      from public.league_memberships m
     where m.league_id = l.id and m.role = 'commissioner';

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function private.migrate_leagues_to_organizations() from public, anon, authenticated;

-- ============================================================
-- 4. create_organization(p_name): any signed-in user (G4). The caller
--    becomes the owner; the organization gets its account row. The name is
--    trimmed with the trim set and must be 1 to 100 characters (22023).
-- ============================================================
create function public.create_organization(p_name text)
returns uuid
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid  uuid := auth.uid();
  v_name text := private.trim_name(p_name);
  v_org  uuid;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if v_name is null or v_name = '' then
    raise exception 'organization name is required' using errcode = '22023';
  end if;
  if char_length(v_name) > 100 then
    raise exception 'organization name must be 1 to 100 characters' using errcode = '22023';
  end if;

  insert into public.organizations (name, created_by)
  values (v_name, v_uid)
  returning id into v_org;

  insert into public.organization_accounts (organization_id) values (v_org);

  insert into public.organization_memberships (organization_id, user_id, role)
  values (v_org, v_uid, 'owner');

  return v_org;
end;
$$;

-- ============================================================
-- 5. create_league(p_organization, p_name, p_timezone): organization owners
--    and admins (and super admins) only (G4). The creator is also the new
--    league's direct commissioner. The league starts with a 'Default rules'
--    ruleset (set as its rules) and a current season '<year> Season', as
--    before. The billing row now lives on the organization.
--
--    Order: signed in (42501); allowed in that organization (42501, also for
--    an unknown or soft-deleted organization, so ids cannot be probed;
--    a super admin gets P0002 for one); then the name and time zone (22023).
-- ============================================================
drop function public.create_league(text, text);

create function public.create_league(p_organization uuid, p_name text, p_timezone text default 'America/New_York')
returns uuid
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_name    text := private.trim_name(p_name);
  v_league  uuid;
  v_ruleset uuid;
  v_exists  boolean;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  -- FOR SHARE: queues behind a role change in this organization.
  perform 1 from public.organizations o
   where o.id = p_organization and o.deleted_at is null
     for share;
  v_exists := found;
  if not (private.is_super_admin() or coalesce(private.org_role(p_organization) in ('owner','admin'), false)) then
    raise exception 'only organization owners and admins may add leagues' using errcode = '42501';
  end if;
  if not v_exists then
    raise exception 'organization % not found', p_organization using errcode = 'P0002';
  end if;

  if v_name is null or v_name = '' then
    raise exception 'league name is required' using errcode = '22023';
  end if;
  if char_length(v_name) > 100 then
    raise exception 'league name must be 1 to 100 characters' using errcode = '22023';
  end if;
  if p_timezone is null or not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'unknown timezone: %', p_timezone using errcode = '22023';
  end if;

  insert into public.leagues (name, timezone, created_by, organization_id)
  values (v_name, p_timezone, v_uid, p_organization)
  returning id into v_league;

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
-- 6. create_organization_with_league: onboarding (G4). One transaction: a
--    failure anywhere (a bad league name or time zone included) leaves no
--    organization, account, membership or league behind. Returns
--    {"organization_id", "league_id"}.
-- ============================================================
create function public.create_organization_with_league(
  p_org_name text, p_league_name text, p_timezone text default 'America/New_York')
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_org    uuid;
  v_league uuid;
begin
  v_org    := public.create_organization(p_org_name);
  v_league := public.create_league(v_org, p_league_name, p_timezone);
  return jsonb_build_object('organization_id', v_org, 'league_id', v_league);
end;
$$;

-- ============================================================
-- 7. set_organization_role and remove_organization_member (G9, G8).
--
-- The caller's role is the stored role in this organization (a super admin
-- acts as an owner):
--   owner   grants, changes or removes anyone, owners included;
--   admin   grants admin or viewer, and changes or removes admins and
--           viewers, never an owner;
--   viewer  nothing (but anyone may leave: remove themselves).
-- The last-owner guard binds everyone, a super admin included: an
-- organization that has exactly one owner cannot lose them by demotion,
-- removal or leaving (55000). The organization row is locked first, so
-- concurrent changes in one organization queue and two owners cannot demote
-- each other at once.
--
-- set_organization_role also adds a user who is not yet a member (as
-- set_league_role does). Removing an organization member leaves their
-- direct league and team roles alone (G5: those are separate scopes).
-- ============================================================
create function public.set_organization_role(p_org uuid, p_user uuid, p_role text)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_caller  text;
  v_current text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('owner','admin','viewer') then
    raise exception '% is not an organization role', p_role using errcode = '22023';
  end if;

  perform 1 from public.organizations o
   where o.id = p_org and o.deleted_at is null
     for no key update;
  if not found then
    raise exception 'organization % not found', p_org using errcode = 'P0002';
  end if;

  v_caller := case when private.is_super_admin() then 'owner' else private.org_role(p_org) end;
  if v_caller is null or v_caller not in ('owner','admin') then
    raise exception 'only organization owners and admins may set organization roles' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'user % not found', p_user using errcode = 'P0002';
  end if;

  select m.role into v_current from public.organization_memberships m
   where m.organization_id = p_org and m.user_id = p_user;

  if v_caller = 'admin' and (p_role = 'owner' or coalesce(v_current = 'owner', false)) then
    raise exception 'only an owner may grant, change or remove an owner' using errcode = '42501';
  end if;

  if v_current = 'owner' and p_role <> 'owner'
     and (select count(*) from public.organization_memberships m
           where m.organization_id = p_org and m.role = 'owner') = 1 then
    raise exception 'last owner: an organization must keep at least one owner' using errcode = '55000';
  end if;

  insert into public.organization_memberships (organization_id, user_id, role)
  values (p_org, p_user, p_role)
  on conflict (organization_id, user_id) do update set role = excluded.role;
end;
$$;

create function public.remove_organization_member(p_org uuid, p_user uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_self    boolean := p_user is not distinct from auth.uid();
  v_caller  text;
  v_current text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  perform 1 from public.organizations o
   where o.id = p_org and o.deleted_at is null
     for no key update;
  if not found then
    raise exception 'organization % not found', p_org using errcode = 'P0002';
  end if;

  v_caller := case when private.is_super_admin() then 'owner' else private.org_role(p_org) end;
  if not v_self and (v_caller is null or v_caller not in ('owner','admin')) then
    raise exception 'only organization owners and admins may remove organization members' using errcode = '42501';
  end if;

  select m.role into v_current from public.organization_memberships m
   where m.organization_id = p_org and m.user_id = p_user;
  if v_current is null then
    raise exception 'user % is not a member of organization %', p_user, p_org using errcode = 'P0002';
  end if;

  if not v_self and v_caller = 'admin' and v_current = 'owner' then
    raise exception 'only an owner may grant, change or remove an owner' using errcode = '42501';
  end if;

  if v_current = 'owner'
     and (select count(*) from public.organization_memberships m
           where m.organization_id = p_org and m.role = 'owner') = 1 then
    raise exception 'last owner: an organization must keep at least one owner' using errcode = '55000';
  end if;

  delete from public.organization_memberships m
   where m.organization_id = p_org and m.user_id = p_user;
end;
$$;

-- ============================================================
-- 8. organization_members(p_org): the Organization screen's member list.
--    One row per member, ordered by display_name (nulls last), then user_id:
--    user_id, display_name, email (only for the organization's owners and
--    admins, and super admins; else null), role. The caller must be a member
--    (or super admin), else 42501; an unknown or soft-deleted organization
--    is also 42501. security definer: it reads auth.users.
-- ============================================================
create function public.organization_members(p_org uuid)
returns table (user_id uuid, display_name text, email text, role text)
language plpgsql stable security definer
set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_staff boolean;
begin
  if auth.uid() is null or not private.is_org_member(p_org) then
    raise exception 'not a member of organization %', p_org using errcode = '42501';
  end if;

  v_staff := private.is_super_admin() or coalesce(private.org_role(p_org) in ('owner','admin'), false);

  return query
    select p.id,
           p.display_name,
           case when v_staff then u.email::text end,
           m.role
      from public.organization_memberships m
      join public.profiles p on p.id = m.user_id
      left join auth.users u on u.id = m.user_id
     where m.organization_id = p_org
     order by p.display_name nulls last, p.id;
end;
$$;

-- ============================================================
-- 9. league_members(p_league): as before (20261024000100), plus the
--    members of the league's organization, who act in the league through it
--    and cannot be edited there:
--      inherited_role  the league role the organization role maps to
--                      (owner -> commissioner, admin -> league_admin,
--                      viewer -> viewer), or null;
--      inherited_from  the organization's id, or null.
--    league_role stays the direct role only. A soft-deleted organization
--    passes on nothing. The return type changes, so the function is
--    dropped and made again.
-- ============================================================
drop function public.league_members(uuid);

create function public.league_members(p_league uuid)
returns table (user_id uuid, display_name text, email text, league_role text, team_roles jsonb,
               inherited_role text, inherited_from uuid)
language plpgsql stable security definer
set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_staff boolean;
  v_org   uuid;
begin
  if auth.uid() is null or not private.is_league_member(p_league) then
    raise exception 'not a member of league %', p_league using errcode = '42501';
  end if;

  v_staff := private.is_league_staff(p_league);
  select o.id into v_org
    from public.leagues l
    join public.organizations o on o.id = l.organization_id and o.deleted_at is null
   where l.id = p_league;

  return query
    with mem as (
      select lm.user_id as uid from public.league_memberships lm where lm.league_id = p_league
      union
      select tm.user_id from public.team_memberships tm
        join public.teams t on t.id = tm.team_id
       where t.league_id = p_league
      union
      select om.user_id from public.organization_memberships om where om.organization_id = v_org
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
                    '[]'::jsonb),
           case om.role
             when 'owner'  then 'commissioner'
             when 'admin'  then 'league_admin'
             when 'viewer' then 'viewer'
           end,
           om.organization_id
      from mem
      join public.profiles p on p.id = mem.uid
      left join auth.users u on u.id = mem.uid
      left join public.league_memberships lm on lm.league_id = p_league and lm.user_id = mem.uid
      left join public.organization_memberships om on om.organization_id = v_org and om.user_id = mem.uid
     order by p.display_name nulls last, p.id;
end;
$$;

-- ============================================================
-- 10. my_memberships: the app's "where do I belong" call.
--   {"is_super_admin": bool,
--    "organizations": [{"id", "name", "role" (owner | admin | viewer | null)}],
--    "leagues": [{"id", "name", "organization_id",
--                 "role"           the direct league role or null,
--                 "effective_role" private.effective_league_role or null,
--                 "role_source"    "direct" when the direct role is the
--                                  effective one, "organization" when the
--                                  organization role gives more, null when
--                                  there is no league role,
--                 "teams": [{"id", "name", "role"}]}]}
-- A league is listed when the caller has a direct league role in it, a team
-- role on one of its live teams, or a role in its organization (so every
-- league of every organization they belong to); a super admin gets every
-- live league. An organization is listed when the caller has a role in it
-- or one of its leagues is listed (role null then); a super admin gets every
-- live organization. Soft-deleted organizations, leagues and teams are left
-- out, and so are the leagues of a soft-deleted organization. Lists are
-- ordered by name, then id.
-- ============================================================
create or replace function public.my_memberships()
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp as $$
declare
  v_uid    uuid := auth.uid();
  v_super  boolean;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  v_super := private.is_super_admin();

  with lg as (
    select l.id, l.name, l.organization_id, lm.role,
           private.effective_league_role(v_uid, l.id) as effective_role,
           coalesce(tm.teams, '[]'::jsonb) as teams
      from public.leagues l
      join public.organizations o on o.id = l.organization_id and o.deleted_at is null
      left join public.league_memberships lm
        on lm.league_id = l.id and lm.user_id = v_uid
      left join public.organization_memberships om
        on om.organization_id = l.organization_id and om.user_id = v_uid
      left join lateral (
        select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'role', m.role)
                         order by t.name, t.id) as teams
          from public.team_memberships m
          join public.teams t on t.id = m.team_id
         where m.user_id = v_uid and t.league_id = l.id and t.deleted_at is null
      ) tm on true
     where l.deleted_at is null
       and (v_super or lm.role is not null or tm.teams is not null or om.role is not null)
  ), og as (
    select o.id, o.name, om.role
      from public.organizations o
      left join public.organization_memberships om
        on om.organization_id = o.id and om.user_id = v_uid
     where o.deleted_at is null
       and (v_super or om.role is not null
            or exists (select 1 from lg where lg.organization_id = o.id))
  )
  select jsonb_build_object(
           'is_super_admin', v_super,
           'organizations', coalesce(
             (select jsonb_agg(jsonb_build_object('id', og.id, 'name', og.name, 'role', og.role)
                               order by og.name, og.id)
                from og),
             '[]'::jsonb),
           'leagues', coalesce(
             (select jsonb_agg(jsonb_build_object(
                                 'id',              lg.id,
                                 'name',            lg.name,
                                 'organization_id', lg.organization_id,
                                 'role',            lg.role,
                                 'effective_role',  lg.effective_role,
                                 'role_source',     case when lg.effective_role is null then null
                                                         when lg.role is not distinct from lg.effective_role then 'direct'
                                                         else 'organization' end,
                                 'teams',           lg.teams)
                               order by lg.name, lg.id)
                from lg),
             '[]'::jsonb))
    into v_result;

  return v_result;
end;
$$;

-- ============================================================
-- Grants: callable RPCs for authenticated only.
-- ============================================================
revoke all on function
  public.create_organization(text),
  public.create_organization_with_league(text, text, text),
  public.create_league(uuid, text, text),
  public.set_organization_role(uuid, uuid, text),
  public.remove_organization_member(uuid, uuid),
  public.organization_members(uuid),
  public.league_members(uuid),
  public.my_memberships()
  from public, anon;

grant execute on function
  public.create_organization(text),
  public.create_organization_with_league(text, text, text),
  public.create_league(uuid, text, text),
  public.set_organization_role(uuid, uuid, text),
  public.remove_organization_member(uuid, uuid),
  public.organization_members(uuid),
  public.league_members(uuid),
  public.my_memberships()
  to authenticated;
