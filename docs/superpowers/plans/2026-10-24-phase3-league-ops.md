# Phase 3 — League operations: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** league staff and team managers can run a league from the app:
- league settings, seasons and rules;
- team colours and coaching staff;
- league-level players with per-season rosters and transfers;
- a schedule (create, edit, postpone, cancel, forfeit).

Games start from the schedule, with each team's staff setting their own lineup. The plan also closes the Phase 2 carry-overs.

**Architecture:**
- The database stays the authority. One small migration does three things: closes the carry-over security and integrity gaps, adds the few schema pieces league ops needs (season archiving, two game statuses, a forfeit winner, a ruleset snapshot on insert, atomic RPCs for "set current season" and "transfer player"), and adds pgTAP tests.
- The app gains vertical slices, each with a pure, tested logic module, a React Query hook module with league-scoped keys, and screens gated by `usePermissions`.
- The new-game flow becomes "scheduled game → each team's lineup → scorer starts".

**Tech Stack:** Expo SDK 57, expo-router (NativeTabs, `Stack.Protected`), React 19 with the React Compiler, React Query v5, supabase-js 2.116, Postgres 17 with pgTAP.

**Spec:** `docs/superpowers/specs/2026-10-23-mllb-platform-design.md`, section "Phase 3 — League operations", plus the role matrix in "Roles and permissions". The Phase 2 carry-overs are listed in `docs/HANDOFF.md` §5. The current system is described in `docs/handbook/` (read `data-model.md`, `permissions.md` and `architecture.md` before starting a task).

## Global Constraints

- Expo SDK 57. Read https://docs.expo.dev/versions/v57.0.0/ before using any Expo or expo-router API (`AGENTS.md`).
- **The database is the authority on permissions.** App gating (`usePermissions`) only hides or disables controls. Every new write path gets pgTAP tests for each persona it affects: super admin, commissioner, league admin, manager, team admin, viewer, and a member of another league.
- **Conventions:**
  - UI primitives come from `src/components/ui.tsx`; colours and spacing from `src/constants/theme.ts` via `useTheme()`; imports use the `@/` alias.
  - Pure logic goes in `src/lib/*.ts`, with tests in `src/lib/__tests__/`.
  - Data hooks go in `src/lib/*-api.ts`.
  - Screen tests go in `src/components/__tests__/`. They mock `expo-router`, `@/lib/supabase`, the api modules and `@/lib/league-context`, and use the personas in `src/test/personas.ts`.
- **League-scoped query keys** put the league id second (`['seasons', leagueId]`). League-switch cleanup relies on that position.
- **New migrations:**
  - name files `2026102500NN00_<name>.sql`;
  - pin `search_path = public, pg_temp` on every function;
  - give callable RPCs EXECUTE for `authenticated` only;
  - revoke EXECUTE on trigger functions from everyone;
  - use text plus CHECK, never enums;
  - use soft delete, never hard delete.
- **Regenerate types** after each migration: `npx supabase gen types typescript --local > src/lib/database.types.ts`.
- **Every new pure function gets a unit test.** Every new screen gets render tests covering its role-gated states (at least a viewer, a manager or team admin, and a league admin or commissioner).
- **Times are entered and shown in the league's time zone** (`leagues.timezone`) and stored as UTC `timestamptz`.
- **Keep green:** `npx tsc --noEmit`, `npm run lint`, `npm test`, `npx supabase test db`.
- **Commits:**
  - use conventional messages (`feat(db): …`, `feat(app): …`, `fix(…): …`), each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`;
  - never commit or read `.env*`.
- **Handbook (binding, per `AGENTS.md`):** each task updates the `docs/handbook/` pages its change affects, in the same commit. The README's "Keeping it current" table says which page. `src/lib/__tests__/handbook.test.ts` must stay green: new migrations, public functions and public views must be in `data-model.md`. A design choice someone could question later gets a new numbered entry in `decisions.md`.

## Review Focus

These are the cases most likely to bite real users that no task's happy-path tests exercise. Each one is pinned by a test in the task named.

1. **Time zones and daylight saving.**
   - A game entered for 7:00 PM in `America/Chicago` on a DST-change date must be stored at the right UTC instant and shown back as 7:00 PM.
   - A league in another time zone shows its own local time, whatever the device's zone.

   *Tests: Task 8, `schedule.test.ts` "round-trips local time across DST".*
2. **Rules edited mid-season must not rewrite history.** A game keeps the ruleset snapshot taken when it was created; editing the league's rules afterwards changes only new games. *Tests: Task 2 (pgTAP); Task 4 (screen copy says so).*
3. **Changing the current season** must not leave stale screens:
   - rosters, the "current season" label and new-game defaults switch at once;
   - the old season's data stays reachable through the season picker;
   - managers' rights follow the new current season.

   *Tests: Task 3, `seasons-api.test.tsx` "set current invalidates season and players keys"; Task 6, `roster-api.test.tsx` "players key includes season id".*
4. **Transfers and lineups.**
   - A transferred player leaves the old team's active roster at once.
   - Every lineup editor offers only players active on that team in the game's season.
   - A transfer never touches games already started.

   *Tests: Task 7 (pgTAP "transfer deactivates old entry atomically"); Task 9, `lineup-candidates` unit test.*
5. **Game status rules.**
   - A postponed, cancelled or forfeited game can't be started, scored or have its lineups changed.
   - A forfeit must name a winner, which is one of the two teams.
   - A postponed game can be rescheduled back to `scheduled`.
   - A cancelled game can't come back except by staff choosing "restore".

   *Tests: Task 2 (pgTAP transition matrix); Task 8, `schedule.test.ts` "allowedStatusActions".*

---

### Task 1: DB carry-overs — security, hardening and integrity

Closes the Phase 2 items that are DB-only. This must land first: later migrations build on the pinned policies.

**Files:**
- Create: `supabase/migrations/20261025000100_phase3_carryovers.sql`
- Create: `supabase/tests/15_phase3_carryovers_test.sql`
- Modify: `docs/handbook/data-model.md`, `docs/handbook/permissions.md`, `docs/handbook/decisions.md`

**Interfaces:**
- Consumes: the existing policies `rulesets_update` and `seasons_update`, the trigger functions, and `lineup_slots`, `substitutions` and `pitching_appearances` (see `data-model.md`).
- Produces: no new callable functions.

- [ ] **Step 1: Write failing pgTAP tests in `15_phase3_carryovers_test.sql`.** Use the harness from earlier test files: the acting-as-user helper and fixtures modelled on `14_phase2_db_test.sql`.
  - **Cross-league moves:** a user who is staff in league L1 and league L2 runs `update rulesets set league_id = L2 where id = <L1 ruleset>`. It must raise `42501` or affect 0 rows. Do the same for `seasons`. Normal edits by staff still succeed.
  - **Function hygiene:**
    - `set_updated_at`, `game_events_append_only`, `games_default_scorer_team` and `handle_new_user` each have `search_path` pinned (`proconfig` contains `search_path=public, pg_temp`);
    - EXECUTE is not granted to `public`, `anon` or `authenticated` (check with `has_function_privilege`);
    - sign-up still creates a profile.
  - **Same-league players:**
    - inserting a `lineup_slots` row whose `player_id` belongs to another league raises `23514`;
    - a `substitutions` row whose `player_in_id` or `player_out_id` is from another league raises `23514`.
  - **Team in game:** a `substitutions` or `pitching_appearances` row whose `team_id` isn't the game's home or away team raises `23514`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx supabase db reset && npx supabase test db`. The new assertions must fail.
