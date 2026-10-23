-- ============================================================
-- Phase 1, Task 1: league tenancy schema and authorization helpers.
--
-- Adds leagues as the tenant boundary (league_id on every top-level entity),
-- league- and team-level memberships with roles, invites, and the private.*
-- helper functions that RLS policies will call (Task 2).
--
-- This migration does NOT remove owner_id or rewrite the existing owner_id
-- policies; Task 2 does that. The one exception is profiles, whose policy is
-- replaced here because is_super_admin must never be user-writable.
-- ============================================================

-- ============================================================
-- 1. Clear dev data.
--
-- Local and dev data are disposable (see the phase 1 plan). Every public table
-- except profiles is emptied so NOT NULL league_id columns can be added below.
-- profiles stays: its rows mirror auth.users and are recreated only on signup.
-- TRUNCATE fires no row-level triggers, so the game_events append-only guard
-- does not interfere.
-- ============================================================
do $$
declare v_tables text;
begin
  select string_agg(format('public.%I', tablename), ', ')
    into v_tables
    from pg_tables
   where schemaname = 'public' and tablename <> 'profiles';
  if v_tables is not null then
    execute 'truncate table ' || v_tables || ' cascade';
  end if;
end $$;

-- ============================================================
-- 2. profiles.is_super_admin (column only; policies are set in section 17,
--    once the helpers they call exist).
-- ============================================================
alter table public.profiles
  add column is_super_admin boolean not null default false;

-- ============================================================
-- 3. leagues
-- ============================================================
alter table public.leagues
  add column slug       text unique,
  add column timezone   text not null default 'America/New_York',
  add column created_by uuid references public.profiles(id) on delete set null default auth.uid();

