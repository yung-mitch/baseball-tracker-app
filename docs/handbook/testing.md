# Testing

Last verified: 2026-10-30 against 7f9f4d3

This page covers how to run the app locally, how to run every test suite, how to write new tests, and what still has to be checked by hand.

## One-time setup

1. **Node.js 24.** On Windows, if upgrading Node through the MSI installer fails (error 1603), install the ZIP build instead.
2. **Docker Desktop**, running. The whole backend runs in Docker.
3. Install dependencies: `npm install`
4. Start the local backend: `npx supabase start`. The first run downloads images and takes a few minutes. When it finishes, it prints the local URLs and keys.
5. Make sure `.env.development` has `EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321` and the local anon key printed by `npx supabase status`. That key is the public local demo default, not a secret. `.env.development` is not git-ignored (only `.env` and `.env*.local` are), so it may be committed **only** while it holds just those local demo values; whether to commit it is the product owner's call. Never put a hosted project's keys in it: use a git-ignored `.env.local` for those.

## Everyday commands

| What | Command | Notes |
|---|---|---|
| Start the backend | `npx supabase start` | API 54321, DB 54322, Studio 54323, Mailpit 54324 |
| Stop the backend | `npx supabase stop` | |
| Rebuild the DB from scratch | `npx supabase db reset` | Reapplies every migration and `supabase/seed.sql`. Local data can be reset freely. |
| Run the app | `npm start`, then press `i` / `a` / `w`, or `npm run web` | Signs in against the local backend |
| Type check | `npx tsc --noEmit` | Must be clean |
| Lint | `npm run lint` | Must be clean |
| App tests | `npm test` | Jest. Includes the handbook drift check. |
| One test file | `npx jest src/lib/__tests__/permissions.test.tsx` | Fast loop while working |
| Database tests | `npx supabase test db` | pgTAP files in `supabase/tests/`. Needs the backend running. |
| Regenerate DB types | `npx supabase gen types typescript --local > src/lib/database.types.ts` | After any migration |

**A change is ready when all four are green:** `npx tsc --noEmit`, `npm run lint`, `npm test`, and `npx supabase test db`.

## Seed logins

`supabase/seed.sql` is a fixed script (D-79): every reset gives the same data, and every game is scored through the real RPCs as its scorer. A reset takes about two minutes. It creates:

- **Springfield Little League**, with two leagues:
  - **Springfield Majors**: five teams (tigers, hawks, bears, sharks, eagles), 12 finals over the past three weeks (one in 7 innings, one ended by the mercy rule), a forfeit, a postponed game, six scheduled games and an archived "2025 Season".
  - Its two **live games**: Eagles 1 at Sharks 0 in the bottom of the 1st, and Bears 3 at Hawks 2 in the **bottom of the 6th**, two out, the tying run on second.
  - **Springfield Minors**: two teams, two finals and three scheduled games.
- **Shelbyville Little League**: one league, two teams, two finals.
- **Ogdenville LL**: one league, one team.

The full list of games is under "Seed data" in [Data model](data-model.md). The password for every account is `devtest123`, and all of them are `@example.test` addresses:

| Account | Persona |
|---|---|
| `super@` | Super admin |
| `commish@` | Owner of Springfield Little League (and Majors commissioner) |
| `orgadmin@` | Admin of Springfield Little League: league admin in Majors and Minors |
| `orgviewer@` | Viewer of Springfield Little League: viewer in Majors and Minors |
| `leagueadmin@` | League admin of Springfield Majors |
| `viewer@` | Viewer of Springfield Majors |
| `manager.<team>@`, for example `manager.tigers@` | Team manager of that Majors team |
| `scorer.<team>@`, for example `scorer.hawks@` | Team admin (scorer) of that Majors team |
| `minors.commish@` | Commissioner of Springfield Minors |
| `mixed@` | Owner of Ogdenville LL, viewer in Shelbyville Majors, commissioner of Springfield Minors; nothing in Springfield Majors (G5) |
| `dev-test1@` | Owner of Shelbyville Little League; also a Springfield Majors commissioner |
| `dev-test2@`, `dev-test3@` | No league, so they see onboarding |

Use these to check role-gated behaviour. For example, a viewer sees "View only" and no scoring controls, and a scorer of the away team can't score a game whose scorer team is the home team.

## What each suite covers

### Database (pgTAP, `supabase/tests/`)

