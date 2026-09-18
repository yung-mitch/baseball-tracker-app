# Baseball Scoring Schema Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the complete Postgres schema for pitch-by-pitch baseball scoring — event-sourced game log, rosters, configurable rulesets, and derived statistics — verified by pgTAP tests against a local Supabase stack.

**Architecture:** Five sequential migrations. An append-only `game_events` spine carries ordering; typed detail tables carry specifics and hang off it 1:1 or 1:N. All statistics are SQL views over that log, never stored columns. Every table is owner-scoped with single-predicate RLS and uses client-generated UUID primary keys for offline-first writes.

**Tech Stack:** Supabase CLI (local Docker stack), PostgreSQL 15, pgTAP, `pgcrypto`.

**Spec:** `docs/superpowers/specs/2026-09-18-baseball-scoring-data-model-design.md`

## Global Constraints

- **All primary keys are `uuid`**, defaulting to `gen_random_uuid()` but always client-supplied in practice. No `serial`, no `bigserial` for entity IDs.
- **`owner_id uuid not null references public.profiles(id) on delete cascade` on every table**, including child tables. RLS policies stay single-predicate.
- **RLS is enabled on every table** with policy `owner_id = auth.uid()` for both `using` and `with check`.
- **Categorical columns are `text` with `CHECK` constraints**, never Postgres `enum` types.
- **Mutable entity tables carry `created_at`, `updated_at`, `deleted_at`.** Event-log tables carry `recorded_at` and `undone_at` instead — they are never updated or deleted.
- **Undo sets `undone_at`; nothing is ever hard-deleted.** Every view filters `undone_at is null`.
- Timestamps are `timestamptz`. Calendar dates are `date`.
- Position codes are exactly: `P C 1B 2B 3B SS LF CF RF DH EH`.
- Migration files are named `supabase/migrations/<timestamp>_<name>.sql` and are **append-only once pushed** — fix forward with a new migration, never edit a pushed file.
- Every task ends with `npx supabase test db` passing and a commit.

---

### Task 1: Local Supabase stack and pgTAP harness

**Files:**
- Create: `supabase/config.toml` (generated)
- Create: `supabase/migrations/20260918000000_enable_extensions.sql`
- Create: `supabase/tests/00_harness_test.sql`
- Modify: `.gitignore`

**Interfaces:**
- Produces: a running local Postgres at `postgresql://postgres:postgres@127.0.0.1:54322/postgres`, the `pgtap` and `pgcrypto` extensions, and a working `npx supabase test db` command. Every later task depends on all three.

- [ ] **Step 1: Start Docker Desktop**

Docker's CLI is installed but its daemon is not running. Start Docker Desktop from the Start menu and wait until it reports "Engine running", then verify:

```powershell
docker info --format '{{.ServerVersion}}'
```
Expected: a version string such as `24.0.7`. If it errors with "cannot find the file specified", Docker Desktop has not finished starting.

- [ ] **Step 2: Initialize the Supabase project**

```powershell
npx --yes supabase init
```
When prompted "Generate VS Code settings for Deno?" answer `n`. When prompted about IntelliJ settings, answer `n`.
Expected: creates `supabase/config.toml` and `supabase/.gitignore`.

- [ ] **Step 3: Start the local stack**

```powershell
npx supabase start
```
Expected: pulls Docker images on first run (several minutes), then prints `API URL`, `DB URL`, `anon key`, and `service_role key`. Note the `DB URL` — it should be `postgresql://postgres:postgres@127.0.0.1:54322/postgres`.

- [ ] **Step 4: Write the extensions migration**

Create `supabase/migrations/20260918000000_enable_extensions.sql`:

```sql
-- pgcrypto provides gen_random_uuid() for default primary keys.
create extension if not exists pgcrypto;

-- pgTAP provides the test assertion functions used by `supabase test db`.
create extension if not exists pgtap with schema extensions;
```

- [ ] **Step 5: Write a harness test that proves pgTAP runs**

Create `supabase/tests/00_harness_test.sql`:

```sql
begin;
select plan(2);

select has_extension('pgcrypto', 'pgcrypto extension is installed');
select isnt(gen_random_uuid(), gen_random_uuid(), 'gen_random_uuid() returns distinct values');

select * from finish();
rollback;
```

- [ ] **Step 6: Apply migrations and run the harness test**

```powershell
npx supabase db reset
npx supabase test db
```
Expected: `db reset` replays the migration; `test db` prints `00_harness_test.sql .. ok` and `All tests successful.`

- [ ] **Step 7: Ignore local Supabase artifacts**

Append to `.gitignore`:

```
# Supabase local stack
supabase/.branches
supabase/.temp
```

- [ ] **Step 8: Commit**

```powershell
git add supabase .gitignore
git commit -m "chore: add local Supabase stack with pgTAP harness"
```

---

### Task 2: Migration 1 — identity, rules, organization

**Files:**
- Create: `supabase/migrations/20260918000100_identity_rules_org.sql`
- Create: `supabase/tests/01_identity_rules_org_test.sql`

**Interfaces:**
- Consumes: `pgcrypto` and `pgtap` from Task 1.
- Produces: `public.profiles(id)`, `public.set_updated_at()` trigger function, and tables `rulesets`, `leagues`, `seasons`, `teams`, `players`, `roster_entries` — all with `owner_id`. Every later migration references `public.profiles(id)` for `owner_id`, `public.teams(id)`, `public.players(id)`, and `public.seasons(id)`.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/01_identity_rules_org_test.sql`:

```sql
begin;
select plan(12);

-- Tables exist
select has_table('public', 'profiles',       'profiles table exists');
select has_table('public', 'rulesets',       'rulesets table exists');
select has_table('public', 'leagues',        'leagues table exists');
select has_table('public', 'seasons',        'seasons table exists');
select has_table('public', 'teams',          'teams table exists');
select has_table('public', 'players',        'players table exists');
select has_table('public', 'roster_entries', 'roster_entries table exists');

-- RLS is on
select ok(
  (select relrowsecurity from pg_class where oid = 'public.teams'::regclass),
  'RLS is enabled on teams'
);

-- Signing up creates a profile automatically
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '11111111-1111-1111-1111-111111111111',
        'authenticated', 'authenticated', 'scorer@example.com', 'x', now(), now(), now());

select is(
  (select count(*)::int from public.profiles where id = '11111111-1111-1111-1111-111111111111'),
  1,
  'signing up auto-creates a profile row'
);

