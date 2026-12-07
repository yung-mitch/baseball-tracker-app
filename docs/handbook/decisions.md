# Decision log

Last verified: 2026-11-12 against d45f489

This page records the significant decisions behind MLLB: what we chose, why, and what it costs. Read it before you undo something that looks odd. There was usually a reason.

Each entry has a number, date, status (**Active**, **Superseded by D-n**, or **Revisit in Phase n**), the decision, why, and the trade-off. Add new entries at the bottom, and never renumber. When a decision is reversed, mark the old entry *Superseded* and add a new entry rather than deleting it.

Dates are when the decision took effect in the repository: the commit or migration that introduced it (or, for the early database decisions, the design spec). Sources for the early entries are the design specs in `docs/superpowers/specs/`, the git history, and the build ledgers: per-phase progress notes that the build process keeps locally in `.superpowers/sdd/` and does not commit. See [Sources](#sources).

## Data and backend

### D-1 · Supabase (Postgres) as the backend
*2026-09-14 · Active*
**Decision:** use Supabase for the database, auth and API, run locally in Docker through the Supabase CLI.
**Why:** a real relational database for a rules-heavy domain, built-in auth, an instant API, and row-level security for multi-tenant access. All of it runs locally for development and tests.
**Trade-off:** business rules live partly in SQL, which needs SQL skills and pgTAP tests.

### D-2 · An append-only event log for games (the "event spine")
*2026-09-18 · Active*
**Decision:** everything that happens in a game is an inserted row in `game_events` with a per-game sequence number. Each event's details go in a typed table joined 1:1 (pitches, plays, substitutions, and so on).
**Why:**
- A total order per game makes replay and undo simple.
- Real columns and foreign keys give integrity and fast stats.
- An append-only log can't conflict when two devices sync.

**Trade-off:** more tables than one JSON blob, and stats must be derived rather than stored.

### D-3 · Undo marks events; it never deletes them
*2026-09-18 · Active*
**Decision:** undo sets `undone_at` on an event. Every view and calculation ignores undone events.
**Why:** scorers mistap constantly, and the full log stays for audit and for answering "why does this box score look wrong?".
**Trade-off:** every query must remember to filter `undone_at is null`.

### D-4 · Built for offline from the start
*2026-09-18 · Active (the offline client itself is not built yet)*
**Decision:**
- Primary keys are client-generated UUIDs.
- Mutable tables use soft delete (`deleted_at`) and `updated_at`.
- Mutable rows resolve conflicts as last-write-wins.

**Why:** a device with no signal at a ballfield must still create records that never collide.
**Trade-off:** no serial IDs, and soft-deleted rows must be filtered everywhere.

### D-5 · Statistics are SQL views, not stored totals
*2026-09-18 · Active*
**Decision:** derive box scores and stats from the event log with views.
**Why:** there is one source of truth, and if a scoring rule was wrong the stats fix themselves once it's corrected.
**Trade-off:** the views get heavier as data grows, and may need materialising later (Phase 5).

### D-6 · Categorical columns are `text` with CHECK constraints, not enums
*2026-09-18 · Active*
**Why:** adding a value is a plain migration, and text maps cleanly onto an offline client.
**Trade-off:** typos are caught by the CHECK constraint, not by the type system.

### D-7 · Pitches record outcome and zone location only
*2026-09-18 · Active*
**Why:** a single volunteer scorer can't know pitch type or velocity.
**Trade-off:** no pitch-type analytics.

### D-8 · Rulesets are configurable per league
*2026-09-18 · Active*
**Why:** one app serves youth, high school and adult play: regulation innings, mercy rule, and pitch-count and rest rules.
**Trade-off:** rule logic must read the ruleset rather than hard-code numbers. Enforcement comes in Phase 4.

### D-9 · Scoring goes through server functions (RPCs), and the server derives game state
*2026-10-16 · Active*
**Decision:** the app records pitches, plays, undos and substitutions by calling Postgres functions. `get_game_state` returns the score, count, runners and upcoming batters.
**Why:**
- Each action is one transaction.
- Server-side rules can't be bypassed.
- The client never has to replay events itself.

**Trade-off:** scoring logic lives in PL/pgSQL and is tested with pgTAP.

## Tenancy and permissions

### D-10 · Multi-league tenancy, with per-role row-level security
*2026-10-23 · Active. Supersedes the original single-owner model.*
**Decision:**
- Every league-owned row carries `league_id`.
- Access comes from league and team memberships, checked by `private.*` security-definer helper functions inside RLS policies.
- The original `owner_id = auth.uid()` model was removed.

**Why:** the product became a whole-league platform with six personas (see [Permissions](permissions.md)).
**Trade-off:** the policies are more complex, so they're covered by a pgTAP permission matrix.

### D-11 · The database is the authority; the app only hides or disables controls
*2026-10-23 · Active*
**Why:** a client can always be bypassed. `src/lib/permissions.ts` mirrors the DB helpers purely so the UI doesn't offer actions that will fail.
**Trade-off:** each rule exists twice, in SQL and in TypeScript, and they must be kept in step. [Permissions](permissions.md) maps each pair.

### D-12 · Scoring authority belongs to one team per game
*2026-10-23 · Active*
**Decision:** each game has a `scorer_team_id`, the home team by default. That team's staff, plus league staff, record events for both sides. Each team's staff edits its own pre-game lineup (until `20261025000900` the scorer could edit both; see D-43).
**Why:** one official scorebook per game, as on paper.

### D-13 · People join by invite code; any signed-in user can create a league
*2026-10-23 · Active*
**Decision:** a new league's creator becomes its commissioner. Super admin is a database flag that only SQL or the service role can set. There is no impersonation.

### D-14 · Billing is a permission area only
*2026-10-23 · Active*
**Decision:** commissioners edit billing contact fields. `plan` and `status` are read-only to them and writable by super admin only. There is no payment processor yet.

### D-15 · Non-staff managers roster only into the current season
*2026-10-24 · Active · Revisit in Phase 3*
**Decision:** a team manager can add players only to the league's current season, and can edit a player only through an active, current-season roster entry.
**Why:** this closes a hole where a manager could gain edit rights over another team's player by rostering them in another season.
**Trade-off:**
- Managers can't prepare next season's roster; staff can.
- Deactivating a player's entry, or moving to a new current season, removes the manager's edit rights until the player is re-rostered.

Phase 3's seasons work must design for this.

## App

### D-16 · Expo with expo-router, one codebase for iOS, Android and web
*2026-09-14 · Active*
**Why:** one TypeScript codebase across all three platforms. File-based routing gives deep links for free.
**Trade-off:** Expo APIs change between SDKs, so we always check the versioned docs (`AGENTS.md`).

### D-17 · React Query for all server state, with no global store
*2026-10-16 · Active*
**Decision:**
- Query keys for league data put the league id **second**, after the name of the data: `['teams', leagueId]`, never `[leagueId, 'teams']`. The position matters. When the active league changes, `LeagueProvider` removes every query whose second key element is the old league id, so a key with the id anywhere else would survive the switch and show one league's data in the next.
- The cache is cleared on sign-out and when the signed-in user changes.
- Queries refetch when the app returns to the foreground.

**Why:** server data is the state that matters, and React Query handles caching and invalidation well.

### D-18 · The active league lives in a context and is remembered per user
*2026-10-23 · Active*
**Decision:** `LeagueProvider` loads the user's memberships, keeps the active league in AsyncStorage under `mllb.activeLeague.<userId>`, and falls back to the first league. Switching league clears league-scoped queries and resets the tabs.

### D-19 · A session is stored encrypted on native (LargeSecureStore)
*2026-09-14 · Active*
**Why:** Secure Store's roughly 2 KB value limit can't hold a session. Keeping an AES key in Secure Store and the encrypted session in AsyncStorage gives both the capacity and the protection.

### D-20 · Password reset uses PKCE, and the app handles the link itself
*2026-10-24 · Active. Supersedes an interim implicit-flow version.*
**Decision:**
- The Supabase client uses `flowType: 'pkce'`.
- A reset email links to `/reset-password?code=…`. The app exchanges the code only:
  - on the device that requested the reset, which holds the verifier;
  - when nobody is signed in;
  - once per link.
- No session is ever built from tokens in a URL.
- Error wording is fixed and never copied from the link.

**Why:**
- The earlier implicit flow put live tokens in the URL, so a crafted link could sign someone into an attacker's account.
- PKCE closes that by design, and needs far less defensive code.
- The product owner asked for the robust fix over incremental patches.

**Trade-off:**
- Only the most recent reset email works, and only on the device where it was requested. Opening an older email also spoils the newest one.
- auth-js 2.116 supports several pending resets only behind an experimental flag, which we chose not to enable.

### D-21 · The app owns all auth deep links (`detectSessionInUrl: false`)
*2026-10-24 · Active*
**Why:** one code path on every platform, with every check in our own tested code.
**Note:** if email confirmations are turned on, sign-up links will also carry `?code=` and need a handler. None exists yet.

## Process

### D-22 · Build phase by phase with test-first subagent development, reviewed per task and per phase
*2026-10-23 · Active*
**Decision:**
- Each phase gets a spec and a plan (`docs/superpowers/`).
- Each task is built test-first and reviewed for spec compliance and quality.
- Each phase gets a whole-branch review and one fix wave.
- Decisions taken on the owner's behalf are recorded as rulings and reported.

### D-23 · Local branches only, for now
*2026-10-23 · Active*
**Decision:** there is no git remote yet, so phases are local branches merged into `master` by the product owner. GitHub CI is planned for Phase 6.

### D-24 · Documentation moves with the code
*2026-10-24 · Active*
**Decision:** this handbook is updated in the same change as the code it describes. A Jest test fails when a migration, a public DB function or a public view isn't documented. See the [README](README.md).
**Why:** it keeps comprehension debt low as features pile up. The plan is to move the handbook to a wiki or Confluence later.

## Data and backend, continued (Phase 3)

### D-25 · `_`-prefixed scoring helpers stay in `public`
*2026-10-24 · Superseded by D-46*
**Decision:** the internal scoring helpers (`_next_seq`, `_new_event`, `_lineup`, `_outs`, `_runners` and the rest) stay in the `public` schema, executable by `authenticated`. Moving them to a private schema is deferred to the Phase 4 scoring work.
**Why:**
- They are security invoker, so they run with the caller's own rights and RLS. They can do nothing a caller couldn't already do with direct table writes.
- The scoring RPCs call them, and Postgres needs EXECUTE for `authenticated` on an invoker function that an invoker function calls. Revoking it would break scoring.
- The app calls `_lineup` directly to show the current lineup, so a move also changes client code.

**Trade-off:** the helpers show up in the generated API types and the public function list. The Phase 4 scoring rework touches these functions anyway, so the move is cheaper there.

### D-26 · The ruleset snapshot is taken by the database on insert and again at the start
*2026-10-24, revised 2026-10-26 · Active*
**Decision:**
- The `games_snapshot_ruleset` trigger fills `games.ruleset_snapshot` when a game is inserted with none (null, or `{}`, which is also the column default). It copies the league's current ruleset (`leagues.ruleset_id`) as JSON. A non-empty snapshot sent by the client is kept as given.
- The `games_update_snapshot_ruleset` trigger (`20261025000900`) takes the snapshot again when the game starts (`scheduled` to `in_progress`, by `start_game` or a plain status update), from the league's ruleset at that moment. A league with no ruleset keeps the game's snapshot.
- After the start the snapshot never changes: an in-progress, suspended or final game keeps the rules it started with, whatever is edited later.
- The Rules screen says so: "Changes apply to games that haven't started yet. Games already started keep the rules they started with."

**Why:**
- Rules edited mid-season must not rewrite history: a game that has had a first pitch keeps the rules it was played under (Review focus 2, as revised by the product owner at the final Phase 3 review).
- But most leagues enter the whole season's schedule in the first week. With a snapshot taken only at creation, a mid-season rule change (a lower pitch limit after an injury scare, say) would reach none of the games already on the schedule, which is most of the remaining season. A commissioner expects games not yet played to follow the new rules, and Phase 4 enforces pitch counts and rest from the snapshot, so it stops being cosmetic then. The product owner chose to refresh at the start (final review, "Rulings I'd question").
- Every way of creating or starting a game (the schedule, the ad-hoc "new game" flow, the seed, SQL) gets the same snapshot without each client reading and copying the ruleset. Before the insert trigger, the app sent `{}`, so pitch-count rest rules never applied to app-created games.
- A trigger rather than a step in `start_game`: staff and the service role can start a game with a plain status update too. Its name sorts after `games_update_guard`, so a non-staff scorer's start, which may change only `status`, is not refused for the snapshot the trigger writes.

**Trade-off:**
- A scheduled game shows the rules it was created with until it starts; anything that reads the snapshot before the first pitch (nothing in the app does today) sees the creation-time rules.
- A rule edited during a game reaches only games not yet started; a game in progress can't be moved onto the new rules.
- A client can still send its own non-empty snapshot at insert. Only trusted flows do that today (the seed), the start replaces it anyway when the league has a ruleset, and the column has no shape check.

*Revised 2026-10-26:* first decided as a snapshot at creation only, never refreshed. The final Phase 3 review questioned it, and the product owner chose to refresh it at the start.

### D-27 · Status transitions are a fixed table enforced by `games_update_guard`
*2026-10-24 · Active*
**Decision:** a game's `status` changes only along one table (see [Data model](data-model.md#game-status-transitions)): `scheduled` to `in_progress`, `postponed`, `cancelled` or `forfeited`; `postponed` to `scheduled` or `cancelled`; `cancelled` to `scheduled` ("restore"); `in_progress` to `final` or `suspended`; `suspended` to `in_progress`; `final` to `in_progress` (staff only: reopen). `forfeited` has no way out. The table binds league staff and super admins too (`23514`). Non-staff scorers keep their narrower start and end rights (`42501`). Only the service role is exempt.
**Why:**
- A postponed, cancelled or forfeited game must never be started, scored or have its lineups changed, and a cancelled game comes back only when staff choose "restore". That is only true if no direct table update can skip a step.
- One table in one trigger is easy to test row by row (pgTAP) and to mirror in the app (`allowedStatusActions`, Phase 3 Task 8).

**Trade-off:**
- League staff can still reopen a final game (`final` to `in_progress`), so a mistaken "End game" never strands a game; correction tooling comes in Phase 4. A final game can't be moved back to `scheduled`, and a forfeit can't be turned back into a game by anyone but the service role.
- Reopening is still a plain status update, but since `20261025000800_reopen_and_lineup_team_guard.sql` the same transaction marks the game's latest live `game_end` undone (`games_reopen_undo_game_end`, the marker Undo uses), so the next Undo takes back the last real play and ending the game again writes a fresh `game_end`. Before that, the stale `game_end` sat in the undo stack and one Undo press appeared to do nothing.
- Adding a status means changing the trigger, the CHECK and the app's mirror together.
- A forfeit was possible only from `scheduled`. **Revised by D-53** (`20261026000500`): league staff may now forfeit an in-progress, suspended or final game too, keeping its events; how standings and stats treat them is Phase 5's call.

## App, continued (Phase 3)

### D-28 · Writes wait for a fresh current season
*2026-10-24 · Active*
**Decision:** `requireSeasonScope` (used by "create game" and "add player") reads the current season with `queryClient.query`, which returns the cached season while it is fresh (30 seconds) and otherwise refetches and waits for the result. It used to use `ensureQueryData`, which never refetches a cached value.
**Why:**
- Once staff can change the current season from another device, a cached season can be wrong. A cached "no current season" would block every write until the app restarted, and a cached old season would put new games and roster entries in the wrong season without any error.
- `ensureQueryData` with `revalidateIfStale: true` was considered and rejected: it returns the stale value at once and only refetches in the background, so the write that triggered it still uses the stale season.

**Trade-off:** a write can take one extra round trip when the cached season is older than 30 seconds. Within those 30 seconds a change made on another device can still be missed; the device that made the change refreshes its own cache straight away.

### D-29 · League settings and Seasons are open to every member, read-only below staff
*2026-10-24 · Active*
**Decision:** the League settings (name, time zone) and Seasons screens are listed in Settings for every member of the league. League staff (`canManageLeague`) get the edit controls; everyone else sees the same information without them. "Make current" asks first through `confirmAction`, a non-destructive confirm; archiving does not ask, because unarchiving undoes it.
- An archived season is read-only for play (`20261025000900`): its games can't be started (`start_game`, and the `games_archived_start_guard` trigger for any writer) and their lineups can't be set or cleared (`save_lineup`, the `lineup_slots` policies), all `55000`. Staff can still edit, postpone, cancel or reschedule those games, and correct roster entries; to play a game, unarchive the season first.
**Why:**
- Every member reads the league's name, time zone and seasons anyway (the `leagues_select` and `seasons_select` policies), and seeing which season is current explains what Rosters and Games show.
- Changing the current season moves rosters and new-game defaults for the whole league, so it deserves a pause. But it isn't destructive (it can be changed back), so a red "destructive" button would mislead.
- "Archived" should mean frozen for play: a scheduled game left in last season must not be started, scored and counted by mistake.

**Trade-off:**
- Two more Settings entries for members who can't change anything there.
- Archiving freezes only the start and the lineups. A game already in progress when its season stops being current can still be scored and ended, and staff can still edit any game of the season; only the current season can't be archived. Making every write on an archived season's rows refuse is a larger change, deferred.

### D-30 · League name and time zone are checked by the database on every write
*2026-10-24 · Active*
**Decision:** the `leagues_settings_guard` trigger (`20261025000300_league_settings_guard.sql`) checks every insert of `leagues` (so `create_league` too), and every update that changes the name or time zone. The time zone must exactly match a `pg_timezone_names` name, the rule `create_league` already used. The name is trimmed of spaces, tabs and line breaks and must then be 1 to 100 characters. Both refusals are `22023`, and the trigger binds everyone, the service role included. League settings updates `leagues` directly (the `leagues_update` policy, league staff only). In the app, `useUpdateLeague` and the screen run `validateLeagueSettings` first, and the screen maps the trigger's `22023` to plain text (`leagueSettingsErrorMessage`). The app check is a first filter, not the rule. `isKnownTimezone` aims to refuse only what the database would refuse for sure: zones `Intl` can't resolve, `+`/`-` offsets, padding and wrong case. It is applied only when the zone changed.
**Why:**
- Times are stored as UTC and entered and shown in the league's zone, so a bad zone breaks every game time.
- Only an exact name means the same thing to `Intl` and Postgres. Postgres reads `+05:00` as UTC−5, `Intl` as UTC+5, ten hours apart.
- The app can't demand the exact name `Intl` resolves to. `Intl` reports several current IANA names under older aliases (`Asia/Kolkata` as `Asia/Calcutta`, `Europe/Kyiv` as `Europe/Kiev`, `Etc/UTC` as `UTC`), while `pg_timezone_names` and the trigger accept the current names.
- One limit for insert and update. The 100-character limit is the app's existing `validateLeagueName` rule, so the create form, the settings form and the database agree.

**Trade-off:**
- On update only changed columns are checked, so a legacy row with an odd zone or a long name can still have its other columns edited, and the app doesn't re-check an unchanged zone either.
- A wrong name that passes the app's first check, such as a lower-case alias `Intl` resolves to a different name, is refused only by the database. The user then sees the same "not recognised" message, one round trip later.
- Changing the zone keeps every game's stored UTC instant, so games already scheduled show at a new local time (a 7:00 PM Chicago game reads 8:00 PM after a switch to New York). That is right when the league really moves, and wrong when a commissioner is correcting a zone that was set by mistake. The League settings screen says so under the picker ("Changing the time zone moves the local time shown for games already scheduled."); re-timing the scheduled games is left to the commissioner.
- What `Intl` resolves is unverified on Hermes (iOS and Android). A difference there mostly changes which wrong names the app catches itself, because the database still decides; but a valid zone that Hermes can't resolve at all would be refused by the app before the database sees it.

*Revised before merge:* this entry was first an app-only check, then a database check on update only with an exact-`Intl`-name app rule. Review found that the app rule refused valid current names and that `create_league` had no length limit. Both are fixed here.

### D-31 · Rules are edited in place, checked by the database, with rest tiers highest first
*2026-10-24 · Active*
**Decision:** the Rules screen (`src/app/(tabs)/settings/rules.tsx`) edits the league's current ruleset (`leagues.ruleset_id`) in place with a direct UPDATE (`rulesets_update`, league staff). A league with no current ruleset shows the defaults, and its first save inserts a ruleset and points `ruleset_id` at it. `20261025000400_ruleset_rules.sql` makes the database enforce the same rules as the app's `validateRules`: CHECKs `rulesets_mercy_valid`, `rulesets_mercy_run_differential_range` (1 to 99, the app's two-digit field) and `rulesets_max_pitches_range`, and the `rulesets_rest_rules_guard` trigger for the rest ladder, all `23514`. The trigger fires on insert and on any update that writes the ladder; the migration swept every existing row through it. Rest-day tiers are stored, shown and edited highest pitch count first. Down the list `min_pitches` strictly decreases (1 to 200) and `rest_days` never increases (0 to 7). The screen maps every refusal to plain text (`rulesErrorMessage`).
**Why:**
- Each game copies the rules when it is created and again when it starts (`games_snapshot_ruleset`, `games_update_snapshot_ruleset`; D-26), so editing in place can't change a game already started. A new ruleset per save would only pile up rows nobody can choose between, because there is no ruleset picker.
- The database is the authority (D-30 does the same for league settings): a client or the service role that skips the app must not be able to store a mercy inning past regulation or a ladder `v_pitcher_workload` misreads.
- Highest first is how the seed and the column's own comment already store the ladder, and how youth leagues usually publish it ("66+ pitches: 4 days"). The task brief said "strictly increasing", read as listed lowest first. Keeping the stored order means existing rows pass unchanged and the form round-trips without reordering. "More pitches never means less rest" is the same rule either way. `v_pitcher_workload` takes the highest rest-day count of the tiers reached, so it reads any order the same.
- The ladder is a trigger, not a CHECK, because comparing neighbouring array elements needs a loop. A CHECK calling a helper function would need EXECUTE (and, in `private`, schema USAGE) for every role that writes rulesets, the service role included.

**Trade-off:**
- With mercy off, the inning is not checked beyond the old "more than 0" column rule (the run difference keeps its 1 to 99 cap). The app keeps usable values so turning mercy back on restores them.
- A league with no ruleset is saved in two writes (insert, then point `ruleset_id`), not atomically. Only leagues made outside the app reach this path: `create_league` and the seed always set `ruleset_id`. Only staff get that far, and both writes pass the same staff policy, so in practice only a network or session failure between them breaks it. When it does:
  - the inserted ruleset is left unused, and each retry adds another, because `ruleset_id` is still null when the retry reads it;
  - two first saves at the same time create two rulesets. The last pointer wins, and the other save's edit is silently lost.

  The orphans are invisible and harmless. No reuse logic was added for a legacy-only path; an RPC doing both writes in one transaction would close it if it ever matters.
- The trigger fires only when the ladder is written, not on every update. A legacy row with a bad ladder can still be renamed or soft deleted, but not saved with that ladder. The migration's sweep found no such rows: the seed and `create_league`'s `[]` pass.

### D-32 · Team and coaching staff values are plain CHECKs that refuse, not fold
*2026-10-24 · Active*
**Decision:** `20261025000500_team_details_checks.sql` makes the database enforce what the team edit and coaching staff screens check (`validateTeamInput`, `validateStaffInput` in `src/lib/team.ts`), as CHECKs (`23514`) on every writer:
- teams: name 1 to 60 characters after trimming; short name null or 1 to 8; abbreviation null or `^[A-Z0-9]{1,4}$`;
- team staff: name 1 to 80; title null or 1 to 60; email null or a plain address of at most 254 characters; phone null or 1 to 30 of digits, spaces and `+ ( ) . -`, with at least one digit.

A lower-case abbreviation and an empty string are refused, not folded to upper case or null. The app trims, uppercases the abbreviation and colours, and sends blanks as null.
**Why:**
- The database is the authority (D-30, D-31): a client or the service role that skips the app must not store a blank coach or an abbreviation the badge would show differently from what was typed.
- CHECKs need no function, so no EXECUTE grants, and they validated every existing row when added, so the migration fails on bad data rather than leaving it behind. A trimming trigger, as `leagues_settings_guard` does for league names, would add a function for a rule the app already follows.
- The limits are what the forms can show: 60 matches the display-name limit, 8 is the New team form's existing short-name limit, 254 is the longest valid email address, 30 fits any formatted phone number. The email and phone checks are shapes, not proof the address or number works; they stop typos such as a missing `@` or a stray letter.

**Trade-off:**
- A writer that sends `''` for "no title" is refused rather than helped. Only the app writes these tables, and it sends null.
- The stored name is not trimmed by the database; a name with surrounding spaces passes if it is 1 to 60 characters once trimmed. The app always trims first.
- A phone extension written as "x12" is refused. It can go in the title, or the rule can be widened later.

### D-33 · Team edit and staff screens sit beside the team screen; badges pick text by contrast
*2026-10-24 · Active*
**Decision:**
- `src/app/(tabs)/rosters/team/[id]/edit.tsx` and `staff.tsx` are added next to the existing `team/[id].tsx`, which is not moved, and the `team/[id]/` folder gets no `_layout.tsx`. All three are screens of the one Rosters stack, registered in `(tabs)/rosters/_layout.tsx`.
- Editing is for the team's manager and league staff (`canManageTeam`, the mirror of `private.is_team_manager`); a team admin keeps read-only access, like viewers.
- `TeamBadge` uses black or white text, whichever has the higher WCAG 2.x contrast ratio with the badge colour (`badgeTextColor`). The 12 palette colours each have at least 3:1 contrast with both the white and the black background.

**Why:**
- expo-router (SDK 57) treats `team/[id].tsx` and `team/[id]/edit.tsx` as separate routes in the parent stack, so no move or nested layout is needed. A nested stack would add a second header and its own back history inside the tab. A `renderRouter` test (`TabsLeagueReset.test.tsx`) pins that the sibling routes resolve and that the league-switch tab reset still clears them. Existing links to `/rosters/team/[id]` keep working unchanged.
- The better of black and white always reaches at least 4.58:1, so the badge text meets WCAG AA (4.5:1) on any colour a team picks, without a luminance threshold to tune.
- 3:1 is WCAG's minimum for non-text graphics; with it a palette badge stands out in the light and the dark theme alike.

**Trade-off:**
- A colour typed in hex is not held to the 3:1 rule, so a team may choose a badge that fades into one theme's background. The text on it stays readable.
- Without a layout, the edit and staff screens can't share state through a layout; they read the team from the cached teams list.

### D-34 · Players are league-level; rosters are per season
*2026-10-24 · Active*
**Decision:**
- A player is a row of the league (`players`), not of a team or a season. A roster entry (`roster_entries`) puts that player on one team for one season, with that season's jersey, position and active flag. The league's player directory (`/rosters/players`) lists every live player; a player's page (`/rosters/player/[id]`) shows their roster history by season.
- Every roster query names its season: `['players', L, teamId, seasonId]`. `usePlayers(teamId, seasonId?)` defaults to the current season from `useCurrentSeason`, so the key changes the moment the current season does. The directory (`['players', L, 'directory', seasonId]`) and a player's page (`['players', L, 'player', playerId]`) share the `['players', L]` prefix, so a season change or any roster write refetches all of them at once.
- League staff pick any season on the team screen, archived ones included; everyone else sees the current season only. Picking another season keeps the season already shown on screen until the new one arrives (`placeholderData`, same team only, and only for the team screen's `useTeamRoster`, so a lineup, substitution or new-game picker never shows another team's players or last season's, even for a moment). Both ways to add a player (create one, or "Add existing player") write into the current season, so they show only there. "Add existing player" re-checks the current season with `requireSeasonScope` before it writes, and writes nothing if the season changed since the screen opened.
- The team screen lists inactive entries too, marked "Inactive", so a manager can turn a player back on. `usePlayers` (lineups, substitutions, new game) still returns active entries only; it shares its cache entry with the team screen's `useTeamRoster`.
- `canEditRosterEntry` mirrors the database exactly (`roster_entries_update`, `roster_entries_no_poach`, `can_edit_player`) and returns three rights: edit the entry, turn it active, and edit the player. A unit test pins each branch.
- Names are 1 to 40 characters and jerseys 1 to 3 digits, enforced by CHECKs (`20261025000600_player_roster_checks.sql`) as well as by `validatePlayerInput` and `validateRosterEntry`. Both sides count code points (`char_length`, `[...name].length`), not UTF-16 units.
- "Active elsewhere" counts entries on soft-deleted teams, in the directory as in `fetchRoster` and `roster_entries_no_poach`, so "Add existing player" never offers a player the database would refuse as a poach.

**Why:**
- A player keeps one identity across teams and seasons: stats, a transfer (`transfer_player`) and next season's roster all point at the same row, and a returning player is added with "Add existing player" rather than retyped.
- With the season in the key there is no stale "current" roster to invalidate by hand when staff change the current season (Review focus 3); the old season stays reachable through the picker.
- The UI never offers what the database refuses, the Phase 2 carry-over about manager rights: a manager sees edits only in the current season, cannot reactivate a player who is active on another team, and edits a player only while that player is active on their team.

**Trade-off:**
- The roster query embeds each player's other active entries in the season, to know `activeElsewhere`, and the directory reads every player's entries and filters them on the device. Both are fine at league scale; a large league would want a view.
- `'directory'` and `'player'` share the key position a team id takes. Team ids are UUIDs, so they cannot collide.
- A manager still loses edit rights over a player when the new season becomes current, until the player is rostered for it (`can_edit_player` counts the current season only). "Add existing player" is how they get them back.

### D-35 · Creating a player stays two writes; a failed cleanup is reported, not hidden
*2026-10-24 · Active*
**Decision:** "Add player" still inserts the player and then the roster entry, with no RPC. When the entry insert fails, the hook soft deletes the new player and checks that a row was hidden. If the cleanup fails or matches no row, it throws a `PlayerNotRosteredError`: the message says the player was added to the league but not to the roster, and to pick them with "Add existing player" on the team's roster, instead of "nothing was saved". The form then turns Save off and locks its fields (Cancel becomes Close), because saving again would create the same player twice. The copy names the team's roster rather than a button on the form, because the new-game flow reuses the same form and has no "Add existing player". Neither message shows the raw database text (`rosterErrorMessage`).

**Why:**
- The cleanup can never work for a manager: `players_soft_delete_guard` is league staff only, and `can_edit_player` needs the active roster entry that just failed, so the update matches no row. The old code ignored that result, so a manager was told nothing was saved while an orphaned player sat in the directory, and a retry made a duplicate.
- The directory and "Add existing player" now exist, so the half-saved player is recoverable from the app. An atomic RPC would be a new `security definer` write path with its own permission tests, for a failure that needs a network drop or a race (the current season changing) between two calls.

**Trade-off:** a manager's failed add can still leave an unrostered player in the directory. It is visible and reusable, never silent. The app has no way to delete a player: league staff can soft delete one only directly in the database (`players_soft_delete_guard`), so in practice the extra player stays until it is rostered.

### D-36 · A transfer is one RPC; its errors are told apart by wording; the button sits on the player's page
*2026-10-24 · Active*
**Decision:**
- The app moves a player with the `transfer_player` RPC (`useTransferPlayer`), never with separate writes to `roster_entries`. League staff only, as the RPC is.
- `transferErrorMessage` maps the RPC's refusals one by one. The RPC raises `22023` for four different reasons (already active on that team, deleted team, player not in the league, season not in the league), so the wording picks the line, and only "already active on that team" says "They're already on that team." `55000` is "That season is archived." and `42501` is "Only league staff can transfer players." Unknown codes go to `rosterErrorMessage`.
- "Transfer" is on the player's page, once per non-archived season in which the player has an active entry, and opens `/rosters/transfer?playerId=&seasonId=`. The screen takes its season from the route and does not re-resolve it. A blank jersey or position is not sent, so the database keeps the old entry's.
- A player active on two teams (staff may roster one that way) is transferred off both: the screen names both and leaves both out of the targets.

**Why:**
- One RPC is atomic and serialises two transfers of one player; two client writes could leave a player on two teams or none.
- Mapping every `22023` to "already on that team" would tell staff the wrong thing for a team deleted on another device.
- With no active entry there is nothing to transfer; `useAddToRoster` already covers putting a player on a team. A season-by-season button also lets staff correct a past season, which a current-season-only action could not.

**Trade-off:** the error mapper reads the RPC's English wording, so rewording a message in the migration would drop that case back to the generic text. Both sides are pinned: `roster.test.ts` pins the phrases the app matches, and `supabase/tests/16_phase3_league_ops_test.sql` asserts the exact message of each `transfer_player` refusal with `throws_ok`, so a reworded migration fails a database test. Changing a message means changing both. A player with only an inactive entry in a season cannot be transferred from the app: staff reactivate the entry on the team screen or add them to the new team.

### D-37 · Game dates and times are typed as text, in the league's time zone
*2026-10-24 · Superseded in part by D-110 (the date and time are now picked, not typed; the zone rule stands)*
**Decision:**
- The schedule form takes the date as `YYYY-MM-DD` and the time as `HH:MM` on a 24-hour clock, in plain text fields with inline checks (`validateScheduleInput`). A one-digit hour (`7:05`) is accepted and stored as `07:05`. There is no native date or time picker yet; that is a later polish item.
- Both are read in the league's time zone (`leagues.timezone`, from `useLeagueDetails`), never the device's, and stored as one UTC instant in `games.scheduled_at`. The form says which zone it means.
- The zone comes from the league row (`['league', L]`), not from `my_memberships`, which stays as it is.

**Why:**
- A text field behaves the same on iOS, Android and the web, and needs no new dependency. The pickers differ per platform (the web has none built in), and every one of them works in the device's zone, which is the wrong zone for a league scheduled from elsewhere.
- The league row is already loaded and cached by the League settings screen; adding the zone to `my_memberships` would change an RPC every screen depends on for one field.

**Trade-off:** typing a date is slower than picking one, and a 12-hour habit ("7pm") is refused with a message rather than understood. The form opens on today's date in the league's zone to save typing.

### D-38 · Daylight-saving gaps move forward; overlaps take the earlier time
*2026-10-24 · Active*
**Decision:**
- `toUtcIso(date, time, zone)` and `fromUtcIso(iso, zone)` (`src/lib/schedule.ts`) convert with `Intl.DateTimeFormat` and an explicit `timeZone`, with no date library.
- A local time that does not exist (the spring-forward gap, 02:30 in Chicago on 2026-03-08) moves forward to the first valid minute, the moment the clocks change (03:00). A local time that happens twice (the fall-back overlap, 01:30 in Chicago on 2026-11-01) takes the earlier instant (01:30 daylight time).
- The functions use `formatToParts` where the engine has it and otherwise read the digits of `format` in the `en-US` layout, so they work on engines with partial `Intl` support. They read only the zone they are given.
- The tests run with the process zone set to `Asia/Tokyo` (`jest.timezone-env.js`), so a conversion that leaned on the device's zone would fail them. The schedule form's screen test runs the same way.
- `isUsableTimeZone` also reads a known instant back (2026-01-02 13:05 UTC) and calls the zone unusable if the engine gets it wrong, so an engine whose `format` fallback would misread the clock (a 12-hour layout, the year first) is refused rather than storing a wrong time. Where a zone is unusable the games list still shows every game, without times, under a banner; only the schedule form is blocked, because entering a time needs the conversion.

**Why:**
- Youth games are not scheduled at 2 a.m., so either rule only matters for a typo; these two are what most calendar software does. Neither refuses a time, and in the overlap the game keeps the first of the two moments the clock shows that time.
- A date library would add weight to the bundle for two functions; `Intl.DateTimeFormat` ships with Hermes, browsers and Node (whether Hermes honours every zone is a device check, below).
- Hermes documents `format` and `resolvedOptions` for `Intl.DateTimeFormat` but does not list `formatToParts`, so the fallback keeps the conversion working if a build lacks it.

**Trade-off:**
- A gap time is saved as a different time than was typed (03:00 for 02:30), without a warning; the overview then shows 03:00.
- The fallback relies on the `en-US` digit order (month, day, year, hour, minute). A device whose `Intl` data formats `en-US` differently would break it; the manual checklist on the [Testing](testing.md) page checks a real device.
- Whether Hermes on each platform honours `timeZone` for every IANA name is checked by hand, not in CI.

### D-39 · Status actions mirror the transition table; Edit is offered on every status
*2026-10-24 · Active*
**Decision:**
- `allowedStatusActions(game, perms)` offers league staff, per status: scheduled: edit, postpone, cancel, forfeit; postponed: edit, reschedule, cancel; cancelled: edit, restore; final: edit, reopen (with a confirmation); in progress, suspended and forfeited: edit. Everyone else gets nothing. A unit test walks every status for staff and non-staff and checks every offered move against a hand copy of the table in `games_update_guard`.
- Suspend and resume (in progress ↔ suspended) are not offered: they belong with the Phase 4 scoring tools. Starting and ending stay with the scoring RPCs.
- Edit is on every status, because `games_update_guard` lets staff change any column while the status stays the same. Before a game is under way (scheduled, postponed: `canChangeTeams`) the form changes the teams, scoring team and season too; afterwards it corrects only the date, time and venue.
- A forfeit opens a "Who wins by forfeit?" choice of the two teams before its confirmation, and sends the winner in the same update as the status. Cancel and forfeit use the destructive confirmation; postpone, restore and reopen the ordinary one.
- Every status update and edit is filtered on the status the screen showed (`.eq('status', from)`), so a game changed on another device matches no row and the app says so instead of writing over it.
- The edit screen lives at `/game/<id>/schedule` (in the game's own stack, so Back returns to the overview) and at `/games/schedule-game?gameId=`. Both routes render one component, `ScheduleGameScreen`.

**Why:**
- The UI never offers a move the database refuses (Review focus 5), and the test fails if either side changes alone.
- Once a game has events, lineups or a forfeit winner, they belong to its teams; changing the teams afterwards would orphan them, so the form doesn't offer it, although the database would allow it.
- Pushing a route of the Games tab's stack from the game's stack would leave Back somewhere unexpected.

**Trade-off:**
- A scheduled or postponed game whose lineups are already saved cannot change teams: `games_team_change_guard` (`20261025000800`) refuses it with `55000` and the form says to clear both lineups first. A postponed game's lineups can be cleared (but not set) since `20261025000900`, from "View lineup" on its page, so the advice works there too. The guard is an AFTER trigger, so a caller who may not edit the game at all still gets their `42501`. A team edit refetches the game's lineups and roster.
- Staff cannot suspend a game from the app yet.

### D-40 · The games list pins live games and opens at today
*2026-10-25 · Active*
**Decision:**
- The list shows one season: the current one by default. League staff get a season chip row (every live season, archived ones included, the same pattern and chip text as the team roster's picker); everyone else sees the current season. A league with no current season lists every season's games. Each list is cached under `['games', leagueId, seasonId]` (`'all'` for every season), so the league id stays second and invalidating `['games', leagueId]` refreshes every season's list.
- The Games tab shows games in progress or suspended first, in a "Live now" section, then every other game by its local date, earliest first, with "Unscheduled" last (`scheduleSections`).
- On first show it scrolls once to the first section dated today or later in the league's zone, or to the last dated section when every game is past (`firstUpcomingSectionIndex`). It stays at the top while a game is live. Refetches and filter changes don't move it again.
- Editing a game may leave the date and time both blank: the game stays, or becomes, unscheduled. Scheduling and rescheduling still need both.

**Why:**
- A plain ascending list would open on the season's first game, and a live game would sit mid-list. Without a season filter, a few seasons in, the schedule would carry every archived season's games; the old seasons stay reachable through the picker (Review focus 3), as on the team roster. The previous list put live games first (`sortGames`); the schedule keeps that.
- Older games (and seed games made outside the app) can have no time, and a venue correction should not force one.

**Trade-off:**
- The opening scroll relies on `scrollToLocation` and a few retries while rows are measured; on a very long list it can land near rather than exactly at today.
- Members below staff can't look at an old season's schedule. A live game of a season that is no longer current shows only in that season's list.

### D-41 · Team staff save whole lineups from the game's own season; the scorer starts the game
*2026-10-26 · Active*
**Decision:**
- On a scheduled game, "Edit lineup" is offered to exactly the callers `save_lineup` accepts (`canEditLineup`, the mirror of `private.can_edit_lineup`): each team's own manager or team admin for its lineup, and league staff for both (the scorer team's staff no longer edit the other team's lineup: D-43). "Start game" is the scorer's (`canScoreGame`) and stays disabled until both saved lineups are ready: they pass the `lineup.ts` rules, and every player is still eligible.
- A saved lineup is checked against the team's roster in the game's season and the other lineup (`lineupStatus` with `eligiblePlayerIds`, counting with `draftFromSlots`' `dropped`). A player who has been transferred or deactivated since, or who is in both lineups, makes it "Lineup needs changes", with a line saying how many saved players can't play. The database agrees (`20261025000900`): `save_lineup` refuses such a player (`22023`) and `start_game` refuses such a game (`55000`), so a lineup saved before a transfer can never start with one player on both sides. A transfer itself still never touches a lineup.
- "Start game" asks first (`confirmAction`: "Start <away> at <home>?", "This can't be undone."). Nothing moves a game from `in_progress` back to `scheduled`.
- On a postponed game the overview shows the lineups with "View lineup" (for a saved lineup, to whoever may edit it), where the lineup can only be cleared.
- The lineup screen saves a whole lineup at once with `save_lineup`, and only once it passes those rules; "Clear lineup" sends `[]` after a confirmation, which is how staff act on the "clear both lineups first" advice before changing a game's teams (D-39).
- Every lineup and substitution candidate list is the team's active entries in the game's own season (`lineupCandidates`), never the current season by default. Substitutions also leave out anyone who plays for the other team in this game. A saved player who is no longer offered leaves their slot empty for the editor to fill.
- The ad-hoc flow stays for league staff. It sends no `ruleset_snapshot` (the database takes it), re-reads the current season with `requireSeasonScope` when it writes, and refuses ("The current season changed…") if that is not the season the lineups were checked against.
- Every `save_lineup` and `start_game` refusal is shown as plain text (`saveLineupErrorMessage`, `startGameErrorMessage`); the database's own words never reach the screen.

**Why:**
- The database is the authority; offering a button the RPC refuses, or hiding one it allows, would mislead. The Task 9 brief's "the home manager, whose team scores, edits both" held while `private.can_edit_lineup` included the scorer; the product owner has since narrowed it (D-43).
- A partial lineup would make the overview's status lie ("Lineup set" means ready to start), and `start_game` checks only for a pitcher and the players' eligibility, not the `lineup.ts` rules.
- A mid-season transfer between setting a lineup and game day is ordinary league life. Without the roster check one player could start for both teams, corrupting stats and pitch counts with no way to fix it before the Phase 4 correction tools (final review I1).
- Start used to be one tap on every scheduled game, days ahead, and a mistaken start strands a game worse than a mistaken End game (which reopen can undo): the lineups lock and the game shows as live for everyone (final review I2).
- A game outside the current season must not be offered this season's roster (review carry-over M12); a game's jerseys likewise come from its own season (M7).

**Trade-off:**
- A lineup saved some other way that breaks the rules shows "Lineup incomplete" and blocks Start game until an editor fixes it. Lineups have no draft state between sessions: leaving the screen without saving discards the edits.
- A transfer leaves the old team's saved lineups stale rather than fixing them: an editor has to replace the player. Removing him automatically from the old team's scheduled lineups was considered and left out, because a lineup silently losing a starter is worse than one that says it needs changes.
- The overview reads both teams' rosters to check the lineups, two more queries per scheduled game.
- A start can't be taken back. A staff "un-start" for a game with no pitches yet is a Phase 4 candidate, with the correction tooling.

### D-42 · One NoAccess notice; invite scopes are matched by identity; no raw error text on any screen
*2026-10-26 · Active*
**Decision:**
- `NoAccess` lives only in `role-ui.tsx` (a title, a body and a way out that falls back to a route). The Settings screens use it with "Back to settings".
- The New invite form identifies a scope by `inviteScopeKey` (kind and team id), not by its label. Members' role chips always show in the order commissioner, league admin, manager, team admin, viewer (`sortRoles`), whatever the current role is.
- `parseMemberships` drops a league or team without a string id and name, reads an unknown league role as none and drops a team with an unknown role. `validateEmail` checks a minimal shape.
- `isViewerOnly` is used: the Games tab header shows the "View only" badge to viewers.
- An ad-hoc game's failed `games` and `lineup_slots` inserts are mapped to plain text (`createGameErrorMessage`, `saveLineupErrorMessage`) and thrown as `FriendlyError`s; the confirm screen shows `startGameErrorMessage(error)`, so anything else gets a fixed fallback.
- The same rule covers the Settings and team screens (final review I3): `adminErrorMessage`, and the mappers built on it (`leagueSettingsErrorMessage`, `seasonErrorMessage`, `rulesErrorMessage`, `teamErrorMessage`), show a message only when it is a `FriendlyError`; anything else, a network failure (postgrest-js reports one as code `''`) or an unmapped database refusal included, gets the screen's fixed fallback. The hooks' own checks and "no league" refusals (`team-api`, `seasons-api`, `rules-api`, `league-api`, `useCreateTeam`) throw `FriendlyError`s, so their text still shows. The team edit and coaching staff screens map a failed team load with `teamErrorMessage`.
- `ChipGroup` names its radiogroup with its `label`, so a chip announced by its text alone ("Tigers") is still heard as one of the "Scope" (or "Season", "Team") choices.

**Why:**
- Two teams can share a name, so label matching picked the wrong team. Raw database or network text confuses people and can leak internals. Two copies of the access notice drifted apart.

**Trade-off:**
- A chip's own accessibility label is its display text; the "Scope" context comes from the group's label, which screen readers announce on entering the group rather than on every chip.
- A server message that a Phase 2 screen used to pass through (for example `create_invite`'s `22023` wording for its limits) now shows the screen's fallback. The forms check those limits first, so only a request that skipped the form would see it.

### D-43 · Each team edits only its own pre-game lineup, plus league staff
*2026-10-26 · Superseded by D-86*
**Decision:** a team's manager or team admin may edit that team's starting lineup for a game it plays in; league staff (commissioner, league admin, super admin) may edit either team's. Being the scorer team gives no right to the other team's lineup. `private.can_edit_lineup` (`20261025000900`) says exactly this (the team plays in the game, and the caller is `private.is_team_staff` of it); `save_lineup` and the `lineup_slots` write policies use it, and the app mirrors it in `canEditLineup`. Starting and scoring the game are unchanged: whoever `canScoreGame` (`private.can_score_game`) allows, the scorer team's staff included.
**Why:**
- The product owner's decision at the final Phase 3 review. Until then `private.can_edit_lineup` (Phase 1) also let the scorer, so the scorer team's manager or team admin, set or replace the other team's lineup before the game. That was wider than the Phase 3 spec's "each team's staff edits its own pre-game lineup", and an away manager could reasonably object to the home scorer rewriting their lineup.
- League staff keep both lineups, so a commissioner can still key in a card for a team that doesn't use the app.

**Trade-off:**
- A scorer at the field can't enter the other team's lineup card any more; league staff, or that team's own staff, have to. Once the game starts, the scorer team's staff still record substitutions for both teams.
- The rule, the app's mirror and the pgTAP personas (`06_permission_matrix_test.sql`, `16_phase3_league_ops_test.sql`, `23_lineups_start_test.sql`) change together.

*Revised before merge:* first recorded as "the scorer team's staff may edit the opponent's pre-game lineup", pending the product owner's confirmation. They chose the narrower rule above.

## Data and backend, continued (Phase 4)

### D-44 · A game starts only through `start_game`'s checks, enforced by trigger; one roster-eligibility helper
*2026-10-26 · Active*
**Decision:**
- Trigger `games_start_guard` (`20261026000100`) refuses any `scheduled` to `in_progress` move unless the game has a live `game_start` event, a `P` in each lineup and only eligible lineup players. It binds every writer, league staff and the service role included, so a plain status update can no longer start a game. `start_game` writes `game_start` first and keeps its own pre-checks, which give the clearer error.
- The roster half of `private.lineup_player_problem` is its own helper, `private.roster_player_problem`. `save_lineup`, `start_game`, the guard and `substitute` (for the incoming player) all use it.
- `substitute` enforces the re-entry rule: only a starter, only at the batting order he started in, and only once per game.

**Why:**
- Before, league staff (and the scorer, through `games_update_guard`) could start a game with a plain update: no starting pitchers entered, no first half inning, no lineup check. Every scoring RPC then failed on the half-started game. The rule belongs where every writer meets it, like `games_archived_start_guard`.
- One helper means a lineup slot and a substitution can't disagree about who is "on the roster". Before, `substitute` checked only the league, so a player from another team could come in.
- The re-entry rule is what makes a re-entry different from a pinch hitter. The app's re-entry control (Phase 4 Task 7) relies on the database refusing the rest.

**Trade-off:**
- Tests and tooling that started games by a status update must now write a `game_start` event and valid lineups first (the pgTAP fixtures in `06`, `09`, `10`, `13`, `16`, `21` and `24` were updated with this change).
- The lineup is checked twice on every start (in `start_game` and again by the guard). It is a handful of rows.
- A player transferred mid-game can no longer come back in for his old team, even by re-entry or as a pitcher: the roster check applies to every incoming player.

### D-45 · Hit locations use the drawing-relative convention
*2026-10-26 · Active*
**Decision:** `hit_locations.landing_x` and `landing_y` are 0 to 1 across and down the field drawing: origin at the top left, y grows downward, home plate about (0.5, 1). The column comments say so (`20261026000100`), replacing the original "home plate at origin" note.
**Why:** the app has stored this since Phase 0 (`fieldFromTap` in `src/lib/coords.ts`), and `record_ball_in_play` clamps to 0 to 1. Changing the stored data to match the old comment would mean a data migration and a new mapping in the app, for no gain.
**Trade-off:** spray charts must map from the drawing, not from home plate. A field drawn with different proportions would need its own mapping; there is one drawing today.

### D-46 · `_` scoring helpers stay in `public` for good
*2026-10-26 · Active · Supersedes D-25*
**Decision:** the `_`-prefixed scoring helpers (`_next_seq`, `_new_event`, `_lineup`, `_outs`, `_runners` and the rest) stay in `public`, executable by `authenticated`. The move to a private schema that D-25 deferred to Phase 4 is dropped.
**Why:**
- They are security invoker, so moving them gains no security: a caller can do nothing through them that RLS doesn't already let them do with direct writes.
- The move would touch every scoring function, and the app's direct `_lineup` call, in the phase that is changing those functions the most.

**Trade-off:** the helpers stay in the generated API types and the public function list, where a reader may mistake them for RPCs. The data model page lists them as internal.

### D-47 · Optimistic concurrency by a per-game state version
*2026-10-26 · Active*
**Decision:**
- Each game has a `state_version` (`games.state_version`, `20261026000200`). Trigger `game_events_bump_version` adds one for every event written and every change of an event's `undone_at`. Nothing else may change it: `games_update_guard` refuses any other write of it, league staff included (`42501`).
- Every scoring RPC except `start_game` takes `p_expected_version` and, right after locking the game row, refuses a version that is not the current one with `40001` ("game changed: expected version X, now Y"), before it writes anything. `get_game_state`, and so every scoring RPC's result, returns `version`. Null skips the check.
- `save_lineup` takes `p_expected_slots`, the lineup the editor started from, and refuses with `40001` ("lineup changed") when the team's stored slots are a different set of `{batting_order, player_id, fielding_position}`.
- The app sends the version its input began from (Phase 4 Task 6): the version on screen when the scorer started the tap or the in-play draft, not one fetched just before sending. The pitch, undo and End game taps send the version of the state on screen; the substitution form the version it opened at; the in-play form the version it mounted at (`draftVersion`).
- The in-play screen never re-sends a draft whose at-bat may have been recorded. After a failed send, an unchanged refetched version keeps the draft for another try; a changed one replaces the form with an explanation and "Back to game" / "Start over". Substitutions and End game now share the other writes' 15 s timeout and settle only after the state is refetched.
- Scoring screens show no raw server text: `scoringErrorMessage` maps `40001`, the two pinned `55000` phrases (pitch limit, rest), other `55000`, `22023` and `P0002`/`42501` by code, and anything else gets a fallback line: "Something went wrong." when the error carries a code (the server answered, for example a `23514`), "Couldn't reach the server." only when it has none (a network failure), each followed by "Check the count before trying again." (final review M3; it had been one network line for both). `substitutionErrorMessage` tells a pitcher brought back at his limit ("pitch limit reached: …" from the rules guard) that he can't pitch again, instead of the scoring line's "make a pitching change" (M1).

**Why:**
- Two devices scoring one game (a manager and a team admin, or a scorer and league staff) could each send a pitch or an Undo based on the same screen; both were applied, so a second Undo took back a play nobody meant to undo. The row lock only serialises them, it does not tell the second that the game moved.
- A trigger bumps the version, so no write path can forget it: every RPC, a future one, a reopen (through `games_reopen_undo_game_end`) and a direct write by a scorer all move it.
- `40001` is Postgres's `serialization_failure`, the standard SQLSTATE for "your transaction saw stale data; retry on fresh data". It is distinct from every refusal the app already maps, so the app can tell "reload and decide again" from "not allowed" or "impossible play" by code alone.
- Lineups compare slot sets of one team, not the game version: lineup writes create no events, and a game-wide version would let one team's save block the other team's editor for no reason.

**Trade-off:**
- A client that sends no version gets the old last-write-wins behaviour; the protection is only as good as the app's use of it.
- A substitution form keeps the version it opened at, except after a `40001`: nothing was written and the game was refetched, so it takes the version the screen now shows and the scorer, who was told to look, can send again. Any other failure keeps the old version. The lineup editor keeps its starting slots, because refreshing them would overwrite the other person's change; its message says to go back, open the lineup again and redo the changes.
- Any event moves the version, so a write from a device that has not refreshed is refused even when it would not have conflicted (for example a substitution on the fielding team while the other device records a pitch). The scorer reloads and taps again.
- `games.updated_at` now changes on every event too (the bump is an update of the row).
- `save_lineup` takes a transaction advisory lock per (game, team), so concurrent saves of one lineup queue instead of racing.

### D-48 · One kind per runner event; a mixed play is two events
*2026-10-26 · Active*
**Decision:**
- `record_runner_event` (`20261026000300`) records one baserunning kind per call: `stolen_base`, `caught_stealing`, `wild_pitch`, `passed_ball`, `pickoff`, `balk`, `defensive_indifference` or `advance_on_error`. Each kind has a fixed row shape: steals, wild and passed balls, indifference and error advances move runners safely; a caught stealing or a pickoff puts out exactly one runner; a balk moves every runner up exactly one base. A play that mixes them (a runner caught stealing while another takes a base on the throw) is scored as two events.
- A third out on the bases during an at-bat ends that at-bat unfinished: it closes as `inning_ended` on the baserunning event, is not charged as a plate appearance or a batter faced, and the same batter leads off when his team next bats with a fresh count (`_current_batter`). Undo takes back the event and its `inning_end`, which reopens the at-bat with its count.
- An advance on an error between pitches is its own play type, `advance_on_error`, with the reason `error`. A run scored on it, or on a passed ball, is unearned in `v_pitching_stats` without any fielding credit.

**Why:**
- One kind per event gives each event one meaning in the stats (`sb`, `cs`, `wp`, `bk`) and one rule the database can check exactly, and keeps the runner sheet in the app (Phase 4 Task 7) to one choice and one set of rows.
- Leading off with the batter whose turn was cut short is the scorebook rule, and closing his at-bat with its own result keeps the plate-appearance count honest without a special case in every view: they already leave `inning_ended` out.
- The app records no fielding credits yet, so "the play carried an error credit" could never mark an error advance unearned; the play type has to say it.

**Trade-off:**
- A mixed play takes the scorer two taps, and Undo takes it back one event at a time.
- The batter of an `inning_ended` at-bat keeps his pitches on the pitcher's count but gets no plate appearance, as official scoring has it; a box score reader may see a batter with pitches but no appearance.
- The error itself is not charged to a fielder; that waits for fielding credits.

### D-49 · Sac fly is classified by the server
*2026-10-26 · Active*
**Decision:** `record_ball_in_play` stores the result `sac_fly` whenever the play is one, whatever the app sent: `p_result` is `flyout` or `lineout` (or `sac_fly`), the batted ball type is `fly` or `line`, there were fewer than two out, the batter is the play's only out, and a runner other than the batter scores. A sent `sac_fly` that does not meet those is refused (`22023`, "a sacrifice fly needs a run to score with fewer than two out").
**Why:** a sac fly changes the batting line (no at-bat, a sacrifice fly for OBP), so it must not depend on the scorer remembering to pick it. Every fact it needs is already in the call, and the database is the authority on values (D-11).
**Trade-off:** there is no fielder position on a play yet, so the test uses the batted ball type alone: an infield fly marked `fly`, caught with a runner tagging and scoring, counts as a sac fly. Fixing that needs fielding credits or a fielder on the play.

### D-50 · The pitch limit counts a pitcher's whole game and lets him finish the batter
*2026-10-26 · Active*
**Decision:**
- `max_pitches_per_outing` (from the game's `ruleset_snapshot`) counts every pitch a pitcher throws in the game, over all his stints (`20261026000400`, `private.pitcher_game_pitches`).
- It is enforced at two points. When the next at-bat would open, `_ensure_pa` refuses it once the pitcher on the mound is at or over the limit (`55000` "pitch limit reached: change pitchers before the next batter"); that covers pitches, balls in play and both free bases. When a pitcher enters, `pitching_appearances_rules_guard` refuses one who has already thrown the limit in this game ("pitch limit reached: …").
- The batter at the plate when the limit is reached is finished, however many pitches that takes. Runner events are never blocked. Undoing the pitching change puts the tired pitcher back and the block with him. There is no override.
- Letting him finish the batter does not make him the owner of that at-bat's later pitches. If he is relieved mid at-bat, the reliever's pitches count for the reliever, toward his limit and rest, not for the pitcher he replaced (`v_pitch_pitcher`, D-56, since `20261026000600`; before that they went to the plate appearance's pitcher).
- The app warns 10 pitches before the limit (Phase 4 Task 8, from `get_game_state`'s `pitcher` and `pitch_limit`).

**Why:**
- Little League's limit lets a pitcher who reaches it mid-batter finish that batter, so the check belongs where an at-bat opens, not on each pitch.
- Counting the whole game means taking a pitcher out and bringing him back cannot reset his count, and the same count drives his rest days (`v_pitcher_workload`).
- Checking at the at-bat and at entry covers every write path (each RPC opens its at-bat through `_ensure_pa`; every appearance is an insert), so neither the app nor a direct write can slip past it.

**Trade-off:**
- Nothing caps the at-bat in progress: a pitcher at 85 who is fouled off ten times throws 95.
- The limit can't be waived for one game; a league that wants a higher limit changes its ruleset before the game starts.
- The name says "per outing" but it is per game; the column keeps its old name.

### D-51 · Rest is checked on the league-local date, as full calendar days off
*2026-10-26 · Active*
**Decision:**
- A game's date is its league-local date: `(coalesce(scheduled_at, created_at) at time zone leagues.timezone)::date` (`private.game_local_date`, inlined in `v_pitcher_workload`).
- Rest days are full calendar days off, as Little League counts them: `eligible_to_pitch_on = game_date + rest_days_required + 1`. Four days after pitching on the 10th, he may pitch on the 15th.
- **The same-day rule (revised in `20261026000500`).** The "+ 1" applies only when that game's `ruleset_snapshot` has pitch rules (a non-empty ladder or a `max_pitches_per_outing`; `private.snapshot_has_pitch_rules`) and the pitcher threw at least one pitch in it. Then, even at 0 rest days, he may not pitch another game the same day. With no pitch rules, or no pitch thrown (a starter relieved before his first pitch), he may pitch again that day: `eligible_to_pitch_on = game_date + rest_days_required`. The earlier game's snapshot decides, because it is the game whose pitches are being rested.
- A pitcher is resting for a game when the latest `eligible_to_pitch_on` of his other live games on or before that game's date is after it (`private.pitcher_rest_until`; soft-deleted games don't count). It is enforced by `pitching_appearances_rules_guard`, before insert, for every writer, so a start, a pitching change and a direct SQL write are all checked.
- League staff (commissioner, league admin, super admin) may override it for one game with a reason: `start_game` or `substitute` with `p_rest_override_reason` writes a `pitcher_rest_overrides` row (reason trimmed, 1 to 200 characters, with who and when). The row is the override: it shows in the record, and it covers the same pitcher re-entering that game after an undo. Rows are never updated or deleted.

**Why:**
- A 7 pm game in Los Angeles is 02:00 UTC the next day. Dating by UTC moved it a day and could clear a pitcher a day early.
- "Full calendar days" is how the Little League rest table reads, and it gives the same-day rule for free.
- A league that turned off pitch rules has said it doesn't count pitching, so blocking a pickup double-header there (and needing a staff override for it) was a rule users would feel with no rule behind it. A pitcher who never threw a pitch did no work to rest from.
- A trigger on `pitching_appearances` is the one place every way of entering a game goes through.
- A row with a reason, not a flag on the call, makes the override part of the game's record. Keeping it per game means an undo and redo, or a second entry, needs no second approval.

**Trade-off:**
- With pitch rules, the same-day rule holds even for a pitcher who threw one pitch. Without them a pitcher may pitch any number of games in a day, and nothing warns about it.
- The earlier game's snapshot decides. A league that adds pitch rules mid-day doesn't block a pitcher who pitched earlier that day under no rules.
- A pitcher who pitched a later-dated game (a game scored out of order) does not block an earlier one; only games on or before this one's date count.
- An override is for one game and one pitcher, and the scorer team's own staff can't give one; a tournament weekend needs league staff on hand.

**The app half (Phase 4 Task 8).** The app lines its controls up with the database's refusal instead of letting a scorer hit it. A pitcher who must rest is listed with "Can pitch on <date>" (`game_pitcher_rest`); for anyone but league staff he cannot be selected, and a start with such a starter is blocked ("<name> can't pitch until <date>. Change the pitcher, or ask league staff to override."). League staff must type a reason (1 to 200 characters after trimming, checked before sending) and every override is listed on the overview for all members. The start's reason field sits above the Start button rather than in the confirmation dialog, because a native alert cannot hold a text field. The cost is that the rest list is a separate read: while it loads the form cannot be sent, and if it fails the app sends anyway and relies on the database's "must rest" refusal. The pitch limit has no override (D-50): at the limit the outcome buttons lock between batters and "Pitching change" opens the form preselected.

### D-52 · The server suggests the end; only the scorer ends the game
*2026-10-26 · Active*
**Decision:** `get_game_state` returns `end_reason` (`private.game_end_reason`): `mercy`, `regulation` or null, from the game's `ruleset_snapshot`, and null unless the game is in progress. Nothing ends a game automatically: `end_game` is unchanged. R is `regulation_innings` (6 when missing). Mercy is on only when `mercy_rule_enabled` is true, with D = `mercy_run_differential` and A = `mercy_after_inning`. With h and a the home and away runs, in inning N:
- **In the bottom of N** (the top is over): **mercy** when N ≥ A and h − a ≥ D; **regulation** when N ≥ R and h > a. This covers the home team leading after the top half, and a walk-off.
- **In the top of N** (the bottom of N − 1 is over), judged on the score that inning ended on (the away runs of the current half taken off): **mercy** when N − 1 ≥ A and the lead is at least D, either way; **regulation** when N − 1 ≥ R and the score is not tied.
- **In the bottom of N, N > 1**, the top-half rules for N − 1 also apply, on the score inning N − 1 ended on (this inning's runs, both halves, taken off). So an end reached when an inning ended stands through the whole next inning, top and bottom, whichever team leads; each later inning is judged on the score the one before it ended on.
- Mercy is checked first. A tie after regulation is null (extra innings).

**Why:**
- Real games end early for reasons the database can't see (time limits, darkness, an umpire's call), and they sometimes go on past a mercy end (a league playing the inning out). The scorer is at the field, so the scorer decides; the server only says when the rules say it's over, so every device agrees.
- Judging a top half by the score its inning ended on means an away lead taken in the top of an extra inning isn't an end (the home team still bats), and a suggestion the scorer declined still stands while the next inning is scored. Without the bottom-half check, an away-lead end declined at the top of the next inning would vanish once its bottom half began (fix round 1). Read literally, "the bottom of an inning ≥ R is over and h ≠ a" would call a tie game over the moment the away team scores in the 7th.
- Computing it on the server keeps one definition for every client, tested in pgTAP ("end_reason table").

**Trade-off:**
- A scorer can keep scoring past a mercy or regulation end, and the extra plays count. The app asks once and then shows an "End game" banner (Task 8).
- `end_reason` doesn't look at the time limit or a suspended game's resume rules; those stay with the scorer and league staff.

**The app half (Phase 4 Task 8).**
- **Prompt once, banner after.** The overview asks the scorer once, when the suggestion appears (`shouldPromptEnd(state, asked)`: `end_reason` set, not asked yet), with `endPromptCopy` in a `confirmAction`. That includes mid at-bat (corrected in the final review, I1): a wild pitch, passed ball, balk or steal of home can bring in a walk-off or mercy run with the batter still up, and Task 8 had held the question until the at-bat closed, which never happens in a game that is over. Declining leaves an `EndGameBanner` ("End game" button, same words) on the overview and the pitch screen for as long as `end_reason` is set. Opening a game that already has one, or any later write while it stands, does not ask again; the suggestion going away (an undo) and returning does. There is one prompt path, the overview's; the pitch screen only shows the banner.
- **Scorers only.** The prompt and the banner are for someone who may score (`canScoreGame`) a game in progress; a viewer sees neither.
- **Mid at-bat (corrected in the final review, I1).** Task 8 disabled the banner's button mid at-bat on the belief that `end_game` refuses an open at-bat. It doesn't: `end_game` ends the game and leaves the open at-bat open with no result, so the batter is charged with no plate appearance, which is the right scoring for a walk-off (pinned in `30_pitch_credit_test.sql`). With the button disabled, a walk-off on a runner event could only be ended by undoing the winning run or recording made-up pitches. So with an end suggested, the prompt and the banner's "End game" work mid at-bat. The plain "End game" (no end suggested) still waits for the at-bat to close ("Finish or undo the current at-bat first.").
- **Why the app does not just end it.** The scorer is at the field and may play the inning out; the suggestion must be impossible to lose, not impossible to refuse.
- **What it costs.** Any mounted scorer overview is asked, on whichever device, so two scorers' devices can each be asked once; the end is versioned, so the second `end_game` is refused as stale. A prompt dismissed by closing the app is not asked again (the banner is there).

### D-53 · A started or final game can be forfeited by league staff; its plays are kept
*2026-10-26 · Active*
**Decision:** `games_update_guard` lets league staff (commissioner, league admin, super admin) move a game from `in_progress`, `suspended` or `final` to `forfeited`, naming the winner in the same update (`games_forfeit_winner_iff_forfeited`, `23514`). The game's events are kept, and no `game_end` is written or undone: a final game keeps its `game_end`, and an in-progress one gets none. `forfeited` still has no way out (D-27). Scorers who are not league staff can't forfeit (`42501`).

**Why:**
- A team walks off or runs out of players in the middle of a game, a protest is upheld, or an ineligible player is found after the game. These are league decisions, made after the fact, and D-27 had left them nowhere to go.
- Keeping the plays keeps the record of what happened on the field. Deleting or undoing them would lose it, and a forfeit can't be undone to get them back.

**Trade-off:**
- This revises D-27's trade-off: the plays of a forfeited game are still in the stats views. How standings and stats treat them (count them, drop them, or count the forfeit as a fixed score) is Phase 5's call.
- A forfeit is still final for everyone but the service role, so a mistaken forfeit of a started game can't be taken back in the app.

**The app half (Phase 4 Task 8).** League staff get "Forfeit" on an in-progress, suspended and final game (`allowedStatusActions`, pinned against a hand-copied transition table). The confirmation says what the database does: "The plays recorded so far are kept, but it can't be scored or reopened." A scheduled game's forfeit keeps its older wording.

### D-54 · No pitch-less Walk button
*2026-10-26 · Active*
**Decision:** The pitch screen has no Walk button. A walk is recorded by ball four (`record_pitch`), and the app offers only the two free bases that really have no pitch to count: Hit by pitch and Intentional walk. This closes the "walk control" carry-over.

**Why:**
- A walk without pitches would under-count the pitcher's pitches. The pitch limit and the rest days that Phase 4 enforces (D-50, D-51) count pitches, so a scorer who tapped Walk instead of four Balls would let a pitcher throw past his limit or skip a rest day without anyone noticing.
- An intentional walk is awarded with no pitches under the rules in use, so it cannot under-count; a hit by pitch is a pitch and takes one.

**Trade-off:**
- Scoring a walk takes four taps instead of one. The scorer is already tapping every pitch, so it is the same work as any other plate appearance.

### D-55 · Deferred from Phase 4
*2026-10-27 · Active; its first bullet is superseded by D-57*
**Decision:** Two items from the Phase 4 carry-over list are not built in Phase 4:
- **Writing fielding credits** waits for the Phase 5 stats work that first reads `v_fielding_stats`. Nothing reads them today, so what to record (and how an error is scored) is settled when a reader exists.
- **Correcting an event deep in the log.** Undo (the last event) plus reopening a final game covers corrections during play. Editing an older event would mean replaying every later event, and is left until real use shows it is needed.

**Why:**
- Both are large and neither blocks scoring a game. Building them without a reader or a real case would fix a guess.

**Trade-off:**
- A mistake several plays back means undoing back to it and re-scoring the plays since. The other Phase 4 deferrals are listed in `docs/HANDOFF.md` §5.

### D-56 · A pitch counts for the pitcher who threw it, found by event order
*2026-10-27 · Active*
**Decision:** Every pitch count (the pitch limit, the rules guard on re-entry, `get_game_state`'s `pitcher.pitches`, `v_pitcher_workload` and so rest days, and `v_pitching_stats.pitches`) credits each live pitch to the pitcher whose appearance for the fielding team was open when it was thrown: the appearance whose entry event's `seq` is at or before the pitch event's and whose exit is after it or absent (`v_pitch_pitcher`, `20261026000600`). It is the rule `v_play_pitcher` already uses for plays. The plate appearance's `pitcher_id` is unchanged: it still names the pitcher charged with the batter (`bf`, `h`, `bb`, `k`).

**Why:**
- `substitute` keeps the plate appearance on the old pitcher once a pitch has been thrown, so counting by `plate_appearances.pitcher_id` gave the reliever's pitches to the pitcher he replaced (final review I2). Phase 4 made that count rule enforcement: the old pitcher's rest tier could cross a threshold (49 becoming 52 is 3 rest days, not 2), and the reliever's limit and rest were understated by the same number. The thresholds protect youth pitchers, so even one at-bat's pitches matter.
- **Event order rather than a `pitches.pitcher_id` column.** Every pitch already has its own event, and the appearances already record their entry and exit events, so who threw a pitch is fully determined by data that exists. A derived view needs no backfill, no change to the three RPCs that insert pitches (`record_pitch`, `record_ball_in_play`, `record_free_base`), and nothing a future writer or a direct insert could forget to set. Undo needs no extra handling either: an undone pitching change already drops out of the window (its entry) or reopens the old one (its exit), exactly as for plays. A stored column would duplicate that fact and could disagree with it after an undo.

**Trade-off:**
- Each count joins the appearances and events per pitch instead of reading a column. Games are small (a few hundred pitches), and `get_game_state` counts one pitcher.
- The batter's result still goes to the first pitcher whatever the count when he left. Official scoring rule 9.16(h) charges a walk to him only from a ball-heavy count and anything else to the reliever; `bf`, `h`, `bb` and `k` don't follow that yet (Phase 5 stats). *Revised by D-61 (`20261027000300`): the batter now goes to the pitcher at the end of the at-bat, with 9.16(h) for walks.*

### D-57 · Fielding credits are a fielder sequence per play; strikeout putouts are not credited
*2026-10-27 · Active. Supersedes D-55's first bullet.*
**Decision:** The app sends the fielders who handled a play, in order, as `p_fielding` on `record_ball_in_play` and `record_runner_event` (`20261027000100`): a JSON array of `{position, credit, error_type?}`, positions as scorebook numbers 1 to 9 (1 P, 2 C, 3 1B, 4 2B, 5 3B, 6 SS, 7 LF, 8 CF, 9 RF). The server resolves each position to the fielding team's player there at that moment, from the lineup replayed through substitutions (`private.fielder_at`; `P` is the open pitching appearance), and writes one `fielding_credits` row per element with `sequence` = its index. It refuses (`22023`) a position nobody holds, more putouts than the play's outs, and an error play (`reached_on_error`, `advance_on_error`) whose credits have no error. Credits are optional: null writes none. A strikeout's catcher putout is not recorded, because strikeouts don't carry fielders. Multi-out plays are credited only as the scorer enters them.

**Why:**
- A sequence is how a scorebook writes a play ("6-3", "2-6", "E6"), so the app can offer it as taps and `sequence` rebuilds the notation exactly.
- The scorer names positions, not players: the server already knows who is where, and resolving it there means a credit can never go to a player who isn't on the field.
- Optional credits keep scoring fast; a game scored without them is still a complete game.

**Trade-off:**
- Catchers' PO are low (no strikeout putouts), and PO, A and E undercount whenever a scorer skips credits.
- Positions come from the lineup's slots, not a separate defensive alignment, so a fielder who moves to pitch leaves his old position empty until a substitution fills it, and two players already in the game swapping positions can't be recorded (`substitute` needs an incoming player from the bench), so credits follow their old positions.

### D-58 · Season stats count final and forfeited games; a forfeit is W/L without runs
*2026-10-27 · Active.*
**Decision:** Season, career, team and leader stats count games whose status is `final` or `forfeited` (and not deleted); in-progress, suspended, scheduled, postponed and cancelled games never count. A forfeited game's recorded plays count, whatever its state when it was forfeited. In the standings (`v_standings`, `20261027000200`) a forfeit is a W for `forfeit_winner_team_id` and an L for the other team, and adds nothing to `rs`, `ra` or `run_diff`. `v_game_totals` still shows the runs scored before the forfeit. Per-game views (`v_batting_stats` and the like) are unchanged: every status.

**Why:**
- The plays happened: the hits, strikeouts and pitches were real, and youth pitch counts already treat them as real. The forfeit decides only the result.
- The score at the moment of a forfeit is not a result, so counting its runs would let a forfeit move run differential, a tie-breaker, by however far one team happened to be ahead.

**Trade-off:**
- MLB (rule 7.03) voids the stats of a game forfeited before it is a regulation game; ours keep them. A league that wants official treatment would need a "void stats" flag per game.
- A team's season `h` and `hr` can include a forfeited game's plays while its `rs` does not, so the two don't reconcile for that game.

### D-59 · Standings formulas
*2026-10-27 · Active.*
**Decision:** `v_standings` (`20261027000200`) computes:
- `pct` = (w + 0.5 × t) / gp, a tie counting as half a win, unrounded, null when `gp` = 0;
- `gb` = ((leader.w − w) + (l − leader.l)) / 2, the leader being the team with the greatest w − l in the season (ties don't enter GB);
- `rank`, 1-based with no shared places, ordered by `pct` desc nulls last, then `w` desc, then `run_diff` desc, then team name;
- a final game's winner from `v_game_totals` runs, equal runs a tie;
- `streak` as the latest result and how many counted games in a row share it, ordered by `coalesce(scheduled_at, created_at)`.

Formatting lives in the app's one formatter (`src/lib/stat-format.ts`): PCT, AVG, OBP and SLG with three decimals and no leading zero below 1 (`.625`, `1.000`), ERA and WHIP with two, IP as `outs div 3` `.` `outs mod 3`, a null rate as `—`.

**Why:**
- Youth leagues allow ties, and half a win is the common way to rank them (the NFL's PCT); counting a tie as nothing or as a loss would rank a 3-0-1 team below a 3-1-0 one or equal to it.
- GB from w − l is the standard formula and stays meaningful when teams have played different numbers of games.
- A strict rank order with a final name tie-break makes the table stable: the same data always shows the same order.
- `pct` stays unrounded so the rank never ties on a rounding artefact; only the display rounds.

**Trade-off:**
- No head-to-head or other league-specific tie-breakers; teams equal on PCT, wins and run differential are separated by name.
- GB ignores ties, so a team with several ties can show a GB that disagrees with its PCT order.

### D-60 · Leader qualification: 2 PA and half an inning per team game
*2026-10-27 · Active.*
**Decision:** A season batting line is `qualified` when `pa` ≥ 2 × the team's games played, and a season pitching line when `outs_recorded` ≥ 1.5 × the team's games played, which is half an inning per team game. Games played is `v_standings.gp` for that team and season, so only final and forfeited games count (D-58). `v_season_batting` and `v_season_pitching` carry the flag (`20261027000300`); career lines have none.

**Why:**
- Youth leagues play about 6 innings, with pitch limits and rest days that spread innings over many pitchers. MLB's 3.1 PA and 1 IP per team game would leave few or no qualifiers on a leaderboard.
- Using the team's own games played keeps the threshold fair to a team that has played fewer games.

**Trade-off:**
- The thresholds are fixed, not a league setting. A league that wants other thresholds needs a ruleset field.
- A player who joined a team mid-season is measured against all of that team's games.

### D-61 · `bf`, `h`, `bb` and `k` follow the pitcher at the end of the at-bat, with 9.16(h) for walks
*2026-10-27 · Active. Revises D-56's attribution note.*
**Decision:** In `v_pitching_stats` (`20261027000300`) a plate appearance's batter faced and its hit, walk or strikeout go to the pitcher whose appearance for the fielding team was open at the plate appearance's result event, found by event `seq` as `v_play_pitcher` does for plays. One exception applies official scoring rule 9.16(h): when the at-bat spans a pitching change, the count when the reliever came in was 2-0, 2-1, 3-0, 3-1 or 3-2, and the result is a walk or intentional walk, the batter faced and the walk go to the pitcher who left. The count at the change is rebuilt from the last pitch before it (its `balls_before`/`strikes_before` plus its own outcome). Pitches keep following who threw them (D-56). `plate_appearances.pitcher_id` is unchanged and is used only when a plate appearance has no result event or no open appearance.

**Why:**
- The reliever finishes the at-bat, so in nearly every case the result is his: that is what 9.16(h) says for everything but ball-heavy walks.
- The walk exception matters most in youth games, where a pitcher at his limit is often relieved in the middle of a walk; charging that walk to the reliever would hide the starter's control trouble.
- Deriving the pitcher from events, as for pitches, needs no backfill and survives undo.

**Trade-off:**
- The two-strike half of 9.16(h) is not applied: when the first pitcher leaves with two strikes and the reliever completes the strikeout, the strikeout goes to the reliever, where the rule charges it to the first pitcher. It is rare and costs a lookup on every strikeout.
- With more than one change in one at-bat, the count is taken at the last change, and a 9.16(h) walk charges the last pitcher who threw a pitch before the final reliever came in (not necessarily the one who started the at-bat). *Since `20261028000200`, the pitcher on the mound at the result is picked in a set order (latest entry first) rather than by an unordered `limit 1`.*

### D-62 · Season lines per team stint; career per league; no pitcher W/L/SV yet
*2026-10-27 · Active.*
**Decision:** `v_season_batting`, `v_season_pitching` and `v_season_fielding` (`20261027000300`) have one row per (season, team, player): a player who moves teams mid-season has a line for each team. A player's team in a game comes from `v_game_player_team` (lineup slot, incoming substitution or pitching appearance), the same mapping the team season stats use. Career lines (`v_career_batting`, `v_career_pitching`) are per (league, player), summed over every season and team. There are no pitcher wins, losses or saves.

**Why:**
- A line per team keeps each team's stats page and its leaders consistent with the team totals, and is how box-score services show a traded player.
- Players belong to one league, so the league is the natural career scope.
- Deciding a win, loss or save needs the lead-change history of each game (who was pitching when the winning run scored, the save situation), which the views don't reconstruct yet. That belongs to a later phase.

**Trade-off:**
- A player's season total across teams has to be summed by the app (or read from the career line, for a one-season career).
- A player who moves to another league starts a new career.

### D-63 · The eligibility board uses the league-local today and `v_pitcher_workload`
*2026-10-27 · Active.*
**Decision:** `v_pitcher_eligibility` (`20261027000300`) shows, for every active roster entry in a non-archived season, the pitcher's latest game with a pitch (`last_pitched_on`, `last_pitches`), `eligible_on` (the latest `eligible_to_pitch_on` over every non-deleted game in the league in `v_pitcher_workload`, null if he never appeared), `today` (the league's current date in its time zone) and `available_today` (`eligible_on` is null or not after `today`).

**Why:**
- `v_pitcher_workload` is what scoring enforces (D-51, D-56), so the board and the scorer can't disagree: same-day rest after a pitch under pitch rules and the rest ladder behave exactly as they do when a pitcher is brought in.
- The league-local date is what a coach means by "today", and it is the date the workload's `game_date` uses.

**Trade-off:**
- A rest override is granted per game (`pitcher_rest_overrides`) and is not shown on the board: a pitcher shown as unavailable can still pitch in a game where league staff override his rest.
- The board takes every game in the league, including in-progress ones, and is not limited to games on or before today, as scoring is for a given game.

### D-64 · Live updates invalidate queries rather than patch state
*2026-10-27 · Active.*
**Decision:** The live game view subscribes to `game_events` over Realtime (`useLiveGame`) and, on any change for the game, invalidates the game state, box score and play-by-play queries. The change payload itself is ignored. The subscription is on only while the game is `in_progress`.

**Why:**
- One source of truth: `get_game_state` and the views already compute the situation, score and feed, with the undo and substitution rules in them. Rebuilding that from event rows in the client would be a second copy to keep right.
- An event only has to say "this game moved on", which is also all RLS lets a viewer be told.

**Trade-off:**
- Every event costs a refetch of three queries on every watching device, which adds up on a busy game.
- The scorer's own write is invalidated by the write and again by its event.
- Suspend, forfeit and postpone write no game event, so a live view shows them only on a refetch (pull-to-refresh or foreground).
- Each effect run uses its own channel topic (`game:<id>:<n>`, a module counter), because realtime-js returns the existing channel for a repeated topic, and one still leaving would swallow a re-subscribe (a Fast Refresh or StrictMode re-run); the overview and the box score of one game therefore hold two channels.
- Every event also invalidates `game-totals`; an event whose `event_type` is `game_end` (the only payload field read) also refreshes the games list, standings and stats (`invalidateGameDerived`), so Home and Stats agree with the game screen that just saw it end.
- A scorer's own write also invalidates the play-by-play, so the feed does not depend on the echo (the game may have ended and the channel closed before it arrives, or Realtime may be down).
- A dropped connection misses events; pull-to-refresh and the foreground refetch are the fallback.

### D-65 · Home is the first tab
*2026-10-27 · Active.*
**Decision:** The tabs are Home, Games, Rosters, Stats and Settings, and the app opens on Home (`src/app/index.tsx` redirects to `/home`). Home lists the current season's games for the league's local days: "Live now", "Today", "Coming up" (the next 7 days, at most 10) and "Recent results" (the last 7 days, newest first, at most 10, with scores; a forfeit shows W or L instead). It is built by `groupHomeGames` (`src/lib/home.ts`) from `useGames` and `useGameTotals` (`v_game_totals`). Native tabs open on their first trigger, so Home is declared first. League staff also get a "Schedule a game" shortcut.

**Why:**
- Viewers are the largest group and come to see what is on and how games ended; the Games list, built for the schedule, answers that less quickly.

**Trade-off:**
- Scorers take one tap more to reach the Games list.
- Home does not subscribe to Realtime; it refreshes by pull-to-refresh (Stats screens have it too), when a watched game ends (`useLiveGame`), when the app refetches, and when a write in the app invalidates the totals (every play) or also the standings and stats queries (end game, status, schedule, season and team changes: `invalidateGameDerived`, `stats-api.ts`), so a live score there can lag behind the game's own view.
- When the device cannot use the league's time zone, Home drops the day windows and shows the next scheduled games (past-dated ones left out, by their UTC instant) and latest results under the same banner as the Games list.

### D-66 · Play-by-play fielding text drops a repeated position
*2026-10-27 · Active.*
**Decision:** `v_play_by_play.fielding` (`20261027000400`) is built from the play's `fielding_credits` in `sequence` order: a putout or assist is the position's scorebook number, an error is `E<number>`, joined with `-`. A putout or assist at the same position as the credit just before it is left out, so a 6-4-3 double play, stored as SS assist, 2B putout, 2B assist, 1B putout, reads `6-4-3`, not `6-4-4-3`. The server builds the text; the app shows it as is.

**Why:**
- A fielder who takes a throw for one out and then throws for the next is one link in the chain a scorebook writes; storing his putout and assist as two credits is right for `po` and `a` but would print him twice.
- One server-side rule keeps the live feed, the box score and any later export identical, and the app needs no copy of it.

**Trade-off:**
- Two credits in a row for one fielder always print once, even when he handled the ball twice; `po` and `a` in the stats views still count both.
- An error is never merged: an assist then an error elsewhere reads `6-E3`, and an error next to a putout at the same position shows both.

### D-67 · Back returns to the previous screen; with no history, to the logical parent
*2026-10-27 · Active.*
**Decision:** Back goes to the screen the user came from, whatever it was. A screen that is not the first of a tab shows a Back control; modals and forms show Cancel or Close. With no history (a deep link, a web reload) Back goes to the screen's logical parent (`parentOf`, `src/lib/nav.ts`), never out of the app. The fixed `headerBackTitle` values on the game screens are gone. `replace` is kept only where a flow must not be returned to.

**Why:**
- The reported case (Stats, a team, a player, then Back) could not be reproduced: with history, Back returned to the team in the test and in the web build. What was broken was the no-history case: a deep link or reload to a stats screen had no Back control at all on web.
- A fixed parent is wrong whenever a screen opens from more than one place (the game overview opens from Home, Games and Stats).

**Trade-off:**
- The control is a "Back" label, not the previous screen's title, because a `headerLeft` that returns nothing hides the platform's own control.
- The router's `canGoBack()` also counts other tabs, so `BackButton` takes "is there history" from the header (the screen's own stack) and forms use `useGoBackOr`, which reads the navigator state (`hasStackHistory`) instead.

### D-68 · The field drawing leaves room beyond the fence
*2026-10-28 · Active.*
**Decision:** The in-play field drawing is 260 by 222 units (was 260 by 190), home plate at (130, 210) and the fence radius still 172. That leaves a band from the top edge down to the fence arc, drawn lightly shaded (theme `backgroundSelected`) and named in the control's accessible label. A fair tap beyond the fence radius is announced "Marked over the fence, left|center|right field". Stored positions stay 0 to 1 over the whole drawing and are not clamped inside the fence; the `hit_locations` column comments are re-run for the new numbers (`20261028000100`).

**Why:** With the old geometry the fence arc touched the top edge, so a home run to dead center could only be marked at the fence line (or clamped to it).

**Trade-off:**
- No data migration: there is no production data and no reader (spray charts) yet. Any position stored under the old drawing would read a little differently (y was over 190, now over 222).
- The control is taller, so it scales a little smaller in the same space.

### D-69 · CI runs app, db, types and web jobs on every push to main and to feature branches
*2026-10-28 · Active.*
**Decision:** GitHub Actions (`.github/workflows/ci.yml`) runs four jobs on pull requests to `main` and on pushes to `main` and `feat/**`: `app` (tsc, lint, Jest), `db` (reset and pgTAP on a local Supabase stack), `types` (generated types must equal the committed `database.types.ts`) and `web` (an Expo web export). The user should require all four checks on `main`.

**Why:** Every merge so far relied on someone running the local checks by hand. A stale `database.types.ts` and a broken web build were not covered by any single local command.

**Trade-off:**
- The `db` and `types` jobs start Postgres, auth, the gateway and PostgREST (plus postgres-meta for types) and skip the rest, which keeps them quick; a test that needs realtime, storage or mail would have to add that container.
- The web job builds against the public local demo key, so it proves the bundle compiles, not that it works against a real project.
- A push to `feat/**` and its pull request can both trigger a run for the same commit.

### D-70 · The web build has its own bottom tab bar
*2026-10-28 · Active.*
**Decision:** `(tabs)/_layout.web.tsx` uses the JS `Tabs` from `expo-router/js-tabs` with text labels, docked at the bottom, instead of `NativeTabs`. iOS and Android keep `NativeTabs` (`_layout.tsx`). Both layouts share `useResetTabsOnLeagueSwitch` and the same five tabs.

**Why:** `NativeTabs` on the web renders a pill fixed over the top of the page, which covered every stack screen's header (the Back control and the title) at all widths.

**Trade-off:** Two layout files to keep in step (the tab list is short and rarely changes). The web bar has no icons; labels were enough and avoid a web icon set.

### D-71 · Home lists stuck games for league staff, and suspended games under Live now
*2026-10-28 · Active. D-69 is reserved for CI.*
**Decision:** `groupHomeGames` (`src/lib/home.ts`) adds an `attention` group: scheduled games dated before today in the league's zone (never started) and postponed games dated today or earlier, earliest first, at most 10. Home shows it as "Needs attention", after Today, to league staff only (`usePermissions().canManageLeague`); everyone else sees neither the section nor those games. A suspended game goes under "Live now", after the games in progress, whatever its date, and its row reads "Suspended". Without a usable zone there is no `attention` group.

**Why:**
- Before, these games fell into no Home section: a past scheduled game is not "Coming up", a postponed game dated today is not "Today", and a suspended game is neither live nor a result. Each needs a decision (start, reschedule, cancel, forfeit or resume) that only league staff can make.
- For a viewer or team staff the list would be noise they can't act on; the Games tab still lists every game.
- A suspended game is a started game with no result. "Live now" keeps it on top until it is resumed or forfeited, as the Games list already does.

**Trade-off:** A suspended game from weeks ago still sits under "Live now". Phase 7 rebuilds Home around the user's team, so this stays a small change to the existing sections.

### D-72 · Home leads with the user's team in the active league
*2026-10-28 · Active.*
**Decision:** Home shows "My team" first for anyone with a team role (manager, team admin or viewer) on a team in the active league: the team's record, rank, streak and runs, its live or next game, upcoming games, recent results, top-three leaders and a pitcher availability link (`buildTeamHome`, `TeamHomeSection`). A user with two or more teams gets a chip row; the pick is kept on the device per league (`team-pick.ts`) and ignored once the user no longer has that team. League staff also keep the league sections below, as does anyone with no team, so a league viewer sees the Phase 5 and 6 Home unchanged.

**Why:**
- The people who open the app most (managers, coaches, parents) want their own team's next game and record, not the whole league's day.
- League staff run the whole league, so the league sections and "Needs attention" (D-71) stay for them.
- The remembered pick is a per-device convenience, so it lives in AsyncStorage and never blocks the screen.

**Trade-off:** There is no cross-league "all my teams" Home (R10): someone with teams in two leagues switches league to see each.

### D-73 · Search runs in the app over the cached league player list
*2026-10-28 · Active.*
**Decision:** Player and team search is `searchLeague` (`src/lib/player-search.ts`) over the list `useSearchPlayers` caches (key `['players', leagueId, 'search', currentSeasonId]`, under the roster prefix so any roster write that invalidates `['players', leagueId]` refreshes it; Stats pull-to-refresh refetches it while searching). Names are lower-cased with accents stripped; every query word must prefix-match a word of the name (words split on spaces, hyphens and apostrophes); a query under 2 characters matches nothing. Results rank whole-name prefix, then words in order, then words in any order; then players before teams, active before inactive, then name; the first 25 show.

**Why:**
- The league's players are a small list, and one paged fetch (`useSearchPlayers`, separate from the stats name map and the roster directory, which fetch on their own) lets every keystroke search locally: no request per keystroke, and it works while the connection is poor.
- Prefix matching on words is what people type ("jo smith", "smith j", "jose" for "José"), and needs no database search function (this phase adds no database objects).

**Trade-off:** The app downloads every player of the league to search, and the league's players are now fetched three ways (name map, roster directory, search list). A very large league would want a server-side search instead.

## Tenancy and permissions, continued (Phase 8)

### D-74 · Organizations above leagues; the effective league role is the higher of the direct and the organization role
*2026-10-28 · Superseded by D-86*
**Decision:** Since `20261028000400_organizations.sql`, every league belongs to exactly one organization (`leagues.organization_id`, required) and never moves to another: `leagues_organization_immutable` refuses the change for every writer, the service role included (`42501`). An organization role is `owner`, `admin` or `viewer` (`organization_memberships`) and acts in every league of the organization: owner as `commissioner`, admin as `league_admin`, viewer as `viewer`. `private.league_role(league)` returns the higher of the caller's direct league role and that mapped role (commissioner > league admin > viewer), through `private.effective_league_role(user, league)`.
- The helpers that read `league_memberships` directly, rather than through `league_role`, were changed too: `is_league_member` (an organization viewer is a member of every league of the organization), `shares_league` (profile names, now also between members of one organization) and `can_issue_invite` (an organization owner may issue what a commissioner may, an admin what a league admin may).
- Every check is per scope (G5): the role is resolved for the exact league or organization. A league role never climbs to the organization, and an organization role never reaches another organization.
- An organization's row (its name) is readable by its members and by members of any of its leagues; its memberships by its members only; its account (`organization_accounts`) by owners and super admins only. A super admin counts as owner and member of any organization that exists, as they count as commissioner of any league.
- The migration gave each existing league an organization named after it, made its commissioners owners and copied its `league_accounts` row to the organization's account. `20261028000500` then dropped `league_accounts` (D-77).
- **Transitional default.** A league inserted with no `organization_id` by a session with no signed-in user (SQL, the seed, the pgTAP fixtures) gets an organization of its own from `leagues_transitional_organization`: named after the league, with a default account and no members. A signed-in path must name the organization. `20261028000400` kept `create_league(p_name, p_timezone)`, creating the league's organization itself; `20261028000500` replaced it with `create_organization_with_league` (onboarding) and `create_league(p_organization, …)` for organization owners and admins (G4).

**Why:**
- One person runs several leagues (G1, G2). Folding the organization role into `league_role` makes every existing policy and RPC follow without rewriting them; the work is proving it with tests (the permission matrix gained the three organization personas, and `36_organizations_test.sql` covers the mixed user of G5).
- The default trigger was chosen over adding an organization to the ~35 test files and the seed that insert leagues directly. Those fixtures are about other rules: giving each its own organization keeps their assertions unchanged and the diff reviewable, the seed is rebuilt in Task 4 anyway, and the trigger is inert for any signed-in caller, so it cannot be used to skip choosing an organization in an RPC or from the app.

**Trade-off:**
- A league created by a direct insert (fixtures, seed) has an organization with no owner until someone is made one. Only SQL can make such leagues.
- The trigger is a second way a league gets its organization. If the fixtures and the seed later name organizations explicitly, the trigger can be dropped.
- `league_role` costs one more lookup (the league's organization) on every policy check.
- Soft-deleted organizations, like soft-deleted leagues, still granted their roles in `20261028000400`. `20261028000500` closed that for organizations: a soft-deleted organization grants nothing, a super admin included, and the organization RPCs treat it as not found. Direct league and team roles in its leagues still count (their own scope, G5). Soft-deleted leagues and teams remain a known gap.

### D-75 · Invites cascade down the role ladder; parents may invite viewers within caps, and each team can turn that off
*2026-10-28 · Superseded by D-86*
**Decision:** Since `20261028000600_invite_ladder.sql`, an invite's scope is an organization, a league or a team (`invites.organization_id`, with `league_id` now nullable; the `invites_role_matches_scope` CHECK allows exactly one valid scope and role). You may invite your own staff tier or any tier below it within your scope, and `private.invite_issuer_tier` holds the whole table (spec 8.3): organization owners issue owner, admin and viewer of the organization and any league or team role in its leagues; organization admins admin and viewer and, in its leagues, what a league admin may; commissioners and league admins the league and team roles (a league admin not `commissioner`); a team's manager `team_admin` and team `viewer`; organization viewers and league viewers nothing. Two exceptions let the people closest to a team bring in family (G6): a **team admin** may issue team `viewer` invites of up to 10 uses, and a **team viewer** single-use ones, both lasting at most 14 days, and nobody may hold more than 20 open invites. Violating a cap is `22023`. Each team has `teams.viewer_invites_enabled` (default on), written by its manager and league staff: while it is off, `create_invite` by a team admin or viewer and `redeem_invite` of a viewer-issued invite are refused with `55000` "viewer invites are turned off for this team" (pinned in `38_invite_ladder_test.sql`). Redeeming a role the caller already holds or exceeds in that scope changes nothing, counts no use and returns `changed: false`; `redeem_invite` returns `{organization_id, league_id, team_id, role, changed}`.
- `redeem_invite` re-checks the creator against the ladder at redeem time: an invite whose creator can no longer issue it, or can issue it only as a viewer tier whose caps it breaks, is dead (`22023`).
- An invite (and its code) is seen by its creator and by staff who could issue it (`private.caller_can_manage_invite`), never by a team viewer or team admin who did not create it.
- `create_invite` has a new signature `(p_scope_org, p_league, p_team, p_role, p_max_uses, p_expires_in)` with every argument defaulted; the app calls it by name, so its `{p_league, p_role, p_team, …}` call works unchanged.

**Why:**
- Parents and relatives are the people who most want to follow a team, and a manager should not have to issue every code. Letting team admins and viewers invite viewers (R6, revised by G6) removes that chore. Read access to a team's data widens, so the limits are the mitigation: single use for a viewer's invite, 10 for an admin's, 14 days, 20 open invites, the per-team off switch, and staff who can see and revoke any invite in their scope.
- The cascade follows the organization ladder (G9): you can hand out what you hold and what is below it, never above, so an invite cannot be used to climb. League viewers and organization viewers cannot invite anyone, since they cannot write.
- Turning the switch off makes open viewer-issued invites unredeemable, so a manager can shut the door at once without finding and revoking each code.
- A no-op redeem that says so (and spends no use) means a person who clicks a stale or duplicate link is not demoted and does not burn a single-use code.

**Trade-off:**
- Viewer invites widen who can read a team's data; the caps and the off switch limit the exposure but do not remove it, and a viewer-issued code is a bearer token anyone holding it can use.
- The ladder lives in one SQL function that the policies, `create_invite` and `redeem_invite` all depend on, so a change to it changes all three; `38_invite_ladder_test.sql` covers every row.
- The switch had no app screen until Task 7; it is now "Viewers can invite viewers" on the team edit screen, for the manager and league staff.
- A viewer-issued invite is re-checked when redeemed, so a creator who later loses the right (or is demoted) silently kills the open codes they made.

### D-76 · The app works in an active organization plus an active league; permissions are computed per scope from the effective role
*2026-11-02 · Superseded by D-86*
**Decision:** `LeagueProvider` holds an active organization and an active league inside it. `useLeague()` keeps its old fields and adds `activeOrganization {id, name, role}`, `organizations`, `leaguesInActiveOrg` and `setActiveOrganization(orgId)`. The active organization is stored per user (`mllb.activeOrganization.<userId>`) and so is the last league of each organization (`mllb.lastLeague.<userId>.<orgId>`); the old `mllb.activeLeague.<userId>` key is no longer read. Switching organization lands on that organization's remembered league if the user can still reach it, else its first, else none (an empty organization). `setActiveLeague` refuses a league of another organization (the promise rejects), and both switches reset the tabs and drop the cache of what was left. A league in `my_memberships` carries its direct `role`, the `effectiveRole` the database acts on and the `roleSource`; `computePermissions(league, org, isSuperAdmin)` uses the effective role for league rights and the organization's own role for `canManageOrganization`, `canManageOrgMembers`, `canGrantOrgRole`, `canManageBilling` and `canAddLeague`.

**Why:**
- Phase 8 makes the organization the unit people are invited to and billed through (D-74, D-77), so the app needs to know which organization it is in. Keeping the league inside an organization makes the league switcher list only that organization's leagues (Review Focus 4), and remembering the last league per organization makes switching organization land somewhere familiar.
- The effective role is the database's own folding of organization and league roles. Reading it from `my_memberships` (and never from the direct role) keeps the app's buttons in step with what RLS allows, so an organization owner sees commissioner controls without a league row.
- Rights are per scope (G5). Each check takes the one league and the one organization involved, so owning one organization or commanding one league never opens anything in another. A parse never guesses: an unknown or missing effective role is "no league role".
- A league of another organization cannot be made active directly, because its organization's role, remembered league and cache would then disagree with the active organization. Throwing makes a UI bug loud instead of showing the wrong organization's data.

### D-77 · Billing belongs to the organization; the league account is dropped, and the app's Account screen is a stub until Task 7
*2026-10-28 · Superseded by D-86*
**Decision:** `organization_accounts` is the only billing row (G7). `20261028000500` dropped `league_accounts`, its policies and `league_accounts_billing_guard`; its rows had been copied to the organizations' accounts by `20261028000400`, so `private.migrate_leagues_to_organizations` no longer copies anything. The organization's owners (and super admins) read the account and edit its billing contact name, billing email and notes; plan and status stay super admin only (`organization_accounts_billing_guard`). Clients now hold UPDATE on those five columns only, so an owner cannot repoint `organization_id` or rewrite the timestamps. In the app, the league Account screen (`src/app/(tabs)/settings/account.tsx`) becomes a stub, "Billing moved to Organization", that makes no query, and the league account hooks are removed from `src/lib/league-api.ts`; the Organization billing screen replaces it in Task 7. **Update (Task 7):** the stub and its route are removed; billing is `src/app/(tabs)/settings/organization/billing.tsx`, owners only.

**Why:**
- One organization runs several leagues and pays once; a per-league account would have to be kept in step by hand.
- Dropping the table in the same migration as the organization RPCs (rather than after Task 7) means there is never a second, stale billing row that a commissioner could still edit. The cost is a stub screen for a few tasks, which the plan accepted.
- Column grants make the database, not the screen, decide which account fields are editable (the Task 1 review's finding).

**Trade-off:**
- Between this change and Task 7 nobody can edit billing from the app; only SQL or the service role can. Billing is stored details only (no payment processor), so nothing is lost.
- A direct league commissioner who is not an organization owner loses access to billing they had before. That is the G7 rule: billing is an owner's business.
- The Settings list still shows the Account entry to commissioners (`canManageAccount`) until the permissions move to the organization in Task 5.

### D-78 · The organization keeps an owner; a league no longer needs a commissioner
*2026-10-28 · Superseded by D-86*
**Decision:** The last-commissioner guard is gone (G8): `set_league_role` and `remove_league_member` let the last direct commissioner of a league step down or leave (`20261028000400`). The rest of each function is unchanged: league staff required (or yourself, to leave), and only a commissioner, by effective role, or a super admin may grant, change or remove a commissioner. The guard moves up a level: an organization's last owner cannot be demoted, removed or leave. That guard belongs to the organization RPCs `set_organization_role` and `remove_organization_member` (`20261028000500`), which raise `55000` "last owner: an organization must keep at least one owner" (pinned in `37_org_rpcs_test.sql`) when an organization with exactly one owner would lose them by demotion, removal or leaving. It binds a super admin too. The organization row is locked first (`for no key update`), so two owners cannot demote each other at once. The ladder is checked before the guard, so an admin trying to remove the last owner gets `42501`, not `55000`.

**Why:** With organizations, the owners act as commissioner in every league of the organization, so a league without its own commissioner is still run. Keeping both guards would make a league's commissioner unable to step aside even when the organization's owners run the league.

**Trade-off:**
- An organization that already has no owner (the seed's and other SQL-inserted leagues' organizations, D-74, and migrated leagues that had no commissioner) is not protected by the guard: it applies only to an organization that has an owner. A super admin can give it one with `set_organization_role`.
- A league created by a direct insert (D-74) can be left with nobody acting as its commissioner but a super admin.
- The app maps a `55000` whose message starts "last owner" to "An organization must keep at least one owner." (`adminErrorMessage`), and any other `55000` on those screens to the screen's fallback; the old "A league needs at least one commissioner" text is gone.

### D-79 · The seed is a fixed script of games played through the real scoring RPCs
*2026-11-02 · Active.*
**Decision:** `supabase/seed.sql` builds the spec's seed (8.6, G11) as a fixed script with no `random()`.
- **Structure.** Organizations, leagues, rulesets, seasons, teams, players and every membership are written directly as postgres, through small `pg_temp` helpers (`seed_org`, `seed_league`, `seed_team`). Each organization gets its account and its owner first, so no seeded league is left with an ownerless organization (D-74).
- **Games.** Every game is played through the scoring RPCs as its scorer (`request.jwt.claims`). Most are written as a script of tokens, one half inning per line, played by `pg_temp.seed_play`: `1B7`, `G63`, `SF9`, `DP643`, `PC11` and so on. Runners move by fixed rules.
- **Pitch counts.** Each at-bat starts with a few pitches from a fixed list of count patterns, walked in order from a per-game start.
- **Checks in the script.** `|` checks that the half inning is over. `END` is refused unless `get_game_state` suggests an end, so every final is a real result.
- **Kept.** The two hand-written finals (Hawks-Sharks two days ago, Tigers-Bears yesterday), the forfeit and the live game in the 1st are kept as they were. The second live game becomes the nearly finished one. The eight short "jersey 11" finals are replaced by a ten-game round robin.
- **Names.** The Majors league is renamed "Springfield Majors" (slug `springfield-majors`). `dev-test1@` keeps a direct Majors commissioner role as well as owning Shelbyville, so an old login still lands where it did.
- **Checked by** `39_seed_shape_test.sql`, which reads the seeded data.

**Why:**
- A demo and a manual-check list need the same data after every reset. A fixed script also makes `39_seed_shape_test.sql` able to assert exact shapes, such as the nearly finished game.
- Playing every game through the RPCs means the seed obeys the same rules as the app: the pitch limit, the rest ladder, fielding-credit checks, sac fly detection and the end-of-game suggestion. A script that broke one stops the reset instead of seeding impossible data, and the pitcher board's resting dates come out of real pitch counts.
- A token script is far shorter and easier to review than hand-built JSON advance arrays, and each game reads like a scorebook. The `|` and `END` checks catch a miscounted out at reset time, not in the app.
- Direct inserts for the structure keep exact control of names, slugs, rulesets and roles. The organization RPCs need `auth.uid()` and would give each league "Default rules".

**Trade-off:**
- A reset now takes about two minutes, because every pitch goes through an RPC that returns `get_game_state`.
- Changing a game means re-checking its outs and bases by hand. The `|` and `END` checks and the RPCs' own refusals catch mistakes, but only when the reset runs.
- The fixed runner rules (for example, a runner on 1st always stops at 2nd on a single) make the plays a little less varied than real games.
- The token player lives only in the seed. It is not a public or tested API, and the app never uses it.

### D-80 · League read policies test membership against a set computed once per query
*2026-11-02 · Active; game-scoped tables changed by D-164.*

**Decision:** every league-scoped `<table>_select` policy checks the row's league or game against `private.member_league_ids()` or `private.member_game_ids()` with `x in (select f())`, instead of calling `private.is_league_member` per row (`20261028000700`). `member_league_ids()` returns exactly the leagues `is_league_member` allows: a direct league role, an organization role (organization not soft-deleted), a team role in the league, or super admin. `is_league_member` stays for the RPCs and write policies, which check one league.

**Why:**
- Since D-74, `is_league_member` goes through `private.effective_league_role`, about 0.4 ms a call. The stats views scan the event tables many times, so with the Phase 8 seed `v_season_pitching` made about 83,000 calls and took 40 s for a commissioner, past PostgREST's statement timeout: Stats spun forever. Found in the Task 6-7 browser check.
- An uncorrelated `in (select ...)` runs once per query and is hashed, so the cost no longer grows with rows times scans. The same view now takes well under a second.

**Trade-off:**
- The membership rule now lives in two places, `is_league_member` and `member_league_ids`. `40_set_based_read_policies_test.sql` compares them for every seeded user, with and without a soft-deleted organization, and fails if any SELECT policy goes back to a per-row `is_league_member`.
- A super admin's set is every league, built on each query. That is a few rows today; it would need another look with thousands of leagues.

### D-81 · The app adopts the Ballpark Tradition design system
*2026-11-03 · Active.*

**Decision:** the app takes its colors, type, spacing, radius and shadows from the user's Ballpark Tradition design system, copied into `src/constants/theme.ts`. There are three themes from one token set: Standard, High contrast and Dark. Dark follows the system color scheme; High contrast follows the system's contrast setting (iOS "Increase contrast", Android "High contrast text", the web's `prefers-contrast: more`); Standard is everything else. Fonts are Outfit (display) and Public Sans (body), bundled from `@expo-google-fonts`. The screens follow the Ballpark Tradition design canvas the user reviewed and approved.

**Why:**
- The old template palette (system blue, generic grays) had no character and no rules for status colors. The design system was made for this app: pine for navigation and primary actions, clay for outs and strikes, gold for standings and occupied bases.
- Roles instead of hues mean a screen is written once and works in all three themes.
- High contrast exists for scoring in outdoor glare. Following the system setting means a scorer who already asks for more contrast gets it without an app setting.
- Bundled fonts work offline and render the same on every platform. Loading only the seven weights in use keeps the bundle small.

**Trade-off:**
- Every color key changed name (`accent` → `primaryContainer` or `primary`, `text` → `onSurface`, `background` → `surface`), and the spacing keys too (`two` → `sm`, `three` → `md`). Old code or branches will not compile until they move.
- There is no in-app theme switch. A scorer who wants High contrast without the system setting can't get it.
- Three roles are app-derived, not in `tokens.json`: `onPrimaryFill` (the README says labels on pine are white in light themes and `on-surface` in Dark), `onTrophyGold` and `dividerOnPrimaryFill`. They must be updated by hand if the system changes.
- The root layout now waits for the fonts. A font that fails to load falls back to the system font instead of blocking.
- Touch targets grew from 44 to 48 (the system's minimum), so some lists are a little longer.

### D-82 · Games and Rosters are compact grouped lists with fixed row heights
*2026-11-03 · Active.*

**Decision:** the Games tab and the Rosters tab show their rows as grouped lists: the rows of one section share a single Chalk White card with chalk-line dividers (`groupedRowFrame` in `ui.tsx`), at a fixed height (84 pt for a game, 60 pt for a team). A game row puts the time (hour over AM/PM) on the left, both teams with the venue under them in the middle, and the status as a pill on the right. "Live now" games are outlined in clay. Every button stays where it was.

**Why:**
- The separate cards with 16 pt padding fitted about four games on a phone screen; the compact rows fit seven or eight, which matters on a Saturday with a full schedule.
- Fixed heights make the list scroll evenly and keep the time column aligned down the page, like a printed schedule.
- The user approved this layout on the design canvas, as the one change beyond restyling on the main tabs besides Stats.

**Trade-off:**
- A very long team name is cut with an ellipsis instead of wrapping. The full name is still in the row's accessibility label and on the game screen.
- A game row always keeps a line for the venue, even when there is none, so every row is the same height.

### D-83 · Stats standings come in Record / Runs / Form column sets, and every abbreviation can be tapped for its meaning
*2026-11-03 · Active.*

**Decision:** the standings table keeps rank and team fixed and shows one of three column sets at a time (Record: W, L, T, PCT, GB; Runs: RS, RA, DIFF; Form: STRK, HOME, AWAY), picked with a segmented control. It no longer scrolls sideways, and the per-team "Home · Away" line became the HOME and AWAY columns. Each column name, and each leader card's category (AVG, ERA, …), opens a one-line definition panel; the text is in `src/lib/stat-definitions.ts` and matches the views' formulas (ERA per nine innings, PCT counting a tie as half a win).

**Why:**
- Nine columns plus team did not fit at 390 pt, so the table scrolled sideways and the team name scrolled away from its numbers.
- Parents and new coaches read the Stats tab and do not all know GB or WHIP. A tap is cheaper than a glossary page, and the panel stays next to the table.
- The user approved both on the design canvas.

*2026-11-18:* the Form set is now labelled **Streak & splits** (id `splits`): "Form" did not say what STRK, HOME and AWAY are.

**Trade-off:**
- Comparing a number in one set with a number in another (wins against runs scored) takes a tap.
- The set picked resets to Record when the screen remounts; it is not remembered.
- The definitions are hand-written. A change to a view's formula must be matched here by hand.

### D-84 · The in-game screens move their buttons to the approved layouts
*2026-11-03 · Active.*

**Decision:** unlike the main tabs, the in-game screens take the proposed layouts the user approved on the design canvas, which move buttons:
- **Overview:** one pine score card with the score, inning, bases, count and outs; Score at-bat, Box and Subs in a bar pinned to the bottom; End game (and league staff's schedule and status actions of a live game) in the header's game menu; the last three plays with "See all".
- **Pitch:** Undo in the header; a pinned situation strip; 64 pt bead counters for balls, strikes and outs; a large strike zone in catcher's view with the batter drawn on their side of the plate (from the player's `bats`; none for a switch hitter for now); the main results as 72 pt buttons in the counter colors at the bottom, and Hit by pitch, Int. walk, Foul tip and Runners in one row under them. "Swing and miss" is now "Swinging strike".
- **Ball in play:** the result first, in two groups; the field open by default (Skip hides it), drawing where the runners end up; the ball type as one chip; a one-row segmented picker per runner ("Home" is now "Scores"); a pinned bar with the summary and Confirm.

What gets recorded does not change: the same RPCs, the same version checks, the same permission gates, the same zone and landing coordinates (both stay relative to the drawn zone and field).

**Why:**
- The scorer's thumb lives at the bottom of the phone. Putting the main results and Score at-bat there, at 72 and 56 pt, makes the common taps the easy ones; Undo in the header is always in sight and away from the results, so it is hard to hit by mistake.
- End game was a large destructive button at the bottom of a long page. In the menu it is two deliberate taps, and still confirms.
- The batter figure tells the scorer at a glance which side is inside and which is away, which the old square zone could not.
- The ball-in-play field already shows the diamond, so drawing the runners on it removes a second diagram and frees room for the pinned Confirm.

**Trade-off:**
- Scorers used to the old screens will find Undo, End game and the secondary actions in new places.
- On a short phone the strike zone and the field shrink to fit; the buttons keep their sizes.
- The batter figure trusts `players.bats`. A wrong or missing side draws the batter on the wrong side or not at all; it never changes what is recorded.
- Ball counters show three beads and strike and out counters two: the fourth ball and the third strike or out end the at-bat or the half before they could show.

### D-85 · The runner sheet is a form sheet over the pitch screen
*2026-11-03 · Active.*

**Decision:** `game/[id]/runners` is presented as a form sheet (`presentation: 'formSheet'`, detents 70% and full, grabber, 24 pt corners) instead of a full modal page, so the count and batter stay in view behind it. The sheet draws its own title and Close, because an Android form sheet has no stack header. On the web, where expo-router 57 offers a sheet only behind the unstable `EXPO_UNSTABLE_WEB_MODAL` flag, the route is a transparent modal and the screen draws the scrim and a 70% tray itself (`SheetFrame`).

**Why:**
- A steal or a wild pitch happens between pitches. Seeing the count and the batter while recording it keeps the scorer oriented.
- The user approved the sheet on the design canvas.
- Turning on an unstable flag for the whole web build to get one sheet is not worth the risk.

**Trade-off:**
- The web tray is drawn by the app, so it cannot be swiped down; Close, Cancel and a tap on the scrim dismiss it.
- Two code paths (native sheet, web tray) to keep looking alike.

## Simple leagues (v2)

### D-86 · Three league roles (owner, scorer, viewer) and nothing above the league
*2026-11-04 · Active.*

**Decision:** `20261104000100_simple_roles.sql` trims the model for a parent tracking a kid's team (spec `docs/superpowers/specs/2026-11-04-simple-leagues-design.md`). Organizations, organization accounts, team roles, `transfer_player` and the team viewer-invite switch are dropped. Each user holds at most one role per league on `league_memberships`: `owner` (everything), `scorer` (scores any game of the league, either lineup, start and end; nothing else) or `viewer` (reads). The league's creator (`leagues.created_by`) is the **original owner**: they cannot be demoted, removed or leave (`55000` "original owner: …", whoever asks, a super admin included), and only they (or a super admin) soft-delete or restore the league. `leagues_created_by_guard` stops any signed-in user from changing `created_by`. Each membership may carry `my_team_id`, a default team of the same league, set by the member alone (`set_my_team`). There is no scorer team any more: `can_score_game` is any scorer or owner of the game's league. A super admin stays owner-equivalent everywhere, but is never the original owner. Supersedes D-43 (each team edits its own lineup), D-74 to D-78 (organizations, the invite ladder, the active organization, billing on the organization, the last-owner guard).

Details a reader could question:
- **The old helper names stay** (`is_league_staff`, `is_commissioner`, `is_team_manager`, `is_manager_in_league`, `is_team_staff`, `can_score_game`, `can_edit_lineup`, `can_edit_player`), redefined over the new `private.is_league_owner` and `private.is_league_scorer`, so the ~40 policies, guards and RPCs built on them follow without being rewritten. Only `leagues_soft_delete_guard` needed a new rule.
- **The original owner is `created_by`, not a separate flag.** It is already filled by `create_league` and is never changed by a client (now guarded). A league made by SQL with no `created_by` has no original owner.
- **Original-owner rights still come from the membership.** `is_league_owner` reads only `league_memberships`, so a creator with no membership row (only possible through SQL) is not an owner. `create_league` always adds the row.
- **The data move keeps the highest role per user and league** (commissioner and league admin to owner, manager and team admin to scorer, any viewer to viewer) and sets `my_team_id` from the user's team role, the highest one. Everything is test data (spec non-goal), so no app-facing migration path was built.
- **Invites are interim.** Only league invites exist, granting `owner`, `scorer` or `viewer`, and only owners (and super admins) issue them, so nothing in this migration builds the new ladder. Task 2 rewrites `create_invite`, `redeem_invite` and `revoke_invite` and drops the leftover `invites.organization_id` and `invites.team_id` columns.
- **The seed is a stub until Task 6**: the logins and one league made through `create_league`.

**Why:**
- The likely operator is a parent, not a league office. Three roles cover them, their co-parents and family.
- Keeping the helper names makes the trim a small, reviewable diff and keeps every existing guard (the lineup lock, the status table, the archive guard, rest overrides) in force.

**Trade-off:**
- The helper names now read oddly (`is_team_manager` means "owner of the team's league"). A later clean-up can rename them.
- A scorer can do nothing to rosters, so a late arrival on a rostered team needs an owner first (the product owner's call).
- `games.scorer_team_id` and `games_default_scorer_team` remain, unused by permissions, until Task 4.

### D-87 · Invites follow a "same level or below" ladder
*2026-11-04 · Active.*

**Decision:** `20261104000200_simple_invites.sql` replaces the interim invites of D-86. An invite grants a league role (`owner`, `scorer` or `viewer`) in one league, and anyone may issue one at their own level or below: owner issues owner, scorer and viewer; scorer issues scorer and viewer; viewer issues viewer. `private.can_issue_invite(league, role)` encodes it over `private.league_role_rank`. Revoking is the creator or any owner; seeing is the creator plus owners.

Details a reader could question:
- **A viewer can invite other viewers.** This is the design spec's reading of "anyone can invite down the hierarchy" (marked "to confirm" there). It lets a parent share a read-only link without asking the owner. The open-invite cap (20 per creator), the use cap (500) and the 90-day expiry bound it; an owner revokes anything.
- **Redeeming adds a membership and nothing else.** `my_team_id` is untouched (the v1 "team switch" and the viewer-invite caps are gone with team roles). It still never demotes.
- **The creator is re-checked on redeem** with their current role, so demoting or removing someone kills the invites they made above their new level. A scorer demoted to viewer keeps a live viewer invite.
- **A super admin issues as an owner**, as everywhere else (`private.is_league_owner`).
- **Two helpers, not one.** `private.can_issue_invite(league, role)` is pinned to the caller and executable by clients; `private.invite_creator_can_grant(user, league, role)` takes a user (for the redeem check) and is not.
- **Dropped:** `invites.organization_id`, `invites.team_id` and their foreign keys, indexes and scope check; `private.invite_issuer_tier`; `private.caller_can_manage_invite`; the old five-argument `create_invite`.

**Why:**
- The product is a parent running a team with co-parents and family, not an organization with an admin ladder.
- A single rank comparison replaces a tier table that served four scopes.

**Trade-off:**
- Any member can mint viewer codes, so a league's invite list can grow quickly. Owners see and can revoke all of them.

### D-88 · Name-only teams, placeholder players and ad-hoc games for scorers
*2026-11-04 · Active.*

**Decision:** `20261104000300_name_only_teams.sql` adds `teams.kind` (`rostered` or `name_only`). A name-only side is just a name a scorer types. It is scored with placeholder players: `players.placeholder_team_id` and `placeholder_slot` (0 = pitcher, 1..n = batters), made on first use by `private.placeholder_player` (`Pitcher 0`, `Batter n`). `public.create_adhoc_game` is a security definer function that lets scorers and owners create a `scheduled` game (`scheduled_at = now()`) from existing teams or typed names; `private.find_or_create_name_only_team` reuses a live team whose trimmed name matches case insensitively.

Details a reader could question:
- **Live team names are unique per league** (case and trim insensitive, `23505`), so a typed name matches a team unambiguously. Soft-deleted teams do not count.
- **`players.light`** (for `name_lineup_slot`, Task 5) lets `first_name` and `last_name` be null; the length checks still apply to any name that is present. Placeholders are never light and always named.
- **Security definer, not a looser policy.** `games_insert` and `teams_insert` stay owner only; a scorer reaches them only through this function, which validates the season, the role and the teams' league.
- **The default scorer-team trigger still fires**, setting `scorer_team_id` to the home team; nothing reads it.

**Why:** Parents want to score a game against whoever turned up without first building a team and a roster.

**Trade-off:** A slightly different spelling creates a second name-only team; an owner can delete it.

### D-89 · A name-only side bats placeholders and pitches its slot-0 placeholder, with no pitch rules
*2026-11-04 · Active.*

**Decision:** `20261104000400_name_only_scoring.sql`. A `name_only` side's lineup is placeholders 1..n in `lineup_slots` with a null `fielding_position` (`public.prepare_name_only_lineup`, 1 to 30 slots, or `start_game` with 9 when the side has none). Its pitcher is its slot-0 placeholder, who is not in the batting order. `start_game` and `games_start_guard` skip the pitcher-in-lineup and eligibility checks for that side. `pitching_appearances_rules_guard` and `private.pitcher_change_required` skip any appearance or fielding team that is `name_only`, so neither the pitch limit nor rest applies to it.

Details a reader could question:
- **Keyed on the team, not the player.** The rule is "the team in this game is name-only", so the light players Task 5 adds to a name-only side are exempt too, and a rostered side is checked exactly as before.
- **One slot-0 placeholder per team across games.** It pitches every game the team plays; counting its rest would block the team's next game, which is why the exemption is needed at all.
- **Placeholders are eligible for their own team** (`private.roster_player_problem`), without roster entries. A placeholder of another team is still `not_on_roster`.
- **`prepare_name_only_lineup` is security definer** because placeholders are players and only owners insert players. It checks `private.can_edit_lineup` itself. `start_game` stays security invoker and opens the pitching appearance through `private.name_only_pitcher`, a definer helper executable by authenticated (the `private` schema is not exposed by the API, and it makes at most one row per team).
- **`p_slots` out of range, a rostered team and a game that is not scheduled are all `22023`**, as the brief specified; an archived season is `55000` as in `save_lineup`.

**Why:** The product owner's answer: games where one or both sides are just names are supported, and nobody keeps a name-only team's pitch count.

**Trade-off:** A league that wants pitch rules for a visiting team has to roster it.

### D-90 · A name-only defence's fielding credits are team-level
*2026-11-04 · Active.*

**Decision:** `fielding_credits.player_id` is nullable. `private.fielder_at` returns null for a `name_only` team, and `private.fielding_players` accepts that for such a team only (its shape checks still apply), so every credit by a name-only defence has a null player. Trigger `fielding_credits_team_level_guard` refuses a null player unless the play's half inning is fielded by a `name_only` team (`23514`). `v_fielding_stats` leaves out player-less rows; `v_linescore.errors`, and so `v_game_totals` and the standings, still count them.

**Why:** Nobody fields by position on a team that is only a name, but errors decide earned runs and the box score's E column.

**Trade-off:** A name-only side has no per-player fielding line, even after Task 5 names a slot.

### D-91 · `games.scorer_team_id` is kept but ignored
*2026-11-04 · Active.*

**Decision:** `private.can_score_game` stopped reading `scorer_team_id` in `20261104000100`; `20261104000400` records that on the column. The column, its CHECK and the `games_default_scorer_team` trigger stay.

**Why:** Dropping a column the app's generated types and old tests reference is churn for no gain while v2 is built; a later cleanup can drop it.

**Trade-off:** A column that looks meaningful but is not; its comment says so.

### D-92 · Naming a name-only slot re-credits that game's rows in place
*2026-11-04 · Active.*

**Decision:** `20261104000500_light_roster.sql`. `public.name_lineup_slot` names a name-only side's slot (0 = pitcher, 1..n = batting order) with a `light` player, picked from the quick picks (`light_roster`) or created from a name and/or jersey, and gives him a roster entry on the team in the game's season. In that game only, it replaces the slot's holder (the starting `lineup_slots` row or the live `add_slot`; for slot 0 the starting pitcher) in `lineup_slots`, `plate_appearances` (batter at that order, or pitcher against the side), `runner_advances` (the side's) and the matching `substitutions` (that order's, or pitching changes), and in `pitching_appearances` for slot 0.

Details a reader could question:
- **Rewrite, not an event.** The spec says naming a slot re-credits the slot's earlier at-bats. Every stat reads the batter on the plate appearance, so the rows themselves change; a replayed "rename" event would have to be read by every view.
- **This game only.** Placeholders are shared by every game of the team, so the updates are all keyed on the game (and the side).
- **Reuse only by picking.** A typed name always makes a new player, even if it matches one (spec, "Calls made after review"). A pick must be a light player with a roster entry on that team in any season, and takes no name; a jersey with a pick sets his jersey for this season.
- **One batting slot per player per game, plus the pitcher slot.** A player already holding another batting slot of the game (in `lineup_slots`, a live substitution or a plate appearance at another order) is refused (`22023`). The pitcher slot is not a batting slot: in rec ball the opposing pitcher also bats, so one player may hold slot 0 and one batting slot. Renaming slot 0 never touches his at-bats, and renaming his batting slot never touches his pitching.
- **Slot 0 needs a started game.** Before the start there is no pitching appearance to rewrite and `start_game` always opens with the slot-0 placeholder, so naming slot 0 on a scheduled game is refused (`22023`); batting slots of a scheduled game change `lineup_slots` only.
- **Eligibility needs no new rule.** The season roster entry makes the light player eligible through `private.roster_player_problem` as it stands, for `substitute` and the lineup checks alike.
- **The player stays on the light roster** when his slot is renamed to someone else; his roster entry is kept.

**Why:** Opponent names are often learned mid-game; the box score should end up under the right name without re-scoring.

**Trade-off:** No undo. A wrong name is fixed by naming the slot again.

### D-93 · `name_lineup_slot` bumps `state_version` without an event
*2026-11-04 · Active.*

**Decision:** `name_lineup_slot` inserts a row into `private.pending_version_bumps` (game, `txid_current()`), runs `update games set state_version = state_version + 1`, and deletes the row. `games_update_guard` accepts a version change that is not from `game_events_bump_version` only when it is exactly one step up, nothing else in the row changed (bar `updated_at`), and `private.version_bump_pending` finds that row for this transaction.

**Why:** Other scorers' copies of the game are stale after a rename (batter names, the box score), so their next write must get `40001` and refetch (D-47). Writing a `game_event` would make the rename undoable and put it in the play-by-play, which the brief rules out. A transaction-local setting was the other option, but any SQL session can set one; the token table has no client grant, so a client cannot forge the bump even with raw SQL.

**Trade-off:** Realtime subscribers to `game_events` are not told about a rename; they see it on their next refetch or `40001`.

### D-94 · An added slot is an `add_slot` substitution
*2026-11-04 · Active.*

**Decision:** `public.add_lineup_slot` writes a `substitution` event with `sub_type` `add_slot` (new value of the CHECK), `player_out_id` null, `player_in_id` = the side's placeholder for n+1, `batting_order` n+1. `_lineup` now unions the batting orders of live `add_slot` substitutions with the starting slots, so `_lineup_slot_after` and `_current_batter` bat the new slot after slot n and wrap to 1 after it. Up to 30 slots, as `prepare_name_only_lineup`.

**Why:** Rec ball bats late arrivals at the end. As an event the addition is ordered among the plays and undoable like any substitution, with no new table.

It is the only substitution a name-only side has. Trigger `substitutions_name_only_guard` refuses any other `sub_type` for a `name_only` team, and `add_slot` for a rostered one (`22023`, every writer, so `substitute` refuses a name-only side). This follows the spec's "No opponent substitutions or re-entry. Naming a slot just swaps in a player.", and it keeps a slot's holder equal to its starting row or its `add_slot`, which is what `name_lineup_slot` rewrites.

**Trade-off:** Like any substitution it can be undone only while it is the latest live event. A name-only side cannot record a pinch hitter or a relief pitcher; the scorer names the slot instead, which re-credits the whole game's at-bats in that slot.

### D-95 · Quick picks are only light players who played for the team
*2026-11-04 · Active.*

**Decision:** `public.light_roster` lists a light player only when he holds a slot of the team in at least one live game (a lineup slot, a substitution, a pitching appearance or a plate appearance), not merely because he has a roster entry. Its jersey is the most recently changed **non-null** jersey of his entries on the team. A pick with no jersey copies that jersey onto his new season's entry (`name_lineup_slot`).

**Why:** A rename (often a typo fix) leaves the replaced player with a roster entry but no game. Listing him would grow the quick picks with names nobody uses. A player carried into a new season without retyping his jersey should keep it.

**Trade-off:** A light player an owner adds to the team by hand, who has never played, is not a quick pick until he has been named once by typing. His roster entries are kept, so nothing is lost.

### D-96 · Player-level views leave placeholders out; team-level views keep them
*2026-11-04 · Active.*

**Decision:** The placeholder players that stand in for anonymous name-only batters and pitchers (`players.placeholder_team_id` set) are filtered out of every player-level view: the batting and pitching game logs (so the season and career views), `v_season_fielding` and `v_pitcher_eligibility`. The team-level views (`v_game_totals`, `v_linescore`, `v_standings`, `v_team_season_stats`) keep their at-bats and pitching, because they read the unfiltered `v_batting_stats` and `v_pitching_stats`. A name-only team therefore has a standings row and team totals but no individual lines, until a slot is named; a named light player is a real player everywhere.

**Why:** "Batter 3" is not a person, so a leaderboard of placeholders would be noise, and the team's runs, hits and ERA must still add up to the scoreboard.

**Trade-off:** The filter is a join on `players` in four views. A team's player lines no longer sum to its team totals when slots are anonymous; that is intended.

### D-97 · The placeholder columns and a team's kind are guarded, not just checked
*2026-11-04 · Active.*

**Decision:** `players_placeholder_guard` refuses (`42501`) any change by a signed-in client to `players.light`, `placeholder_team_id` or `placeholder_slot`, any client insert that sets them, and setting `deleted_at` on a placeholder. `teams_kind_guard` refuses (`55000`) turning a `rostered` team into `name_only` once it has a roster entry or a game; `name_only` to `rostered` stays allowed (D-105 later refuses any kind change under a live game). Both follow the "guards bind signed-in clients, not admin tooling" convention (`auth.uid()` set and `current_user = 'authenticated'`), so the definer functions that write these columns (`name_lineup_slot`, `private.placeholder_player`), the seed and the service role pass.

**Why:** Owners can update `players` and `teams` directly. Without the guard an owner could turn a real player into a placeholder (hiding his stats), or turn a team with a history into a name-only team (whose rosters the views would then treat as placeholders).

**Trade-off:** An owner cannot repair a mistaken `name_only` team that has games by flipping it; the way back is name_only to rostered only, and that is not offered in v2 (D-105).

### D-98 · The app exposes `myTeamId` raw and resolves it against live teams at the point of use
*2026-11-04 · Active.*

**Decision:** `my_memberships` reports a member's default team (`league_memberships.my_team_id`) and the app keeps it as stored: `LeagueMembership.myTeamId` and `Permissions.myTeamId` are the raw id. A screen that applies it (Task 11) passes it through `resolveMyTeamId(myTeamId, liveTeams)` (`src/lib/memberships.ts`), which returns null when the id is not one of the league's live teams.

**Why:** The foreign key only clears `my_team_id` when a team is hard deleted, and teams are soft deleted, so an id can name a deleted team. `computePermissions` has no team list (the teams are a separate query), so it cannot tell. Resolving where the teams are known keeps the permission mirror pure and puts the check next to the data it needs.

**Trade-off:** Every place that uses the default team must remember to resolve it. The helper is the one way to do it, and it is unit tested.

### D-99 · A super admin with no membership row has a null role and owner rights
*2026-11-04 · Active.*

**Decision:** `my_memberships` lists every live league for a super admin, with a null `role` where they hold no membership. The app keeps that null (`LeagueMembership.role: LeagueRole | null`) and `computePermissions(league, isSuperAdmin)` treats a super admin as an owner of the league it is given: `role: 'owner'`, every owner right, the whole invite ladder, and `canDeleteLeague`. `isOriginalOwner` still comes from the membership (a super admin who created a league is its original owner; a bare one is not). With no league (`null`) nothing is allowed, even for a super admin.

**Why:** It mirrors `private.is_league_owner`, which counts a super admin in every league that exists, and `leagues_soft_delete_guard`, which lets a super admin delete or restore. Reading the null role as "not a member" would hide controls the database allows.

**Trade-off:** `Permissions.role` is `owner` for a super admin who is not in the league, so a screen that wants to show the person's own role must use the membership (`leagueRoleLabel` and `membershipRoleSummary` do: "Super admin").

### D-100 · Home shows only the default team; there is no team chip row, no organization screens
*2026-11-04 · Active.*

**Decision:** With teams no longer a membership scope, the Home tab's "My team" section shows the single team a member picked under Settings, "My team" (`myTeamId` resolved with `resolveMyTeamId`, D-98), and nothing for a member with no default team. The multi-team chip row is gone from the screen. Onboarding offers "Create a league" or "Join with a code", and Settings offers "Create a league" and "Join another league" to someone who already has a league (a user may own any number of leagues). The organization screens, the empty-organization state, the transfer screen and the team "viewers can invite viewers" switch are deleted.

**Why:** A member now has at most one default team per league, so a chip row has nothing to switch between, and every removed screen edited a concept (organizations, team roles, transfers, team invites) that the database dropped in `20261104000100` and `20261104000200`. A user with no league always lands on onboarding, so the empty-organization state cannot occur.

**Trade-off:** Someone who wants to follow several teams must change their default team in Settings. The per-device stored pick (`loadTeamPick`, `saveTeamPick`) went with the chip row (D-104).

### D-101 · A side of an ad-hoc game is an existing team or a typed name; the Batters stepper is the whole lineup of a name-only side
*2026-11-04 · Active.*

**Decision:** The new-game flow lets a scorer or owner pick, for each side, any league team (name-only ones marked) or type a name. A typed name that equals a team's name (trimmed, case-insensitive) selects that team in the UI before anything is sent; otherwise the database makes a name-only team (`create_adhoc_game`). A name-only side (typed, or an existing `name_only` team) has no lineup builder: one "Batters" stepper (1 to 30, default 9) is sent to `prepare_name_only_lineup`. A rostered side keeps the lineup builder and `save_lineup`; "Add player" is shown only to owners. The app creates the game, fills the lineups and starts it with RPCs (replacing the old direct inserts into `games` and `lineup_slots`), and the schedule form (owners; no scoring-team picker any more, the trigger fills `scorer_team_id`, D-91) accepts a name-only opponent and a "New name-only team" button that inserts a `kind = 'name_only'` team directly.

**Why:** A scorer cannot insert games or players under RLS, so `create_adhoc_game` is the only route for them, and it is also the only place a typed name becomes a team. Doing the name match in the UI too stops "tigers" from silently becoming a second team in the user's head while the database reuses Tigers. A placeholder lineup has no players to pick, so a count is all the user has to decide.

**Trade-off:** The steps are separate calls, not one transaction. A failure after `create_adhoc_game` is not rolled back: a scorer cannot delete the game (`games_update` is owner only), so a rollback would fail silently while claiming the game was not created, and a retry would add a duplicate. Instead the game is kept, the user sees "The game was set up but couldn't be started." with Retry, and the retry resumes the same game id from the lineup step. If the user abandons it, an owner can cancel the leftover `scheduled` game. `team-pick.ts` holds these name helpers (its old stored-pick code for the Home chip row went in D-104).

### D-102 · `games.scorer_team_id` follows the teams, in the database
*2026-11-04 · Active.*

**Decision:** `20261104000700` makes `games.scorer_team_id` nullable and lets `games_default_scorer_team` fire on an update of `home_team_id` or `away_team_id` too: a scorer team that is no longer in the pair becomes the new home team. The app stopped writing the column (the scoring-team picker is gone, D-91, D-101).

**Why:** The column is ignored but `games_scorer_team_in_game` is still a CHECK. With the trigger on insert only, an owner changing a scheduled game's teams so the old scorer team left the pair failed with `23514`. Fixing it in the database keeps every client safe, not only this app.

**Trade-off:** A dead column keeps a trigger and a CHECK alive. Dropping it would also need `game-api`/`games-api` and older policies cleaned up; that is left for later.

### D-103 · Naming an opponent is an optional "Name" on the overview, never on the pitch screen
*2026-11-04 · Active.*

**Decision:** A scorer on a name-only side gets a small "Name" text button on each batting-order row and the pitcher line of the game overview, and "Add batter" at the end of the batting team's order list. The button opens a sheet (quick picks, then first name, last name, jersey). The pitch screen has no such control: it only shows the batter's display name. Nothing ever prompts for a name. Viewers see display names only. A collapsed-by-default "<Team> lineup" section per name-only team lists every slot with "Name", so earlier batters can be named later (re-credit, D-92). Hiding the substitution entry points for name-only sides follows from `substitute` refusing them.

**Why:** Opponent naming is a nicety (spec: Light roster); the scoring screens exist to be fast. Placing it on the overview keeps it off the path of a pitch, and a quiet text button costs one row of height.

**Trade-off:** To name the batter now up, the scorer leaves the pitch screen for the overview. The batting rows and the pitcher are always one tap away; any other slot is in the collapsed lineup section, which adds one quiet row per name-only team. Live viewers do not see a rename until their next refresh (D-93).

### D-104 · The stored Home team pick is removed; name-only teams are read-only pages; placeholders are never listed
*2026-11-04 · Active.*

**Decision:** `loadTeamPick` and `saveTeamPick` (AsyncStorage key `home-team:<leagueId>`) are deleted, along with the chip row in `TeamHomeSection`: Home opens to `resolveMyTeamId(myTeamId, teams)` and, with none, shows the league sections as before. `team-pick.ts` keeps only the new-game helpers (`matchTeamByName`, `sideIsNameOnly`, `sideLabel`). The Rosters list marks a `name_only` team with a "Name only" badge. Its team page shows the light roster (`useLightRoster`: players a scorer has named, by `displayPlayerName`) read-only, with no "Add player" or "Add existing player" even for owners; Edit and Coaching staff stay. The player directory (`useLeaguePlayers`), one player (`usePlayer`), search (`useSearchPlayers`) and the stats name lookup all filter `placeholder_team_id is null`, because the app reads the `players` table directly, not the placeholder-aware views. A light player's name in search and stats uses their jersey ("#7", "Jake #12") through `displayPlayerName`.

**Why:** With one default team per member nothing chooses between teams, so the stored pick was dead code. A name-only team has no roster to manage (D-90), so offering to add players to it would lead to writes the model does not support. Placeholders ("Batter 3") are slot stand-ins, not people, and they would otherwise appear in the directory and search.

**Trade-off:** The stats name lookup makes one more paged query (roster entries) when the league has any light player, to find their jerseys. The directory names an unnamed light player by the jersey of their first current entry, not by game.

### D-105 · Final review: name-only lineups hold only their own players; no name-only to rostered upgrade in v2
*2026-11-04 · Active.*

**Decision:** (1) A name-only side's lineup holds only that team's placeholders and its light players with a roster entry in the game's season. `lineup_slots_name_only_guard` (signed-in clients, `22023`) refuses direct writes of anyone else, and `start_game` and `games_start_guard` check name-only sides' players with `private.lineup_slot_problem` (same `55000` codes as a rostered side), so a smuggled player cannot start. (2) The spec's "upgrade a name-only team to rostered" is deferred: v2 has no screen or RPC for it. `teams_kind_guard` now refuses any kind change while the team has a scheduled, in-progress or suspended game (`55000`). (3) `redeem_invite` treats an invite with no creator as one that cannot grant (`22023`). (4) `players_placeholder_guard` also pins a placeholder's first and last name (`42501`). (5) The new-game flow picks `prepare_name_only_lineup` or `save_lineup` from the kind of each team as stored on the created game, not from the cached team list; a typed name that turns out to be a rostered team gets the plain "pick its lineup" error with no Retry.

**Why:** Scorers may insert lineup rows while a game is scheduled, and the name-only checks skipped those sides entirely, so a league player could be put in an opponent's slot and then score under a false name. A kind flip under a game would leave placeholders in a rostered lineup. A typed name resolves in the database, which is the only authority on what the team is.

**Trade-off:** A mistaken name-only team can only be fixed by an owner once its games are finished or cancelled. The "wrong kind" error leaves the just-created scheduled game behind; an owner can cancel it.

### D-106 · Lineup slots auto-advance once a player and position are set; editing a filled slot never moves you
*2026-11-05 · Active.*

**Decision:** In `LineupBuilder`, when the open slot was incomplete (missing a player or position) as it was opened and becomes complete, the builder collapses it and opens the first incomplete slot after it, wrapping round, or closes every slot when none is left. A slot that was already complete when opened (reopened via its header) never advances, and deselecting a player never advances.

**Why:** Filling a nine-slot order took a Done tap and an Edit tap per slot. A usual position is suggested when a player is picked, so most slots now take one tap. Tracking whether the slot was filled on opening keeps a correction (changing a position) from jumping the scorer away.

**Trade-off:** A player with no usual position still needs a position tap before the builder moves on, and a user who wants to review a just-filled slot must reopen it.

### D-107 · Appearance is a per-device setting in Settings, not per account
*2026-11-05 · Active.*

**Decision:** Settings has an Appearance control (Match device, Standard, Dark, High contrast) for every member. The choice is stored in AsyncStorage under `appearance` and read once by `AppThemeProvider`. An explicit choice overrides system detection; "Match device" keeps the earlier rule (system dark first, then system high contrast, else Standard). An unknown stored value counts as "Match device".

**Why:** Screen brightness and contrast needs depend on the device and the light around it (a dugout in the sun), so someone may want Dark on a phone and Standard on a tablet.

**Trade-off:** The choice does not follow a user to a new device or to the web, and there is a brief flash of the system theme at launch before the stored choice loads.

### D-108 · Filters live in a component-level slide-up sheet, not a route
*2026-11-05 · Active.*

**Decision:** The Games list and the Stats screens (standings, pitcher availability, a team's stats) keep their team and season filters in a `FilterSheet` (`src/components/FilterSheet.tsx`): a "Filters" button, or "Filters · N" with N filters on, that opens a slide-up `Modal` (built on `Sheet`: rounded top corners, grabber) holding the chips and a Done button. Filters apply as they change. A filter counts when set away from "all"; a season picker on the current season counts as off. Search boxes stay on the screen. `FilterSheet` takes any children, so other screens can reuse it.

**Why:** Always-visible chip rows pushed the lists down the screen. The sheet looks like the runner sheet (D-85), but that one is a route-level form sheet; filters belong to a screen's own state, so this is a `Modal` inside the screen instead of a route.

**Trade-off:** Changing a filter takes two taps (open, pick) and the active filters are shown only as a count, not by name.

### D-113 · Scoring screens return to the overview by the game stack's state, not the router's history
*2026-11-05 · Active.*

**Decision:** The pitch and in-play screens go back to the game overview with `useGoToOverview` (`src/lib/nav.ts`). It looks at the game stack: if the overview is below, it pops to it with `dismissTo`; if not, it resets the game stack to the overview alone. The stuck-spinner report (a spinner that never clears on the way back to the overview, web build) was not reproduced. This change and the `isLoading` rule for `LoadingState` behind disabled queries are defensive fixes, not a confirmed cause.

**Why:** The pitch screen used `goBackOr`, which asks the router's `canGoBack()`. That also counts tab history, so with the pitch screen sitting straight on a tab it went back to the tab, out of the game. The in-play screen's `dismissTo` with no overview below put a new overview over a hidden pitch screen. One helper now serves both screens, and the next-batter flow (the pitch screen staying up until the side changes) uses it too.

**Trade-off:** With no overview below, the reset drops the game stack's other screens, and the overview is mounted fresh (cached data, then a refetch). The helper reads react-navigation's state directly, so it depends on the overview's route being named `index`.

### D-109 · After an at-bat the pitch screen stays for the next batter
*2026-11-05 · Active.*

**Decision:** After an at-bat the pitch screen stays for the next batter; side changes and end-of-game prompts return to the overview. `afterPlay(before, after)` (`src/lib/at-bat-flow.ts`) decides: `results` when the game is `final`; `overview` when the inning or half changed or `end_reason` newly appears (a walk-off leaves the game `in_progress` with an `end_reason`, so the scorer decides on the overview; once it is declined and `end_reason` stays set, play stays on the pitch screen); `stay` otherwise. The pitch screen clears its strike-zone mark and error when the batter changes, so an in-play trip does not carry the mark to the next batter. The pitch screen shows its result banner for `RESULT_BANNER_MS`, stays locked while it shows, then clears it on `stay`. The in-play screen pops back to the pitch screen beneath it (replacing itself with pitch when deep linked), and the runner sheet closes to the pitch screen unless the event retired the side. Ending the game from the scoring screens now replaces the route with the game's results (`/game/<id>/results?ended=1`, D-115) instead of the games list.

**Why:** Scoring a lineup is a run of batters on one screen; going back to the overview after every at-bat added two taps and a screen change per batter. The overview is still where the scorer decides at a half-inning break or the end of the game.

**Trade-off:** The overview no longer shows the plate appearance that just ended unless the scorer opens it; the pitch screen's strip and banner carry the score, outs and bases instead.

### D-110 · One in-app month grid serves as the calendar and the date picker; no native picker dependency
*2026-11-05 · Active.*

**Decision:** The schedule form picks the date on `MonthGrid` (`src/components/MonthGrid.tsx`) and the time with hour chips 1 to 12, minute chips 00/15/30/45 (plus an "Other minute" number field) and AM/PM chips. `ScheduleInput.time` stays `HH:MM` on a 24-hour clock; `to12h`/`to24h` (`src/lib/calendar.ts`) convert at the form's edge. A new game opens on today's date in the league's zone with no time picked; an edit of an unscheduled game opens with nothing picked, and an edit (only) has a "Clear date and time" button to leave the game unscheduled. Every game time shown in the app is 12-hour via `timeLabel`. D-37's rule that dates and times are read in the league's zone, not the device's, is unchanged. `MonthGrid` is presentational (shown month, selected day and `marked` days come from the caller) so the season calendar on the Games tab reuses it.

**Why:** A native picker works in the device's zone, differs per platform and has no web build, which is why D-37 chose text fields. Typing `YYYY-MM-DD` and a 24-hour time was the form's weakest point. A grid of our own is the same on every platform, adds no dependency, and can double as the schedule calendar.

**Trade-off:** We maintain a small calendar widget (Sunday-first only, no locale handling, no year jump other than paging by month). Setting a time takes up to three taps, and a minute other than a quarter hour needs the number field.

### D-111 · The Games tab has a List / Calendar switch, and both views start on the member's own team
*2026-11-05 · Active.*

**Decision:** A List / Calendar switch sits at the top of the Games tab (one tap, not a filter, so it stays visible). The calendar (`SeasonCalendar`) is `MonthGrid` with the days that have games marked; pressing a day lists that day's games below as the same `GameRow` the list uses, and a row opens `/game/<id>`. Both views share one season and team state and the one `FilterSheet`. The team filter starts on the member's "My team" (`resolveMyTeamId(myTeamId, useTeams().data)`), in the list as well as the calendar, and counts as one active filter ("Filters · 1"); a member with no usable my team starts on every team, and clearing the chip goes to every team. Days are the league's local dates (`gameDay`): the scheduled time, else the day the game was created, since `games` has no start time column (the same fallback `sortGames` uses). The calendar opens on today's month, the first game day's month when every game is still to come, or the last game day's month when every game is past (`initialCalendarMonth`). Without a usable league zone the calendar says times can't be shown.

**Why:** The calendar is the season at a glance for the team a member follows, and a list that starts on all teams while the calendar starts on one team would be confusing. A member who wants the whole league clears one chip.

**Trade-off:** The list changes for members with a my team: they no longer see every game on opening. A game with no scheduled time shows on its creation day.

### D-112 · Default lineups are per team, not per season, and owners and scorers set them through an RPC
*2026-11-05 · Active.*

**Decision:** A rostered team has at most one default lineup, a row in `team_default_lineups` keyed by team (not season) holding 1 to 30 `{player_id, fielding_position}` slots. Owners and scorers write it only through `save_default_lineup` and `clear_default_lineup` (security definer, `private.is_league_scorer`); clients have no write grant on the table, and any league member can read it. Name-only teams have none (`22023`). Players must be non-placeholder, non-light and on the team's roster (a live entry, any season); positions use the same list as `save_lineup`.

**Why:** A team's usual batting order carries across seasons, so keying by season would make the coach rebuild it each year. An RPC keeps the validation (roster, duplicates, positions) in one place the table's grants cannot bypass.

**Trade-off:** A saved player can later leave the roster; the default is only a prefill, so the app must drop such slots when applying it. The check requires a roster entry in any season, not the current one.

### D-114 · "Use default lineup" fills only what is empty, and a default may be partly filled
*Partly superseded by D-116: a default must now be complete.*
*2026-11-05 · Active.*

**Decision:** "Use default lineup" (new-game lineup and a scheduled game's lineup screen) shows only when the team has a default, and runs only when pressed, never on its own. `applyDefaultLineup` never changes a slot that already has a player. Each empty slot takes the default player at the same batting spot only if that player is on the offered roster (for a scheduled game also not in the other team's lineup) and not already placed anywhere in the draft; otherwise it stays empty. An empty slot with no position takes the default's position either way. A longer default extends the lineup. The default editor saves a partly filled order (at least one player; empty slots and open positions allowed, as `save_default_lineup` permits) instead of requiring the nine-player rules of a game lineup, and the editor reads the current season's roster. Owners and scorers (`canEditDefaultLineup`) see the team page's "Default lineup" card; everyone else does not.

**Why:** A coach often knows only part of the order in advance, and a button that overwrote work already done would lose it. Keeping the position of a skipped player lets the scorer pick a replacement at that spot.

**Trade-off:** The saved default can name someone who has left the roster, so applying it drops those slots silently; the editor shows them empty. Viewers cannot even read the default from the app, though the database lets them.

### D-115 · The results screen drops Back only on the end-of-game path, and "Use default lineup" restarts the builder
*2026-11-05 · Active.*

**Decision:** Ending a game (`useEndGameFlow`, `useLeaveAfterPlay`) replaces to `/game/<id>/results?ended=1`. Only then does `results.tsx` hide Back and turn off the swipe (`<Stack.Screen options>`); the stack's default for `results` is the normal Back. Opened from a finished game's overview (`push`, no param) it goes back to the overview. Separately, pressing "Use default lineup" remounts `LineupBuilder` (a `key` on a use counter in the new-game and scheduled-game lineup screens) with `openFirstUnfilled`: the first incomplete slot is open, or none when all are complete. `LineupBuilder` records whether the open slot was filled when it opened (D-106), so a builder left open on a slot the default then filled would have auto-advanced on the next edit.

**Why:** The end-of-game screen replaced the scoring screens, so Back there had nowhere sensible to go; a finished game's overview is a normal parent, and a results screen with no Back and no gesture was a dead end there. The default fills the draft from outside the builder, which cannot see that the open slot changed.

**Trade-off:** A `?ended=1` URL reopened later still hides Back (Home leaves it). The builder loses any per-slot open state on each use of the default.

### D-116 · Every lineup fills the nine fielding positions once; the database enforces it for defaults only
*2026-11-09 · Superseded in part by D-122: game lineups are now enforced in the database too.*

**Decision:** `validateLineup` requires each of P, C, 1B, 2B, 3B, SS, LF, CF and RF exactly once, listing the missing ones in one message ("Every fielding position needs a player. Missing: C, LF."); DH appears at most once, EH may repeat. It applies to new-game lineups, a scheduled game's lineup and the default lineup (whose Save is disabled until the draft is valid). Name-only sides skip it as before. In the database, `save_default_lineup` enforces the rule (every slot filled, nine positions, no repeats but EH). `save_lineup` and `start_game` are unchanged (`start_game` still needs a P).

**Why:** A scorebook lineup with no catcher or shortstop cannot be scored sensibly. The default lineup is new data written only through one RPC, so it could be tightened cheaply.

**Trade-off:** Game lineups are enforced by the app only: dozens of pgTAP fixtures and the service role write short lineups through `save_lineup` or direct inserts, so tightening those would mean rewriting them all. A client that bypasses the app can still start a game with fewer positions.

### D-117 · The default lineup needs a roster of nine, and its entry point is hidden below that
*2026-11-09 · Active.*

**Decision:** The default-lineup screen shows "Add at least 9 players to this team's roster to set a default lineup." instead of the editor when the team has fewer than `MIN_LINEUP_SLOTS` available (active, live, current-season) players. The team page shows the same text instead of the button, unless a default is already saved (it stays editable).

**Why:** With fewer than nine players the nine positions cannot be filled, so the editor could never be saved.

**Trade-off:** The team page counts the roster of the season it shows, which for staff browsing another season is a loose proxy for the current one.

### D-118 · "Add extra hitter" replaces "Add slot"; removing needs more than nine
*2026-11-09 · Active.*

**Decision:** The lineup builder's buttons read "Add extra hitter" and "Remove last extra hitter"; the remove button shows only with more than nine slots, and a hint says "Extra hitters bat but don't field (DH or EH)." The name-only "Add batter" control on the game overview is a different thing and is unchanged.

**Why:** "Slot" was jargon, and a disabled Remove at nine slots invited taps that did nothing.

**Trade-off:** None beyond the longer labels.

### D-120 · Tapping blank space closes the keyboard through one shared wrapper
*2026-11-09 · Active.*

**Decision:** `DismissKeyboard` (`src/components/DismissKeyboard.tsx`) is a full-size `Pressable` that calls `Keyboard.dismiss()` when a tap reaches it, which on web blurs the focused input. `FormScreen` wraps its scroll view in it, so every form (sign-up, forgot password, new team, new player in both stacks, add to roster) gets the behaviour; the sign-in screen wraps its content directly. Inputs and buttons take their own taps first, and the scroll view keeps `keyboardShouldPersistTaps="handled"`, so a button still fires on the first tap with the keyboard up.

**Why:** Sign-in and the player forms gave no way to put the keyboard away except the device's own control, which hid the buttons below.

**Trade-off:** The wrapper is not an accessibility element (`accessible={false}`), so screen readers skip it.

### D-121 · An ad-hoc game needs at least one rostered team, in the app and in the database
*2026-11-09 · Active.*

**Decision:** The new-game teams step disables Next, with "Pick at least one of your league's teams — a game needs a roster to score.", when neither side is a rostered team (a typed name that matches a rostered team selects it, so it counts). `create_adhoc_game` also refuses (`22023`) a game whose two resolved teams are both `name_only` (migration `20261109000100`). The scheduled-game screen is unchanged (it picks existing teams).

**Why:** A game of two name-only sides has no lineup to build and nothing a scorer can pick from, so it could be created but not scored.

**Trade-off:** A league with no rostered team yet cannot start an ad-hoc game until one is created. Games already created with two name-only sides keep working; `start_game` is not changed.

### D-122 · The database enforces the nine fielding positions on game lineups too
*2026-11-11 · Active. Supersedes the "defaults only" part of D-116.*

**Decision:** `save_lineup` and `start_game` reuse `private.missing_fielding_positions` (migration `20261110000100`). `save_lineup` refuses a non-empty lineup for a rostered team that lacks any of P, C, 1B, 2B, 3B, SS, LF, CF, RF or repeats a position other than EH (`22023`); `[]` still clears. `start_game` refuses a rostered side whose stored lineup lacks any of the nine (`22023`), after the existing pitcher check. Name-only sides (null positions, placeholders) are exempt in both. The app maps the new messages to plain text (`NINE_POSITIONS_MESSAGE`, `START_NINE_POSITIONS_MESSAGE`). The pgTAP fixtures that saved or inserted short lineups were rewritten to full nine-position lineups; none of the checks was weakened.

**Why:** D-116 left game lineups to the app only, so a client that skipped the app (or a direct insert by a scorer) could still start a game with no catcher or shortstop. The cost that justified waiting, rewriting the fixtures, is now paid.

**Trade-off:** Fixtures need nine rostered players per side. Files that write short lineups directly use a `pg_temp.topup()` helper (and, where scoring scripts depend on a four-man batting cycle, a trigger that drops the fillers again after `start_game`), so those fixtures keep the original batting order. A direct insert into `lineup_slots` by the service role or a persona is still unchecked until `start_game`, as before.

### D-123 · Sign-up confirmation links are PKCE links handled like reset links; a link opened on another device confirms but does not sign in
*2026-11-12 · Active.*

**Decision:** The sign-up confirmation email redirects to `/confirm-email` with a one-time `?code=`, handled like a reset link: its own gate value (`'confirmation'`), a spinner screen, a timed exchange and fixed error wording. Unlike a reset, the link's purpose is already served when it arrives (Auth confirms the address first), so a code that cannot be exchanged (another device, spent, expired) ends "Email confirmed, sign in" rather than an error, a signed-in user is never swapped, and there is no handled-link memory. A confirmation link opened during a password reset is ignored. Resend is offered from the "Check your email" view and from sign-in on `email_not_confirmed`.

**Why:** PKCE ties the code to the device that signed up, and people often open the email on a phone after signing up on a laptop. Treating that as success matches what happened server-side, and reusing the reset machinery keeps one set of safety rules.

**Trade-off:** On another device the user must sign in by hand. Without a handled-link memory a replayed link can only ever report "confirmed". A link tapped mid-reset does nothing until tapped again.

## Web pilot hosting

### D-124 · Supabase Free with a keep-alive, not Pro, a self-hosted VPS or another host
*2026-11-12 · Active.*

**Decision:** Production runs on a Supabase **Free** project in a US region, kept awake by a small scheduled Worker (D-128). The alternatives considered were Supabase Pro, a self-hosted Supabase on a VPS, and other backend hosts.

**Why:** The pilot is 10 to 50 people and the budget is $10 a month or less. Free costs nothing and is the same Postgres, Auth and Realtime the app already runs on locally, so nothing in the app changes. A VPS would make the product owner the operator of Postgres, backups, upgrades and TLS; other hosts would mean porting the schema, row-level security and Realtime.

**Trade-off:** Free has no point-in-time recovery, a small database, and pauses an idle project, which the keep-alive only works around. If it stops working, the fallback is Pro (roughly $25 a month).

### D-125 · Cloudflare, not Vercel
*2026-11-12 · Active.*

**Decision:** The web app is hosted on Cloudflare (a Worker with static assets, the registrar and DNS for the domain, and the keep-alive cron).

**Why:** Vercel's Hobby plan forbids commercial use, and this app is meant to become a business. Cloudflare's free tier allows it and gives hosting, DNS, the registrar and cron in one account.

**Trade-off:** Wrangler and Cloudflare's dashboard are new tools to learn; the product owner keeps one more account and token.

### D-126 · Workers static assets with a single-page fallback
*2026-11-12 · Active.*

**Decision:** `wrangler.jsonc` serves `./dist` through Workers static assets with `not_found_handling: "single-page-application"` and no Worker script. It is a Worker, not Cloudflare Pages.

**Why:** Cloudflare steers new static sites to Workers. The fallback is needed because the Expo static export has no HTML file for dynamic routes such as `/game/<id>`; without it a refresh or a shared game link would 404.

**Trade-off:** No server-side redirects or headers without adding a Worker script. A real 404 page is never shown; unknown paths render the app's own not-found route.

### D-127 · Deploys are manual, from `main`, after green CI
*2026-11-12 · Active.*

**Decision:** The `Deploy` workflow runs only on `workflow_dispatch`. A `guard` job refuses any ref but `main`, any commit without a successful `CI` run, and any missing secret. Migrations apply before the web build, and runs queue rather than cancel.

**Why:** Production holds real pilot data and the product owner wants to choose when it changes (an anti-goal in the spec is a deploy because a branch was merged). Migrating first means a failed migration stops the deploy before the new app code is published.

**Trade-off:** A merge to `main` does nothing by itself; someone must press the button. A migration that succeeds followed by a failed web build leaves the new schema with the old app, so migrations must stay backwards compatible with the previous app version.

### D-128 · The keep-alive runs on a Cloudflare cron, not GitHub Actions
*2026-11-12 · Active.*

**Decision:** `workers/keep-alive` (`mllb-keep-alive`) has a cron trigger (`0 12 */3 * *`) that makes one anon-key REST request to Supabase. Both the anon key and the URL are Worker secrets (`wrangler secret put`), set by the owner; `wrangler.jsonc` has no `vars`, because a redeploy would overwrite a dashboard value.

**Why:** GitHub disables scheduled workflows after 60 days without repository activity, which is exactly a quiet pilot. A Cloudflare cron has no such rule and costs nothing.

**Trade-off:** It relies on Supabase's current rule for pausing inactive projects, and it is a second thing the owner deploys by hand.

### D-129 · Backups are encrypted, kept 30 days, and stored only as GitHub artifacts
*2026-11-12 · Active.*

**Decision:** The `Backup` workflow runs nightly, dumps the `public`, `auth` and `private` schemas with `pg_dump -Fc`, encrypts the dump with symmetric `gpg` (AES256, passphrase from a secret, passed on stdin so it is not in the process list) and uploads only the `.gpg` file as an artifact with 30-day retention.

**Why:** Free has no backups the owner can download. The dump holds user emails and password hashes, so it must never sit unencrypted. A GitHub artifact needs no extra service or account.

**Trade-off:** The backups live only in GitHub: losing the repository or account loses them too, and a lost passphrase makes them unreadable. Occasional offline copies and a restore drill (the runbook) cover that.

### D-130 · Workflows connect through the session pooler
*2026-11-12 · Active.*

**Decision:** `PROD_DB_URL` is the Supabase **session pooler** connection string, used for both `supabase db push` and `pg_dump`.

**Why:** The direct database host is IPv6-only on the Free plan and GitHub-hosted runners have no IPv6. The session pooler (unlike the transaction pooler) keeps session state, which migrations and `pg_dump` need.

**Trade-off:** The password must be percent-encoded in the URL, and the pooler has its own connection limit.

### D-131 · No seed data in production
*2026-11-12 · Active.*

**Decision:** The deploy applies migrations only. `supabase/seed.sql`, with its `@example.test` accounts and shared test password, is never run against production, and `db push` is never given `--include-seed`.

**Why:** The seed's logins and password are published in the repository. On a public site they would be open accounts.

**Trade-off:** A new production project is empty: the first user signs up, creates the league, and can be made a super admin by SQL.

### D-132 · Restoring loads data only, with no owner
*2026-11-12 · Active.*

**Decision:** `scripts/restore-backup.sh` resets the local database without the seed (so the schema comes from the migrations), then loads the dump with `pg_restore --data-only --disable-triggers --no-owner`, connecting as the local `supabase_admin` role (password `postgres`) because `--disable-triggers` needs a superuser and the local `postgres` role is not one. If `pg_restore` reports errors the script warns on stderr and still prints row counts.

**Why:** The local schema already exists, so only rows are needed. `--no-owner` stops ownership statements for Supabase's production roles failing locally, and `--disable-triggers` lets rows load in any order.

**Trade-off:** It checks that the data restores, not that a production project can be rebuilt from scratch. A few error messages can be harmless; the row counts, compared with production, are the check. The counts include `profiles` and `league_memberships` so a restore where triggers stayed on (the sign-up trigger fills `profiles`, then the `profiles` load fails) shows up as a mismatch.

### D-133 · Deploy and backup secrets live in a `production` Environment limited to `main`
*2026-11-12 · Active.*

**Decision:** The five deploy secrets and `BACKUP_PASSPHRASE` are GitHub **Environment** secrets of an Environment named `production` whose deployment branches are restricted to `main`. The `guard`, `migrate` and `web` jobs of `deploy.yml` and the `backup` job of `backup.yml` declare `environment: production`.

**Why:** `workflow_dispatch` runs the `deploy.yml` of whichever branch it is started on, and repository-level secrets are readable by any workflow, so a branch could edit out the guard or print the secrets. An Environment's branch rule is enforced by GitHub before a job starts and cannot be edited out by the branch. The scheduled backup runs on the default branch, which the rule allows.

**Trade-off:** Setup has one more step, and a workflow that needs a secret on another branch cannot get it. Anyone who can push to `main` can still reach the secrets, so `main` should stay protected.

### D-134 · The tap-away keyboard dismiss ignores presses that land on a text field
*2026-11-13 · Active.*

**Decision:** `DismissKeyboard` (`src/components/DismissKeyboard.tsx`) calls `Keyboard.dismiss()` only when the press target is not an `INPUT`, `TEXTAREA`, `SELECT` or contenteditable element.

**Why:** On web, a click inside a field bubbles to the wrapping `Pressable`. Its `onPress` ran `Keyboard.dismiss()`, which blurred the field about 12 ms after it took focus, so no form on the hosted site could be typed into. Found on the first hosted smoke test; local native runs never showed it.

**Trade-off:** It relies on the web press event carrying the DOM element as `target`. On native `target` is not a DOM element, so the check does nothing and taps dismiss as before.

## Sign-in options

### D-135 · Google and GitHub sign-in through Supabase Auth, web only, returning to the sign-in screen
*2026-11-17 · Active.*

**Decision:** The sign-in and sign-up screens offer "Continue with Google" and "Continue with GitHub" (`OAuthButtons`), on web only. `signInWithProvider` calls `supabase.auth.signInWithOAuth` with `redirectTo` set to the app's `/sign-in` URL. The browser goes to the provider, and Auth redirects back to `/sign-in` with a one-time PKCE `?code=` (or an error), which `handleOAuthLink` (`src/lib/oauth-links.ts`) exchanges with the same rules as a confirmation link: never replace a signed-in user, fail closed on an unreadable session, time-limited exchange, fixed failure wording. The first provider sign-in creates the account; `handle_new_user` (migration `20261117000100`) names the profile from `full_name`, `name` or `user_name` when no form `display_name` exists. Only the basic email and profile scopes are requested.

- **Account linking** is Supabase's default: an OAuth sign-in joins an existing account only when both email addresses are verified. Otherwise a second account is created, accepted for the pilot.
- **Native apps** get no buttons. They would need `expo-web-browser`, a deep-link return and, on iOS, Sign in with Apple (App Store rule 4.8 whenever Google is offered). Deferred until native ships.

**Why:** Fewer passwords to remember lowers sign-up friction for coaches and parents. Returning to `/sign-in` reuses the signed-out gate, so there is no new route or gate value. Reusing the PKCE link machinery keeps one set of safety rules.

**Trade-off:** Possible duplicate accounts when a GitHub email is unverified. Each provider needs its own OAuth app and secret per Supabase project, and the `/sign-in` URL on every redirect allow-list. A user who cancels at the provider sees the generic failure line, not the reason.

## Usability pass (2026-11-18)

### D-136 · Confirmations on web are an in-app dialog, not the browser's confirm
*2026-11-18 · Active.*

**Decision:** `confirmAction` and `confirmDestructive` (`src/lib/confirm.ts`) hand their request on web to `ConfirmHost` (`src/components/ConfirmHost.tsx`), a modal mounted once at the root: title, message, Cancel and the confirm button (a destructive one is outlined in the error colour). The scrim and Escape cancel. Native keeps the system alert. If no host is mounted (a screen rendered alone), web falls back to `window.confirm`.

**Why:** The browser's confirm looked foreign ("End game?" in a grey system box), could be suppressed by the browser and cannot be styled. One registered host keeps every caller unchanged.

**Trade-off:** The confirm module now holds one module-level host; the last one registered wins. Tests that mock `@/lib/confirm` are unaffected.

### D-137 · Settings choices with more than two options are dropdowns
*2026-11-18 · Active.*

**Decision:** `SelectField` (`src/components/ui.tsx`) shows the current choice in a field; pressing it opens a sheet of options (radio rows, a check on the selected one). Same contract as `ChipGroup`, and options are announced the same way ("Role Viewer", or the formatted text). Used on the settings screens: Appearance, My team, Time zone (and `TimezoneField` in the league forms), the invite Role and Expires in, and member roles. Position, Bats, Throws and the season and team filters stay chips.

**Why:** Long chip rows (time zones, a league's teams) wrapped into several lines and pushed the form down. The user scoped the rule to settings.

**Trade-off:** One more tap to see the options. Picking the current value still calls `onChange`, as a chip did. Tests open a dropdown with `choose` / `openSelect` (`src/test/select-field.ts`).

### D-138 · Team colours: palette, spectrum and hex, on both the new and the edit team forms
*2026-11-18 · Active.*

**Decision:** `ColorField` (`src/components/ColorField.tsx`, moved out of the edit screen) has the palette swatches, a "Custom colour" spectrum (a saturation and brightness square plus a hue bar, drawn with `react-native-svg` gradients and driven by responder events) and the hex field, all editing one `#RRGGBB` value. The New team form (`NewTeamForm`) now takes the abbreviation and both colours too, validated by `validateTeamInput` inside `useCreateTeam`. HSV maths is in `src/lib/color.ts`.

**Why:** Teams were created colourless and had to be edited straight after. The palette cannot match every club's colours, and typing hex is not something most parents know.

**Trade-off:** A hand-built picker (no gesture library): drag tracking uses the responder system and claims the gesture from the scroll view while dragging. The spectrum is hidden behind a button so the form stays short.

### D-139 · Create a team from where it is needed
*2026-11-18 · Active.*

**Decision:** Owners get a "Create a team" action wherever a missing team blocks them: Home ("No teams yet"), the Schedule a game screen (fewer than two teams), and the new-game team picker (no side with a roster, or no rostered team in the league). The picker's route is `/new-game/new-team?side=` (it picks the new team for that side) and the schedule screen's `/games/new-team`, both modals in their own stack hosting the shared `NewTeamForm`. `/rosters/new-team` now opens the new team's roster after saving, so players can be added next. Scorers see a line asking an owner instead.

**Why:** A new league had no way forward from the game screens except leaving for the Rosters tab and finding the way back.

**Trade-off:** Three routes host the same form. Ad hoc lineups for the new (empty) team then rely on the existing "Add player" in the lineup step.

### D-140 · "Save and add another" on the New player form
*2026-11-18 · Active.*

**Decision:** Under the New player form, "Save and add another" saves the player, empties every field, refocuses First name and confirms "Added <name>. Enter the next player." The header Save still saves and closes. A half-saved player (created, not rostered) locks the form as before.

**Why:** Rosters are entered one player after another; reopening the form for each was the slowest part of setting up a team.

### D-141 · The in-play screen starts with where the ball went
*2026-11-18 · Active.*

**Decision:** The "Where did it go" field card (with the ball-type chip and Skip location) is the first thing on the in-play screen, above the Hits and Outs and other groups.

**Why:** The scorer sees where the ball goes before deciding what to record, and the field is the screen's largest target. Order only; nothing else changed.

### D-142 · Pitcher availability lists every rostered player; members keep a private watchlist
*2026-11-18 · Active.*

**Decision:** With no filter, the pitcher board lists every active rostered player, no longer only those who have pitched or are rostered as P (`pitcherBoard(rows, { teamId, watched, watchlistOnly })`). Each row has a star that adds the player to the member's watchlist, table `pitcher_watchlist` (`20261118000100`): `(user_id, league_id, player_id)`, each member reads, adds and removes only their own rows in leagues they belong to, for that league's players. Starred players come first in both groups, and the filter sheet has "Watchlist only". Any member, a viewer included, can keep one. The star updates at once and is put back if the server refuses.

**Why:** Youth teams pitch whoever is rested, and few players are rostered as P, so the default list hid most of the people a coach was looking for. A watchlist lets a coach narrow to their usual arms without depending on positions.

**Trade-off:** The default list is long in a big league; the team filter and the watchlist are the way to narrow it. Saved per user on the server (not per device), so it follows them, at the cost of a table.

### D-143 · Email invites through a Supabase Edge Function, join links and QR codes
*2026-11-18 · Active.*

**Decision:** Invites gain two ways in besides typing a code.
- **Join links.** `<web app>/join?code=CODE` (`src/app/join.tsx`) is open signed in or not, outside the route gate. It previews the invite (`invite_preview`, callable by anon: league name and role for an open invite, nothing for any other code, never the address). Signed out, it keeps the code on the device (`src/lib/pending-invite.ts`) while the person creates an account or signs in (email, Google or GitHub); once signed in, `PendingInviteRedirect` at the root brings them back and one tap joins (`useJoinLeague`, shared with the code form). The link always points at the web app (`EXPO_PUBLIC_WEB_URL`, else the page's origin).
- **QR codes.** A new code invite shows a QR code of its join link with Copy link, Copy and Share; each open code invite in the list has "Show QR code". Drawn with `qrcode` (matrix) and `react-native-svg`, black on white in every theme.
- **Email.** "Invite by email" takes up to 20 addresses and a role. The app calls the Edge Function `send-invite-emails` (`supabase/functions/send-invite-emails/`) with the caller's session; it runs `create_email_invites` **as the caller**, so the ladder and the 20-open-invite cap apply unchanged, then sends each address its link through Resend's API. An invite whose email could not be sent is revoked. Each email invite is single use and bound to its address (`invites.email`, `20261118000200`): `redeem_invite` refuses it (`22023` "this invite is for a different email address") unless the caller's confirmed email matches.

**Why (the alternatives):** Supabase Auth's `inviteUserByEmail` was rejected: it creates the account before the person agrees, needs the service-role key and does not grant a league role. A route on the Cloudflare Worker would have needed the service-role key and its own permission checks. Sending from the browser would expose the Resend key. The Edge Function keeps the key server-side, adds no new service or cost (free tier, the Resend account already used for auth mail) and leaves every permission decision in SQL. Binding to the address (the user's choice) makes a forwarded email useless to anyone else.

**Trade-off:** A new deploy step and three function secrets (`RESEND_API_KEY`, `INVITE_FROM_EMAIL`, `APP_WEB_URL`), plus `SUPABASE_ACCESS_TOKEN` and `PROD_PROJECT_REF` for the workflow; until they are set the deploy warns and email invites answer "not set up yet". `invite_preview` lets anyone holding a live code learn the league's name. An emailed invite is not shown as a QR code (it only works for its address). Native builds have no join-link handling yet (D-135), so a QR scanned on a phone opens the web app.

### D-144 · Home lists each game once
*2026-11-19 · Active.*

**Decision:** When Home shows a member's own team at the top (D-72, D-100) and the league sections below it (owners, or anyone with no team), the league sections ("Live now", "Today", "Coming up", "Recent results") leave out every game the team section already lists (`teamHomeGameIds`). Other teams' games still show there. "Needs attention" is untouched: the team section never lists those games. "No games this week" shows only when neither half has a game.

**Why (the alternatives):** Dropping the league's "Live now" and "Recent results" for owners with a team would hide other teams' games from the people who run the league. Hiding the team's own sections would lose the record and leaders around them. Removing duplicates keeps both halves and keeps the copy at the top, as asked.

**Trade-off:** A team's live game appears only under the team, so the league's "Live now" can be absent while a game is on.

### D-145 · Scanning an invite QR code fills the code; it does not join
*2026-11-19 · Active.*

**Decision:** The join form (Settings → Account → Join another league, and onboarding's join) has "Scan QR code". It opens the camera (`expo-camera`, `CameraView` with `barcodeTypes: ['qr']`, web and native) in a sheet and asks for the camera only then. A scanned join link (`…/join?code=`, from any host) or a bare code fills the Invite code field and says so; the person still taps Join league. Anything else ("That QR code isn't an MLLB invite") keeps the camera open. A blocked camera says how to allow it or type the code (`inviteCodeFromScan`, `QrScanner`).

**Why (the alternatives):** Joining on scan would act on whatever a camera happens to see. Opening the scanned URL would leave the app for a web page on native builds, which have no join-link handling yet (D-135). Accepting any host lets a QR code from another deployment of the app work too; the code is what matters and `redeem_invite` checks it.

**Trade-off:** A new native dependency (`expo-camera`, config plugin with the iOS camera text). On the web the browser asks for the camera and needs HTTPS (the production site is).

### D-146 · One watchlist, starred anywhere
*2026-11-19 · Active.*

**Decision:** The watchlist of D-142 is now the member's watchlist of players, not only of pitchers: a player's stats page has the same star (`WatchStar`), and the Stats tab opens with "Your watchlist", each starred player with this season's line (AVG, HR, RBI; IP, ERA, K), tapping through to their page. Same table (`pitcher_watchlist`, kept by name), same hooks, private to the member.

**Why (the alternatives):** A second favourites list would make people star the same player twice and wonder which list a star belongs to. Renaming the table would churn a migration and the generated types for a name only.

**Trade-off:** The table's name now undersells it.

### D-147 · A player's game, play by play
*2026-11-19 · Active.*

**Decision:** A row of a player's game log opens `/stats/player-game/[playerId]/[gameId]` (the box score is one tap further, "Box score"). It shows their batting, pitching and fielding lines for that game, then their at-bats (with RBI and the pitcher), base running past first (steals, advances, runs, outs on the bases), plays in the field (each credit and its play) and batters faced (plus wild pitches and balks), and, for a pitcher, that game's pitch locations. Built client side (`fetchPlayerGame`, `buildPlayerGame`) from the game's live play-by-play feed plus the player's `plate_appearances`, `runner_advances`, `fielding_credits` and game log rows; a row whose event is not in the live feed (undone) is dropped. Runs scored are counted from runner rows, since no stats view carries R for batters.

**Why (the alternatives):** A new view or RPC would duplicate what `v_play_by_play` already describes and need its own tests for undo; every row read here is already readable under the same RLS. The box score answers "how did the game go", not "what did this player do".

**Trade-off:** Five small queries per open. A baserunning row's text says what the runner did; it does not name the batter unless the move happened on a plate appearance.

### D-148 · Passed balls on the catcher, more counted columns, and pitch location charts
*2026-11-19 · Active.*

**Decision:** Balks, wild pitches, passed balls, errors and pitch locations were already recorded (`record_runner_event`, `fielding_credits`, `pitches.zone_x`/`zone_y`, each pitch charged by `v_pitch_pitcher`). What was missing was showing them, and a passed ball's catcher.
- **Passed balls.** `passed_balls` (`20261119000100`): one row per `passed_ball` play naming the catcher behind the plate when it was recorded, written by an insert trigger on `plays` through `private.fielder_at(…, 'C')`, so a catcher who comes in mid-game is charged from then on. `v_season_passed_balls` counts them per season over counted games, ignoring undone plays. Passed balls recorded before the migration were charged to each game's catcher at migration time (exact for a game with one catcher).
- **Columns.** A player's page shows every counted column the views carry: batting adds PA, 2B, 3B, BB, K, HBP and CS; pitching adds BF, R, WP, BK and pitches; a new Fielding table has PO, A, E, PB and fielding percentage, by season and career.
- **Pitch locations.** `v_pitch_locations` lists each live marked pitch with its pitcher, batter, result and count. A pitcher's page shows a chart for the season picked under Game log, and a pitcher's game page for that game: strikes filled, balls hollow, balls in play as squares, filterable, with the share in the zone (`pitchChart`, `PitchChart`).

**Why (the alternatives):** Charging passed balls at read time would need the catcher at an event `seq`, which no view can ask `fielder_at` (it answers for now). A `passed_ball` fielding credit would have changed `fielding_credits`' meaning and every view that sums it. Leaving team pages and leaderboards as they are keeps the Stats tab readable; the player page is where the detail belongs.

**Trade-off:** A passed ball on a name-only defence, or with no C in the lineup, is charged to nobody. Pitch type is not recorded (not asked for). Charts include in-progress games, unlike season totals, since a location does not change when a game ends.

### D-149 · Email invites are switched off until the build says so
*2026-11-20 · Active.*

**Decision:** "Invite by email" (D-143) stays on the Invites screen but works only when the build sets `EXPO_PUBLIC_EMAIL_INVITES=on` (`emailInvitesEnabled` in `invite-links.ts`). Without it the card says "Email invites aren't available in this test version yet. Share a code, link or QR code instead." and its address box, role dropdown and Send button are disabled. The Deploy workflow passes the repository variable `EMAIL_INVITES` through.

**Why (the alternatives):** Sending needs a verified email domain and the deployed `send-invite-emails` function; the pilot runs on the Workers address with no domain, so every send failed with "check your connection". Hiding the card would leave people wondering whether email invites exist; asking the function at load time would cost a request on every visit for a fact that changes once.

**Trade-off:** Turning it on is a variable plus a redeploy, not a switch in the app.

### D-150 · Dropdowns open as a menu under the field
*2026-11-20 · Active.*

**Decision:** `SelectField` (D-137) no longer opens a dimmed bottom sheet. It measures the field (`measureInWindow`) and opens a menu right under it, as wide as the field, scrolling past 320 pt, or above it when there is less room below (`menuPlacement`). Tapping outside or Back closes it. It sits in a transparent `Modal`, so it floats over scroll views and the tab bar. A long list opens scrolled to the picked option (`scrollToWhenEmpty` names where to start when nothing is picked). The game menu and other true sheets (`Sheet`) are unchanged.

**Why (the alternatives):** People read the full-screen sheet as the screen going dark and coming back. A native picker differs on each platform and on the web.

**Trade-off:** One extra measure before the menu shows; on a platform where it is unavailable the menu opens at a quarter of the window's height.

### D-151 · A game's time is one dropdown of quarter hours
*2026-11-20 · Active.*

**Decision:** The schedule form's time (D-110) is a single dropdown, "Time", of every quarter hour from 12:00 AM to 11:45 PM (`quarterHourTimes` in `calendar.ts`, labelled by `timeLabel`), opening at 5:00 PM when nothing is picked. An existing game's time off the quarter hour (7:10 PM) stays on offer in its place. The hour, minute and AM/PM chips and the "Other minute" field are gone. Stored as before: 24-hour `HH:MM` in the league's zone.

**Why (the alternatives):** Three chip rows and a number field took a lot of the screen for one value, and the product owner found them hard to use. Youth games start on the quarter hour.

**Trade-off:** A new time off the quarter hour can no longer be typed.

### D-152 · Season dates are picked on a calendar
*2026-11-20 · Active.*

**Decision:** New season's "Starts on" and "Ends on" are `DateField`s: the date as "Sat, Aug 1, 2028" (or "Pick a date"), and a tap opens `MonthGrid` (D-110) right below; picking a day closes it, and "Clear date" empties it (both dates stay optional). "Ends on" opens on the start date's month. The value is still `YYYY-MM-DD` and `validateSeasonInput` is unchanged.

**Why (the alternatives):** Typing `YYYY-MM-DD` was error-prone. The schedule form already uses `MonthGrid`, so the two pickers match.

**Trade-off:** A date years away takes several taps of the month arrows.

### D-153 · The ball type is always on screen, under the field
*2026-11-20 · Active.*

**Decision:** On the ball-in-play screen the ball type (Ground, Line, Fly, Pop up, Bunt) is a row of buttons directly under the field, always shown, instead of a chip on the field's header that opened the row. It is filled in from the result (D-84's defaults) and the scorer can pick it first or change it; a pick made before the result is kept.

**Why (the alternatives):** The collapsed chip was easy to miss, so the default went in unchecked.

**Trade-off:** One more row above the results.

### D-154 · A player's at-bats open to their pitches and where the ball went
*2026-11-20 · Active.*

**Decision:** On a player's game page (D-147) an at-bat with marked pitches or a hit location is a button: tapping it shows the at-bat's marked pitches over the zone, numbered as thrown (strikes filled, balls hollow, the ball in play a square: `AtBatPitchChart`), and, when it was put in play, the field with the landing spot and the ball type (`Field` read-only). `v_pitch_locations` gains `plate_appearance_id` and `pitch_number` (`20261120000100`, appended so other readers are unchanged); hit locations come from `hit_locations` through their play's event, matched to the at-bat's result event.

**Why (the alternatives):** Showing both charts under every at-bat made the page long. A new view would repeat `v_pitch_locations`' undo and pitcher rules.

**Trade-off:** Two more queries per page. Unmarked pitches are not drawn.

### D-155 · Converting a name-only team, with its history
*2026-11-20 · Active.*

**Decision:** An owner can turn a name-only team (D-88) into a rostered one: "Convert to full roster" on its team page opens `team/[id]/convert`. It lists each placeholder its games used (Batter n, Pitcher, with a game count: `name_only_placeholders`) and, for each, "Leave as Batter n", a league player, or a new player by name. `convert_name_only_team` (`20261120000200`, security definer, owners) re-credits every row of every game that names a mapped placeholder (lineup slots, plate appearances as batter and pitcher, pitching appearances, runner rows, fielding credits, substitutions, passed balls, rest overrides, watchlist stars), puts each mapped player on the team's roster in the current season and every non-archived season the team played in, makes the team's light players ordinary players, and sets `kind = 'rostered'`. It refuses a team with a scheduled, in-progress or suspended game (as `teams_kind_guard`, D-105), a player for two batting slots (the pitcher may also bat, D-92), and a player who already played in one of the placeholder's games.

**Why (the alternatives):** D-105 deferred the upgrade; the product owner asked for it with the history moved. A placeholder is shared across a team's games (D-89), so it is mapped once for all of them; mapping per game would need a screen per game. The re-credit runs while the team is still name-only, so `lineup_slots_position_required` accepts its position-less slots; the kind changes last.

**Trade-off:** If "Batter 3" was different people in different games, one mapping credits them all to one player. It cannot be undone. A name-only defence's fielding credits were team-level (D-90) and stay so. Old lineups keep no fielding positions.

### D-156 · Fielders are picked on a drawn diamond
*2026-11-20 · Active.*

**Decision:** `FieldingPicker` ("Fielded by", "Put out by", "Error by" on the Ball in play and runner screens) draws a small field with the nine positions as round buttons where they stand. In a sequence each tap adds that position and its button shows its place in the sequence (6-4-3 numbers SS 1, 2B 2, 1B 3; a position tapped twice shows both numbers). Undo drops the last tap, Clear empties the sequence; "Error by" picks or clears one position. Each button keeps the label "<title> <number> <position>".

**Why (the alternatives):** The product owner asked for the sequence to be picked visually rather than from a list. A drawing scorers recognise makes 6-4-3 a tap on each fielder in order. Tapping on the hit-location field was rejected: that control marks a spot, and the positions would crowd it.

**Trade-off:** The field takes more height than the old row of chips.

### D-157 · Convert to full roster folds assigned placeholders
*2026-11-20 · Active.*

**Decision:** On `team/[id]/convert` a placeholder mapped to a league player folds to one line ("Batter 1 → Bo Fox · 2 games") with Change, which reopens its dropdown. A placeholder left as it is or mapped to a new player stays open (the new player's name is typed there). A line above the list counts "n of m assigned".

**Why (the alternatives):** With ten or more placeholders the full cards made the screen long and hard to scan. Moving assigned rows to a separate list was rejected: rows jumping position while you work is disorienting.

**Trade-off:** A new-player row never folds.

### D-158 · An at-bat shows the count it ended in
*2026-11-20 · Active.*

**Decision:** A player's game page tags each at-bat "Count was b-s": the `balls_before` and `strikes_before` of the at-bat's last live pitch (the pitch put in play, strike three, ball four). `fetchPlayerGame` reads the batter's live pitches in the game (`pitches` with their plate appearance and event, undone pitches left out) into `AtBatDetail.countWas`. An at-bat with no pitches recorded has no count.

**Why (the alternatives):** The product owner asked for it. The count before the last pitch is what scorers mean by "the count was"; the count after it is the result. No new view: `pitches` is readable to league members and already holds the count.

**Trade-off:** One more query when the page opens.

### D-159 · Schedule game shows the matchup head to head
*2026-11-20 · Active.*

**Decision:** The Schedule game form shows away on the left and home on the right with "@" between them, each a dropdown of the league's teams under the team's badge. The last option, "New name-only team…", opens the add-a-team form for that side and picks the new team there.

**Why (the alternatives):** The product owner asked for a head-to-head view and leaned towards dropdowns. Two columns of team buttons were rejected: long names wrap on a phone.

**Trade-off:** You can't see every team at once; the dropdown lists them.

### D-160 · A postponed game offers Reschedule and Cancel only
*2026-11-20 · Active.*

**Decision:** `allowedStatusActions` no longer offers Edit schedule on a postponed game; it shows Reschedule and Cancel game.

**Why (the alternatives):** Reschedule opens the same form and also puts the game back on the schedule, so Edit was a confusing second way in. The product owner kept Cancel game so a postponed game can still be called off directly.

**Trade-off:** Changing a postponed game's venue without rescheduling it is no longer possible; reschedule it with the change.

### D-161 · The at-bat pitch chart has a key
*2026-11-20 · Active.*

**Decision:** Under an at-bat's pitch chart on a player's game page, `AtBatPitchLegend` shows a filled circle for Strike, a hollow circle for Ball and a square for In play, with "Numbered in pitch order · catcher's view". It is read aloud as one line.

**Why (the alternatives):** The product owner asked for a legend; the marks meant nothing without one. The season chart (D-148) already explains its marks in a line of text with counts, so it is unchanged.

**Trade-off:** The key repeats under every opened at-bat.

### D-162 · A separate, local-only demo seed
*2026-11-22 · Active.*

**Decision:** `npm run seed:demo` loads a full demo league (`supabase/seeds/demo.sql`, checked by `demo_check.sql`) on top of the normal seed, after `npx supabase db reset`. It is not in `sql_paths` and CI never runs it. The runner only talks to the local database container. Every game is scored through the public RPCs from deterministic hashes. The owner's login comes from `DEMO_OWNER_EMAIL` in `.env.local`, so no real address is committed.

**Why (the alternatives):** The product owner wanted to demo the app with full-season stats. Growing `seed.sql` would slow every CI run and break the pgTAP tests that rely on its exact shape. Direct inserts or a dump would be fast but skip the guards and triggers, so the stats views could disagree with the plays. A TypeScript script calling the API would be slower still and a second engine to maintain.

**Trade-off:** It takes minutes (about 15 at first, about 5 since D-164), because every pitch goes through `record_pitch`, which rebuilds the whole game state. It must be loaded again after every reset. A few games use a rest override, as a short-handed league would.

### D-163 · The MLLB logo: a cream tile, one artwork for every size
*2026-11-24 · Active.*

**Decision:** The logo (`assets/images/logo.png`, with its wordmark) is the splash image. Its batter-and-arc mark (`logo-mark.png`, cropped) is the app icon, the Android adaptive foreground and the favicon, each on the logo's own cream (#FDFAF1), which is also the splash and Android icon background. In the app, `BrandLogo` shows the mark as a rounded cream tile on the sign-in, create-account and welcome screens, in every theme.

**Why (the alternatives):** The artwork has an opaque cream background. Recolouring it per theme would mean redrawing it; the tile keeps it legible on the dark theme with no extra files. The Expo template's icons, the iOS Icon Composer file and the unused Android background and monochrome images were removed.

**Trade-off:** On dark screens the tile is a bright block. There is no monochrome Android icon, so themed icons fall back to the system's default.

### D-164 · Scoring cost depends on the game, not the league's history
*2026-12-02 · Active.*

**Decision:** (`20261202000100`, issue 8) A game-scoped table's SELECT policy is `exists` on its parent row (game, event or play) instead of `in (select private.member_game_ids())`, which is dropped. `v_linescore` and `v_pitch_pitcher` also join on the game, three indexes cover the lookups per half inning and per game, `_open_pa` looks up each result event, and `member_league_ids` and `is_super_admin` are plpgsql. The demo seed runs `ANALYZE` as it goes, since it is one transaction autovacuum cannot see into.

**Why:**
- With about 85 games, `record_pitch` took about 120 ms for a signed-in scorer: every statement built the set of every game in the caller's leagues, once per table it read, and several scanned whole tables. Both grow with history. It now takes about 20 to 25 ms.
- A lookup per row read costs the same however many games the league has. The old set had to be built from all of them first.

**Why not the alternatives:**
- Running the scoring RPCs as `security definer` would skip row level security and move every check into the functions.
- Computing the line score once per call and building the game state in one pass would cut the remaining time, but means rewriting the scoring functions. It is not done.

**Trade-off:** Season-wide views read many rows, so the per-row lookup makes them slower: with two demo leagues (173 games), `v_season_batting` went from about 180 to 320 ms, `v_standings` 100 to 210 ms, `v_season_fielding` 60 to 140 ms and `v_season_pitching` 1.1 to 1.45 s. Issue 8 also asked for the demo seed in a minute; it takes about 5 (from 17). Most of what is left is `get_game_state`, rebuilt after every call.

### D-165 · Safe to publish: backups in their own private repository, pinned actions
*2026-12-07 · Active. Changes where D-129 stores backups and D-133 keeps their secrets.*

**Decision:** The `Backup` workflow moved to the private [`yung-mitch/mllb-backups`](https://github.com/yung-mitch/mllb-backups) repository, with its own `PROD_DB_URL` and `BACKUP_PASSPHRASE` repository secrets. It fails, before reading the database, unless GitHub says that repository is private. The artifacts stored here were deleted. Every action in the workflows is pinned to a full commit SHA, with its release in a comment.

**Why:**
- This repository is to be made public, and any GitHub user can download a public repository's artifacts. The dump holds accounts and league data, so the passphrase would be its only protection, open to unlimited offline guessing.
- A tag such as `v4` can be moved to other code, which would then run in jobs that hold production secrets.

**Why not the alternatives:**
- A stronger passphrase alone still publishes the encrypted dump.
- Another storage service needs a new account and credentials.

**Trade-off:** The production database URL is now held in two places and must be changed in both. The restore script stays here, away from the workflow that makes its input. Pinned actions get no fixes until the SHA is updated by hand.

## Sources

- `docs/superpowers/specs/`: the design specs (data model, frontend scoring core, platform design) behind the early and tenancy decisions
- The git history of the repository: commit dates for the entries above
- `supabase/migrations/`: the database decisions as executable SQL (for example D-10 to D-15)
- `src/lib/supabase.ts`, `src/lib/league-context.tsx`, `src/lib/query-client.tsx`, `src/lib/recovery-links.ts`, `src/lib/permissions.ts`: the app decisions in code
- `docs/HANDOFF.md`: the current build status and the rulings recorded for each phase
