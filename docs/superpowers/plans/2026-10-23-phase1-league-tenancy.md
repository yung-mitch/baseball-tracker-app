# Phase 1 — League tenancy and role foundation (DB)

**Spec:** `docs/superpowers/specs/2026-10-23-mllb-platform-design.md` (sections "Roles and permissions" and "Phase 1"). The spec is binding.

**Goal:** replace the single-user `owner_id = auth.uid()` access model with leagues, league/team memberships and roles, enforced by RLS. Keep every existing scoring RPC working, now gated by "may this user score this game".

## Global Constraints
- Forward-only migrations: add NEW files under `supabase/migrations/` dated `20261023…`. Never edit an existing migration file.
- Local and dev data may be discarded. Migrations may `delete from`/truncate existing rows as postgres before adding NOT NULL columns.
- Keep the existing conventions:
  - text + CHECK instead of enums
  - `security invoker` scoring RPCs with `set search_path = public, pg_temp`
  - EXECUTE revoked from `public, anon` and granted to `authenticated`
  - soft delete (`deleted_at`)
  - no DELETE/TRUNCATE/MAINTAIN for `authenticated`/`anon`, except where an existing grant (lineup_slots DELETE) already exists
- Authorization helper functions live in a new schema `private`:
  - `security definer`, `stable`, `set search_path = public, pg_temp`
  - `usage` on the schema and `execute` on the functions granted to `authenticated` (RLS policies call them as the caller)
  - not callable by `anon`
- Error codes:
  - `42501` for permission denied in RPCs
  - `22023` for a bad argument
  - `P0002` for unknown id
  - `55000` for wrong state (matches existing RPCs)
- Roles, exact strings:
  - `league_memberships.role ∈ ('commissioner','league_admin','viewer')`
  - `team_memberships.role ∈ ('manager','team_admin','viewer')`
- **League staff** = commissioner or league_admin of that league, or a super admin.
- **Team staff** = manager or team_admin of that team.
- **Scorer of a game** = league staff of the game's league, or team staff of `games.scorer_team_id`.
- pgTAP tests: `supabase/tests/NN_*_test.sql`, using the existing `begin; select plan(N); … finish(); rollback;` and `set local role authenticated` + `request.jwt.claims` impersonation style (see `supabase/tests/06_rls_isolation_test.sql`).
- Run:
  - `npx supabase db reset` (applies migrations + `supabase/seed.sql`)
  - `npx supabase test db`
  - the stack is already running (`npx supabase start` if not)

## Ruling carried from planning
- The `_`-prefixed scoring helpers stay in `public` (not moved to `private`): the app calls `_lineup` directly, and the security-invoker RPCs need EXECUTE on them anyway, so moving them buys nothing.
- Tests 01–10 will fail between Task 1 and Task 4 because their fixtures use `owner_id`. Task 4 restores them; Tasks 1–3 only need their own new test files green.

---

## Task 1: Tenancy schema and authorization helpers

New migration `supabase/migrations/20261023000100_league_tenancy_schema.sql` plus test `supabase/tests/11_tenancy_schema_test.sql`.

**1. Clear dev data first**
- As postgres, delete all rows from every public table except `profiles`, in FK-safe order (or `truncate … cascade`), so NOT NULL columns can be added.

**2. profiles**
- Add `is_super_admin boolean not null default false`.
- Users must NOT be able to set it. Revoke table-level UPDATE on `profiles` from `authenticated` and grant `update (display_name)` only.
- Replace `profiles_self` with:
  - SELECT: own row, any row of a user who shares a league with the caller (via `private.shares_league(id)`), or caller is super admin.
  - UPDATE: own row only.
  - No INSERT policy (the trigger creates profiles).

**3. leagues**
- Add `slug text unique` (nullable) and `timezone text not null default 'America/New_York'`.
- Add `created_by uuid references profiles(id) on delete set null default auth.uid()`.

**4. New table `league_accounts`**
- Columns:
  - `league_id uuid primary key references leagues on delete cascade`
  - `plan text not null default 'free' check (plan in ('free','standard','premium'))`
  - `status text not null default 'active' check (status in ('active','past_due','cancelled'))`
  - `billing_contact_name text`, `billing_email text`, `notes text`
  - timestamps + `updated_at` trigger

**5. rulesets**
- Add `league_id uuid not null references leagues on delete cascade`.

**6. seasons**
- `league_id` becomes NOT NULL.
- Add `is_current boolean not null default false` and a partial unique index: one current season per league.
- Add `unique (id, league_id)` for composite FKs.

**7. teams**
- Add `league_id uuid not null references leagues on delete cascade`.
- Add `abbreviation text check (char_length(abbreviation) between 1 and 4)`.
- Add `primary_color text` and `secondary_color text`, both `check (… ~ '^#[0-9A-Fa-f]{6}$')`, nullable.
- Add `unique (id, league_id)`.