-- Jersey number is text, so "00" and "0" are distinct
insert into public.teams (id, owner_id, name)
values ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'Rockets');
insert into public.seasons (id, owner_id, name)
values ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', '2026');
insert into public.players (id, owner_id, first_name, last_name)
values ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111', 'Ken', 'Griffey'),
       ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', 'Dee', 'Gordon');

insert into public.roster_entries (owner_id, team_id, season_id, player_id, jersey_number)
values ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','00'),
       ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','55555555-5555-5555-5555-555555555555','0');

select is(
  (select count(distinct jersey_number)::int from public.roster_entries),
  2,
  'jersey numbers "00" and "0" are distinct values'
);

-- A player cannot be rostered twice on the same team in the same season
select throws_ok(
  $$insert into public.roster_entries (owner_id, team_id, season_id, player_id, jersey_number)
    values ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','44444444-4444-4444-4444-444444444444','7')$$,
  '23505',
  null,
  'duplicate roster entry for the same player/team/season is rejected'
);

-- Invalid position code is rejected
select throws_ok(
  $$insert into public.roster_entries (owner_id, team_id, season_id, player_id, jersey_number, primary_position)
    values ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','55555555-5555-5555-5555-555555555555','9','QB')$$,
  '23514',
  null,
  'invalid position code is rejected by CHECK constraint'
);

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

```powershell
npx supabase test db
```
Expected: FAIL — `relation "public.profiles" does not exist`.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20260918000100_identity_rules_org.sql`:

```sql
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
  deleted_at       timestamptz,
  unique (team_id, season_id, player_id)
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
grant select, insert, update, delete on all tables in schema public to authenticated;

create index on public.roster_entries (team_id, season_id);
create index on public.seasons (league_id);
```

- [ ] **Step 4: Apply and run the test to verify it passes**

```powershell
npx supabase db reset
npx supabase test db
```
Expected: `01_identity_rules_org_test.sql .. ok`, 12 of 12 passing.

- [ ] **Step 5: Commit**

```powershell
git add supabase/migrations/20260918000100_identity_rules_org.sql supabase/tests/01_identity_rules_org_test.sql
git commit -m "feat(db): add identity, ruleset, and roster entities"
```

---

### Task 3: Migration 2 — game setup

**Files:**
- Create: `supabase/migrations/20260918000200_game_setup.sql`
- Create: `supabase/tests/02_game_setup_test.sql`

**Interfaces:**
- Consumes: `public.profiles(id)`, `public.teams(id)`, `public.players(id)`, `public.seasons(id)` from Task 2.
- Produces: `public.games(id, ruleset_snapshot)`, `public.half_innings(id, game_id, inning_number, half, batting_team_id, fielding_team_id)`, `public.lineup_slots(id)`. Task 4 references `games(id)` and `half_innings(id)`.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/02_game_setup_test.sql`:

```sql
begin;
select plan(7);

select has_table('public', 'games',        'games table exists');
select has_table('public', 'half_innings', 'half_innings table exists');
select has_table('public', 'lineup_slots', 'lineup_slots table exists');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','11111111-1111-1111-1111-111111111111',
        'authenticated','authenticated','scorer@example.com','x', now(), now(), now());

insert into public.teams (id, owner_id, name) values
  ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','Rockets'),
  ('33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111','Comets');

-- ruleset_snapshot is required: games must freeze the rules they were played under
select throws_ok(
  $$insert into public.games (id, owner_id, home_team_id, away_team_id)
    values ('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111',
            '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333')$$,
  '23502',
  null,
  'game without a ruleset_snapshot is rejected'
);

insert into public.games (id, owner_id, home_team_id, away_team_id, status, ruleset_snapshot)
values ('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'in_progress', '{"regulation_innings":6}'::jsonb);

-- a team cannot play itself
select throws_ok(
  $$insert into public.games (owner_id, home_team_id, away_team_id, ruleset_snapshot)
    values ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222',
            '22222222-2222-2222-2222-222222222222','{}'::jsonb)$$,
  '23514',
  null,
  'a team cannot be both home and away'
);

insert into public.half_innings (id, owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
values ('55555555-5555-5555-5555-555555555555','11111111-1111-1111-1111-111111111111',
        '44444444-4444-4444-4444-444444444444', 1, 'top',
        '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222');

-- the same half-inning cannot be created twice
select throws_ok(
  $$insert into public.half_innings (owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
    values ('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444444', 1, 'top',
            '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222')$$,
  '23505',
  null,
  'duplicate half-inning is rejected'
);

-- continuous batting order allows a 10th+ slot
insert into public.players (id, owner_id, first_name, last_name)
values ('66666666-6666-6666-6666-666666666666','11111111-1111-1111-1111-111111111111','Tenth','Batter');

insert into public.lineup_slots (owner_id, game_id, team_id, batting_order, player_id, fielding_position)
values ('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444444',
        '22222222-2222-2222-2222-222222222222', 12, '66666666-6666-6666-6666-666666666666', 'EH');

select is(
  (select batting_order::int from public.lineup_slots where player_id = '66666666-6666-6666-6666-666666666666'),
  12,
  'batting_order above 9 is allowed for continuous batting order'
);

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

```powershell
npx supabase test db
```
Expected: FAIL — `relation "public.games" does not exist`.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20260918000200_game_setup.sql`:

```sql
create table public.games (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null references public.profiles(id) on delete cascade,
  season_id        uuid references public.seasons(id) on delete set null,
  home_team_id     uuid not null references public.teams(id) on delete restrict,
  away_team_id     uuid not null references public.teams(id) on delete restrict,
  scheduled_at     timestamptz,
  venue            text,
  status           text not null default 'scheduled'
                     check (status in ('scheduled','in_progress','final','suspended','forfeited')),
  -- Frozen copy of the ruleset at first pitch. Without this, editing a league's
  -- rules in July would silently rewrite how April's games should have ended.
  ruleset_snapshot jsonb not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  check (home_team_id <> away_team_id)
);

create table public.half_innings (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null references public.profiles(id) on delete cascade,
  game_id          uuid not null references public.games(id) on delete cascade,
  inning_number    smallint not null check (inning_number > 0),
  half             text not null check (half in ('top','bottom')),
  batting_team_id  uuid not null references public.teams(id) on delete restrict,
  fielding_team_id uuid not null references public.teams(id) on delete restrict,
  created_at       timestamptz not null default now(),
  unique (game_id, inning_number, half),
  check (batting_team_id <> fielding_team_id)
);

-- The STARTING lineup only. The lineup at any later moment is this replayed
-- through public.substitutions (Task 5).
create table public.lineup_slots (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null references public.profiles(id) on delete cascade,
  game_id           uuid not null references public.games(id) on delete cascade,
  team_id           uuid not null references public.teams(id) on delete restrict,
  -- No upper bound: continuous batting order can exceed 9 slots.
  batting_order     smallint not null check (batting_order > 0),
  player_id         uuid not null references public.players(id) on delete restrict,
  fielding_position text not null check (fielding_position in
                      ('P','C','1B','2B','3B','SS','LF','CF','RF','DH','EH')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (game_id, team_id, batting_order)
);

do $$
declare t text;
begin
  foreach t in array array['games','half_innings','lineup_slots']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all using (owner_id = auth.uid()) with check (owner_id = auth.uid())',
      t || '_owner', t);
  end loop;
end $$;

create trigger games_set_updated_at before update on public.games
  for each row execute function public.set_updated_at();
create trigger lineup_slots_set_updated_at before update on public.lineup_slots
  for each row execute function public.set_updated_at();

grant select, insert, update, delete on all tables in schema public to authenticated;

create index on public.games (season_id);
create index on public.half_innings (game_id);
create index on public.lineup_slots (game_id, team_id);
```

