# MLLB build handoff

Updated: 2026-11-12. **Read this first when resuming the build.**

This page covers status, process and next actions. **How the system works** lives in the handbook, `docs/handbook/`, which starts at its README. Read the handbook's `data-model.md`, `permissions.md` and `architecture.md` before you change code.

## 0a. Web pilot hosting: current status

**Branch `feat/web-pilot-hosting`.** Spec `docs/superpowers/specs/2026-11-12-web-pilot-hosting-design.md`, decisions D-123 to D-132, runbook `docs/handbook/production.md`.

**Built (Tasks 1 to 8):** the sign-up confirmation link flow (`/confirm-email`, resend; D-123), Cloudflare Worker static-assets config (`wrangler.jsonc`, `npm run build:web`), the manual `Deploy` workflow with its guard, the nightly encrypted `Backup` workflow, `scripts/restore-backup.sh`, the keep-alive Worker (`workers/keep-alive`), and the production runbook.

**Not done, and only the product owner can do it:** every step in the runbook (Supabase project, GitHub and Cloudflare secrets, first deploy, Auth settings, keep-alive deploy, domain, Resend, restore drill). Claude never handles the keys. The sign-up confirmation round trip and the deep-link refresh are unchecked in the Testing page's manual checks.

**Next:** review of the branch, then the product owner's call on merging to `main` and working through the runbook.

## 0. Simple leagues (v2): current status

**Branch `v2/simple-leagues`** (off `main`, not merged; the user decides when). Spec `docs/superpowers/specs/2026-11-04-simple-leagues-design.md`, plan `docs/superpowers/plans/2026-11-04-simple-leagues.md`, decisions D-86 to D-104. Everything below that mentions organizations, commissioners, league admins, team managers, team admins, transfers, billing or a scorer team describes **v1**. v1 lives on branch `v1/full-organizations` (pushed to `origin`); the Phase 8 history in §3 is that v1 work.

**Done on this branch**
- Roles: owner, scorer, viewer per league, nothing above a league and no team roles; a permanent original owner (`leagues.created_by`); invites at the same level or below (`20261104000100`, `20261104000200`; D-86, D-87).
- Name-only teams, placeholder players, ad-hoc games for scorers, scoring against name-only sides (`20261104000300`, `20261104000400`; D-88 to D-91).
- The light roster: scorers name and add a name-only side's batters, quick picks from earlier games (`20261104000500`; D-92 to D-95).
- Placeholder-aware stats and guards (`20261104000600`; D-96, D-97); `scorer_team_id` nullable and ignored (`20261104000700`; D-91, D-102).
- The v2 seed (two leagues, six personas, `39_seed_shape_test.sql`) and pgTAP suites `41` to `47`.
- App: the permission mirror, league context, onboarding, Settings (including "My team"), Members, Invites, the ad-hoc new-game flow, name-only opponents on the game overview, team pages, and Home for the default team (D-98 to D-104).
- Handbook swept for v2 (Task 12): overview glossary, testing seed logins and manual checks, permissions, architecture, data model.

**Seed logins (v2, password `devtest123`, all `@example.test`)**
- `super@`: super admin.
- `owner@`: original owner of Riverside Rec 10U (the Riverside Rockets and four name-only opponents; two finals, two scheduled games).
- `owner2@`: second owner of Riverside.
- `scorer@`: scorer in Riverside, my team Rockets.
- `viewer@`: viewer in Riverside, my team Rockets.
- `solo@`: original owner of Hawks Spring 2026 and a viewer in Riverside.
- `dev-test1@`, `dev-test2@`, `dev-test3@`: no league (onboarding).

**Deferred (not built in v2)**
- Deleting or restoring a league has no UI, and soft-deleted leagues and teams still grant access (the `private.*` helpers and stats views ignore `deleted_at`); fix both together.
- Organizations, billing, team roles, transfers and the scorer team: dropped on purpose (D-86, D-91). Re-adding any means starting from `v1/full-organizations`.
- App copy and predicate names still say "league staff" and `canManageLeague` in places; they mean owner.
- Manual checks on a real device or browser (the checklist in `docs/handbook/testing.md`) are still open, including the v2 Settings, Members, Invites and ad-hoc flows.
- The Phase 3 to 7 carry-overs in §5 still stand unless noted there.