**8. players**
- Add `league_id uuid not null references leagues on delete cascade` and `unique (id, league_id)`.

**9. New table `team_staff`** (non-user coaching personnel)
- `id`, `team_id not null references teams`, `name text not null`, `title text` (e.g. 'Head Coach'), `email text`, `phone text`, timestamps, `deleted_at`.

**10. New table `league_memberships`**
- `league_id`, `user_id references profiles`, `role` (see Global Constraints), `created_at`.
- `primary key (league_id, user_id)`.

**11. New table `team_memberships`**
- `team_id`, `user_id`, `role`, `created_at`.
- `primary key (team_id, user_id)`.

**12. New table `invites`**
- Columns:
  - `id uuid pk`
  - `code text not null unique`
  - `league_id not null`
  - `team_id null`
  - `role text not null`
  - `created_by references profiles default auth.uid()`
  - `expires_at timestamptz not null default now() + interval '14 days'`
  - `max_uses int not null default 1 check (max_uses > 0)`
  - `use_count int not null default 0`
  - `revoked_at timestamptz`
  - `created_at`
- CHECK: when `team_id` is null, `role ∈ ('commissioner','league_admin','viewer')`; otherwise `role ∈ ('manager','team_admin','viewer')`.
- Composite FK so the team belongs to the league: `(team_id, league_id) → teams(id, league_id)`.

**13. games**
- Add `league_id uuid not null`.
- `season_id` becomes NOT NULL.
- Add composite FKs `(season_id, league_id) → seasons(id, league_id)`, `(home_team_id, league_id) → teams(id, league_id)`, `(away_team_id, league_id) → teams(id, league_id)`.
- Add `scorer_team_id uuid` with `check (scorer_team_id in (home_team_id, away_team_id))`.
- A BEFORE INSERT trigger defaults `scorer_team_id` to `home_team_id` when null.
- Add `created_by uuid references profiles on delete set null default auth.uid()`.

**14. Same-league integrity triggers** (BEFORE INSERT OR UPDATE, raising `23514`)
- `roster_entries`: the team, season and player all share one league.
- `lineup_slots`: `team_id` is the game's home or away team.
- `half_innings`: `{batting_team_id, fielding_team_id}` = `{home, away}` of the game.

**15. Soft-delete guard on leagues**
- A trigger rejects a change to `leagues.deleted_at` unless the caller is the league's commissioner or a super admin (`42501`).
- Bypass when `auth.uid()` is null (postgres/service role).

**16. `private` schema helpers** (all `stable`, security definer, `search_path = public, pg_temp`, NULL-safe: return false/null for unknown ids)
- `private.is_super_admin() returns boolean`
- `private.league_role(p_league uuid) returns text`: the caller's league membership role or null.
- `private.is_league_member(p_league uuid) returns boolean`: league membership, or a team membership on any team in that league, or super admin.
- `private.is_league_staff(p_league uuid) returns boolean`: commissioner or league_admin, or super admin.
- `private.is_commissioner(p_league uuid) returns boolean`: includes super admin.
- `private.team_role(p_team uuid) returns text`
- `private.is_team_manager(p_team uuid) returns boolean`: manager of that team, or league staff of the team's league.
- `private.is_team_staff(p_team uuid) returns boolean`: manager or team_admin of that team, or league staff of the team's league.
- `private.can_score_game(p_game uuid) returns boolean`: league staff of the game's league, or team staff of `scorer_team_id`.
- `private.can_edit_lineup(p_game uuid, p_team uuid) returns boolean`: `can_score_game`, or team staff of `p_team` when `p_team` is in that game.
- `private.game_of_play(p_play uuid) returns uuid` and `private.game_of_event(p_event uuid) returns uuid`: for child-table policies.
- `private.shares_league(p_user uuid) returns boolean`: the caller and `p_user` are both members (league or team level) of at least one common league.

**17. Indexes**
- On every new FK column.
- `league_memberships(user_id)` and `team_memberships(user_id)`.

**Do not** touch `owner_id` columns or existing RLS policies in this task (Task 2 does).

**Tests** (`11_tenancy_schema_test.sql`)
- The new tables/columns exist.
- The CHECK and composite-FK rejections work: cross-league team in a game, a bad color, the invite role/team mismatch, the scorer team not in the game.
- The scorer default trigger works.
- The same-league triggers reject mismatches.
- `is_super_admin` can't be updated by `authenticated`.
- Each helper returns the right answer for:
  - super admin
  - commissioner
  - league_admin
  - league viewer
  - manager
  - team_admin
  - team viewer
  - an outsider
- Fixtures insert as postgres (`owner_id` columns still exist and are NOT NULL in this task, so fixtures must supply them).

## Task 2: Remove owner_id and rewrite RLS, views and RPCs