- [ ] **Step 3: Write the migration.**
  - **Pin `league_id` on update** for `rulesets` and `seasons`, the same way `teams` and `players` do it in `20261023000200_role_based_access.sql`. Copy whichever mechanism those use (a policy `WITH CHECK` comparing with the stored row through a helper, or a guard trigger) for consistency.
  - **Harden the four functions:** `alter function … set search_path = public, pg_temp`, then revoke EXECUTE from public, anon and authenticated.
  - **Add trigger `lineup_slots_player_same_league`** and **`substitutions_players_same_league`**. Raise `23514`, matching `roster_entries_same_league`.
  - **Add `substitutions_team_in_game`** and **`pitching_appearances_team_in_game`**, matching `lineup_slots_team_in_game`.
- [ ] **Step 4: Run the tests and confirm they pass.** Run `npx supabase db reset && npx supabase test db`. Every file must pass, old and new.
- [ ] **Step 5: Regenerate the types**, then run `npx tsc --noEmit` and `npm test`.
- [ ] **Step 6: Update the handbook.**
  - `data-model.md`:
    - remove these items from "Known gaps";
    - add the migration and the new triggers;
    - fix the "Function hygiene" row.
  - `permissions.md`: rulesets and seasons can't change league any more; remove the matching known gap.
  - `decisions.md`, new entry: "`_`-prefixed scoring helpers stay in `public`". They are security invoker and can do nothing a caller couldn't already do with table writes. Moving them is deferred to the Phase 4 scoring work.
- [ ] **Step 7: Commit** as `fix(db): pin league on rules and seasons, harden legacy functions, same-league lineup and substitution checks`.

### Task 2: DB league-ops schema — seasons, game statuses, snapshots, transfers

**Files:**
- Create: `supabase/migrations/20261025000200_phase3_league_ops.sql`
- Create: `supabase/tests/16_phase3_league_ops_test.sql`
- Modify: `supabase/seed.sql`, `docs/handbook/data-model.md`, `docs/handbook/permissions.md`, `docs/handbook/decisions.md`

