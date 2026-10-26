# Permissions

Last verified: 2026-10-26 against e0683d1

This page explains who can do what in MLLB, and where each rule is enforced. For the tables, functions and helpers named here, see the [Data model](data-model.md) page.

## The principle: the database decides

**The database is the authority. The app only hides or disables controls.**

Every read and write is checked in Postgres, by row-level security (RLS) policies, by guard triggers, and by checks inside the database functions (RPCs). The app's permission code (`src/lib/permissions.ts`) mirrors those rules so that people are not shown buttons they cannot use. If the app's mirror is wrong or out of date, the worst outcome is a button that fails with an error; it can never grant access. Some database rules are deliberately not mirrored in the app at all (they are listed below).

## Personas and roles

A person's rights come from **memberships**. There are two kinds:

- a **league membership** gives a role in a whole league (`league_memberships`);
- a **team membership** gives a role on one team (`team_memberships`).

A person can hold several at once (for example, league viewer and manager of the Tigers, or managers of two teams). Their rights are the union of all of them. Holding any team role in a league also makes them a **member** of that league, which lets them read it.

| Persona | Stored as | What it is for | How someone gets it |
|---|---|---|---|
| **Super admin** | `profiles.is_super_admin = true` | Platform operator. Counts as a commissioner in every league that exists. No impersonation. | Only by SQL or the service role. Clients can never write this column (they may update only `display_name`). The seed makes `super@example.test` one. |
| **Commissioner** | League role `commissioner` | Runs the league, including billing, deleting the league and appointing commissioners. A league always has at least one. | Creating a league (`create_league` makes the creator commissioner), or from another commissioner (invite or `set_league_role`). |
| **League admin** | League role `league_admin` | Runs the league day to day: settings, rules, seasons, schedule, all teams and rosters, members and invites. Never billing, never commissioners. | From league staff (invite or `set_league_role`). |
| **Team manager** | Team role `manager` | Runs one team: team details, coaching staff, roster, lineups, and scoring the games their team is assigned to score. | From league staff. |
| **Team admin (scorer)** | Team role `team_admin` | Keeps the book for one team: lineups, substitutions and scoring. No team or roster edits. | From league staff or the team's manager. |
| **Viewer** | League role `viewer` or team role `viewer` | Read-only access to the league. A team viewer and a league viewer have the same rights. | League viewer from league staff; team viewer from league staff or the team's manager. |

Two shorthand terms used below, matching the database helper names:

- **League staff** = commissioner or league admin of the league, or a super admin (`private.is_league_staff`).
- **Team staff** = manager or team admin of the team, or league staff of its league (`private.is_team_staff`). **Team manager** in the helper sense (`private.is_team_manager`) also includes league staff.

## The capability matrix

This is the design from the platform spec (`docs/superpowers/specs/2026-10-23-mllb-platform-design.md`, "Roles and permissions"). ✔ = allowed, ✖ = not allowed, – = not applicable.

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

### How the database refines the matrix

The database matches the matrix, with these refinements made during Phase 1 and Phase 2. Where the matrix and this list disagree, this list (the database) is right.

**Scoring and lineups**

