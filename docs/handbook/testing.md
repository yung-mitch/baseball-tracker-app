# Testing

Last verified: 2026-11-12 against d45f489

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

`supabase/seed.sql` (rebuilt for simple leagues v2 in Task 6, D-96) creates two leagues and these logins; see "Seed data" in [data-model.md](data-model.md) for the games. The password for every account is `devtest123`, and all of them are `@example.test` addresses:

| Account | Persona |
|---|---|
| `super@` | Super admin |
| `owner@` | Original owner of Riverside Rec 10U (the Riverside Rockets and four name-only opponents; two finals, two scheduled games) |
| `owner2@` | Second owner of Riverside Rec 10U |
| `scorer@` | Scorer of Riverside Rec 10U (my team: Riverside Rockets) |
| `viewer@` | Viewer of Riverside Rec 10U (my team: Riverside Rockets) |
| `solo@` | Original owner of Hawks Spring 2026 (a single-team league), and a viewer of Riverside Rec 10U |
| `dev-test1@`, `dev-test2@`, `dev-test3@` | No league, so they see onboarding |

The manual checks below use these v2 logins. Older checks that named v1 logins (`commish@`, `manager.tigers@`, `scorer.sharks@`) or Springfield Majors have been rewritten for the v2 seed.

## What each suite covers

### Database (pgTAP, `supabase/tests/`)

Files `06` to `34` were written for v1 and migrated in place when the roles changed (`20261104000100`): where a row below says commissioner, league admin, team manager or team admin, the test now uses an owner (the first two) or a scorer or owner (the last two), and cases about organizations or `transfer_player` were removed. The v2 suites are `41` to `48`.

