# Phase 2 — Accounts, league context and membership UI

**Spec:** `docs/superpowers/specs/2026-10-23-mllb-platform-design.md` (sections "Roles and permissions" and "Phase 2"). The spec is binding.

**Goal:** a person can sign up, create or join a league, switch between leagues, and see only the actions their role allows. League staff manage members, invites and (commissioner only) the account. This builds on Phase 1's DB: `my_memberships`, `create_league`, `create_invite`, `redeem_invite`, `revoke_invite`, `set_league_role`, `remove_league_member`, `set_team_role`, `remove_team_member`, and the `private.*` helpers.

## Global Constraints
- Expo SDK 57, expo-router, React 19 with the React Compiler, React Query v5, supabase-js v2.
  - Per AGENTS.md, check https://docs.expo.dev/versions/v57.0.0/ for any Expo or expo-router API you use. The router already uses `Stack.Protected` and NativeTabs (`expo-router/unstable-native-tabs`).
- Follow the existing app conventions:
  - `src/components/ui.tsx` primitives: PrimaryButton, SecondaryButton, TextField, ChipGroup, FormScreen, EmptyState, ErrorText, LoadingState, ListError, MIN_TOUCH
  - `src/constants/theme.ts` Colors and Spacing
  - `@/` path alias
  - data hooks in `src/lib/*-api.ts`, pure logic in `src/lib/*.ts` with Jest tests in `src/lib/__tests__/`, screen tests in `src/components/__tests__/` that mock `expo-router`, `@/lib/supabase` and the api modules
- The database is the authority on permissions. Client gating (`usePermissions`) only hides or disables controls; it never replaces RLS.
- Every new pure function gets a unit test. Every new screen gets at least one render test covering its role-gated states.
- Keep these green:
  - `npx tsc --noEmit`
  - `npm test`
  - `npm run lint`
  - `npx supabase test db` (DB tasks)
- Seed logins (password `devtest123`): `super@`, `commish@`, `leagueadmin@`, `viewer@`, `manager.<team>@`, `scorer.<team>@` (`@example.test`), plus `dev-test1@` (commissioner) and `dev-test2@`/`dev-test3@` (no league).
- Commits are conventional (`feat(app): …`, `fix(db): …`), each ending with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

---

## Task 1: DB carry-over fix and member-directory RPCs

New migration `supabase/migrations/20261024000100_phase2_db.sql` and test `supabase/tests/14_phase2_db_test.sql`.

**1. Carry-over from the Phase 1 final review (finding I4, residual)**
- A manager could insert an INACTIVE roster entry for another team's active player, which then gave edit rights through `private.can_edit_player`, because it counts inactive entries.
- Fix both sides:
  - `can_edit_player` grants a non-staff manager rights only through an ACTIVE, non-deleted roster entry.
  - The no-poach trigger from `20261023000400_phase1_hardening.sql` also applies to inactive inserts and updates.
- Add the test "insert inactive, then edit" (it must be denied).
- In `supabase/tests/13_phase1_hardening_test.sql` (~line 324), the edit-rights check targets the wrong player; point it at the right one.

**2. `public.league_members(p_league uuid) returns table(...)`**
- Security definer. Caller must be a league member (`private.is_league_member`), otherwise `42501`.
- Columns:
  - `user_id`, `display_name`
  - `email`: from `auth.users`; returned only when the caller is league staff, otherwise null
  - `league_role` (nullable)
  - `team_roles jsonb`: `[{team_id, team_name, role}]` for the teams in that league
- One row per user with any league or team membership in that league, ordered by display_name.