**Interfaces:**
- Produces, used by Tasks 3, 6, 7, 8 and 9:
  - **`seasons.archived_at timestamptz` (nullable).** A check stops a season being both `is_current` and archived.
  - **`public.set_current_season(p_season uuid) returns void`.** Security definer.
    - It checks `private.is_league_staff` of the season's league, otherwise `42501`.
    - It raises `55000` if the season is archived or soft-deleted.
    - In one transaction it unsets the league's other current season and sets this one.
  - **`public.archive_season(p_season uuid, p_archived boolean) returns void`.** Security definer and staff only.
    - It archives or unarchives a season.
    - Archiving the current season raises `55000` ("make another season current first").
  - **`games.status` CHECK** gains `postponed` and `cancelled`. The full set becomes `scheduled`, `in_progress`, `final`, `suspended`, `forfeited`, `postponed`, `cancelled`.
  - **`games.forfeit_winner_team_id uuid` (nullable).**
    - A CHECK requires it to be non-null exactly when the status is `forfeited`.
    - It must be the home or away team (a composite FK or a trigger, matching how `scorer_team_id` is checked).
  - **Status transitions** are enforced by extending `games_update_guard`, for everyone except the service role:

    | From | Allowed next statuses |
    |---|---|
    | `scheduled` | `in_progress` (scorer or staff); `postponed`, `cancelled`, `forfeited` (staff) |
    | `postponed` | `scheduled` (staff); `cancelled` (staff) |
    | `cancelled` | `scheduled` (staff only; this is "restore") |
    | `in_progress` | `final` (scorer or staff); `suspended` (staff) |
    | `suspended` | `in_progress` (staff) |
    | `final`, `forfeited` | none |

    Any other change raises `42501` for non-staff and `23514` for staff. The existing scorer-only limits stay.
  - **The lineup lock** covers postponed, cancelled and forfeited games: `private.game_is_scheduled` already requires `scheduled`, so only verify it with a test.
  - **Trigger `games_snapshot_ruleset`, before insert:** when `ruleset_snapshot` is null or `'{}'`, copy `to_jsonb(rulesets.*)` of the league's current ruleset (`leagues.ruleset_id`).
  - **Trigger `archived_season_guard` on `games` and `roster_entries`, insert and on change of `season_id`:** the season must not be archived (`55000`). This applies to staff too; unarchive first.
  - **`public.transfer_player(p_player uuid, p_to_team uuid, p_season uuid, p_jersey_number text default null, p_primary_position text default null) returns uuid`** (the new roster entry id). Security invoker, so RLS applies, and league staff only.
    - It deactivates the player's live active entry on any other team in that season (`active = false`).
    - It inserts or reactivates an active entry on `p_to_team`. Jersey and position default to the old entry's values.
    - It raises `22023` if the player is already active on `p_to_team`, and `42501` for non-staff (check `private.is_league_staff` explicitly, for a clear error).
  - **`public.save_lineup(p_game_id uuid, p_team_id uuid, p_slots jsonb) returns void`.** Security invoker, so the existing `lineup_slots` policies apply: `can_edit_lineup` and the game being `scheduled`.
    - It atomically replaces that team's starting lineup with `p_slots`, an array of `{batting_order, player_id, fielding_position}`.
    - It raises `22023` for malformed JSON, duplicate batting orders or duplicate players, and `42501` if the caller can't edit that lineup (check explicitly, for a clear error).
    - Same-league and team-in-game checks come from the existing triggers.
- Consumes: the Task 1 migration.

