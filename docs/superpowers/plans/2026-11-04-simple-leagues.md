# Simple Leagues (v2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trim MLLB to owner/scorer/viewer leagues with name-only opponents, light rosters and placeholder batters, on branch `v2/simple-leagues`.

**Architecture:** New trim migrations on top of the existing schema. Existing `private.*` helper names are kept and redefined, so the many RLS policies that call them keep working. Name-only teams reuse the normal scoring engine through placeholder players and placeholder `lineup_slots`. The app's permission mirror is reshaped to match, and the removed features' screens are deleted.

**Tech Stack:** Supabase Postgres (RLS, plpgsql RPCs, pgTAP), Expo SDK 57 / expo-router, TypeScript strict, Jest + RNTL, TanStack Query.

**Spec:** `docs/superpowers/specs/2026-11-04-simple-leagues-design.md`

## Global Constraints

- Expo SDK 57: read https://docs.expo.dev/versions/v57.0.0/ before writing app code.
- The database is the authority. The app only hides controls.
- League roles are exactly `owner`, `scorer`, `viewer` (text + CHECK, no enums).
- The original owner (`leagues.created_by`) can't be removed, demoted, leave, or be transferred, not even by a super admin.
- Only owners schedule games, edit rosters (rostered teams), settings, rules and seasons, override rest, and move game status other than start/end.
- Scorers start ad-hoc games, create name-only teams only through that flow, score any game, edit lineups, and name opponent slots.
- Invites go same level or below: owner → owner/scorer/viewer; scorer → scorer/viewer; viewer → viewer. Keep 1–500 uses, an expiry of at most 90 days, and at most 20 open invites per creator.
- Placeholders never appear as player rows in stats, leaderboards or directories.
- The opponent-naming control is optional and never prompted.
- Function hygiene: `search_path = public, pg_temp`. RPCs revoke `public`/`anon` and grant `authenticated`.
- Every task updates the `docs/handbook/` pages it affects in the same commit. `src/lib/__tests__/handbook.test.ts` must pass. New choices get an entry in `docs/handbook/decisions.md`.
- Done = `npx tsc --noEmit`, `npm run lint`, `npm test`, `npx supabase test db` all green. Tests for removed features are deleted, not skipped. After any migration, run `npx supabase db reset` and `npx supabase gen types typescript --local > src/lib/database.types.ts`.

## Review Focus

1. Naming a slot after several at-bats: every earlier plate appearance, runner advance and lineup slot for that slot in **this game only** moves to the named player. Other games keep the placeholder. Pinned in Task 5.
2. Undo across an added slot or a naming. Undoing an `add_slot` substitution shrinks the batting order back. A naming is not an event and is not undone by `undo_last`. Pinned in Task 5.
3. A game where both teams are name-only starts, scores, and ends with no pitcher-in-lineup or rest checks. Pinned in Task 4.
4. Typing "tigers " in the ad-hoc flow when "Tigers" exists reuses the team (case-insensitive, trimmed). Pinned in Task 3.
5. The original owner trying to leave or being demoted by another owner or a super admin gets `55000`. Pinned in Task 1.

## Model allocation

DB Tasks 1, 4 and 5 (scoring engine, re-crediting) and the final review use **Opus**. All other implementers and per-task reviewers use **Sonnet**.

---

## Phase 1 — Database

### Task 1: Roles trim (drop organizations and team roles)

**Files:**
- Create: `supabase/migrations/20261104000100_simple_roles.sql`
- Create: `supabase/tests/41_simple_roles_test.sql`
- Delete: `supabase/tests/36_organizations_test.sql`, `37_org_rpcs_test.sql`
- Modify: `supabase/tests/06_permission_matrix_test.sql` (rewrite to personas owner, original owner, scorer, viewer, super admin, outsider), plus every other test that sets up commissioners/league admins/team roles (switch them to `owner`/`scorer`)
- Docs: `docs/handbook/permissions.md`, `data-model.md` (tables, migration history), `decisions.md`