- **Scoring authority is per game, not per team.** Each game has a `scorer_team_id` (the home team unless league staff choose otherwise). League staff, and the staff (manager or team admin) of the *scorer team*, may record pitches, plays, substitutions, undos, and start and end the game, for **both** teams. The other team's staff cannot score that game.
- **Each team edits only its own pre-game lineup, plus league staff.** A team's manager or team admin may edit that team's lineup for a game it plays in; league staff (commissioner, league admin, super admin) may edit either. Being the scorer team gives no right to the other team's lineup (the product owner's decision, D-43, since `20261025000900`); scoring and starting the game still follow the scorer rule above.
- **Lineups are locked once the game starts.** `lineup_slots` can be added or changed only while the game's status is `scheduled`, for everyone, super admins included. After that, lineup changes are substitutions. A postponed game's lineups can only be cleared (deleted, or `save_lineup` with `[]`), so its teams can change; cancelled and forfeited games are locked. A game in an archived season is locked entirely (`55000`), and it cannot be started either. `save_lineup` follows the same rules (it is security invoker).
- **Lineup players must be eligible.** `save_lineup` takes only players who are live and active on that team's roster in the game's season and not in the other team's lineup (`22023`), and `start_game` refuses a game whose saved lineups break that rule (`55000`): a lineup saved before a transfer must be fixed first. A player listed twice in one team's lineup is refused for everyone (`23505`). A substitution's incoming player must be on the team's roster too (`substitute`, `22023`), and a re-entry brings a starter back to his own batting order, once.
- **A game starts only through `start_game`.** Whoever may change a game's status, league staff and the service role included, cannot start it with a plain status update: `games_start_guard` needs `start_game`'s `game_start` event, a pitcher in each lineup and eligible lineup players (D-44). Starting is still the scorer's or league staff's (`start_game` runs as the caller).
- **Scorers have limited control of the game row.** A scorer who is not league staff may change only `games.status`, and only from `scheduled` to `in_progress` (start) or from `in_progress` to `final` (end). Rescheduling, changing teams, venue or scorer, postponing, cancelling, restoring, suspending, resuming, reopening, forfeiting and soft-deleting a game are league staff only.
- **Nobody writes a game's state version directly.** `games.state_version` moves only when an event is written or undone (trigger `game_events_bump_version`); `games_update_guard` refuses any direct change of it for every signed-in user, league staff and super admins included (`42501`). It is not a permission, but it makes two scorers on one game safe: each scoring RPC refuses a stale `p_expected_version`, and `save_lineup` a stale `p_expected_slots`, with `40001` and writes nothing (D-47). The permission checks still come first.
- **Status changes follow a fixed table, for staff too.** League staff (super admins included) may move a game only along the transition table on the [Data model](data-model.md#game-status-transitions) page: `scheduled` to `in_progress`, `postponed`, `cancelled` or `forfeited`; `postponed` to `scheduled` or `cancelled`; `cancelled` to `scheduled` ("restore"); `in_progress` to `final` or `suspended`; `suspended` to `in_progress`; `final` to `in_progress` (reopen a game ended by mistake). A final game can go nowhere else, and a `forfeited` game is terminal for everyone, staff included (`23514`). A forfeit must name the winner, one of the two teams.

**Teams and rosters**

- **Team admins cannot edit the roster or the team.** Only managers (and league staff) can.
- **Managers roster only into the current season.** A manager who is not league staff may add, change or remove roster entries only in the league's current season (`seasons.is_current`). Past seasons are league staff only.
- **No poaching.** A manager may not roster a player who is already active on another team in the same season. League staff may.
- **Transfers are league staff only.** `transfer_player` checks `private.is_league_staff` itself (`42501` for managers and everyone else). It deactivates the player's entry on the old team and activates one on the new team in one transaction, and never touches lineups or games already started (a scheduled game's saved lineup that holds him then needs changes before the game can start; see the lineup rules above). The app offers it only to league staff (`canManageLeague`): the "Transfer" button on `src/app/(tabs)/rosters/player/[id].tsx`, shown on a non-archived season where the player is active, and the `NoAccess` gate on `src/app/(tabs)/rosters/transfer.tsx`.
- **Seasons: current and archived are league staff only, and RPC-only.** `set_current_season` and `archive_season` are league staff only (`42501`), and they are the only way a client can set those flags: `seasons_rpc_only_guard` refuses a signed-in client's direct insert of a current or archived season and any direct update that changes `is_current` or `archived_at` (`42501`), league staff and super admins included. Staff still insert plain seasons and edit their names and dates directly (the app's "New season"). SQL and the service role (no signed-in user) are not bound. The current season cannot be archived, and an archived season cannot be made current (`55000`). Nobody, staff and the service role included, can add a game or roster entry to an archived season, start one of its games or set or clear one of their lineups (`55000`); unarchive it first. A manager trying it gets this `55000`, not the current-season `42501`, because `archived_season_guard` fires before `roster_entries_no_poach`.
- **Managers edit a player only through their roster.** A manager may edit a player only while that player has an active, live roster entry on the manager's team in the current season. League staff may edit any player in the league. Any manager in the league may *create* a player.
- **Managers keep editing their own current-season entries.** Changing an entry's jersey or position, or deactivating it, is never re-checked for poaching. Turning an inactive entry active is, so a manager cannot reactivate a player who is now active on another team. League staff may edit entries in any season, archived ones included: the archive guard only stops new entries, and moves, into an archived season.
- **Soft-deleting or restoring a player or team is league staff only.** Managers edit details but cannot delete.
- **Games, teams, players, rulesets and seasons cannot change league.** Their update policies pin `league_id` (the rulesets and seasons pins arrived in `20261025000100_phase3_carryovers.sql`). A user who is staff in two leagues gets `42501`, not a silent move.

