-- Supabase's CLI bootstrap seeds
--   alter default privileges for role postgres in schema public grant all on tables to authenticated
-- before any migration runs, which confers DELETE on every table postgres creates here. Counter it
-- once, at the same level, so every table created from this point inherits no-DELETE automatically
-- rather than each migration having to remember to revoke it.
alter default privileges for role postgres in schema public revoke delete on tables from authenticated;
alter default privileges for role postgres in schema public revoke delete on tables from anon;

-- ============================================================
-- Shared helpers
-- ============================================================

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================
-- profiles
-- ============================================================

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy profiles_self on public.profiles
  for all using (id = auth.uid()) with check (id = auth.uid());

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Auto-create a profile whenever a user signs up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
-- rulesets
-- ============================================================

create table public.rulesets (
  id                       uuid primary key default gen_random_uuid(),
  owner_id                 uuid not null references public.profiles(id) on delete cascade,
  name                     text not null,
  regulation_innings       smallint not null default 6 check (regulation_innings between 1 and 15),
  mercy_rule_enabled       boolean not null default false,
  mercy_run_differential   smallint check (mercy_run_differential is null or mercy_run_differential > 0),
  mercy_after_inning       smallint check (mercy_after_inning is null or mercy_after_inning > 0),
  dh_allowed               boolean not null default false,
  courtesy_runner_allowed  boolean not null default false,
  continuous_batting_order boolean not null default false,
  max_pitches_per_outing   smallint check (max_pitches_per_outing is null or max_pitches_per_outing > 0),
  -- Variable-length threshold ladder, e.g.
  -- [{"min_pitches":66,"rest_days":4},{"min_pitches":51,"rest_days":3}]
  pitch_count_rest_rules   jsonb not null default '[]'::jsonb,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  deleted_at               timestamptz
);

-- ============================================================
-- leagues / seasons / teams / players
-- ============================================================

create table public.leagues (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles(id) on delete cascade,
  name       text not null,
  ruleset_id uuid references public.rulesets(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.seasons (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles(id) on delete cascade,
  league_id  uuid references public.leagues(id) on delete cascade,
  name       text not null,
  starts_on  date,
  ends_on    date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

create table public.teams (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles(id) on delete cascade,
  name       text not null,
  short_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.players (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles(id) on delete cascade,
  first_name text not null,
  last_name  text not null,
  birthdate  date,
  bats       text check (bats is null or bats in ('L','R','S')),
  throws     text check (throws is null or throws in ('L','R')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.roster_entries (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null references public.profiles(id) on delete cascade,
  team_id          uuid not null references public.teams(id) on delete cascade,
  season_id        uuid not null references public.seasons(id) on delete cascade,
  player_id        uuid not null references public.players(id) on delete cascade,
  -- text, not integer: "00" and "0" are different jersey numbers
  jersey_number    text,
  primary_position text check (primary_position is null or primary_position in
                     ('P','C','1B','2B','3B','SS','LF','CF','RF','DH','EH')),
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz
);

-- ============================================================
-- RLS + updated_at triggers for every owned table
-- ============================================================

do $$
declare t text;
begin
  foreach t in array array['rulesets','leagues','seasons','teams','players','roster_entries']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all using (owner_id = auth.uid()) with check (owner_id = auth.uid())',
      t || '_owner', t);
    execute format(
      'create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
      t || '_set_updated_at', t);
  end loop;
end $$;

-- RLS decides WHICH ROWS are visible; these grants decide whether the role can
-- reach the table at all. Both are required.
-- DELETE is intentionally left out of this grant: every table here is
-- soft-deleted (deleted_at). These tables are the first ones created after
-- the default-privilege revoke at the top of this file, so they never
-- receive DELETE in the first place, regardless of this GRANT statement.
grant select, insert, update on all tables in schema public to authenticated;

create index on public.roster_entries (team_id, season_id);
create index on public.seasons (league_id);

-- Soft-deleted roster entries (deleted_at is not null) are tombstones and
-- should not block re-adding the same player to the same team/season.
create unique index roster_entries_unique_active
  on public.roster_entries (team_id, season_id, player_id)
  where deleted_at is null;