**Interfaces:**
- Produces: `league_memberships.role in ('owner','scorer','viewer')`. `league_memberships.my_team_id uuid null` (FK to a team in the same league). Helpers `private.is_league_owner(league uuid) → bool` (owner or super admin) and `private.is_league_scorer(league uuid) → bool` (owner, scorer or super admin). Existing helpers redefined: `is_league_staff`, `is_commissioner`, `is_team_manager`, `is_manager_in_league` ≡ owner. `is_team_staff`, `can_score_game`, `can_edit_lineup` ≡ scorer-or-owner (lineup: the team must be in the game). `can_edit_player` ≡ owner. `private.league_role(league) → text`. `public.create_league(p_name text, p_timezone text default 'America/New_York') → uuid` (any signed-in user; creator becomes owner and `created_by`). `public.set_league_role(p_league, p_user, p_role)`. `public.remove_league_member(p_league, p_user)`. `public.set_my_team(p_league uuid, p_team uuid) → void` (self only; null clears). `public.my_memberships() → jsonb`: `[{league_id, league_name, role, is_original_owner, my_team_id}]` plus `is_super_admin`.
- Drops: `organizations`, `organization_memberships`, `organization_accounts`, `leagues.organization_id` and its triggers, every org helper/RPC/view (`organization_members`, `create_organization*`, `set_organization_role`, `remove_organization_member`), `team_memberships`, `set_team_role`, `remove_team_member`, `transfer_player`, `teams.viewer_invites_enabled`.
- Data move (test data only): commissioner/league_admin → `owner`. Team manager/team_admin → league `scorer` with `my_team_id` = that team. Team viewer → league `viewer` with `my_team_id`. Keep the highest role per user.

- [ ] **Step 1:** Write `41_simple_roles_test.sql`: `create_league` makes the caller owner and `created_by`. Owner sets another user owner/scorer/viewer. A scorer calling `set_league_role` gets `42501`. Demoting, removing, or self-leave of the original owner gets `55000` with message starting `original owner` (as another owner, as a super admin, as self). A second owner may leave. `set_my_team` with another league's team gets `22023`. `my_memberships` returns `is_original_owner` true only for the creator. `organizations` and `team_memberships` no longer exist (`hasnt_table`).
- [ ] **Step 2:** Rewrite `06_permission_matrix_test.sql` to the six personas over the spec's capability rows (read, settings/rules/seasons, schedule, teams/rosters, lineups, scoring, rest override, delete league = original owner only).
- [ ] **Step 3:** Run `npx supabase test db`. Expected: new tests fail.
- [ ] **Step 4:** Write the migration. Redefine the policies only where a helper's meaning no longer fits. Narrow `leagues_soft_delete_guard` to the original owner or a super admin.
- [ ] **Step 5:** Fix the remaining pgTAP files' fixtures to the new roles. Run `npx supabase db reset` (the seed may fail: see Task 6, and temporarily stub the seed to just profiles if needed) and `npx supabase test db`. Expected: all pass.
- [ ] **Step 6:** Update handbook pages. Commit `feat(db): owner/scorer/viewer roles, drop organizations and team roles`.

### Task 2: Invites trim

**Files:**
- Create: `supabase/migrations/20261104000200_simple_invites.sql`, `supabase/tests/42_simple_invites_test.sql`
- Delete: `supabase/tests/38_invite_ladder_test.sql`. Trim invite parts of `12_membership_rpcs_test.sql`, `13_phase1_hardening_test.sql`
- Docs: `permissions.md` (Invites section), `data-model.md`

**Interfaces:**
- Consumes: Task 1 roles and helpers.
- Produces: `public.create_invite(p_league uuid, p_role text, p_max_uses int default 1, p_expires_in interval default '14 days') → table(id uuid, code text)`. `public.redeem_invite(p_code text) → jsonb {league_id, role, changed}`. `public.revoke_invite(p_invite uuid)` (creator or any owner). `invites.team_id` and `organization_id` dropped. `v_invites` recreated without team/org columns. `private.can_issue_invite(league, role) → bool` encodes the ladder.