**League, members and billing**

- **Only a commissioner (or super admin) may grant, change or remove a commissioner**, including issuing a commissioner invite. League admins manage every other league role.
- **A league must always keep at least one commissioner.** Demoting or removing the last one fails with `55000`, even when they remove themselves.
- **Anyone may remove themselves** from a league or a team.
- **Removing someone from a league also removes their team roles** on that league's teams.
- **A manager who is not league staff** may grant only `team_admin` or `viewer` on their team, and may not change or remove another manager (they may change or remove themselves).
- **Plan and account status are super admin only.** The commissioner reads the league account and edits billing contact name, billing email and notes; only a super admin changes `plan` or `status`. League admins cannot read the account at all.
- **Deleting (soft-deleting) or restoring a league** is commissioner or super admin only. League admins can edit the league's other settings.
- **A league may only use its own rulesets** (`leagues.ruleset_id` must point at one of them).

**Visibility**

- **Every member reads the whole league:** schedule, games, live scoring, rosters, stats, team staff and memberships.
- **Invites are visible only to their creator and to people who could issue the same invite now.** So a league admin never sees a commissioner invite (or its code), and a manager sees only their own team's team admin and viewer invites.
- **Email addresses are visible to league staff only**, through the member directory (`league_members`). Every member, viewers included, sees the directory's names and roles.
- **Profiles (names) are visible** to yourself, to people who share at least one league with you, and to super admins.
- **The league account is visible** to the commissioner and super admins only.

## Where each rule is enforced

The database column is what actually protects the data. The app column shows which predicate in `src/lib/permissions.ts` (via the `usePermissions()` hook) or other helper hides the control, and on which screens. "No UI yet" means the database already supports the action but no screen offers it.

