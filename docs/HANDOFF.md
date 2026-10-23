# MLLB build handoff

Updated: 2026-10-23. **Read this first when resuming the build.**

## 1. Intent of the app
"MLLB" (Major Little League Baseball) is an Expo (SDK 57, expo-router) and Supabase mobile app that digitizes the paper baseball scorebook for a whole league. It covers:
- team rosters
- schedules
- pitch-by-pitch scoring, with extras such as pitch location
- player and team stats
- league-configurable rules: regulation innings, mercy rule, and pitch-count and rest rules

The user asked Claude to own the design and build end to end, using best judgment.

**Personas.** The authoritative capability matrix is in the spec.

| Persona | Access |
|---|---|
| Super admin | Everything; no impersonation |
| Commissioner | Everything in their league, plus billing and account |
| League admin | Same as commissioner, but never billing or account |
| Team manager | Own team's details, roster, lineups and scoring |
| Team admin (scorer) | Lineups, substitutions and scoring for their team's games; no team or roster edits |
| Viewer | Read-only; the user approved adding this |

**User decisions:**
- Dev and local data may be reset freely.
- People join by invite code.
- Billing is a permission area only, with no Stripe.
- Extras in scope: viewers, baserunning events, standings and season stats, pitch-rule enforcement.

**Key docs:**
- Spec, the binding roadmap (Phases 1–6 plus later ideas): `docs/superpowers/specs/2026-10-23-mllb-platform-design.md`
- Phase 1 plan: `docs/superpowers/plans/2026-10-23-phase1-league-tenancy.md`
- Phase 2 plan: `docs/superpowers/plans/2026-10-23-phase2-league-app.md`
- Older design docs: `docs/superpowers/specs/2026-09-18-*`, `2026-10-16-*`

## 2. How the work is run
- **Process:** superpowers `subagent-driven-development`. Each task follows the same loop:
  1. Implementer subagent (brief file + report file).
  2. Task review (spec + quality), using the skill's `task-reviewer-prompt.md`.
  3. Fix rounds that resume the same implementer, then a scoped re-review.
  4. A whole-branch final review per phase, with ONE fix wave.
- **Ledgers:** per-phase ledgers (gitignored) at `.superpowers/sdd/<plan-name>/progress.md`. Rulings, deferred minors, briefs, reports and reviews all live there. **Trust the ledger plus `git log` over memory.**
- **Scripts:** in `C:/Users/eldri/.claude/plugins/cache/claude-plugins-official/superpowers/7.0.0/skills/subagent-driven-development/scripts/`:
  - `task-brief PLAN N`
  - `review-package PLAN BASE HEAD`
  - `sdd-workspace PLAN`
- **Branches:** no git remote and no `gh`, so phases are stacked LOCAL branches and no PRs are possible.
  - `master` ← `feat/frontend-scoring` ← `feat/league-tenancy` (Phase 1) ← `feat/league-app` (Phase 2, current)
  - Merging into master is the user's call.
- **Local stack:** Docker Desktop plus `npx supabase start`.
  - Database checks: `npx supabase db reset`, `npx supabase test db`
  - App checks: `npx tsc --noEmit`, `npm test`, `npm run lint`
- **Seed logins** (password `devtest123`, all `@example.test`):
  - `super@`
  - `commish@`
  - `leagueadmin@`
  - `viewer@`
  - `manager.<team>@` and `scorer.<team>@` for tigers, hawks, bears, sharks and eagles
  - `dev-test1@` (commissioner)
  - `dev-test2@` and `dev-test3@` (no league)
- **Not committed:** `.env.development` and the `.env.example` edit. The auto-mode credential guard blocked the commit; they hold only the public local demo anon key. The user may commit them.
- **limit-guard:** on for this session, expiring Sun Oct 25 1:33 PM CDT. Check it with `bash ~/.claude/skills/limit-guard/guard.sh status`.

## 3. Completed

### Phase 1 — tenancy and roles (DB), branch `feat/league-tenancy`, commits `88b6c3e..da35cec`
- **Schema:**
  - `leagues` (slug, timezone)
  - `league_accounts`
  - league-owned `rulesets`, `seasons` (with `is_current`), `teams` (colors, abbreviation), `players`
  - `team_staff`
  - `league_memberships` and `team_memberships`
  - `invites`
  - `games` (`league_id`, `scorer_team_id`)
  - same-league triggers
- **Authorization:**
  - `private.*` security-definer helpers: `is_league_staff`, `is_team_manager`, `is_team_staff`, `can_score_game`, `can_edit_lineup`, and others
  - `owner_id` dropped everywhere and replaced by per-table role RLS
  - stats views and scoring RPCs recreated
  - a games column guard