- [ ] **Step 1:** Tests: the ladder matrix (owner issues all 3; scorer issues scorer/viewer, owner refused with `42501`; viewer issues viewer only). The 21st open invite gets `22023`. Redeem never demotes (`changed: false`). An invite whose creator was demoted below the role is refused on redeem with `22023`. A scorer can't revoke an owner's invite. Visibility: creator plus owners.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Migration (drop the old `create_invite` overloads, `private.invite_issuer_tier` and the team switch logic).
- [ ] **Step 4:** Run. Expected: pass.
- [ ] **Step 5:** Docs. Commit `feat(db): simple invite ladder`.

### Task 3: Team kinds, placeholders, ad-hoc game creation

**Files:**
- Create: `supabase/migrations/20261104000300_name_only_teams.sql`, `supabase/tests/43_name_only_teams_test.sql`
- Docs: `data-model.md`, `permissions.md`, `decisions.md`

**Interfaces:**
- Produces:
  - `teams.kind text not null default 'rostered' check (kind in ('rostered','name_only'))`. Unique index on `(league_id, lower(trimmed name)) where deleted_at is null` (`23505`).
  - `players.placeholder_team_id uuid null` and `players.placeholder_slot int null` (0 = pitcher, 1..n = batting slots). Unique on `(placeholder_team_id, placeholder_slot)`. Placeholder players have `first_name = 'Batter'`/`'Pitcher'`, `last_name = '<slot>'`. A light-roster player may have null `first_name`/`last_name` when the team is name-only: relax the name CHECKs to allow null names only when `light = true` (new column `players.light boolean default false`), and require a name or a jersey through `name_lineup_slot` (Task 5).
  - `private.placeholder_player(p_team uuid, p_slot int) → uuid` (security definer, creates on first use).
  - `private.find_or_create_name_only_team(p_league uuid, p_name text) → uuid` (case-insensitive trimmed match against any live team, otherwise inserts `kind = 'name_only'`).
  - `public.create_adhoc_game(p_season uuid, p_home_team uuid default null, p_home_name text default null, p_away_team uuid default null, p_away_name text default null, p_venue text default null) → uuid`. Allowed for scorers and owners (`private.is_league_scorer`). Exactly one of team id/name per side (`22023`). Status `scheduled`, `scheduled_at = now()`. Security definer, because `games_insert` stays owner-only.
  - Owners may also insert `kind = 'name_only'` teams and schedule games against them through the existing tables.
- [ ] **Step 1:** Tests: a scorer creates an ad-hoc game with a typed name and a name-only team appears. Typing `' tigers '` when `Tigers` exists reuses it. A scorer inserting into `teams` or `games` directly is refused. A viewer calling `create_adhoc_game` gets `42501`. Both sides name-only works. `placeholder_player` is idempotent.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Migration.
- [ ] **Step 4:** Run. Expected: pass.
- [ ] **Step 5:** Docs. Commit `feat(db): name-only teams and ad-hoc game creation`.

### Task 4: Starting and scoring with name-only sides

**Files:**
- Create: `supabase/migrations/20261104000400_name_only_scoring.sql`, `supabase/tests/44_name_only_scoring_test.sql`
- Docs: `data-model.md` (games, lineup, pitching, fielding rows), `permissions.md`, `decisions.md`

**Interfaces:**
- Consumes: Task 3 (`teams.kind`, `private.placeholder_player`).
- Produces:
  - `public.prepare_name_only_lineup(p_game_id uuid, p_team_id uuid, p_slots int default 9) → void`: scorer or owner. The game must be `scheduled`, the team `name_only`, and `p_slots` between 1 and 30 (`22023`). It replaces that team's `lineup_slots` with placeholders 1..n (`fielding_position` null).
  - `start_game` (latest signature kept): for a `name_only` side, if it has no lineup, calls `prepare_name_only_lineup` with 9. It skips the pitcher-in-lineup and eligibility checks for that side and opens its pitching appearance with `placeholder_player(team, 0)`. `games_start_guard` gets the same exemption.
  - `pitching_appearances_rules_guard` and the pitch limit skip players whose team in the game is `name_only`.
  - `fielding_credits.player_id` becomes nullable. `private.fielder_at` returns null for a `name_only` fielding team, so its credits are team-level.
  - Remove the `scorer_team_id` restriction from `private.can_score_game` (column kept, ignored).
  - Rest override: owner only (through the redefined `is_league_staff`).