- [ ] **Step 4: Apply and run the test to verify it passes**

```powershell
npx supabase db reset
npx supabase test db
```
Expected: `02_game_setup_test.sql .. ok`, 7 of 7 passing.

- [ ] **Step 5: Commit**

```powershell
git add supabase/migrations/20260918000200_game_setup.sql supabase/tests/02_game_setup_test.sql
git commit -m "feat(db): add game, half-inning, and lineup entities"
```

---

### Task 4: Migration 3 — event spine, plate appearances, pitches

**Files:**
- Create: `supabase/migrations/20260918000300_event_spine.sql`
- Create: `supabase/tests/03_event_spine_test.sql`

**Interfaces:**
- Consumes: `public.games(id)`, `public.half_innings(id)`, `public.players(id)`, `public.profiles(id)`.
- Produces: `public.game_events(id, game_id, seq, event_type, undone_at)`, `public.plate_appearances(id, batter_id, pitcher_id, result, rbi, is_complete, start_event_id)`, `public.pitches(id, event_id, plate_appearance_id, outcome, balls_before, strikes_before)`. Task 5 attaches `plays` to `game_events(id)`; Task 6 aggregates all three.

This is the first task after which a game is scoreable pitch-by-pitch.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/03_event_spine_test.sql`:

```sql
begin;
select plan(8);

select has_table('public', 'game_events',       'game_events table exists');
select has_table('public', 'plate_appearances', 'plate_appearances table exists');
select has_table('public', 'pitches',           'pitches table exists');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','11111111-1111-1111-1111-111111111111',
        'authenticated','authenticated','scorer@example.com','x', now(), now(), now());

insert into public.teams (id, owner_id, name) values
  ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','Rockets'),
  ('33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111','Comets');
insert into public.players (id, owner_id, first_name, last_name) values
  ('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111','Bat','Ter'),
  ('55555555-5555-5555-5555-555555555555','11111111-1111-1111-1111-111111111111','Pit','Cher');
insert into public.games (id, owner_id, home_team_id, away_team_id, status, ruleset_snapshot)
values ('66666666-6666-6666-6666-666666666666','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'in_progress','{"regulation_innings":6}'::jsonb);
insert into public.half_innings (id, owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
values ('77777777-7777-7777-7777-777777777777','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666',1,'top',
        '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222');

insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id)
values ('88888888-8888-8888-8888-888888888888','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666', 1, 'pa_start','77777777-7777-7777-7777-777777777777');

-- The ordering guard: two events cannot share a sequence number in one game
select throws_ok(
  $$insert into public.game_events (owner_id, game_id, seq, event_type)
    values ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 1, 'pitch')$$,
  '23505',
  null,
  'duplicate (game_id, seq) is rejected — the event log stays totally ordered'
);

-- An unknown event type is rejected
select throws_ok(
  $$insert into public.game_events (owner_id, game_id, seq, event_type)
    values ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666', 2, 'rain_delay')$$,
  '23514',
  null,
  'unknown event_type is rejected'
);

insert into public.plate_appearances
  (id, owner_id, game_id, half_inning_id, start_event_id, batter_id, pitcher_id, batting_order, pa_number_in_game)
values ('99999999-9999-9999-9999-999999999999','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777',
        '88888888-8888-8888-8888-888888888888','44444444-4444-4444-4444-444444444444',
        '55555555-5555-5555-5555-555555555555', 1, 1);

insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666', 3, 'pitch','77777777-7777-7777-7777-777777777777');

