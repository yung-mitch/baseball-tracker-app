# Phase 8 — Organizations, role ladder, cascading invites: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** one organization runs several leagues.
- Owners, admins and viewers act across every league in their organization.
- Invites cascade down a fixed role ladder.
- Billing lives on the organization.
- Users switch organizations in Settings and switch leagues from the main tabs.
- Each person's permissions are scoped to each organization separately.

**Architecture:**
- **Database first.** Three migrations: schema and effective role, RPCs, invites. Each gets its own pgTAP file.
- **Access logic.** It stays in `private.*` helpers. `private.league_role` folds in the organization role, so every existing policy follows.
- **Seed.** Rebuilt as a fixed script that scores games through the real RPCs.
- **App.** `LeagueProvider` becomes an organization-plus-league context. The new screens hang off it.

**Tech Stack:** Expo SDK 57, expo-router, React 19, React Query v5, supabase-js, AsyncStorage, Postgres 17 with pgTAP, GitHub Actions CI.

**Spec:** `docs/superpowers/specs/2026-10-27-mllb-phases-6-8-design.md`, Phase 8: the decisions G1 to G11 and sections 8.1 to 8.6. They are binding. Read the handbook's `permissions.md` and `data-model.md` (tenancy, invites, RLS) before any DB task.

## Global Constraints

- **Expo SDK 57.** Read https://docs.expo.dev/versions/v57.0.0/ before using any Expo or expo-router API.
- **The database is the authority.** The app only hides or disables controls.
- **Persona tests.** Every new or changed write path, and every changed read policy, gets pgTAP tests for each persona it affects:
  - super admin;
  - org owner, org admin, org viewer;
  - commissioner, league admin;
  - team manager, team admin, team viewer, league viewer;
  - a member of another organization;
  - **the mixed user (G5)**.
- **Permissions are per scope (G5).** No code path may compute a "highest role anywhere". Every check resolves the role for the exact organization, league or team involved.
- **New migrations:**
  - named `2026102800NN00_<name>.sql` from `20261028000400`;
  - `search_path = public, pg_temp` pinned;
  - callable RPCs `EXECUTE` for `authenticated` only; trigger functions revoked from everyone;
  - text + CHECK, never enums; soft delete, never hard delete;
  - views `security_invoker`.
- **Changing an RPC's arguments.** Drop the old signature, then create the new one and re-grant it.
- **Pinned phrases.** RPC message text the app matches is pinned by exact phrase in pgTAP. New pinned phrases: `last owner` and `viewer invites are turned off`.
- **Regenerate types** after each migration: `npx supabase gen types typescript --local > src/lib/database.types.ts`. The CI `types` job diffs it.
- **App conventions:**
  - UI from `src/components/ui.tsx`; theme from `useTheme()`; imports use `@/`.
  - Pure logic in `src/lib/*.ts`, with tests.
  - League-scoped query keys put the league id second; organization-scoped keys put the organization id second (`['org-members', orgId]`).
  - No raw server text on screens; errors go through `FriendlyError`.
  - AsyncStorage reads and writes are wrapped in try/catch.
- **Commands on this machine:**
  - `npx jest --maxWorkers=2`;
  - `NODE_OPTIONS=--max-old-space-size=3072` for `tsc` and lint;
  - `npx supabase db reset && npx supabase test db`.
