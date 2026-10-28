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
- **R2. Organizations are a new layer above leagues, named "Organization".** A league belongs to exactly one organization. [Cost: a second noun for users; hidden for single-league users by R9.] *Revised by G2: organizations are always visible.*
- **R3. Two organization roles, `owner` and `admin`.** Owner acts as commissioner in every league of the organization. Admin acts as league admin in every league. Neither needs a league membership. [Cost: an organization admin cannot assign commissioners or touch billing.] *Revised by G1: a third role, viewer.*
- **R4. Keep fixed roles; do not build custom per-user permissions.** The "levels as permissions" idea is met by a single role ladder with a rule for who may invite whom (R6). Custom roles stay possible later because every check goes through one set of helpers. [Cost: no one-off permission grants.]
- **R5. The ladder is org owner > org admin > commissioner > league admin > team manager > team admin > viewer.**
- **R6. Invite rule: you may invite your own staff tier or any tier below it, within your scope.** The exceptions are in Phase 8's table. Team viewers and team admins may now invite team viewers, with limits. League-wide viewers may not invite. [Cost: viewer invites widen who can read a team's data; the limits and staff revoke are the mitigation.] *Revised by G6 and G9.*
- **R7. Back means "the screen before this one".** Never a fixed parent. [Cost: none known.]
- **R8. The player search is done in the app**, over the league's cached player list. [Cost: very large leagues would want a server search; not a youth-league size.]
- **R9. Existing and new single-league users never see "Organization".** Creating a league makes a hidden organization (named after the league) with the creator as owner. The Organization screens appear when someone owns or administers an organization with more than one league, or chooses "Add another league". [Cost: one extra row per league.] *Dropped by G2.*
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

The user settled these decisions in a review on 2026-10-28. They replace rulings R2, R3, R6 and R9 where they differ.

| # | Decision |
|---|---|
| G1 | Organization roles are **owner** (acts as commissioner in every league of the organization), **admin** (acts as league admin) and **viewer** (acts as league viewer). |
| G2 | **An organization is required and always visible.** Every league belongs to one. There are no hidden organizations; R9 is dropped. |
| G3 | **Leagues never move between organizations** in this phase. |
| G4 | Creating a league: onboarding creates an organization and its first league together. After that, only the organization's owners and admins add leagues. Any signed-in user may create a new organization. |
| G5 | **Permissions are per scope.** One person can be owner in one organization, a viewer in another and a league commissioner in a third. Every check uses the role for the exact organization, league or team involved; nothing uses a "highest role anywhere". |
| G6 | Viewer invites: a team viewer may issue **single-use** team viewer invites. A team admin may issue team viewer invites of up to 10 uses lasting up to 14 days. Each person may have at most 20 open invites. A per-team setting, **on by default**, lets the manager or league staff turn viewer-issued invites off. League and organization viewers cannot invite anyone. |
| G7 | **Billing belongs to the organization.** An organization account replaces each league's account; owners (and super admins) see and edit it. |
| G8 | A league no longer needs its own commissioner. The guard moves up a level: **an organization always has at least one owner.** |
| G9 | Organization invites and role changes follow the ladder. Owners may grant owner, admin or viewer. Admins may grant admin or viewer, and never touch owners. Viewers grant nothing. |
| G10 | **The app remembers an active organization and an active league inside it.** Organizations are switched only in Settings. Leagues are switched from a header control on the Home, Games and Stats tabs, which lists only that organization's leagues. Each organization remembers its last league. An organization with no reachable league shows "Add your first league" to owners and admins. |
| G11 | **A richer seed** (8.6). |

### 8.1 Model (D-74)
**New tables**
- `organizations`: `id`, `name` (1 to 100 characters, trimmed), `slug` (unique), `created_by`, `created_at`, `updated_at`, `deleted_at`.
- `organization_memberships`: `organization_id`, `user_id`, `role` (one of `owner`, `admin`, `viewer`), unique on `(organization_id, user_id)`.
- `organization_accounts`: 1:1 with the organization, with the fields `league_accounts` has today (plan, billing contact name and email, status). Readable and writable by organization owners and super admins only.

