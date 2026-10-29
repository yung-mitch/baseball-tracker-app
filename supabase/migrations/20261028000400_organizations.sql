-- ============================================================
-- Phase 8, Task 1: organizations, the migration of existing leagues, and the
-- effective league role (spec Phase 8, 8.1; D-74, D-78).
--
-- An organization sits above leagues. Every league belongs to exactly one
-- organization (G2) and never moves to another (G3). An organization role
-- acts in every league of the organization (G1):
--   owner  -> commissioner
--   admin  -> league_admin
--   viewer -> viewer
-- private.league_role(league) now returns the higher of the caller's direct
-- league role and that mapped role, so every policy and RPC built on it
-- (is_league_staff, is_commissioner, is_team_manager, is_team_staff,
-- can_score_game, ...) follows. The helpers that read league_memberships
-- directly instead of going through league_role are changed too:
-- is_league_member, shares_league and can_issue_invite.
--
-- Roles are per scope (G5): every helper resolves the role for the exact
-- league or organization asked about. Nothing computes a highest role
-- anywhere.
--
-- Also here:
--   * teams.viewer_invites_enabled (G6; used by the invite ladder, Task 3);
--   * the last-commissioner guard is removed from set_league_role and
--     remove_league_member (G8). The last-owner guard that replaces it lives
--     in the organization RPCs (Task 2);
--   * create_league keeps its signature until Task 2 and now also creates the
--     league's organization, with the caller as owner;
--   * league_accounts stays, readable as before, until Task 2 drops it (its
--     rows are copied to organization_accounts here).
--
-- Transitional (D-74): leagues_transitional_organization gives a league
-- inserted with no organization_id, by a session with no signed-in user
-- (SQL, the seed, the pgTAP fixtures), an organization of its own. Signed-in
-- paths must name the organization.
-- ============================================================

-- ============================================================
-- 1. organizations
-- ============================================================
create table public.organizations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  slug       text unique,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- 1 to 100 characters, stored trimmed with the JS trim set.
  constraint organizations_name_length check (
    name = btrim(name, E' \t\n\u000b\f\r                 　﻿')
    and char_length(name) between 1 and 100)
);

create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

comment on table public.organizations is
  'The level above leagues (Phase 8). Every league belongs to one (leagues.organization_id). Written only by RPCs and SQL.';

-- ============================================================
-- 2. organization_memberships
-- ============================================================
create table public.organization_memberships (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  role            text not null
                    constraint organization_memberships_role_check
                    check (role in ('owner','admin','viewer')),
  created_at      timestamptz not null default now(),
  primary key (organization_id, user_id)
);

create index on public.organization_memberships (user_id);

comment on column public.organization_memberships.role is
  'owner acts as commissioner, admin as league_admin, viewer as viewer in every league of the organization (private.league_role).';