**Next:** the whole-branch review of v2, then the user's call on merging `v2/simple-leagues` into `main`.

## 1. Intent of the app (v1 wording; v2 trims the personas)

"MLLB" (Major Little League Baseball) is an Expo (SDK 57, expo-router) and Supabase app that digitizes the paper baseball scorebook for a whole league. It covers:
- rosters and schedules;
- pitch-by-pitch scoring, including pitch location;
- player and team stats;
- league-configurable rules: regulation innings, a mercy rule, and pitch-count and rest rules.

The user asked Claude to **own the design and build end to end, using best judgment**, without pausing between tasks. Claude records the decisions it makes on the user's behalf as rulings and reports them.

**Personas (v1):** super admin, commissioner, league admin, team manager, team admin (scorer), and viewer. In v2 they are super admin, owner, scorer and viewer (see §0). The matrix and its refinements are in `docs/handbook/permissions.md`.

**User decisions and preferences:**
- Dev and local data may be reset freely.
- People join by invite code.
- Billing is a permission area only; there is no Stripe.
- Extras in scope: viewers, baserunning events, standings and season stats, and pitch-rule enforcement.
- **Get it right the first time over quick patches.** For example, the user chose PKCE for password reset (decision D-20 in `docs/handbook/decisions.md`).
- **Keep the handbook current as code is written.** It will move to a wiki or Confluence later. This is binding through `AGENTS.md`.
- The default branch is `main` (renamed from `master` on 2026-10-27). Merging into `main` is the user's call.

**Key docs:**
- **Spec**, the binding roadmap for Phases 1–6: `docs/superpowers/specs/2026-10-23-mllb-platform-design.md`
- **Plans:**
  - `docs/superpowers/plans/2026-10-23-phase1-league-tenancy.md`
  - `docs/superpowers/plans/2026-10-23-phase2-league-app.md`
  - `docs/superpowers/plans/2026-10-24-phase3-league-ops.md` (done)
- **Handbook:** `docs/handbook/`, covering overview and glossary, architecture, tech stack, decision log (D-1…D-43), data model, permissions and testing.

## 2. How the work is run

- **Process:** the superpowers `subagent-driven-development` skill. Each task runs the same loop:
  1. Dispatch an implementer subagent with a brief file. It writes a report file.
  2. Dispatch a task reviewer that checks spec and quality.
  3. Run fix rounds. Each resumes the same implementer with `SendMessage`, then gets a scoped re-review, usually by the same reviewer, also resumed.
  4. At the end of the phase, run one whole-branch final review on the most capable model, followed by ONE fix wave and one scoped re-review.

  Use opus for the DB, security and design-heavy tasks and reviews, and sonnet for mechanical tasks and small re-reviews. Always set the model, and effort, explicitly. The user wants tokens spent with judgement: resume mid-task agents, and don't add fix rounds for minors.
- **Each phase gets a gitignored workspace** at `.superpowers/sdd/<plan-name>/` (`sdd-workspace PLAN`): a ledger `progress.md` (**trust it plus `git log` over memory**), `globals.md`, standing `implementer-instructions.md` / `reviewer-instructions.md`, briefs, reports and diff packages. Phase 3's was deleted after completion.
- **Lessons for the standing instructions:**
  - Implementers must never `git stash`, reset or touch files they didn't change.
  - No `String.replace` replacement strings on Markdown: one corrupted a handbook page.
  - The DB must enforce every value the app validates. Brief this up front.
- **Scripts** live in `C:/Users/eldri/.claude/plugins/cache/claude-plugins-official/superpowers/7.0.0/skills/subagent-driven-development/scripts/`:
  - `task-brief PLAN N`
  - `review-package PLAN BASE HEAD`, which prints the diff path
  - `sdd-workspace PLAN`