| File | Covers |
|---|---|
| `00_harness_test.sql` | Smoke test: the `pgcrypto` extension is installed and `gen_random_uuid()` returns distinct values. (There are no shared helpers: each test file sets up its own signed-in user.) |
| `01`–`05` | Identity and rules, game setup, the event spine, play resolution, stats views |
| `06_permission_matrix_test.sql` | Who can read and write what, for every persona, the organization owner, admin and viewer included (since `20261028000400`) |
| `07`–`10` | Scoring RPCs: pitches, plays, undo, substitutions, ending a game |
| `11`–`13` | League tenancy schema, membership and invite RPCs, Phase 1 hardening |
| `14_phase2_db_test.sql` | Member directory, invite list, profile rename, roster rules across seasons |
| `15_phase3_carryovers_test.sql` | `league_id` pinned on rulesets and seasons, legacy function hygiene, same-league lineup and substitution players, team-in-game for substitutions and pitching appearances |
| `16_phase3_league_ops_test.sql` | `set_current_season` and `archive_season` per persona, the archived-season guard, every row of the game status transition table, forfeit winners, the lineup lock for postponed, cancelled and forfeited games, the ruleset snapshot on insert, `transfer_player`, `save_lineup` |
| `17_league_settings_guard_test.sql` | `leagues_settings_guard`: offset, lower-case and unknown time zones and blank, whitespace-only or over-long names are refused (staff and postgres alike), and the name is stored trimmed; staff can change both; manager, team admin, viewer and another league's member still change nothing; `create_league` and direct inserts get the same rules |
| `18_ruleset_rules_test.sql` | The ruleset value checks: each mercy (run difference 1 to 99), pitch-limit and rest-ladder refusal and its boundaries (`23514`), on update and on insert, for staff and postgres; commissioner, league admin and super admin can update and add a ruleset, and staff can make a new one current; manager, team admin, viewer and another league's member change nothing and cannot insert into the league; a legacy bad ladder still allows a soft delete but can't be written back; `create_league`'s default, the seed's ladder and every existing ruleset pass |
| `19_team_details_test.sql` | The team and coaching staff checks: each refusal and its boundaries (`23514`: team name 1 to 60 after trimming, short name 1 to 8, abbreviation `^[A-Z0-9]{1,4}$`, colours; staff name 1 to 80, title 1 to 60, email shape and 254 limit, phone characters and 30 limit), on update and on insert (a staff insert and, by a commissioner whom RLS allows, a team insert); the team's manager, a league admin, a commissioner and a super admin each update the team and add, edit and soft delete its staff; the team's team admin, another team's manager, a viewer and another league's member change nothing and cannot add staff; the seed's values pass |
| `20_players_rosters_test.sql` | The player and roster entry checks: each refusal and its boundaries (`23514`: first and last name 1 to 40 after trimming, jersey `^[0-9]{1,3}$` with `"00"` kept distinct from `"0"`, position in the list), on update and on insert, for the manager, a commissioner and postgres. Who may write: the team's manager adds a player, rosters one on their own team in the current season, edits and (re)activates that entry and edits a player active on it; league staff (league admin, commissioner, super admin) edit any player and entry, past and archived seasons included, roster into past seasons and onto a second team. Refused: the team's team admin, another team's manager (including a poach), a viewer and another league's member (0 rows or `42501`); the manager in a past season (`42501`), adding to an archived one (`55000`), editing an archived entry (`42501`), and editing a player only on a past roster or inactive on theirs (0 rows); staff adding to an archived season (`55000`) |
| `21_game_schedule_test.sql` | The schedule writes: the venue check (`23514`: null or 1 to 80 characters after trimming; `''` and blanks refused) on update and insert, for staff and postgres; league admin, commissioner and super admin schedule a game with no snapshot (the snapshot and the home scorer are filled in), and a commissioner edits the time and venue, postpones, reschedules (status and time in one update), cancels, restores, forfeits with a winner (and is refused without one), corrects a forfeited and a final game's venue, and reopens a final game; the guard's exact "a game cannot move from …" text the app matches; the scorer team's manager and team admin (`42501`), a viewer and another league's member (0 rows) change nothing, and none of them can schedule a game |
| `22_reopen_lineup_guard_test.sql` | Reopening: after a commissioner reopens a final game its old `game_end` is undone (not deleted), the count is unchanged, the next Undo takes back the last pitch, and ending again writes a fresh `game_end`; a league admin and a super admin reopen too, with `game_end` stamped; a scorer who is not staff (the scoring team's team admin or manager) cannot reopen (`42501`), and a viewer's and another league's member's reopen match no row; a reopen by postgres stamps too, and other moves stamp nothing. Team changes: refused with `55000` (exact text pinned) while the game has lineups, for staff (a league admin too) and postgres, swaps included; the same teams again, other columns and a game without (or with cleared) lineups are allowed; a caller the rules refuse still gets `42501` first. Both trigger functions pin `search_path` and are not executable by clients |
| `23_lineups_start_test.sql` | Lineups and starting, persona by persona (the mirror `canEditLineup` and `canScoreGame` follow): each team's manager and team admin save only their own lineup, even when their team scores (the home manager is refused `42501` on the away lineup; D-43), and commissioner, league admin and super admin any; with the away team scoring, its team admin still can't edit the home lineup; `save_lineup` with `[]` clears a lineup, and a viewer and another league's member cannot (`42501`). `start_game`: a viewer, the non-scoring team's staff and another league's member get `P0002`; the scorer team's manager starts it, after which its lineups lock (`55000`, clearing too) and a second start is `55000`; the scorer team's team admin, a league admin and a super admin each start one too; a lineup without a pitcher is `22023` and the game stays scheduled |
| `24_lineup_eligibility_test.sql` | The final review fixes (`20261025000900`). The reviewer's probe: save the home lineup with X, transfer X to the away team, then the away lineup can't use X (`22023`) and the game can't start (`55000`) until the home lineup is fixed, after which it starts. `save_lineup` refuses a player on no roster, on the other team's, with an inactive entry or soft-deleted (`22023`) for each persona that may edit; `start_game` refuses a player in both lineups (`55000`). A postponed game's lineup can be cleared by its editors (`[]` or a delete) but not set (`55000`) or added to (`42501`); a viewer and another league's member can't clear it; then its teams can change. A cancelled game's can't be cleared. An archived season's game: no lineup write, no start (`start_game` and a plain update, postgres too, `55000`), but postpone and reschedule still work. The ruleset snapshot is taken again at the start (by a non-staff scorer's `start_game` and by a plain staff update) and an in-progress game keeps it after a later edit. The new helpers and trigger functions pin `search_path` |
| `25`–`29` | Phase 4: integrity fixes, the version guard (`40001`), baserunning events, the pitch limit, rest days and rest overrides, the end-of-game suggestion and forfeits. Phase 6 closed the Phase 4 gaps: the `LIN` cases for a league admin and a super admin (a start with an off-roster lineup player in `25`, a stale `p_expected_slots` and a save from the current one in `26`); in `27`, undo of a run-scoring wild pitch (state, score and linescore exactly as before) and a caught stealing for the third out between batters (no plate appearance for the batter due up, `inning_end`, undo back to the exact state); in `28`, `substitute` with a rest-override reason from a viewer and another league (`P0002`) and a super admin (succeeds, row in his name), and direct inserts into `pitcher_rest_overrides` by a viewer and another league (`42501`) and a super admin (allowed); in `29`, a super admin forfeiting a suspended and a final game (the `game_end` kept) |
| `30_pitch_credit_test.sql` | Who threw each pitch (D-56): the final review's probe (limit 3, three balls, a mid-at-bat change, three strikes from the reliever) gives each pitcher 3 in `get_game_state`, `pitcher_game_pitches`, `v_pitch_pitcher`, `v_pitching_stats` (the strikeout goes to the reliever since D-61) and `v_pitcher_workload`; the reliever reaches his own limit on that batter; bringing the first pitcher back names his own count; rest days from the corrected count (`game_pitcher_rest`); undoing the reliever's pitches and the change gives every pitch back to the first pitcher; `end_game` with an at-bat open leaves it uncharged (D-52); a viewer reads the view, another league does not |
| `31_fielding_credits_test.sql` | Fielding credits on `record_ball_in_play` and `record_runner_event` (D-57): "6-3 ground out", "E6 reach on error", "caught stealing 2-6" and "advance_on_error E1" write the credits in order to the players holding those positions; `22023` for a position outside 1–9, an unknown credit or `error_type`, an empty position, more putouts than outs, an error play with no error credit and a non-array `p_fielding`, with nothing written; "undo drops the credits" from `v_fielding_stats`; an error credit makes the run unearned; `p_fielding` null writes none; the fielders follow substitutions and the half's fielding team; position 1 is the reliever after a pitching change and the starter again once it is undone; the scorer team's staff and league staff may send credits, a viewer, the other team's manager and another league are refused |
| `32_standings_test.sql` | Game totals, standings and team season stats (D-58, D-59), on seven games built with the scoring RPCs: "final W/L/T and pct", "gb vs leader", "home/away split", "streak W2 then L1", "forfeit counts W/L, not runs" (a scheduled forfeit and a started one whose runs are kept in `v_game_totals`), "in-progress game not in standings", "team with roster entry but no games" (`gp` 0, `pct` null, rank last), a deleted team has no row; "v_game_totals hits and errors match v_linescore" and an undone error play adds no error; "avg and team_era over two games", then the season, where a forfeit's plays count but not its runs; a viewer sees every row, "another league sees no rows" in all three views; anon reading any of them is `42501`; "streak across a forfeit" (two forfeit wins and a played win make W3) |
| `33_season_stats_test.sql` | Player season and career stats, 9.16(h) walks and pitcher eligibility (D-60 to D-63), on games built with the scoring RPCs: the "9.16(h) attribution table" (changes at 2-0 then a single, 2-1 then a walk, 1-1 then a walk, 3-2 then a strikeout, with `bf`, `h`, `bb`, `k` and `pitches` for both pitchers); "game logs carry opponent and is_home", every status; "season batting sums two final games", "in-progress game not in season batting", "forfeited game plays count", "qualified threshold edge" (exactly 2 × gp qualifies, one PA fewer doesn't), "transfer gives two season rows", "season fielding from credits" (an undone credit adds nothing), season pitching with `gs` and `qualified`; "career sums two seasons"; "eligibility today" (a game yesterday with a 1-day rest tier: not available today, eligible tomorrow), "never pitched is available", a 0-pitch starter, no rows for an archived season; security invoker and select-only grants, and anon reading any of the views (or `v_pitching_stats`) is `42501`; `v_pitching_stats` orders the pitcher at the result before its `limit 1` (`20261028000200`); a viewer reads the views, another league sees no rows in each |
| `34_live_feed_test.sql` | The play-by-play view and Realtime (D-66), on a game built with the scoring RPCs: `v_play_by_play`'s columns in order, security invoker and select-only, anon refused (`42501`); "play-by-play order and score" (the live events in `seq` order with their results, outs, `runs_scored` and running `score_home`/`score_away`; halves, batters and the fielding team's pitcher); "undone event absent" (an undone home run is no row and adds no run); "fielding text 6-4-3 and E6", null with no credits; "substitution row" and a baserunning row; "game_events in supabase_realtime publication"; a viewer and the commissioner see every row, "another league sees no rows" |
| `35_game_state_before_start_test.sql` | `get_game_state` on a scheduled and a postponed game (`20261028000300`): it returns a state with status, no batter, on-deck or in-the-hole, no open at-bat, 0 outs and a 0-0 score, as a viewer. |
| `36_organizations_test.sql` | Organizations and the effective league role (`20261028000400`, D-74, D-78): the tables, columns and value checks; "migration of existing league" (a league made the old way, run through `private.migrate_leagues_to_organizations` again: an organization named after it with its slug, its two commissioners and only they as owners, a default account (since `20261028000500` dropped `league_accounts`, nothing is copied); a league with no commissioner gets an ownerless organization with a default account; a second run does nothing); the transitional default for a direct insert; onboarding (`create_organization_with_league`) makes the caller owner of the new organization; "organization_id immutable" (postgres and a super admin refused); "league_role folds org role" (owner → commissioner, admin → league_admin, viewer → viewer, and a higher direct role wins), with invites, team management, scoring and profile visibility following; "accounts owner-only" (an org admin, an org viewer, a direct commissioner and a manager read and edit none; the owner can't change the plan; a super admin can); no client writes to organizations or memberships; the "mixed user matrix" of Review Focus 1 (owner of Ogdenville, viewer in Shelbyville, commissioner of Springfield Minors: manages, reads only, manages, and sees nothing of Springfield Majors or the Springfield organization); "other org sees nothing"; G8, the last direct commissioner may step down and leave. `06_permission_matrix_test.sql` has the organization owner, admin and viewer for every capability row too. |
| `37_org_rpcs_test.sql` | The organization RPCs (`20261028000500`, D-77, D-78): the eight RPCs' attributes and grants, the old `create_league(name, tz)` and `league_accounts` gone, the column grants on `organization_accounts` (an owner cannot rewrite `organization_id` or `created_at`); every RPC refused when not signed in; `my_memberships` shape for the mixed user (Ogdenville through the organization, Shelbyville and Springfield Minors directly, never Majors), an owner, an org admin with a higher direct role, a team viewer, nobody, a super admin, and a soft-deleted organization's owner and league member; "a soft-deleted organization grants nothing"; `create_organization` (trim set, 1 to 100 characters, account, owner; any signed-in user); `create_organization_with_league` (both rows, owner and commissioner, ruleset and season, default time zone, and "a failure leaves nothing behind"); `create_league` for owner, admin and super admin, refused for an org viewer, a commissioner with no organization role, every league and team role, another organization's owner, a soft-deleted or unknown organization, and per organization for the mixed user; `set_organization_role` and `remove_organization_member` by the G9 ladder for every persona (an admin cannot grant owner or touch an owner); "last owner" (demote, remove and self-leave refused with the pinned phrase, a super admin included, then allowed once there is a second owner); a removed organization member keeps their direct league role; `organization_members` (emails for owners, admins and super admins only; refused for non-members); `league_members` inherited rows (mapped role and organization, both roles shown, none from a soft-deleted organization). |
| `38_invite_ladder_test.sql` | The invite ladder (`20261028000600`, D-75): `invites.organization_id`, nullable `league_id`, the new `create_invite` signature (old one gone) and grants; every invite RPC refused when not signed in; the spec 8.3 table as a data-driven matrix of allowed and refused (42501) cases for every persona, including cross-organization, cross-league and cross-team attempts and the mixed user; scope-shape errors (22023, P0002); the caps (a team viewer's invite single-use, a team admin's viewer invite at most 10 uses, both at most 14 days, at most 20 open invites per person, freed by revoke or use-up; all 22023); `teams.viewer_invites_enabled` writers, and while it is off, create and redeem of viewer-issued invites refused with 55000 "viewer invites are turned off for this team" (manager and staff invites unaffected), restored when turned back on; redeem no-ops (`changed: false`, no demotion, no use counted) for every scope, including roles held through the organization; organization invites redeeming into `organization_memberships`; revoke and `v_invites` visibility by role; the scope CHECK (23514). |
| `39_seed_shape_test.sql` | The seed itself (spec 8.6, D-79). Unlike the other files it reads the seeded data instead of making fixtures, so it needs a fresh `npx supabase db reset`. It checks: the three organizations and their four leagues; every organization, league and team role; the full login list, all confirmed with `devtest123`; one super admin; effective roles through the organization; the mixed user's three scopes (commissioner in Ogdenville and Springfield Minors, viewer in Shelbyville, nothing in Springfield Majors); 12 or more Majors finals in the past three weeks, every team in 4 or 5, varied scores, one extra-innings and one mercy final, no ties; every kind of plate appearance result and baserunning play; error and assist credits, pitching changes, a pinch hitter and hit locations; every scoring event written as a seed login; the forfeit, the live game in the 1st and the nearly finished game, read through `get_game_state`; the pitcher board with resting and available pitchers; and two or more finals each in Minors and Shelbyville. |

Database tests are the main protection for permissions, because the database is the authority (see [Permissions](permissions.md)).

### App (Jest)

- **Pure logic** in `src/lib/*.ts` has unit tests in `src/lib/__tests__/`. Examples: game-state derivation, runner advances, substitutions, the permission predicates (`permissions.test.tsx` checks every persona against every predicate), invite status, auth-link parsing and the reset-link rules.
- **Screens** have render tests in `src/components/__tests__/`. Phase 4's scoring screens are pinned by name: "outcomes locked when a change is required" (`PitchScreen`), "mercy prompt once" (`GameOverview`), "staff override sends the reason" (`SubstitutionsScreen`) and "a resting starter blocks the scorer's Start" (`ScheduledGameScreen`). Phase 6 added the stale-write (`40001`) text on Pitch and Substitutions, "Runners…" staying available while a pitching change is required (`PitchScreen`), and Home's "Needs attention" section (league staff only) and suspended games under "Live now" (`HomeScreen`, `home.test.ts`). `stats-api.test.tsx` checks the stats query keys (league id second), the player-name join (paged, shared by batting and pitching, "Unknown player" for a missing name, roster positions on the pitcher board) and that the game log asks for final and forfeited games only. They mock `expo-router`, `@/lib/supabase`, the `*-api` modules and `@/lib/league-context`. Persona fixtures for role-gated screens are in `src/test/personas.ts`.
- **Time zones.** `src/lib/__tests__/schedule.test.ts` runs in the test environment `jest.timezone-env.js`, and so does `src/components/__tests__/ScheduleGameScreen.test.tsx`; each is picked by the file's docblock (`@jest-environment ./jest.timezone-env.js` and `@jest-environment-options {"timeZone": "Asia/Tokyo"}`). It sets the worker's `TZ` before the file runs and puts it back afterwards, so the league-zone conversions are proven not to lean on the device's zone; the file's first test checks that the zone really is Tokyo. Setting `process.env.TZ` inside a test file does nothing, because Jest gives each file its own copy of `process.env`. Use the same docblock for any other test that must not depend on the machine's zone.
- **The handbook drift check** (`src/lib/__tests__/handbook.test.ts`) fails when a migration file, a `public` DB function or a `public` view isn't named in [Data model](data-model.md), or a page listed in the handbook README is missing.

## Writing tests

- **Test first.** Write the failing test, watch it fail for the right reason, then implement.
- Put logic in a pure function in `src/lib/` so it can be unit-tested without rendering. Keep screens thin.
- Every new pure function gets a unit test. Every new screen gets render tests for each role-gated state; the usual trio is a viewer, a team admin of the other team, and a commissioner.
- Every new migration gets pgTAP tests, including permission checks for the personas it affects.
- Test output should be clean, and `npm test` must pass without `--forceExit`. A warning such as "not wrapped in act()" or "A worker process has failed to exit gracefully" counts as a defect.
  - React Query tells observers of a result on a zero-delay timer. When a test ends right after a mutation or refetch settles, let that timer fire inside the test: `await waitFor(...)` on the visible result, or flush it inside `act` (see `run` in `team-api.test.tsx`).
  - Give a test `QueryClient` `gcTime: Infinity` for queries **and** mutations. A mutation's default five-minute cache timer keeps the Jest worker alive after its file finishes (this was the "worker process" warning from `league-api.test.tsx`, `rules-api.test.tsx` and `seasons-api.test.tsx`).

## Testing password reset

Reset emails never leave your machine. Mailpit catches them at http://127.0.0.1:54324.

1. In the app, go to sign-in, then **Forgot password**, and enter a seed or test address.
2. Open Mailpit and open the email.
3. Open the link **on the same device or simulator that requested the reset**. Under PKCE, a link opened anywhere else is refused by design.
4. You land on the reset screen. Set a new password, then sign in with it.

Points to know:
- Only the **most recent** reset email works. Opening an older one also spoils the newest, so request a new link.
- If you're already signed in when the link opens, the app asks you to sign out and request a new link.
- **Expo Go on a phone over your LAN:** add your exact URL, for example `exp://192.168.1.20:8081/--/reset-password`, to `additional_redirect_urls` in `supabase/config.toml` **locally only**. Don't commit it. Then restart the backend with `npx supabase stop && npx supabase start`.
- An automated end-to-end check of the server side of this flow was run during the PKCE work. It wasn't committed: it's a throwaway script run against the local stack. It showed four things: the link carries only a code, a second client can't use the code, the requesting client can, and a replay fails. Re-create it if you change the flow.

## Manual checks still needed

These have only been verified in code and tests, never on a real device or browser. Check them before a release:

- [ ] The password-reset round trip on iOS, Android and Expo Go (web: passed 2026-10-27, including the "different from the old password" refusal; device check still open; web only so far) and the web build. On native, this includes the app being killed while the user is in their mail app (the verifier must survive a cold start).
- [ ] Android re-delivering an already-used reset link when the app is reopened from Recents: it must not reopen the reset form.
- [ ] Switching league resets the tabs, with NativeTabs on a device.
- [ ] Returning the app to the foreground refreshes memberships and permissions after someone else changes your role.
- [ ] **Schedule across time zones** (web only, passed 2026-10-27 in Chrome: steps 2-4 gave the stored values and times above, and Honolulu and Asia/Kolkata moved the times correctly; the browser itself was in America/Chicago, so "device zone elsewhere" is still open; device check still open), on a real iOS device, a real Android device and the web build. Hermes documents `Intl.DateTimeFormat` `format` and `resolvedOptions` but does not list `formatToParts` or say which `timeZone` names it accepts, so this is checked by hand (D-38):
  1. Sign in as `commish@`. In Settings > League set the zone to `America/Chicago`, and set the device's own zone to somewhere else (for example Tokyo).
  2. Schedule a game for `2026-03-08` at `19:00` and one for `2026-11-01` at `19:00`. Both must show as 7:00 PM on Sun, Mar 8 and Sun, Nov 1 in the list and on the game's page. In Studio (http://127.0.0.1:54323) their `scheduled_at` must read `2026-03-09 00:00:00+00` and `2026-11-02 01:00:00+00`.
  3. Schedule `2026-03-08` at `02:30`: it must show as 3:00 AM. Schedule `2026-11-01` at `01:30`: it must show as 1:30 AM and be stored at `06:30:00+00`.
  4. Change the league's zone to `Pacific/Honolulu` and to `Asia/Kolkata` (which some engines report as `Asia/Calcutta`): the same games move to that zone's dates and times, whatever the device's zone.
- [ ] **Status actions** (web only, passed 2026-10-27 after the `get_game_state` fix: cancel, restore, postpone, reschedule, forfeit with a winner and reopen each asked first with the confirm dialog, the first Undo after a reopen took back the last pitch, and `viewer@` and `manager.tigers@` saw none; device check still open) on a device: as `commish@`, postpone, reschedule, cancel, restore and forfeit (picking the winner) a seed game, and reopen a finished one; each asks first (on the web, the browser's confirm dialog). After a reopen, Score at-bat shows again, the first Undo takes back the last pitch (not an invisible "end of game"), and End game works again. As `viewer@` and `manager.tigers@` none of the actions show.
- [ ] **Pitch limits and rest** on a device (Phase 4, D-50, D-51). The seed ruleset has a limit of 85, the 21/36/51/66 ladder and the mercy rule (10 runs after the 4th). The seed's Tigers starter (jersey 1) threw 70 pitches in yesterday's final, so he is resting for the Tigers' game tomorrow:
  1. Open tomorrow's Tigers game with him in the lineup's P slot. As the game's scorer who is not league staff (for example `scorer.tigers@` when the Tigers score it), "Start game" must be disabled with "<name> can't pitch until <date>. Change the pitcher, or ask league staff to override." As `commish@` a "Rest override reason" field shows instead; Start stays off until it holds 1 to 200 characters, then the game starts and the overview lists "Rest override: <name> — <reason>" for every login, `viewer@` included.
  2. In a started game, score pitches until the fielding pitcher reaches 75: the amber banner reads "Pitch count 75 of 85 · 10 left · …". At 85 mid-batter it turns red ("Pitch limit reached (85). Finish this batter, then change pitchers.") and the batter can still be finished. When the batter's at-bat ends, the outcome buttons lock, the banner reads "Change pitchers before the next batter." and "Pitching change" opens the substitution form on that team with the type chosen. Undo, then redo the change: the block returns.
  3. In that form, a resting pitcher shows "Can pitch on <date>". As the team admin he cannot be selected; as `commish@` he can, but Make substitution stays off until a reason is typed.
- [ ] **Ending a game early** on a device: in a game whose ruleset has the mercy rule on (see the seed ruleset), score the home team ahead by the mercy difference after the top of the fourth. As the scorer a dialog asks "Mercy rule: <team> leads <x>–<y>. End the game?" exactly once. Decline it and the "End game" banner stays on the overview and the pitch screen; scoring still works. Pressing "End game" ends the game and returns to the Games tab. `viewer@` never sees the dialog or the banner.
- [ ] **Forfeiting a started game**: as `commish@`, forfeit an in-progress game, picking the winner. The dialog reads "The plays recorded so far are kept, but it can't be scored or reopened." Afterwards the box score still shows the plays, Score at-bat is gone and there is no way to reopen it.
- [ ] **Seed games for the stats and live screens** (Phase 5; seed rebuilt in Phase 8, D-79). After `npx supabase db reset`, in Springfield Majors:
  - Standings lists all five teams with 5 or 6 counted games: Eagles 4-1, Tigers 3-2, Hawks 3-2, Sharks 2-4, Bears 1-4. The forfeit counts for the Eagles with no runs.
  - Leaders show home runs, triples, RBI, stolen bases, strikeouts and walks.
  - The pitcher board shows resting pitchers on every team (the Tigers' and the Bears' jersey 1 from yesterday, and today's live pitchers) and available ones who have pitched.
  - The 7-inning Hawks-Sharks final's line score has a 7th inning. The mercy final, Sharks 11 Eagles 1, ends in the bottom of the 4th.
  - The Hawks-Sharks final two days ago shows `6-3` on the leadoff ground out, the walk, the stolen base and the run on the single in its play-by-play.
  - The Sharks-Eagles game is live in the bottom of the 1st (Eagles 1-0, a runner on first, 1-1). The Hawks-Bears game is live in the bottom of the 6th (Bears 3-2, two out, a runner on second, 1-1).
  - Scoring a pitch in the Sharks game as `scorer.sharks@` updates another signed-in device (for example `viewer@`) without a refresh once the live view subscribes.
- [ ] **Games list** on a device: a game in progress shows under "Live now" at the top; with no live game the list opens at today's (or the next) games. Editing a game with no time and leaving date and time blank keeps it under "Unscheduled".
- [x] **Phase 5 seed screens on the web** (passed 2026-10-27, web only; device check still open): Home (Live now, Coming up, Recent results), standings, leaders, the pitcher board with its team filter and resting dates, a team page, a player page and its stats, and the live view, which showed a ball a scorer recorded from another session (B1 to B2, 6 to 7 pitches) and took it back on undo. Open on the web: the player stats table cuts the season label to "2026 Sea..." at 800 px.

## Web layout checklist

Run `npx expo start --web`, sign in as `commish@example.test` and `viewer@example.test`, and visit every route at 375, 768 and 1280 px wide, in light and dark. Check:

- [ ] The tab bar sits at the bottom and never covers a header (D-70).
- [ ] The page never scrolls sideways. A table may scroll inside itself (box score, line score, standings).
- [ ] Headers show a Back control on non-root screens (D-67); text is not clipped or overlapping.
- [ ] The in-play field and the score form fit at 375 px without scrolling the field (D-68).

## CI

`.github/workflows/ci.yml` (named `CI`) runs on pull requests to `main` and on pushes to `main` and `feat/**`; a newer push to the same ref cancels the older run. Four jobs run in parallel on `ubuntu-latest` with Node 24 (D-69):

| Job | What it runs |
|---|---|
| `app` | `npx tsc --noEmit`, `npm run lint`, `npx jest --maxWorkers=2 --ci` |
| `db` | Starts the local Supabase stack (CLI 2.122.0), `supabase db reset`, `supabase test db` |
| `types` | Starts the stack, generates types, and diffs them against `src/lib/database.types.ts` |
| `web` | `npx expo export --platform web --output-dir dist-ci`, with the public local demo URL and anon key |

- **Reading a failure.** Open the run under the repository's Actions tab, then the red job and its first red step. `app` and `web` fail the same way locally (`tsc`, `lint`, `jest`, `expo export`). `db` shows the pgTAP file and test number. `types` prints a unified diff: run `npx supabase gen types typescript --local > src/lib/database.types.ts` after the migration and commit the result.
- **`tsc` needs `expo-env.d.ts`.** The file (`/// <reference types="expo/types" />`) is git-ignored because Expo writes it on `expo start`, so the `app` job writes it before `tsc`. Without it the `.css` imports have no declaration. `.expo/types` (typed routes) is also absent in CI; that only loosens `Href`.
- **The stack in CI** leaves out Studio, imgproxy, Mailpit, the edge runtime, logs, vector, supavisor, storage and realtime. Realtime is not needed: the `supabase_realtime` publication is a Postgres object that the migrations create. Postgres-meta stays, because `gen types` uses it.
- **Line endings (`types`).** On Windows, git can check files out with CRLF, and the generated file has LF. The job strips carriage returns from both sides before diffing, so only real differences fail. Locally, a CRLF working copy of `database.types.ts` is harmless.
- **Time zones.** Nothing to set: the zone-sensitive tests choose theirs through `jest.timezone-env.js` (see "Time zones" above).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `ECONNREFUSED 127.0.0.1:54322`, or DB tests can't connect | Docker or the backend isn't running. Start Docker Desktop, then `npx supabase start`. |
| A change to `supabase/config.toml` (for example the redirect URLs) has no effect | Config loads only at start: `npx supabase stop && npx supabase start`. |
| `DbConnectError` during `supabase start` right after a stop | Run it again; it usually succeeds the second time. |
| A reset email's link lands on the wrong page | The `redirectTo` didn't match the allow-list, so Supabase fell back to `site_url`. Check `additional_redirect_urls`. |
| Types are out of date after a migration | Regenerate `src/lib/database.types.ts` (see the command above). |

## Sources

- `package.json` (scripts), `jest.setup.js`, `jest.timezone-env.js`, `supabase/config.toml`, `supabase/seed.sql`
- `supabase/tests/`, `src/lib/__tests__/`, `src/components/__tests__/`, `src/test/personas.ts`
