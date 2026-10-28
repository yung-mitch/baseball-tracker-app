# MLLB — Phases 6 to 8: polish, personal Home, organizations

## Context
Phases 1 to 5 are on `main` (`origin` is the private GitHub repo `yung-mitch/baseball-tracker-app`). The app scores games, runs leagues, and shows standings, stats and a live game view. This spec adds the user's second round of requests (2026-10-27) to the old Phase 6 and orders the work in three phases:

| Phase | Theme | Size | Risk |
|---|---|---|---|
| 6 | Polish, bug fixes, CI | Medium | Low |
| 7 | A Home tab built around your team, and player search | Small | Low (app only) |
| 8 | Organizations above leagues, a role ladder, invites that cascade, switching leagues | Large | High (changes who can see and do what) |

The platform design (`2026-10-23-mllb-platform-design.md`) stays the base. Phase 6 there ("Quality and ops") becomes this Phase 6. Each phase gets its own plan in `docs/superpowers/plans/` and is built with the same subagent process as before.

**Requests, and where each lands**

| # | Request | Phase |
|---|---|---|
| 1 | Back buttons always there and always go back to the previous page | 6 |
| 2 | Move the in-play placement field lower so a home run to straight center can be marked | 6 |
| 3 | Home personalized to the user's team | 7 |
| 4 | Stats page player search | 7 |
| 5 | View and switch between multiple leagues | 8 |
| 6 | An admin level above the league commissioner (one organization, several leagues) | 8 |
| 7 | Roles as permissions, with invites that cascade down the hierarchy | 8 |

Phase 6 also keeps the original scope: GitHub Actions CI, a README rewrite, removal of unused template dependencies, and the web layout fixes.

## Rulings
Made on the user's behalf; each has its cost if wrong.

- **R1. Order is 6, 7, 8.** Phase 7 touches no database. Phase 8 changes the access model, so it goes last, on a clean base with CI behind it. [Cost: you wait longest for organizations.]
- **R2. Organizations are a new layer above leagues, named "Organization".** A league belongs to exactly one organization. [Cost: a second noun for users; hidden for single-league users by R9.]
- **R3. Two organization roles, `owner` and `admin`.** Owner acts as commissioner in every league of the organization. Admin acts as league admin in every league. Neither needs a league membership. [Cost: an organization admin cannot assign commissioners or touch billing.]
- **R4. Keep fixed roles; do not build custom per-user permissions.** The "levels as permissions" idea is met by a single role ladder with a rule for who may invite whom (R6). Custom roles stay possible later because every check goes through one set of helpers. [Cost: no one-off permission grants.]
- **R5. The ladder is org owner > org admin > commissioner > league admin > team manager > team admin > viewer.**
- **R6. Invite rule: you may invite your own staff tier or any tier below it, within your scope.** The exceptions are in Phase 8's table. Team viewers and team admins may now invite team viewers, with limits. League-wide viewers may not invite. [Cost: viewer invites widen who can read a team's data; the limits and staff revoke are the mitigation.]
- **R7. Back means "the screen before this one".** Never a fixed parent. [Cost: none known.]
- **R8. The player search is done in the app**, over the league's cached player list. [Cost: very large leagues would want a server search; not a youth-league size.]
- **R9. Existing and new single-league users never see "Organization".** Creating a league makes a hidden organization (named after the league) with the creator as owner. The Organization screens appear when someone owns or administers an organization with more than one league, or chooses "Add another league". [Cost: one extra row per league.]
- **R10. Home is personalized per active league, by the user's team roles in it.** No cross-league "all my teams" screen yet. [Cost: a parent with children in two leagues switches league to see each.]

## Global constraints
Everything in the Phase 4 and 5 plans' Global Constraints still applies. In short:
- Expo SDK 57; read https://docs.expo.dev/versions/v57.0.0/ before using an Expo API.
- The database is the authority; the app only hides or disables controls.
- Every new write path or changed permission gets pgTAP tests for each persona.
- No raw server text on screens; league-scoped query keys put the league id second.
- Each task updates the handbook pages it affects in the same commit. Decisions continue from D-67.
- Check commands: `npx tsc --noEmit`, `npm run lint`, `npx jest --maxWorkers=2`, `npx supabase db reset && npx supabase test db` (with the heap and worker settings in `docs/HANDOFF.md` §6).

---

## Phase 6 — Polish, bug fixes and CI

### 6.1 Back navigation (request 1)
**Problem.** Some screens have no back button, and some go to a fixed place. Reported case: Stats, then a team, then a player; Back lands on the Stats list, not the team.

