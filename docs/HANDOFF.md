# MLLB build handoff

Updated: 2026-10-24. **Read this first when resuming the build.**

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
  - **`docs/superpowers/plans/2026-10-24-phase3-league-ops.md` (current)**
- **Handbook:** `docs/handbook/`, covering overview and glossary, architecture, tech stack, decision log (D-1…D-27), data model, permissions and testing.

## 2. How the work is run

- **Process:** the superpowers `subagent-driven-development` skill. Each task runs the same loop:
  1. Dispatch an implementer subagent with a brief file. It writes a report file.
  2. Dispatch a task reviewer that checks spec and quality.
  3. Run fix rounds. Each resumes the same implementer with `SendMessage`, then gets a scoped re-review, usually by the same reviewer, also resumed.
  4. At the end of the phase, run one whole-branch final review on the most capable model, followed by ONE fix wave and one scoped re-review.

  Use opus for the DB, security and design-heavy tasks and reviews, and sonnet for mechanical tasks and small re-reviews. Always set the model explicitly.
- **The Phase 3 workspace** is `.superpowers/sdd/2026-10-24-phase3-league-ops/`. It's gitignored but stays on disk, and it holds:
  - `progress.md`: **the ledger**. Its first line names the plan; it records every dispatch, review verdict, ruling, deferred minor and completion. **Trust the ledger plus `git log` over memory.**
  - `globals.md`: the plan's Global Constraints and Review Focus, extracted for dispatches.
  - `implementer-instructions.md` and `reviewer-instructions.md`: the standing instructions every dispatch points at. A dispatch then needs only the brief path, report path, diff path, task context and named risks.
  - `task-N-brief.md` for Tasks 1–10, already extracted.
  - `task-N-report.md`, `task-N-review.md`, `task-N-rereview-*.md`, and `review-<base>..<head>.diff` packages.
- **Scripts** live in `C:/Users/eldri/.claude/plugins/cache/claude-plugins-official/superpowers/7.0.0/skills/subagent-driven-development/scripts/`:
  - `task-brief PLAN N`
  - `review-package PLAN BASE HEAD`, which prints the diff path
  - `sdd-workspace PLAN`
- **Handbook rule.** Every task updates the `docs/handbook/` pages it affects, in the same commit. `src/lib/__tests__/handbook.test.ts` fails if a migration, public function or public view is undocumented. Reviewers treat a missing or wrong handbook update as Important. Rulings that settle a design question also become `decisions.md` entries; the next number is D-28.
- **Branches.** There is no git remote and no `gh`, so phases live on local branches and no PRs are possible.
  - `master` holds Phases 1–2 plus the handbook (`ec94874`).
  - Phase 3 is on **`feat/league-ops`**, branched from `master`.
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

### Phase 3: league operations. In progress on `feat/league-ops`.
- **Plan** `155863b`. The pre-flight scan and its rulings are in the ledger.
- **Task 1, DB carry-overs: complete** (`4695010`, `1d5c273`, review clean).
  - Rulesets and seasons can no longer be moved to another league, through either UPDATE or upsert.
  - Four legacy functions are hardened: `search_path` pinned, EXECUTE revoked.
  - Same-league and team-in-game triggers now guard `lineup_slots`, `substitutions` and `pitching_appearances`.
  - New helper: `private.league_of_season`.
  - D-25: the `_` scoring helpers stay in `public`.
  - pgTAP file 15.
- **Task 2, DB league-ops schema: implemented and approved, with fix round 1 committed** (`9569f51`, `340bead`).
  - **Seasons:** `seasons.archived_at`; `set_current_season`; `archive_season`; an archived-season guard on games and roster entries.
  - **Game statuses:** `postponed`, `cancelled` and `forfeited`, plus `forfeit_winner_team_id`. A fixed transition table is enforced by `games_update_guard`. Staff may reopen `final` → `in_progress`; `forfeited` is terminal.
  - **Other functions:** `transfer_player` and `save_lineup` (atomic).
  - **Ruleset snapshot:** a trigger snapshots the league's ruleset on game insert, and the column defaults to `'{}'`.
  - **App:** `STATUS_LABELS` has the new labels, and `game-state.ts` accepts the new statuses.
  - **Seed:** an archived 2025 season and a postponed game.
  - **Tests and docs:** pgTAP file 16; D-26 and D-27.
  - **Verification at `340bead`:** pgTAP 1259, Jest 844, `tsc` and lint clean.