- **RPCs:**
  - `create_league`, `create_invite`, `redeem_invite`, `revoke_invite`
  - `set_league_role`, `remove_league_member`, `set_team_role`, `remove_team_member`
  - `my_memberships`
- **Hardening** (`20261023000400`):
  - invites are visible only to someone who could issue them
  - lineups are locked after the game starts
  - team scorers can only move a game scheduled→in_progress→final
  - removing a league member removes their team roles
  - a no-poach roster rule
  - `league_accounts.plan` and `status` are super-admin only
- **Seed:** the demo league (5 teams, 12 players each, 6 scheduled games, coaches).
- **App:** minimal compatibility: a league-aware season lookup and no `owner_id`.
- **Tests:** pgTAP files 00–13 plus Jest 274.

### Phase 2 — in progress, branch `feat/league-app`
- `9397d63`: the Phase 2 plan.
- `782539d` (Task 1):
  - `public.league_members(p_league)` (email shown to staff only)
  - the `public.v_invites` view
  - `public.update_my_profile`
  - the closed I4 residual for inactive roster entries
  - DB tests at 1036
- `ba307f7` (Task 1, fix round 1):
  - managers are limited to the current season
  - a display-name guard trigger
  - DB tests at 1053

## 4. Running right now
**Phase 2, Task 1: scoped re-review of fix round 1.**

The fix is committed as `ba307f7`. It closes "I4 across seasons": non-staff managers may roster only into the league's CURRENT season, and `can_edit_player` counts only current-season, active entries. DB tests are at 1053; Jest is at 274.

A re-reviewer subagent is checking the diff `.superpowers/sdd/2026-10-23-phase2-league-app/review-782539d..ba307f7.diff`. It writes `task-1-rereview-1.md` in that folder.

**When it reports:**
- **If ADDRESSED:** log `Task 1: fix round 1/5 (1 addressed, 0 open; 782539d..ba307f7)` and `Task 1: complete (9397d63..ba307f7)` in the Phase 2 ledger, then dispatch Phase 2 Task 3. Task 2 (sign-up) is independent; do it either before or after.
  - Task 3 brief note: `league_members` columns `email`, `league_role` and `display_name` are nullable even though the generated types say otherwise, so add a local type override.
- **If NOT ADDRESSED:** resume a fix round with a fresh implementer, giving it the brief, the report and the finding.

## 5. Still to do
- **Phase 2**, tasks 2–6. Full text is in the Phase 2 plan; briefs are already extracted in `.superpowers/sdd/2026-10-23-phase2-league-app/`.
  - Task 2: sign-up and forgot-password screens.
  - Task 3: `LeagueProvider` / `useLeague`, `useCurrentSeason` (replaces `getCurrentSeason` and its cache), a pure `computePermissions` plus `usePermissions`, and league-scoped query keys.
  - Task 4: onboarding gate and screens (create a league, join with a code).
  - Task 5: Settings stack with profile, league switcher, Members, Invites (copy and share codes) and Account (commissioner only).
  - Task 6: role-gate the existing screens (new game, scoring controls, rosters), with a read-only "View only" mode.
  - Then the Phase 2 final whole-branch review and its single fix wave.
- **Phase 3, league operations:**
  - team colors and coaching staff UI
  - league-level players with per-season rosters and transfers (staff)
  - seasons
  - rules editor
  - schedule create and edit (postpone, cancel, forfeit)
  - new game started from a scheduled game
  - Also: same-league checks on lineup and scoring player ids (deferred minor), and the games ruleset snapshot (the app sends `{}` today).
- **Phase 4, scoring depth:**
  - baserunning events: SB, CS, WP, PB, pickoff, balk, DI, `record_runner_event`
  - sac fly auto-classification
  - pitch-count limits and rest-day enforcement with a staff override
  - regulation-innings and mercy auto-end
  - optimistic-concurrency version guard
  - `useSubstitute` timeout
- **Phase 5, stats and viewers:**
  - season and career stats, standings, leaderboards, team stats
  - pitcher eligibility board
  - live game view through Realtime
  - Home tab
  - seed one finished game
- **Phase 6:** GitHub Actions CI (needs a remote), README rewrite, web layout fixes.

## 6. Open notes and deferred items worth remembering
- The generated types mark `league_members` `email`, `league_role` and `display_name` as non-null, but they can be null. Order `v_invites` by `created_at` desc on the client.
- A non-scorer calling a scoring RPC gets P0002, not 42501; treat both as failure.
- `revoke_invite` lets staff revoke invites they can't see. It's a nuisance, not an escalation.
- Helpers ignore soft-deleted leagues; handle that before shipping "delete league".
- Every ruling made on the user's behalf is in the two ledgers (lines starting `Ruling:`). Surface them in the final summary.