- **Handbook rule.** Every task updates the `docs/handbook/` pages it affects, in the same commit. `src/lib/__tests__/handbook.test.ts` fails if a migration, public function or public view is undocumented. Reviewers treat a missing or wrong handbook update as Important. Rulings that settle a design question also become `decisions.md` entries; the next number is D-67.
- **Branches.** The remote `origin` is the private GitHub repo `yung-mitch/baseball-tracker-app` (`main` pushed 2026-10-27). `gh` is not installed, so open PRs in the browser. Phases still live on local branches and merge locally.
  - `main` (was `master`) holds Phases 1–5 plus the handbook.
  - Phase 3 (`feat/league-ops`, merge `ddb6fc9`), Phase 4 (`feat/scoring-depth`, merge `bd73d51`) and Phase 5 (`feat/stats-viewers`) were merged into `master` and their branches deleted.
  - The old branches `feat/db-schema`, `feat/frontend-scoring` and `feat/league-tenancy` are fully merged and still exist.
- **Local stack:** start Docker Desktop, then `npx supabase start`.
  - `supabase/config.toml` changes take effect only after `npx supabase stop && npx supabase start`.
  - DB checks: `npx supabase db reset`, `npx supabase test db`.
  - App checks: `npx tsc --noEmit`, `npm run lint`, `npm test`.
  - Full details are in `docs/handbook/testing.md`.
- **CI.** `.github/workflows/ci.yml` runs the `app`, `db`, `types` and `web` jobs on pushes to `main` and `feat/**` and on pull requests to `main` (D-69; see "CI" in `testing.md`). **For the user, in GitHub (Settings, Branches, rule for `main`):** require status checks to pass before merging, and select `app`, `db`, `types` and `web`.
- **Seed logins (v1 seed, replaced in v2; the v2 logins are in §0 and `docs/handbook/data-model.md`, "Seed data")** use password `devtest123`, all `@example.test`:
  - `super@` (super admin);
  - Springfield Little League: `commish@` (owner; also Majors commissioner), `orgadmin@` (admin), `orgviewer@` (viewer);
  - Springfield Majors: `leagueadmin@`, `viewer@`; `manager.<team>@` and `scorer.<team>@` for tigers, hawks, bears, sharks and eagles;
  - Springfield Minors: `minors.commish@` (commissioner);
  - `mixed@`: owner of Ogdenville LL, viewer in Shelbyville Majors, commissioner of Springfield Minors (G5);
  - `dev-test1@`: owner of Shelbyville Little League, also a Springfield Majors commissioner;
  - `dev-test2@` and `dev-test3@` (no league).
- **Not committed:** `.env.development` and the `.env.example` edit hold only the local demo anon key. The user may commit them. Never read `.env*` in subagents.
- **Usage limits.** Agents can stop on the session limit. When one does, check `git log`: work is often already committed. Then resume that same agent with `SendMessage`.

## 3. Completed

### Phase 1: tenancy and roles (DB). Merged to `master`.
Leagues, memberships, invites, per-role RLS with `private.*` helpers, membership RPCs and hardening. Details are in the handbook.

### Phase 2: accounts, league context and membership UI. Merged to `master` on 2026-10-24 (`9397d63..306487a`).
- sign-up and PKCE password reset;
- onboarding (create a league or join with a code);
- `LeagueProvider` and `usePermissions`;
- the Settings stack (profile, league switcher, members, invites, account);
- role-gated screens with a "View only" mode;
- a final-review fix wave covering foreground refresh, cross-league checks and the tab reset on league switch.

Verification on `master`: Jest 829, pgTAP 1053, `tsc` and lint clean.

### Handbook. On `master` (`ec94874`).
- Eight pages in `docs/handbook/`, plus the drift test, plus the `AGENTS.md` rule.
- Reviewed for accuracy against the code, with 21 corrections applied.

### Phase 3: league operations. Merged to `master` on 2026-10-26 (`155863b..d1b3433`, merge `ddb6fc9`).
- League settings (name, time zone) and seasons (current, archive); rules editor; team details, colours, coaching staff, badges; player directory and per-season rosters; transfers; schedule (create, edit, postpone, cancel, forfeit, restore, reopen; DST-correct league-local times; "Live now"; season picker); team-staff lineups and scorer start; Phase 2 cleanup.
- Migrations `20261025000100`–`000900`. The DB enforces every value the app validates (league name/zone, ruleset, team, staff, player, roster, venue). Lineups must hold players active on that team in the game's season and in only one lineup; archived seasons are read-only for games; reopen undoes `game_end`; team changes are refused while lineups exist.
- **User decisions (2026-10-26):** the ruleset snapshot is refreshed when a game starts (D-26); each team edits only its own pre-game lineup, plus league staff (D-43).
- Decisions D-25 to D-43. Final whole-branch review: ready to merge.
- **Verification at `d1b3433`:** see §4.