**Rule (D-67).**
- Every screen that is not the first screen of a tab shows a back control.
- Back goes to the screen the user came from, whatever that was. The label is the previous screen's title where the platform shows one.
- A modal or form shows **Cancel** or **Close** and returns to where it opened.
- If there is no history (a deep link, a web reload), Back goes to the screen's logical parent, so it is never missing and never leaves the app.

**Work.**
1. Reproduce the reported case in the web build and write a failing navigation test first (expo-router's testing helpers). The cause is not known yet: candidates are how the stats stack pushes, hard-coded `headerBackTitle` values in `game/[id]/_layout.tsx`, and screens that use `replace`/`dismissTo` where `back` is meant.
2. Audit every stack (`stats`, `games`, `rosters`, `settings`, `home`, `game/[id]`, `league`, `new-game`, `onboarding`, `(auth)`) and every `router.replace`, `dismissTo` and `push` for the rule.
3. One shared pattern: a `BackButton` and a `goBackOr(parentHref)` helper in `src/lib/nav.ts`, used by every custom header (the in-play screen draws its own) and by every screen that can be opened from more than one place (the game overview opens from Home, Games, Stats and a push-in from the live feed).
4. Remove the fixed `headerBackTitle: 'Games'` on the game screens.
5. A test per stack: open a deep screen from two different parents and check Back returns to each parent.

### 6.2 In-play field placement (request 2)
**Problem.** Home plate sits 12 units above the bottom of the 260 by 190 drawing and the fence arc reaches up to y = 6. A home run to dead center is at the top edge, where the marker is clamped, and nothing exists beyond the fence to tap.

**Change (D-68).**
- Grow the drawing to 260 by 222. Home plate moves to y = 210. The fence keeps its radius, so its top is at y = 38, with a 32-unit "over the fence" band above it (lightly shaded, labeled for screen readers).
- Foul lines, bases and the fence scale from the new home plate point; nothing else changes.
- Stored values stay 0 to 1 over the drawing. Hit locations recorded before this change would shift slightly. There is no production data and no reader of these values yet (spray charts are not built), so no migration; the coordinate comments on `hit_locations` (in the migration that wrote them) are updated by a new comment-only migration.
- `describeField` gains "over the fence, center field" (and left or right) for taps in the band.
- Tests: a tap at the top center is not clamped and reads as "over the fence, center"; a tap at the fence's top edge reads as the outfield; the existing mapping tests keep passing on the new constants.

### 6.3 Web layout pass
Sweep every screen in the web build at 375, 768 and 1280 px width, in light and dark. Fix what the spec already names (the tab bar overlapping stack headers; horizontal scroll in the box score at 375 px) and whatever else the sweep finds. Screens that scroll sideways keep it inside their own table, never the page. Result: a short checklist added to `docs/handbook/testing.md`. Browser pane checks, not a device.

### 6.4 Unused dependencies
Nothing in `src` or `app.json` references: `expo-glass-effect`, `expo-image`, `expo-symbols`, `expo-device`, `expo-font`, `expo-web-browser`, `expo-constants`, `@expo/ui`, `expo-system-ui`, `react-native-reanimated`, `react-native-worklets`, `react-native-gesture-handler`. Several are peers of `expo-router` or `react-native-screens`. Remove them one group at a time; after each, run `tsc`, lint, Jest and a web export (`npx expo export --platform web`) and keep any that a peer needs. Record what stayed and why in `tech-stack.md`.

### 6.5 GitHub Actions CI (D-69)
`.github/workflows/ci.yml`, on pull requests to `main` and on pushes to `main`. Ubuntu runner, Node 24, `npm ci`, npm cache.
- **app job:** `tsc --noEmit`, `npm run lint`, `jest --maxWorkers=2`.
- **db job:** `supabase/setup-cli` pinned to the version in use, `supabase start` excluding the services the tests don't need, `supabase db reset`, `supabase test db`.
- **types job:** regenerate `src/lib/database.types.ts` from the local stack and fail if it differs from the committed file.
- **web job:** `npx expo export --platform web`, so a broken web bundle fails the build.
- Jobs run in parallel; concurrency cancels older runs of the same branch.
- **Needs the user:** turning on branch protection for `main` that requires these jobs (a GitHub setting I cannot change). The plan documents the exact settings.

### 6.6 README and docs
Replace the template README with: what MLLB is, run it locally (Docker, `supabase start`, `db reset`, `npm start`), seed logins, test commands, project layout, and a pointer to `docs/handbook/`. The handbook's overview, testing and README "Keeping it current" table are updated for the new workflow and CI.

### 6.7 Test-gap cleanup
One batched task for the minor findings listed in `docs/HANDOFF.md` §5 (Phase 4 and 5 carry-overs): missing persona cases, `stats-api` tests, the `40001` text on Pitch and Substitutions, the Home section gaps (past scheduled games and postponed games), and the small wording fixes. Fix real behavior gaps; do not chase style.

### 6.8 Manual checks
Web-only items from `docs/handbook/testing.md` are run in the browser pane by me (password reset on web, time zones on web, Phase 5 seed screens). Device items stay a list for the user: they cannot be run from here.

### Phase 6 tasks (order)
1. Back navigation (6.1). 2. Field placement (6.2). 3. Web layout pass (6.3). 4. Unused dependencies (6.4). 5. Test-gap cleanup (6.7). 6. CI (6.5). 7. README and docs (6.6). 8. Web manual checks (6.8). CI goes after the code tasks so its first run is on a clean tree.

---

## Phase 7 — A Home tab built around your team, and player search

### 7.1 Personalized Home (request 3, D-70)
**Who sees what.**
- A user with a team role in the active league (manager, team admin, or team viewer) sees **My team** at the top of Home.
- A user with several teams in the league gets a chip row to pick the team; the pick is remembered per device.
- League staff and users with no team keep the Phase 5 league Home. Staff who also have a team see My team first and the league sections below it.
- A user with no team and no staff role (a league viewer) sees the league Home unchanged.

**My team shows**
1. **Header card:** badge, name, record (W-L-T), rank, streak, runs scored and allowed, and a link to the team page.
2. **Next game:** date and time in the league's zone, opponent, venue, home or away; a "Live now" game replaces it and opens the live view.
3. **Upcoming:** the next 5 games after it, with the opponent, date and time.
4. **Recent results:** the last 5 final or forfeited games, W or L, and the score.
5. **Team stats:** top 3 in AVG (at least 1 PA), HR, RBI, and, for pitchers, ERA (at least 1 inning) and K. Each opens the player page. ERA keeps the "approximate" note.
6. **Pitcher availability** link for the team (Phase 5 board, filtered).

**Data.** No new database objects. The team ids come from the memberships the app already loads (`my_memberships`); the record from `v_standings`; the games from the games list filtered to the team; the leaders from `v_season_batting` and `v_season_pitching` filtered to the team. A pure function `buildTeamHome(...)` in `src/lib/home.ts` does the selection and ordering and is unit tested (including midnight and daylight-saving boundaries, a team with no games, and a team with no stats yet).

**States.** Loading, error (checked before empty), "No games yet", and the pull-to-refresh and invalidation rules from Phase 5 (a game ending refreshes the record and results).

### 7.2 Player search (request 4, D-71)
- A search field at the top of the Stats screen. It searches the league's players and teams.
- Matching ignores case and accents and splits the query into words, so "smith jo" and "jo smith" both find "Jo Smith". Names that start with the query rank first. Two characters minimum; at most 25 results.
- Each player result shows name, team badge and name, jersey number, position and an "Inactive" tag when relevant, and opens the player page. A team result opens the team page.
- Source: one shared hook, `useLeaguePlayers()` (the player list the Stats screen already fetches, extended with the current season's team, jersey and position from roster entries). Search is a pure function in `src/lib/player-search.ts`. No server calls per keystroke.
- States: loading, error, "No players match", and the field clears and refocuses sensibly on a league switch.

### Phase 7 tasks (order)
1. `buildTeamHome` and `useLeaguePlayers` plus `player-search` (pure logic and hooks, with tests). 2. My team on Home. 3. Search on Stats. 4. Handbook, plus a final review pass.

---

## Phase 8 — Organizations, a role ladder and invites that cascade

### 8.1 Model (D-72)
**New tables**
- `organizations`: `id`, `name` (1 to 100 characters, trimmed), `slug` (unique), `created_by`, `created_at`, `updated_at`, `deleted_at`.
- `organization_memberships`: `organization_id`, `user_id`, `role` in (`owner`, `admin`), unique `(organization_id, user_id)`.
- `leagues.organization_id` (required, references `organizations`).

**Migration of existing data.** Each existing league gets an organization with the league's name; its commissioners become that organization's owners. Written to work on a database that already has data, even though local data can be reset.

**Effective league role.** `private.league_role(league)` returns the higher of the caller's direct league role and the role mapped from the organization (owner as `commissioner`, admin as `league_admin`). Every policy and RPC already asks that helper, so the change flows through; the work is in proving it with tests. Super admin is unchanged. Last-commissioner guards still count direct commissioners only.

**Billing.** Stays on the league's account, writable by commissioners (so by organization owners) and super admins.

### 8.2 RPCs
- `create_organization(p_name)`: caller becomes owner.
- `create_league(p_name, p_timezone, p_organization default null)`: with no organization it creates a hidden one named after the league (R9). With one, the caller must be its owner or admin. The creator is also a direct commissioner of the new league, as today.
- `set_organization_role`, `remove_organization_member`: owners only; the last owner cannot be demoted or removed.
- `my_memberships` gains, per league: `organization_id`, `organization_name`, the effective role and its source (`direct` or `organization`), and the user's organization role list.
- `league_members` also lists organization staff who act in the league, marked as inherited and not editable there.
- Organization rename and league move between organizations: owners only (moving a league is a staff-checked RPC `move_league`; out of scope unless the plan finds it cheap).

### 8.3 The ladder and who may invite whom (D-73, D-74)

| Role | Scope | May issue |
|---|---|---|
| Organization owner | Organization | org owner, org admin; any league or team role in its leagues |
| Organization admin | Organization | org admin; `league_admin`, league `viewer`, `manager`, `team_admin`, team `viewer` (not `commissioner`, not owner) |
| Commissioner | League | `commissioner`, `league_admin`, `viewer`, `manager`, `team_admin`, team `viewer` (as today) |
| League admin | League | `league_admin`, `viewer`, `manager`, `team_admin`, team `viewer` (as today) |
| Team manager | Own team | `team_admin`, team `viewer` (as today) |
| Team admin | Own team | team `viewer` (**new**) |
| Team viewer | Own team | team `viewer` (**new**) |
| League viewer | League | nothing |

**Limits on invites issued by a team admin or team viewer:** at most 10 uses, an expiry of at most 14 days, and at most 20 open invites each. League staff and the team manager see who issued each invite and can revoke any invite for their team. Organization invites (owner or admin) are issued only by organization owners.

**Schema for invites.** An invite's scope becomes one of organization, league or team: `invites.organization_id` is added, `league_id` becomes nullable, and a CHECK allows exactly one valid scope and role combination. `create_invite` and `redeem_invite` learn the organization scope; `private.can_issue_invite` implements the table above. Redeeming an invite for a role you already hold or exceed changes nothing (and says so).

### 8.4 App
- **League switcher (request 5, D-75).** The league name in the Home header opens a switcher listing every league the user can reach, grouped by organization, with their role in each. The Settings switcher stays. Switching resets the tabs, as today.
- **Organization screens** (shown to owners and admins of organizations with more than one league, or after "Add another league"): the organization's leagues with a one-tap switch, "Add another league", organization members and roles (owners only), organization invites. In Settings under the league entry.
- **Invites screen** lists exactly the roles `canInviteTo` allows by the ladder, with the viewer limits explained.
- **Permissions in the app.** `computePermissions` takes the effective league role, so every gated screen follows. `usePermissions` exposes the organization role for the new screens.
- Onboarding keeps "Create a league" and "Join with invite code"; the first league silently gets its organization (R9).

### 8.5 Tests
- The permission matrix (`06_permission_matrix_test.sql`) gets organization rows for every capability: org owner, org admin, a user with both an organization role and a direct role, a member of another organization, a user in a sibling league of the same organization.
- Every row of the invite table above, both ways (allowed and refused), plus the viewer limits.
- Migration test: existing leagues get organizations; commissioners become owners.
- Last-owner guard, last-commissioner guard, soft-deleted organization handling (documented gap, as for leagues).
- App: switcher grouping, organization screens by role, invites screen options per role, `computePermissions` with organization roles.

### Phase 8 tasks (order)
1. Schema, migration of existing data, and `private.league_role` (DB, with the matrix). 2. Organization RPCs and `my_memberships` (DB). 3. Invites: scope, ladder and viewer limits (DB). 4. App: permissions, memberships types and the league switcher. 5. App: organization screens. 6. App: invites screen. 7. Handbook and a final whole-branch review with rolled-back probes for every persona.

## Out of scope
- Custom per-user permissions or custom roles (R4).
- An "all my teams across leagues" Home (R10).
- A server-side player search (R8).
- Deleting organizations or leagues; billing or payments; pitcher win, loss and save.
- Hosted deployment (Supabase project, web hosting, store builds). Phase 6 stops at CI. It needs its own decision: app identifiers, a hosted project, and where the web build is served.

## Risks to watch
- **Phase 8 widens access.** Every helper that returns a role is a place a leak could hide. The final review for Phase 8 must probe each persona against each table, not only read code.
- **Viewer-issued invites** let a parent share their team's data. The limits and revoke rights are the controls; watch for abuse before loosening them.
- **Back navigation** differs between native stacks and the web history; test both, not just the web.