- [ ] **Step 1: Write failing pgTAP tests in `16_phase3_league_ops_test.sql`.**
  - **`set_current_season`:**
    - commissioner and league admin succeed;
    - manager, team admin, viewer and a member of another league get `42501`;
    - an archived season gives `55000`;
    - afterwards there is exactly one current season.
  - **`archive_season`:** archiving the current season gives `55000`. Inserting a game or a roster entry into an archived season gives `55000` even for a commissioner.
  - **Transition matrix:** every row of the table above, plus several disallowed examples (`final` → `scheduled`, `forfeited` → `in_progress`, scorer → `postponed`).
  - **Forfeits:** `forfeited` without a winner fails. A winner that is neither team fails.
  - **Ruleset snapshot:**
    - a game inserted with `'{}'` gets the league ruleset's values;
    - updating the ruleset afterwards leaves that game's snapshot unchanged;
    - an explicit non-empty snapshot is kept as given.
  - **`transfer_player`:**
    - old entry inactive and new entry active, in one call;
    - a manager calling it gets `42501`;
    - same team gives `22023`;
    - a game already in progress whose lineup has the player is unchanged.
  - **Lineup lock:** inserting `lineup_slots` for a postponed game fails.
  - **`save_lineup`:**
    - the away team admin replaces the away lineup;
    - they get `42501` for the home lineup when home is the scorer;
    - duplicate batting orders give `22023`;
    - a failure leaves the previous lineup intact (atomic);
    - a non-scheduled game is refused.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx supabase db reset && npx supabase test db`.
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Update the seed.**
  - Add an archived past season ("2025 Season") to the demo league, with a few roster entries.
  - Add one postponed game.
  - Keep all existing seed logins working.
- [ ] **Step 5: Run the tests and confirm they pass.** Run `npx supabase db reset && npx supabase test db`.
- [ ] **Step 6: Regenerate the types**, then run `npx tsc --noEmit` and `npm test`. Update `STATUS_LABELS` in `src/lib/games-api.ts` with `postponed: 'Postponed'` and `cancelled: 'Cancelled'` so the list never shows a raw status.
- [ ] **Step 7: Update the handbook.**
  - `data-model.md`: the new columns, statuses and transition table, the two RPCs, `transfer_player`, the triggers, the seed changes and the migration row.
  - `permissions.md`: who may change status and to what; transfers are staff only.
  - `decisions.md`, two new entries:
    - "Ruleset snapshot is taken by the database on insert";
    - "Status transitions are a fixed table enforced by `games_update_guard`".
- [ ] **Step 8: Commit** as `feat(db): season archiving, current-season and transfer RPCs, postponed/cancelled/forfeit statuses, ruleset snapshot on insert`.

### Task 3: League settings and seasons (app)

**Files:**
- Create: `src/lib/seasons.ts`, `src/lib/seasons-api.ts`, `src/app/(tabs)/settings/league.tsx`, `src/app/(tabs)/settings/seasons.tsx`
- Modify:
  - `src/lib/season.ts`: make `requireSeasonScope` revalidate the season when it is stale (`ensureQueryData` with `revalidateIfStale: true`);
  - `src/lib/league-settings.ts`: `settingsSections` gains `league`, `seasons` and `rules` entries;
  - `src/app/(tabs)/settings/index.tsx`, `src/app/(tabs)/settings/_layout.tsx`.
- Test: `src/lib/__tests__/seasons.test.ts`, `src/lib/__tests__/seasons-api.test.tsx`, `src/components/__tests__/SeasonsScreen.test.tsx`, `src/components/__tests__/LeagueSettingsScreen.test.tsx`
- Modify: `docs/handbook/architecture.md`, `docs/handbook/permissions.md`

**Interfaces:**
- Consumes: the Task 2 RPCs, `useLeague()`, `usePermissions().canManageLeague`, and `currentSeasonKey` / `playersKey` from existing modules.
- Produces:
  - **Type** `SeasonRow = { id: string; name: string; startsOn: string | null; endsOn: string | null; isCurrent: boolean; archivedAt: string | null }`.
  - **Key** `seasonsKey(leagueId) = ['seasons', leagueId]`.
  - **Hooks:**
    - `useSeasons(): UseQueryResult<SeasonRow[]>`, live seasons only, sorted by `sortSeasons`;
    - `useCreateSeason()`, input `{ name, startsOn?, endsOn? }`;
    - `useSetCurrentSeason()`;
    - `useArchiveSeason()`.

    After success, every mutation invalidates `['seasons', L]`, `['season', L]`, `['players', L]`, `['games', L]` and `['teams', L]`.
  - **Pure functions:**
    - `sortSeasons(rows)`: current first, then unarchived by `startsOn` descending, then archived;
    - `validateSeasonInput(input)`: returns an error string or null. The name must be 1–60 characters; `endsOn` must not be before `startsOn`; dates use the format `YYYY-MM-DD`;
    - `seasonStatusLabel(row)`: `'Current'`, `'Archived'` or `''`.
  - **League hook** `useUpdateLeague()`, input `{ name, timezone }`. It updates `leagues`, then calls `refresh()` from `useLeague` so the league card and switcher show the new name. It reuses `validateLeagueName` and the time zone list from `src/lib/league-onboarding.ts`.
  - **Routes:**
    - `/settings/league`: name and time zone. Editable by staff; members see it read-only.
    - `/settings/seasons`: the list with status chips; staff get "New season", "Make current" and "Archive/Unarchive". "Make current" asks for confirmation through `src/lib/confirm.ts`, with the copy: "Make <name> the current season? Rosters and new games will use it."

- [ ] **Step 1: Write failing unit tests in `seasons.test.ts`:** `sortSeasons` ordering, `validateSeasonInput` edge cases (61-character name, end before start, a bad date) and `seasonStatusLabel`.
- [ ] **Step 2: Write failing hook tests in `seasons-api.test.tsx`:**
  - "set current invalidates season and players keys", asserting every key listed in Interfaces;
  - `useSeasons` excludes soft-deleted seasons;
  - "requireSeasonScope revalidates a stale cached null": a cached `null` season with stale time passed refetches and finds the new current season.
- [ ] **Step 3: Write failing screen tests.** In `SeasonsScreen.test.tsx`:
  - a viewer sees the list without action buttons;
  - a league admin sees "New season", "Make current" and "Archive";
  - "Make current" confirms, then calls the mutation.

  `LeagueSettingsScreen.test.tsx`: a viewer is read-only; staff can save; an invalid name shows the validation error.
- [ ] **Step 4: Implement** the modules and screens; wire the routes into the settings stack and `settingsSections`.
- [ ] **Step 5: Run the tests.** Run the focused tests, then `npx tsc --noEmit`, `npm run lint` and `npm test`. All must pass.
- [ ] **Step 6: Update the handbook.**
  - `architecture.md`: the new routes, modules and query keys.
  - `permissions.md`: league settings and seasons now have UI, under `canManageLeague`.
- [ ] **Step 7: Commit** as `feat(app): league settings and seasons screens`.

### Task 4: Rules editor (app)

**Files:**
- Create: `src/lib/ruleset.ts`, `src/lib/rules-api.ts`, `src/app/(tabs)/settings/rules.tsx`
- Test: `src/lib/__tests__/ruleset.test.ts`, `src/components/__tests__/RulesScreen.test.tsx`
- Modify: `src/app/(tabs)/settings/_layout.tsx`, `docs/handbook/architecture.md`, `docs/handbook/overview.md` (glossary: courtesy runner, continuous batting order, rest-day tiers)

**Interfaces:**
- Consumes: the `rulesets` table (columns are in `data-model.md`) and `leagues.ruleset_id`.
- Produces:
  - **`RulesForm` type:**
    `{ regulationInnings: string; mercyEnabled: boolean; mercyRunDifferential: string; mercyAfterInning: string; dhAllowed: boolean; courtesyRunnerAllowed: boolean; continuousBattingOrder: boolean; maxPitchesPerOuting: string; restTiers: { minPitches: string; restDays: string }[] }`
  - **`rulesFormFromRow(row)` and `rulesRowFromForm(form)`:** a lossless round trip for valid data.
  - **`validateRules(form)`** returns `Record<field, string>`, empty when valid. The rules:
    - innings are an integer from 1 to 15;
    - when mercy is on, the differential is an integer of at least 1, and the after-inning value is an integer from 1 to the regulation innings;
    - max pitches is empty (no limit) or an integer from 1 to 200;
    - rest tiers are integers, with `minPitches` from 1 to 200 strictly increasing and `restDays` from 0 to 7 non-decreasing.
  - **`useLeagueRuleset(): UseQueryResult<RulesetRow | null>`**, key `['ruleset', leagueId]`.
  - **`useUpdateRuleset()`:** updates the league's current ruleset in place and invalidates `['ruleset', L]`.
  - **Route** `/settings/rules`: everyone in the league can read it; staff can edit. A note under the save button reads: "Changes apply to games created from now on. Games already created keep the rules they started with."

- [ ] **Step 1: Write failing tests in `ruleset.test.ts`:** the round trip, every validation rule (boundaries 0, 1, 15, 16; the after-inning value above the innings; non-increasing tiers), and an empty max-pitches value mapping to null.
- [ ] **Step 2: Write failing tests in `RulesScreen.test.tsx`:**
  - a viewer sees values without inputs and with "View only";
  - a manager is read-only;
  - a league admin can edit and save;
  - an invalid value blocks saving and shows the field error;
  - the note above is rendered.
- [ ] **Step 3: Implement.** Rest tiers are an editable list: add a row, remove a row.
- [ ] **Step 4: Run the tests.** Run the focused tests, then `tsc`, `lint` and `npm test`.
- [ ] **Step 5: Update the handbook:** `architecture.md` and the `overview.md` glossary.
- [ ] **Step 6: Commit** as `feat(app): rules editor`.

### Task 5: Teams — colours, details, coaching staff, team badge

**Files:**
- Create: `src/lib/team.ts`, `src/lib/team-api.ts`, `src/components/TeamBadge.tsx`, `src/app/(tabs)/rosters/team/[id]/edit.tsx`, `src/app/(tabs)/rosters/team/[id]/staff.tsx`
- Modify:
  - `src/app/(tabs)/rosters/team/[id].tsx`: move it to `team/[id]/index.tsx` inside a `team/[id]/_layout.tsx` stack only if expo-router needs that for the sibling routes. Check the SDK 57 docs, and keep existing links working;
  - `src/lib/roster-api.ts`: `Team` gains `abbreviation`, `primaryColor` and `secondaryColor`;
  - `src/app/(tabs)/rosters/index.tsx`, `src/lib/games-api.ts` (include the team colours and abbreviations in `GameListItem`), `src/app/(tabs)/games/index.tsx`, `src/components/Scoreboard.tsx`, `src/lib/game-api.ts` (`GameTeams` gains the colours and abbreviations).
- Test: `src/lib/__tests__/team.test.ts`, `src/components/__tests__/TeamBadge.test.tsx`, `src/components/__tests__/TeamEditScreen.test.tsx`, `src/components/__tests__/TeamStaffScreen.test.tsx`
- Modify: `docs/handbook/architecture.md`, `docs/handbook/permissions.md`

**Interfaces:**
- Consumes: `usePermissions().canManageTeam(teamId)`, which is unused so far; this task makes it used. The `teams` and `team_staff` tables.
- Produces:
  - **`TEAM_PALETTE`:** 12 named `#RRGGBB` colours that read on light and dark backgrounds.
  - **`validateTeamInput({ name, shortName, abbreviation, primaryColor, secondaryColor })`:**
    - name 1–60 characters;
    - abbreviation 1–4 characters, A–Z or 0–9, stored uppercased;
    - colours `#RRGGBB` or empty.
  - **`badgeTextColor(hex)`:** `'#000000'` or `'#FFFFFF'`, chosen by relative luminance so the text has at least 4.5:1 contrast.
  - **`defaultAbbreviation(name)`:** the first letters, up to 3, uppercased.
  - **`useUpdateTeam()`**, which invalidates `['teams', L]`, `['games', L]` and `['game-teams']`.
  - **Staff hooks:** `useTeamStaff(teamId)` with key `['team-staff', L, teamId]`, `useSaveStaffMember()` (insert or update) and `useRemoveStaffMember()` (soft delete). A staff member's input is `{ name, title, email?, phone? }`.
  - **`<TeamBadge team={{ name, abbreviation, primaryColor }} size="sm" | "md" />`:** a coloured chip with the abbreviation. It falls back to the theme accent and `defaultAbbreviation` when they are not set. Use it in the team list, the games list and the scoreboard.
  - **Routes:**
    - `/rosters/team/[id]/edit`: details and colours, as palette chips plus hex entry;
    - `/rosters/team/[id]/staff`: the coaching staff list. Everyone can read it; the manager and staff can edit.