**Phase 3 rulings** (made on the user's behalf; cost if wrong in brackets):
- League name 1–100 characters (not 60), matching the create form. [none]
- League zone must exactly match `pg_timezone_names`; the app accepts Intl aliases and checks only a changed zone. [an Intl-unresolvable but valid zone shows a friendly refusal]
- Rest ladder kept in stored order, highest pitches first (D-31). [none]
- A league with no ruleset gets one created on first save; two writes, not atomic (D-31). [orphan ruleset on a failed second write]
- Mercy run difference capped at 1–99. [a league wanting 100+ can't]
- Team admins are read-only for team details; edits are by the manager and league staff. [none]
- Transfer shows only for an active entry in a non-archived season. [none]
- Transfer errors are matched by message text, pinned by pgTAP (D-36). [a reworded RPC fails a DB test]
- Staff may reopen a final game; reopen undoes the stale `game_end`. Suspend/resume are not on the schedule screen. [none]
- A game's teams can't change while lineups exist; clear lineups first (allowed while scheduled or postponed). [extra step for staff]
- Games list: "Live now" pinned, opens at today, defaults to the current season. [none]
- Substitution candidates are the team's active roster in the game's season, minus the other team's players. [none]
- Forfeit only from `scheduled`; forfeiting a started game is Phase 4 tooling (D-27). [a walk-off forfeit needs a workaround]
- Migrations edited in place before merge (no remote, D-23). [none while local-only]
- Model and effort chosen per role to save tokens. [a cheaper reviewer could miss something; the final opus review was the backstop]

### Phase 4: scoring depth. Merged to `master` on 2026-10-27 (`ef5d063..39048f8`, merge `bd73d51`).
- Migrations `20261026000100`–`000600`. Plan `docs/superpowers/plans/2026-10-26-phase4-scoring-depth.md`. Decisions D-44 to D-56.
- Shipped:
  - **Two-device scoring:** a state-version guard; a stale write gets `40001` and writes nothing.
  - **Baserunning:** runner events (SB, CS, WP, PB, pickoff, balk, DI, advance on error) with undo; sac fly; unearned PB and error runs.
  - **Pitch rules:** a pitch limit with a forced change; rest days with a staff override and reason; pitches credited to whoever threw them.
  - **Game end:** a regulation or mercy suggestion, asked once, then a banner; forfeiting a started game.
  - **Scoring UI:** a runner sheet, foul tip, re-entry, and SB/CS/WP/BK notes in the box score.
- **Verification at `39048f8`:**
  - pgTAP: 31 files, 2208 tests.
  - Jest: 76 suites, 1802 tests (run with `--maxWorkers=2`; see §6).
  - tsc and lint: clean.

**Phase 4 rulings** (cost if wrong in brackets):
- **Rest:** full calendar days; eligible on the game date + rest + 1 (league-local date). [one day stricter than leagues that count differently]
- **Same-day block:** only when the game's rules include pitch limits, and only for a pitcher who threw at least one pitch. [none]
- **Pitch limit:** covers a pitcher's whole game. The warning starts 10 pitches before the limit; at the limit he finishes the batter, then a change is forced. [leagues counting per outing differ]
- **Game end:** the server only suggests it. Mercy is checked before regulation, and a top half is judged on the prior inning's score (D-52). A walk-off scored mid at-bat can be ended. [none]
- **Rest override:** league staff only, with a reason of 1–200 characters. [team staff can't override]
- **Runner events:** one kind per event, so a double steal with an out is entered as two events. The steal-of-home suggestion is used only when no other runner can steal. [an extra tap on mixed plays]
- **Forfeit:** a forfeited started game keeps its plays; how stats treat it is Phase 5 (D-53). [stats rules pending]
- **Pitching lines:** `bf`, `h`, `bb` and `k` follow the at-bat's pitcher after a mid-at-bat change (rule 9.16(h) is not applied). Pitch counts follow the pitch (D-56). [box-score purists]
- **Deferred:** no pitch-less walk button (D-54); fielding credits and deep event editing (D-55); the `_` helpers stay in `public` (D-46).
- **Models:** sonnet ran the app tasks and most reviews; opus ran the DB tasks and the final review. [a subtle app bug could slip; the final review was the backstop]

### Phase 5: stats and viewers. Merged to `master` on 2026-10-27 (`2bd7534..5d101f7`).
- Migrations `20261027000100`–`000400`. Plan `docs/superpowers/plans/2026-10-27-phase5-stats-viewers.md`. Decisions D-57 to D-66.
- Shipped:
  - **Fielding credits:** `p_fielding` on `record_ball_in_play` and `record_runner_event`; "Fielded by" / "Error by" pickers in the scoring UI (D-57).
  - **Stats views:** `v_game_totals`, `v_standings`, `v_team_season_stats`, `v_game_player_team`, season and career batting, pitching and fielding, game logs, `v_pitcher_eligibility`, `v_play_by_play`. Only final and forfeited games count; a forfeit is W/L without runs (D-58). 9.16(h) walks after a mid-at-bat change (D-61).
  - **App:** Stats tab (standings, leaders), team and player pages with game logs, pitcher availability board, live game view (Realtime on `game_events`, play-by-play), Home tab first (D-65). Pull-to-refresh on Home and every Stats screen.
  - **Seed:** a second final, a started-then-forfeited game and a game in progress.
- **Verification at `5d101f7`:** pgTAP 35 files, 2403 tests; Jest 89 suites, 1938 tests; tsc and lint clean. Realtime smoke test (node, local stack): a viewer receives the pitch INSERT and the undo UPDATE; a user of another league receives nothing.

**Phase 5 rulings** (cost if wrong in brackets):
- Strikeout putouts are not credited to the catcher; a double play credits only the last fielder's putout (D-57). [catchers' PO low; DP putouts undercounted]
- Forfeited games: their plays count in player stats; runs stay out of RS/RA (D-58). [MLB voids stats of a pre-regulation forfeit]
- Qualification: 2 PA and half an inning per team game (D-60). [leaders list may be longer or shorter than a league expects]
- 9.16(h) applied to walks only; a two-strike strikeout after a change goes to the reliever (D-61). [box-score purists]
- Season lines per team stint; no pitcher W/L/SV (D-62). [a transferred player's season is split]
- Stats season picker open to every member; the pitcher board shows the current season only. [none]
- Baserunning play-by-play text is generic ("Stolen base"), as the view carries no runner or base. [less descriptive feed]
- During play only game totals refresh per write; standings and stats refresh on game end, status moves and pull-to-refresh (D-64, D-65). [standings lag while a game is live, by design]
- Suspend, forfeit and postpone write no game event, so a live view shows them only on refetch (D-64). [a viewer may see a stale status until pull-to-refresh]
- **Models:** opus ran the DB tasks, the DB reviews of Tasks 1 and 3 and the final review; sonnet ran the app tasks and the other reviews. [the final review was the backstop]
### Phase 6: polish and CI. Merged to `main` on 2026-10-28 (`9d99f10..6ae7fec`, merge `9edc066`).
- Plan `docs/superpowers/plans/2026-10-27-phase6-polish-ci.md`. Migrations `20261028000100`–`000300`. Decisions D-67 to D-71.
- Shipped: Back on every non-root screen with a parent fallback for cold loads (D-67, `src/lib/nav.ts`); the in-play field with an "over the fence" band (D-68); a web-only bottom tab bar (`(tabs)/_layout.web.tsx`, D-70); the pinned line score and box-score scroll cues; 10 unused dependencies removed; the Phase 4–5 test gaps closed; Home "Needs attention" for staff and suspended games under Live (D-71); GitHub Actions CI with `app`, `db`, `types` and `web` jobs (D-69); a new README; web manual checks; `get_game_state` fixed for games that have not started.
- Verification at `6ae7fec`: Jest 93 suites / 2023 tests, tsc and lint clean; pgTAP 36 files pass. **The first GitHub CI run has not been read**: the browser pane is not signed in to GitHub (private repo). Read it before merging.
- Rulings: the reported "Stats → team → player → Back" bug did not reproduce in Jest or on the web; the real bug was the no-history case (fixed). The line score pins team names and R. Back is always labelled "Back". `expo-constants` and `expo-system-ui` stay (peers). Parked: a dev-only duplicate-key warning on the pitch screen after a reopen; README `.env.development` note; no cancelled-game DB test.
- Needs the user: sign in to GitHub in the browser pane (or check Actions yourself); then turn on branch protection for `main` requiring `app`, `db`, `types` and `web`.
### Phase 7: personal Home and search. Merged to `main` on 2026-10-28 (`e569f82..4b51c04`, merge `b0c7a27`).
- Plan `docs/superpowers/plans/2026-10-28-phase7-team-home-search.md`. No migrations. Decisions D-72 (Home leads with your team) and D-73 (search in the app).
- Shipped: My team on Home (record, live or next game, upcoming, recent results with W/L, team leaders, pitcher link; chip picker for several teams, remembered per device and checked against the league); player and team search on Stats (accent- and order-insensitive prefix matching, 2+ characters, 25 results).
- Verification at `4b51c04`: Jest 97 suites / 2085 tests, tsc and lint clean; browser checks at 375 px as `manager.tigers@` and `commish@`. CI not read (same GitHub sign-in blocker as Phase 6).
- Rulings: a suspended game counts as live; no "next" while live; the season picker stays above search results. Parked: act() warnings in Home tests (harmless).
### Phase 8 (v1, branch `v1/full-organizations`): organizations, role ladder, cascading invites. Tasks 1 to 7 done on `feat/organizations` (2026-11-02), never merged to `main`; superseded by v2 (§0).
- Plan `docs/superpowers/plans/2026-10-28-phase8-organizations.md`. Migrations `20261028000400` to `20261028000700`. Decisions D-74 to D-80.
- Shipped: organizations above leagues (owner, admin, viewer; effective league role); organization RPCs; invites by the ladder with caps and the team viewer-invite switch; the seed rebuilt as a fixed scripted season (three organizations, `mixed@`, `orgadmin@`, `orgviewer@`, `minors.commish@`); the organization-plus-league context; the league switcher on Home, Games and Stats; organization switching in Settings and the empty-organization state; the Organization screens (leagues, members, invites, owner-only billing), onboarding that creates an organization, the "Viewers can invite viewers" switch, and league invites by the ladder.
- Found in the browser check and fixed: Stats spun forever for every user, because each read policy row called `is_league_member` (through the organization fold, ~0.4 ms) and `v_season_pitching` took 40 s. D-80 makes the read policies set-based (`20261028000700`); pgTAP 40 proves the same rows are readable.
- Verification at `140ccf3`: pgTAP 41 files / 3180 tests, Jest 102 suites / 2446 tests, tsc and lint clean. Browser at 375 px: `mixed@` (Ogdenville owner, Shelbyville view-only, Springfield shows only Minors), `commish@` (switcher, Organization, Billing, Standings and Leaders, the nearly finished game ended by a walk-off home run), `orgadmin@` (no Billing; invites offer Admin and Viewer only), `orgviewer@` (view only, read-only members). CI not read.
- Rulings: joining a league in another organization lands on the joined league; organization invites live only on the Organization screen; the browser pane suppresses `window.confirm`, so ending a game there needs `confirm` stubbed (an app limitation of the pane, not of the app). Not done: plan step 8's whole-branch review with rolled-back probes for every persona.
## 4. Running right now: the exact next action (written for v1; see §0 for v2)

**Phases 1 to 7 are merged into `main` (2026-10-28).** Verified on merged `main`: pgTAP 36 files / 2465 tests, Jest 97 suites / 2085 tests, tsc and lint clean. The GitHub Actions runs have still not been read (the browser pane needs a GitHub sign-in). **Phase 8 Tasks 1 to 7 are done on `feat/organizations`** (see §3). **Next:** plan step 8, the whole-branch review with rolled-back probes for every persona (including `mixed@`), then merge to `main`. Decisions continue at D-81.

Verification: `npx tsc --noEmit`, `npm run lint`, `npx jest --maxWorkers=2`, `npx supabase db reset && npx supabase test db`, and the GitHub Actions run.

## 5. Still to do

### Carry-overs into Phase 6
- **Minor findings deferred in Phase 5** (the build workspace is deleted, so they are listed in full):
  - Task 1: no test resolves position 1 after a pitching change or its undo.
  - Task 2: no anon-denied test on the new views; no streak test across a forfeit.
  - Task 3: D-61 says "only the last change is considered" (the code charges the last pitcher who threw a pitch); a `limit 1` without `order by` in `20261027000300`.
  - Task 5: `architecture.md` slightly overclaims the scoring error mapping.
  - Task 6: no direct tests for `stats-api.ts`; the 60-second player-name cache can show "Unknown player" for a just-added player.
  - Task 7: no test that the status filter reaches the game-log query; the pitcher board's team filter is read from the link only once.
  - Task 9: postponed games dated today or earlier, and past scheduled games never started, appear in no Home section; finals are grouped by scheduled date; create/join league still land on Games.
  - Final review: a suspended game disappears from Home; the pitcher board lags during play until refreshed.
- **Phase 4 minors still open** (test gaps): `LIN` tests lack super admin and league admin; no team admin `start_game` test; no pgTAP undo of a run-scoring runner event or third out on the bases with no at-bat; `substitute` RLS lacks viewer, other-league and super-admin cases; no super-admin forfeit test for suspended or final games; no `40001` text test on Pitch or Substitutions; `isStaleStateError` matches by message equality; re-entry defaults to the replaced player's position; no test that "Runners…" stays enabled while a change is required; `28_pitch_rules_test.sql` cites old constant files.
- **Deferred features:** pitcher W/L/SV (D-62); deep event editing (D-55); a pitch-less walk button (D-54).

### Phases 6 to 8 (spec: `docs/superpowers/specs/2026-10-27-mllb-phases-6-8-design.md`)
- **Phase 6, polish and CI:** back navigation that always returns to the previous screen; the in-play field moved lower so a home run to center can be marked; a web layout pass; unused dependencies; test-gap cleanup; GitHub Actions CI; README rewrite.
- **Phase 7, personal Home and search:** Home built around the user's team (record, next game, upcoming, results, team leaders); player search on Stats. App only.
- **Phase 8, organizations:** an Organization layer above leagues (owner and admin roles), a role ladder with invites that cascade down it, and a league switcher grouped by organization.

### Not yet tried on a device or browser
- the PKCE reset email → app round trip, including cold start, Android re-delivery, Expo Go and the web build;
- the NativeTabs reset when switching league;
- the AppState refetch.

See the checklist in `docs/handbook/testing.md`.

## 6. Open notes
- **Jest, tsc and ESLint memory:** on this machine (about 1 GB free RAM with WSL and Docker running), a plain `npm test` can crash workers with a heap error. Use `npx jest --maxWorkers=2`, and `NODE_OPTIONS=--max-old-space-size=3072` for `tsc` and `npm run lint`, or free memory first. Under that load, a suite that crashes once passes when run alone.
- **PKCE limit:** only a device's most recent reset email works (D-20). If email confirmations are turned on, sign-up links will need a `?code=` handler.
- **Error codes:** a non-scorer calling a scoring RPC gets `P0002`, not `42501`; treat both as failure.
- **Soft-deleted leagues:** the helpers ignore them. Handle that before shipping "delete league".
- **`revoke_invite`:** staff can revoke invites they can't see. That's a nuisance, not an escalation.
- **`league_members` types:** the generated types are wrong about nullability. Use the corrected `LeagueMember` type.

- **Stuck spinner (UX branch):** the reported spinner that never clears on the way back to the overview was not reproduced, neither in Jest nor in a browser smoke test. The shipped change (D-113: `useGoToOverview`, the `isLoading` rule for `LoadingState`) is defensive, not a confirmed fix.

## 7. UX improvements (branch v2/ux-improvements)
Spec: `docs/superpowers/specs/2026-11-05-ux-improvements-design.md`. This branch added:
- lineup editor auto-advances to the next slot after a pick;
- an Appearance setting (light, dark, system);
- a filter sheet replacing inline filters;
- an overview navigation fix;
- the pitch screen stays on screen between batters;
- a results screen after End game, with Home;
- a date picker and 12-hour time entry;
- a season calendar on the Games tab;
- team default lineups (`team_default_lineups`, one-tap use; seeded for the Rockets).