- [ ] **Step 1:** Tests: start a rostered vs name-only game and a name-only vs name-only game. Score a PA where the opponent placeholder batter singles. Score an error by a name-only defence: the `fielding_credits` row has a null player, and `v_linescore.errors` counts it. A rostered pitcher still hits the pitch limit and rest checks. A name-only pitcher placeholder never does.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Migration.
- [ ] **Step 4:** Run the full suite. Expected: pass (existing rostered-game tests unchanged).
- [ ] **Step 5:** Docs. Commit `feat(db): score games with name-only sides`.

### Task 5: Light roster: naming and adding slots

**Files:**
- Create: `supabase/migrations/20261104000500_light_roster.sql`, `supabase/tests/45_light_roster_test.sql`
- Docs: `data-model.md` (substitutions, undo, RPCs), `decisions.md`

**Interfaces:**
- Consumes: Tasks 3–4.
- Produces:
  - `public.name_lineup_slot(p_game_id uuid, p_team_id uuid, p_slot int, p_expected_version bigint, p_player_id uuid default null, p_first_name text default null, p_last_name text default null, p_jersey text default null) → uuid`. Scorer or owner. The game must be `in_progress` or `scheduled`, and the team `name_only`. Either pass `p_player_id` (an existing light player of that team) or at least one of a name and a jersey (`22023`). It creates a `light` player plus a roster entry in the game's season if needed. A player already in another slot of this game is refused (`22023`). In this game only, it rewrites the placeholder `(team, p_slot)` to the player in `lineup_slots`, `plate_appearances.batter_id` (slot ≥ 1) or `pitcher_id` (slot 0), `runner_advances.runner_id`, `pitching_appearances.pitcher_id` (slot 0), and `substitutions`. It bumps `state_version` by writing nothing to `game_events`. Instead it does a direct version bump through a new allowed path in `games_update_guard`, so other scorers refetch (`40001` on stale input). Not undoable. Renaming a slot that is already named to another player re-credits the same way.
  - Substitution `sub_type` adds `'add_slot'`: `public.add_lineup_slot(p_game_id uuid, p_team_id uuid, p_expected_version bigint) → int` (the new slot number). It writes a `substitution` event (`player_out_id` null, `player_in_id = placeholder(team, n+1)`, `batting_order = n+1`). The batting-order cycle (`_lineup`, `_current_batter`) counts it. `undo_last` removes it like any substitution.
  - `public.light_roster(p_team uuid) → table(player_id uuid, first_name text, last_name text, jersey_number text, last_seen date)`: the quick picks, all seasons, newest first, no placeholders.
- [ ] **Step 1:** Tests (Review Focus 1–2): three PAs by placeholder slot 3, then name it "Jake #7". All three PAs and their runner advances now point at Jake in this game, and another game's slot-3 placeholder PAs are unchanged. Naming the pitcher slot moves `pitching_appearances` and PA `pitcher_id`. The same player in two slots gets `22023`. Name and jersey both null gets `22023`. A stale version gets `40001`. `add_lineup_slot` then a full cycle bats slot 10. `undo_last` removes the slot. `light_roster` returns Jake and no placeholders.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Migration.
- [ ] **Step 4:** Run. Expected: pass.
- [ ] **Step 5:** Docs. Commit `feat(db): light roster naming and added slots`.

### Task 6: Stats exclusions and seed rebuild

**Files:**
- Create: `supabase/migrations/20261104000600_placeholder_stats.sql`
- Modify: `supabase/seed.sql`, `supabase/tests/39_seed_shape_test.sql`, `32_standings_test.sql`, `33_season_stats_test.sql`
- Regenerate: `src/lib/database.types.ts`
- Docs: `data-model.md` (views, seed section), `testing.md` (seed personas)