- **Git:**
  - Never stash, reset or checkout, and never touch others' files or `.env*`.
  - No `String.replace` replacement strings on Markdown.
  - Commits use conventional messages and end `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Handbook (binding).** Update it in the same commit. Pre-assigned decisions:
  - D-74: the organization model and effective role;
  - D-75: the invite ladder, caps and team switch;
  - D-76: active organization plus league in the app;
  - D-77: billing on the organization;
  - D-78: the last-owner guard replaces last-commissioner;
  - D-79: the seed as a fixed scripted generator.

## Review Focus

1. **The mixed user across three organizations.** As `mixed@`:
   - Ogdenville: can manage everything.
   - Shelbyville: can only read.
   - Springfield Minors: can manage as commissioner.
   - Springfield Majors and the Springfield organization: can see and change nothing.

   *Tests:* Task 1 `36_organizations_test.sql` "mixed user matrix"; Task 5 `permissions.test.ts` "mixed user".
2. **An org admin tries to reach owner-only things:** grant owner, change an owner, open billing, invite a commissioner. All are refused by the DB and hidden in the app.
   *Tests:* Task 2 `37_org_rpcs_test.sql`; Task 3 `38_invite_ladder_test.sql`.
3. **A parent's forwarded viewer code** works once, then is used up. After the manager turns viewer invites off, an unused code is refused with "viewer invites are turned off".
   *Test:* Task 3 "viewer invite caps and switch".
4. **Switching organization in Settings** lands on that organization's last league. The Home switcher lists only the active organization's leagues, never another organization's.
   *Test:* Task 6 `LeagueSwitcher.test.tsx`.
5. **The last owner leaves or is demoted:** refused, and the organization keeps an owner.
   *Test:* Task 2 "last owner".

---

### Task 1: Organizations schema, migration of existing data, effective role (DB)

**Files:**
- Create: `supabase/migrations/20261028000400_organizations.sql`, `supabase/tests/36_organizations_test.sql`
- Modify: `supabase/tests/06_permission_matrix_test.sql` (organization rows), the other existing tests that create leagues directly (they must now give an organization), types; `docs/handbook/data-model.md`, `permissions.md`, `decisions.md`

**Interfaces (spec 8.1):**
- **Tables:** `organizations`, `organization_memberships` (`role` is one of `owner`, `admin`, `viewer`), `organization_accounts`.
- **Columns:** `leagues.organization_id` (`not null`, immutable after insert: a trigger raises `42501`); `teams.viewer_invites_enabled boolean not null default true`.
- **Helpers:**
  - `private.org_role(p_org uuid) returns text`: the caller's role or null.
  - `private.org_of_league(p_league uuid) returns uuid`.
  - `private.is_org_member(p_org uuid)` and `private.is_org_owner(p_org uuid)`.
  - `private.league_role(p_league)` returns the higher of the direct role and the mapped organization role. The mapping is owner → `commissioner`, admin → `league_admin`, viewer → `viewer`. The rank is `commissioner` > `league_admin` > `viewer`.
- **RLS:**
  - organizations and organization memberships can be read by organization members, and by members of any of the organization's leagues (organization name only);
  - accounts can be read and written by owners and super admins only.
- **Data migration:**
  - one organization per existing league, named after it;
  - each league's commissioners become owners;
  - the league's `league_accounts` row is copied to `organization_accounts`;
  - `league_accounts` stays readable for one migration, and Task 2 drops it after the app stops reading it in Task 7. Plan rule: Task 2 drops it, and Task 7 removes the app's reads.
- **Guards:** remove the last-commissioner guard (G8).

**Steps:**
- [ ] **Step 1: Write the failing tests** in `36`:
  - "migration of existing league" (a league created the old way in the test gets an organization, and its commissioners become owners);
  - "organization_id immutable";
  - "league_role folds org role" (owner→commissioner, admin→league_admin, viewer→viewer; a direct role higher than the organization role wins);
  - "mixed user matrix" (build the three organizations from Review Focus 1 inside the test);
  - "accounts owner-only";
  - "other org sees nothing".

  Extend `06` with the three organization personas for every existing capability row.
- [ ] **Step 2:** Run the DB tests and confirm they fail.
- [ ] **Step 3:** Write the migration. Update any existing tests and helpers that insert leagues directly, keeping their assertions.
- [ ] **Step 4:** Run the DB tests; all must pass. Regenerate types.
- [ ] **Step 5: Handbook.** Update `data-model.md` (tables, helpers, migration history) and `permissions.md` (the roles table and matrix with organization columns). Add **D-74** and **D-78**.
- [ ] **Step 6:** Commit `feat(db): organizations and effective league role`.

### Task 2: Organization RPCs and memberships (DB)

**Files:**
- Create: `supabase/migrations/20261028000500_organization_rpcs.sql`, `supabase/tests/37_org_rpcs_test.sql`
- Modify: tests that call `create_league(name, tz)`; types; handbook

**Interfaces (spec 8.2):**
- **Organization creation:**
  - `create_organization(p_name text) returns uuid`;
  - `create_organization_with_league(p_org_name text, p_league_name text, p_timezone text default 'America/New_York') returns jsonb {organization_id, league_id}`.
- **League creation:** `create_league(p_organization uuid, p_name text, p_timezone text default 'America/New_York') returns uuid`, for organization owners and admins only. Drop the old two-argument signature.
- **Role management:**
  - `set_organization_role(p_org uuid, p_user uuid, p_role text)` and `remove_organization_member(p_org uuid, p_user uuid)`;
  - they follow G9, and the last-owner guard raises `55000` "last owner".
- **Member lists:**
  - `organization_members(p_org uuid)` returns `user_id`, `display_name`, `email` (owners and admins only), `role`;
  - `league_members` adds `inherited_role` and `inherited_from` (the organization).
- **`my_memberships`:**
  - add `organizations: [{id, name, role}]`;
  - per league add `organization_id`, `effective_role` and `role_source` (`direct` | `organization`);
  - include every league of every organization the user has a role in.
- **Billing:** `organization_accounts` replaces `league_accounts` (G7). Drop `league_accounts` and its policies here. The app's league account reads move to the organization in Task 7, so the app breaks between Tasks 2 and 7 only on the Account screen. Mark that screen "moved" in the same commit, as a stub that shows "Billing moved to Organization" and makes no query.

**Steps:**
- [ ] **Step 1: Write the failing tests:**
  - each RPC for each persona;
  - "last owner" (demote, remove, self-leave);
  - G9 ladder rows (admin can't grant owner or touch an owner);
  - `create_league` refused for a commissioner with no organization role;
  - `my_memberships` shape for the mixed user;
  - `league_members` inherited rows;
  - one transaction in `create_organization_with_league` (a failure leaves nothing behind).
- [ ] **Step 2:** Implement the migration.
- [ ] **Step 3:** Update callers of the old `create_league` in the tests and the seed. The app's call moves in Task 7; until then, the app's create-league flow calls the new onboarding RPC through `league-api.ts`. Make that one-line change here so the app keeps working.
- [ ] **Step 4:** Run the DB tests, regenerate types, and run `tsc`.
- [ ] **Step 5:** Update the handbook (`data-model.md` RPCs, `permissions.md`) and add **D-77**.
- [ ] **Step 6:** Commit `feat(db): organization RPCs and memberships`.

### Task 3: Invites by the ladder, caps and the team switch (DB)

**Files:**
- Create: `supabase/migrations/20261028000600_invite_ladder.sql`, `supabase/tests/38_invite_ladder_test.sql`
- Modify: `12_membership_rpcs_test.sql` where its invite rows change; types; handbook

**Interfaces (spec 8.3):**
- `invites.organization_id` (nullable), with `league_id` made nullable, plus a scope CHECK.
- `create_invite(p_scope_org uuid default null, p_league uuid default null, p_team uuid default null, p_role text, p_max_uses int default 1, p_expires_in interval default '14 days')`. Keep the old positional call working, or update every caller.
- `redeem_invite` and `revoke_invite` learn the organization scope.
- `private.can_issue_invite` implements the table in 8.3.
- **Caps:**
  - a team viewer's invite: `max_uses = 1`;
  - a team admin's viewer invite: `max_uses <= 10`;
  - both: expiry at most 14 days;
  - anyone: at most 20 open invites;
  - all refusals are `22023`.
- **`teams.viewer_invites_enabled`:** writable by the manager and league staff. While false, `create_invite` by a team admin or viewer, and `redeem_invite` of a viewer-issued invite, are refused with `55000` "viewer invites are turned off".
- **Redeeming a role already held or exceeded** returns `{changed: false}` and changes nothing.

**Steps:**
- [ ] **Step 1: Write the failing tests:** every row of the 8.3 table, allowed and refused, for every persona; the caps; the switch; "viewer invite caps and switch" (Review Focus 3); redeem no-ops; organization invites redeem into `organization_memberships`.
- [ ] **Step 2:** Implement the migration.
- [ ] **Step 3:** Run the DB tests and regenerate types. Update the app's invite calls in `src/lib/league-api.ts` to the new signature, so `tsc` and Jest stay green. The screens change in Task 7.
- [ ] **Step 4:** Update the handbook (`permissions.md` invites section) and add **D-75**.
- [ ] **Step 5:** Commit `feat(db): invite ladder, caps and team viewer switch`.

### Task 4: Seed rebuild (DB)

**Files:**
- Modify: `supabase/seed.sql` (or split it into `supabase/seed.sql`, which calls helper functions defined at the top under `pg_temp`)
- Modify: `docs/HANDOFF.md` §2 (logins), `README.md` (logins), `docs/handbook/data-model.md` (Seed data), `testing.md`, `decisions.md` (**D-79**)

**What to build:** the seed in spec 8.6, exactly.
- Every game is scored through the real RPCs, acting as that game's scorer by setting `request.jwt.claims`, as the Phase 5 seed games do.
- A fixed script: a table of game scripts, or a deterministic generator with a fixed sequence. No `random()` without `setseed`.
- Keep the existing logins and the existing live game and forfeit.

**Steps:**
- [ ] **Step 1:** Write `supabase/tests/39_seed_shape_test.sql`. It asserts:
  - the organizations, leagues and personas exist with the right roles;
  - the mixed user's three scopes;
  - at least 12 finals in Springfield Majors, every team with 4 or more;
  - one extra-innings and one mercy final;
  - the nearly finished game state via `get_game_state`: bottom of the 6th, home trailing by 1, 2 outs, a runner on second;
  - the pitcher board has both resting and available pitchers today;
  - Minors and Shelbyville each have 2 or more finals.
- [ ] **Step 2:** Implement. `npx supabase db reset` must load clean, then run the DB tests. Report how long the reset takes.
- [ ] **Step 3:** Update the docs, then commit `feat(db): seed with organizations and a full season of games`.

### Task 5: App memberships, permissions and the organization-plus-league context

**Files:**
- Modify: `src/lib/memberships.ts` (types and parsing for organizations, effective role, role source), `src/lib/permissions.ts` (`computePermissions(league, org, isSuperAdmin)`, `organizationRole`, `canManageOrganization`, `canManageOrgMembers`, `canManageBilling`, `canAddLeague`), `src/lib/league-context.tsx`
- Modify: the tests for each; `src/test/personas.ts` (add the org owner, org admin, org viewer and mixed personas)
- Modify: handbook `architecture.md`, `permissions.md`; add **D-76**

**Interfaces:**
- **`useLeague()`** keeps its current fields and adds:
  - `activeOrganization: {id, name, role} | null`;
  - `organizations`;
  - `setActiveOrganization(orgId)`;
  - `leaguesInActiveOrg`.
- **Storage:** `activeOrganizationStorageKey(userId)`, plus `lastLeagueStorageKey(userId, orgId)`.
- **Switching organization:** picks the remembered league if it is still reachable, else the first one.
- **Switching league:** a switch to a league in another organization is refused (throw). The UI never offers it.
- **Tab reset:** both switches trigger the existing tab reset.

**Steps:**
- [ ] **Step 1: Write failing tests:**
  - parsing the new `my_memberships`;
  - `computePermissions` for every persona, including "mixed user" (Review Focus 1);
  - the context: organization switch, remembered league, a stale stored id falling back, the empty organization (no reachable league).
- [ ] **Step 2:** Implement it. Update the callers of the old shapes so `tsc` and every suite stay green.
- [ ] **Step 3:** Run full Jest, `tsc` and lint.
- [ ] **Step 4:** Update the handbook.
- [ ] **Step 5:** Commit `feat(app): organization and league context, per-scope permissions`.

### Task 6: League switcher and organization switching

**Files:**
- Create: `src/components/LeagueSwitcher.tsx`, `src/components/__tests__/LeagueSwitcher.test.tsx`, `src/components/EmptyOrganization.tsx`
- Modify:
  - the Home, Games and Stats stack layouts or index screens (the header title becomes the switcher);
  - `src/app/(tabs)/settings/index.tsx` (replace the league switcher with organization switching and a link to the Organization screen);
  - `src/app/_layout.tsx` and `src/lib/route-gate.ts` (the empty-organization state);
  - handbook

**Behaviour (spec 8.4, G10):**
- **Header switcher:** the league name with ▾ in the headers of Home, Games and Stats only. It opens a sheet listing the active organization's reachable leagues, with the user's role in each. With one league it is plain text.
- **Settings:** an organization picker, shown only with more than one organization.
- **No reachable league:** owners and admins see "Add your first league", which goes to the Add-league form in Task 7. Others see "You don't have access to a league in this organization yet".

**Steps:**
- [ ] **Step 1: Write failing tests:**
  - the switcher only on the three tabs;
  - it lists only the active organization's leagues (Review Focus 4);
  - plain text with one league;
  - Settings organization switching lands on the remembered league;
  - the empty-organization states by role.
- [ ] **Step 2:** Implement, then check in the browser at 375 px as `mixed@` and `commish@`. Use your own browser tab and stop the server afterwards.
- [ ] **Step 3:** Run Jest, `tsc` and lint, update the handbook, and commit `feat(app): league switcher and organization switching`.

### Task 7: Organization screen, onboarding, team switch, invites by the ladder

**Files:**
- Create:
  - `src/app/(tabs)/settings/organization/index.tsx` (leagues and Add a league);
  - `members.tsx`;
  - `invites.tsx` (organization invites);
  - `billing.tsx` (owners; replaces the league Account screen, so remove `settings/account.tsx` and its route);
  - `new-league.tsx`;
  - `create.tsx` (Create an organization);
  - an api module `src/lib/organization-api.ts`;
  - tests.
- Modify:
  - onboarding create (organization + first league, via `create_organization_with_league`);
  - the team edit screen (the "Viewers can invite viewers" switch, for the manager and league staff);
  - `src/app/(tabs)/settings/invites.tsx` and `src/lib/invites.ts` (roles by the ladder, caps explained, organization scope);
  - `members.tsx` (inherited rows read-only);
  - handbook.

**Steps:**
- [ ] **Step 1: Write failing tests.** For each screen, by role:
  - owner: everything;
  - admin: no billing, no owner changes;
  - viewer: read-only lists;
  - league-only staff: no Organization management;
  - mixed user: per organization.

  Also: the onboarding flow; the team switch; the invites screen offering exactly the ladder's roles for each persona; error mapping (`last owner` and `viewer invites are turned off` get friendly text).
- [ ] **Step 2:** Implement, then check in the browser at 375 px as `commish@`, `orgadmin@`, `orgviewer@` and `mixed@`.
- [ ] **Step 3:** Run full Jest, `tsc` and lint, update the handbook, and commit `feat(app): organization screens, onboarding and invites by role`.

---

## Verification (end of phase)

1. `npx supabase db reset && npx supabase test db`, full Jest, `tsc` and lint all pass locally. The CI run on the pushed branch is green, if it can be read.
2. In the browser, as `mixed@`:
   - each of the three organizations shows the right powers;
   - the Home switcher shows only the current organization's leagues;
   - switching organization in Settings works.
3. In the browser, as `commish@`: the Springfield season (12 or more finals) fills Standings and Leaders, and the nearly finished game can be ended with a walk-off.