- [ ] **Step 1: Write failing tests in `team.test.ts`:** `validateTeamInput` boundaries, `badgeTextColor` for white, black, yellow and navy, and `defaultAbbreviation` ("Hawks" → "HAW", "Blue Jays" → "BJ").
- [ ] **Step 2: Write failing screen tests.**
  - The team admin and viewer see the team without "Edit" or "Edit staff".
  - The manager of this team sees both; the manager of another team doesn't.
  - Saving an invalid colour shows an error.
  - The staff screen can add and remove a member when the user is the manager.
  - `TeamBadge` renders the abbreviation with the computed text colour.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests.** Run the focused tests, then `tsc`, `lint` and `npm test`.
- [ ] **Step 5: Update the handbook.**
  - `permissions.md`: `canManageTeam` is now used, on these screens.
  - `architecture.md`: the routes and `TeamBadge`.
- [ ] **Step 6: Commit** as `feat(app): team details, colours, coaching staff and team badges`.

### Task 6: Players and per-season rosters

**Files:**
- Create: `src/lib/roster.ts`, `src/app/(tabs)/rosters/players.tsx`, `src/app/(tabs)/rosters/player/[id].tsx`, `src/app/(tabs)/rosters/add-to-roster.tsx`
- Modify:
  - `src/lib/roster-api.ts`:
    - `playersKey` becomes `(leagueId, teamId, seasonId) => ['players', leagueId, teamId, seasonId]`;
    - `usePlayers(teamId, seasonId?)` defaults to the current season;
    - fix the silent cleanup failure (around lines 174–184): surface the error;
    - add `useLeaguePlayers()`, `useUpdatePlayer()`, `useUpdateRosterEntry()` and `useAddToRoster()`.
  - `src/app/(tabs)/rosters/team/[id]` (index): a season picker (staff see all unarchived and archived seasons; others see current only), and entry rows that open an edit sheet.
  - `src/app/(tabs)/rosters/new-player.tsx`: create the player, then roster them on the team. Keep this flow.