**Interfaces:**
- Produces: player-level views (`v_season_batting`, `v_season_pitching`, `v_season_fielding`, the `v_career_*` views, `v_pitcher_eligibility`, the game logs) exclude `placeholder_team_id is not null`. Team views (`v_standings`, `v_team_season_stats`, `v_game_totals`, `v_linescore`) include them. Name-only teams appear in `v_standings`.
- Seed: `owner@example.test` (original owner of "Riverside Rec 10U", 1 rostered team + 4 name-only teams with a few light players, a finished game with named and anonymous slots, and a scheduled game vs a name-only team). `owner2@example.test` (second owner). `scorer@example.test`. `viewer@example.test` (my team set). `solo@example.test` (original owner of "Hawks Spring 2026", a single-team league, who is also a viewer in Riverside). Keep `super@example.test`. Deterministic, no `random()` (D-79).
- [ ] **Step 1:** Tests: a placeholder's at-bats count in the team's `v_team_season_stats.ab`, but the placeholder has no `v_season_batting` row. A name-only team has a `v_standings` row. Seed shape: personas, roles, kinds, and the original owner flags.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Migration + seed.
- [ ] **Step 4:** `npx supabase db reset`, `npx supabase test db`, regenerate types. Expected: pass.
- [ ] **Step 5:** Docs. Commit `feat(db): placeholder-aware stats and v2 seed`.

## Phase 2 — App

### Task 7: Permissions mirror and league context

**Files:**
- Modify: `src/lib/permissions.ts`, `src/lib/memberships.ts`, `src/lib/league-context.tsx`, `src/lib/league-switcher.ts`, `src/lib/league-api.ts`, `src/lib/members.ts`, `src/lib/invites.ts`, `src/lib/league-settings.ts`, `src/lib/roster.ts`
- Delete: `src/lib/organization-api.ts`, `src/lib/__tests__/organization-api.test.tsx`
- Test: `src/lib/__tests__/permissions.test.tsx`, `memberships.test.ts`, `members.test.ts`, `invites.test.ts`, `roster.test.ts`
- Docs: `permissions.md` (app gating column, "rights in the app"), `architecture.md` if it names org context

**Interfaces:**
- Consumes: `my_memberships` shape (Task 1), `create_invite` (Task 2).
- Produces: `type LeagueRole = 'owner' | 'scorer' | 'viewer'`. `computePermissions(league: { role: LeagueRole; isOriginalOwner: boolean; myTeamId: string | null } | null, isSuperAdmin: boolean)` returns `{ role, isOwner, isOriginalOwner, canManageLeague, canManageTeam(teamId), canManageRoster(teamId), canScoreGame(game), canEditLineup(game, teamId), canStartAdHocGame, canScheduleGames, canOverrideRest, canDeleteLeague, issuableRoles: LeagueRole[], isViewerOnly, myTeamId }`. Owner-only: `canManageLeague`, `canManageTeam`, `canManageRoster`, `canScheduleGames`, `canOverrideRest`. Scorer or owner: `canScoreGame`, `canEditLineup` (team in game), `canStartAdHocGame`. `canDeleteLeague` is original owner or super admin. `issuableRoles` follows the ladder. `useSetMyTeam()` mutation over `set_my_team`. Every org predicate is removed.
- [ ] **Step 1:** Rewrite `permissions.test.tsx` as a persona table (original owner, owner, scorer, viewer, super admin, no league) asserting each field above.
- [ ] **Step 2:** `npm test -- permissions`. Expected: fail.
- [ ] **Step 3:** Implement. Fix compile errors across `src/lib`.
- [ ] **Step 4:** `npx tsc --noEmit` (screens may still fail, and Task 8 fixes them; `src/lib` must be clean) and `npm test -- src/lib`. Expected: pass.
- [ ] **Step 5:** Docs. Commit `feat(app): owner/scorer/viewer permission mirror`.

### Task 8: Remove org/team-role/transfer screens; onboarding, members, invites