-- ============================================================
-- 3. organization_accounts: one plan and billing row per organization
--    (G7). Same fields and rules as league_accounts.
-- ============================================================
create table public.organization_accounts (
  organization_id      uuid primary key references public.organizations(id) on delete cascade,
  plan                 text not null default 'free'
                         check (plan in ('free','standard','premium')),
  status               text not null default 'active'
                         check (status in ('active','past_due','cancelled')),
  billing_contact_name text,
  billing_email        text,
  notes                text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create trigger organization_accounts_set_updated_at
  before update on public.organization_accounts
  for each row execute function public.set_updated_at();

-- plan and status are super admin only, as on league_accounts (M1 in
-- 20261023000400_phase1_hardening.sql).
create function public.organization_accounts_billing_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and not private.is_super_admin() then
    raise exception 'only a super admin may change an organization''s plan or account status' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger organization_accounts_billing_guard
  before update on public.organization_accounts
  for each row
  when (new.plan is distinct from old.plan or new.status is distinct from old.status)
  execute function public.organization_accounts_billing_guard();

-- ============================================================
-- 4. New columns on leagues and teams.
--    organization_id is nullable until the backfill in section 6.
-- ============================================================
alter table public.leagues
  add column organization_id uuid references public.organizations(id);

create index on public.leagues (organization_id);

alter table public.teams
  add column viewer_invites_enabled boolean not null default true;

comment on column public.teams.viewer_invites_enabled is
  'G6: when false, team viewers and team admins may not issue viewer invites for this team, and their open ones stop working (Task 3).';

-- ============================================================
-- 5. Creating an organization for a league.
--
-- private.new_league_organization(league name, slug, created_by) makes an
-- organization named after the league, with a default account, and returns
-- its id. The name is trimmed (the trim set) and cut to 100 characters; a
-- blank name becomes 'Organization'. The slug is kept unless another
-- organization already has it. Used by the backfill, the transitional
-- default and create_league. No members are added here.
--
-- private.migrate_leagues_to_organizations() is the data migration: every
-- league with no organization gets one (named after it, created by the
-- league's creator), its commissioners become owners, and its league_accounts
-- row is copied to the organization's account. Returns how many leagues it
-- migrated; a second run finds none. The pgTAP test 36 runs it again on a
-- league created the old way.
--
-- Neither is executable by clients.
-- ============================================================
create function private.new_league_organization(p_league_name text, p_slug text, p_created_by uuid)
returns uuid
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_name text := btrim(coalesce(p_league_name, ''), E' \t\n\u000b\f\r                 　﻿');
  v_org  uuid;
begin
  v_name := btrim(left(v_name, 100), E' \t\n\u000b\f\r                 　﻿');
  if v_name = '' then
    v_name := 'Organization';
  end if;

  insert into public.organizations (name, slug, created_by)
  values (v_name,
          case when p_slug is not null
                    and not exists (select 1 from public.organizations o where o.slug = p_slug)
               then p_slug end,
          p_created_by)
  returning id into v_org;

  insert into public.organization_accounts (organization_id) values (v_org);
  return v_org;
end;
$$;

create function private.migrate_leagues_to_organizations()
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

    update public.organization_accounts oa
       set plan                 = a.plan,
           status               = a.status,
           billing_contact_name = a.billing_contact_name,
           billing_email        = a.billing_email,
           notes                = a.notes
      from public.league_accounts a
     where a.league_id = l.id and oa.organization_id = v_org;

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function private.new_league_organization(text, text, uuid),
                       private.migrate_leagues_to_organizations()
  from public, anon, authenticated;

-- ============================================================
-- 6. Migrate the existing leagues, then require an organization.
-- ============================================================
select private.migrate_leagues_to_organizations();

alter table public.leagues alter column organization_id set not null;

comment on column public.leagues.organization_id is
  'The league''s organization (G2). Cannot change after insert (G3, leagues_organization_immutable).';

-- ============================================================
-- 7. Guards on leagues.organization_id.
--
-- leagues_organization_immutable: a league never moves to another
-- organization, for every writer, the service role and SQL included
-- (42501). Writing the same value is not a move, and neither is giving a
-- league with no organization its first one (the backfill; the column is NOT
-- NULL, so only a test that drops the constraint can make that case again).
--
-- leagues_transitional_organization (D-74, transitional): an insert with no
-- organization_id by a session with no signed-in user gets a new
-- organization of its own (named after the league, default account, no
-- members), so SQL fixtures and the seed that insert leagues directly keep
-- working. With a signed-in user it does nothing, so an RPC must name the
-- organization (and a client insert is refused by RLS anyway). Its name
-- sorts after leagues_settings_guard (BEFORE row triggers fire in name
-- order), so it sees the name already trimmed and checked.
-- ============================================================
create function public.leagues_organization_immutable()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  raise exception 'a league cannot move to another organization' using errcode = '42501';
end;
$$;

create trigger leagues_organization_immutable
  before update of organization_id on public.leagues
  for each row
  when (old.organization_id is not null
        and new.organization_id is distinct from old.organization_id)
  execute function public.leagues_organization_immutable();

create function public.leagues_transitional_organization()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if new.organization_id is null and auth.uid() is null then
    new.organization_id := private.new_league_organization(new.name, new.slug, new.created_by);
  end if;
  return new;
end;
$$;

create trigger leagues_transitional_organization
  before insert on public.leagues
  for each row execute function public.leagues_transitional_organization();

revoke all on function public.organization_accounts_billing_guard(),
                       public.leagues_organization_immutable(),
                       public.leagues_transitional_organization()
  from public, anon, authenticated;

-- ============================================================
-- 8. Organization helpers.
--
-- Same contract as the other private.* helpers: security definer, stable,
-- search_path pinned; booleans are never null and are false for unknown
-- ids, a super admin included. A super admin counts as owner and member of
-- any organization that exists; org_role, like league_role, returns only the
-- stored role.
-- ============================================================
create function private.org_role(p_org uuid)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  select m.role from public.organization_memberships m
   where m.organization_id = p_org and m.user_id = auth.uid();
$$;

create function private.org_of_league(p_league uuid)
returns uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select l.organization_id from public.leagues l where l.id = p_league;
$$;

create function private.is_org_member(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.org_role(p_org) is not null
      or (private.is_super_admin()
          and exists (select 1 from public.organizations o where o.id = p_org));
$$;

create function private.is_org_owner(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.org_role(p_org) = 'owner', false)
      or (private.is_super_admin()
          and exists (select 1 from public.organizations o where o.id = p_org));
$$;

-- May the caller read the organization row (its name)? Its members, and
-- members of any of its leagues (league, team or organization role).
create function private.can_read_org(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.is_org_member(p_org)
      or exists (select 1 from public.leagues l
                  where l.organization_id = p_org and private.is_league_member(l.id));
$$;

revoke all on function private.org_role(uuid), private.org_of_league(uuid),
                       private.is_org_member(uuid), private.is_org_owner(uuid),
                       private.can_read_org(uuid)
  from public, anon;
grant execute on function private.org_role(uuid), private.org_of_league(uuid),
                          private.is_org_member(uuid), private.is_org_owner(uuid),
                          private.can_read_org(uuid)
  to authenticated;

-- ============================================================
-- 9. The effective league role.
--
-- private.effective_league_role(user, league): the higher of the user's
-- direct league role and the role mapped from their role in the league's
-- organization (owner -> commissioner, admin -> league_admin, viewer ->
-- viewer), ranked commissioner > league_admin > viewer; null when neither
-- exists. Parameterized by user so can_issue_invite can check an invite's
-- creator; not executable by clients (it would let anyone probe another
-- user's roles).
--
-- private.league_role(league) is that for the caller. Same signature, so
-- every policy and helper that calls it follows.
-- ============================================================
create function private.effective_league_role(p_user uuid, p_league uuid)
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
            join public.organization_memberships om
              on om.organization_id = l.organization_id and om.user_id = p_user
           where l.id = p_league) r
   order by array_position(array['viewer','league_admin','commissioner'], r.role) desc nulls last
   limit 1;
$$;

revoke all on function private.effective_league_role(uuid, uuid) from public, anon, authenticated;

create or replace function private.league_role(p_league uuid)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  select private.effective_league_role(auth.uid(), p_league);
$$;

-- A member of the league: any effective league role (so an organization
-- viewer is one), a team role on one of its teams, or a super admin.
create or replace function private.is_league_member(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.league_role(p_league) is not null
      or exists (select 1 from public.team_memberships m
                   join public.teams t on t.id = m.team_id
                  where t.league_id = p_league and m.user_id = auth.uid())
      or (private.is_super_admin()
          and exists (select 1 from public.leagues l where l.id = p_league));
$$;

-- The leagues a user is a member of: a league role, a team role on one of
-- its teams, or a role in its organization. Not executable by clients.
create function private.leagues_of_user(p_user uuid)
returns setof uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select m.league_id from public.league_memberships m where m.user_id = p_user
  union
  select t.league_id from public.team_memberships m
    join public.teams t on t.id = m.team_id where m.user_id = p_user
  union
  select l.id from public.organization_memberships om
    join public.leagues l on l.organization_id = om.organization_id where om.user_id = p_user;
$$;

revoke all on function private.leagues_of_user(uuid) from public, anon, authenticated;

-- Profile visibility: the caller and the user are members of a common
-- league (by any route, private.leagues_of_user), or of a common
-- organization.
create or replace function private.shares_league(p_user uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (select 1
                   from private.leagues_of_user(auth.uid()) as mine(league_id)
                   join private.leagues_of_user(p_user) as theirs(league_id) using (league_id))
      or exists (select 1
                   from public.organization_memberships a
                   join public.organization_memberships b on b.organization_id = a.organization_id
                  where a.user_id = auth.uid() and b.user_id = p_user);
$$;

-- can_issue_invite: unchanged except that the league role is the user's
-- effective one, so an organization owner may issue what a commissioner
-- may, and an organization admin what a league admin may. The invite
-- ladder (Task 3) replaces this table.
create or replace function private.can_issue_invite(p_user uuid, p_league uuid, p_team uuid, p_role text)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  with ctx as (
    select
      exists (select 1 from public.leagues l where l.id = p_league) as league_exists,
      coalesce((select p.is_super_admin from public.profiles p where p.id = p_user), false) as is_super,
      private.effective_league_role(p_user, p_league) as league_role,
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

-- ============================================================
-- 10. RLS and grants on the new tables.
--
-- organizations: read by its members and by members of any of its leagues
-- (they see the organization's name). organization_memberships: read by the
-- organization's members only. organization_accounts: read and written by
-- owners and super admins only (plan and status: super admin, by the guard
-- above). No client INSERT or UPDATE on organizations or memberships: the
-- organization RPCs write them (Task 2). No DELETE anywhere (soft delete).
-- ============================================================
alter table public.organizations            enable row level security;
alter table public.organization_memberships enable row level security;
alter table public.organization_accounts    enable row level security;

create policy organizations_select on public.organizations for select to authenticated
  using (private.can_read_org(id));

create policy organization_memberships_select on public.organization_memberships for select to authenticated
  using (private.is_org_member(organization_id));

create policy organization_accounts_select on public.organization_accounts for select to authenticated
  using (private.is_org_owner(organization_id));
create policy organization_accounts_update on public.organization_accounts for update to authenticated
  using (private.is_org_owner(organization_id)) with check (private.is_org_owner(organization_id));

revoke all on public.organizations, public.organization_memberships, public.organization_accounts
  from anon, authenticated;
grant select on public.organizations, public.organization_memberships to authenticated;
grant select, update on public.organization_accounts to authenticated;

-- ============================================================
-- 11. G8: no last-commissioner guard. A league may be left without a direct
-- commissioner: its organization's owners act as one. Everything else is
-- as before (20261023000300 and, for remove_league_member, I3 in
-- 20261023000400): league staff required (or yourself, to leave), and only
-- a commissioner (effective role, or super admin) grants, changes or
-- removes a commissioner. The league row is still locked, so concurrent
-- role changes in one league queue.
-- ============================================================
create or replace function public.set_league_role(p_league uuid, p_user uuid, p_role text)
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

  insert into public.league_memberships (league_id, user_id, role)
  values (p_league, p_user, p_role)
  on conflict (league_id, user_id) do update set role = excluded.role;
end;
$$;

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

  delete from public.league_memberships m
   where m.league_id = p_league and m.user_id = p_user;

  delete from public.team_memberships m
   using public.teams t
   where t.id = m.team_id and t.league_id = p_league and m.user_id = p_user;
end;
$$;

-- ============================================================
-- 12. create_league (same signature; Task 2 replaces it with
-- create_league(p_organization, ...) and create_organization_with_league).
--
-- As before (20261026000100), plus: the league gets a new organization named
-- after it, with its account, and the caller becomes its owner as well as
-- the league's commissioner. The name length is checked here (22023, the
-- leagues_settings_guard message), before the organization is made, so a
-- long name still gets that error rather than the organization CHECK.
-- ============================================================
create or replace function public.create_league(p_name text, p_timezone text default 'America/New_York')
returns uuid
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_name    text := btrim(p_name, E' \t\n\u000b\f\r                 　﻿');
  v_org     uuid;
  v_league  uuid;
  v_ruleset uuid;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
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

  v_org := private.new_league_organization(v_name, null, v_uid);

  insert into public.organization_memberships (organization_id, user_id, role)
  values (v_org, v_uid, 'owner');

  insert into public.leagues (name, timezone, created_by, organization_id)
  values (v_name, p_timezone, v_uid, v_org)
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
