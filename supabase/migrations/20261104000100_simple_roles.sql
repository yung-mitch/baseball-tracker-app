-- ============================================================
-- Simple leagues (v2), Task 1: owner / scorer / viewer, and nothing above
-- the league (docs/superpowers/specs/2026-11-04-simple-leagues-design.md,
-- "People and roles"; D-86).
--
-- One role per user per league, on league_memberships:
--   owner   everything in the league;
--   scorer  scores any game of the league (start, pitches, plays, subs,
--           undo, end, lineups of either team); nothing else;
--   viewer  reads the league.
-- The original owner is the league's creator (leagues.created_by): they can't
-- be demoted, removed or leave (55000 "original owner: ..."), and they alone
-- (or a super admin) soft-delete or restore the league. A super admin is
-- owner-equivalent in every league but never the original owner.
-- league_memberships.my_team_id is each member's optional default team.
--
-- Dropped: organizations, organization_memberships, organization_accounts,
-- leagues.organization_id and its triggers, every organization helper and
-- RPC, team_memberships with set_team_role and remove_team_member,
-- transfer_player, teams.viewer_invites_enabled.
--
-- The existing helpers keep their names and signatures, so every policy,
-- guard and RPC built on them follows without being rewritten:
--   is_league_staff, is_commissioner, is_manager_in_league   = owner
--   is_team_manager(team), can_edit_player(player)           = owner of its league
--   is_team_staff(team), can_score_game(game)                = scorer or owner
--   can_edit_lineup(game, team)                              = scorer or owner,
--                                                              the team in the game
-- New: private.is_league_owner, private.is_league_scorer.
--
-- Invites: only what the new roles need until Task 2 rewrites them. League
-- invites grant owner, scorer or viewer; organization and team invites are
-- deleted and refused; only owners (and super admins) issue them for now.
--
-- Data (test data only): commissioner and league_admin become owner; a team
-- manager or team_admin becomes a league scorer with my_team_id = that team;
-- a team viewer becomes a league viewer with my_team_id. The highest role per
-- user and league is kept.
-- ============================================================

-- ============================================================
-- 1. Organizations go.
-- ============================================================
drop trigger leagues_organization_immutable on public.leagues;
drop trigger leagues_transitional_organization on public.leagues;
drop function public.leagues_organization_immutable();
drop function public.leagues_transitional_organization();

drop function public.create_organization_with_league(text, text, text);
drop function public.create_organization(text);
drop function public.create_league(uuid, text, text);
drop function public.set_organization_role(uuid, uuid, text);
drop function public.remove_organization_member(uuid, uuid);
drop function public.organization_members(uuid);
drop function private.migrate_leagues_to_organizations();
drop function private.new_league_organization(text, text, uuid);

alter table public.invites drop constraint invites_organization_id_fkey;
alter table public.leagues drop column organization_id;

drop table public.organization_accounts;
drop function public.organization_accounts_billing_guard();
drop table public.organization_memberships;
drop table public.organizations;

-- ============================================================
-- 2. league_memberships: the three roles, my_team_id, and the data move.
-- ============================================================
alter table public.league_memberships drop constraint league_memberships_role_check;
alter table public.league_memberships add column my_team_id uuid;

create temp table simple_roles_move as
with cand as (
  select m.league_id, m.user_id,
         case m.role when 'viewer' then 1 else 3 end as rank,
         null::uuid as team_id, 0 as team_rank, m.created_at
    from public.league_memberships m
  union all
  select t.league_id, m.user_id,
         case m.role when 'viewer' then 1 else 2 end,
         m.team_id,
         case m.role when 'viewer' then 1 else 2 end,
         m.created_at
    from public.team_memberships m
    join public.teams t on t.id = m.team_id
)
select c.league_id, c.user_id,
       case max(c.rank) when 3 then 'owner' when 2 then 'scorer' else 'viewer' end as role,
       (array_agg(c.team_id order by c.team_rank desc, c.created_at, c.team_id)
          filter (where c.team_id is not null))[1] as my_team_id,
       min(c.created_at) as created_at
  from cand c
 group by c.league_id, c.user_id;

delete from public.league_memberships;
insert into public.league_memberships (league_id, user_id, role, my_team_id, created_at)
select league_id, user_id, role, my_team_id, created_at from simple_roles_move;
drop table simple_roles_move;

alter table public.league_memberships
  add constraint league_memberships_role_check check (role in ('owner','scorer','viewer')),
  add constraint league_memberships_my_team_in_league foreign key (my_team_id, league_id)
    references public.teams (id, league_id) on delete set null (my_team_id);

create index on public.league_memberships (my_team_id);

comment on column public.league_memberships.role is
  'owner: everything in the league. scorer: scores any game of the league. viewer: reads it. The original owner is leagues.created_by (D-86).';