| Capability | Database enforcement | App gating |
|---|---|---|
| Read a league's data | Every `<table>_select` policy uses `private.is_league_member` on the row's league (child tables reach their league through their parent), except three: `invites_select` (creator or `private.caller_can_issue_invite`), `league_accounts_select` (`private.is_commissioner`) and `profiles_select` (own row, `private.shares_league`, or super admin), covered in the rows below. Stats views and `v_invites` are `security_invoker`, so the same policies apply | Screens only query the active league (league-scoped queries); no predicate |
| Create a league | `create_league` (any signed-in user); `leagues` has no INSERT policy, so nothing else can | Onboarding and Settings create forms; no predicate |
| Join a league | `redeem_invite` (any signed-in user); memberships have no client INSERT | Onboarding and Settings join forms; no predicate |
| Edit league settings (name, time zone, current ruleset) | `leagues_update`: `private.is_league_staff`, ruleset must be the league's own (`private.league_of_ruleset`). `leagues_settings_guard` (everyone, on insert and on update): the time zone must be an exact `pg_timezone_names` name and the name 1 to 100 characters (`22023`); an unchanged column is not re-checked | `canManageLeague`: name and time zone on `src/app/(tabs)/settings/league.tsx`, which every member can open (read-only below staff; League settings entry from `settingsSections`). `useUpdateLeague` checks the name, and a changed zone, before writing; the screen maps the server's `22023` to plain text (`leagueSettingsErrorMessage`). Choosing among rulesets: no UI (the Rules screen edits the current one, see the Rules row) |
| Delete or restore a league | `leagues_soft_delete_guard` trigger: `private.is_commissioner` | No UI yet |
| Rules | `rulesets_insert/update`: `private.is_league_staff`; `league_id` pinned on update. A league with no ruleset gets one by an insert plus `leagues_update` of `ruleset_id`. Values (everyone, the service role included, `23514`): CHECKs `rulesets_mercy_valid`, `rulesets_mercy_run_differential_range` and `rulesets_max_pitches_range`, and the `rulesets_rest_rules_guard` trigger | `canManageLeague`: the form on `src/app/(tabs)/settings/rules.tsx`, which every member can open (read-only with the "View only" badge below staff; Rules entry from `settingsSections`). `validateRules` checks the same values first; the screen maps `23514`, `22023` and `42501` to plain text (`rulesErrorMessage`) |
| Seasons | `seasons_insert/update`: `private.is_league_staff`; `league_id` pinned on update; `seasons_rpc_only_guard` (no direct write of `is_current` or `archived_at`, `42501`). `set_current_season`, `archive_season`: `private.is_league_staff`; `archived_season_guard` trigger | `canManageLeague`: "New season", "Make current" and "Archive"/"Unarchive" on `src/app/(tabs)/settings/seasons.tsx`, which every member can open to see the list (Seasons entry from `settingsSections`). The screen offers neither action on the current season and only "Unarchive" on an archived one; the server still refuses both (`55000`) |
| Schedule a game | `games_insert`: `private.is_league_staff`; `games_default_scorer_team` and `games_snapshot_ruleset` triggers; `archived_season_guard` (`55000`); CHECK `games_venue_length` | `canManageLeague`: Games tab "+" ("New game": "Schedule a game" or "Start an ad-hoc game") and empty state (`src/app/(tabs)/games/index.tsx`); the schedule screen shows a `NoAccess` notice to anyone else (`src/components/ScheduleGameScreen.tsx`); the whole New game flow (`src/app/new-game/_layout.tsx`) |
| Change a game's schedule, teams, scorer or status | `games_update`: `private.can_score_game`, `league_id` pinned; `games_update_guard` trigger: the status transition table for staff (`23514`), non-staff scorers may only start and end (`42501`), and no one may write `state_version` (`42501`); CHECKs on the forfeit winner and the venue; `games_team_change_guard` (no team change while lineups exist, `55000`, every writer); `games_start_guard` (a start only through `start_game`'s checks, every writer); a reopen also marks the game's `game_end` undone (`games_reopen_undo_game_end`) | League staff of the game's own league: the schedule and status actions on the game's page, offered by `allowedStatusActions` (`src/lib/schedule.ts`, a mirror of the transition table, pinned by a unit test that walks every status; suspend and resume are not offered), and the edit screen (`ScheduleGameScreen`, `NoAccess` for anyone else). Scorers: start and end only, through the scoring screens (see scoring row) |
| Create a team | `teams_insert`: `private.is_league_staff` | `canManageLeague`: Rosters tab "New team" button and empty state (`src/app/(tabs)/rosters/index.tsx`), `src/app/(tabs)/rosters/new-team.tsx` |
| Edit own team details and coaching staff | `teams_update`, `team_staff_insert/update`: `private.is_team_manager` (the team's manager or league staff; team admins are refused); `teams_soft_delete_guard` (league staff only). Values (everyone, `23514`): CHECKs `teams_name_length`, `teams_short_name_length`, `teams_abbreviation_format` and the colour checks; `team_staff_name_length`, `team_staff_title_length`, `team_staff_email_format`, `team_staff_phone_format`. Removing a staff member is a soft delete through `team_staff_update` | `canManageTeam(teamId)`: "Edit" and "Edit staff" on the team screen (`src/app/(tabs)/rosters/team/[id].tsx`; everyone else gets "Coaching staff"); the form on `src/app/(tabs)/rosters/team/[id]/edit.tsx` (a notice for anyone else); add, edit and remove on `src/app/(tabs)/rosters/team/[id]/staff.tsx`, which every member can open (read-only with the "View only" badge otherwise). `validateTeamInput` and `validateStaffInput` (`src/lib/team.ts`) check the same values first; both screens map `23514`, `22023` and `42501` to plain text (`teamErrorMessage`) |
| Roster players | `players_insert`: league staff or `private.is_manager_in_league`; `players_update`: `private.can_edit_player`; `roster_entries_insert/update`: `private.is_team_manager`; triggers `roster_entries_no_poach`, `roster_entries_same_league`, `archived_season_guard`, `players_soft_delete_guard`. Values (everyone, `23514`): CHECKs `players_first_name_length`, `players_last_name_length`, `roster_entries_jersey_number_format`, `roster_entries_primary_position_check` and the bats and throws checks; one live entry per team, season and player (`roster_entries_unique_active`, `23505`). Transfers: `transfer_player` (league staff, checked explicitly; security invoker, so the roster policies and triggers apply too) | `canManageRoster(teamId)`: "Add player" and "Add existing player" on the team screen (`src/app/(tabs)/rosters/team/[id].tsx`, shown only for the current season), the gates on `src/app/(tabs)/rosters/new-player.tsx` and `add-to-roster.tsx`, and the lineup builder's add-player option. Mirrored in `src/lib/roster.ts`: `canEditRosterEntry` (a roster row opens the edit sheet only when allowed: league staff any entry; the team's manager only in the current season, and turning an entry active only when the player is not active on another team) and `canEditPlayer` ("Edit player" on `src/app/(tabs)/rosters/player/[id].tsx`: league staff, or the manager of a team the player is active on this season). "Transfer" (same screen) and `transfer.tsx` are league staff only (`canManageLeague`). `addToRosterCandidates` offers a manager only players not active elsewhere this season. `validatePlayerInput` and `validateRosterEntry` check the same values first; every roster and player screen maps refusals to plain text (`rosterErrorMessage`). The player directory (`src/app/(tabs)/rosters/players.tsx`) is read-only for everyone |
| Edit a lineup | `lineup_slots_insert/update/delete`: `private.can_edit_lineup` **and** `private.game_lineup_writable` (insert and update: `scheduled`; delete: `scheduled` or `postponed`; never in an archived season); `lineup_slots_team_in_game` and `lineup_slots_player_same_league` triggers. `save_lineup` checks the same explicitly (`42501`, `55000`), checks each player with `private.lineup_player_problem` (`22023`) and runs as the caller | `canEditLineup(game, teamId)`, the exact mirror of `private.can_edit_lineup` (pinned persona by persona in `23_lineups_start_test.sql` and `24_lineup_eligibility_test.sql`): the team must play in the game, and the caller must be its manager or team admin, or league staff (both lineups). The scorer team's staff edit only their own. Team staff UI: a scheduled game's page (`ScheduledGameLineups` on `src/app/game/[id]/index.tsx`) shows every member each team's lineup status ("Lineup needs changes" when a saved player is no longer eligible) and offers "Edit lineup" per team to whoever `canEditLineup` allows; a postponed game's page offers "View lineup" for a saved lineup instead. `src/app/game/[id]/lineup.tsx?teamId=` edits, saves and clears ("Clear lineup", after a confirmation, sends `[]`) for them while the game is `scheduled`, only clears while it is `postponed`, and shows everyone else, and everyone once the game is under way, the saved lineup read-only (the lock is mirrored there). Candidates are the team's active entries in the game's own season (`lineupCandidates`). Every `save_lineup` refusal is shown as plain text (`saveLineupErrorMessage`). The ad-hoc New game flow (`src/components/lineup-editor.tsx`, league staff only) uses the same check |
| Score a game (start, pitches, plays, free bases, baserunning events, substitutions, undo, end) | Insert/update policies on `half_innings`, `game_events`, `plate_appearances`, `pitches`, `plays`, `hit_locations`, `runner_advances`, `fielding_credits`, `substitutions`, `pitching_appearances`: `private.can_score_game`. The scoring RPCs are security invoker, so these policies apply inside them; `games_update` for the game-row lock | `canScoreGame(game)`: `ScoringGuard` in `src/components/role-ui.tsx` wraps `src/app/game/[id]/pitch.tsx`, `in-play.tsx` and `substitutions.tsx`; `src/app/game/[id]/index.tsx` hides "Score at-bat" and the live controls and shows a "View only" badge. On a scheduled game, "Start game" (`start_game`) shows only to the scorer and is disabled until both saved lineups pass the `lineup.ts` rules; its refusals (`P0002` for a caller who may not score it, `42501`, `55000`, `22023` for a lineup without a pitcher) are plain text (`startGameErrorMessage`) |
| League account and billing | `league_accounts_select/update`: `private.is_commissioner`; client INSERT revoked; `league_accounts_billing_guard` (plan and status: super admin) | `canManageAccount`: `src/app/(tabs)/settings/account.tsx` and the Account entry in Settings (`settingsSections` in `src/lib/league-settings.ts`) |
| Set or remove league roles (including commissioners) | `set_league_role`, `remove_league_member`: league staff, commissioner rules, last-commissioner rule (`55000`) | `leagueRowActions` in `src/lib/members.ts` on `src/app/(tabs)/settings/members.tsx` (its own mirror of the rule, not `usePermissions`); the last-commissioner rule is left to the server |
| Set or remove team roles | `set_team_role`, `remove_team_member`: `private.is_team_manager` plus the manager limits | `teamRowActions` and `visibleMemberGroups` in `src/lib/members.ts` (a manager sees only the teams they manage) |
| See the member directory | `league_members`: any league member; emails only for league staff | Members screen shown to league staff and managers (`settingsSections`) |
| Issue invites | `create_invite`: `private.can_issue_invite` for the caller | `canInviteTo(scope)` through `issuableRoles` and `inviteScopeChoices` in `src/lib/invites.ts`, on `src/app/(tabs)/settings/invites.tsx`; Invites entry shown by `settingsSections` |
| See invites | `invites_select`: creator, or `private.caller_can_issue_invite`; read through `v_invites` | The invites screen lists `v_invites` |
| Revoke invites | `revoke_invite`: creator, league staff, or the team's manager (team invites) | `canRevokeInvite` in `src/lib/invites.ts` |
| Edit own profile name | `profiles_update_self` (own row), UPDATE granted on `display_name` only, `profiles_display_name_guard`; `update_my_profile` | Settings profile section; no predicate |
| Make someone a super admin | No client privilege on `profiles.is_super_admin` | None (SQL or service role only) |