-- ============================================================
-- 4. league_accounts: one billing/plan row per league.
-- ============================================================
create table public.league_accounts (
  league_id            uuid primary key references public.leagues(id) on delete cascade,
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

create trigger league_accounts_set_updated_at
  before update on public.league_accounts
  for each row execute function public.set_updated_at();

-- ============================================================
-- 5. rulesets
-- ============================================================
alter table public.rulesets
  add column league_id uuid not null references public.leagues(id) on delete cascade;

-- ============================================================
-- 6. seasons
-- ============================================================
alter table public.seasons
  alter column league_id set not null,
  add column is_current boolean not null default false,
  add constraint seasons_id_league_unique unique (id, league_id);

create unique index seasons_one_current_per_league
  on public.seasons (league_id) where is_current;

-- ============================================================
-- 7. teams
-- ============================================================
alter table public.teams
  add column league_id       uuid not null references public.leagues(id) on delete cascade,
  add column abbreviation    text check (char_length(abbreviation) between 1 and 4),
  add column primary_color   text check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  add column secondary_color text check (secondary_color ~ '^#[0-9A-Fa-f]{6}$'),
  add constraint teams_id_league_unique unique (id, league_id);

-- ============================================================
-- 8. players
-- ============================================================
alter table public.players
  add column league_id uuid not null references public.leagues(id) on delete cascade,
  add constraint players_id_league_unique unique (id, league_id);

-- ============================================================
-- 9. team_staff: non-user coaching personnel (no login, just a listing).
-- ============================================================
create table public.team_staff (
  id         uuid primary key default gen_random_uuid(),
  team_id    uuid not null references public.teams(id) on delete cascade,
  name       text not null,
  title      text,
  email      text,
  phone      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create trigger team_staff_set_updated_at
  before update on public.team_staff
  for each row execute function public.set_updated_at();

-- ============================================================
-- 10/11. memberships
-- ============================================================
create table public.league_memberships (
  league_id  uuid not null references public.leagues(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  role       text not null check (role in ('commissioner','league_admin','viewer')),
  created_at timestamptz not null default now(),
  primary key (league_id, user_id)
);

create table public.team_memberships (
  team_id    uuid not null references public.teams(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  role       text not null check (role in ('manager','team_admin','viewer')),
  created_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

-- ============================================================
-- 12. invites
-- ============================================================
create table public.invites (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  league_id  uuid not null references public.leagues(id) on delete cascade,
  team_id    uuid,
  role       text not null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  expires_at timestamptz not null default now() + interval '14 days',
  max_uses   int not null default 1 check (max_uses > 0),
  use_count  int not null default 0 check (use_count >= 0),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  -- A league-level invite grants a league role; a team-level one a team role.
  constraint invites_role_matches_scope check (
    (team_id is null     and role in ('commissioner','league_admin','viewer'))
    or
    (team_id is not null and role in ('manager','team_admin','viewer'))
  ),
  -- The team (when given) must belong to the invite's league. MATCH SIMPLE:
  -- a null team_id skips the check, which is the league-level case.
  constraint invites_team_in_league foreign key (team_id, league_id)
    references public.teams (id, league_id) on delete cascade
);

-- ============================================================
-- 13. games
-- ============================================================
alter table public.games
  add column league_id      uuid not null references public.leagues(id) on delete cascade,
  alter column season_id    set not null,
  add column scorer_team_id uuid,
  add column created_by     uuid references public.profiles(id) on delete set null default auth.uid(),
  add constraint games_season_in_league foreign key (season_id, league_id)
    references public.seasons (id, league_id),
  add constraint games_home_team_in_league foreign key (home_team_id, league_id)
    references public.teams (id, league_id),
  add constraint games_away_team_in_league foreign key (away_team_id, league_id)
    references public.teams (id, league_id),
  add constraint games_scorer_team_in_game
    check (scorer_team_id in (home_team_id, away_team_id));

create or replace function public.games_default_scorer_team()
returns trigger language plpgsql as $$
begin
  if new.scorer_team_id is null then
    new.scorer_team_id := new.home_team_id;
  end if;
  return new;
end;
$$;

create trigger games_default_scorer_team
  before insert on public.games
  for each row execute function public.games_default_scorer_team();

-- ============================================================
-- 16. private.* authorization helpers.
--
-- security definer so they can read the membership tables regardless of the
-- caller's RLS; stable so the planner can cache them within a statement.
-- Every boolean helper returns false (never null) for null or unknown ids,
-- including for a super admin: "super admin of a league that does not exist"
-- is false.
-- ============================================================
create schema private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create function private.is_super_admin()
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(
    (select p.is_super_admin from public.profiles p where p.id = auth.uid()),
    false);
$$;

create function private.league_role(p_league uuid)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  select m.role from public.league_memberships m
   where m.league_id = p_league and m.user_id = auth.uid();
$$;

create function private.team_role(p_team uuid)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  select m.role from public.team_memberships m
   where m.team_id = p_team and m.user_id = auth.uid();
$$;

create function private.is_league_member(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (select 1 from public.league_memberships m
                  where m.league_id = p_league and m.user_id = auth.uid())
      or exists (select 1 from public.team_memberships m
                   join public.teams t on t.id = m.team_id
                  where t.league_id = p_league and m.user_id = auth.uid())
      or (private.is_super_admin()
          and exists (select 1 from public.leagues l where l.id = p_league));
$$;

create function private.is_league_staff(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.league_role(p_league) in ('commissioner','league_admin'), false)
      or (private.is_super_admin()
          and exists (select 1 from public.leagues l where l.id = p_league));
$$;

create function private.is_commissioner(p_league uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.league_role(p_league) = 'commissioner', false)
      or (private.is_super_admin()
          and exists (select 1 from public.leagues l where l.id = p_league));
$$;

create function private.is_team_manager(p_team uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.team_role(p_team) = 'manager', false)
      or private.is_league_staff((select t.league_id from public.teams t where t.id = p_team));
$$;

create function private.is_team_staff(p_team uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(private.team_role(p_team) in ('manager','team_admin'), false)
      or private.is_league_staff((select t.league_id from public.teams t where t.id = p_team));
$$;

create function private.can_score_game(p_game uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(
    (select private.is_league_staff(g.league_id) or private.is_team_staff(g.scorer_team_id)
       from public.games g where g.id = p_game),
    false);
$$;

create function private.can_edit_lineup(p_game uuid, p_team uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select private.can_score_game(p_game)
      or coalesce(
           (select p_team in (g.home_team_id, g.away_team_id) and private.is_team_staff(p_team)
              from public.games g where g.id = p_game),
           false);
$$;

create function private.game_of_play(p_play uuid)
returns uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select p.game_id from public.plays p where p.id = p_play;
$$;

create function private.game_of_event(p_event uuid)
returns uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select e.game_id from public.game_events e where e.id = p_event;
$$;

-- League or team-level membership on both sides counts.
create function private.shares_league(p_user uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (
    select 1
      from (select m.league_id from public.league_memberships m where m.user_id = auth.uid()
            union
            select t.league_id from public.team_memberships m
              join public.teams t on t.id = m.team_id where m.user_id = auth.uid()) mine
      join (select m.league_id from public.league_memberships m where m.user_id = p_user
            union
            select t.league_id from public.team_memberships m
              join public.teams t on t.id = m.team_id where m.user_id = p_user) theirs
        using (league_id));
$$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

-- ============================================================
-- 14. Same-league integrity triggers.
--
-- security definer so the lookups see the real referenced rows regardless of
-- the caller's RLS (an invoker-rights lookup that RLS hid would read null and
-- wrongly let the row through). A referenced row that does not exist at all is
-- left to the ordinary FK, which reports it as 23503.
-- ============================================================
create or replace function public.roster_entries_same_league()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_team_league   uuid;
  v_season_league uuid;
  v_player_league uuid;
begin
  select league_id into v_team_league   from public.teams   where id = new.team_id;
  select league_id into v_season_league from public.seasons where id = new.season_id;
  select league_id into v_player_league from public.players where id = new.player_id;

  if v_team_league is not null and v_season_league is not null and v_player_league is not null
     and (v_team_league <> v_season_league or v_team_league <> v_player_league)
  then
    raise exception 'roster entry team, season and player must belong to the same league'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger roster_entries_same_league
  before insert or update on public.roster_entries
  for each row execute function public.roster_entries_same_league();

create or replace function public.lineup_slots_team_in_game()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare g public.games%rowtype;
begin
  select * into g from public.games where id = new.game_id;
  if found and new.team_id not in (g.home_team_id, g.away_team_id) then
    raise exception 'lineup team must be the home or away team of the game'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger lineup_slots_team_in_game
  before insert or update on public.lineup_slots
  for each row execute function public.lineup_slots_team_in_game();

create or replace function public.half_innings_teams_in_game()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare g public.games%rowtype;
begin
  select * into g from public.games where id = new.game_id;
  if found and not (
       (new.batting_team_id = g.home_team_id and new.fielding_team_id = g.away_team_id)
    or (new.batting_team_id = g.away_team_id and new.fielding_team_id = g.home_team_id))
  then
    raise exception 'half inning batting/fielding teams must be the game''s home and away teams'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger half_innings_teams_in_game
  before insert or update on public.half_innings
  for each row execute function public.half_innings_teams_in_game();

-- The gap documented in 20260918000200_game_setup.sql is now closed by the
-- triggers above; replace the column comments that warned about it.
comment on column public.half_innings.batting_team_id is
  'Must be the game''s home or away team (enforced with fielding_team_id by trigger half_innings_teams_in_game).';
comment on column public.half_innings.fielding_team_id is
  'Must be the game''s home or away team (enforced with batting_team_id by trigger half_innings_teams_in_game). v_play_pitcher matches pitching_appearances.team_id against this column.';
comment on column public.lineup_slots.team_id is
  'Must be the game''s home or away team (enforced by trigger lineup_slots_team_in_game).';

-- ============================================================
-- 15. Soft-delete guard on leagues.
--
-- Only the league's commissioner (or a super admin, via is_commissioner) may
-- set or clear leagues.deleted_at. postgres / service_role (auth.uid() null)
-- bypass it.
-- ============================================================
create or replace function public.leagues_soft_delete_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null then
    if not private.is_commissioner(old.id) then
      raise exception 'only the league commissioner may delete or restore a league'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger leagues_soft_delete_guard
  before update on public.leagues
  for each row
  when (new.deleted_at is distinct from old.deleted_at)
  execute function public.leagues_soft_delete_guard();

-- Trigger functions are never called directly; firing a trigger does not
-- check EXECUTE.
revoke all on function public.games_default_scorer_team(),
                       public.roster_entries_same_league(),
                       public.lineup_slots_team_in_game(),
                       public.half_innings_teams_in_game(),
                       public.leagues_soft_delete_guard()
  from public, anon, authenticated;

-- ============================================================
-- 17. profiles: policies and column grants.
--
-- is_super_admin must never be user-writable, so UPDATE is granted on
-- display_name only. There is no INSERT policy: on_auth_user_created creates
-- profiles.
-- ============================================================
drop policy profiles_self on public.profiles;

create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or private.shares_league(id) or private.is_super_admin());

create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

revoke update on public.profiles from authenticated, anon;
grant update (display_name) on public.profiles to authenticated;

-- ============================================================
-- RLS on the new tables. No policies yet (Task 2 adds them), so they are
-- deny-all for authenticated/anon; the private.* helpers read them as definer.
-- ============================================================
alter table public.league_accounts    enable row level security;
alter table public.team_staff         enable row level security;
alter table public.league_memberships enable row level security;
alter table public.team_memberships   enable row level security;
alter table public.invites            enable row level security;

-- ============================================================
-- Indexes on new FK columns.
-- ============================================================
create index on public.leagues (created_by);
create index on public.rulesets (league_id);
create index on public.teams (league_id);
create index on public.players (league_id);
create index on public.team_staff (team_id);
create index on public.league_memberships (user_id);
create index on public.team_memberships (user_id);
create index on public.invites (league_id);
create index on public.invites (team_id, league_id);
create index on public.invites (created_by);
create index on public.games (league_id);
create index on public.games (home_team_id, league_id);
create index on public.games (away_team_id, league_id);
create index on public.games (season_id, league_id);
create index on public.games (created_by);