**3. `public.list_invites(p_league uuid)`**
- Security definer, or a plain view over `invites` if RLS already gives the right visibility (Phase 1's C1 fix limits visibility to the creator and anyone who could issue the invite).
- Returns `id, code, role, team_id, team_name, created_by_name, expires_at, max_uses, use_count, revoked_at`, newest first.
- Prefer a `security_invoker` view `public.v_invites` if RLS suffices.

**4. `public.update_my_profile(p_display_name text)`**
- Trims the name. Length must be 1–60, otherwise `22023`.
- (Direct UPDATE on `profiles(display_name)` already works; this RPC only adds validation. Skip it if direct update plus a CHECK constraint is cleaner. Your call; document it.)

## Task 2: Sign-up and password reset

Under `src/app/(auth)/`:
- `sign-up.tsx`:
  - display name, email, password (minimum 6), confirm
  - `supabase.auth.signUp({ email, password, options: { data: { display_name } } })`
  - local config has email confirmations off, so a session comes back
  - if no session comes back, show "check your email"
- `forgot-password.tsx`:
  - `supabase.auth.resetPasswordForEmail(email)`, then a confirmation message
  - no deep-link reset screen yet; note that in the code
- `sign-in.tsx` gains links to both.
- `src/lib/auth.tsx` gains `signUp` and `requestPasswordReset`, with unit tests.
- Root `_layout.tsx` registers the new screens inside the `!session` guard.

## Task 3: League context, permissions and API scoping

**1. `src/lib/league-context.tsx`**
- `LeagueProvider`, mounted inside the auth and query providers.
- Loads `my_memberships` through React Query (key `['memberships']`).
- Holds the `activeLeagueId`, persisted per user in AsyncStorage (key `mllb.activeLeague.<userId>`). It falls back to the first league when the stored one is gone.
- Exposes:
  - `useLeague()`: `{ memberships, activeLeague, setActiveLeague, refresh, loading, error }`
  - `activeLeague`: `{ id, name, role, teams[] }`
- Switching league clears the league-scoped queries.

**2. Current season**
- `useCurrentSeason()`: React Query, key `['season', leagueId]`, returning the current season of the ACTIVE league.
- It replaces `getCurrentSeason`. Remove the module-level cache in `src/lib/season.ts` (the Phase 1 deferred minor) and update its tests.

**3. `src/lib/permissions.ts`**
- A pure `computePermissions(membershipsForLeague, isSuperAdmin)`.
- Returns the predicates:
  - `canManageLeague`
  - `canManageAccount`
  - `canManageTeam(teamId)`
  - `canManageRoster(teamId)`
  - `canScoreGame(game)`: league staff, or team staff of `game.scorer_team_id`
  - `canEditLineup(game, teamId)`
  - `canInviteTo(scope)`
  - `isViewerOnly`
- They mirror the spec matrix exactly. Exhaustive unit tests: one per persona × predicate.
- `usePermissions()` hook wraps it with the active league.

**4. League scoping in existing API modules**
- `src/lib/roster-api.ts`, `src/lib/games-api.ts` and `src/lib/game-api.ts` take the active `leagueId`/`seasonId` from context instead of `getCurrentSeason`.
- Query keys are prefixed with the leagueId: `['teams', leagueId]`, `['games', leagueId]`, …
- Update their tests.

## Task 4: Onboarding gate and screens

**1. Root routing**
- Signed in with zero memberships (and not a super admin) → `src/app/onboarding/` (Stack.Protected).
- Otherwise → tabs.
- The splash stays up until memberships load.

**2. `onboarding/index.tsx`**
- Welcome, plus two actions: "Create a league" and "Join with an invite code".
- Also a sign-out link.

**3. `onboarding/create-league.tsx`**
- League name, plus a timezone picked from a short curated list:
  - US zones, defaulting to `America/New_York`
  - with "Other" free text validated server-side
- Calls `create_league`, then refreshes memberships, sets the new league active, and routes to tabs.

**4. `onboarding/join.tsx`**
- Code input: uppercase and trimmed.
- Calls `redeem_invite`, with a friendly error on `22023` ("That code is invalid, expired or used up").
- Then refreshes and sets that league active.

**5. Reuse from Settings**
- The same create and join screens must also be reachable from Settings ("Join another league", "Create a league") for users who already have memberships.

## Task 5: Settings: league switcher, profile, members, invites, account

`src/app/(tabs)/settings/` becomes a stack. `settings.tsx` becomes `settings/index.tsx`.

**1. Index**
- Profile display name (editable).
- Active league card, with a switcher listing all memberships and the role in each.
- League section, shown according to permissions:
  - Members
  - Invites
  - Account (commissioner or super admin only)
- Join or create a league.
- Sign out.

**2. `members.tsx`**
- `league_members` grouped as League staff / Teams / Viewers.
- Each row shows the name, the email (staff only) and role chips.
- Staff can change a role through an action sheet or ChipGroup:
  - league roles via `set_league_role`
  - team roles via `set_team_role`
  - remove through a confirm dialog that reuses `src/lib/confirm.ts`
- Only the actions the caller is allowed are shown: commissioner rows can't be edited by a league_admin, and a manager sees only their team.
- Map RPC errors to friendly text (`55000` = "A league needs at least one commissioner").

**3. `invites.tsx`**
- Lists invites with their status: active, expired, used up or revoked.
- The "New invite" form has:
  - scope: League or a team (only the scopes `canInviteTo` allows)
  - role: only the roles the caller may issue
  - max uses
  - expiry: 1, 7, 14, 30 or 90 days
- On create, show the code large, with Copy (`expo-clipboard`; add the dependency if missing, using the Expo-recommended install) and Share (React Native `Share`, message "Join <league> on MLLB with code XXXX").
- Revoke action.

**4. `account.tsx`**
- Commissioner or super admin only. Edits billing contact name, billing email and notes.
- Plan and status are shown read-only, with the note "Billing isn't connected yet".

## Task 6: Role-gate the existing screens

Apply `usePermissions` across the existing screens:
- **Games tab:** "+" new game only if `canManageLeague` (only league staff can insert games). Viewers and team staff see the list.
- **Game overview:**
  - "Score at-bat", Substitutions and End game only when `canScoreGame`
  - everyone else sees a read-only overview with a small "View only" badge
  - Box score is visible to all
- **Pitch, in-play and substitutions screens:** if opened without scoring rights (deep link), show a read-only message and a back button instead of the controls.
- **Rosters:**
  - "New team" only if `canManageLeague`
  - "Add player" only if `canManageRoster(teamId)`
- **New-game lineups:** a lineup step is editable only if `canEditLineup`. League staff create games, so this mostly holds already; add the guard anyway.
- Screen tests for each gate, covering a viewer, a team_admin of the non-scorer team, and a commissioner.
