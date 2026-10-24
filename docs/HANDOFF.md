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
**Phase 2 is done except one decision the user has to make.** Updated 2026-10-23 (evening).

All six tasks are complete and reviewed (commits `9397d63..2b41cdf`). The final review's fix wave is done too (`6ff7040`, `19ac7ea`, `3a5dc5a`), and its re-review found all 8 findings addressed.

Verification at `3a5dc5a`:
- `tsc` is clean, lint is clean, and Jest passes 785 of 785.
- DB tests passed 1053 of 1053 at `2b41cdf`. They have not been re-run since, because Docker was down; the fix wave touched only `supabase/config.toml`.

**Reset deep-link security fix: done.** The user approved it. It landed in two commits, `6661546` and `3a918c1`, and both re-reviews came back clean (`security-rereview.md`, `security-rereview-2.md`).
- Links are accepted only on the `/reset-password` path with `type=recovery`.
- An existing session for a different user is never replaced, and an error from `getSession()` fails closed.
- Link and server error text is never shown.
- Handled links are remembered across launches, as a hash of the URL. A link is marked only right before it is used.
- The redirect allow-list holds only exact `exp://127.0.0.1:8081/--/reset-password` and `exp://localhost:8081/--/reset-password`. Developers add their exact LAN URL locally.
- Verification at `3a918c1`: `tsc` and lint are clean, Jest passes 813 of 813. DB tests have not been re-run because Docker is down.

**Known leftovers, not blocking:**
- **Minor:** if an already-used link is delivered again while the new-password form is showing, the reset is wiped and the user lands in the app on the recovery session (`auth.tsx:191-194` with `:90`). Fix: restore the state from before `verifying` on a null result.
- **Residual, rated Low-Medium:** a SIGNED-OUT user who opens a crafted recovery link is signed into the attacker's account on the reset screen. PKCE closes it. A cheaper option is to accept a link only on a device that recently requested a reset, and to show the masked email.

**Waiting on the user:** the branch decision (merge locally or keep as-is). There is no remote.

**Before merge:**
- Restart the stack (`npx supabase stop && npx supabase start`) so the new redirect URLs apply.
- Re-run `npx supabase test db`.
- The reset round trip, the NativeTabs reset on a league switch, and the AppState refetch have not been checked on a device.

## 5. Still to do
- **Phase 2:** the user's branch decision. After that, delete the workspace at `.superpowers/sdd/2026-10-23-phase2-league-app/`. Every ruling has already been surfaced to the user.
- **Phase 3 must also cover** (rulings from the Phase 2 ledger):
  - invalidate `['season',L]` and `['players',L]` when the current season changes;
  - substitutions use the game's own roster;
  - managers lose rights when they deactivate an entry or when a new season becomes current;
  - deferred minors M3–M6, M8 and M9 from `final-review.md` (for example, viewers see the member directory without emails).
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