**Changed tables**
- `leagues.organization_id`: required, references `organizations`, and cannot change after insert (G3).
- `league_accounts` is retired. Its data moves to the owning organization's account, and the table is dropped once nothing reads it.
- `teams.viewer_invites_enabled`: boolean, default true (G6).

**Migrating existing data**
- Each existing league gets an organization with the league's name.
- That league's commissioners become the organization's owners.
- Its `league_accounts` row becomes the organization's account.
- The migration must work on a database that already holds data.

**Effective league role.** `private.league_role(league)` returns the higher of two roles:
- the caller's direct league role;
- the role mapped from the caller's role in that league's organization: owner maps to `commissioner`, admin to `league_admin`, viewer to `viewer`.

Every policy and RPC already asks this helper, so the change flows through. The work is proving it with tests. Super admin is unchanged.

**Guards**
- The last-commissioner guards are removed (G8).
- An organization's last owner cannot be demoted, removed or leave.

### 8.2 RPCs
- **`create_organization(p_name)`**: the caller becomes owner. This also creates the organization's account.
- **`create_organization_with_league(p_org_name, p_league_name, p_timezone)`**, used by onboarding. One transaction: the caller becomes organization owner and the league's commissioner, and the league gets its default ruleset and current season, as `create_league` does today.
- **`create_league(p_organization, p_name, p_timezone)`**: organization owners and admins only. The creator is also the new league's direct commissioner. The old `create_league(p_name, p_timezone)` signature is dropped.
- **`set_organization_role` and `remove_organization_member`**: follow G9 and the last-owner guard.
- **`my_memberships`** returns:
  - organizations: `{id, name, role}` for each organization the user has any role in, including through a league or team;
  - per league: `organization_id`, the effective role, and its source (`direct` or `organization`);
  - teams as today.
- **`league_members`** also lists organization members who act in the league, marked as inherited and not editable there.
- **`organization_members(p_org)`**: the member list for the Organization screen.

### 8.3 Invites (D-75)
An invite's scope becomes one of three: organization, league or team. Schema changes:
- `invites.organization_id` is added and `league_id` becomes nullable.
- A CHECK allows exactly one valid combination of scope and role.

`private.can_issue_invite` implements this table:

| Role | Scope | May issue |
|---|---|---|
| Org owner | Organization | org owner, org admin, org viewer; any league or team role in its leagues |
| Org admin | Organization | org admin, org viewer; `league_admin`, league `viewer`, `manager`, `team_admin`, team `viewer` |
| Org viewer | Organization | nothing |
| Commissioner | League | `commissioner`, `league_admin`, `viewer`, `manager`, `team_admin`, team `viewer` |
| League admin | League | `league_admin`, `viewer`, `manager`, `team_admin`, team `viewer` |
| Team manager | Own team | `team_admin`, team `viewer` |
| Team admin | Own team | team `viewer` (up to 10 uses, up to 14 days), only while `viewer_invites_enabled` |
| Team viewer | Own team | team `viewer` (single use, up to 14 days), only while `viewer_invites_enabled` |
| League viewer | League | nothing |

**Caps and visibility**
- Anyone may hold at most 20 open (unexpired, unrevoked, unused) invites.
- The team's manager, league staff and organization owners and admins can see and revoke any invite for their scope, and see who issued it.

**Redeeming**
- Redeeming an invite for a role you already hold or exceed in that scope changes nothing, and says so.
- Turning `viewer_invites_enabled` off makes open viewer-issued invites for that team unredeemable.

### 8.4 App (D-76)
- **Active context (G10).** `LeagueProvider` becomes an active organization plus an active league. Both are stored per user. The last league is remembered per organization.
  - Switching organization (Settings, then Organization) picks that organization's last league, or its first reachable league.
  - Switching either resets the tabs, as today.
- **League switcher.** The league name, with ▾, in the header of Home, Games and Stats. It opens a sheet listing the active organization's leagues the user can reach, with their role in each. With only one league it is plain text.
- **Settings, then Organization:**
  - the organization picker (only when the user is in more than one);
  - the leagues list, with "Add a league" for owners and admins;
  - members and roles;
  - organization invites;
  - billing (owners; this replaces the league Account screen);
  - "Create an organization".
