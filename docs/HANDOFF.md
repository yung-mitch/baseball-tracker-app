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
- **Handbook:** `docs/handbook/` is the human-readable record of how the system works: architecture, stack, decisions, data model, permissions and testing. The user wants it kept current as code is written, and it will move to a wiki or Confluence later.
  - Every phase plan's Global Constraints must say "update the affected handbook pages in the same commit".
  - Every task brief names the pages its change affects, and task and phase reviews check them.
  - `src/lib/__tests__/handbook.test.ts` enforces that migrations and public functions are documented.
  - Rulings that settle a design question also become entries in `docs/handbook/decisions.md`.
- **Ledgers:** per-phase ledgers (gitignored) at `.superpowers/sdd/<plan-name>/progress.md`. Rulings, deferred minors, briefs, reports and reviews all live there. **Trust the ledger plus `git log` over memory.**
- **Scripts:** in `C:/Users/eldri/.claude/plugins/cache/claude-plugins-official/superpowers/7.0.0/skills/subagent-driven-development/scripts/`:
  - `task-brief PLAN N`
  - `review-package PLAN BASE HEAD`
  - `sdd-workspace PLAN`
- **Branches:** there is no git remote and no `gh`, so phases live on LOCAL branches and no PRs are possible.
  - On 2026-10-24 the user merged everything through Phase 2 into `master` as a fast-forward to `306487a`, and `feat/league-app` was deleted.
  - Start each new phase on a fresh branch off `master`, for example `feat/league-ops`.
  - Merging into `master` is the user's call. (The user says "main"; the branch is called `master`.)
  - The old branches `feat/db-schema`, `feat/frontend-scoring` and `feat/league-tenancy` are fully merged and still exist.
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

### Phase 2 — accounts, league context, membership UI. Merged to `master` 2026-10-24 (`9397d63..306487a`)
- **Task 1, DB** (`782539d`, `ba307f7`):
  - `public.league_members(p_league)`, which returns email only to staff
  - the `public.v_invites` view
  - `public.update_my_profile` and a display-name guard trigger
  - the I4 residual closed: non-staff managers roster only into the current season
- **Task 2** (`008d2ef`): the sign-up and forgot-password screens.
- **Task 3** (`751457f`):
  - `LeagueProvider` / `useLeague`, `useCurrentSeason`
  - a pure `computePermissions` plus `usePermissions`
  - league-scoped query keys
- **Task 4** (`b734ad3`):
  - the onboarding gate: no active league goes to onboarding; a failed membership load shows a retry screen
  - create and join forms, shared with Settings
  - the cache is cleared when the signed-in user changes
- **Task 5** (`e2bcd6d`, `a6036db`): the Settings stack, with profile, league switcher, Members, Invites (copy and share) and Account.
- **Task 6** (`f28d5ad`, `2b41cdf`): role gates on games, scoring, rosters and the new-game flow, plus a read-only "View only" mode.
- **Final-review fix wave** (`6ff7040`, `19ac7ea`, `3a5dc5a`):
  - memberships refresh when the app returns to the foreground
  - games and teams are judged against their own league
  - the tabs reset when you switch league
  - password reset works end to end
  - granting commissioner asks for confirmation
  - Retry no longer blanks the screen, and refresh errors reach the forms
- **Password reset moved to PKCE** (`f5ae591`, `dbdb581`). This replaced the interim implicit-flow hardening (`6661546`, `3a918c1`). Details are in section 4.
- **Verification on merged `master`:** `tsc` and lint are clean, Jest passes 829 of 829, and `supabase test db` passes 1053 of 1053.

## 4. Running right now
**Nothing is running.** Phases 1 and 2 are on `master`, and Phase 3 hasn't started. Updated 2026-10-24.

The Phase 2 SDD workspace has been deleted, so git history is the record. Every ruling was surfaced to the user.

**Password reset uses PKCE.** The user chose this: "get it right the first time so it's maintainable".
- **Client:** `flowType: 'pkce'` is set on every platform, with `detectSessionInUrl: false`. The app handles every link itself, so there is one code path.
- **Link format:** a reset link carries only `?code=` on `/reset-password`. Only the device that requested the reset holds the verifier, so a code opened anywhere else fails. Login CSRF is closed.
- **No sessions from URLs:** nothing builds a session from tokens in a URL. Implicit-style links are ignored.
- **Order of checks:**
  1. A handled link (a hash of the code, persisted) is ignored. If the user is signed out it shows the expired message.
  2. A `getSession()` error fails closed.
  3. If already signed in, the exchange is refused and the user is told to sign out and request a new link.
  4. Otherwise the link is marked as handled, then exchanged, with a 30 s timeout (`EXCHANGE_TIMEOUT_MS`) and a "Back to sign in" button.
- **Wording:** error wording is fixed; no text from the link or the server is shown. `bad_code_verifier` or a missing verifier tells the user to request a new link and open the most recent email on the device where they asked.
- **Allow-list** (`supabase/config.toml`), exact entries only:
  - `baseballscoringapp://reset-password`
  - `exp://127.0.0.1:8081/--/reset-password`
  - `exp://localhost:8081/--/reset-password`
  - `http://localhost:8081/reset-password`

  Developers add their exact LAN or tunnel URL locally and don't commit it. A hosted project must have no `exp://` entries.