**Files:**
- Delete: `src/app/empty-organization.tsx`, `src/app/(tabs)/settings/organization/*`, `src/app/(tabs)/rosters/transfer.tsx`, `src/components/EmptyOrganization.tsx`, `OrganizationPicker.tsx`, `league/AddLeagueForm.tsx`, `league/CreateOrganizationForm.tsx`, and their tests (`EmptyOrganizationTabs`, `OrganizationScreens`, `TransferScreen`, `InvitesLadder` → replaced)
- Modify: `src/app/onboarding/*`, `src/app/(tabs)/settings/index.tsx`, `members.tsx`, `invites.tsx`, `src/app/(tabs)/rosters/player/[id].tsx` (no Transfer), `team/[id]/edit.tsx` (no viewer-invite switch), `src/components/league/invite-ui.tsx`, `src/app/_layout.tsx` / route gate if they route to empty-organization
- Test: `OnboardingScreens.test.tsx`, `SettingsScreens.test.tsx`, `RoleGatedScreens.test.tsx`, new `src/components/__tests__/InvitesScreen.test.tsx`
- Docs: `permissions.md`, `architecture.md` (routes)

**Interfaces:**
- Consumes: Task 7.
- Produces: onboarding is "Create a league" (`create_league`) or "Join with a code". The Members screen lists owner/scorer/viewer with role chips for owners. The original owner's row shows "Original owner", with no chips and no Remove. Anyone can Leave except the original owner. The Invites screen offers `issuableRoles`. Settings gains "My team" (a picker over the league's teams, any role).
- [ ] **Step 1:** Tests: onboarding creates a league and lands on Home. The original owner row has no Remove and no role chips. A scorer's invite form offers only Scorer/Viewer. The My team picker calls `set_my_team`.
- [ ] **Step 2:** Run. Expected: fail.
- [ ] **Step 3:** Implement the deletions and screens.
- [ ] **Step 4:** `npx tsc --noEmit`, `npm run lint`, `npm test`. Expected: pass.
- [ ] **Step 5:** Docs. Commit `feat(app): drop org and team-role screens; simple members and invites`.

### Task 9: New-game flow with name-only teams

**Files:**
- Modify: `src/app/new-game/*` (teams, lineup-home, lineup-away, confirm), `src/lib/new-game-store.tsx`, `src/lib/games-api.ts`, `src/lib/team-pick.ts`, `src/app/(tabs)/games/index.tsx` ("+" for scorers too; "Schedule a game" only when `canScheduleGames`), `src/components/ScheduleGameScreen.tsx` (opponent may be a name-only team, plus "New name-only team" for owners)
- Test: `NewGameLayout.test.tsx`, `NewGameConfirm.test.tsx`, `GamesScreen.test.tsx`, `team-pick.test.ts`, `ScheduleGameScreen.test.tsx`
- Docs: `permissions.md` (Schedule / ad-hoc rows)

**Interfaces:**
- Consumes: `create_adhoc_game`, `prepare_name_only_lineup` (Tasks 3–4), `canStartAdHocGame` and `canScheduleGames` (Task 7).
- Produces: the team picker per side offers league teams (rostered and name-only, marked) plus "Type a name". Typed names that match an existing team (case-insensitive, trimmed) select it in the UI before submitting. A rostered side uses the existing lineup editor (owner-only "add player" stays hidden for scorers). A name-only side shows one "Batters" stepper (1–30, default 9) and nothing else. Confirm calls `create_adhoc_game`, then `save_lineup` / `prepare_name_only_lineup`, then `start_game`.
- [ ] **Step 1:** Tests: a scorer sees "+" with ad-hoc only, and an owner sees both. Typing "tigers" with Tigers present selects Tigers. A name-only side shows the stepper and no lineup editor. Confirm calls the RPCs in order with the stepper value.
- [ ] **Step 2–4:** Run (fail) → implement → run (pass, with tsc and lint).
- [ ] **Step 5:** Docs. Commit `feat(app): ad-hoc games vs name-only opponents`.

### Task 10: Scoring screens: naming slots and adding a batter