comment on column public.league_memberships.my_team_id is
  'The member''s optional default team in this league (the app opens to it). Written by set_my_team.';
comment on column public.leagues.created_by is
  'The original owner (D-86): cannot be demoted, removed or leave, and alone (with super admins) deletes or restores the league. Never changed by a signed-in user (leagues_created_by_guard).';

-- ============================================================
-- 3. Team roles and transfers go.
-- ============================================================
drop function public.set_team_role(uuid, uuid, text);
drop function public.remove_team_member(uuid, uuid);
drop function public.transfer_player(uuid, uuid, uuid, text, text);
drop function private.leagues_of_user(uuid);
drop function private.effective_league_role(uuid, uuid);
drop function private.can_read_org(uuid);
drop function private.is_org_owner(uuid);
drop function private.is_org_member(uuid);
drop function private.org_of_league(uuid);
drop function private.org_role(uuid);

-- The helpers below read team_memberships; redefine them before it goes.
create or replace function private.league_role(p_league uuid)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  select m.role from public.league_memberships m
   where m.league_id = p_league and m.user_id = auth.uid();
$$;

create or replace function private.is_league_member(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.league_role(p_league) is not null
      or (private.is_super_admin()
          and exists (select 1 from public.leagues l where l.id = p_league));
$$;

create function private.is_league_owner(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.league_role(p_league) = 'owner', false)
      or (private.is_super_admin()
          and exists (select 1 from public.leagues l where l.id = p_league));
$$;

create function private.is_league_scorer(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.league_role(p_league) in ('owner','scorer'), false)
      or (private.is_super_admin()
          and exists (select 1 from public.leagues l where l.id = p_league));
$$;

revoke all on function private.is_league_owner(uuid), private.is_league_scorer(uuid) from public, anon;
grant execute on function private.is_league_owner(uuid), private.is_league_scorer(uuid) to authenticated;

create or replace function private.is_league_staff(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.is_league_owner(p_league);
$$;

create or replace function private.is_commissioner(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.is_league_owner(p_league);
$$;

create or replace function private.is_manager_in_league(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.is_league_owner(p_league);
$$;

create or replace function private.is_team_manager(p_team uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.is_league_owner(private.league_of_team(p_team)), false);
$$;

create or replace function private.is_team_staff(p_team uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.is_league_scorer(private.league_of_team(p_team)), false);
$$;

-- No scorer team any more (games.scorer_team_id is left for Task 4): any
-- scorer or owner of the game's league scores it.
create or replace function private.can_score_game(p_game uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(
    (select private.is_league_scorer(g.league_id) from public.games g where g.id = p_game),
    false);
$$;

create or replace function private.can_edit_lineup(p_game uuid, p_team uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(
    (select p_team in (g.home_team_id, g.away_team_id) and private.is_league_scorer(g.league_id)
       from public.games g where g.id = p_game),
    false);
$$;

create or replace function private.can_edit_player(p_player uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(
    (select private.is_league_owner(p.league_id) from public.players p where p.id = p_player),
    false);
$$;

create or replace function private.shares_league(p_user uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (select 1
                   from public.league_memberships a
                   join public.league_memberships b on b.league_id = a.league_id
                  where a.user_id = auth.uid() and b.user_id = p_user);
$$;

create or replace function private.member_league_ids()
returns setof uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select m.league_id from public.league_memberships m
   where m.user_id = auth.uid()
  union
  select l.id from public.leagues l where private.is_super_admin();
$$;

drop function private.team_role(uuid);
drop table public.team_memberships;
alter table public.teams drop column viewer_invites_enabled;

-- ============================================================
-- 4. leagues: the original owner.
--
-- leagues_soft_delete_guard: only the original owner or a super admin sets
-- or clears deleted_at (42501). leagues_created_by_guard: no signed-in user
-- changes created_by (42501), so an owner can't make themselves the original
-- owner. SQL and the service role (no signed-in user) are bound by neither.
-- ============================================================
create or replace function public.leagues_soft_delete_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null
     and not private.is_super_admin()
     and old.created_by is distinct from auth.uid() then
    raise exception 'only the original owner may delete or restore a league'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create function public.leagues_created_by_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null then
    raise exception 'a league''s original owner cannot change' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger leagues_created_by_guard
  before update of created_by on public.leagues
  for each row
  when (new.created_by is distinct from old.created_by)
  execute function public.leagues_created_by_guard();

revoke all on function public.leagues_created_by_guard() from public, anon, authenticated;

-- ============================================================
-- 5. create_league(p_name, p_timezone): any signed-in user. The caller is
--    created_by (the original owner) and owner. As before, the league gets a
--    'Default rules' ruleset (set as its rules) and a current
--    '<year> Season'. Name and time zone are checked first (22023).
-- ============================================================
create function public.create_league(p_name text, p_timezone text default 'America/New_York')
returns uuid
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_name    text := private.trim_name(p_name);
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

  insert into public.leagues (name, timezone, created_by)
  values (v_name, p_timezone, v_uid)
  returning id into v_league;

  insert into public.rulesets (league_id, name)
  values (v_league, 'Default rules')
  returning id into v_ruleset;

  update public.leagues set ruleset_id = v_ruleset where id = v_league;

  insert into public.seasons (league_id, name, is_current)
  values (v_league, extract(year from now())::int || ' Season', true);

  insert into public.league_memberships (league_id, user_id, role)
  values (v_league, v_uid, 'owner');

  return v_league;
end;
$$;

-- ============================================================
-- 6. set_league_role and remove_league_member: owners (and super admins)
--    only, except that anyone may remove themselves. The original owner
--    can't be demoted, removed or leave, by anyone (55000). The league row is
--    locked first, so role changes in one league queue. set_league_role adds
--    a user who is not yet a member and keeps my_team_id on a change.
-- ============================================================
create or replace function public.set_league_role(p_league uuid, p_user uuid, p_role text)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_creator uuid;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('owner','scorer','viewer') then
    raise exception '% is not a league role', p_role using errcode = '22023';
  end if;

  select l.created_by into v_creator from public.leagues l where l.id = p_league for no key update;
  if not found then
    raise exception 'league % not found', p_league using errcode = 'P0002';
  end if;
  if not private.is_league_owner(p_league) then
    raise exception 'only league owners may set league roles' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'user % not found', p_user using errcode = 'P0002';
  end if;
  if p_user = v_creator and p_role <> 'owner' then
    raise exception 'original owner: the league''s creator cannot be demoted, removed or leave'
      using errcode = '55000';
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
  v_creator uuid;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select l.created_by into v_creator from public.leagues l where l.id = p_league for no key update;
  if not found then
    raise exception 'league % not found', p_league using errcode = 'P0002';
  end if;
  if p_user is distinct from auth.uid() and not private.is_league_owner(p_league) then
    raise exception 'only league owners may remove league members' using errcode = '42501';
  end if;
  if not exists (select 1 from public.league_memberships m
                  where m.league_id = p_league and m.user_id = p_user) then
    raise exception 'user % is not a member of league %', p_user, p_league using errcode = 'P0002';
  end if;
  if p_user = v_creator then
    raise exception 'original owner: the league''s creator cannot be demoted, removed or leave'
      using errcode = '55000';
  end if;

  delete from public.league_memberships m
   where m.league_id = p_league and m.user_id = p_user;
end;
$$;

-- ============================================================
-- 7. set_my_team(p_league, p_team): the caller's own default team. The
--    caller must be a member (42501); the team must be a live team of the
--    league (22023); null clears it.
-- ============================================================
create function public.set_my_team(p_league uuid, p_team uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not exists (select 1 from public.league_memberships m
                  where m.league_id = p_league and m.user_id = auth.uid()) then
    raise exception 'not a member of league %', p_league using errcode = '42501';
  end if;
  if p_team is not null
     and not exists (select 1 from public.teams t
                      where t.id = p_team and t.league_id = p_league and t.deleted_at is null) then
    raise exception 'team % is not a team in league %', p_team, p_league using errcode = '22023';
  end if;

  update public.league_memberships m
     set my_team_id = p_team
   where m.league_id = p_league and m.user_id = auth.uid();
end;
$$;

-- ============================================================
-- 8. my_memberships(): the app's "where do I belong" call.
--   {"is_super_admin": bool,
--    "leagues": [{"league_id", "league_name", "role" (owner | scorer |
--                 viewer, or null for a super admin with no membership),
--                 "is_original_owner", "my_team_id"}]}
-- Live leagues the caller is a member of (every live league for a super
-- admin), ordered by name, then id.
-- ============================================================
drop function public.my_memberships();

create function public.my_memberships()
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp as $$
declare
  v_uid   uuid := auth.uid();
  v_super boolean;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  v_super := private.is_super_admin();

  return jsonb_build_object(
    'is_super_admin', v_super,
    'leagues', coalesce(
      (select jsonb_agg(jsonb_build_object(
                          'league_id',         l.id,
                          'league_name',       l.name,
                          'role',              m.role,
                          'is_original_owner', coalesce(l.created_by = v_uid, false),
                          'my_team_id',        m.my_team_id)
                        order by l.name, l.id)
         from public.leagues l
         left join public.league_memberships m on m.league_id = l.id and m.user_id = v_uid
        where l.deleted_at is null
          and (m.role is not null or v_super)),
      '[]'::jsonb));
end;
$$;

-- ============================================================
-- 9. league_members(p_league): the member directory. One row per member,
--    ordered by display_name (nulls last), then user_id: user_id,
--    display_name, email (owners and super admins only; else null), role,
--    my_team_id, is_original_owner. Any member may call it (42501
--    otherwise). The return type changes, so it is dropped and made again.
-- ============================================================
drop function public.league_members(uuid);

create function public.league_members(p_league uuid)
returns table (user_id uuid, display_name text, email text, role text, my_team_id uuid,
               is_original_owner boolean)
language plpgsql stable security definer
set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_owner boolean;
begin
  if auth.uid() is null or not private.is_league_member(p_league) then
    raise exception 'not a member of league %', p_league using errcode = '42501';
  end if;
  v_owner := private.is_league_owner(p_league);

  return query
    select p.id,
           p.display_name,
           case when v_owner then u.email::text end,
           m.role,
           m.my_team_id,
           coalesce(l.created_by = m.user_id, false)
      from public.league_memberships m
      join public.leagues l on l.id = m.league_id
      join public.profiles p on p.id = m.user_id
      left join auth.users u on u.id = m.user_id
     where m.league_id = p_league
     order by p.display_name nulls last, p.id;
end;
$$;

-- ============================================================
-- 10. Invites, interim (Task 2 rewrites them). League scope only; a league
--     invite grants owner, scorer or viewer. Only owners and super admins
--     issue (the 'staff' tier), see (besides the creator) and revoke them.
--     The signatures stay, so invites_select and the grants are kept.
-- ============================================================
delete from public.invites where organization_id is not null or team_id is not null;
update public.invites set role = 'owner' where role in ('commissioner','league_admin');

alter table public.invites drop constraint invites_role_matches_scope;
alter table public.invites add constraint invites_role_matches_scope check (
  organization_id is null and team_id is null and role in ('owner','scorer','viewer'));

create or replace function private.invite_issuer_tier(p_user uuid, p_org uuid, p_league uuid, p_team uuid, p_role text)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  select case
           when p_org is null and p_team is null
                and p_role in ('owner','scorer','viewer')
                and exists (select 1 from public.leagues l where l.id = p_league)
                and (coalesce((select p.is_super_admin from public.profiles p where p.id = p_user), false)
                     or exists (select 1 from public.league_memberships m
                                 where m.league_id = p_league and m.user_id = p_user and m.role = 'owner'))
             then 'staff'
         end;
$$;

create or replace function public.create_invite(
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
  v_bytes      bytea;
  v_code       text;
  v_id         uuid;
  v_attempt    int := 0;
  v_constraint text;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_scope_org is not null or p_team is not null or p_league is null then
    raise exception 'an invite is for a league' using errcode = '22023';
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
  if not exists (select 1 from public.leagues l where l.id = p_league and l.deleted_at is null) then
    raise exception 'league % not found', p_league using errcode = 'P0002';
  end if;
  if private.invite_issuer_tier(v_uid, null, p_league, null, p_role) is null then
    raise exception 'not allowed to create a % invite here', p_role using errcode = '42501';
  end if;

  -- At most 20 open invites per creator (the profile row lock serialises).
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

-- Redeem: as before, league scope only. Never demotes (viewer < scorer <
-- owner); a role already held or exceeded changes nothing and counts no use.
-- Returns {league_id, role, changed}.
create or replace function public.redeem_invite(p_code text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_inv     public.invites;
  v_current text;
  v_changed boolean;
  c_rank    constant text[] := array['viewer','scorer','owner'];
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
     and private.invite_issuer_tier(v_inv.created_by, null, v_inv.league_id, null, v_inv.role) is null then
    raise exception 'this invite is no longer valid: its creator can no longer grant that role'
      using errcode = '22023';
  end if;

  select m.role into v_current from public.league_memberships m
   where m.league_id = v_inv.league_id and m.user_id = v_uid;
  v_changed := coalesce(array_position(c_rank, v_current), 0) < array_position(c_rank, v_inv.role);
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

create or replace function public.revoke_invite(p_invite uuid)
returns void
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_inv public.invites;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select * into v_inv from public.invites i where i.id = p_invite for update;
  if not found then
    raise exception 'invite % not found', p_invite using errcode = 'P0002';
  end if;
  if not (coalesce(v_inv.created_by = auth.uid(), false) or private.is_league_owner(v_inv.league_id)) then
    raise exception 'not allowed to revoke this invite' using errcode = '42501';
  end if;

  update public.invites set revoked_at = coalesce(revoked_at, now()) where id = p_invite;
end;
$$;

-- ============================================================
-- Grants: callable RPCs for authenticated only.
-- ============================================================
revoke all on function
  public.create_league(text, text),
  public.set_my_team(uuid, uuid),
  public.my_memberships(),
  public.league_members(uuid)
  from public, anon;

grant execute on function
  public.create_league(text, text),
  public.set_my_team(uuid, uuid),
  public.my_memberships(),
  public.league_members(uuid)
  to authenticated;
