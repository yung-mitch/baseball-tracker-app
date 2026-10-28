# Phase 6 — Polish, bug fixes and CI: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Back always returns to the previous screen; a home run to center can be marked; the web build lays out cleanly; unused dependencies are gone; the deferred test gaps are closed; every push and pull request to `main` runs CI; the README describes this app.

**Architecture:** Mostly app-side. There is one comment-only migration for the hit-location coordinates. The new `.github/workflows/ci.yml` runs four parallel jobs: app, db, types and web.

**Tech Stack:** Expo SDK 57, expo-router (NativeTabs, Stack, `expo-router/testing-library`), React 19, React Query v5, supabase-js, Postgres 17 with pgTAP, GitHub Actions, Supabase CLI 2.122.0, Node 24.

**Spec:** `docs/superpowers/specs/2026-10-27-mllb-phases-6-8-design.md`, Phase 6 (sections 6.1 to 6.8) and rulings R1 to R10. The carry-overs are in `docs/HANDOFF.md` §5.

## Global Constraints

- **Expo SDK 57.** Read https://docs.expo.dev/versions/v57.0.0/ before using an Expo or expo-router API (`AGENTS.md`).
- **The database is the authority.** The app only hides or disables controls.
- **App conventions:**
  - UI primitives come from `src/components/ui.tsx`; colours and spacing from `useTheme()` and `src/constants/theme.ts`; imports use the `@/` alias.
  - Pure logic goes in `src/lib/*.ts` with tests in `src/lib/__tests__/`. Screen tests go in `src/components/__tests__/`.
- **No raw server text on any screen.** League-scoped query keys put the league id second.
- **New migrations** are named `2026102800NN00_<name>.sql`, starting at `20261028000100`.
- **Commands and memory on this machine:**
  - `npx jest --maxWorkers=2 <paths>`;
  - `NODE_OPTIONS=--max-old-space-size=3072` for `tsc` and lint;
  - `npx supabase db reset && npx supabase test db`.
- **Git hygiene:**
  - Never `git stash`, reset, checkout, or edit files you didn't change.
  - Never read or commit `.env*`.
  - No `String.replace` replacement strings on Markdown.
- **Commits:** conventional messages, each ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Handbook (binding):** each task updates the `docs/handbook/` pages it affects in the same commit; `src/lib/__tests__/handbook.test.ts` stays green. Decision numbers are pre-assigned: D-67 (back navigation), D-68 (field geometry), D-69 (CI).

## Review Focus

1. **Back from a screen reached two ways.** Stats → team → player → Back lands on the team; Stats → player → Back lands on Stats; Home → game → Back lands on Home. *Test: Task 1, `Navigation.test.tsx` "back returns to the opener".*
2. **Back with no history** (a web reload or deep link on `/stats/player/x`) shows a Back control that goes to the logical parent. *Test: Task 1 "deep link back goes to parent".*
3. **A home run to dead center** is markable and described as "over the fence". *Test: Task 2, `Field.test.tsx`.*
4. **Removing a dependency breaks the web bundle or a native peer.** Each removal is checked with `npx expo export --platform web`. *Task 4.*
5. **CI is green on its first run on GitHub**, not just locally. *Task 6, which runs it on a pushed branch.*

---

### Task 1: Back navigation (D-67)

**Files:**
- Create: `src/lib/nav.ts`, `src/lib/__tests__/nav.test.ts`, `src/components/BackButton.tsx`, `src/components/__tests__/Navigation.test.tsx`
- Modify: the stack layouts under `src/app/**/_layout.tsx` and the screens the audit finds; `docs/handbook/architecture.md`, `decisions.md`