**Files:**
- Create: `src/components/SlotNameSheet.tsx`, `src/lib/light-roster.ts`
- Modify: `src/lib/game-api.ts`, `src/lib/game-state.ts`, `src/app/game/[id]/index.tsx`, `pitch.tsx`, `src/components/BattingOrderList.tsx`, `src/components/Scoreboard.tsx` (display names)
- Test: `src/lib/__tests__/light-roster.test.ts`, `src/components/__tests__/SlotNameSheet.test.tsx`, `GameOverview.test.tsx`, `PitchScreen.test.tsx`
- Docs: `architecture.md` if scoring screen flow is described, `decisions.md` (control placement)

**Interfaces:**
- Consumes: `name_lineup_slot`, `add_lineup_slot`, `light_roster` (Task 5).
- Produces: `displayPlayerName(p: { firstName: string | null; lastName: string | null; jersey: string | null; placeholderSlot: number | null }) → string` in `light-roster.ts` (placeholder → `"Batter 3"`/`"Pitcher"`; jersey only → `"#7"`; name + jersey → `"Jake #7"`). `useNameSlot()` and `useAddSlot()` mutations send `p_expected_version` and refetch on `40001`. The control: in a name-only team's row on the batting order list (overview, not the pitch screen), a small secondary "Name" text button opens `SlotNameSheet` (quick picks from `light_roster`, then first name, last name, jersey fields). Nothing appears on `pitch.tsx` beyond the batter's display name (anti-goal). "Add batter" sits at the end of a name-only team's order list.
- [ ] **Step 1:** Tests: the `displayPlayerName` cases above. The sheet with quick picks sends `p_player_id`. Typing a jersey only sends `p_jersey`. Empty submit is disabled. The pitch screen renders no naming control.
- [ ] **Step 2–4:** Run (fail) → implement → run (pass).
- [ ] **Step 5:** Docs. Commit `feat(app): name opponent slots and add batters`.

### Task 11: My team default, stats and rosters for name-only teams

**Files:**
- Modify: `src/lib/home.ts`, `src/app/(tabs)/home/index.tsx`, `src/components/TeamHomeSection.tsx`, `src/app/(tabs)/rosters/index.tsx` and `team/[id].tsx` (name-only badge; light roster read-only; owner "Add player" only for rostered), `src/app/(tabs)/stats/*`, `src/lib/stats-api.ts`, `src/lib/leaders.ts`
- Test: `HomeScreen.test.tsx`, `home.test.ts`, `TeamRosterScreen.test.tsx`, `StatsScreen.test.tsx`, `leaders.test.ts`
- Docs: `architecture.md`, `permissions.md` (rosters row)

**Interfaces:**
- Consumes: `myTeamId` (Task 7), view changes (Task 6), `displayPlayerName` (Task 10).
- Produces: Home opens to `myTeamId` when set, otherwise to the current behaviour. The rosters list shows name-only teams with a "Name only" badge. Their team page lists the light roster (read-only) and games. Stats and standings include name-only teams and light players using `displayPlayerName`.
- [ ] **Step 1:** Tests: Home with `myTeamId` shows that team first. A name-only team page has no Add player for owners and shows light players. Leaders render `"#7"` for a jersey-only light player.
- [ ] **Step 2–4:** Run (fail) → implement → run (pass).
- [ ] **Step 5:** Docs. Commit `feat(app): my team default and name-only team pages`.

## Phase 3 — Finish

### Task 12: Handbook sweep and whole-branch review

**Files:** `docs/handbook/*` (README "Keeping it current" check, `overview.md` glossary: owner, original owner, scorer, name-only team, light roster, placeholder), `docs/HANDOFF.md` (v2 status), `docs/handbook/decisions.md`.

- [ ] **Step 1:** Grep the handbook for `organization`, `commissioner`, `league admin`, `team admin`, `manager`, `transfer` and fix stale text (history sections may keep them, marked as v1).
- [ ] **Step 2:** All four checks green: `npx tsc --noEmit`, `npm run lint`, `npm test`, `npx supabase test db`.
- [ ] **Step 3:** Whole-branch review (Opus) against the spec and the Review Focus. Fix findings.
- [ ] **Step 4:** Commit `docs: v2 handbook sweep`.
