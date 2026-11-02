-- ============================================================
-- Phase 8, Task 3: invites by the role ladder, the viewer-invite caps and the
-- per-team viewer-invite switch (spec Phase 8, 8.3; G6, G9; D-75).
--
-- An invite's scope is one of three:
--   organization  organization_id set, no league, no team; grants owner,
--                 admin or viewer of the organization;
--   league        league_id set, no team; grants commissioner, league_admin
--                 or viewer of the league;
--   team          league_id and team_id set; grants manager, team_admin or
--                 viewer of the team.
--
-- Who may issue which invite is the table in spec 8.3, held in one place,
-- private.invite_issuer_tier. Its answer is the tier the issuer issues it as:
--   'staff'        by a staff right (super admin; organization owner or
--                  admin; commissioner or league admin, by effective league
--                  role; the team's manager). No extra caps.
--   'team_admin'   only as the team's team_admin (team viewer invites).
--   'team_viewer'  only as the team's viewer (team viewer invites).
--   null           not at all.
-- The two viewer tiers carry the G6 caps (a team viewer's invite is single
-- use, a team admin's has at most 10 uses, both last at most 14 days) and
-- need the team's viewer_invites_enabled switch on. Anyone may hold at most 20
-- open invites. Cap refusals are 22023; the switch refusal is 55000 "viewer
-- invites are turned off for this team" (the phrase is pinned in pgTAP 38).
--
-- Roles are per scope (G5): every tier is resolved for the exact
-- organization, league or team of the invite.
--
-- Also here:
--   * create_invite takes (p_scope_org, p_league, p_team, p_role, p_max_uses,
--     p_expires_in), every argument with a default (p_role defaults to null
--     and is refused when missing). The old (uuid, text, uuid, int, interval)
--     signature is dropped; supabase-js calls by name, so the app's
--     {p_league, p_role, p_team, ...} call works unchanged.
--   * redeem_invite learns the organization scope, refuses a viewer-issued
--     invite while its team's switch is off, and returns
--     {organization_id, league_id, team_id, role, changed}.
--   * revoke_invite learns the organization scope.
--   * invites_select and v_invites: an invite is seen by its creator and by
--     staff who could issue it (the 'staff' tier). A team viewer or team
--     admin sees only their own invites, never another parent's code.
--     private.caller_can_issue_invite is replaced by
--     private.caller_can_manage_invite.
-- ============================================================

-- ============================================================
-- 1. invites: the organization scope.
-- ============================================================
alter table public.invites
  add column organization_id uuid references public.organizations(id) on delete cascade;

alter table public.invites alter column league_id drop not null;

alter table public.invites drop constraint invites_role_matches_scope;
alter table public.invites add constraint invites_role_matches_scope check (
  (organization_id is not null and league_id is null and team_id is null
     and role in ('owner','admin','viewer'))
  or
  (organization_id is null and league_id is not null and team_id is null
     and role in ('commissioner','league_admin','viewer'))
  or
  (organization_id is null and league_id is not null and team_id is not null
     and role in ('manager','team_admin','viewer'))
);

create index on public.invites (organization_id);

comment on column public.invites.organization_id is
  'Set only for an organization invite (owner, admin or viewer of the organization); league_id and team_id are then null (invites_role_matches_scope).';

-- ============================================================
-- 2. The ladder (spec 8.3).
--
-- private.invite_issuer_tier(user, org, league, team, role): the tier
-- (above) at which p_user may issue an invite for p_role at this scope, or
-- null. The scope is the organization when p_org is given, else the league
-- (p_team null) or the team. Organization roles are the stored role in that
-- organization (owner > admin > viewer); league roles are effective
-- (private.effective_league_role), so an organization owner issues what a
-- commissioner may and an organization admin what a league admin may, in
-- every league of the organization. A soft-deleted organization grants
-- nothing. A super admin may issue anything in an organization or league
-- that exists.
--
--   organization owner    owner, admin, viewer of the organization
--   organization admin    admin, viewer of the organization
--   commissioner          commissioner, league_admin, league viewer,
--                         manager, team_admin, team viewer
--   league admin          the same without commissioner
--   team manager          team_admin, team viewer (own team)
--   team admin            team viewer (own team)        -> 'team_admin'
--   team viewer           team viewer (own team)        -> 'team_viewer'
--   organization viewer, league viewer: nothing
--
-- private.can_issue_invite(user, org, league, team, role) is whether the
-- tier is not null. Both take a user argument (redeem_invite re-checks the
-- invite's creator), so neither is executable by clients.
-- ============================================================
drop policy invites_select on public.invites;
drop function private.caller_can_issue_invite(uuid, uuid, text);
drop function private.can_issue_invite(uuid, uuid, uuid, text);

create function private.invite_issuer_tier(p_user uuid, p_org uuid, p_league uuid, p_team uuid, p_role text)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  with ctx as (
    select
      coalesce((select p.is_super_admin from public.profiles p where p.id = p_user), false) as is_super,
      exists (select 1 from public.organizations o
               where o.id = p_org and o.deleted_at is null) as org_live,
      (select m.role
         from public.organization_memberships m
         join public.organizations o on o.id = m.organization_id and o.deleted_at is null
        where m.organization_id = p_org and m.user_id = p_user) as org_role,
      exists (select 1 from public.leagues l where l.id = p_league) as league_exists,
      private.effective_league_role(p_user, p_league) as league_role,
      (select m.role from public.team_memberships m
         join public.teams t on t.id = m.team_id and t.league_id = p_league
        where m.team_id = p_team and m.user_id = p_user) as team_role
  )
  select case
           -- Organization scope.
           when p_org is not null then
             case
               when p_league is not null or p_team is not null or not ctx.org_live then null
               when ctx.is_super then 'staff'
               when p_role = 'owner' and ctx.org_role = 'owner' then 'staff'
               when p_role in ('admin','viewer') and ctx.org_role in ('owner','admin') then 'staff'
             end
           when not ctx.league_exists then null
           when ctx.is_super then 'staff'
           -- League scope.
           when p_team is null then
             case
               when p_role = 'commissioner' and ctx.league_role = 'commissioner' then 'staff'
               when p_role in ('league_admin','viewer')
                    and ctx.league_role in ('commissioner','league_admin') then 'staff'
             end
           -- Team scope.
           else
             case
               when p_role = 'manager'
                    and ctx.league_role in ('commissioner','league_admin') then 'staff'
               when p_role in ('team_admin','viewer')
                    and (ctx.league_role in ('commissioner','league_admin')
                         or ctx.team_role = 'manager') then 'staff'
               when p_role = 'viewer' and ctx.team_role = 'team_admin' then 'team_admin'
               when p_role = 'viewer' and ctx.team_role = 'viewer'     then 'team_viewer'
             end
         end
    from ctx;
$$;

create function private.can_issue_invite(p_user uuid, p_org uuid, p_league uuid, p_team uuid, p_role text)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.invite_issuer_tier(p_user, p_org, p_league, p_team, p_role) is not null;
$$;

revoke all on function private.invite_issuer_tier(uuid, uuid, uuid, uuid, text),
                       private.can_issue_invite(uuid, uuid, uuid, uuid, text)
  from public, anon, authenticated;

-- May the caller manage (see and, with revoke_invite's own rule, revoke)
-- this invite as staff? The 'staff' tier for the caller. Pinned to the
-- caller, so it is safe for clients (it backs the invites read policy).
create function private.caller_can_manage_invite(p_org uuid, p_league uuid, p_team uuid, p_role text)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.invite_issuer_tier(auth.uid(), p_org, p_league, p_team, p_role) = 'staff', false);
$$;

revoke all on function private.caller_can_manage_invite(uuid, uuid, uuid, text) from public, anon;
grant execute on function private.caller_can_manage_invite(uuid, uuid, uuid, text) to authenticated;

-- An invite (code included) is seen by its creator and by staff who could
-- issue it now: the team's manager, league staff, organization owners and
-- admins (by the ladder) and super admins. Not by a team viewer or team
-- admin who did not create it.
create policy invites_select on public.invites for select to authenticated
  using (created_by = (select auth.uid())
         or private.caller_can_manage_invite(organization_id, league_id, team_id, role));

-- ============================================================
-- 3. create_invite(p_scope_org, p_league, p_team, p_role, p_max_uses,
--    p_expires_in).
--
-- Exactly one scope: p_scope_org alone (an organization invite), or
-- p_league with or without p_team (a league or team invite); 22023
-- otherwise. The role must fit the scope (22023). Limits for everyone: 1 to
-- 500 uses and an expiry of more than 0 and at most 90 days (22023). The
-- organization must be live, the league live (P0002), and the team a live
-- team of the league (22023).
--
-- Then, in this order:
--   1. the ladder (private.invite_issuer_tier): 42501 when null;
--   2. a viewer tier while the team's viewer_invites_enabled is false:
--      55000 "viewer invites are turned off for this team";
--   3. the viewer-tier caps (22023): a team viewer's invite is single use; a
--      team admin's has at most 10 uses; both last at most 14 days;
--   4. at most 20 open invites per creator (unrevoked, unexpired, not used
--      up), 22023. The caller's profile row is locked first, so two
--      concurrent calls cannot both take the 20th place.
--
-- The code is 8 characters from an alphabet without 0/O/1/I, drawn from
-- gen_random_bytes (a bearer token, so not random()). 256 is a multiple of 32,
-- so `byte % 32` is unbiased. A collision on invites.code is retried.
-- ============================================================
drop function public.create_invite(uuid, text, uuid, int, interval);

create function public.create_invite(
  p_scope_org  uuid     default null,
  p_league     uuid     default null,
  p_team       uuid     default null,
  p_role       text     default null,
  p_max_uses   int      default 1,
  p_expires_in interval default '14 days')
returns table (id uuid, code text)
language plpgsql security definer
set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  c_alphabet   constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_uid        uuid := auth.uid();
  v_tier       text;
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

  -- One scope.
  if p_scope_org is not null and (p_league is not null or p_team is not null) then
    raise exception 'an invite has one scope: an organization, a league or a team' using errcode = '22023';
  end if;
  if p_scope_org is null and p_league is null then
    raise exception 'an invite needs an organization or a league' using errcode = '22023';
  end if;

  -- The role fits the scope.
  if p_scope_org is not null and p_role not in ('owner','admin','viewer') then
    raise exception '% is not an organization role', p_role using errcode = '22023';
  end if;
  if p_scope_org is null and p_team is null and p_role not in ('commissioner','league_admin','viewer') then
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

  -- The scope exists.
  if p_scope_org is not null then
    if not exists (select 1 from public.organizations o where o.id = p_scope_org and o.deleted_at is null) then
      raise exception 'organization % not found', p_scope_org using errcode = 'P0002';
    end if;
  else
    if not exists (select 1 from public.leagues l where l.id = p_league and l.deleted_at is null) then
      raise exception 'league % not found', p_league using errcode = 'P0002';
    end if;
    if p_team is not null
       and not exists (select 1 from public.teams t
                        where t.id = p_team and t.league_id = p_league and t.deleted_at is null) then
      raise exception 'team % is not a team in league %', p_team, p_league using errcode = '22023';
    end if;
  end if;

  -- 1. The ladder.
  v_tier := private.invite_issuer_tier(v_uid, p_scope_org, p_league, p_team, p_role);
  if v_tier is null then
    raise exception 'not allowed to create a % invite here', p_role using errcode = '42501';
  end if;

  if v_tier in ('team_admin','team_viewer') then
    -- 2. The team's switch.
    if not (select t.viewer_invites_enabled from public.teams t where t.id = p_team) then
      raise exception 'viewer invites are turned off for this team' using errcode = '55000';
    end if;
    -- 3. The viewer-tier caps.
    if v_tier = 'team_viewer' and p_max_uses <> 1 then
      raise exception 'a team viewer''s invite must be single use' using errcode = '22023';
    end if;
    if v_tier = 'team_admin' and p_max_uses > 10 then
      raise exception 'a team admin''s viewer invite may have at most 10 uses' using errcode = '22023';
    end if;
    if p_expires_in > interval '14 days' then
      raise exception 'a viewer-issued invite may last at most 14 days' using errcode = '22023';
    end if;
  end if;

  -- 4. At most 20 open invites per creator.
  perform 1 from public.profiles p where p.id = v_uid for no key update;
  if (select count(*) from public.invites i
       where i.created_by = v_uid
         and i.revoked_at is null
         and i.expires_at > now()
         and i.use_count < i.max_uses) >= 20 then
    raise exception 'you may have at most 20 open invites' using errcode = '22023';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_bytes   := extensions.gen_random_bytes(8);
    select string_agg(substr(c_alphabet, get_byte(v_bytes, i) % 32 + 1, 1), '' order by i)
      into v_code
      from generate_series(0, 7) as i;
    begin
      insert into public.invites (code, organization_id, league_id, team_id, role, created_by, expires_at, max_uses)
      values (v_code, p_scope_org, p_league, p_team, p_role, v_uid, now() + p_expires_in, p_max_uses)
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
-- 4. redeem_invite(p_code).
--
-- As before (20261023000300): the code is matched case-insensitively, with
-- surrounding whitespace trimmed; the row is locked (`for update`) so
-- concurrent redemptions queue; unknown, revoked, expired and used-up codes,
-- and codes for a deleted organization, league or team, are 22023.
--
-- The creator is re-checked against the ladder now (private.invite_issuer_tier
-- for the creator's current roles): no tier, or a viewer tier whose caps the
-- invite breaks, and the invite is dead (22023). When the creator's tier is a viewer tier ('team_admin' or 'team_viewer'),
-- the team's viewer_invites_enabled must be on: 55000 "viewer invites are
-- turned off for this team" otherwise (G6: turning it off makes open
-- viewer-issued invites unredeemable). An invite with no creator (service
-- role or seed, or a deleted profile) is not re-checked.
--
-- Never demotes, and a role already held or exceeded in the invite's scope
-- changes nothing and counts no use ({changed: false}):
--   organization  the stored organization role (viewer < admin < owner);
--   league        the effective league role, so an organization role
--                 counts (viewer < league_admin < commissioner);
--   team          the team role (viewer < team_admin < manager). League
--                 staff can still take a team role, which the app's Home
--                 uses.
-- Returns {organization_id, league_id, team_id, role, changed}: role is the
-- role the caller now holds there (the effective one for a league invite);
-- organization_id is the invite's organization, or the league's for a league
-- or team invite.
-- ============================================================
create or replace function public.redeem_invite(p_code text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_inv     public.invites;
  v_tier    text;
  v_org     uuid;
  v_current text;
  v_role    text;
  v_changed boolean;
  c_org     constant text[] := array['viewer','admin','owner'];
  c_league  constant text[] := array['viewer','league_admin','commissioner'];
  c_team    constant text[] := array['viewer','team_admin','manager'];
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

  if v_inv.organization_id is not null then
    if not exists (select 1 from public.organizations o
                    where o.id = v_inv.organization_id and o.deleted_at is null) then
      raise exception 'this invite is for an organization that no longer exists' using errcode = '22023';
    end if;
    v_org := v_inv.organization_id;
  else
    if not exists (select 1 from public.leagues l where l.id = v_inv.league_id and l.deleted_at is null)
       or (v_inv.team_id is not null
           and not exists (select 1 from public.teams t where t.id = v_inv.team_id and t.deleted_at is null)) then
      raise exception 'this invite is for a league or team that no longer exists' using errcode = '22023';
    end if;
    v_org := private.org_of_league(v_inv.league_id);
  end if;

  if v_inv.created_by is not null then
    v_tier := private.invite_issuer_tier(v_inv.created_by, v_inv.organization_id, v_inv.league_id,
                                         v_inv.team_id, v_inv.role);
    -- Dead when the creator could no longer issue it at all, or could issue
    -- it only at a viewer tier whose caps it breaks (a manager demoted to
    -- viewer keeps no 5-use invite).
    if v_tier is null
       or (v_tier = 'team_viewer' and v_inv.max_uses > 1)
       or (v_tier = 'team_admin' and v_inv.max_uses > 10)
       or (v_tier in ('team_admin','team_viewer')
           and v_inv.expires_at - v_inv.created_at > interval '14 days') then
      raise exception 'this invite is no longer valid: its creator can no longer grant that role'
        using errcode = '22023';
    end if;
    if v_tier in ('team_admin','team_viewer')
       and not (select t.viewer_invites_enabled from public.teams t where t.id = v_inv.team_id) then
      raise exception 'viewer invites are turned off for this team' using errcode = '55000';
    end if;
  end if;

  if v_inv.organization_id is not null then
    select m.role into v_current from public.organization_memberships m
     where m.organization_id = v_inv.organization_id and m.user_id = v_uid;
    v_changed := coalesce(array_position(c_org, v_current), 0) < array_position(c_org, v_inv.role);
    if v_changed then
      insert into public.organization_memberships (organization_id, user_id, role)
      values (v_inv.organization_id, v_uid, v_inv.role)
      on conflict (organization_id, user_id) do update set role = excluded.role;
    end if;
  elsif v_inv.team_id is null then
    v_current := private.effective_league_role(v_uid, v_inv.league_id);
    v_changed := coalesce(array_position(c_league, v_current), 0) < array_position(c_league, v_inv.role);
    if v_changed then
      insert into public.league_memberships (league_id, user_id, role)
      values (v_inv.league_id, v_uid, v_inv.role)
      on conflict (league_id, user_id) do update set role = excluded.role;
    end if;
  else
    select m.role into v_current from public.team_memberships m
     where m.team_id = v_inv.team_id and m.user_id = v_uid;
    v_changed := coalesce(array_position(c_team, v_current), 0) < array_position(c_team, v_inv.role);
    if v_changed then
      insert into public.team_memberships (team_id, user_id, role)
      values (v_inv.team_id, v_uid, v_inv.role)
      on conflict (team_id, user_id) do update set role = excluded.role;
    end if;
  end if;

  v_role := case when v_changed then v_inv.role else v_current end;

  if v_changed then
    update public.invites set use_count = use_count + 1 where id = v_inv.id;
  end if;

  return jsonb_build_object('organization_id', v_org,
                            'league_id',       v_inv.league_id,
                            'team_id',         v_inv.team_id,
                            'role',            v_role,
                            'changed',         v_changed);
end;
$$;

-- ============================================================
-- 5. revoke_invite(p_invite).
--
-- Allowed for the invite's creator, and:
--   organization invite  the organization's owners and admins (stored role
--                        in a live organization) and super admins;
--   league or team       league staff (effective role, so the
--                        organization's owners and admins too), and for a
--                        team invite the team's manager.
-- Revoking an already revoked invite keeps the first revoked_at.
-- ============================================================
create or replace function public.revoke_invite(p_invite uuid)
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
          or (v_inv.organization_id is not null
              and (coalesce(private.org_role(v_inv.organization_id) in ('owner','admin'), false)
                   or private.is_org_owner(v_inv.organization_id)))
          or (v_inv.organization_id is null and private.is_league_staff(v_inv.league_id))
          or (v_inv.team_id is not null and private.is_team_manager(v_inv.team_id))) then
    raise exception 'not allowed to revoke this invite' using errcode = '42501';
  end if;

  update public.invites set revoked_at = coalesce(revoked_at, now()) where id = p_invite;
end;
$$;

-- ============================================================
-- 6. v_invites: as before (20261024000100), plus organization_id. Still
-- security_invoker, so invites_select decides the rows. Filter by
-- league_id for a league's invites, or by organization_id for an
-- organization's.
-- ============================================================
drop view public.v_invites;

create view public.v_invites with (security_invoker = true) as
select i.id,
       i.organization_id,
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
-- Grants: callable RPCs for authenticated only.
-- ============================================================
revoke all on function
  public.create_invite(uuid, uuid, uuid, text, int, interval),
  public.redeem_invite(text),
  public.revoke_invite(uuid)
  from public, anon;

grant execute on function
  public.create_invite(uuid, uuid, uuid, text, int, interval),
  public.redeem_invite(text),
  public.revoke_invite(uuid)
  to authenticated;

comment on column public.teams.viewer_invites_enabled is
  'G6: when false, team viewers and team admins may not issue viewer invites for this team (create_invite, 55000), and their open ones cannot be redeemed (redeem_invite, 55000). Written by the team''s manager and league staff (teams_update).';