- Test: `src/lib/__tests__/roster.test.ts`, `src/lib/__tests__/roster-api.test.tsx` (extend), `src/components/__tests__/PlayersScreen.test.tsx`, `src/components/__tests__/TeamRosterScreen.test.tsx` (extend or create)
- Modify: `docs/handbook/architecture.md`, `docs/handbook/permissions.md`, `docs/handbook/decisions.md`

**Interfaces:**
- Consumes: Task 3's `useSeasons` and `SeasonRow`; `usePermissions().canManageRoster(teamId)` and `canManageLeague`.
- Produces:
  - **`LeaguePlayer`** `= { id, firstName, lastName, bats, throws, birthdate, currentTeams: { teamId, teamName, jerseyNumber, active }[] }`.
  - **`validatePlayerInput`:** name parts 1–40 characters; birthdate `YYYY-MM-DD` or empty.
  - **`validateRosterEntry`:** jersey 0–3 digits (or empty); position in `POSITIONS`.
  - **`canEditRosterEntry(perms, entry, currentSeasonId)`:** the client mirror of the DB rule. Staff may edit any entry. A manager may edit only entries on a team they manage in the current season, and may edit a player only while that player is active on their team. A unit test pins this so the UI never offers what the DB refuses (the Phase 2 carry-over about manager rights).
  - **`useAddToRoster()`**, input `{ playerId, teamId, seasonId, jerseyNumber?, primaryPosition? }`. Managers may add only players not active on another team that season. The screen filters those out and the DB enforces the rule.
  - **Routes:**
    - `/rosters/players`: the league player directory, with search by name and a filter "Unrostered this season";
    - `/rosters/player/[id]`: player details and roster history by season;
    - `/rosters/add-to-roster?teamId=`: pick an existing league player.

- [ ] **Step 1: Write failing unit tests in `roster.test.ts`:** the validators, and `canEditRosterEntry` across staff, own-team manager (current versus past season, active versus inactive), other-team manager and team admin.
- [ ] **Step 2: Write a failing hook test in `roster-api.test.tsx`:** "players key includes season id". Changing the season produces a different key; the default comes from `useCurrentSeason`.
- [ ] **Step 3: Write failing screen tests.**
  - A team admin and a viewer see the roster with no edit controls.
  - The team's manager can edit the jersey and active flag in the current season but not in an archived season.
  - Staff see the season picker.
  - The players directory search filters by name.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run the tests.** Run the focused tests, then `tsc`, `lint` and `npm test`.
- [ ] **Step 6: Update the handbook.**
  - `architecture.md`: the routes and the new players key shape.
  - `permissions.md`: the roster rows, now mirrored.
  - `decisions.md`: "Players are league-level; rosters are per season".
- [ ] **Step 7: Commit** as `feat(app): league player directory and per-season rosters`.

### Task 7: Transfers (app)

**Files:**
- Create: `src/app/(tabs)/rosters/transfer.tsx`
- Modify: `src/lib/roster-api.ts` (`useTransferPlayer`), `src/lib/roster.ts` (`transferTargets`), and the player detail screen from Task 6 (a "Transfer" action for staff)
- Test: `src/lib/__tests__/roster.test.ts` (extend), `src/components/__tests__/TransferScreen.test.tsx`
- Modify: `docs/handbook/architecture.md`

**Interfaces:**
- Consumes: Task 2's `transfer_player` and Task 6's player detail screen.
- Produces:
  - **`transferTargets(teams, fromTeamId)`:** the live teams other than the current one.
  - **`useTransferPlayer()`**, input `{ playerId, toTeamId, seasonId, jerseyNumber?, primaryPosition? }`. It invalidates `['players', L]`, `['league-players', L]` and `['teams', L]`.
  - **Route** `/rosters/transfer?playerId=&seasonId=`: staff only, otherwise `NoAccess`. The confirmation copy is: "Move <player> from <team> to <team> for <season>? They leave <team>'s active roster now. Games already started are not changed."

- [ ] **Step 1: Write failing tests.**
  - `transferTargets` excludes the source team and deleted teams.
  - On the screen: a manager gets `NoAccess`; staff confirm and the mutation is called with the exact input; a `22023` error shows "They're already on that team."
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run the tests.** Run the focused tests, then `tsc`, `lint` and `npm test`.
- [ ] **Step 4: Update the handbook:** `architecture.md`, adding a short "Transferring a player" flow under Key flows.
- [ ] **Step 5: Commit** as `feat(app): transfer a player between teams`.

### Task 8: Schedule — create, edit, postpone, cancel, forfeit

**Files:**
- Create: `src/lib/schedule.ts`, `src/lib/schedule-api.ts`, `src/app/(tabs)/games/schedule-game.tsx` (create and edit: `?gameId=` edits), `src/app/(tabs)/games/filter.tsx` (optional: use a modal or an inline ChipGroup, whichever is simpler)
- Modify:
  - `src/app/(tabs)/games/index.tsx`: a sectioned list grouped by local date, a team filter, `TeamBadge`, and a status chip. "+" opens a choice: "Schedule a game" or "Start an ad-hoc game" (the existing flow).
  - `src/lib/games-api.ts`: `GameListItem` gains `venue`, `forfeitWinnerTeamId` and `seasonId`.
  - `src/app/game/[id]/index.tsx`: for staff, the actions Edit, Postpone, Cancel, Forfeit and Restore, shown according to `allowedStatusActions`.