**Interfaces:**
- `goBackOr(router, parent: Href): void`: calls `router.back()` when `router.canGoBack()`, else `router.replace(parent)`.
- `parentOf(pathname: string): Href`. The logical parent of a route:
  - `/stats/player/x` → `/stats`
  - `/stats/team/x` → `/stats`
  - `/stats/pitchers` → `/stats`
  - `/game/x/<sub>` → `/game/x`
  - `/game/x` → `/home`
  - `/rosters/...` → `/rosters`
  - `/settings/...` → `/settings`
  - otherwise `/home`
- `<BackButton />`: a header-left control using both of these, labelled "Back", 44 pt touch target.

- [ ] **Step 1: Reproduce and write failing tests.** Use `renderRouter` from `expo-router/testing-library` (see `TabsLeagueReset.test.tsx`) with the real layouts and mocked data hooks. Write:
  - "back returns to the opener" for Stats → team → player, Stats → player and Home → game;
  - "every non-root stack screen shows a back control" over each stack's screens;
  - "deep link back goes to parent".

  Record the cause of the reported bug in the report.
- [ ] **Step 2: Audit and fix.** Go through every `Stack` layout, every `router.replace`, `router.dismissTo` and `router.push`, and every custom header (`in-play.tsx`) against the D-67 rule in the spec (6.1).
  - Remove the fixed `headerBackTitle` values in `src/app/game/[id]/_layout.tsx`.
  - Where the root stack's `game/[id]` overview has no history, it shows `BackButton` via `headerLeft`.
  - `replace` stays only where a flow must not be returned to: auth and onboarding gates, after creating a league, and the end-game redirect. Leave a one-line comment at each saying why.
- [ ] **Step 3:** Unit tests for `parentOf` and `goBackOr`.
- [ ] **Step 4:** Run the touched tests, `tsc` and lint.
- [ ] **Step 5: Handbook.** The navigation section of `architecture.md`, and **D-67 · Back returns to the previous screen; with no history, to the logical parent**.
- [ ] **Step 6: Commit** `fix(app): back always returns to the previous screen`.

### Task 2: In-play field placement (D-68)

**Files:**
- Modify: `src/components/Field.tsx`, `src/components/__tests__/Field.test.tsx`, and any test asserting the old constants
- Create: `supabase/migrations/20261028000100_hit_location_comments.sql`. It is comment-only: it updates the `hit_locations.landing_x` and `landing_y` column comments to the new drawing.
- Modify: `docs/handbook/data-model.md` (migration history), `decisions.md`

**Interfaces:**
- `FIELD_VIEW = { width: 260, height: 222 }`; `HOME = { x: 130, y: 210 }`; `FENCE = 172`.
- Everything that today derives from `HOME` and `FENCE` keeps deriving from them.
- The "over the fence" band runs from y = 0 to the fence arc. Draw it lightly shaded and include it in the accessible label.
- `describeField` returns `Marked over the fence, <left|center|right> field` for fair taps beyond the fence radius.

- [ ] **Step 1: Failing tests:**
  - "top-center tap is over the fence, center field, and not clamped";
  - "tap just inside the fence top is outfield, center";
  - "foul and infield descriptions unchanged".
- [ ] **Step 2:** Implement, and update the coordinate comment in `src/lib/coords.ts` if it names positions.
- [ ] **Step 3:** Run the Field and InPlay tests, the handbook test, `tsc` and lint, then `npx supabase db reset && npx supabase test db`.
- [ ] **Step 4: Handbook. D-68 · The field drawing leaves room beyond the fence.** No data migration: there is no production data and no reader yet.
- [ ] **Step 5: Commit** `fix(app): room beyond the fence on the in-play field`.

### Task 3: Web layout pass

**Files:**
- Modify: whatever screens the sweep finds; `docs/handbook/testing.md` (new "Web layout checklist")

- [ ] **Step 1:** Start the stack and `npx expo start --web`. Sign in as `commish@example.test` and `viewer@example.test` (password `devtest123`).
  - Visit every route at 375, 768 and 1280 px width, in light and dark, using the browser pane (`mcp__Claude_Browser__*`; `resize_window` for widths, `colorScheme` for themes).
  - List each defect with route, width and what is wrong.
  - The spec names two known defects: the tab bar overlapping stack headers, and page-level horizontal scroll in the box score at 375 px.
