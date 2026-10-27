# MLLB build handoff

Updated: 2026-10-27. **Read this first when resuming the build.**

This page covers status, process and next actions. **How the system works** lives in the handbook, `docs/handbook/`, which starts at its README. Read the handbook's `data-model.md`, `permissions.md` and `architecture.md` before you change code.

## 1. Intent of the app

"MLLB" (Major Little League Baseball) is an Expo (SDK 57, expo-router) and Supabase app that digitizes the paper baseball scorebook for a whole league. It covers:
- rosters and schedules;
- pitch-by-pitch scoring, including pitch location;
- player and team stats;
- league-configurable rules: regulation innings, a mercy rule, and pitch-count and rest rules.

The user asked Claude to **own the design and build end to end, using best judgment**, without pausing between tasks. Claude records the decisions it makes on the user's behalf as rulings and reports them.

**Personas:** super admin, commissioner, league admin, team manager, team admin (scorer), and viewer. The matrix and its refinements are in `docs/handbook/permissions.md`.

**User decisions and preferences:**
- Dev and local data may be reset freely.
- People join by invite code.
- Billing is a permission area only; there is no Stripe.
- Extras in scope: viewers, baserunning events, standings and season stats, and pitch-rule enforcement.
- **Get it right the first time over quick patches.** For example, the user chose PKCE for password reset (decision D-20 in `docs/handbook/decisions.md`).
- **Keep the handbook current as code is written.** It will move to a wiki or Confluence later. This is binding through `AGENTS.md`.
- The user says "main"; the branch is called `master`. Merging into `master` is the user's call.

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
- **Handbook rule.** Every task updates the `docs/handbook/` pages it affects, in the same commit. `src/lib/__tests__/handbook.test.ts` fails if a migration, public function or public view is undocumented. Reviewers treat a missing or wrong handbook update as Important. Rulings that settle a design question also become `decisions.md` entries; the next number is D-44.
- **Branches.** There is no git remote and no `gh`, so phases live on local branches and no PRs are possible.
  - `master` holds Phases 1–3 plus the handbook (merge `ddb6fc9`).
  - Phase 3 (`feat/league-ops`) was merged into `master` on 2026-10-26 and the branch deleted.
  - The old branches `feat/db-schema`, `feat/frontend-scoring` and `feat/league-tenancy` are fully merged and still exist.
- **Local stack:** start Docker Desktop, then `npx supabase start`.
  - `supabase/config.toml` changes take effect only after `npx supabase stop && npx supabase start`.
  - DB checks: `npx supabase db reset`, `npx supabase test db`.
  - App checks: `npx tsc --noEmit`, `npm run lint`, `npm test`.
  - Full details are in `docs/handbook/testing.md`.
- **Seed logins** use password `devtest123`, all `@example.test`:
  - `super@`, `commish@`, `leagueadmin@`, `viewer@`;
  - `manager.<team>@` and `scorer.<team>@` for tigers, hawks, bears, sharks and eagles;
  - `dev-test1@` (commissioner);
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

## 4. Running right now: the exact next action

**Phase 4 (scoring depth) is merged into `master` (2026-10-27, `bd73d51`).** The next step is to write the **Phase 5 plan** (stats and viewers) from the spec (`docs/superpowers/specs/2026-10-23-mllb-platform-design.md`, Phase 5), the carry-overs in §5 and the Phase 4 deferrals below.

Verification: re-run `npx tsc --noEmit`, `npm run lint`, `npm test`, `npx supabase db reset && npx supabase test db` on the branch tip.

## 5. Still to do

### Phase 4: scoring depth. Done on `feat/scoring-depth`
Every Phase 4 carry-over is done or deferred:

| Carry-over | Status |
|---|---|
| Baserunning events, sac fly, pitch and rest rules with staff override, auto-end, version guard | Done (Tasks 2 to 8; D-48 to D-52) |
| `useSubstitute` timeout; in-play draft lost after a committed write | Done (Task 6) |
| `substitute` roster check; player league checks; hit-location origin | Done (Task 1) |
| Foul-tip and re-entry controls | Done (Task 7; the re-entry DB rule is in Task 1) |
| Walk control | Not added (D-54) |
| Forfeiting a started game | Done (Task 5 in the DB, Task 8 in the app; D-53) |
| Plain-update start bypass; duplicate lineup player; `btrim` and NBSP; staff updating `seasons` directly | Done (Task 1) |
| `v_pitcher_workload` UTC date | Done (Task 4) |
| Lineup draft overwrite | Done (Task 2 in the DB, Task 6 in the app) |
| Archived-season overview controls; games list re-scroll; onboarding error mappers; keyboard wrapper; forgot-password test | Done (Task 9) |
| `_` helpers to `private` | Stay in `public` (D-46) |
| Fielding credits | **Deferred to Phase 5** (D-55) |
| Editing an event deep in the log | **Deferred** (D-55); undo plus reopen cover corrections during play. Reopen stays as D-27 |
| Final review: walk-off or mercy end mid at-bat; pitches credited to who threw them; minors M1 to M3 | Done (final fix wave; D-52 corrected, D-56) |

### Carry-overs into Phase 5
- **Fielding credits:** write them in the stats work that first reads `v_fielding_stats` (D-55).
- **Forfeits in stats:** how standings and stats treat a forfeited game, including a started one whose plays are kept (D-53).
- **Minor review findings deferred in Phase 4.** Each is listed here in full (the build workspace that held the reviews is deleted after the phase):
  - Task 2: the lineup (`LIN`) tests lack the super admin and league admin personas, and no test has a team admin call `start_game`.
  - Task 3: no pgTAP test undoes a run-scoring runner event, or makes a third out on the bases with no at-bat open (both were probe-proven in the final review).
  - Task 4: `substitute` and direct-insert RLS have no viewer, other-league or super-admin cases; the `22023` for a rest override reason on a non-pitching substitution comes before the game-visibility check (it leaks nothing).
  - Task 5: no super-admin forfeit test for suspended or final games; the handbook's `Last verified` stamps name the task's base commit, not its own.
  - Task 6: no `PitchScreen` or `SubstitutionsScreen` test renders the `40001` (changed on another device) text.
  - Task 7: the Undo screen test uses hand-made state (the pgTAP in `27_baserunning_test.sql` covers the restore); `isStaleStateError` matches by message equality; re-entry defaults to the replaced player's position.
  - Task 8: no test that "Runners…" stays enabled while a pitching change is required.
  - Task 9: the comment in `28_pitch_rules_test.sql` cites `lineup.ts` and `substitution.ts`; the constants are now in `pitch-rules.ts`.
  - Final review: nothing deferred. I1 (end a walk-off or mercy mid at-bat), I2 (pitches credited to who threw them, D-56) and M1 to M3 (the at-limit pitcher's error text, the steal-of-home suggestion, the "Something went wrong" fallback for unmapped refusals) were fixed in `fix(db,app): Phase 4 final review fixes`. The pitching line's `bf`, `h`, `bb` and `k` still follow the plate appearance's pitcher after a mid at-bat change (rule 9.16(h) is not applied); that belongs with the Phase 5 stats work (D-56).

### Phase 5: stats and viewers
- season and career stats, standings, leaderboards, team stats;
- a pitcher eligibility board;
- a live game view through Realtime;
- a Home tab;
- seed one finished game.

### Phase 6
GitHub Actions CI (needs a remote), a README rewrite, and web layout fixes.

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
