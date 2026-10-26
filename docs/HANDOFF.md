# MLLB build handoff

Updated: 2026-10-26. **Read this first when resuming the build.**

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
  - `master` holds Phases 1–2 plus the handbook (`ec94874`).
  - Phase 3 is on **`feat/league-ops`**, branched from `master`, complete and awaiting the user's merge.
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

### Phase 3: league operations. Complete on `feat/league-ops` (`155863b..d1b3433`); not yet merged.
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

## 4. Running right now: the exact next action

**Phase 3 is done; the user decides on merging `feat/league-ops` into `master`.** After the merge, start **Phase 4** by writing its plan from the spec (`docs/superpowers/specs/2026-10-23-mllb-platform-design.md`, Phase 4) and the carry-overs below.

Verification at `d1b3433`: see the final-verification line in this commit's message, or re-run `npx tsc --noEmit`, `npm run lint`, `npm test`, `npx supabase db reset && npx supabase test db`.

## 5. Still to do

### Phase 4: scoring depth
- baserunning events (SB, CS, WP, PB, pickoff, balk, DI, `record_runner_event`);
- sac fly auto-classification;
- pitch-count and rest-day enforcement with a staff override;
- regulation-innings and mercy auto-end;
- an optimistic-concurrency version guard;
- a `useSubstitute` timeout.

**Also in Phase 4:**
- `substitute` should check that `p_player_in` is on the team's roster for the game's season. Today it only checks that the player is in the same league.
- Player-id league checks for `plate_appearances`, `runner_advances`, `fielding_credits` and `pitching_appearances`.
- Settle the **hit-location coordinate origin**: the SQL comment and `coords.ts` disagree.
- Write **fielding credits**; nothing writes them today.
- Add **walk, foul-tip and re-entry controls**.
- Correction tooling, including what reopening a final game means for its `game_end` event.
- Decide whether to move the `_` helpers to `private` (D-25).

**Carried from Phase 3's final review:**
- A scorer can start a game with a plain `update games set status='in_progress'`, skipping `start_game`'s pitcher and lineup-eligibility checks. Move those checks into a trigger, sharing one roster-eligibility helper with `save_lineup` and `substitute`.
- Direct `lineup_slots` inserts can list one player twice in a team's lineup (`save_lineup` refuses it).
- On a scheduled game in an archived season, the overview still offers "Edit lineup" and "Start game"; the DB refuses both with plain text.
- Switching season on the games list doesn't re-scroll to that season's upcoming games (key `GamesList` by season).
- `v_pitcher_workload` dates games by the UTC date; use the league zone.
- Forfeiting an in-progress or final game; `game_end` handling in correction tooling.
- A lineup draft can overwrite a concurrent edit; fold into the optimistic-concurrency guard.
- Onboarding error mappers still show server text.
- Small: `KeyboardAvoidingView` docs check; the duplicated keyboard wrapper in `invites.tsx`; no screen test for the forgot-password message; `btrim` doesn't strip NBSP; staff can update `seasons` directly, bypassing the RPCs.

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
- **PKCE limit:** only a device's most recent reset email works (D-20). If email confirmations are turned on, sign-up links will need a `?code=` handler.
- **Error codes:** a non-scorer calling a scoring RPC gets `P0002`, not `42501`; treat both as failure.
- **Soft-deleted leagues:** the helpers ignore them. Handle that before shipping "delete league".
- **`revoke_invite`:** staff can revoke invites they can't see. That's a nuisance, not an escalation.
- **`league_members` types:** the generated types are wrong about nullability. Use the corrected `LeagueMember` type.