| File | Covers |
|---|---|
| `00_harness_test.sql` | Smoke test: the `pgcrypto` extension is installed and `gen_random_uuid()` returns distinct values. (There are no shared helpers: each test file sets up its own signed-in user.) |
| `01`–`05` | Identity and rules, game setup, the event spine, play resolution, stats views |
| `06_permission_matrix_test.sql` | Who can read and write what (since `20261104000100`, D-86): six personas (super admin, original owner, owner, scorer, viewer, outsider) over the capability rows (read, settings and rules and seasons, schedule, teams and rosters, both lineups, scoring, rest override, deleting the league), each persona's whole row checked as one assertion against the spec; plus a scorer's game-row limits and the RPC-only memberships |
| `07`–`10` | Scoring RPCs: pitches, plays, undo, substitutions, ending a game |
| `11`–`13` | League tenancy schema and the helper matrix; league RPCs (attributes, not signed in, `create_league`'s checks); Phase 1 hardening |
| `14_phase2_db_test.sql` | Member directory, invite list, profile rename, roster rules across seasons |
| `15_phase3_carryovers_test.sql` | `league_id` pinned on rulesets and seasons, legacy function hygiene, same-league lineup and substitution players, team-in-game for substitutions and pitching appearances |
| `16_phase3_league_ops_test.sql` | `set_current_season` and `archive_season` (owners only; a scorer, a viewer and another league's member are refused), the archived-season guard, every row of the game status transition table (owners move games; a scorer's status changes stay limited), forfeit winners, the lineup lock for postponed, cancelled and forfeited games, the ruleset snapshot on insert, `save_lineup`. The personas keep their v1 names but are mapped to v2 roles (commissioner and league admin are owners; manager and team admin are scorers). |
| `17_league_settings_guard_test.sql` | `leagues_settings_guard`: offset, lower-case and unknown time zones and blank, whitespace-only or over-long names are refused (owners and postgres alike), and the name is stored trimmed; owners and a super admin can change both; a scorer, a viewer and another league's member still change nothing; `create_league` and direct inserts get the same rules |
| `18_ruleset_rules_test.sql` | The ruleset value checks: each mercy (run difference 1 to 99), pitch-limit and rest-ladder refusal and its boundaries (`23514`), on update and on insert, for owners and postgres; owners and a super admin can update and add a ruleset and make a new one current; a scorer, a viewer and another league's member change nothing and cannot insert into the league; a legacy bad ladder still allows a soft delete but can't be written back; `create_league`'s default, the seed's ladder and every existing ruleset pass |
| `19_team_details_test.sql` | The team and coaching staff checks: each refusal and its boundaries (`23514`: team name 1 to 60 after trimming, short name 1 to 8, abbreviation `^[A-Z0-9]{1,4}$`, colours; staff name 1 to 80, title 1 to 60, email shape and 254 limit, phone characters and 30 limit), on update and on insert (a staff insert and, by an owner whom RLS allows, a team insert); owners and a super admin each update a team and add, edit and soft delete its staff; scorers (the team's own too), a viewer and another league's member change nothing and cannot add staff; the seed's values pass |
| `20_players_rosters_test.sql` | The player and roster entry checks: each refusal and its boundaries (`23514`: first and last name 1 to 40 after trimming, jersey `^[0-9]{1,3}$` with `"00"` kept distinct from `"0"`, position in the list), on update and on insert, for owners and postgres. Who may write: owners and a super admin add players, roster them on any team (a second team included), and edit any player and entry, past and archived seasons included. Refused: scorers (the team's own too), a viewer and another league's member (0 rows or `42501`); nobody adds to an archived season (`55000`) |
| `21_game_schedule_test.sql` | The schedule writes: the venue check (`23514`: null or 1 to 80 characters after trimming; `''` and blanks refused) on update and insert, for owners and postgres; owners and a super admin schedule a game with no snapshot (the snapshot and the home scorer are filled in), edit the time and venue, postpone, reschedule (status and time in one update), cancel, restore, forfeit with a winner (and are refused without one), correct a forfeited and a final game's venue, and reopen a final game; the guard's exact "a game cannot move from …" text the app matches; scorers (`42501`), a viewer and another league's member (0 rows) change nothing, and none of them can schedule a game |
| `22_reopen_lineup_guard_test.sql` | Reopening: after an owner reopens a final game its old `game_end` is undone (not deleted), the count is unchanged, the next Undo takes back the last pitch, and ending again writes a fresh `game_end`; a second owner and a super admin reopen too, with `game_end` stamped; a scorer cannot reopen (`42501`), and a viewer's and another league's member's reopen match no row; a reopen by postgres stamps too, and other moves stamp nothing. Team changes: refused with `55000` (exact text pinned) while the game has lineups, for owners and postgres, swaps included; the same teams again, other columns and a game without (or with cleared) lineups are allowed; a caller the rules refuse still gets `42501` first. Both trigger functions pin `search_path` and are not executable by clients |
| `23_lineups_start_test.sql` | Lineups and starting, persona by persona (the mirror `canEditLineup` and `canScoreGame` follow). `save_lineup`: any scorer or owner of the league saves either team's lineup, whichever team scores (D-86); `[]` clears a lineup; a viewer and another league's member cannot (`42501`). `start_game`: a viewer and another league's member get `P0002`; any scorer, an owner and a super admin each start a game, after which its lineups lock (`55000`, clearing too) and a second start is `55000`; a lineup without a pitcher is `22023` and the game stays scheduled. Nine-position rule (`20261110000100`, D-122): a saved lineup missing positions is `22023` naming them and leaves the old lineup, and `start_game` on a lineup with a `P` but not the other eight is `22023`. The fixtures here and in the other files that save or start lineups use full nine-position lineups: `save` helpers add filler players, and files that insert short lineups directly call a `pg_temp.topup()` helper (filler players rostered on the team) before `start_game` |
| `24_lineup_eligibility_test.sql` | The final review fixes (`20261025000900`). The reviewer's probe: save the home lineup with X, move X to the away team by hand (there is no transfer since v2), then the away lineup can't use X (`22023`) and the game can't start (`55000`) until the home lineup is fixed, after which it starts. `save_lineup` refuses a player on no roster, on the other team's, with an inactive entry or soft-deleted (`22023`) for each persona that may edit; `start_game` refuses a player in both lineups (`55000`). A postponed game's lineup can be cleared by its editors (`[]` or a delete) but not set (`55000`) or added to (`42501`); a viewer and another league's member can't clear it; then its teams can change. A cancelled game's can't be cleared. An archived season's game: no lineup write, no start (`start_game` and a plain update, postgres too, `55000`), but postpone and reschedule still work. The ruleset snapshot is taken again at the start (by a scorer's `start_game` and by a plain owner update) and an in-progress game keeps it after a later edit. The new helpers and trigger functions pin `search_path` |
| `25`–`29` | Phase 4: integrity fixes, the version guard (`40001`), baserunning events, the pitch limit, rest days and rest overrides, the end-of-game suggestion and forfeits. Phase 6 closed the Phase 4 gaps: the `LIN` cases for an owner and a super admin (a start with an off-roster lineup player in `25`, a stale `p_expected_slots` and a save from the current one in `26`); in `27`, undo of a run-scoring wild pitch (state, score and linescore exactly as before) and a caught stealing for the third out between batters (no plate appearance for the batter due up, `inning_end`, undo back to the exact state); in `28`, `substitute` with a rest-override reason from a viewer and another league (`P0002`) and a super admin (succeeds, row in his name), and direct inserts into `pitcher_rest_overrides` by a viewer and another league (`42501`) and a super admin (allowed); in `29`, a super admin forfeiting a suspended and a final game (the `game_end` kept) |
| `30_pitch_credit_test.sql` | Who threw each pitch (D-56): the final review's probe (limit 3, three balls, a mid-at-bat change, three strikes from the reliever) gives each pitcher 3 in `get_game_state`, `pitcher_game_pitches`, `v_pitch_pitcher`, `v_pitching_stats` (the strikeout goes to the reliever since D-61) and `v_pitcher_workload`; the reliever reaches his own limit on that batter; bringing the first pitcher back names his own count; rest days from the corrected count (`game_pitcher_rest`); undoing the reliever's pitches and the change gives every pitch back to the first pitcher; `end_game` with an at-bat open leaves it uncharged (D-52); a viewer reads the view, another league does not |
| `31_fielding_credits_test.sql` | Fielding credits on `record_ball_in_play` and `record_runner_event` (D-57): "6-3 ground out", "E6 reach on error", "caught stealing 2-6" and "advance_on_error E1" write the credits in order to the players holding those positions; `22023` for a position outside 1–9, an unknown credit or `error_type`, an empty position, more putouts than outs, an error play with no error credit and a non-array `p_fielding`, with nothing written; "undo drops the credits" from `v_fielding_stats`; an error credit makes the run unearned; `p_fielding` null writes none; the fielders follow substitutions and the half's fielding team; position 1 is the reliever after a pitching change and the starter again once it is undone; the scorer team's staff and owners may send credits, a viewer, the other team's manager and another league are refused |
| `32_standings_test.sql` | Game totals, standings and team season stats (D-58, D-59), on seven games built with the scoring RPCs: "final W/L/T and pct", "gb vs leader", "home/away split", "streak W2 then L1", "forfeit counts W/L, not runs" (a scheduled forfeit and a started one whose runs are kept in `v_game_totals`), "in-progress game not in standings", "team with roster entry but no games" (`gp` 0, `pct` null, rank last), a deleted team has no row; "v_game_totals hits and errors match v_linescore" and an undone error play adds no error; "avg and team_era over two games", then the season, where a forfeit's plays count but not its runs; a viewer sees every row, "another league sees no rows" in all three views; anon reading any of them is `42501`; "streak across a forfeit" (two forfeit wins and a played win make W3) |
| `33_season_stats_test.sql` | Player season and career stats, 9.16(h) walks and pitcher eligibility (D-60 to D-63), on games built with the scoring RPCs: the "9.16(h) attribution table" (changes at 2-0 then a single, 2-1 then a walk, 1-1 then a walk, 3-2 then a strikeout, with `bf`, `h`, `bb`, `k` and `pitches` for both pitchers); "game logs carry opponent and is_home", every status; "season batting sums two final games", "in-progress game not in season batting", "forfeited game plays count", "qualified threshold edge" (exactly 2 × gp qualifies, one PA fewer doesn't), "transfer gives two season rows", "season fielding from credits" (an undone credit adds nothing), season pitching with `gs` and `qualified`; "career sums two seasons"; "eligibility today" (a game yesterday with a 1-day rest tier: not available today, eligible tomorrow), "never pitched is available", a 0-pitch starter, no rows for an archived season; security invoker and select-only grants, and anon reading any of the views (or `v_pitching_stats`) is `42501`; `v_pitching_stats` orders the pitcher at the result before its `limit 1` (`20261028000200`); a viewer reads the views, another league sees no rows in each |
| `34_live_feed_test.sql` | The play-by-play view and Realtime (D-66), on a game built with the scoring RPCs: `v_play_by_play`'s columns in order, security invoker and select-only, anon refused (`42501`); "play-by-play order and score" (the live events in `seq` order with their results, outs, `runs_scored` and running `score_home`/`score_away`; halves, batters and the fielding team's pitcher); "undone event absent" (an undone home run is no row and adds no run); "fielding text 6-4-3 and E6", null with no credits; "substitution row" and a baserunning row; "game_events in supabase_realtime publication"; a viewer and the commissioner see every row, "another league sees no rows" |
| `35_game_state_before_start_test.sql` | `get_game_state` on a scheduled and a postponed game (`20261028000300`): it returns a state with status, no batter, on-deck or in-the-hole, no open at-bat, 0 outs and a 0-0 score, as a viewer. |
| `39_seed_shape_test.sql` | The seed itself (v2, Task 6). Unlike the other files it reads the seeded data instead of making fixtures, so it needs a fresh `npx supabase db reset`. The nine logins, the super admin, both original owners (`owner@`, `solo@`), the roles in each league, `my_team_id` for the scorer and viewer, the team kinds (one rostered team and four name-only opponents; the Hawks and Lakeside), the two finals (5-1 and 1-2) and three future scheduled games, the Cubs game's two named light players with their re-credited at-bats, anonymous placeholder at-bats, the team-level error, no placeholder in `v_season_batting`, the Cubs' team at-bats and standings row. (`36_organizations_test.sql`, `37_org_rpcs_test.sql` and `38_invite_ladder_test.sql` were deleted with the features they tested, `20261104000100`.) |
| `40_set_based_read_policies_test.sql` | The set-based read policies (`20261028000700`, D-80): `member_league_ids()` and `member_game_ids()` match `is_league_member` for every seeded user (plus a league of its own); none when not signed in; every league for a super admin; reads through the policies for a viewer and an owner of two leagues; no SELECT policy calls `is_league_member` per row |
| `41_simple_roles_test.sql` | Owner, scorer and viewer (`20261104000100`, D-86): organizations, team roles and their RPCs gone; the role CHECK and the `my_team_id` FK; `create_league` makes the caller owner and `created_by`; an owner grants each role; a scorer is refused (`42501`); demoting, removing or the self-leave of the original owner refused with `55000` "original owner: …" as another owner, a super admin and themselves, and `created_by` cannot be taken over; a second owner may leave; `set_my_team` (another league's team `22023`, null clears, a non-member `42501`); `my_memberships` (`is_original_owner` only for the creator) |
| `42_simple_invites_test.sql` | The invite ladder (`20261104000200`, D-87): the old shape gone (`create_invite` overload, `invite_issuer_tier`, `team_id`, `organization_id`, `v_invites` columns); owner issues all three roles, scorer scorer and viewer (owner refused, `42501`), viewer viewer only, a non-member nothing, a super admin as owner; argument limits; the 21st open invite (`22023`) and a revoke freeing a place; visibility (creator plus owners, `invites` and `v_invites`); redeem adds a membership and leaves `my_team_id`, never demotes, promotes, and refuses an invite whose creator was demoted or removed (`22023`); expired, used up, revoked and deleted-league codes; revoke by creator, owner and super admin, refused for a scorer on an owner's invite; not-signed-in refusals |
| `43_name_only_teams_test.sql` | Name-only teams and ad-hoc games (`20261104000300`, D-88 to D-90; both-name-only refusal `20261109000100`, D-121): `teams.kind`, `players.light` and `placeholder_team_id`, the placeholder uniqueness; `create_adhoc_game` for a scorer and an owner (a new typed name-only team or an existing team; both sides name-only; a viewer and an outsider refused, `42501`; bad names, an archived or missing season, the same team twice); an owner creates a name-only team directly and a scorer cannot; `teams_kind_guard`; the placeholder guard; the stats helpers |
| `44_name_only_scoring_test.sql` | Starting and scoring with name-only sides (`20261104000400`, D-89): `start_game` makes the placeholder lineup for a name-only side (default 9 slots, or as many as were saved, up to 30) while a rostered side still needs a pitcher; scoring a game against a name-only side and between two of them; the name-only pitcher has no limit and no rest, the rostered side keeps both; a scorer's rest-override reason is refused (`42501`) and an owner's goes through; `substitutions_name_only_guard` refuses a substitution on a name-only side for everyone; a viewer cannot start or score |
| `45_light_roster_test.sql` | The light roster (`20261104000500`, D-92 to D-94): `name_lineup_slot` creates a `light` player and a roster entry from a placeholder slot, re-credits the earlier at-bats and bumps `state_version` once with no event (a stale `p_expected_version` is `40001`); `add_lineup_slot` appends a slot; renaming, a slot of a rostered team or of another game, the 30-slot cap, a finished game and a viewer are refused; `light_roster` lists a name-only team's earlier light players for quick picks; the version-bump token is not executable by clients |
| `46_placeholder_stats_test.sql` | Placeholder-aware stats and guards (`20261104000600`, D-96, D-97): a scored game of a rostered team against a name-only team (one slot named). The player-level views (game logs, season and career batting and pitching, season fielding, pitcher eligibility, even with a roster entry for a placeholder) have no placeholder row, and Lefty keeps his re-credited single; the team views keep the name-only team's at-bats and hits, its error, its standings row and the game totals. `players_placeholder_guard` (`42501`: set `light`, change a slot or team, make or unmake a placeholder, insert a placeholder or a light player, soft-delete a placeholder; an ordinary edit passes) and `teams_kind_guard` (`55000` with a roster or a game; an empty team and name_only to rostered pass); SQL with no user is not bound. |
| `47_scorer_team_ignored_test.sql` | `scorer_team_id` is ignored (`20261104000700`, D-91, D-102): the column is nullable; a game inserted with no scorer team keeps null; `private.can_score_game` and `can_edit_lineup` never read it; editing a game's teams never fails `games_scorer_team_in_game` |
| `48_final_review_fixes_test.sql` | The whole-branch review fixes (`20261104000800`, D-105): a scorer cannot put a rostered player, another team's placeholder or a light player with no roster entry into a name-only slot (`lineup_slots_name_only_guard`, `22023`, insert and update), while the team's own placeholder and light player pass; `start_game` refuses a player smuggled in by the service role (`55000`) and starts once fixed; `teams_kind_guard` refuses a kind change under a scheduled game (`55000`) and allows it with none; `players_placeholder_guard` pins a placeholder's first and last name (`42501`) but not a light player's; `redeem_invite` refuses an invite with no creator (`22023`) |
| `49_default_lineups_test.sql` | Default lineups (`20261105000100`, D-112; nine-position rule `20261109000300`, D-116): owner and scorer save, a viewer is refused (`42501`), a non-member reads nothing, a name-only team, a duplicate, another team's player, a placeholder, a light player, an unknown position and 31 slots are each `22023`, an empty slot is allowed, a second save replaces the first, clearing deletes the row, and a direct insert is denied. Cross-league refusals: a scorer of another league and a non-member each get `42501` on save and on clear; a viewer can read the row; clear is refused for a viewer and for a name-only team; and a soft-deleted roster entry is refused as `22023`. |
| `50_oauth_display_name_test.sql` | Profile names on sign-up (`20261117000100`, D-135): the form's `display_name` wins and is trimmed; Google's `full_name`; GitHub's `name`, else `user_name`; blank values fall back to the email's local part; an over-long name is cut to 60; no email and no metadata gives `'Player'`. |

Database tests are the main protection for permissions, because the database is the authority (see [Permissions](permissions.md)).

### App (Jest)

- **Pure logic** in `src/lib/*.ts` has unit tests in `src/lib/__tests__/`. Examples: game-state derivation, runner advances, substitutions, the permission predicates (`permissions.test.tsx` checks every persona against every predicate), invite status, auth-link parsing and the reset-link rules.
- **Screens** have render tests in `src/components/__tests__/`. Phase 4's scoring screens are pinned by name: "outcomes locked when a change is required" (`PitchScreen`), "mercy prompt once" (`GameOverview`), "owner override sends the reason" (`SubstitutionsScreen`) and "a resting starter blocks the scorer's Start" (`ScheduledGameScreen`). Phase 6 added the stale-write (`40001`) text on Pitch and Substitutions, "Runners…" staying available while a pitching change is required (`PitchScreen`), and Home's "Needs attention" section (owners only) and suspended games under "Live now" (`HomeScreen`, `home.test.ts`). `stats-api.test.tsx` checks the stats query keys (league id second), the player-name join (paged, shared by batting and pitching, "Unknown player" for a missing name, roster positions on the pitcher board) and that the game log asks for final and forfeited games only. They mock `expo-router`, `@/lib/supabase`, the `*-api` modules and `@/lib/league-context`. Persona fixtures for role-gated screens are in `src/test/personas.ts` and follow the v2 seed: `leagueContext('superAdmin' | 'originalOwner' | 'owner' | 'scorer' | 'viewer' | 'soloViewer')` is what a mocked `useLeague()` returns, and `soloContext('hawks' | 'riverside')` is `solo@example.test` working in one of their two leagues (original owner of one, viewer in the other). `src/lib/__tests__/permissions.test.tsx` is the persona table for `computePermissions`; the screen tests feed `leagueContext(persona)` to a mocked `useLeague`, so the real `usePermissions` runs (the Home, scoring, new-game and team screen tests use the same fixtures). The v1 organization, transfer and empty-organization screen tests were replaced by `InvitesScreen.test.tsx` (the roles each persona is offered, revoking only your own unless you own the league, copy and share), the Members, Settings and "My team" cases in `SettingsScreens.test.tsx` (the original owner row has no chips, Remove or Leave; the picker lists the live teams and None and calls `set_my_team`), `LeagueSwitcher.test.tsx` (all of a user's leagues, with the solo user), and `OnboardingScreens.test.tsx` (creating a league and activating it, joining with a code, the app entry redirecting to Home).
- **Time zones.** `src/lib/__tests__/schedule.test.ts` runs in the test environment `jest.timezone-env.js`, and so does `src/components/__tests__/ScheduleGameScreen.test.tsx`; each is picked by the file's docblock (`@jest-environment ./jest.timezone-env.js` and `@jest-environment-options {"timeZone": "Asia/Tokyo"}`). It sets the worker's `TZ` before the file runs and puts it back afterwards, so the league-zone conversions are proven not to lean on the device's zone; the file's first test checks that the zone really is Tokyo. Setting `process.env.TZ` inside a test file does nothing, because Jest gives each file its own copy of `process.env`. Use the same docblock for any other test that must not depend on the machine's zone.
- **The stuck spinner was never reproduced.** The report of a spinner that never clears on the way back to the overview (D-113) did not reproduce in Jest or in a browser smoke test. The navigation and `LoadingState` changes are defensive; no test pins a confirmed cause.
- **The handbook drift check** (`src/lib/__tests__/handbook.test.ts`) fails when a migration file, a `public` DB function or a `public` view isn't named in [Data model](data-model.md), or a page listed in the handbook README is missing.

## Writing tests

- **Test first.** Write the failing test, watch it fail for the right reason, then implement.
- Put logic in a pure function in `src/lib/` so it can be unit-tested without rendering. Keep screens thin.
- Every new pure function gets a unit test. Every new screen gets render tests for each role-gated state; the usual trio is a viewer, a scorer, and an owner.
- Every new migration gets pgTAP tests, including permission checks for the personas it affects.
- A game lineup in a fixture must fill all nine fielding positions (D-122), or `save_lineup` and `start_game` refuse it. Files that write short lineups directly define `pg_temp.topup()` (filler players, rostered on the team, at the open positions); files whose scoring scripts depend on a short batting order also add the `zz_untopup` trigger, which removes the fillers once `start_game` has run, so the batting cycle is unchanged.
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

## Testing sign-up confirmation

Local Supabase has confirmations off. To try the flow:

1. Set `enable_confirmations = true` under `[auth.email]` in `supabase/config.toml` and restart the backend (`npx supabase stop && npx supabase start`). Revert it afterwards.
2. Run `npm run web`, create an account, then open Mailpit (http://127.0.0.1:54324) and open the confirmation link in the **same browser**. You land signed in on onboarding.
3. Open the same link again: the screen reads "Email confirmed" and its button goes to sign-in.
4. Try "Resend email" on the "Check your email" view, and sign in before confirming to see "Confirm your email first" with "Resend confirmation email".

A link opened in another browser or device confirms the address but does not sign in (PKCE); you see "Email confirmed". The link's `redirect_to` must be the `/confirm-email` URL; if it fell back to the site URL, the URL is missing from `additional_redirect_urls`.

## Manual checks still needed

These have only been verified in code and tests, never on a real device or browser. Check them before a release:

- [ ] **Sign-up confirmation round trip** (D-123). Not run locally (it needs the Docker stack, and Docker was unavailable). With `enable_confirmations = true` (see "Testing sign-up confirmation"): sign up, open the Mailpit link in the same browser and land signed in; open it again and see "Email confirmed"; open it in another browser and see "Email confirmed" with a sign-in button; resend from both the "Check your email" view and sign-in.
- [ ] **Google and GitHub sign-in** (D-135). Needs each provider's OAuth app (see the [Production runbook](production.md), "Google and GitHub sign-in"). On the web build: "Continue with Google" and "Continue with GitHub" each create an account named from the provider profile and land on onboarding; signing in again returns to the same account; cancelling at the provider returns to sign-in with "Sign-in was cancelled or could not be completed"; a Google sign-in with the email of an existing confirmed password account joins that account.
- [ ] **Deep-link refresh in a browser** (D-126). On the deployed web build (or `npx wrangler dev` after `npm run build:web`), open a game URL such as `/game/<id>` directly and refresh it: the app loads the game rather than a 404.
- [ ] The password-reset round trip on iOS, Android and Expo Go (web: passed 2026-10-27, including the "different from the old password" refusal; device check still open; web only so far) and the web build. On native, this includes the app being killed while the user is in their mail app (the verifier must survive a cold start).
- [ ] Android re-delivering an already-used reset link when the app is reopened from Recents: it must not reopen the reset form.
- [ ] Switching league resets the tabs, with NativeTabs on a device.
- [ ] **Ballpark Tradition on a device** (D-81 to D-85; web checked 2026-11-03 at 375 px in Standard, Dark and a forced High contrast). On iOS and Android: Outfit and Public Sans load (no system-font flash after the splash); the tab bar shows the pine-tint pill on the active tab; iOS "Increase contrast" and Android "High contrast text" switch to High contrast; the Runners sheet opens as a form sheet over the pitch screen at 70%, drags to full and swipes down to dismiss; the Pitch screen draws a right-handed batter left of the plate and a left-handed one right (edit a player's Bats to check).
- [ ] **Simple leagues screens** (web at 375 px first, then a device). The seed logins are under "Seed logins":
  1. As `owner@` (original owner of Riverside Rec 10U): Settings shows the league card with the role "Owner", Members, Invites, "My team", and the league settings, Rules and Seasons entries. Members lists everyone with role chips (Owner, Scorer, Viewer) and Remove; the `owner@` row says "Original owner" and has no chips, Remove or Leave. Granting Owner asks first.
  2. As `owner2@`: the same screens; the original owner's row still has no controls, and `owner2@` may leave.
  3. As `scorer@`: Settings has Members (no emails), Invites (offering Scorer and Viewer only) and "My team" (Riverside Rockets selected); no write controls on league settings, Rules or Seasons. As `viewer@`: Invites offers Viewer only.
  4. "My team": pick another team or "None"; it saves at once and Home follows it.
  5. As `solo@`: the league switcher lists Hawks Spring 2026 and Riverside Rec 10U; in Hawks `solo@` is the owner, in Riverside a viewer. Switching resets the tabs to the new league.
  6. Onboarding: sign in as `dev-test2@`: "Create a league" takes a name and a zone and lands on that league as owner; "Join with an invite code" works with a code made by `owner@`. Under Settings, "Create a league" adds another.
  7. Invite ladder: as `owner@` make a Scorer invite and redeem it as `dev-test3@`; the new member is a scorer. As `scorer@` an Owner invite is not offered. Revoke works for the creator and for any owner.
- [ ] Returning the app to the foreground refreshes memberships and permissions after someone else changes your role.
- [ ] **Schedule across time zones** (web only, passed 2026-10-27 in Chrome: steps 2-4 gave the stored values and times above, and Honolulu and Asia/Kolkata moved the times correctly; the browser itself was in America/Chicago, so "device zone elsewhere" is still open; device check still open), on a real iOS device, a real Android device and the web build. Hermes documents `Intl.DateTimeFormat` `format` and `resolvedOptions` but does not list `formatToParts` or say which `timeZone` names it accepts, so this is checked by hand (D-38):
  1. Sign in as `owner@`. In Settings > League set the zone to `America/Chicago`, and set the device's own zone to somewhere else (for example Tokyo).
  2. Schedule a game for `2026-03-08` at `19:00` and one for `2026-11-01` at `19:00`. Both must show as 7:00 PM on Sun, Mar 8 and Sun, Nov 1 in the list and on the game's page. In Studio (http://127.0.0.1:54323) their `scheduled_at` must read `2026-03-09 00:00:00+00` and `2026-11-02 01:00:00+00`.
  3. Schedule `2026-03-08` at `02:30`: it must show as 3:00 AM. Schedule `2026-11-01` at `01:30`: it must show as 1:30 AM and be stored at `06:30:00+00`.
  4. Change the league's zone to `Pacific/Honolulu` and to `Asia/Kolkata` (which some engines report as `Asia/Calcutta`): the same games move to that zone's dates and times, whatever the device's zone.
- [ ] **Status actions** (web only, passed 2026-10-27 in v1; device check still open, and the v2 logins are not re-checked by hand) on a device: as `owner@`, postpone, reschedule, cancel, restore and forfeit (picking the winner) a seed game, and reopen a finished one; each asks first (on the web, the browser's confirm dialog). After a reopen, Score at-bat shows again, the first Undo takes back the last pitch (not an invisible "end of game"), and End game works again. As `scorer@` and `viewer@` none of the actions show.
- [ ] **Pitch limits and rest** on a device (Phase 4, D-50, D-51). The v2 seed ruleset has no pitch limit, so as `owner@` first set one in Settings > Rules (for example a limit of 85 and a 21/36/51/66 ladder), then score a Rockets game in which one Rockets pitcher throws more than 21 pitches. In a later Rockets game with that pitcher in the lineup's P slot:
  1. As `scorer@`, "Start game" must be disabled with "<name> can't pitch until <date>. Change the pitcher, or ask league staff to override." As `owner@` a "Rest override reason" field shows instead; Start stays off until it holds 1 to 200 characters, then the game starts and the overview lists "Rest override: <name> — <reason>" for every login, `viewer@` included.
  2. In a started game, score pitches until the fielding pitcher nears the limit: the amber banner reads "Pitch count 75 of 85 · 10 left · …". At 85 mid-batter it turns red and the batter can still be finished. When the at-bat ends, the outcome buttons lock, the banner reads "Change pitchers before the next batter." and "Pitching change" opens the substitution form with the type chosen. Undo, then redo the change: the block returns.
  3. In that form, a resting pitcher shows "Can pitch on <date>". As `scorer@` he cannot be selected; as `owner@` he can, but Make substitution stays off until a reason is typed.
  4. A name-only opponent's pitcher has no limit and no rest: no banner, nothing blocked.
- [ ] **Ending a game early** on a device: in a game whose ruleset has the mercy rule on (set it in Settings > Rules; the v2 seed does not), score the home team ahead by the mercy difference after the top of the fourth. As `scorer@` a dialog asks "Mercy rule: <team> leads <x>–<y>. End the game?" exactly once. Decline it and the "End game" banner stays on the overview and the pitch screen; scoring still works. Pressing "End game" ends the game and opens its results. `viewer@` never sees the dialog or the banner.
- [ ] **Forfeiting a started game**: as `owner@`, forfeit an in-progress game, picking the winner. The dialog reads "The plays recorded so far are kept, but it can't be scored or reopened." Afterwards the box score still shows the plays, Score at-bat is gone and there is no way to reopen it.
- [ ] **Seed games for the stats and live screens** (v2 seed, D-96). After `npx supabase db reset`, in Riverside Rec 10U:
  - Standings lists the Rockets (1-1) and the Cubs and Mavericks (one game each); the other name-only teams have no games played.
  - The Cubs game (5-1) shows two named opponents in its box score (Lefty Lopez, Sam Cho) with their earlier at-bats credited to them, and anonymous slots elsewhere. No placeholder appears in Leaders, the player directory or the pitcher board.
  - The Cubs' error shows in the team fielding line.
  - As `scorer@`: Games > "+" offers only "Start an ad-hoc game"; start one against a typed opponent, name a slot, add a batter and score a pitch. A second signed-in device (for example `viewer@`) updates without a refresh once the live view subscribes.
  - As `owner@`: Games > "+" offers "Schedule a game" as well, and the schedule form lets you add a name-only opponent.
- [ ] **Games list** on a device: a game in progress shows under "Live now" at the top; with no live game the list opens at today's (or the next) games. Editing a game with no time and leaving date and time blank keeps it under "Unscheduled".
- [x] **Phase 5 seed screens on the web** (passed 2026-10-27, web only; device check still open): Home (Live now, Coming up, Recent results), standings, leaders, the pitcher board with its team filter and resting dates, a team page, a player page and its stats, and the live view, which showed a ball a scorer recorded from another session (B1 to B2, 6 to 7 pitches) and took it back on undo. Open on the web: the player stats table cuts the season label to "2026 Sea..." at 800 px.

## Web layout checklist

Run `npx expo start --web`, sign in as `owner@example.test` and `viewer@example.test`, and visit every route at 375, 768 and 1280 px wide, in light and dark. Check:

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

## Deploying

`.github/workflows/deploy.yml` (named `Deploy`) publishes production by hand. It never runs on a push.

1. Open the repository's **Actions** tab, choose **Deploy**, then **Run workflow** on `main`. It has no inputs: it always deploys the tip of `main`.
2. Three jobs run in order, and a failure stops the rest: `guard`, then `migrate` (`supabase db push --db-url "$PROD_DB_URL" --yes`, never with the seed), then `web` (`npm ci`, `npm run build:web` with the production URL and anon key, `npx wrangler deploy`). Runs queue behind each other (`concurrency: deploy-production`) rather than cancelling.
3. Account setup, the `production` Environment (limited to `main`; D-133) and the five secrets it holds (`PROD_SUPABASE_URL`, `PROD_SUPABASE_ANON_KEY`, `PROD_DB_URL`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) are in the [production runbook](production.md).

| `guard` failure | Meaning and fix |
|---|---|
| `Deploys run only from main` | The run was started on another branch. Run it again and pick `main`. |
| `CI for this commit has not passed` | No `CI` run for that commit has finished green: it failed, is still running, or never ran. Fix or wait, then rerun. |
| `Missing secret: NAME` | That secret is empty or absent. Add it as a secret of the `production` Environment under Settings, Environments, not as a repository secret. Only the name is printed, never a value. |

`scripts/deploy-guard.sh <ref> <conclusion> <status>` holds the branch and CI checks, so it can be tried without GitHub: `bash scripts/deploy-guard.sh refs/heads/main success completed` exits 0; any other ref, conclusion or status exits 1.

## Restoring a backup

`.github/workflows/backup.yml` (named `Backup`) runs nightly at 07:30 UTC and on demand. It dumps the `public`, `auth` and `private` schemas of production with `pg_dump -Fc` (client 17, matching the server), encrypts the dump with `gpg` (AES256, symmetric, passphrase from the `BACKUP_PASSPHRASE` secret; both it and `PROD_DB_URL` come from the `production` Environment) and uploads only the `.gpg` file as an artifact kept for 30 days. Auth is included so restored accounts still sign in. If the dump hits permission errors on Supabase-owned objects in `auth`, switch that schema to `--data-only`.

To check that a backup restores:

1. Download the artifact from the run's page under the Actions tab and unzip it.
2. Start Docker Desktop, then run `bash scripts/restore-backup.sh path/to/mllb-YYYY-MM-DD.dump.gpg`. `gpg` asks for the passphrase; it is never an argument.
3. The script decrypts to a temporary folder, runs `supabase db reset --no-seed` on the local stack, loads the data with `pg_restore --data-only --disable-triggers --no-owner` connected as the local `supabase_admin` role, since `--disable-triggers` needs a superuser (a non-zero exit only prints a warning; D-132), and prints the row counts of `leagues`, `games`, `players`, `profiles`, `league_memberships` and `auth.users`. Compare them with production.

The script overwrites the local database, so run it only on a stack you can lose. It needs `gpg`, `pg_restore` and `psql` (version 17) on the path.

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
- `.github/workflows/deploy.yml`, `.github/workflows/backup.yml`, `scripts/deploy-guard.sh`, `scripts/restore-backup.sh`
- `supabase/tests/`, `src/lib/__tests__/`, `src/components/__tests__/`, `src/test/personas.ts`