`isViewerOnly` in `src/lib/permissions.ts` (a league or team viewer with no other role) is used by the Games tab: the header shows the "View only" badge in place of "+" (`src/app/(tabs)/games/index.tsx`).

## Invites

An invite is a short code that grants one role at one **scope**: the whole league (a league role) or one team (a team role). The scope and role must match: a league invite grants `commissioner`, `league_admin` or `viewer`; a team invite grants `manager`, `team_admin` or `viewer`.

**Who may issue which invite** (`private.can_issue_invite`, used by `create_invite`; a super admin may issue anything in a league that exists):

| Invite grants | Scope | May be issued by |
|---|---|---|
| `commissioner` | League | A commissioner of the league |
| `league_admin` or `viewer` | League | League staff (commissioner or league admin) |
| `manager` | Team | League staff |
| `team_admin` or `viewer` | Team | League staff, or the manager of that team |

**Creating.** `create_invite` checks the role fits the scope, that the league is live, that the team is a live team of that league, and the limits: 1 to 500 uses (default 1) and an expiry of more than zero and at most 90 days (default 14 days). The code is 8 random characters from an alphabet without `0`, `O`, `1` or `I`.

**Redeeming.** `redeem_invite` matches the code case-insensitively, ignoring surrounding spaces, and locks the invite so two people cannot use the last use at once. It refuses, always with `22023`, a code that is unknown, revoked, expired, used up, for a deleted league or team, or whose **creator can no longer issue it** (for example, a league admin who has since been removed). The membership is then added at the invite's scope. An invite **never demotes**: if the person already has an equal or higher role there, nothing changes and the use is not counted. A team invite creates only the team membership, which is enough to read the league.