- [ ] **Step 2:** Fix each defect. A table may scroll sideways inside itself; the page never does.
- [ ] **Step 3:** Add a render test where a fix is testable (for example the box score table wrapped in a horizontal `ScrollView`). Re-check each fixed route in the browser and screenshot it.
- [ ] **Step 4:** Run the touched tests, `tsc` and lint.
- [ ] **Step 5:** Commit `fix(app): web layout pass`. Stop the dev server and the browser preview when done.

### Task 4: Remove unused dependencies

**Files:**
- Modify: `package.json`, `package-lock.json`; `docs/handbook/tech-stack.md`

- [ ] **Step 1:** For each candidate group, uninstall it, then run `tsc`, lint, Jest and `npx expo export --platform web --output-dir <scratch dir>`. Restore anything that breaks or that `npx expo install --check` or a peer requires.
  - The groups: `expo-glass-effect expo-image expo-symbols expo-device @expo/ui`; `expo-font expo-web-browser expo-constants expo-system-ui`; `react-native-reanimated react-native-worklets react-native-gesture-handler`.
- [ ] **Step 2:** `tech-stack.md` lists what stayed only because a peer needs it.
- [ ] **Step 3:** Commit `chore: remove unused template dependencies`.

### Task 5: Test-gap cleanup

**Files:** test files across `supabase/tests/` and `src/**/__tests__/`, and the small source fixes named below.

Close these carry-overs from `docs/HANDOFF.md` §5. Fix real behaviour gaps; add tests where only a test is missing.
- **pgTAP:**
  - the `LIN` super admin and league admin cases;
  - a team admin calling `start_game`;
  - undo of a run-scoring runner event;
  - a third out on the bases with no at-bat;
  - `substitute` and direct-insert RLS for a viewer, another league and a super admin;
  - a super-admin forfeit of a suspended or final game;
  - an anon-denied test on the Phase 5 views;
  - a streak across a forfeit;
  - position 1 after a pitching change and its undo.
- **Jest:**
  - the `40001` text on Pitch and Substitutions;
  - "Runners…" staying enabled while a pitching change is required;
  - `stats-api.ts` keys and the name join;
  - the game-log status filter.
- **Behaviour:**
  - Home shows a past scheduled game that never started, and a postponed game dated today or earlier, in a "Needs attention" section. It is visible to league staff only; others don't see those games.
  - Home doesn't drop a suspended game; it shows under Today or Live as "Suspended".
