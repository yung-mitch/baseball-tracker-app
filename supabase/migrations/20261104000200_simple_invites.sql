-- ============================================================
-- Simple leagues (v2), Task 2: the invite ladder
-- (docs/superpowers/specs/2026-11-04-simple-leagues-design.md, "Invites";
-- D-87). Replaces the interim invites of 20261104000100.
--
-- An invite is a code that grants one league role in one league. Anyone may
-- issue an invite at their own level or below:
--   owner   issues owner, scorer, viewer
--   scorer  issues scorer, viewer
--   viewer  issues viewer
-- A super admin issues as an owner. Revoking: the creator or any owner.
-- Seeing (invites_select, so v_invites): the creator and the league's owners.
--
-- Kept from before: 1 to 500 uses, an expiry of more than 0 and at most 90
-- days, at most 20 open invites per creator, an 8-character code from an
-- alphabet without 0/O/1/I, never demote on redeem. A redemption adds a
-- league membership (or raises the role) and touches nothing else:
-- my_team_id is left alone. Dropped: organization and team scope, the
-- viewer-tier caps and the team switch.
--
-- Also: an invite stops working when its creator can no longer issue that
-- role (demoted or removed), checked again on redeem.
-- ============================================================

-- ============================================================
-- 1. Take the old shape down: the view and the read policy first (they read
--    the columns and the helper), then the old overloads and helpers.
-- ============================================================
drop view public.v_invites;
drop policy invites_select on public.invites;

drop function public.create_invite(uuid, uuid, uuid, text, int, interval);
drop function private.caller_can_manage_invite(uuid, uuid, uuid, text);
drop function private.can_issue_invite(uuid, uuid, uuid, uuid, text);
drop function private.invite_issuer_tier(uuid, uuid, uuid, uuid, text);

-- ============================================================
-- 2. invites: league scope only. The organization and team columns, their
--    foreign keys and indexes go; league_id is required again; the scope
--    check shrinks to the three roles.
-- ============================================================
alter table public.invites drop constraint invites_role_matches_scope;
alter table public.invites drop constraint if exists invites_team_in_league;
alter table public.invites drop column organization_id;
alter table public.invites drop column team_id;
alter table public.invites alter column league_id set not null;
alter table public.invites add constraint invites_role_check
  check (role in ('owner','scorer','viewer'));

comment on column public.invites.role is
  'The league role the invite grants: owner, scorer or viewer. Issued at the creator''s level or below (private.can_issue_invite).';

-- ============================================================
-- 3. The ladder.
--   private.league_role_rank(role)      viewer 1, scorer 2, owner 3; else null.
--   private.can_issue_invite(league, role)
--                                       whether the CALLER may issue that role
--                                       here: their rank is at least the
--                                       role's. An owner or super admin
--                                       counts as an owner. Pinned to the
--                                       caller (no user argument), so clients
--                                       may call it.
--   private.invite_creator_can_grant(user, league, role)
--                                       the same for a named user, for the
--                                       re-check on redeem. Takes a user, so
--                                       not executable by clients.
-- ============================================================
create function private.league_role_rank(p_role text)
returns int language sql immutable
set search_path = public, pg_temp as $$
  select case p_role when 'viewer' then 1 when 'scorer' then 2 when 'owner' then 3 end;
$$;

create function private.can_issue_invite(p_league uuid, p_role text)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(
    private.league_role_rank(p_role) is not null
    and exists (select 1 from public.leagues l where l.id = p_league)
    and coalesce(
          case when private.is_league_owner(p_league) then 3
               else private.league_role_rank(private.league_role(p_league)) end,
          0) >= private.league_role_rank(p_role),
    false);
$$;

create function private.invite_creator_can_grant(p_user uuid, p_league uuid, p_role text)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(
    private.league_role_rank(p_role) is not null
    and exists (select 1 from public.leagues l where l.id = p_league)
    and coalesce(
          case when coalesce((select p.is_super_admin from public.profiles p where p.id = p_user), false)
                 then 3
               else private.league_role_rank(
                      (select m.role from public.league_memberships m
                        where m.league_id = p_league and m.user_id = p_user)) end,
          0) >= private.league_role_rank(p_role),
    false);
$$;

revoke all on function private.league_role_rank(text), private.invite_creator_can_grant(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function private.can_issue_invite(uuid, text) from public, anon;
grant execute on function private.can_issue_invite(uuid, text) to authenticated;

-- ============================================================
-- 4. Who sees an invite: its creator and the league's owners (super admins
--    included).
-- ============================================================
create policy invites_select on public.invites for select to authenticated
  using (created_by = (select auth.uid()) or private.is_league_owner(league_id));