**Revoking.** `revoke_invite` sets `revoked_at` and is allowed for the invite's creator, league staff, and (for team invites) the team's manager. Revoking twice keeps the first time.

**Seeing.** An invite (including its code) is visible only to its creator and to people who could issue the same invite now. Note that `revoke_invite` lets league staff revoke an invite they cannot see (for example, a league admin revoking a commissioner invite by id). That is a nuisance, not an escalation.

## When the database says no

| What the client sees | When |
|---|---|
| `42501` (insufficient privilege) | Not signed in; an RPC's own role check fails; a guard trigger refuses (soft delete, billing, game update including a direct `state_version` write, no-poach, current season, or `seasons_rpc_only_guard` on a direct write of a season's current or archived flag); an INSERT that fails a policy ("new row violates row-level security policy"); a direct write to a table whose client privilege was revoked (memberships, invites, `league_accounts` inserts). |
| `P0002` (not found) | The id does not exist or is not visible. **A league member who may read a game but not score it gets `P0002` from a scoring RPC**, because the RPC's `select … for update` hides rows the caller may not update. Treat it as a refusal. |
| `55000` (wrong state) | "A league must keep at least one commissioner"; a game that is not in the state the call needs (not started, already final, or not `scheduled` for `save_lineup`, which also accepts `[]` on a postponed game); a lineup with a player who is no longer eligible, for `start_game`; a plain status update that tries to start a game without `start_game` (`games_start_guard`); archiving the current season, making an archived season current, or adding a game or roster entry to an archived season, starting one of its games or writing one of their lineups; changing the teams of a game that has lineups (`games_team_change_guard`). |
| `22023` (invalid argument) | Bad input to an RPC, an impossible play, any unusable invite code, a lineup player who is not on the team's roster in the game's season or is in the other lineup (`save_lineup`), an incoming player who is not on the team's roster in the game's season or a re-entry that breaks the rule (`substitute`: only a starter, at his own batting order, once), or a league name or time zone that `leagues_settings_guard` refuses. |
| `40001` (retry on fresh data) | The game changed since the caller read it: a scoring RPC's `p_expected_version` is not the game's current version, or `save_lineup`'s `p_expected_slots` is not the team's stored lineup. Nothing was written; reload and decide again (D-47). |
| `23514` (check violation) | League staff tried a status move outside the transition table; a forfeit without a winner or with a winner who is neither team; an integrity trigger (same league, team in game); a ruleset value the rules checks refuse (`rulesets_mercy_valid`, `rulesets_mercy_run_differential_range`, `rulesets_max_pitches_range`, `rulesets_rest_rules_guard`); a team or coaching staff value the team checks refuse (`teams_*`, `team_staff_*`); a player or roster entry value the roster checks refuse (`players_first_name_length`, `players_last_name_length`, `roster_entries_jersey_number_format`, `roster_entries_primary_position_check`); a game venue over 80 characters or blank (`games_venue_length`). |
| `23505` (unique violation) | A second live roster entry for the same player on the same team in the same season (`roster_entries_unique_active`). Reactivate the existing entry instead. Also a player listed twice in one team's lineup by a direct write (`lineup_slots_one_slot_per_player`; `save_lineup` refuses that first with `22023`). |
| No error, nothing changed | A direct table UPDATE of a row the caller may read but not update matches zero rows instead of failing. The app checks for this where it matters (the account, league settings, team, coaching staff, player and roster entry writes throw code `42501`, which `adminErrorMessage` on the account and league settings screens, `teamErrorMessage` on the team edit and coaching staff screens, and `rosterErrorMessage` on the roster and player screens, show as "You don't have permission to do that."). `useCreatePlayer` checks its cleanup the same way (see D-35 on the [Decision log](decisions.md) page). |