- **Text:**
  - D-61's wording becomes "charges the last pitcher who threw a pitch";
  - add an `order by` to the `limit 1` in `20261027000300` (a new migration `20261028000200_season_stats_order.sql` that recreates the affected function or view; don't edit the old migration);
  - the stale constant-file citation in `28_pitch_rules_test.sql`;
  - the `architecture.md` scoring-error wording.

- [ ] **Step 1:** Write each test. Note which ones fail before any fix.
- [ ] **Step 2:** Make the behaviour fixes.
- [ ] **Step 3:** Run the DB suite, full Jest, `tsc` and lint.
- [ ] **Step 4:** Update the handbook (data-model migration history, testing).
- [ ] **Step 5:** Commit `test: close Phase 4 and 5 test gaps` (and `fix(app): …` for the behaviour fixes if they are separate).

### Task 6: GitHub Actions CI (D-69)

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `docs/handbook/testing.md`, `decisions.md`, `docs/HANDOFF.md` §2

**The workflow:**
- Name `CI`.
- Triggers: `pull_request` to `main`, `push` to `main`, and `push` to `feat/**` (so a branch can be checked before it is merged).
- `concurrency: ci-${{ github.ref }}`, `cancel-in-progress: true`.
- Every job is `runs-on: ubuntu-latest`, uses `actions/checkout@v4` and `actions/setup-node@v4` (`node-version: 24`, `cache: npm`), then `npm ci`.

**The jobs:**
- **`app`:** `npx tsc --noEmit`, `npm run lint`, `npx jest --maxWorkers=2 --ci`.
- **`db`:**
  1. `supabase/setup-cli@v1` with `version: 2.122.0`;
  2. `supabase start -x studio,imgproxy,inbucket,edge-runtime,logflare,vector,supavisor,storage-api,realtime` (check the exclusion names against CLI 2.122; keep `realtime` running if any test needs the publication);
  3. `supabase db reset`;
  4. `supabase test db`.
- **`types`:** start the DB the same way, run `supabase gen types typescript --local > /tmp/types.ts`, then `diff -u src/lib/database.types.ts /tmp/types.ts`. Normalise line endings first.
- **`web`:** `npx expo export --platform web --output-dir dist-ci`. The env is set to the public local demo values: `EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`, plus `EXPO_PUBLIC_SUPABASE_ANON_KEY` set to the local demo anon key from `supabase status`. That key is public and the same in every local stack, so write it in the workflow with a comment saying so.

**Steps:**
- [ ] **Step 1:** Write the workflow. Check it locally with `npx --yes action-validator .github/workflows/ci.yml` (or `actionlint` if available).
- [ ] **Step 2:** Commit on the phase branch and push the branch to `origin` (`git push -u origin <branch>`). The controller authorises this push. Read the run's result through the GitHub web UI in the browser pane, or the public Actions API with the user's existing git credential. Never put a token in a URL or a file.
- [ ] **Step 3:** Fix failures until all four jobs are green, committing each fix. If something can only be fixed by a GitHub setting, report it.
- [ ] **Step 4: Handbook.**
  - `testing.md`: "CI" section: the jobs, how to read a failure, and the line-endings note for `types`.
  - **D-69 · CI runs app, db, types and web jobs on every push to main and to feature branches.**
  - In the handoff, name the branch-protection settings the user should turn on: require the `app`, `db`, `types` and `web` checks on `main`.
- [ ] **Step 5: Commit** `ci: GitHub Actions for app, db, types and web`.

### Task 7: README rewrite

**Files:** `README.md`; `docs/handbook/README.md` ("Keeping it current" gains a CI row)

The README sections:
- what MLLB is (2 or 3 sentences);
- requirements (Node 24, Docker Desktop, the Supabase CLI via `npx`);
- run locally (`npx supabase start`, `npx supabase db reset`, `npm start`; the web, iOS and Android notes from `.env.development`'s comments, without values);
- the seed logins (from HANDOFF §2);
- tests (the four commands and the memory flags);
- CI;
- project layout (the main folders, one line each);
- docs (link to `docs/handbook/README.md`).

No secrets and no `.env` contents.

- [ ] **Step 1:** Write it, and check every command it names against `package.json` and the handbook.
- [ ] **Step 2:** Commit `docs: README for MLLB`.

### Task 8: Web manual checks

- [ ] **Step 1:** In the browser pane, run the web items of `docs/handbook/testing.md` "Manual checks still needed":
  - the password-reset round trip on the web (Mailpit at http://127.0.0.1:54324);
  - the schedule across time zones on the web;
  - status actions on the web;
  - the Phase 5 seed screens: standings, leaders, team and player pages, the pitcher board, the live view updating from a second session, and Home.
- [ ] **Step 2:** Tick what passed in `testing.md` with the date, and add "web only" where the device check is still open. File each failure as a fix in this task if it is small, or as a finding for the final review.
- [ ] **Step 3:** Commit `docs: web manual checks`.

---

## Verification (end of phase)

1. The CI run on the branch's final commit is green, with all four jobs.
2. Locally: the DB suite, full Jest, `tsc` and lint all pass.
3. The web build works in the browser at 375 px: Back on each stack, the field's home-run band and the box score.