New migration `supabase/migrations/20261023000200_role_based_access.sql` plus test `supabase/tests/06_permission_matrix_test.sql` (replace the old `06_rls_isolation_test.sql`; delete that file).

**1. Drop old policies, then the columns**
- Drop every `<table>_owner` policy.
- Drop the `owner_id` column from every table that has it. `drop … cascade` drops the dependent views; that's expected.
- Update `public.game_events_append_only()` so it no longer references `owner_id`.

**2. New RLS policies**
- Explicit per table and per command: SELECT, INSERT, UPDATE, and DELETE only on `lineup_slots`.
- Name them `<table>_<cmd>`.
- Use the `private` helpers. Read access = `private.is_league_member(<league of row>)`. Rules:

| Table | Write rule |
|---|---|
| `leagues` | SELECT member; UPDATE staff; no INSERT policy (Task 3 RPC) |
| `league_accounts` | SELECT/UPDATE commissioner only |
| `rulesets`, `seasons` | INSERT/UPDATE league staff |
| `teams` | INSERT league staff; UPDATE `is_team_manager(id)` |
| `team_staff` | INSERT/UPDATE `is_team_manager(team_id)` |
| `players` | INSERT league staff or manager of any team in that league; UPDATE league staff or manager of a team the player has a roster entry on |
| `roster_entries` | INSERT/UPDATE `is_team_manager(team_id)` |
| `league_memberships`, `team_memberships` | SELECT league members; no write policies (Task 3 RPCs) |
| `invites` | SELECT league staff of `league_id` or manager of `team_id`; no write policies |
| `games` | INSERT league staff; UPDATE `can_score_game(id)` |
| `lineup_slots` | INSERT/UPDATE/DELETE `can_edit_lineup(game_id, team_id)` |
| `half_innings`, `game_events`, `plate_appearances`, `plays`, `substitutions`, `pitching_appearances` | INSERT/UPDATE `can_score_game(game_id)` |
| `pitches` | via `private.game_of_event(event_id)` |
| `hit_locations`, `runner_advances`, `fielding_credits` | via `private.game_of_play(play_id)` |

- Child-table SELECT uses the league of the game.
- Grant SELECT/INSERT/UPDATE on new tables to `authenticated` per the existing pattern. Revoke INSERT/UPDATE on `league_memberships`, `team_memberships`, `invites` and `league_accounts` (INSERT) from `authenticated` so only security-definer RPCs write them.

**3. Recreate all 7 stats views without `owner_id`**
- The views are in `20260918000500_stats_views.sql`. Keep the same names, columns minus `owner_id`, `security_invoker = true`, and grants.
- Joins that keyed on owner_id key on `(game_id, pitcher_id)` instead.
- Keep the existing explanatory comments where still true; update the ones that mention owner_id.

**4. Recreate every function whose body inserts or reads `owner_id`**
- Use `create or replace` with the LATEST definition. The latest wins in migration order 0100 → 0400; for example `undo_last` and `substitute` come from `20261016000400_final_fixes.sql`.
- Each body is identical except `owner_id` is removed from the column lists and values.
- `grep -n owner_id supabase/migrations/2026101*.sql` lists them.
- Behavior must not change otherwise.

**5. Tests** (`06_permission_matrix_test.sql`)
- Two leagues, A and B.
- League A has:
  - commissioner, league_admin, league viewer
  - teams T1 and T2, each with a manager and a team_admin
  - a team viewer on T1
  - a super admin with no membership
  - a game T1 (home, scorer) vs T2