- **Onboarding.** "Create your organization" takes an organization name, a first league name and a time zone. "Join with invite code" is unchanged.
- **Team settings.** A "Viewers can invite viewers" switch for the manager and league staff.
- **Invites screen.** It offers exactly the roles `canInviteTo` allows by the ladder, with the caps explained.
- **Permissions.** `computePermissions` takes the active organization's role and the effective league role. `usePermissions` exposes `organizationRole`.

### 8.5 Tests
- **Permission matrix (`06_permission_matrix_test.sql`).** Add an organization owner, admin and viewer for every capability.
- **The mixed user (G5).** Owner of organization X, viewer in a Shelbyville league, commissioner of Springfield Minors. Assert each capability in each of the three organizations. The same persona appears in the app's permission tests.
- **Invites.** Every row of the invite table, allowed and refused; the caps; the per-team switch; redemption no-ops.
- **Migration and guards.**
  - Existing leagues get organizations, commissioners become owners, and accounts move.
  - The last-owner guard holds.
  - A league can never change organization.
- **App.**
  - Organization switch versus league switch, including the remembered league per organization.
  - The switcher appears only on Home, Games and Stats.
  - The empty-organization state.
  - Onboarding creates both an organization and a league.
  - The organization screens by role.

### 8.6 Seed (G11)
All existing logins keep working with password `devtest123`. The seed is a fixed script, so every reset gives the same data, scored through the real RPCs.

- **Springfield Little League** (organization)
  - **People:** `commish@` (owner), `orgadmin@` (admin), `orgviewer@` (viewer). `super@` stays super admin.
  - **Majors** (today's league, all 5 teams):
    - at least 12 final games over the past 3 weeks, so each team plays 4 or 5;
    - varied scores, including one extra-innings game and one mercy game;
    - hits of every kind, walks, strikeouts, steals, wild pitches, errors with fielding credits, sac flies and pitching changes;
    - pitch counts that leave a mix of resting and available pitchers.
  - **Also in Majors:**
    - the existing forfeit;
    - the existing live game (1st inning);
    - a nearly finished game: bottom of the 6th, the home team trailing by 1, 2 outs, the tying run on second.
  - **Minors:** 2 teams, `minors.commish@` as direct commissioner, 2 or 3 finals and a few scheduled games.
- **Shelbyville Little League** (organization): owner `dev-test1@`; 1 league with 2 teams, 2 or 3 finals.
- **Mixed user:** `mixed@`, owner of a tiny organization "Ogdenville LL" (1 league, 1 team), viewer in Shelbyville's league, commissioner of Springfield Minors.

### Phase 8 tasks (order)
1. Schema: organizations, memberships and accounts; the migration of existing data; `private.league_role`; guards (DB, with the matrix).
2. Organization RPCs, `my_memberships` and `league_members` (DB).
3. Invites: scopes, the ladder, caps and the team switch (DB).
4. Seed (8.6), and the docs that list seed logins.
5. App: memberships types, permissions, and the active organization plus league context.
6. App: the league switcher on Home, Games and Stats; organization switching in Settings; the empty-organization state.
7. App: the Organization screen (leagues, members, invites, billing), onboarding, the team viewer-invite switch and the invites screen by ladder.
8. Handbook, then a final whole-branch review with rolled-back probes for every persona, including the mixed user.

## Out of scope
- Deleting organizations or leagues.
- Moving a league between organizations (G3).
- Real payments; billing stays stored details at the organization level.
- Custom per-user permissions beyond the role ladder (R4).
- A "my teams across organizations" view (R10).
- A server-side player search (R8).
- Pitcher win, loss and save.
- Hosted deployment (a Supabase project, web hosting, store builds). This needs its own decision: app identifiers, a hosted project, and where the web build is served.

## Risks to watch
- **Phase 8 widens access.** Every helper that returns a role is a place a leak could hide. The final review for Phase 8 must probe each persona against each table, not only read code.
- **Viewer-issued invites** let a parent share their team's data. The limits and revoke rights are the controls; watch for abuse before loosening them.
- **Back navigation** differs between native stacks and the web history; test both, not just the web.