-- ============================================================
-- 5. create_invite(p_league, p_role, p_max_uses, p_expires_in)
--
-- Checks, in order: signed in (42501); the role is owner, scorer or viewer,
-- 1 to 500 uses, an expiry of more than 0 and at most 90 days (22023); the
-- league is live (P0002); the ladder (42501); at most 20 open invites per
-- creator (22023; the profile row is locked first, so two concurrent calls
-- cannot both take the 20th place).
-- ============================================================
create function public.create_invite(
  p_league     uuid,
  p_role       text,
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
  if p_role is null or p_role not in ('owner','scorer','viewer') then
    raise exception '% is not a league role', p_role using errcode = '22023';
  end if;
  if p_max_uses is null or p_max_uses not between 1 and 500 then
    raise exception 'max_uses must be between 1 and 500' using errcode = '22023';
  end if;
  if p_expires_in is null or p_expires_in <= interval '0' or p_expires_in > interval '90 days' then
    raise exception 'expiry must be more than 0 and at most 90 days' using errcode = '22023';
  end if;
  if p_league is null
     or not exists (select 1 from public.leagues l where l.id = p_league and l.deleted_at is null) then
    raise exception 'league % not found', p_league using errcode = 'P0002';
  end if;
  if not private.can_issue_invite(p_league, p_role) then
    raise exception 'not allowed to create a % invite here', p_role using errcode = '42501';
  end if;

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
      insert into public.invites (code, league_id, role, created_by, expires_at, max_uses)
      values (v_code, p_league, p_role, v_uid, now() + p_expires_in, p_max_uses)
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
-- 6. redeem_invite(p_code) -> {league_id, role, changed}
--
-- The code is trimmed and upper-cased. Refused (22023) when unknown, revoked,
-- expired, used up, for a deleted league, or when its creator can no longer
-- issue that role. Otherwise the caller gets a league membership with the
-- invite's role, or keeps a role that is already as high or higher: never a
-- demotion, then changed is false and no use is counted. my_team_id is not
-- touched.
-- ============================================================
create or replace function public.redeem_invite(p_code text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_inv     public.invites;
  v_current text;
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
  if not exists (select 1 from public.leagues l where l.id = v_inv.league_id and l.deleted_at is null) then
    raise exception 'this invite is for a league that no longer exists' using errcode = '22023';
  end if;
  if v_inv.created_by is not null
     and not private.invite_creator_can_grant(v_inv.created_by, v_inv.league_id, v_inv.role) then
    raise exception 'this invite is no longer valid: its creator can no longer grant that role'
      using errcode = '22023';
  end if;

  select m.role into v_current from public.league_memberships m
   where m.league_id = v_inv.league_id and m.user_id = v_uid;
  v_changed := coalesce(private.league_role_rank(v_current), 0) < private.league_role_rank(v_inv.role);
  if v_changed then
    insert into public.league_memberships (league_id, user_id, role)
    values (v_inv.league_id, v_uid, v_inv.role)
    on conflict (league_id, user_id) do update set role = excluded.role;
    update public.invites set use_count = use_count + 1 where id = v_inv.id;
  end if;

  return jsonb_build_object('league_id', v_inv.league_id,
                            'role',      case when v_changed then v_inv.role else v_current end,
                            'changed',   v_changed);
end;
$$;

-- revoke_invite(p_invite): unchanged since 20261104000100 (the creator, or
-- any owner of the league; a super admin counts as an owner).

-- ============================================================
-- 7. v_invites: the invites list, without organization or team columns.
--    security_invoker, so invites_select decides the rows. Filter by
--    league_id.
-- ============================================================
create view public.v_invites with (security_invoker = true) as
select i.id,
       i.league_id,
       i.code,
       i.role,
       i.created_by,
       p.display_name as created_by_name,
       i.expires_at,
       i.max_uses,
       i.use_count,
       i.revoked_at,
       i.created_at
  from public.invites i
  left join public.profiles p on p.id = i.created_by
 order by i.created_at desc, i.id;

revoke all on public.v_invites from public, anon, authenticated;
grant select on public.v_invites to authenticated;

-- ============================================================
-- Grants: callable RPCs for authenticated only.
-- ============================================================
revoke all on function public.create_invite(uuid, text, int, interval) from public, anon;
grant execute on function public.create_invite(uuid, text, int, interval) to authenticated;