insert into public.pitches (owner_id, event_id, plate_appearance_id, pitch_number, outcome, balls_before, strikes_before)
values ('11111111-1111-1111-1111-111111111111','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        '99999999-9999-9999-9999-999999999999', 1, 'called_strike', 0, 0);

select is(
  (select count(*)::int from public.pitches where outcome = 'called_strike'),
  1,
  'a pitch can be recorded against a plate appearance'
);

-- A count cannot reach 4 balls or 3 strikes before the pitch is thrown
select throws_ok(
  $$insert into public.pitches (owner_id, event_id, plate_appearance_id, pitch_number, outcome, balls_before, strikes_before)
    values ('11111111-1111-1111-1111-111111111111','88888888-8888-8888-8888-888888888888',
            '99999999-9999-9999-9999-999999999999', 2, 'ball', 4, 0)$$,
  '23514',
  null,
  'balls_before of 4 is rejected — the plate appearance would already be over'
);

-- Undo is non-destructive
update public.game_events set undone_at = now() where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
select is(
  (select count(*)::int from public.pitches),
  1,
  'undoing an event leaves its pitch row physically present for audit'
);

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

```powershell
npx supabase test db
```
Expected: FAIL — `relation "public.game_events" does not exist`.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20260918000300_event_spine.sql`:

```sql
-- ============================================================
-- game_events: the append-only spine.
-- Holds only identity and ordering; specifics live in typed tables
-- that join 1:1 or 1:N on event_id.
-- ============================================================

create table public.game_events (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references public.profiles(id) on delete cascade,
  game_id        uuid not null references public.games(id) on delete cascade,
  -- Monotonic per game, assigned by the client so offline devices can append.
  seq            bigint not null,
  event_type     text not null check (event_type in
                   ('pa_start','pitch','ball_in_play','baserunning',
                    'substitution','pa_end','inning_end','correction')),
  half_inning_id uuid references public.half_innings(id) on delete cascade,
  recorded_at    timestamptz not null default now(),
  -- Undo sets this. Rows are never deleted; every view filters on it.
  undone_at      timestamptz,
  created_by     uuid references public.profiles(id) on delete set null,
  unique (game_id, seq)
);

-- ============================================================
-- plate_appearances
-- ============================================================

create table public.plate_appearances (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null references public.profiles(id) on delete cascade,
  game_id           uuid not null references public.games(id) on delete cascade,
  half_inning_id    uuid not null references public.half_innings(id) on delete cascade,
  start_event_id    uuid not null references public.game_events(id) on delete cascade,
  result_event_id   uuid references public.game_events(id) on delete set null,
  batter_id         uuid not null references public.players(id) on delete restrict,
  pitcher_id        uuid not null references public.players(id) on delete restrict,
  batting_order     smallint not null check (batting_order > 0),
  pa_number_in_game smallint not null check (pa_number_in_game > 0),
  result            text check (result is null or result in
                      ('single','double','triple','home_run',
                       'walk','intentional_walk','hbp',
                       'strikeout_swinging','strikeout_looking',
                       'groundout','flyout','lineout','popout',
                       'sac_fly','sac_bunt','fielders_choice','reached_on_error',
                       'double_play','triple_play','catcher_interference')),
  rbi               smallint not null default 0 check (rbi between 0 and 4),
  is_complete       boolean not null default false,
  created_at        timestamptz not null default now(),
  -- A completed plate appearance must have a result.
  check (not is_complete or result is not null)
);

-- ============================================================
-- pitches
-- ============================================================

create table public.pitches (
  id                   uuid primary key default gen_random_uuid(),
  owner_id             uuid not null references public.profiles(id) on delete cascade,
  event_id             uuid not null unique references public.game_events(id) on delete cascade,
  plate_appearance_id  uuid not null references public.plate_appearances(id) on delete cascade,
  pitch_number         smallint not null check (pitch_number > 0),
  outcome              text not null check (outcome in
                         ('ball','called_strike','swinging_strike','foul','foul_tip',
                          'in_play','hit_by_pitch')),
  -- Normalized to the strike zone: 0..1 inside it, outside that range is off the
  -- plate. Height-independent, so heat maps render identically for any batter.
  zone_x               numeric(5,3),
  zone_y               numeric(5,3),
  -- Count snapshot at release. Denormalized so "every 3-2 pitch" is a filter,
  -- not a running aggregate over the whole log.
  balls_before         smallint not null check (balls_before between 0 and 3),
  strikes_before       smallint not null check (strikes_before between 0 and 2),
  created_at           timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['game_events','plate_appearances','pitches']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all using (owner_id = auth.uid()) with check (owner_id = auth.uid())',
      t || '_owner', t);
  end loop;
end $$;

grant select, insert, update, delete on all tables in schema public to authenticated;

create index on public.game_events (game_id, seq);
create index on public.game_events (half_inning_id);
create index on public.plate_appearances (game_id, batter_id);
create index on public.plate_appearances (game_id, pitcher_id);
create index on public.pitches (plate_appearance_id);
```

- [ ] **Step 4: Apply and run the test to verify it passes**

```powershell
npx supabase db reset
npx supabase test db
```
Expected: `03_event_spine_test.sql .. ok`, 8 of 8 passing.

- [ ] **Step 5: Commit**

```powershell
git add supabase/migrations/20260918000300_event_spine.sql supabase/tests/03_event_spine_test.sql
git commit -m "feat(db): add event spine, plate appearances, and pitches"
```

---

### Task 5: Migration 4 — play resolution

**Files:**
- Create: `supabase/migrations/20260918000400_play_resolution.sql`
- Create: `supabase/tests/04_play_resolution_test.sql`

**Interfaces:**
- Consumes: `public.game_events(id, game_id, seq)`, `public.plate_appearances(id)`, `public.players(id)`, `public.teams(id)`, `public.games(id)`.
- Produces: `public.plays(id, game_id, event_id, play_type, outs_recorded, runs_scored)`, `public.hit_locations(play_id, landing_x, landing_y, stroke_path)`, `public.runner_advances(play_id, runner_id, from_base, to_base, is_out)`, `public.fielding_credits(play_id, player_id, credit_type, sequence)`, `public.substitutions(event_id, sub_type)`, `public.pitching_appearances(game_id, team_id, pitcher_id, entered_event_id, exited_event_id)`. Task 6 aggregates all of these.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/04_play_resolution_test.sql`:

```sql
begin;
select plan(9);

select has_table('public', 'plays',                 'plays table exists');
select has_table('public', 'hit_locations',         'hit_locations table exists');
select has_table('public', 'runner_advances',       'runner_advances table exists');
select has_table('public', 'fielding_credits',      'fielding_credits table exists');
select has_table('public', 'substitutions',         'substitutions table exists');
select has_table('public', 'pitching_appearances',  'pitching_appearances table exists');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','11111111-1111-1111-1111-111111111111',
        'authenticated','authenticated','scorer@example.com','x', now(), now(), now());
insert into public.teams (id, owner_id, name) values
  ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','Rockets'),
  ('33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111','Comets');
insert into public.players (id, owner_id, first_name, last_name) values
  ('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111','Bat','Ter'),
  ('55555555-5555-5555-5555-555555555555','11111111-1111-1111-1111-111111111111','Run','Ner'),
  ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','Short','Stop'),
  ('aaaaaaaa-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','Second','Base');
insert into public.games (id, owner_id, home_team_id, away_team_id, status, ruleset_snapshot)
values ('66666666-6666-6666-6666-666666666666','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'in_progress','{}'::jsonb);
insert into public.half_innings (id, owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
values ('77777777-7777-7777-7777-777777777777','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666',1,'top',
        '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222');
insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id)
values ('88888888-8888-8888-8888-888888888888','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666', 1, 'ball_in_play','77777777-7777-7777-7777-777777777777');

insert into public.plays (id, owner_id, game_id, event_id, play_type, batted_ball_type, outs_recorded, runs_scored)
values ('99999999-9999-9999-9999-999999999999','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666','88888888-8888-8888-8888-888888888888',
        'out','ground', 2, 1);

-- A 6-4-3 double play with a run scoring: several runners move on one play.
insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, is_out, advance_reason)
values ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
        '55555555-5555-5555-5555-555555555555', 3, 4, false, 'forced'),
       ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
        '44444444-4444-4444-4444-444444444444', 0, null, true, 'forced');

select is(
  (select count(*)::int from public.runner_advances where play_id = '99999999-9999-9999-9999-999999999999'),
  2,
  'one play can move multiple runners — a DP with a run scoring is representable'
);

-- Fielding credits preserve scorebook order (6-4-3)
insert into public.fielding_credits (owner_id, play_id, player_id, position, credit_type, sequence)
values ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
        'aaaaaaaa-0000-0000-0000-000000000001','SS','assist', 1),
       ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
        'aaaaaaaa-0000-0000-0000-000000000002','2B','putout', 2);

select is(
  (select string_agg(position, '-' order by sequence) from public.fielding_credits
   where play_id = '99999999-9999-9999-9999-999999999999'),
  'SS-2B',
  'fielding credits preserve the order of the play'
);

-- A runner cannot both be out and reach a base
select throws_ok(
  $$insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, is_out, advance_reason)
    values ('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999',
            '55555555-5555-5555-5555-555555555555', 1, 2, true, 'forced')$$,
  '23514',
  null,
  'a runner marked out cannot also be credited with reaching a base'
);

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

```powershell
npx supabase test db
```
Expected: FAIL — `relation "public.plays" does not exist`.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20260918000400_play_resolution.sql`:

```sql
create table public.plays (
  id                  uuid primary key default gen_random_uuid(),
  owner_id            uuid not null references public.profiles(id) on delete cascade,
  -- game_id is denormalized from game_events so the statistics views in
  -- Task 6 do not need an extra join on every aggregate.
  game_id             uuid not null references public.games(id) on delete cascade,
  event_id            uuid not null unique references public.game_events(id) on delete cascade,
  -- Nullable: steals, pickoffs, and wild pitches happen between plate appearances.
  plate_appearance_id uuid references public.plate_appearances(id) on delete cascade,
  play_type           text not null check (play_type in
                        ('hit','out','error','fielders_choice','stolen_base','caught_stealing',
                         'wild_pitch','passed_ball','balk','pickoff','defensive_indifference')),
  batted_ball_type    text check (batted_ball_type is null or batted_ball_type in
                        ('ground','line','fly','popup','bunt')),
  outs_recorded       smallint not null default 0 check (outs_recorded between 0 and 3),
  runs_scored         smallint not null default 0 check (runs_scored >= 0),
  created_at          timestamptz not null default now()
);

create table public.hit_locations (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles(id) on delete cascade,
  play_id      uuid not null unique references public.plays(id) on delete cascade,
  -- Normalized field coordinates, home plate at origin, scaled 0..1 to the park,
  -- so spray charts aggregate across differently sized fields.
  landing_x    numeric(5,3) not null,
  landing_y    numeric(5,3) not null,
  trajectory   text not null check (trajectory in ('ground','line','fly','popup','bunt')),
  distance_ft  numeric(5,1),
  -- The raw drawn polyline, kept for visual fidelity. Never queried, only rendered.
  stroke_path  jsonb,
  created_at   timestamptz not null default now()
);

-- One row PER RUNNER MOVED. Modeling advances as rows rather than columns on
-- plays is what makes a bases-loaded double play with a run scoring expressible.
create table public.runner_advances (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references public.profiles(id) on delete cascade,
  play_id        uuid not null references public.plays(id) on delete cascade,
  runner_id      uuid not null references public.players(id) on delete restrict,
  from_base      smallint not null check (from_base between 0 and 3),  -- 0 = batter at the plate
  to_base        smallint check (to_base is null or to_base between 1 and 4), -- 4 = scored
  is_out         boolean not null default false,
  out_number     smallint check (out_number is null or out_number between 1 and 3),
  advance_reason text not null check (advance_reason in
                   ('hit','walk','steal','error','wild_pitch','passed_ball',
                    'fielders_choice','forced','balk','tag_up','defensive_indifference')),
  created_at     timestamptz not null default now(),
  -- A runner is either out or safe at a base, never both.
  check ((is_out and to_base is null) or (not is_out and to_base is not null))
);

create table public.fielding_credits (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles(id) on delete cascade,
  play_id     uuid not null references public.plays(id) on delete cascade,
  player_id   uuid not null references public.players(id) on delete restrict,
  position    text not null check (position in
                ('P','C','1B','2B','3B','SS','LF','CF','RF','DH','EH')),
  credit_type text not null check (credit_type in ('putout','assist','error')),
  error_type  text check (error_type is null or error_type in ('fielding','throwing','catching')),
  -- Order within the play, so 6-4-3 notation can be reconstructed exactly.
  sequence    smallint not null check (sequence > 0),
  created_at  timestamptz not null default now(),
  check (credit_type = 'error' or error_type is null)
);

create table public.substitutions (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles(id) on delete cascade,
  event_id      uuid not null unique references public.game_events(id) on delete cascade,
  game_id       uuid not null references public.games(id) on delete cascade,
  team_id       uuid not null references public.teams(id) on delete restrict,
  player_out_id uuid references public.players(id) on delete restrict,
  player_in_id  uuid not null references public.players(id) on delete restrict,
  batting_order smallint check (batting_order is null or batting_order > 0),
  new_position  text check (new_position is null or new_position in
                  ('P','C','1B','2B','3B','SS','LF','CF','RF','DH','EH')),
  -- courtesy_runner does NOT remove the replaced player from the game; lineup
  -- replay must skip it.
  sub_type      text not null check (sub_type in
                  ('pinch_hit','pinch_run','defensive','pitching_change',
                   'courtesy_runner','re_entry')),
  created_at    timestamptz not null default now()
);

-- The FACT of a pitcher entering and leaving. Pitch counts and rest eligibility
-- are derived in Task 6, not stored here.
create table public.pitching_appearances (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null references public.profiles(id) on delete cascade,
  game_id           uuid not null references public.games(id) on delete cascade,
  team_id           uuid not null references public.teams(id) on delete restrict,
  pitcher_id        uuid not null references public.players(id) on delete restrict,
  entered_event_id  uuid not null references public.game_events(id) on delete cascade,
  exited_event_id   uuid references public.game_events(id) on delete set null,
  entered_in_inning smallint not null check (entered_in_inning > 0),
  created_at        timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['plays','hit_locations','runner_advances','fielding_credits',
                           'substitutions','pitching_appearances']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all using (owner_id = auth.uid()) with check (owner_id = auth.uid())',
      t || '_owner', t);
  end loop;
end $$;

grant select, insert, update, delete on all tables in schema public to authenticated;

create index on public.plays (game_id);
create index on public.plays (plate_appearance_id);
create index on public.runner_advances (play_id);
create index on public.runner_advances (runner_id);
create index on public.fielding_credits (play_id);
create index on public.fielding_credits (player_id);
create index on public.pitching_appearances (game_id, team_id);
```

- [ ] **Step 4: Apply and run the test to verify it passes**

```powershell
npx supabase db reset
npx supabase test db
```
Expected: `04_play_resolution_test.sql .. ok`, 9 of 9 passing.

- [ ] **Step 5: Commit**

```powershell
git add supabase/migrations/20260918000400_play_resolution.sql supabase/tests/04_play_resolution_test.sql
git commit -m "feat(db): add play resolution, runner advances, and fielding credits"
```

---

### Task 6: Migration 5 — derived statistics views

**Files:**
- Create: `supabase/migrations/20260918000500_stats_views.sql`
- Create: `supabase/tests/05_stats_views_test.sql`

**Interfaces:**
- Consumes: every table from Tasks 2–5.
- Produces: `v_play_pitcher`, `v_batting_stats`, `v_pitching_stats`, `v_fielding_stats`, `v_linescore`, `v_pitcher_workload`. These are the app's read surface for all statistics.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/05_stats_views_test.sql`:

```sql
begin;
select plan(6);

select has_view('public', 'v_batting_stats',   'v_batting_stats exists');
select has_view('public', 'v_pitching_stats',  'v_pitching_stats exists');
select has_view('public', 'v_linescore',       'v_linescore exists');
select has_view('public', 'v_pitcher_workload','v_pitcher_workload exists');

-- Seed a half-inning: one single, one home run, one strikeout.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','11111111-1111-1111-1111-111111111111',
        'authenticated','authenticated','scorer@example.com','x', now(), now(), now());
insert into public.teams (id, owner_id, name) values
  ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','Rockets'),
  ('33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111','Comets');
insert into public.players (id, owner_id, first_name, last_name) values
  ('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111','Bat','Ter'),
  ('55555555-5555-5555-5555-555555555555','11111111-1111-1111-1111-111111111111','Pit','Cher');
insert into public.games (id, owner_id, home_team_id, away_team_id, status, scheduled_at, ruleset_snapshot)
values ('66666666-6666-6666-6666-666666666666','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'final','2026-05-01T18:00:00Z',
        '{"pitch_count_rest_rules":[{"min_pitches":2,"rest_days":3}]}'::jsonb);
insert into public.half_innings (id, owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
values ('77777777-7777-7777-7777-777777777777','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666',1,'top',
        '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222');

insert into public.game_events (id, owner_id, game_id, seq, event_type, half_inning_id) values
  ('e0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',1,'pa_start','77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',2,'ball_in_play','77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',3,'pa_start','77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000004','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',4,'ball_in_play','77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000005','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',5,'pa_start','77777777-7777-7777-7777-777777777777'),
  ('e0000000-0000-0000-0000-000000000006','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',6,'pitch','77777777-7777-7777-7777-777777777777');

insert into public.pitching_appearances
  (owner_id, game_id, team_id, pitcher_id, entered_event_id, entered_in_inning)
values ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666',
        '22222222-2222-2222-2222-222222222222','55555555-5555-5555-5555-555555555555',
        'e0000000-0000-0000-0000-000000000001', 1);

insert into public.plate_appearances
  (id, owner_id, game_id, half_inning_id, start_event_id, result_event_id,
   batter_id, pitcher_id, batting_order, pa_number_in_game, result, rbi, is_complete)
values
  ('fa000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000002','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555',1,1,'single',0,true),
  ('fa000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-000000000003','e0000000-0000-0000-0000-000000000004','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555',1,2,'home_run',2,true),
  ('fa000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','77777777-7777-7777-7777-777777777777','e0000000-0000-0000-0000-000000000005','e0000000-0000-0000-0000-000000000006','44444444-4444-4444-4444-444444444444','55555555-5555-5555-5555-555555555555',1,3,'strikeout_swinging',0,true);

insert into public.pitches (owner_id, event_id, plate_appearance_id, pitch_number, outcome, balls_before, strikes_before)
values ('11111111-1111-1111-1111-111111111111','e0000000-0000-0000-0000-000000000006',
        'fa000000-0000-0000-0000-000000000003',1,'swinging_strike',0,2);

insert into public.plays (id, owner_id, game_id, event_id, plate_appearance_id, play_type, runs_scored)
values ('f0000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111',
        '66666666-6666-6666-6666-666666666666','e0000000-0000-0000-0000-000000000004',
        'fa000000-0000-0000-0000-000000000002','hit', 2);

insert into public.runner_advances (owner_id, play_id, runner_id, from_base, to_base, is_out, advance_reason)
values ('11111111-1111-1111-1111-111111111111','f0000000-0000-0000-0000-000000000002','44444444-4444-4444-4444-444444444444',1,4,false,'hit'),
       ('11111111-1111-1111-1111-111111111111','f0000000-0000-0000-0000-000000000002','44444444-4444-4444-4444-444444444444',0,4,false,'hit');

-- 3 PA, 3 AB, 2 H (single + HR) => .667
select is(
  (select h::int from public.v_batting_stats
    where player_id = '44444444-4444-4444-4444-444444444444'),
  2,
  'v_batting_stats counts a single and a home run as 2 hits'
);

-- Two runners crossed the plate in the top of the 1st
select is(
  (select runs::int from public.v_linescore
    where game_id = '66666666-6666-6666-6666-666666666666' and inning_number = 1 and half = 'top'),
  2,
  'v_linescore counts runners reaching base 4 as runs'
);

select * from finish();
rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

```powershell
npx supabase test db
```
Expected: FAIL — `relation "public.v_batting_stats" does not exist`.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20260918000500_stats_views.sql`:

```sql
-- ============================================================
-- Helper: which pitcher was responsible for each play?
-- Resolved by finding the pitching appearance for the FIELDING team whose
-- entry event precedes the play and whose exit event does not.
-- ============================================================

create view public.v_play_pitcher as
select
  pl.id       as play_id,
  pl.owner_id,
  pl.game_id,
  hi.id       as half_inning_id,
  app.pitcher_id
from public.plays pl
join public.game_events e   on e.id = pl.event_id and e.undone_at is null
join public.half_innings hi on hi.id = e.half_inning_id
join public.pitching_appearances app
  on app.game_id = e.game_id
 and app.team_id = hi.fielding_team_id
join public.game_events ent on ent.id = app.entered_event_id
left join public.game_events ex on ex.id = app.exited_event_id
where ent.seq <= e.seq
  and (ex.seq is null or ex.seq > e.seq);

-- ============================================================
-- Batting
-- ============================================================

create view public.v_batting_stats as
with counted as (
  select
    pa.owner_id,
    pa.game_id,
    pa.batter_id as player_id,
    count(*)                                                                as pa,
    count(*) filter (where pa.result not in
      ('walk','intentional_walk','hbp','sac_fly','sac_bunt','catcher_interference')) as ab,
    count(*) filter (where pa.result in ('single','double','triple','home_run')) as h,
    count(*) filter (where pa.result = 'single')      as singles,
    count(*) filter (where pa.result = 'double')      as doubles,
    count(*) filter (where pa.result = 'triple')      as triples,
    count(*) filter (where pa.result = 'home_run')    as hr,
    count(*) filter (where pa.result in ('walk','intentional_walk')) as bb,
    count(*) filter (where pa.result = 'hbp')         as hbp,
    count(*) filter (where pa.result in ('strikeout_swinging','strikeout_looking')) as k,
    count(*) filter (where pa.result = 'sac_fly')     as sf,
    coalesce(sum(pa.rbi), 0)                          as rbi
  from public.plate_appearances pa
  join public.game_events e on e.id = pa.start_event_id and e.undone_at is null
  where pa.is_complete
  group by pa.owner_id, pa.game_id, pa.batter_id
)
select
  c.*,
  round(c.h::numeric / nullif(c.ab, 0), 3) as avg,
  round((c.h + c.bb + c.hbp)::numeric / nullif(c.ab + c.bb + c.hbp + c.sf, 0), 3) as obp,
  round((c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0), 3) as slg,
  round(
    (c.h + c.bb + c.hbp)::numeric / nullif(c.ab + c.bb + c.hbp + c.sf, 0)
    + (c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0), 3) as ops
from counted c;

-- ============================================================
-- Pitching
--
-- NOTE ON EARNED RUNS: official rule 9.16 requires reconstructing the inning as
-- it would have gone without errors. This view uses a documented simplification:
-- a run is UNEARNED if the runner who scored reached base via an error, or if
-- the play that scored them was charged with an error. This is correct for the
-- common cases and wrong for rare ones (e.g. an error that merely extends an
-- inning). Revisit if box scores disagree with the official scorer.
-- ============================================================

create view public.v_pitching_stats as
with outs as (
  select vpp.owner_id, vpp.game_id, vpp.pitcher_id, sum(pl.outs_recorded) as outs_recorded
  from public.plays pl
  join public.v_play_pitcher vpp on vpp.play_id = pl.id
  group by vpp.owner_id, vpp.game_id, vpp.pitcher_id
),
runs as (
  select
    vpp.owner_id, vpp.game_id, vpp.pitcher_id,
    count(*)                                          as r,
    count(*) filter (where not ra_flag.unearned)      as er
  from public.runner_advances ra
  join public.plays pl on pl.id = ra.play_id
  join public.v_play_pitcher vpp on vpp.play_id = pl.id
  cross join lateral (
    select (pl.play_type = 'error'
            or exists (select 1 from public.fielding_credits fc
                        where fc.play_id = pl.id and fc.credit_type = 'error')) as unearned
  ) ra_flag(unearned)
  where ra.to_base = 4 and not ra.is_out
  group by vpp.owner_id, vpp.game_id, vpp.pitcher_id
),
batters as (
  select
    pa.owner_id, pa.game_id, pa.pitcher_id,
    count(*)                                                                as bf,
    count(*) filter (where pa.result in ('single','double','triple','home_run')) as h,
    count(*) filter (where pa.result in ('walk','intentional_walk'))         as bb,
    count(*) filter (where pa.result in ('strikeout_swinging','strikeout_looking')) as k
  from public.plate_appearances pa
  join public.game_events e on e.id = pa.start_event_id and e.undone_at is null
  where pa.is_complete
  group by pa.owner_id, pa.game_id, pa.pitcher_id
),
pitch_counts as (
  select pa.owner_id, pa.game_id, pa.pitcher_id, count(p.id) as pitches
  from public.pitches p
  join public.plate_appearances pa on pa.id = p.plate_appearance_id
  join public.game_events e on e.id = p.event_id and e.undone_at is null
  group by pa.owner_id, pa.game_id, pa.pitcher_id
)
select
  b.owner_id,
  b.game_id,
  b.pitcher_id                                  as player_id,
  coalesce(o.outs_recorded, 0)                  as outs_recorded,
  round(coalesce(o.outs_recorded, 0) / 3.0, 1)  as ip,
  b.bf, b.h, b.bb, b.k,
  coalesce(pc.pitches, 0)                       as pitches,
  coalesce(r.r, 0)                              as r,
  coalesce(r.er, 0)                             as er,
  round(coalesce(r.er, 0) * 27.0 / nullif(coalesce(o.outs_recorded, 0), 0), 2) as era,
  round((b.bb + b.h)::numeric / nullif(coalesce(o.outs_recorded, 0) / 3.0, 0), 2) as whip
from batters b
left join outs        o  on o.game_id  = b.game_id and o.pitcher_id  = b.pitcher_id
left join runs        r  on r.game_id  = b.game_id and r.pitcher_id  = b.pitcher_id
left join pitch_counts pc on pc.game_id = b.game_id and pc.pitcher_id = b.pitcher_id;

-- ============================================================
-- Fielding
-- ============================================================

create view public.v_fielding_stats as
select
  fc.owner_id,
  pl.game_id,
  fc.player_id,
  fc.position,
  count(*) filter (where fc.credit_type = 'putout') as po,
  count(*) filter (where fc.credit_type = 'assist') as a,
  count(*) filter (where fc.credit_type = 'error')  as e,
  round(
    (count(*) filter (where fc.credit_type in ('putout','assist')))::numeric
    / nullif(count(*), 0), 3) as fielding_pct
from public.fielding_credits fc
join public.plays pl      on pl.id = fc.play_id
join public.game_events ev on ev.id = pl.event_id and ev.undone_at is null
group by fc.owner_id, pl.game_id, fc.player_id, fc.position;

-- ============================================================
-- Linescore
-- ============================================================

-- Each metric is computed in its own lateral. A single flat join would fan out:
-- one play with two runner_advances would duplicate the plate_appearance row
-- and double-count hits.
create view public.v_linescore as
select
  hi.owner_id,
  hi.game_id,
  hi.inning_number,
  hi.half,
  hi.batting_team_id,
  coalesce(r.runs, 0)    as runs,
  coalesce(h.hits, 0)    as hits,
  coalesce(er.errors, 0) as errors
from public.half_innings hi
left join lateral (
  select count(*) as runs
  from public.game_events e
  join public.plays pl            on pl.event_id = e.id
  join public.runner_advances ra  on ra.play_id = pl.id
  where e.half_inning_id = hi.id and e.undone_at is null
    and ra.to_base = 4 and not ra.is_out
) r on true
left join lateral (
  select count(*) as hits
  from public.plate_appearances pa
  join public.game_events e on e.id = pa.result_event_id and e.undone_at is null
  where pa.half_inning_id = hi.id and pa.is_complete
    and pa.result in ('single','double','triple','home_run')
) h on true
left join lateral (
  select count(*) as errors
  from public.game_events e
  join public.plays pl           on pl.event_id = e.id
  join public.fielding_credits fc on fc.play_id = pl.id
  where e.half_inning_id = hi.id and e.undone_at is null
    and fc.credit_type = 'error'
) er on true;

-- ============================================================
-- Pitcher workload — a compliance artifact, not a vanity stat.
-- Most youth leagues mandate pitch limits and required rest days.
-- ============================================================

create view public.v_pitcher_workload as
select
  app.owner_id,
  app.game_id,
  app.pitcher_id,
  g.scheduled_at::date                     as game_date,
  coalesce(pc.pitches, 0)                  as pitches_thrown,
  coalesce(rest.rest_days, 0)              as rest_days_required,
  (g.scheduled_at::date + coalesce(rest.rest_days, 0)) as eligible_to_pitch_on
from public.pitching_appearances app
join public.games g on g.id = app.game_id
left join lateral (
  select count(p.id) as pitches
  from public.pitches p
  join public.plate_appearances pa on pa.id = p.plate_appearance_id
  join public.game_events e on e.id = p.event_id and e.undone_at is null
  where pa.game_id = app.game_id and pa.pitcher_id = app.pitcher_id
) pc on true
left join lateral (
  select max((rule->>'rest_days')::int) as rest_days
  from jsonb_array_elements(
         coalesce(g.ruleset_snapshot->'pitch_count_rest_rules', '[]'::jsonb)) rule
  where (rule->>'min_pitches')::int <= coalesce(pc.pitches, 0)
) rest on true;

-- Views need their own select grant; they are not covered by the table grants.
grant select on public.v_play_pitcher, public.v_batting_stats, public.v_pitching_stats,
                public.v_fielding_stats, public.v_linescore, public.v_pitcher_workload
  to authenticated;
```

- [ ] **Step 4: Apply and run the test to verify it passes**

```powershell
npx supabase db reset
npx supabase test db
```
Expected: `05_stats_views_test.sql .. ok`, 6 of 6 passing, and `All tests successful.` across all six test files.

- [ ] **Step 5: Commit**

```powershell
git add supabase/migrations/20260918000500_stats_views.sql supabase/tests/05_stats_views_test.sql
git commit -m "feat(db): add derived batting, pitching, fielding, and workload views"
```

---

### Task 7: RLS isolation test

**Files:**
- Create: `supabase/tests/06_rls_isolation_test.sql`

**Interfaces:**
- Consumes: every table from Tasks 2–5.
- Produces: proof that a signed-in user cannot read another user's rows. No schema changes.

This is its own task because a reviewer could reasonably approve the schema while rejecting the isolation guarantees, and because RLS bugs are silent until they are a breach.

- [ ] **Step 1: Write the failing test**

Create `supabase/tests/06_rls_isolation_test.sql`:

```sql
begin;
select plan(3);

-- Two separate users, each with one team.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'authenticated','authenticated','alice@example.com','x', now(), now(), now()),
       ('00000000-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'authenticated','authenticated','bob@example.com','x', now(), now(), now());

insert into public.teams (id, owner_id, name) values
  ('a0000000-0000-0000-0000-00000000000a','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Alice Team'),
  ('b0000000-0000-0000-0000-00000000000b','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Bob Team');

-- Act as Alice.
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","role":"authenticated"}';

select is(
  (select count(*)::int from public.teams),
  1,
  'Alice sees only her own team'
);

select is(
  (select name from public.teams),
  'Alice Team',
  'the row Alice sees is hers'
);

-- Alice cannot create a row owned by Bob.
select throws_ok(
  $$insert into public.teams (owner_id, name)
    values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Forged Team')$$,
  '42501',
  null,
  'Alice cannot insert a row owned by Bob — WITH CHECK blocks it'
);

reset role;
select * from finish();
rollback;
```

- [ ] **Step 2: Run the test**

```powershell
npx supabase test db
```
Expected: PASS if the policies from Tasks 2–5 are correct. **If any assertion fails, the RLS policy on `teams` is wrong — fix the policy in a new migration rather than editing a previous one.**

- [ ] **Step 3: Commit**

```powershell
git add supabase/tests/06_rls_isolation_test.sql
git commit -m "test(db): verify RLS isolates users across owned tables"
```

---

## Verification

Run from the project root with Docker Desktop running:

1. **Full rebuild from scratch:** `npx supabase db reset` — replays all six migrations with no errors.
2. **Whole suite:** `npx supabase test db` — all six test files pass.
3. **Schema inspection:** `npx supabase db diff` — reports no drift between migrations and the running database.
4. **Table count:** 19 tables in `public` (7 org + 3 game setup + 3 event spine + 6 play resolution). Confirm with:
   ```powershell
   $db = (docker ps --filter "name=supabase_db" --format "{{.Names}}" | Select-Object -First 1)
   docker exec -i $db psql -U postgres -d postgres -c "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE';"
   ```
   Expected: `19`. (The container name is discovered rather than hardcoded — it derives from `config.toml`'s project id.)
5. **No remote impact:** confirm `supabase/config.toml` has no `project_id` linking to the hosted project — this plan never pushes. Deployment is a separate, later decision.

## Notes and risks

- **Earned runs are approximated.** `v_pitching_stats` documents the simplification inline. If the app ever needs official-scorer-grade ER, it requires full inning reconstruction and should become a PL/pgSQL function rather than a view.
- **`v_play_pitcher` assumes at most one active pitching appearance per team at a time.** If two appearances overlap because of a bad client write, plays will be double-counted. A future migration should add an exclusion constraint on the seq range.
- **Lineup replay is not implemented here.** Deriving "who is at bat now" from `lineup_slots` + `substitutions` is application logic, planned separately, and must skip `sub_type = 'courtesy_runner'`.
- **Migration timestamps are fixed** at `20260918000000`–`20260918000500`. If the executor generates new ones with `supabase migration new`, keep this relative order.
- **These migrations are never pushed to the hosted project by this plan.** Per the chosen workflow, remote deployment is decided separately after the schema is reviewed locally.
