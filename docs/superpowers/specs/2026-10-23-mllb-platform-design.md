# MLLB — From single-user scorebook to multi-league platform

## Context
Today the app is a working single-user scorebook. Every row is owned by one `owner_id`, and there is no sharing, no roles and no sign-up. It already covers pitch-by-pitch scoring, plays, substitutions, undo, the box score and per-game stats views.

You want the full "Major Little League Baseball" product: leagues of teams, role-based personas, league-configurable rules, and season and league stats. In this plan I take ownership of the design and build.

Decisions you've made:
- Local and dev data can be reset freely; no data migration.
- People join through invite codes.
- Billing is a commissioner-only area with no payment processor yet.
- In scope: read-only viewers, baserunning events, standings and season stats, and pitch-rule enforcement.

## Delivery approach
- First, open the PR for the current `feat/frontend-scoring` branch so work builds on a reviewed base.
- Then deliver one branch and one PR per phase, branched from the previous phase.
- Each phase gets a short spec and a task plan in `docs/superpowers/specs|plans/`.
- Each phase is built with test-first subagent-driven development: pgTAP for the DB, Jest for the app.
- Each phase is checked with `npx supabase db reset && npx supabase test db`, `npm test`, `npx tsc --noEmit`, `npm run lint`, and a run in the browser preview.
- I'll check the Expo v57 docs (per AGENTS.md) before each phase's app work.

## Roles and permissions (the core design)
| Capability | Super admin | Commissioner | League admin | Team manager | Team admin | Viewer |
|---|---|---|---|---|---|---|
| All leagues, all data | ✔ | – | – | – | – | – |
| League account/billing, delete league, assign commissioners | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| League settings, rules, seasons, schedule, all teams/rosters, members & invites | ✔ | ✔ | ✔ | ✖ | ✖ | ✖ |
| Own team details (name, colors, coaching staff) | ✔ | ✔ | ✔ | ✔ | ✖ | ✖ |
| Own team roster (players, jerseys, positions) | ✔ | ✔ | ✔ | ✔ | ✖ | ✖ |
| Own team lineups, substitutions, game scoring | ✔ | ✔ | ✔ | ✔ | ✔ | ✖ |
| Invite team admins/viewers to own team | ✔ | ✔ | ✔ | ✔ | ✖ | ✖ |
| Read league schedule, games (live), standings, stats | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |

Assumptions (easy to change later):
- Team admins can't edit the roster.
- **Scoring authority:** each game has a `scorer_team_id` (default: the home team). Staff of that team, and league staff, may record pitches, plays, undos and substitutions for **both** teams. Each team's staff edits its own pre-game lineup.
- Any signed-in user can create a league and becomes its commissioner. Super admin is a `profiles.is_super_admin` flag that only the service role or SQL can set. No impersonation.

## Phase 1 — Tenancy and role foundation (DB only)
New migration(s) in `supabase/migrations/`, rewriting the access model:

**Schema**
- `leagues` gains `slug` and `timezone`.
- New `league_accounts` (1:1 with league): plan, billing contact name/email, status. Readable and writable only by the commissioner and super admin.
- `teams.league_id` (required), plus `primary_color`, `secondary_color` and `abbreviation`.
- New `team_staff` table for non-user coaching personnel: name, title, email, phone.
- `players.league_id` (required).
- `seasons.league_id` becomes required, plus `is_current`.
- `games` gains `league_id` (denormalized and check-constrained to the season's league) and `scorer_team_id`.
- `rulesets` are owned by a league.
- New `league_memberships(league_id, user_id, role ∈ commissioner|league_admin|viewer)`.
- New `team_memberships(team_id, user_id, role ∈ manager|team_admin|viewer)`.
- New `invites(code, league_id, team_id?, role, created_by, expires_at, max_uses, use_count, revoked_at)`.
- Drop `owner_id` everywhere and replace it with `created_by` for audit.
- Close the known gap: lineup and half-inning team columns must match the game's teams.

**Authorization helpers**
- In a new `private` schema, as `security definer`, `stable` functions:
  - `is_super_admin()`
  - `league_role(league)`
  - `is_league_staff(league)`
  - `is_team_staff(team, roles[])`
  - `can_view_league(league)`
  - `can_score_game(game)`
  - `can_edit_lineup(game, team)`
- Also move the existing `_` scoring helpers into `private`; that was a recorded follow-up.

**RLS**
- Replace the looped `<table>_owner` policies with per-table SELECT, INSERT and UPDATE policies built on these helpers.
- Game-event tables use `can_score_game`.
- The scoring RPCs stay `security invoker`, so RLS keeps enforcing who can score.

**RPCs**
- `create_league(name, …)`: makes the league, account, default ruleset and current season, and the commissioner membership.
- `create_invite(…)`, `redeem_invite(code)` (security definer, validated), `revoke_invite`.
- `set_member_role` / `remove_member`, with guards: you can't demote the last commissioner, and league admins can't touch commissioners.

**Seed and tests**
- Rewrite `supabase/seed.sql` with:
  - one super admin
  - one league with commissioner, league admin, 5 teams, each with a manager and a team admin
  - one viewer
  - schedule, rosters, and one finished game
- Update pgTAP tests 01–10 for the new ownership.
- Replace `06_rls_isolation_test.sql` with a full permission-matrix test, one assertion per cell of the table above, across two leagues.
- Regenerate `src/lib/database.types.ts`.

## Phase 2 — Accounts, league context and membership UI
- Sign-up and password reset in `src/app/(auth)/`.
- After sign-in, onboarding: "Create a league" or "Join with invite code".
- **Active-league context:** add `src/lib/league-context.tsx`, alongside the existing `src/lib/auth.tsx`. It holds the current league and the user's roles, is persisted in AsyncStorage, has a switcher in Settings, and query keys are namespaced by league.
- `usePermissions()` hook that mirrors the matrix, for gating the UI. The DB remains the authority.
- League **Members** screen: members by role, create, share and revoke invites, change roles.
- **Account** screen: commissioner-only, billing fields.
- Update existing APIs (`src/lib/roster-api.ts`, `src/lib/games-api.ts`, `src/lib/game-api.ts`, `src/lib/season.ts`) to scope by league and season instead of owner and the hidden default season.

## Phase 3 — League operations
- **Teams:** colors, shown on team badges, scoreboard and lists. Coaching staff list. The Team Manager role edits these.
- **Rosters:** players are created at league level and assigned per season. Edit jersey, position and active status. Transfer a player between teams.
- **Seasons:** create, set current, archive.
- **Rules editor**, per league:
  - regulation innings
  - mercy rule (run differential and after which inning)
  - DH, courtesy runner, continuous batting order
  - max pitches per outing
  - rest-day rule tiers
- **Schedule:**
  - create and edit games (date, time, venue, home and away, scorer team)
  - postpone, cancel or forfeit
  - schedule list grouped by date with team filter
- New-game flow becomes "pick a scheduled game → lineups → start". Ad-hoc games stay allowed for league staff.

## Phase 4 — Scoring depth and rule enforcement
- **Baserunning events between pitches:**
  - stolen base, caught stealing, wild pitch, passed ball, pickoff, balk, defensive indifference, runner advance on error
  - a new `record_runner_event` RPC (no plate appearance), a runner sheet on the pitch screen, and undo support
  - stats views pick these up: SB, CS for batters; WP and balks for pitchers
- **Sac fly** auto-classification; the ER calculation counts passed-ball runs as unearned.
- **Pitch rules:**
  - live pitch count, with warning and limit banners driven by `ruleset_snapshot`
  - `start_game` and `substitute` reject pitchers whose `v_pitcher_workload` shows they are still resting, unless league staff overrides with a recorded reason
  - reaching the limit forces a pitching change at the end of the batter
- **Game completion:**
  - `end_game` auto-suggests the end once regulation innings are complete (including the home team leading after the top half)
  - the mercy rule triggers end-of-game automatically, with a confirm
- Fix recorded follow-ups:
  - add an optimistic-concurrency guard (state version) to the scoring RPCs
  - `useSubstitute` gets the same timeout and refetch-on-error as the other scoring writes
  - an in-play draft that was lost after a committed write

## Phase 5 — Stats, standings and viewer experience
**SQL views**
- Season and career batting, pitching and fielding.
- Team stats.
- Standings: W, L, T, PCT, GB, RS, RA, run differential, streak, home and away records.
- Leaderboards with qualification thresholds.
- Linescore totals per game.

**Stats tab**
- Standings, leaders, team pages and player pages with game logs.
- A pitcher eligibility board: who can pitch today, and when each pitcher is available.

**Live game view for viewers**
- Read-only scoreboard, situation, play-by-play and box score.
- Supabase Realtime subscription on `game_events` per game.

**Home tab**
- Today's and upcoming games, live games, recent finals.

## Phase 6 — Quality and ops
- **GitHub Actions CI:** lint, tsc, jest, and a Supabase local stack running pgTAP.
- README rewrite and removal of the unused template deps.
- The web layout fixes already recorded:
  - the tab bar overlapping stack headers
  - box-score horizontal scroll at 375px

## Suggested later features (not planned now)
- Offline scoring outbox
- Push notifications for game start and final
- Spray charts and heat maps from the existing hit and pitch locations
- Pitch type and velocity
- Printable PDF scorebook page
- Umpire and field assignments
- Tournaments and playoffs brackets
- Player and guardian accounts linked to a player record
- Parent volunteer and snack schedules
- Super-admin console (league list, usage)

## Verification (per phase, and at the end)
1. `npx supabase db reset` and `npx supabase test db`: all pgTAP passes, including the permission-matrix test, which signs in as each seeded persona and asserts allow or deny for every capability.
2. `npm test`, `npx tsc --noEmit` and `npm run lint` all pass.
3. Browser preview end-to-end, once as each seeded persona:
   - the commissioner sees Account; the league admin doesn't
   - the manager edits team colors; the team admin can't, but can score
   - the viewer sees the live game updating with no edit controls
   - a pitcher who isn't rested is blocked
   - a mercy-rule game ends early
   - season stats and standings reflect the seeded finished game