- Test: `src/lib/__tests__/schedule.test.ts`, `src/lib/__tests__/schedule-api.test.tsx`, `src/components/__tests__/GamesScreen.test.tsx` (extend), `src/components/__tests__/ScheduleGameScreen.test.tsx`
- Modify: `docs/handbook/architecture.md`, `docs/handbook/overview.md`, `docs/handbook/decisions.md`, `docs/handbook/testing.md`

**Interfaces:**
- Consumes: Task 2's statuses and transition table; Task 5's `TeamBadge`; Task 3's seasons (a new game defaults to the current season; staff may pick another unarchived one); `useLeague().activeLeague` for the league's `timezone`. If `activeLeague` doesn't carry the time zone, extend `my_memberships` parsing or fetch it with the league row. State which in the report.
- Produces:
  - **`toUtcIso(localDate: 'YYYY-MM-DD', localTime: 'HH:MM', timeZone: string): string`** and **`fromUtcIso(iso, timeZone): { date, time }`**. Pure; uses `Intl.DateTimeFormat` with `timeZone` (no new dependency). DST-correct: for a nonexistent local time in the spring-forward gap, move forward to the first valid minute; for an ambiguous fall-back time, choose the earlier instant. Document both choices in the function's docstring.
  - **`groupGamesByLocalDate(games, timeZone)`:** `{ date: string; title: string; games: GameListItem[] }[]`, sorted ascending, with games without a time last under "Unscheduled".
  - **`filterGamesByTeam(games, teamId | null)`.**
  - **`allowedStatusActions(game, perms)`:** `('edit' | 'postpone' | 'cancel' | 'forfeit' | 'restore' | 'reschedule')[]`. It mirrors Task 2's table exactly. Staff only; empty for everyone else.
  - **`validateScheduleInput({ date, time, homeTeamId, awayTeamId, scorerTeamId, venue })`:**
    - date and time are valid;
    - home and away teams differ;
    - the scorer is the home or away team (default home);
    - venue is at most 80 characters.
  - **Hooks:**
    - `useScheduleGame()`: inserts a `scheduled` game with no `ruleset_snapshot`, so the DB takes the snapshot (Task 2), and a client-generated id;
    - `useUpdateScheduledGame()`;
    - `useSetGameStatus()`, input `{ gameId, status, forfeitWinnerTeamId? }`.

    Each invalidates `['games', L]` and `['game-teams', gameId]`.
  - The date and time inputs are text fields (`YYYY-MM-DD`, `HH:MM`, 24-hour) with inline validation, so they work the same on iOS, Android and web. Native pickers are a later polish item; record that in `decisions.md`.

- [ ] **Step 1: Write failing tests in `schedule.test.ts`.**
  - "round-trips local time across DST": `America/Chicago` on 2026-03-08 at 19:00 and on 2026-11-01 at 19:00, plus `Pacific/Honolulu` (no DST).
  - The spring-forward gap 02:30 resolves to 03:00.
  - A fall-back ambiguous 01:30 takes the earlier instant.
  - Grouping and sorting, including "Unscheduled".
  - The team filter.
  - "allowedStatusActions" for every status and for staff versus non-staff.
  - `validateScheduleInput` boundaries.
- [ ] **Step 2: Write failing screen tests.**
  - The games list groups by date and filters by team.
  - A viewer has no "+".
  - Staff see "Schedule a game" and "Start an ad-hoc game".
  - The schedule form validates and submits the UTC instant computed by `toUtcIso`.
  - The game overview shows staff the status actions; a forfeit requires picking the winner.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests.** Run the focused tests, then `tsc`, `lint` and `npm test`.
- [ ] **Step 5: Update the handbook.**
  - `architecture.md`: the schedule flow and the time zone handling.
  - `overview.md`: glossary entries for postponed, cancelled, forfeit and the schedule.
  - `decisions.md`: the text date and time inputs, and the DST resolution rules.
  - `testing.md`: how to check the schedule manually across time zones.
- [ ] **Step 6: Commit** as `feat(app): league schedule with postpone, cancel and forfeit`.

### Task 9: Lineups by team staff, and starting a scheduled game

The new flow is: open a scheduled game, each team's staff sets their own lineup, the scorer starts the game. The ad-hoc flow stays for league staff.

**Files:**
- Create: `src/lib/lineup-candidates.ts`, `src/app/game/[id]/lineup.tsx` (`?teamId=`)
- Modify:
  - `src/components/lineup-editor.tsx`: split it into a presentational `LineupBuilder` (props `{ candidates, value, onChange }`) used by both the new-game draft and the scheduled-game lineup screen. Keep `LineupEditor` as the new-game wrapper.
  - `src/lib/game-api.ts`:
    - `useSaveLineup(gameId, teamId)`: calls Task 2's `save_lineup` RPC, which is atomic, and invalidates `['lineup', gameId]`;
    - `useStartScheduledGame(gameId)`: calls `start_game`;
    - `createGameAndStart` keeps the ad-hoc path but uses the current season and lets the DB snapshot the ruleset (stop sending `{}`).
  - `src/app/game/[id]/index.tsx`: for a `scheduled` game, show each team's lineup status ("Lineup set" / "No lineup yet"). Add "Edit lineup" for whoever `canEditLineup(game, teamId)` allows, and "Start game" for `canScoreGame` once both lineups are valid (`lineup.ts` rules).
  - `src/app/game/[id]/substitutions.tsx`: candidates come from the game's own roster (`useGameRoster` or `fetchGameRoster`), not the current-season `usePlayers`. This is the Phase 2 carry-over.