The app turns the membership and settings codes into plain messages in `src/lib/league-settings.ts` (`adminErrorMessage`: `55000` → "A league needs at least one commissioner", `42501` → "You don't have permission to do that.", `P0002` → "That no longer exists"; any other error shows its text only when it is a `FriendlyError`, otherwise the screen's fallback), and invite redemption failures in `src/lib/league-onboarding.ts`. The Seasons screen uses `seasonErrorMessage` in `src/lib/seasons.ts` instead, because its `55000` means the season is in the wrong state: "The current season can't be archived" or "An archived season can't be made current". The Rules screen uses `rulesErrorMessage` in `src/lib/ruleset.ts`: a `23514` gets a message for the check that refused (named in the database message), `22023` and other invalid values a general "Those rules aren't valid", `42501` the usual permission text, and no raw database text is shown. The team edit and coaching staff screens use `teamErrorMessage` in `src/lib/team.ts` the same way: a `23514` names the field whose check refused. The team roster, player directory, player, add-to-roster and new player screens use `rosterErrorMessage` in `src/lib/roster.ts`: a `23514` names the field; the no-poach and current-season `42501`s (told apart by the trigger's wording) and the archived-season `55000` get their own plain lines; `23505` says the player is already on the roster; any other database code gets a general line, never the raw text. An error with no database code is shown only when it is a `FriendlyError` (`src/lib/friendly-error.ts`: the hooks' own checks, "no league", "no current season", the half-saved player); a network failure or a bug gets the screen's fallback text.

## Known gaps

- **Soft-deleted leagues and teams still grant access.** The `private.*` helpers do not check `deleted_at`, so members of a soft-deleted league can still read and write it directly. Must be handled before "delete league" ships.
- **Scorers can write scoring tables directly.** RLS decides *who* may write a game's tables, but a scorer could bypass the RPCs' play validation by writing rows directly. Only who-may-write is a security boundary.
- **The member directory is league-wide.** `league_members` returns every member's name and roles (without emails) to every member, viewers included. Deferred, not a security gap by ruling.
- **Managers lose player edit rights** when they deactivate a player's entry, and every manager loses them when a new season becomes current, until players are re-rostered. Phase 3 designs for it: the team screen keeps inactive entries visible so the manager can reactivate them, and "Add existing player" re-rosters last season's players into the new one. The app mirrors the rule (`canEditPlayer`), so it never offers the edit in between.

## Sources

- `supabase/migrations/20261023000100_league_tenancy_schema.sql`: memberships, invites, `private.*` helpers, same-league triggers, league soft-delete guard
- `supabase/migrations/20261023000200_role_based_access.sql`: every RLS policy and grant
- `supabase/migrations/20261023000250_games_update_guard.sql`: game update guard, `league_id` pin, ruleset ownership
- `supabase/migrations/20261023000300_league_membership_rpcs.sql`: `can_issue_invite` and the membership and invite RPCs
- `supabase/migrations/20261023000400_phase1_hardening.sql`: invite visibility, lineup lock, status transitions, no-poach, soft-delete and billing guards
- `supabase/migrations/20261024000100_phase2_db.sql`: current-season roster rules, `league_members`, `v_invites`, profile rules
- `supabase/migrations/20261025000100_phase3_carryovers.sql`: `league_id` pinned on rulesets and seasons; same-league and team-in-game integrity triggers
- `supabase/migrations/20261025000200_phase3_league_ops.sql`: season archiving and current-season RPCs, the status transition table, forfeit winners, `transfer_player`, `save_lineup`
- `supabase/migrations/20261025000400_ruleset_rules.sql`: the ruleset value checks
- `supabase/migrations/20261025000500_team_details_checks.sql`: the team and coaching staff value checks
- `supabase/migrations/20261025000600_player_roster_checks.sql`: the player and roster entry value checks
- `supabase/migrations/20261025000700_game_venue_check.sql`: the game venue check
- `supabase/migrations/20261025000800_reopen_and_lineup_team_guard.sql`: a reopen takes back `game_end`; no team change while lineups exist
- `supabase/migrations/20261025000900_lineup_eligibility_and_archived_games.sql`: each team edits only its own lineup (plus league staff); lineup players checked against the roster; a postponed game's lineups can be cleared; an archived season's games can't start or change lineups
- `supabase/migrations/20261026000100_phase4_integrity.sql`: a game starts only through `start_game` (`games_start_guard`); `substitute` checks the incoming player's roster entry; a season's current and archived flags are RPC-only (`seasons_rpc_only_guard`)
- `supabase/migrations/20261026000200_scoring_version_guard.sql`: `games.state_version` is trigger-written only; stale scoring and lineup writes are `40001`
- `supabase/migrations/20261026000300_baserunning_events.sql`: `record_runner_event`, scorer only like every scoring RPC (security invoker)
- `supabase/tests/06_permission_matrix_test.sql`, `13_phase1_hardening_test.sql`, `14_phase2_db_test.sql`, `15_phase3_carryovers_test.sql`, `16_phase3_league_ops_test.sql`, `17_league_settings_guard_test.sql`, `18_ruleset_rules_test.sql`, `19_team_details_test.sql`, `20_players_rosters_test.sql`, `21_game_schedule_test.sql`, `22_reopen_lineup_guard_test.sql`, `23_lineups_start_test.sql`, `24_lineup_eligibility_test.sql`, `25_phase4_integrity_test.sql`, `26_version_guard_test.sql`, `27_baserunning_test.sql`: the database permission tests
- `src/lib/permissions.ts`: the app's mirror (`computePermissions`, `usePermissions`)
- `src/lib/members.ts`, `src/lib/invites.ts`, `src/lib/league-settings.ts`, `src/lib/league-onboarding.ts`, `src/lib/seasons.ts`, `src/lib/ruleset.ts`, `src/lib/team.ts`, `src/lib/roster.ts`, `src/lib/schedule.ts`: member, invite, season, rules, team, roster, schedule and error-message helpers (`roster.ts` also holds `canEditRosterEntry` and `canEditPlayer`)
- `src/components/role-ui.tsx`, `src/components/lineup-editor.tsx`, `src/components/ScheduledGameLineups.tsx` and the screens under `src/app/` named above
- `docs/superpowers/specs/2026-10-23-mllb-platform-design.md`: the capability matrix
- `docs/HANDOFF.md`: deferred items