## 4. Running right now: the exact next action

**Phase 3, Task 2: dispatch the scoped re-review of fix round 1.** The fix was committed, but the implementer hit the usage limit while appending its report. The report's "Fix round 1" section is present and looks complete; check its end.

- Fix base `9569f51`, head `340bead`.
- The diff package is ready: `.superpowers/sdd/2026-10-24-phase3-league-ops/review-9569f51..340bead.diff`.
- Findings under verification:
  - the reopen ruling (staff `final` → `in_progress`; a scorer gets `42501`; `forfeited` stays terminal);
  - test 02 asserts the snapshot value and NOT NULL;
  - the `save_lineup` message and the "ten" comment;
  - `transfer_player` refuses a soft-deleted player or team, and a blank position falls back to the old value;
  - a manager writing into an archived season gets `55000`.
- The reviews are in `task-2-review.md`. Write the result to `task-2-rereview-1.md`. A sonnet reviewer is enough.
- **Then:**
  - log `Task 2: fix round 1/5 (… addressed; 9569f51..340bead)` and `Task 2: complete (1d5c273..340bead, …)` in the ledger;
  - dispatch **Task 3** (opus, or sonnet if you judge it mechanical), using `implementer-instructions.md` and `task-3-brief.md`.

## 5. Still to do

### Phase 3 remaining tasks
The full text is in the plan; the briefs are extracted.

| Task | What | Notes to carry into its dispatch |
|---|---|---|
| 3 | League settings (name, time zone) and Seasons screens; `useSeasons`, `useSetCurrentSeason`, `useArchiveSeason`; `requireSeasonScope` revalidates a stale season | **Ruling:** add only the `league` and `seasons` settings entries; Task 4 adds `rules`. **Ruling:** add `useLeagueDetails()` (key `['league', L]`, `{id, name, timezone}`); Task 8 uses it for the time zone. |
| 4 | Rules editor (`ruleset.ts` validation, `/settings/rules`) | Adds the `rules` settings entry. The note says edits apply only to new games, because of the snapshot. |
| 5 | Team details, colours, coaching staff, `TeamBadge` | Uses `canManageTeam`, which is unused today. |
| 6 | League player directory and per-season rosters; `playersKey` becomes `['players', L, teamId, seasonId]`; `canEditRosterEntry` mirror | Fix the silent roster-insert cleanup failure. |
| 7 | Transfer screen (staff) using `transfer_player` | Use `NoAccess` from `role-ui.tsx`. |
| 8 | Schedule: grouped list, team filter, create and edit, postpone, cancel, forfeit, restore; DST-correct `toUtcIso` and `fromUtcIso` | The time zone comes from Task 3's `useLeagueDetails`. Mirror the Task 2 transition table, including the staff reopen of `final`. |
| 9 | Team staff set lineups (`save_lineup`); the scorer starts a scheduled game; substitutions use the game roster; the ad-hoc path stops sending `{}` | `game-api.ts`'s jersey lookup ignores the season (Task 2 review minor M7). |
| 10 | Phase 2 carry-over cleanup (11 small fixes) | The list is in the plan; it includes the `act()` warning. |

Then:
1. Run the **Phase 3 final whole-branch review** on opus with `../requesting-code-review/code-reviewer.md`. Point it at the ledger's deferred minors and rulings.
2. Run ONE fix wave and one scoped re-review.
3. Collect every `Ruling:` line in the ledger into the summary for the user.
4. Use **finishing-a-development-branch**. The user decides on the merge to `master`.
5. Delete the Phase 3 workspace afterwards, and update this handoff and the handbook's `Last verified` lines.

**Phase 3 rulings so far** (the full text is in the ledger):
- **T3/T4 settings entries:** only `league` and `seasons` in T3, so no link points to a missing route.
- **`useLeagueDetails` for the time zone:** no change to `my_memberships`.
- **Task 1 doc and test minors:** folded into its fix round.
- **Staff may reopen a final game:** Phase 1 allowed it, and an accidental "End game" must not strand a game. Forfeits stay terminal.
- **Task 2 minors:** folded into its fix round.

**Deferred minors from Phase 3 so far, for the final review:**
- The archived-season guard covers only inserts and `season_id` changes; that's the plan's scope, and the loophole is staff-only.
- Staff can update `seasons` directly, bypassing the season RPCs; the constraints still hold.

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