- Test: `src/lib/__tests__/lineup-candidates.test.ts`, `src/lib/__tests__/game-api.test.ts` (extend), `src/components/__tests__/ScheduledGameScreen.test.tsx`, `src/components/__tests__/LineupScreen.test.tsx`, `src/components/__tests__/SubstitutionsScreen.test.tsx` (extend or create)
- Modify: `docs/handbook/architecture.md` (new-game and scoring flows), `docs/handbook/permissions.md` (the "Edit a lineup" row now has team-staff UI)

**Interfaces:**
- Consumes: Task 6's `usePlayers(teamId, seasonId)`; Task 2's statuses; `canEditLineup` and `canScoreGame` from `permissions.ts`; the `validateLineup` rules in `src/lib/lineup.ts`.
- Produces:
  - **`lineupCandidates(roster, seasonId)`:** active, live entries only, sorted like `sortRoster`.
  - **`lineupStatus(slots)`:** `'none' | 'invalid' | 'ready'`, using the existing `lineup.ts` validation.
  - **Route** `/game/[id]/lineup?teamId=`: gated by `canEditLineup` and the game being `scheduled`; otherwise a read-only view of the saved lineup.

- [ ] **Step 1: Write failing tests in `lineup-candidates.test.ts`:** inactive, transferred and soft-deleted entries are excluded, and the sort order. `lineupStatus` for empty, invalid (no P) and ready.
- [ ] **Step 2: Write failing screen tests.**
  - **Scheduled game:**
    - the away team admin sees "Edit lineup" for the away team only;
    - the home manager, whose team is the scorer, sees both edit buttons and "Start game" disabled until both lineups are ready;
    - a viewer sees statuses only;
    - a postponed game shows no lineup or start controls.
  - **Lineup screen:** it saves the slots; a non-editor gets a read-only view.
  - **Substitutions:** candidates come from the game roster, so a player active this season on another team never appears.
- [ ] **Step 3: Write a failing hook test.** `createGameAndStart` sends no `ruleset_snapshot`, and `useStartScheduledGame` calls `start_game` and invalidates `['games']` and `['game-state', id]`.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run the tests.** Run the focused tests, then `tsc`, `lint`, `npm test` and `npx supabase test db`.
- [ ] **Step 6: Update the handbook:** `architecture.md` (new-game flow and the scheduled-game flow) and `permissions.md`.
- [ ] **Step 7: Commit** as `feat(app): team staff set lineups and the scorer starts a scheduled game`.

### Task 10: Phase 2 carry-over cleanup (batched small fixes)

Small, independent fixes, reviewed as one unit.

**Files:** as listed per item, plus their tests and `docs/handbook/architecture.md` where the behaviour is described.

- [ ] **Step 1: Fix each item with a test that fails first:**
  1. **`NoAccess` consolidation.** Merge `src/components/league/settings-ui.tsx`'s `NoAccess` into `src/components/role-ui.tsx`'s version, which already takes `backLabel` and `fallbackHref`, and update the callers.
  2. **Unused predicate.** `isViewerOnly` is still unused, so either use it (the `ViewOnlyBadge` decision on the games list header for viewers) or remove it with its tests. Choose using it, and add a badge test.
  3. **Invite scope matching** (`settings/invites.tsx` ~193): match scopes by `{ kind, teamId }`, not by label. Test two teams with the same name.
  4. **Copying an invite:** wrap the clipboard call. On failure show "Couldn't copy. Long-press the code to select it." Test.
  5. **Members screen:** stable chip order (commissioner, league admin, manager, team admin, viewer), and scroll errors into view or show them at the top. Test the chip order.
  6. **Invites form:** use `KeyboardAvoidingView` on iOS. Check the SDK 57 docs for the recommended pattern.
  7. **Profile load failure:** show `ListError` with Retry. Test.
  8. **`validateEmail`:** a minimal shape check (one `@`, a dot in the domain, no spaces). Test.
  9. **`parseMemberships`:** drop entries without a string `id` or `name`, map unknown roles to null or drop the team, and narrow the docstring. Test.
  10. **Leaving or being removed from the active league:** navigate to the new active league's Settings root and clear the old league's cache. Test with `league-nav` or `league-context`.
  11. **The `act()` warning in `game-api.test.ts`:** fix it so the suite output is clean.
- [ ] **Step 2: Run the tests.** Run `npx tsc --noEmit`, `npm run lint` and `npm test`. The output must have no warnings.
- [ ] **Step 3: Update the handbook.**
  - `testing.md`: remove the known `act()` warning note.
  - `permissions.md`: `isViewerOnly` is now used.
- [ ] **Step 4: Commit** as `fix(app): Phase 2 carry-over cleanup`.

---

## Out of scope (stays in later phases)

- **Phase 4:**
  - enforcing rules during play (pitch counts, rest days, mercy and regulation auto-end);
  - baserunning events;
  - the hit-location coordinate convention;
  - fielding credits;
  - walk, foul-tip and re-entry controls;
  - moving the `_` helpers.
- **Phase 5:** standings, season stats and the live view.
- **Not planned:** native date and time pickers.