- **End-to-end script** (run from the scratchpad, never committed) against the local stack, all assertions passed:
  - the link carries a code only, with no tokens;
  - a second client can't exchange it;
  - the requesting client gets `PASSWORD_RECOVERY`, and the new password signs in;
  - replaying the code fails.
- **Verification at `dbdb581`:** `tsc` and lint are clean, Jest passes 829 of 829, and `supabase test db` passes 1053 of 1053. Docker was restarted and the stack was reloaded with the new config.

**Known PKCE limits.** These are inherent to auth-js 2.116.0 sending no flow id, which it only does behind an experimental flag (by ruling, not enabled).
- Only a device's most recent reset request can work. Opening an older email burns the verifier, so the newest one fails too. A failed second reset request also kills the first email's link.
- **Denial of service only:** an attacker's code opened on a signed-out device that has a pending reset deletes that device's verifier, and the real link then fails. The user requests a new link.
- **Minor, deferred:** a new reset request made during a hung exchange of more than 30 s can be spent when the old exchange settles. There is also no test for a late success after leaving the spinner (`auth.test.tsx:518`).
- If email confirmations are turned on, sign-up links will also carry `?code=` and need a handler. None exists yet.

**Not yet tried on a device or in a browser:**
- the email → app reset round trip (verifier surviving a cold start in LargeSecureStore, Android re-delivery, Expo Go, the web build);
- the NativeTabs reset when switching league;
- the AppState refetch.

## 5. Still to do
- **Phase 3 must also cover** (carried over from Phase 2; the review files are deleted, so the details live here):
  - **Season changes:** when the current season changes, invalidate `['season',L]` and `['players',L]`. `ensureQueryData` returns a stale season, including a cached null, and the players key has no season id.
  - **Substitutions:** use the game's own roster (`fetchGameRoster`), not the current-season `usePlayers`.
  - **Manager rights:** a manager loses edit rights when they deactivate a player's entry, and every manager loses them when a new season becomes current, until players are re-rostered. Design for both.
  - **Deferred minors, none of them a security gap:**
    - Cleanup after a failed roster insert fails silently for managers (`src/lib/roster-api.ts` ~174-184).
    - `league_members` returns the whole directory, without emails, to every member, viewers included.
    - Leaving, or being removed from, the active league leaves the user on the Members screen of the next league, with the old league's cache still loaded.
    - Invite scopes are matched by label (`settings/invites.tsx` ~193).
    - There are two different `NoAccess` components (`src/components/role-ui.tsx` and `src/components/league/settings-ui.tsx`); consolidate them.
    - `canManageTeam` and `isViewerOnly` are unused.
    - `parseMemberships` accepts malformed entries.
    - Copying an invite has no error handling.
    - On the Members screen, the chip order varies by row and errors can be off screen.
    - The invites form doesn't avoid the keyboard on iOS.
    - A failed profile load has no retry.
    - `validateEmail` only checks that the field isn't empty.
    - There's a pre-existing `act()` warning in `game-api.test.ts`.
- **Scoring gaps found while writing the handbook** (2026-10-24). These are for Phase 4/5.
  - **Coordinate origin.** The `hit_locations` SQL comment says "home plate at origin", but `src/lib/coords.ts` sends 0..1 values relative to the drawing: origin top-left, home plate bottom-centre. Settle one convention before spray charts are built.
  - **Fielding credits.** Nothing writes `fielding_credits`, so the fielding stats view is always empty, and earned runs depend only on a play_type of `error`.
  - **Missing scoring controls.** The pitch screen has no plain "Walk" button; a walk happens on ball four. `foul_tip` has no button. The DB's `re_entry` substitution type isn't offered in the app.
  - **Public helper functions.** The `_`-prefixed scoring helpers were never moved to `private`. They are still `public` and executable by authenticated users, and the app calls `_lineup` directly. Decide whether to move or wrap them; check they are security invoker.
  - **No lineup screen for team staff.** The only lineup editor is in the New game flow, which is league-staff only, so team managers and scorers can't set their own pre-game lineup even though the DB allows it. This is a Phase 3 item.
  - **Security, Phase 3 must fix: cross-league moves.** The `rulesets_update` and `seasons_update` policies don't pin `league_id` (games, teams and players do). Someone who is staff in two leagues can move a season or ruleset from one league to the other. Add `league_id` pinning in WITH CHECK, or a guard trigger, plus pgTAP tests.
  - **Function hardening.** `set_updated_at`, `game_events_append_only` and `games_default_scorer_team` don't pin `search_path`. `set_updated_at`, `game_events_append_only` and `handle_new_user` are still executable by PUBLIC, anon and authenticated. Pin `search_path` and revoke EXECUTE, as later migrations already do.
  - **Ruleset snapshot.** The app sends `ruleset_snapshot {}`, so `v_pitcher_workload` shows no rest days for games created in the app. This is already on the Phase 3 list as "games ruleset snapshot".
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