- League B has its own commissioner.
- For each persona, assert allow/deny (`lives_ok`/`throws_ok`, or a visible row count) for each spec matrix cell, against representative tables:
  - read league A games and stats views
  - update `league_accounts`
  - soft-delete the league
  - update the ruleset
  - insert a team
  - update T1 colors
  - insert `team_staff` on T1
  - insert a `roster_entries` row on T1
  - insert `lineup_slots` for T1 and for T2
  - call `record_pitch` on the game (scorer allowed; T2's manager denied, because T2 is not the scorer)
- League B's commissioner sees nothing of league A.
- Viewers can SELECT but every write fails.

## Task 3: League, invite and membership RPCs

New migration `supabase/migrations/20261023000300_league_membership_rpcs.sql` plus test `supabase/tests/12_membership_rpcs_test.sql`.

**General rules**
- All functions are `security definer`, `search_path = public, pg_temp`, and validate the caller themselves using the `private` helpers.
- EXECUTE goes to `authenticated` only.

**1. `public.create_league(p_name text, p_timezone text default 'America/New_York') returns uuid`**
- Requires a signed-in caller.
- In one transaction it inserts:
  - the league
  - `league_accounts` (defaults)
  - a ruleset named 'Default rules' with `league_id`, also set as `leagues.ruleset_id`
  - a current season named `<year of now()> Season`
  - a commissioner membership for the caller
- Returns the league id.
- A blank name raises `22023`.

**2. `public.create_invite(p_league uuid, p_role text, p_team uuid default null, p_max_uses int default 1, p_expires_in interval default '14 days') returns table(id uuid, code text)`**

Permission:
| Invite role | Who may create it |
|---|---|
| `commissioner` | commissioner only |
| `league_admin`, league `viewer` | league staff |
| team `manager` | league staff |
| `team_admin`, team `viewer` | `is_team_manager(p_team)` |

- Code: 8 characters from the alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`. Retry on unique collision.

**3. `public.redeem_invite(p_code text) returns jsonb`**
- Returns `{league_id, team_id, role}`.
- Lookup is case-insensitive and trims whitespace.
- Rejects with `22023` when the invite is unknown, revoked, expired or used up.
- Increments `use_count`.
- Upserts the membership (league or team) and never demotes: if the caller already has a higher role at that scope, keep it.
  - League rank: commissioner > league_admin > viewer.
  - Team rank: manager > team_admin > viewer.
- Locks the invite row (`for update`) so concurrent redemptions can't exceed `max_uses`.

**4. `public.revoke_invite(p_invite uuid)`**
- Allowed for the creator, league staff, or the team's manager for team invites.

**5. `public.set_league_role(p_league, p_user, p_role)` and `public.remove_league_member(p_league, p_user)`**
- League staff required.
- Only a commissioner may grant, change or remove a commissioner.
- Can't remove or demote the last commissioner (`55000`).
- A user may remove themselves, except the last commissioner.

**6. `public.set_team_role(p_team, p_user, p_role)` and `public.remove_team_member(p_team, p_user)`**
- `is_team_manager` required.
- A manager may only set team_admin or viewer, and can't change another manager. League staff may do anything at team scope.

**7. `public.my_memberships() returns jsonb`**
- A convenience for the app: the caller's leagues, each with name, league role, `is_super_admin`, and the teams where they have a team role (team id, name, role).
- Includes every league for a super admin.

**Tests:** every success path and every guard above, impersonating the right users.

## Task 4: Port existing pgTAP tests 01–10 to the tenancy model

- Update the fixtures in `supabase/tests/01_*` … `10_*` (except 06, which Task 2 replaced):
  - remove `owner_id`
  - create a league, season, teams and players with `league_id`, plus memberships for the impersonated user (commissioner, or the scorer team's staff)
- Keep every existing assertion's intent. Change assertion counts only where an assertion about `owner_id` itself no longer applies; replace it with the equivalent membership-based assertion.
- In `01_identity_rules_org_test.sql`, add assertions for the new tables having RLS enabled.
- `npx supabase test db` must be fully green.

## Task 5: Seed, generated types and minimal app compatibility

**1. Rewrite `supabase/seed.sql`**
- Keep the existing pattern for creating auth users, with password `devtest123`.
- Users:
  - `super@example.test` (`is_super_admin = true`)
  - `commish@example.test`
  - `leagueadmin@example.test`
  - `viewer@example.test` (league viewer)
  - for each of 5 teams, `manager.<team>@example.test` and `scorer.<team>@example.test` (team_admin)
  - keep `dev-test1@example.test` as commissioner too, for continuity
- One league "MLLB Demo League" with:
  - ruleset: 6 innings, mercy 10 after 4, max 85 pitches, rest ladder `[{"min_pitches":66,"rest_days":4},{"min_pitches":51,"rest_days":3},{"min_pitches":36,"rest_days":2},{"min_pitches":21,"rest_days":1}]`
  - current season
  - 5 teams (Tigers, Hawks, Bears, Sharks, Eagles) with abbreviations and colors
  - 12 players per team with roster entries (keep the existing jersey/position pattern)
  - a few `team_staff` coaches
  - 6 scheduled games over the next two weeks
- No finished game: the RPC-driven play log is too long to seed by hand. Phase 5 adds one.
- The header comment lists every login.

**2. Regenerate `src/lib/database.types.ts`**
- `npx supabase gen types typescript --local > src/lib/database.types.ts`.

**3. Minimal app compatibility** so `npx tsc --noEmit`, `npm test` and `npm run lint` pass and the existing flows still work for a commissioner:
- Remove `owner_id` from inserts in `src/lib/roster-api.ts` and `src/lib/game-api.ts`.
- `src/lib/season.ts` finds the current season (`is_current`) of the first league the user belongs to, instead of the hidden "Default season", and exposes its `league_id`.
- Team and player creation pass `league_id`.
- Game creation passes `league_id` and `season_id`.
- Update the affected Jest tests (`src/lib/__tests__/season.test.ts`, `game-api.test.ts`).
- Phase 2 builds the real league context; keep this change small.
