# Data model

Last verified: 2026-10-26 against f78b2ae

This page explains the MLLB database as it is **now**, after every migration in `supabase/migrations/` has run. Later migrations often redefine objects from earlier ones (for example, Phase 1 removed the `owner_id` column everywhere and recreated the stats views). This page describes the end result, not the history. For the history, see [Migration history](#migration-history).

For who may read and write each table, see the [Permissions](permissions.md) page. For baseball and league terms, see the [Overview and glossary](overview.md).

## Big picture

The database is a Postgres database hosted by Supabase. It has two halves.

**League side (tenancy and people).** A **league** is the tenant: almost every row belongs to exactly one league, directly (`league_id`) or through its parent. A league has rulesets, seasons, teams and players. Players are placed on a team for a season by a **roster entry**. People (rows in `profiles`, one per sign-up) get access by holding a **league membership** (commissioner, league admin or viewer) or a **team membership** (manager, team admin or viewer). They join by redeeming an **invite** code. Each league also has one **league account** row for plan and billing details.

**Game side (the scorebook).** A **game** is scheduled between a home and an away team in a season. Before it starts, each team's starting **lineup** is stored in `lineup_slots`. Once it starts, everything that happens is appended to `game_events`, an append-only log ordered by `seq`. Each event has typed detail rows: a pitch, a play (with its runner advances, fielding credits and hit location), a substitution, the start or end of a plate appearance. Nothing is ever deleted from the log: **undo** sets `game_events.undone_at`, and every count, score and statistic is recomputed from the events that are not undone. Statistics are never stored; they are views over the log.

All game writes go through a small set of database functions (RPCs) such as `record_pitch` and `undo_last`, so that one scoring action is one transaction.

### Tenancy and people

```mermaid
erDiagram
  profiles ||--o{ league_memberships : "holds"
  profiles ||--o{ team_memberships : "holds"
  leagues ||--o{ league_memberships : "has members"
  teams ||--o{ team_memberships : "has members"
  leagues ||--|| league_accounts : "billing row"
  leagues ||--o{ rulesets : "owns"
  leagues ||--o{ seasons : "has"
  leagues ||--o{ teams : "has"
  leagues ||--o{ players : "has"
  leagues ||--o{ invites : "issues"
  teams |o--o{ invites : "team-scoped"
  teams ||--o{ team_staff : "coaches"
  teams ||--o{ roster_entries : "rosters"
  seasons ||--o{ roster_entries : "in season"
  players ||--o{ roster_entries : "placed by"
  leagues ||--o{ games : "schedules"
  seasons ||--o{ games : "contains"
  teams ||--o{ games : "home or away"
```

### Games and the event spine

```mermaid
erDiagram
  games ||--o{ lineup_slots : "starting lineups"
  games ||--o{ half_innings : "innings"
  games ||--o{ game_events : "log"
  half_innings ||--o{ game_events : "happens in"
  game_events ||--o| plate_appearances : "pa_start opens"
  plate_appearances ||--o{ pitches : "pitches"
  game_events ||--o| pitches : "pitch or ball_in_play"
  game_events ||--o| plays : "pa_end carries"
  plate_appearances ||--o{ plays : "resolved by"
  plays ||--o| hit_locations : "landed at"
  plays ||--o{ runner_advances : "runners moved"
  plays ||--o{ fielding_credits : "putouts, assists, errors"
  game_events ||--o| substitutions : "substitution"
  games ||--o{ pitching_appearances : "pitchers"
  game_events ||--o{ pitching_appearances : "entered or exited at"
```

## Conventions

| Convention | What it means and why |
|---|---|
| **UUID primary keys** | Every table's `id` is a `uuid` with default `gen_random_uuid()` (from the `pgcrypto` extension). Clients may mint their own ids (the app does, in `src/lib/ids.ts`), so an insert can be retried without creating a duplicate and an offline device can never collide with another. The membership tables use composite keys instead (`(league_id, user_id)`, `(team_id, user_id)`), and `league_accounts` is keyed by `league_id`. |
| **Soft delete** | Long-lived records carry `deleted_at` instead of being deleted: `leagues`, `rulesets`, `seasons`, `teams`, `players`, `roster_entries`, `games` and `team_staff`. Client roles have no DELETE privilege on any table except `lineup_slots` (pre-game corrections). Memberships are deleted only by the membership RPCs. |
| **Append-only game log** | `game_events` rows can never be deleted (no DELETE, TRUNCATE or MAINTAIN privilege) and a trigger lets only `undone_at` change. Undo is a marker, not a delete. |
| **Text + CHECK, not enums** | Categorical columns (positions, statuses, roles, pitch outcomes, results) are `text` with a `CHECK` constraint, never Postgres `enum` types. Adding a value is a plain migration rather than `ALTER TYPE`. |
| **Positions** | Fielding positions everywhere are one of `P`, `C`, `1B`, `2B`, `3B`, `SS`, `LF`, `CF`, `RF`, `DH` (designated hitter) or `EH` (extra hitter). |
| **Timestamps** | Every table has `created_at` (`timestamptz`, default `now()`). Mutable tables also have `updated_at`, kept current by the `set_updated_at` trigger: `profiles`, `rulesets`, `leagues`, `seasons`, `teams`, `players`, `roster_entries`, `games`, `lineup_slots`, `league_accounts`, `team_staff`. |
| **League tenancy** | `rulesets`, `seasons`, `teams`, `players`, `invites` and `games` carry a required `league_id`. Child rows (roster entries, game events, plays and so on) inherit their league through their parent. Access is decided per league by the row-level security policies (see [Row-level security](#row-level-security)). |
| **No more `owner_id`** | The original single-user design stamped every row with an `owner_id` and only let that user see it. Phase 1 (`20261023000200_role_based_access.sql`) **removed `owner_id` from every table** and replaced it with league and team roles. Audit columns `created_by` exist on `leagues`, `games`, `invites` and `game_events` only. |
| **Same-league integrity** | Composite foreign keys and triggers stop rows from mixing leagues: a game's season and both teams must be in the game's league (composite FKs to `(id, league_id)`); a roster entry's team, season and player must share a league (`roster_entries_same_league` trigger); an invite's team must be in the invite's league (composite FK); every player id in a game's rows must be in the game's league: lineup slots (`lineup_slots_player_same_league`), substitutions (`substitutions_players_same_league`), plate appearances' batter and pitcher (`plate_appearances_players_same_league`), runner advances (`runner_advances_player_same_league`), fielding credits (`fielding_credits_player_same_league`), pitching appearances (`pitching_appearances_player_same_league`) and rest overrides (`pitcher_rest_overrides_player_same_league`), all `23514`. |
| **Trimming** | Every trim in a CHECK or a guard uses the same whitespace set as JavaScript's `String.prototype.trim`, written as one literal (since `20261026000100_phase4_integrity.sql`): space, tab, line feed, vertical tab, form feed, carriage return, no-break space (U+00A0), Ogham space (U+1680), U+2000 to U+200A, line and paragraph separators (U+2028, U+2029), narrow no-break space (U+202F), medium mathematical space (U+205F), ideographic space (U+3000) and the byte order mark (U+FEFF). So the database and the app's `trim()` agree on what is blank: a name of one no-break space is refused, and a no-break space inside a name is kept. Below, "after trimming" means this set. |
| **Same-game integrity** | Composite foreign keys `(…_id, game_id)` pin plate appearances, plays, substitutions and events to one game, so a denormalized `game_id` can never disagree with its event. Triggers make `lineup_slots.team_id`, `substitutions.team_id`, `pitching_appearances.team_id` and the `half_innings` batting/fielding teams be the game's own home and away teams. |
| **Permission guards bypass for admin tooling** | The permission guard triggers (soft delete, billing, games update, no-poach, display name, `seasons_rpc_only_guard`) check only when `auth.uid()` is set, so migrations, the seed script and the service role (no signed-in user) are not blocked by them. The integrity triggers (`*_same_league`, `*_team_in_game`), the append-only guard on `game_events`, `archived_season_guard`, `games_archived_start_guard`, `games_start_guard`, `games_snapshot_ruleset`, `games_update_snapshot_ruleset`, `games_reopen_undo_game_end`, `games_team_change_guard`, `leagues_settings_guard` and `rulesets_rest_rules_guard` apply to everyone, the service role included. |
| **Function hygiene** | The convention for new code: a function pins `search_path = public, pg_temp`; callable RPCs have EXECUTE revoked from `public` and `anon` and granted to `authenticated`; trigger functions have EXECUTE revoked from `public`, `anon` and `authenticated` (firing a trigger does not need it); `service_role` keeps it through Supabase's default privileges, which is harmless because a trigger function cannot be called directly. The four older trigger functions (`set_updated_at`, `game_events_append_only`, `games_default_scorer_team`, `handle_new_user`) were brought into line by `20261025000100_phase3_carryovers.sql`. |

## Tables by area

### Tenancy and people

| Table | Purpose | Key columns | Relationships | Notable rules |
|---|---|---|---|---|
| `profiles` | One row per signed-up user, mirroring `auth.users`. | `id` (= the auth user id), `display_name`, `is_super_admin` | Referenced by memberships, `created_by` columns | Created automatically on sign-up by trigger `on_auth_user_created` (function `handle_new_user`). Clients may update only `display_name` (column grant), and `profiles_display_name_guard` trims it (the [trim set](#conventions)) and requires 1 to 60 characters. `is_super_admin` can only be set by SQL or the service role. |
| `leagues` | The tenant. | `name`, `slug` (unique, optional), `timezone` (default `America/New_York`), `ruleset_id` (the league's current rules), `created_by`, `deleted_at` | Owns rulesets, seasons, teams, players, games, invites; 1:1 `league_accounts` | No client INSERT: leagues are made by `create_league`. `leagues_soft_delete_guard`: only a commissioner (or super admin) may set or clear `deleted_at`. The update policy only lets `ruleset_id` point at one of the league's own rulesets. `leagues_settings_guard` checks `timezone` (exact `pg_timezone_names` name) and `name` (1 to 100 characters after trimming with the [trim set](#conventions); stored trimmed) on every insert and on any update that changes them, both `22023`. |
| `league_accounts` | Plan and billing details, one per league. | `league_id` (PK), `plan` (`free`, `standard`, `premium`), `status` (`active`, `past_due`, `cancelled`), `billing_contact_name`, `billing_email`, `notes` | `leagues` | Created by `create_league`; no client INSERT. `league_accounts_billing_guard`: only a super admin may change `plan` or `status`. There is no payment processor. |
| `league_memberships` | A user's role in a league. | `league_id`, `user_id`, `role` (`commissioner`, `league_admin`, `viewer`) | `leagues`, `profiles` | Primary key `(league_id, user_id)`: one league role per user per league. Written only by the membership RPCs (client INSERT/UPDATE revoked). |
| `team_memberships` | A user's role on a team. | `team_id`, `user_id`, `role` (`manager`, `team_admin`, `viewer`) | `teams`, `profiles` | Primary key `(team_id, user_id)`. A team role alone makes the user a member of the team's league. Written only by the membership RPCs. |
| `invites` | Join codes. | `code` (unique, 8 characters), `league_id`, `team_id` (null for a league invite), `role`, `created_by`, `expires_at` (default 14 days), `max_uses` (default 1), `use_count`, `revoked_at` | `leagues`, `teams` (composite FK so the team is in the league) | `invites_role_matches_scope`: a league invite grants a league role, a team invite a team role. Written only by `create_invite`, `redeem_invite`, `revoke_invite`. Visible only to the creator and to people who could issue the same invite now. |

### Rules and seasons

| Table | Purpose | Key columns | Relationships | Notable rules |
|---|---|---|---|---|
| `rulesets` | A league's game rules. | `name`, `regulation_innings` (1 to 15, default 6), `mercy_rule_enabled`, `mercy_run_differential`, `mercy_after_inning`, `dh_allowed`, `courtesy_runner_allowed`, `continuous_batting_order`, `max_pitches_per_outing`, `pitch_count_rest_rules` (JSON ladder, highest pitch count first, such as `[{"min_pitches":66,"rest_days":4}, {"min_pitches":51,"rest_days":3}, …]`) | `leagues` (many per league; `leagues.ruleset_id` picks the current one) | `league_id` is pinned on update (a ruleset cannot be moved to another league). CHECK `rulesets_mercy_valid`: with the mercy rule on, `mercy_run_differential` at least 1 and `mercy_after_inning` 1 to `regulation_innings` (with it off both may be null; `mercy_after_inning` is then only held above 0 by its column check, and `mercy_run_differential` by the next CHECK). CHECK `rulesets_mercy_run_differential_range`: `mercy_run_differential` null or 1 to 99, mercy on or off. CHECK `rulesets_max_pitches_range`: `max_pitches_per_outing` null (no limit) or 1 to 200. `rulesets_rest_rules_guard` checks the ladder. All `23514`. Edited on the app's Rules screen. A league with no ruleset (`leagues.ruleset_id` null) shows the defaults on the Rules screen, and its games get an empty `{}` snapshot. Since `20261026000400` scoring enforces `max_pitches_per_outing` and the rest ladder, read from each game's frozen `ruleset_snapshot` (D-50, D-51): see `pitching_appearances_rules_guard`, `_ensure_pa` and `v_pitcher_workload`. Regulation innings, the mercy rule and the other options are stored only. |
| `seasons` | A season of a league. | `name`, `starts_on`, `ends_on` (not before `starts_on`), `is_current`, `archived_at` (null unless archived) | `leagues`; contains games and roster entries | At most one `is_current` season per league (partial unique index `seasons_one_current_per_league`); change it with `set_current_season`. A season is never both current and archived (`seasons_current_not_archived`); archive it with `archive_season`. Those two RPCs are the only client path to either flag: `seasons_rpc_only_guard` refuses a signed-in client's direct insert of a current or archived season, and any direct update that changes `is_current` or `archived_at` (`42501`, "… use set_current_season / archive_season"), league staff included. Staff still insert plain seasons and edit names and dates directly. An archived season takes no new games or roster entries (trigger `archived_season_guard`, `55000`), and its games are read-only for play: none can be started (`start_game`, and trigger `games_archived_start_guard` for a plain status update, both `55000`) and none can have its lineups set or cleared (`save_lineup` `55000`; the `lineup_slots` policies, through `private.game_lineup_writable`). Its other rows stay editable: staff can still correct an entry or a game, and postpone, cancel or reschedule a game. A game already under way when its season is archived can still be scored and ended (archiving does not freeze a game in progress; the current season cannot be archived anyway). `league_id` is pinned on update (a season cannot be moved to another league). Non-staff managers may only roster into the current season. |

### Teams, players and rosters

| Table | Purpose | Key columns | Relationships | Notable rules |
|---|---|---|---|---|
| `teams` | A team in a league. | `name`, `short_name`, `abbreviation`, `primary_color`, `secondary_color`, `deleted_at` | `leagues`; memberships, staff, roster entries, games | CHECKs (`23514`, every writer): `teams_name_length` (1 to 60 characters after trimming with the [trim set](#conventions)), `teams_short_name_length` (null or 1 to 8 after trimming), `teams_abbreviation_format` (null or `^[A-Z0-9]{1,4}$`: the app stores it uppercased, so lower case is refused, not folded), and the older colour checks (`#RRGGBB`, either case) and abbreviation length check. The app stores blanks as null, never `''` (which the checks refuse). `teams_soft_delete_guard`: only league staff may delete or restore a team. The update policy pins `league_id`, so a team cannot be moved to another league. Edited by the team's manager or league staff on the app's team edit screen. |
| `team_staff` | Coaching personnel listed on a team. These are names, not user accounts. | `name`, `title`, `email`, `phone`, `deleted_at` | `teams` | Added, edited and soft deleted by the team's manager or league staff on the app's coaching staff screen. CHECKs (`23514`): `team_staff_name_length` (1 to 80 after trimming with the [trim set](#conventions)), `team_staff_title_length` (null or 1 to 60 after trimming), `team_staff_email_format` (null, or at most 254 characters with no spaces, one `@` and a dot in the domain), `team_staff_phone_format` (null, or 1 to 30 of digits, spaces and `+ ( ) . -` with at least one digit). |
| `players` | A player in a league, independent of team and season: the league's player directory. | `first_name`, `last_name`, `birthdate`, `bats` (`L`, `R`, `S`), `throws` (`L`, `R`), `deleted_at` | `leagues`; roster entries, lineups and every game table | CHECKs (`23514`, every writer): `players_first_name_length` and `players_last_name_length` (1 to 40 characters after trimming with the [trim set](#conventions)), and the older bats and throws checks. `players_soft_delete_guard`: only league staff may delete or restore a player. `league_id` is pinned on update. Edited on the app's player page by league staff, or by the manager of a team the player is active on this season. |
| `roster_entries` | Puts a player on a team for a season. | `team_id`, `season_id`, `player_id`, `jersey_number` (text, because `"00"` and `"0"` differ), `primary_position`, `active`, `deleted_at` | `teams`, `seasons`, `players` | CHECKs (`23514`, every writer): `roster_entries_jersey_number_format` (null or 1 to 3 digits, `^[0-9]{1,3}$`; the app stores a blank as null, so `''` and a number with spaces are refused) and `roster_entries_primary_position_check` (null or one of P, C, 1B, 2B, 3B, SS, LF, CF, RF, DH, EH: the app's `POSITIONS`). At most one live entry per (team, season, player) (`roster_entries_unique_active`). `roster_entries_same_league`: team, season and player must share a league. `roster_entries_no_poach`: a manager who is not league staff may change rosters only in the current season, and may not roster a player who is active on another team that season. `archived_season_guard`: no entry may be added to, or moved into, an archived season. League staff move a player between teams with `transfer_player`. |

### Games and lineups

| Table | Purpose | Key columns | Relationships | Notable rules |
|---|---|---|---|---|
| `games` | One scheduled or played game. | `league_id`, `season_id` (required), `home_team_id`, `away_team_id`, `scorer_team_id`, `scheduled_at`, `venue`, `status` (`scheduled`, `in_progress`, `final`, `suspended`, `forfeited`, `postponed`, `cancelled`), `forfeit_winner_team_id`, `ruleset_snapshot` (JSON copy of the rules, taken at creation and again when the game starts; default `{}`), `state_version` (bigint, default 0: goes up by one on every event written or undone), `created_by`, `deleted_at` | Season and both teams via composite FKs to the same league; parent of every game table | Home and away must differ. `scorer_team_id` must be the home or away team; trigger `games_default_scorer_team` fills it with the home team when not given. `forfeit_winner_team_id` is set exactly when the status is `forfeited` (`games_forfeit_winner_iff_forfeited`) and must be the home or away team (`games_forfeit_winner_in_game`). Trigger `games_snapshot_ruleset` fills an empty or missing `ruleset_snapshot` from the league's current ruleset on insert, and `games_update_snapshot_ruleset` takes it again from the league's current ruleset when the game starts (`scheduled` to `in_progress`), so a scheduled game follows rule edits until its first pitch and a started game keeps the rules it started with. `games_update_guard` enforces the [status transitions](#game-status-transitions); a scorer who is not league staff may change only `status`, and only `scheduled` to `in_progress` or `in_progress` to `final`. `state_version` is written only by trigger `game_events_bump_version` (on every `game_events` insert and every change of an event's `undone_at`); `games_update_guard` refuses any other change of it for every signed-in user, league staff included (`42501`). The scoring RPCs and `get_game_state` report it as `version`, and the scoring RPCs refuse a stale `p_expected_version` (`40001`, D-47). `archived_season_guard`: no game may be added to, or moved into, an archived season; `games_archived_start_guard`: a game in an archived season cannot move from `scheduled` to `in_progress` (`55000`, every writer). `games_start_guard`: a game moves from `scheduled` to `in_progress` only after `start_game`'s checks, whoever writes the status (every writer): a live `game_start` event (`55000`, "… start the game with start_game"), a `P` in each lineup (`22023`) and every lineup player eligible (`55000`, "… fix the lineup first"). So a plain status update cannot start a game, not even league staff's. `games_team_change_guard`: the home or away team cannot change while the game has lineup slots (`55000`, every writer). `games_reopen_undo_game_end`: a reopen (`final` to `in_progress`) marks the latest live `game_end` undone. CHECK `games_venue_length` (`23514`, every writer): `venue` null or 1 to 80 characters after trimming with the [trim set](#conventions); the app stores a blank venue as null, so `''` is refused. League staff schedule and edit games on the app's schedule screen, and move them with the status actions on the game's page (postpone, cancel, forfeit, restore, reschedule, reopen). |
| `lineup_slots` | The **starting** lineup of each team. The lineup later in the game is this replayed through `substitutions` (see `_lineup`). | `game_id`, `team_id`, `batting_order` (no upper bound, for continuous batting orders), `player_id`, `fielding_position` | `games`, `teams`, `players` | Unique `(game_id, team_id, batting_order)`, and unique index `lineup_slots_one_slot_per_player` on `(game_id, team_id, player_id)`: a player holds one slot in a team's lineup (`23505`). `lineup_slots_team_in_game`: the team must be the game's home or away team. `lineup_slots_player_same_league`: the player must be in the game's league. The only table with a client DELETE grant. Rows can be added or changed only while the game is `scheduled`, and deleted while it is `scheduled` or `postponed` (so a postponed game's lineups can be cleared before its teams change, but not set); never for a cancelled, forfeited or started game, and never for a game in an archived season (policies `lineup_slots_insert`, `_update` and `_delete`, through `private.game_lineup_writable`). `save_lineup` replaces one team's lineup in one call and checks every player against the team's roster in the game's season and the other team's lineup; `start_game` checks them again, and so does `games_start_guard` on any start. |
| `half_innings` | The top or bottom of one inning. | `game_id`, `inning_number`, `half` (`top`, `bottom`), `batting_team_id`, `fielding_team_id` | `games`; events, plate appearances | Unique `(game_id, inning_number, half)`. `half_innings_teams_in_game`: batting and fielding teams must be the game's two teams, one each. Created by `start_game` and when three outs are made; never deleted (an undone inning's row stays and is reused). |

### Game status transitions

A game's `status` may change only along this table. `games_update_guard` enforces it for every signed-in user, super admins included; only the service role and SQL run without a signed-in user (no `auth.uid()`) are exempt. An update that leaves the status unchanged is not a transition, so league staff can still correct a finished game's venue or a forfeit's winner.

| From | Allowed next statuses |
|---|---|
| `scheduled` | `in_progress` (scorer or staff); `postponed`, `cancelled`, `forfeited` (staff) |
| `postponed` | `scheduled` (staff: reschedule); `cancelled` (staff) |
| `cancelled` | `scheduled` (staff only: "restore") |
| `in_progress` | `final` (scorer or staff); `suspended` (staff) |
| `suspended` | `in_progress` (staff: resume) |
| `final` | `in_progress` (staff only: reopen a game ended by mistake) |
| `forfeited` | none |

Any other move is refused with `23514` for league staff and `42501` for anyone else. A scorer who is not league staff keeps the two moves the scoring RPCs make (`start_game`: `scheduled` to `in_progress`; `end_game`: `in_progress` to `final`) and may change no other column, so only league staff can reopen a final game. A reopen also marks the game's latest live `game_end` event undone in the same transaction (`games_reopen_undo_game_end`), so the next Undo takes back the last real play and `end_game` later writes a fresh `game_end`. Moving to `forfeited` must set `forfeit_winner_team_id` in the same update. A postponed, cancelled or forfeited game cannot be started (`start_game` needs `scheduled`), scored (the scoring RPCs need `in_progress`) or have its lineups set (lineups need `scheduled`; a postponed game's lineups can only be cleared). A game in an archived season cannot be started at all (`games_archived_start_guard`, `55000`). And `scheduled` to `in_progress` is allowed by this table but happens only through `start_game`: `games_start_guard` refuses the move without a live `game_start` event, a `P` in each lineup and eligible lineup players, for every writer (see the `games` row).

### The event spine

`game_events` is the spine; the other tables here hang off it and hold the details. Every event has an `event_type`; the table below shows which detail rows each type carries.

| Table | Purpose | Key columns | Relationships | Notable rules |
|---|---|---|---|---|
| `game_events` | The append-only log of everything that happened in a game. | `game_id`, `seq` (1, 2, 3… per game), `event_type`, `half_inning_id`, `recorded_at`, `undone_at` (set by undo), `created_by`, `corrects_event_id` | `games`, `half_innings` (composite FK, same game) | Unique `(game_id, seq)`. Only `game_start` and `game_end` may have no half inning. Trigger `game_events_append_only_guard` (function `game_events_append_only`): only `undone_at` may change. Trigger `game_events_bump_version`: each insert, and each change of `undone_at`, adds one to the game's `games.state_version`. `seq` is assigned by the RPCs (`_next_seq`) while holding a lock on the game row, so two devices cannot get the same number. |
| `plate_appearances` | One batter's turn at bat. | `game_id`, `half_inning_id`, `start_event_id` (its `pa_start` event), `result_event_id` (its closing `pa_end` event), `batter_id`, `pitcher_id`, `batting_order`, `pa_number_in_game`, `result`, `rbi` (0 to 4), `is_complete` | `games`, `half_innings`, `game_events`, `players` | A complete plate appearance must have a result. `plate_appearances_players_same_league`: the batter and pitcher must be in the game's league (`23514`). `result` is mutable by design (set when the plate appearance closes). `inning_ended` means the third out was made on the bases while he batted (`record_runner_event`): the at-bat is closed unfinished, is not charged as a plate appearance, at-bat or batter faced, and the same batter leads off when his team next bats (`_current_batter`). `record_ball_in_play` stores `sac_fly` itself when the play is one (D-49). An open plate appearance is one whose start event is live and which is not complete (or whose result event is undone). |
| `pitches` | One pitch. | `event_id`, `plate_appearance_id`, `pitch_number`, `outcome` (`ball`, `called_strike`, `swinging_strike`, `foul`, `foul_tip`, `in_play`, `hit_by_pitch`), `zone_x`, `zone_y` (0 to 1 inside the strike zone; values outside 0 to 1, stored from -0.5 up to 1.5, are in the ball area around it), `balls_before`, `strikes_before` | `game_events` (1:1), `plate_appearances` | Unique `(plate_appearance_id, pitch_number)`. Should be treated as immutable, but no trigger enforces it. |
| `plays` | What happened on a ball in play, a walk, a strikeout, a hit by pitch or a baserunning event. | `game_id`, `event_id` (its `pa_end` or `baserunning` event), `plate_appearance_id` (null for a baserunning event), `play_type`, `batted_ball_type`, `outs_recorded` (authoritative), `runs_scored` (advisory only) | `game_events` (1:1, same game), `plate_appearances` | `play_type` is one of `hit`, `out`, `error`, `fielders_choice`, `walk`, `hit_by_pitch`, plus the baserunning kinds `record_runner_event` writes: `stolen_base`, `caught_stealing`, `wild_pitch`, `passed_ball`, `balk`, `pickoff`, `defensive_indifference` and `advance_on_error` (since `20261026000300`). Runs are counted from `runner_advances`, never from `runs_scored`. |
| `hit_locations` | Where a batted ball landed, for spray charts. | `play_id`, `landing_x`, `landing_y` (0 to 1 across and down the field drawing; origin at the top left, y grows downward, home plate at the bottom centre, about (0.5, 1)), `trajectory`, `distance_ft`, `stroke_path` | `plays` (1:1) | `record_ball_in_play` clamps landing coordinates to 0 to 1. The coordinates are drawing-relative, as the app has stored them since Phase 0 (`src/lib/coords.ts`); the column comments say so (since `20261026000100`, D-45). |
| `runner_advances` | One row per runner (including the batter) moved or put out on a play. | `play_id`, `runner_id`, `from_base` (0 = batter), `to_base` (1 to 4, 4 = scored), `is_out`, `out_number`, `advance_reason` (`hit`, `walk`, `steal`, `error`, `wild_pitch`, `passed_ball`, `fielders_choice`, `forced`, `balk`, `tag_up`, `defensive_indifference`, and since `20261026000300` `caught_stealing` and `pickoff`) | `plays`, `players` | A runner is either out (no `to_base`) or safe at a base. One row per runner per play. The authoritative record of runs. `runner_advances_player_same_league`: the runner must be in the play's game's league (`23514`). |
| `fielding_credits` | Putouts, assists and errors on a play. | `play_id`, `player_id`, `position`, `credit_type` (`putout`, `assist`, `error`), `error_type`, `sequence` | `plays`, `players` | Unique `(play_id, sequence)` so "6-4-3" can be rebuilt. `fielding_credits_player_same_league`: the fielder must be in the play's game's league (`23514`). No RPC writes these yet. |
| `substitutions` | A lineup change. | `game_id`, `event_id`, `team_id`, `player_out_id`, `player_in_id`, `batting_order` (the slot changed; null when a lineup player becomes the pitcher), `new_position`, `sub_type` (`pinch_hit`, `pinch_run`, `defensive`, `pitching_change`, `courtesy_runner`, `re_entry`) | `game_events` (1:1, same game), `teams`, `players` | A courtesy runner never replaces anyone in the lineup. `substitutions_team_in_game`: the team must be the game's home or away team. `substitutions_players_same_league`: `player_in_id` and `player_out_id` (when set) must be in the game's league. |
| `pitching_appearances` | The fact of a pitcher entering and leaving. | `game_id`, `team_id`, `pitcher_id`, `entered_event_id`, `exited_event_id` (null while pitching), `entered_in_inning` | `games`, `game_events`, `players` | At most one open appearance per team per game (`pitching_appearances_one_active`). `pitching_appearances_team_in_game`: the team must be the game's home or away team. `pitching_appearances_player_same_league`: the pitcher must be in the game's league (`23514`). `pitching_appearances_rules_guard`: a resting pitcher with no override, or one already at the game's pitch limit, cannot enter (`55000`, D-50, D-51). Pitch counts and rest days are derived, not stored. |
| `pitcher_rest_overrides` | League staff letting a resting pitcher pitch in one game, with the reason (D-51). | `game_id`, `team_id`, `pitcher_id`, `reason`, `created_by` (default `auth.uid()`), `created_at` | `games`, `teams`, `players`, `profiles` | Written by `start_game` and `substitute` when given `p_rest_override_reason`, for each incoming pitcher who is resting. Unique `(game_id, pitcher_id)` (`23505`): one override covers that pitcher for the whole game, re-entry after an undo included. CHECK `pitcher_rest_overrides_reason_length`: 1 to 200 characters after the [trim set](#conventions) (`23514`; the RPCs store it trimmed). `pitcher_rest_overrides_team_in_game` and `pitcher_rest_overrides_player_same_league` (`23514`). RLS: league members read; league staff insert, in their own name only. No UPDATE or DELETE grant: an override is never edited or withdrawn. |

**Which event carries what:**

| `event_type` | Written by | Detail rows |
|---|---|---|
| `game_start` | `start_game` | Two `pitching_appearances` (the starters) enter on it |
| `pa_start` | any RPC that needs a batter at the plate (`_ensure_pa`) | Opens a `plate_appearances` row |
| `pitch` | `record_pitch`, `record_free_base` (hit by pitch) | One `pitches` row |
| `ball_in_play` | `record_ball_in_play` | The `in_play` `pitches` row |
| `pa_end` | walks, strikeouts, balls in play, free bases | One `plays` row (with its runner advances and hit location); closes the plate appearance |
| `substitution` | `substitute` | One `substitutions` row; for a pitching change, closes one `pitching_appearances` row and opens another |
| `baserunning` | `record_runner_event` | One `plays` row (`play_type` = the kind, no plate appearance) and one `runner_advances` row per runner listed. On the third out, closes the open plate appearance as `inning_ended` (this event is its result event) |
| `inning_end` | automatically after the third out | Next `half_innings` row is created (or reused) |
| `game_end` | `end_game` | None |
| `correction` | nothing yet | Allowed by the CHECK constraint; reserved for corrections (`corrects_event_id`) |

### Undo

Undo never deletes. `undo_last` finds the latest live event and marks a **unit** of events as undone (`undone_at = now()`), last in, first out:

- a lone pitch takes its plate appearance's `pa_start` with it when that leaves the plate appearance empty;
- a `pa_end` goes together with the pitch that closed it (ball four, strike three, the ball in play, the hit by pitch), and with the `pa_start` when nothing else is left of the at-bat;
- an `inning_end` goes together with the unit that made the third out;
- a `baserunning` event is undone alone (with its `inning_end` when it made the third out). An at-bat it closed as `inning_ended` reopens with its count, because its result event is undone;
- a substitution is undone alone, and the rows it changed directly (pitching appearances, the open plate appearance's batter or pitcher) are put back.

Because every derived value (the count, outs, runners, score, current batter and every statistic) reads only events with `undone_at is null`, nothing else needs rewinding. A `pa_start` is never taken if something live (such as a substitution) happened after it. A `final` game cannot be undone.

## Views

All views are `security_invoker = true`, so the reader's row-level security applies: a user sees only rows of games in leagues they belong to. All stats views ignore undone events. Rate columns (averages, ERA, WHIP, fielding percentage) are **per game and must not be averaged**; season figures must be recomputed from summed counts.

| View | Returns (one row per…) | Filters and notes |
|---|---|---|
| `v_scored_plate_appearances` | Every column of `plate_appearances`, for plate appearances that count. | Complete, start event not undone, result event absent or not undone. Every stat that reads plate appearances goes through this. |
| `v_play_pitcher` | Play: `play_id`, `game_id`, `half_inning_id`, `pitcher_id` (who was pitching for the fielding team when the play happened). | Ignores undone plays and undone pitching changes. |
| `v_batting_stats` | Game and player: `pa`, `ab`, `h`, `singles`, `doubles`, `triples`, `hr`, `bb`, `hbp`, `k`, `sf`, `rbi`, `avg`, `obp`, `slg`, `ops`, and (since `20261026000300`) `sb` (safe runner rows on `stolen_base` plays) and `cs` (out runner rows on `caught_stealing` plays). | `inning_ended` results are not charged; a dropped third strike is an at-bat and a strikeout but not a hit. A runner with a steal or caught stealing but no plate appearance (a pinch or courtesy runner) gets a row with `pa = 0` and null rates. |
| `v_pitching_stats` | Game and pitcher: `outs_recorded`, `ip`, `bf`, `h`, `bb`, `k`, `pitches`, `r`, `er`, `era`, `whip`, and (since `20261026000300`) `wp` and `bk` (live `wild_pitch` and `balk` plays). | `bf`, `h`, `bb`, `k`, `pitches` use the plate appearance's pitcher; `outs_recorded`, `ip`, `r`, `er`, `era`, `whip`, `wp`, `bk` use `v_play_pitcher`. These can differ after a mid-at-bat pitching change. A run is unearned when it scored on an `error`, `passed_ball` or `advance_on_error` play, when its own `advance_reason` is `passed_ball` or `error`, or when its play carries an error credit; earned runs are approximate (see [Known gaps](#known-gaps-and-approximations)). |
| `v_fielding_stats` | Game, player and position: `po`, `a`, `e`, `fielding_pct`. | Ignores undone plays. |
| `v_linescore` | Half inning: `game_id`, `inning_number`, `half`, `batting_team_id`, `runs`, `hits`, `errors`. | Runs from `runner_advances` (scored, not out); no game totals row. |
| `v_pitcher_workload` | Game and pitcher (not per outing): `game_date` (the league-local date of `scheduled_at`, or of `created_at` when that is empty; `private.game_local_date`), `pitches_thrown`, `rest_days_required`, `eligible_to_pitch_on` (`game_date` + `rest_days_required` + 1). | Rest days come from the game's `ruleset_snapshot.pitch_count_rest_rules`; a malformed ladder counts as empty. Rest days are full calendar days off, as Little League counts them: 4 days after the 10th is the 15th, and 0 days still rules out a second game the same day (D-51). Since `20261026000400` the date is league-local, so an evening game west of UTC counts on its own day. Ignores undone pitching changes. |
| `v_invites` | Invite: `id`, `league_id`, `code`, `role`, `team_id`, `team_name`, `created_by`, `created_by_name`, `expires_at`, `max_uses`, `use_count`, `revoked_at`, `created_at`. | Shows only invites the caller created or could issue now (the `invites` policy). Ordered newest first, but clients should still order by `created_at` descending. Select only. |

## Functions (RPCs)

"RPC" here means a function in the `public` schema that the app calls through Supabase (`supabase.rpc(...)`). Error codes are Postgres SQLSTATE codes; the main ones are:

| Code | Meaning in this app |
|---|---|
| `42501` | Not allowed (not signed in, missing role, or a guard trigger refused). |
| `22023` | Invalid argument (unknown value, impossible play, unusable invite code). |
| `P0002` | Not found. A scoring RPC also returns this to a league member who may read the game but not score it. |
| `55000` | Wrong state (game not started or already final, no pitcher or batter, a lineup for a game that is not scheduled, an archived season, a team change on a game that has lineups, a game started without `start_game`, the pitch limit ("pitch limit reached: …"), a resting pitcher ("pitcher … must rest: eligible on YYYY-MM-DD"), or "a league must keep at least one commissioner"). |
| `23505` | A unique key refused the row (a second live roster entry for a player on a team in a season, or a player listed twice in one team's lineup). |
| `02000` | `undo_last` with nothing to undo. |
| `40001` | Retry on fresh data: the game changed since the caller read it (a scoring RPC's `p_expected_version` is not the game's `state_version`: "game changed: expected version X, now Y"), or the team's lineup changed (`save_lineup`'s `p_expected_slots` is not the stored set: "lineup changed"). Nothing was written (D-47). |
| `23514` | A check or integrity trigger refused the row (same league, team in game, append-only, forfeit winner, a game venue, a ruleset, team or coaching staff value), or league staff tried a status move outside the [transition table](#game-status-transitions). |

### Scoring

All scoring RPCs are **security invoker**: they run as the caller, so row-level security decides whether the caller may write. A caller who is not allowed to score the game gets `P0002` ("game not found"), because the RPCs lock the game row with `select … for update`, which hides rows the caller may not update. Each call is one transaction and returns the new game state (the same JSON as `get_game_state`), except where noted.

**The state version (D-47).** Every scoring RPC except `start_game` takes a last argument `p_expected_version bigint default null`: the `version` its caller's input began from. Right after the game row lock, `private.check_game_version` compares it with `games.state_version`; when they differ the call is refused with `40001` ("game changed: expected version X, now Y") before anything is read or written, so a second device's stale tap, a second Undo included, writes nothing. Null, or leaving it out, skips the check. The version itself goes up through trigger `game_events_bump_version`, so every write path moves it. `start_game` needs no version: a second start already fails with `55000`.

**Pitch rules (D-50, D-51).** Both come from the game's `ruleset_snapshot`, and both phrases are pinned in `supabase/tests/28_pitch_rules_test.sql`.

- **Pitch limit.** `max_pitches_per_outing` counts a pitcher's pitches over the whole game, every stint (`private.pitcher_game_pitches`). The batter at the plate when he reaches it is finished. Then `_ensure_pa` refuses to open the next plate appearance (`55000` "pitch limit reached: change pitchers before the next batter"), so every pitch, ball in play and free base waits for a pitching change; runner events are never blocked. A pitcher already at the limit cannot come back in (`pitching_appearances_rules_guard`, "pitch limit reached: …"). Undoing the change puts him back on the mound, and the block with him. `get_game_state` reports `pitcher`, `pitch_limit` and `pitcher_change_required`; the app warns 10 pitches before the limit.
- **Rest.** A pitcher may not enter a game (start or pitching change) on or before the latest `eligible_to_pitch_on` of his other games up to that game's league-local date (`private.pitcher_rest_until`), unless league staff override it with a reason: `start_game` and `substitute` take `p_rest_override_reason`, and write one `pitcher_rest_overrides` row for each incoming pitcher who is resting. A reason from anyone else is `42501`; one that is blank after trimming or over 200 characters is `22023`. These checks come after the existing lock, version, status and roster checks. `game_pitcher_rest` lists who is resting for a game.

| Function | Arguments | What it does | Who may call | Notable errors |
|---|---|---|---|---|
| `get_game_state` | `p_game_id` | Returns the live state as JSON: `status`, `inning`, `half`, `outs`, `balls`, `strikes`, `fouls`, `score` (home, away), `linescore`, `runners` (first, second, third), batting and fielding team ids, `batter`, `on_deck`, `in_hole`, `pa_open`, `pitch_number_in_pa`, `version` (the game's `state_version`, to send back as `p_expected_version`), and (since `20261026000400`) `pitcher` (`{player_id, pitches}` for the fielding team's pitcher, his pitches over the whole game, or null), `pitch_limit` (or null), `rest_rules` (the snapshot's ladder, or `[]` when it is not an array) and `pitcher_change_required` (a limit exists, the game is in progress, no plate appearance is open and the pitcher is at or over it). Read only. | Any member of the game's league | `P0002` unknown or invisible game |
| `game_pitcher_rest` | `p_game_id` | Returns `(team_id, player_id, eligible_on)` for each player live and active on either team's roster in the game's season who is resting for this game (`private.pitcher_rest_until` is not null): the date he may pitch again. Read only, security invoker. | Any member of the game's league | `P0002` unknown or invisible game |
| `start_game` | `p_game_id`, `p_rest_override_reason` (default null) | Checks before writing anything that each team has a `P` and that every lineup player is still eligible (`private.lineup_player_problem`: live and active on that team's roster in the game's season, and not in both lineups), so a lineup saved before a transfer cannot start until it is fixed. Then writes `game_start`, opens the top of the 1st (away bats), enters each team's first listed `P` as pitcher (a resting starter needs a league-staff `p_rest_override_reason`, which writes his `pitcher_rest_overrides` row first; otherwise `pitching_appearances_rules_guard` refuses him), sets status `in_progress` (which takes the ruleset snapshot again, `games_update_snapshot_ruleset`, and is checked again by `games_start_guard`). The only way to start a game: a plain status update without `start_game`'s `game_start` is refused (`games_start_guard`, D-44). | Scorer of the game | `55000` not `scheduled`, the game's season is archived ("… archived …"), or a lineup player is not eligible ("… fix the lineup first"; the app matches both phrases, pinned in `supabase/tests/24_lineup_eligibility_test.sql`); `55000` a resting starter with no override ("pitcher … must rest: eligible on YYYY-MM-DD"); `42501` a reason from someone who is not league staff; `22023` a team has no `P` in its lineup, or a reason blank after trimming or over 200 characters; `P0002` |
| `record_pitch` | `p_game_id`, `p_outcome`, `p_zone_x`, `p_zone_y`, `p_expected_version` | Records a ball, called strike, swinging strike, foul or foul tip. Opens a plate appearance if none is open. Ball four records a walk (forcing runners); strike three records a strikeout (an out). Flips the half inning after the third out. | Scorer | `22023` unknown outcome; `40001` stale version; `55000` not in progress, no pitcher/batter, or "pitch limit reached: change pitchers before the next batter" (also on `record_ball_in_play` and `record_free_base`); `P0002` |
| `record_ball_in_play` | `p_game_id`, `p_result`, `p_batted_ball_type`, `p_zone_x`, `p_zone_y`, `p_landing_x`, `p_landing_y`, `p_advances` (JSON array of runner moves), `p_rbi`, `p_expected_version` | Records the `in_play` pitch, the play, its hit location and every runner advance, closes the plate appearance and flips the inning on the third out. Refuses only the impossible: a runner not on the stated base, two runners on one base, a runner moving backwards, not exactly one batter row, more than three outs. **Sac fly (D-49):** the result is stored as `sac_fly` when `p_result` is `flyout` or `lineout` (or `sac_fly`), the batted ball type is `fly` or `line`, there were fewer than two out, the batter is the play's only out and a runner other than the batter scores. | Scorer | `22023` for each refusal, and a sent `sac_fly` that is not one ("a sacrifice fly needs a run to score with fewer than two out"); `40001` stale version; `55000`; `P0002` |
| `record_free_base` | `p_game_id`, `p_kind` (`intentional_walk` or `hbp`), `p_zone_x`, `p_zone_y`, `p_expected_version` | Awards first base. A hit by pitch is also a pitch; an intentional walk throws none. Forces runners along; scores a run with the bases loaded. | Scorer | `22023` unknown kind; `40001` stale version; `55000`; `P0002` |
| `record_runner_event` | `p_game_id`, `p_kind`, `p_advances` (JSON array of `{runner_id, from_base 1–3, to_base 2–4 or null, is_out}`), `p_expected_version` | Records one baserunning event between pitches (D-48): a `baserunning` event in the current half, one `plays` row (`play_type` = `p_kind`, no plate appearance, `outs_recorded` = the outs) and one `runner_advances` row per runner listed, with its `out_number`; runners not listed stay put. `p_kind` and the reason written: `stolen_base` (`steal`), `caught_stealing`, `wild_pitch`, `passed_ball`, `pickoff`, `balk`, `defensive_indifference`, `advance_on_error` (`error`). A stolen base, wild pitch, passed ball, defensive indifference or error advance needs at least one row, all safe; a caught stealing or pickoff exactly one row, out; a balk one row per runner on base, each up exactly one base. Each runner must be on his `from_base` now and listed once, a safe runner moves forward, no two runners end on one base (runners who stay count), and the half may not pass three outs. On the third out an open plate appearance is closed as `inning_ended` with this event as its result event, and the half flips. | Scorer | `22023` for each refusal (unknown kind, a malformed row, a rule above); `40001` stale version; `55000` not in progress; `P0002` |
| `substitute` | `p_game_id`, `p_team_id`, `p_player_out`, `p_player_in`, `p_sub_type`, `p_new_position`, `p_expected_version`, `p_rest_override_reason` (default null; a pitching change only) | Records a substitution. The incoming player must be live and active on the team's roster in the game's season (`private.roster_player_problem`). Pinch hit, defensive and re-entry: the outgoing player must be in the lineup and the incoming one must not. Re-entry: the incoming player must be in the team's starting lineup, at the batting order the outgoing player now holds, and must not have re-entered already in this game (live re-entries count). Pinch or courtesy runner: the outgoing player must be on base. Pitching change: the outgoing player must be the team's current pitcher; the incoming one may already be in the lineup (e.g. the shortstop comes in to pitch). He must not be resting, unless league staff give `p_rest_override_reason` (or an override row for him in this game already exists), and must not have reached the game's pitch limit already (`pitching_appearances_rules_guard`). | Scorer | `22023` bad sub type, position, player or team, an incoming player not on the roster ("… not active on this team's roster …"), or a re-entry that breaks the rule; `23514` incoming or outgoing player not in the game's league (trigger); `40001` stale version; `55000` (and "… must rest: …" or "pitch limit reached: …" for the incoming pitcher); `42501` a reason from someone who is not league staff; `22023` a reason on a substitution that is not a pitching change, or one blank or over 200 characters; `P0002` |
| `undo_last` | `p_game_id`, `p_expected_version` | Undoes the latest unit of events (see [Undo](#undo)). With a version, a second device's Undo from the same state is refused instead of undoing one more unit. | Scorer | `02000` nothing to undo; `40001` stale version; `55000` not in progress; `P0002` |
| `end_game` | `p_game_id`, `p_expected_version` | Writes `game_end` and sets status `final`. Nothing about the score is checked. There is no reopen RPC; league staff reopen a final game by a status update (`final` → `in_progress`, see [Game status transitions](#game-status-transitions)). | Scorer | `40001` stale version; `55000` not in progress; `P0002` |

**Internal scoring helpers.** These `_`-prefixed functions are building blocks of the RPCs above. They are security invoker and executable by `authenticated` (Postgres requires that for an invoker function to call them); they can do nothing a caller could not already do with plain table writes. The app calls `_lineup` directly to show the current lineup. They stay in `public` for good (D-46).

| Function | What it does |
|---|---|
| `_next_seq` | Next `seq` for a game's event log (undone events included). |
| `_new_event` | Appends one event and returns its id, stamping `created_by`. |
| `_current_half` | The half inning in progress: the earliest one with no live `inning_end`. |
| `_outs` | Outs so far in a half inning, from live plays. |
| `_runners` | Who is on first, second and third, replaying live advances and pinch or courtesy runners. |
| `_lineup` | A team's current lineup: the starting lineup with live substitutions replayed over it. |
| `_lineup_slot_after` | The lineup slot a given number of places after another, wrapping around (on deck, in the hole). |
| `_current_batter` | The batter at the plate: the open plate appearance's batter, otherwise the next in order after the batting team's last plate appearance, or the same slot when that one ended `inning_ended`. |
| `_open_pa` | The plate appearance in progress, if any. |
| `_pa_count` | Balls, strikes, fouls and pitches of a plate appearance, replayed from live pitches. |
| `_close_pa` | Completes a plate appearance with its result, result event and RBIs. |
| `_ensure_pa` | Returns the open plate appearance, opening one (with a `pa_start` event) if needed. |
| `_record_forced_walk` | Records a walk, intentional walk or hit-by-pitch result: the play, forced advances and the closed plate appearance. |
| `_advance_half_if_three_outs` | After three outs, writes `inning_end` and opens (or reuses) the next half inning. |

### League, membership and invites

These are **security definer**: they run with the owner's rights so they can write tables clients cannot, and each checks the caller's rights itself with the `private.*` helpers. All raise `42501` when not signed in.

| Function | Arguments | What it does | Who may call | Notable errors |
|---|---|---|---|---|
| `create_league` | `p_name`, `p_timezone` (default `America/New_York`) | Creates the league, its `league_accounts` row, a "Default rules" ruleset (set as the league's rules), a current season named `<year> Season`, and makes the caller commissioner. The name is trimmed with the [trim set](#conventions). Returns the league id. | Any signed-in user | `22023` blank name (after trimming), unknown time zone, or a name over 100 characters (`leagues_settings_guard`) |
| `create_invite` | `p_league`, `p_role`, `p_team` (null for a league invite), `p_max_uses` (1 to 500, default 1), `p_expires_in` (more than 0, at most 90 days; default 14 days) | Creates an invite with a random 8-character code (no `0`, `O`, `1` or `I`). Returns `id` and `code`. | Whoever `private.can_issue_invite` allows (see [Permissions](permissions.md)) | `22023` role does not fit the scope, bad limits, team not in league; `P0002` league not found; `42501` not allowed |
| `redeem_invite` | `p_code` | Joins the caller at the invite's scope and role. The code is matched case-insensitively, trimmed. Never demotes: if the caller already has an equal or higher role there, nothing changes and the use is not counted. Returns `league_id`, `team_id`, `role`. | Any signed-in user | `22023` for every unusable code: unknown, revoked, expired, used up, league or team deleted, or the creator can no longer grant that role |
| `revoke_invite` | `p_invite` | Sets `revoked_at` (keeps the first one if already revoked). | The invite's creator, league staff, or (team invites) the team's manager | `P0002`; `42501` |
| `set_league_role` | `p_league`, `p_user`, `p_role` | Adds the user to the league or changes their league role. | League staff; only a commissioner (or super admin) may grant, change or remove a commissioner | `22023` bad role; `P0002` league or user not found; `42501`; `55000` would leave no commissioner |
| `remove_league_member` | `p_league`, `p_user` | Removes the user's league role **and** their team roles on the league's teams. | League staff, or the user themselves; commissioner rules as above | `P0002` not a member; `42501`; `55000` last commissioner |
| `set_team_role` | `p_team`, `p_user`, `p_role` | Adds the user to the team or changes their team role. | The team's manager or league staff. A manager who is not league staff may grant only `team_admin` or `viewer` and may not change another manager. | `22023`; `P0002`; `42501` |
| `remove_team_member` | `p_team`, `p_user` | Removes the user's team role. | The team's manager or league staff, or the user themselves; a manager may not remove another manager | `P0002`; `42501` |
| `my_memberships` | none | The app's "where do I belong" call: `is_super_admin` and a list of leagues (id, name, league role, and the caller's teams with their roles). Soft-deleted leagues and teams are left out. A super admin gets every live league. | Any signed-in user | `42501` not signed in |
| `league_members` | `p_league` | The league's member directory: one row per user with a league role or a team role there: `user_id`, `display_name`, `email`, `league_role`, `team_roles` (JSON list). `email` is filled only for league staff. | Any member of the league (super admins included) | `42501` not a member, or unknown league (so it cannot probe which league ids exist) |

Note: the generated TypeScript types mark `league_members`' `email`, `league_role` and `display_name` as non-null, but each can be null.

### League operations

`set_current_season` and `archive_season` are **security definer** and check the caller themselves. `transfer_player` and `save_lineup` are **security invoker**, so the roster and lineup policies and triggers still apply inside them; they check the caller's rights explicitly first only to give a clear `42501`. Each call is one transaction.

| Function | Arguments | What it does | Who may call | Notable errors |
|---|---|---|---|---|
| `set_current_season` | `p_season` | Makes the season its league's current season, unsetting the previous one in the same transaction (the league row is locked, so concurrent calls queue). Calling it on the current season does nothing. | League staff of the season's league | `42501` not staff, or unknown season; `55000` the season is archived or soft-deleted |
| `archive_season` | `p_season`, `p_archived` | `true` sets `archived_at` (keeping the first time if already archived); `false` clears it. | League staff | `42501`; `22023` `p_archived` is null; `55000` archiving the current season ("make another season current first") |
| `transfer_player` | `p_player`, `p_to_team`, `p_season`, `p_jersey_number` (optional), `p_primary_position` (optional) | Moves a player to `p_to_team` for that season: every live, active entry of the player on another team that season becomes inactive (`active = false`), and the player's entry on `p_to_team` is reactivated, or created if there is none. Jersey and position default to the old entry's values (a blank value counts as not given). Returns the `p_to_team` entry id. Lineups and games are never touched: a game already started keeps the player where he was, and a scheduled game's saved lineup keeps him too. That lineup is then stale: the app shows it as "Lineup needs changes", `save_lineup` will not save him for the old team (nor for the new one while the old lineup still has him), and `start_game` refuses the game (`55000`) until the old team's lineup is fixed. | League staff of `p_to_team`'s league | `42501` not staff; `22023` player or season not in that league, a soft-deleted player or `p_to_team`, or the player is already active on `p_to_team`; `55000` the season is archived or soft-deleted. The app tells the `22023` cases apart by the message text (`transferErrorMessage`), so the messages are pinned by exact text in `supabase/tests/16_phase3_league_ops_test.sql` |
| `save_lineup` | `p_game_id`, `p_team_id`, `p_slots` (JSON array of `{batting_order, player_id, fielding_position}`), `p_expected_slots` (optional, the same shape) | Replaces that team's starting lineup with `p_slots` atomically: the old slots are deleted and the new ones inserted in one transaction, so any failure leaves the old lineup in place. An empty array clears the lineup. When `p_expected_slots` is given (the lineup the editor started from), it must equal the team's stored slots as a set of `{batting_order, player_id, fielding_position}` (order of the array does not matter), or nothing is written (`40001`, D-47). Only that team's slots are compared, so one team's save never blocks the other's. Saves of one team's lineup queue on a transaction advisory lock, so the second compares against the first's result. | Whoever `private.can_edit_lineup` allows: the team's own manager or team admin, or league staff (both lineups) | `42501` may not edit that lineup; `55000` the game's season is archived ("… archived …"), or the game is not `scheduled` (a `postponed` game accepts only `[]`, which clears the lineup); `22023` not an array of objects, a missing or malformed field, an unknown position, a repeated batting order or player, a player who is not live and active on this team's roster in the game's season ("… not active on this team's roster …"), or one already in the other team's lineup ("… other team's lineup …"; both phrases matched by the app and pinned in `supabase/tests/24_lineup_eligibility_test.sql`), or `p_expected_slots` that is not an array or has an element that is not an object with a number `batting_order`, a uuid string `player_id` and a string `fielding_position` (checked before the comparison, so a malformed expected set is never `40001`); `40001` the stored lineup is not `p_expected_slots` ("lineup changed"; checked after `42501` and `55000`); `23514` a team not in the game (the lineup trigger) |

### Profile

| Function | Arguments | What it does | Who may call | Notable errors |
|---|---|---|---|---|
| `update_my_profile` | `p_display_name` | Sets the caller's display name, trimmed with the [trim set](#conventions), 1 to 60 characters. Security invoker. | Any signed-in user, own profile only | `42501` not signed in; `22023` bad length; `P0002` no profile |

### Trigger functions

These run automatically; no one calls them directly.

| Function | Fires on | What it does |
|---|---|---|
| `set_updated_at` | Before update on every table with `updated_at` | Sets `updated_at = now()`. |
| `handle_new_user` | After insert on `auth.users` (trigger `on_auth_user_created`) | Creates the `profiles` row, with `display_name` from sign-up metadata or the email's local part. |
| `profiles_display_name_guard` | Before update of `profiles.display_name` | Trims the name (the [trim set](#conventions)) and requires 1 to 60 characters (`22023`). |
| `game_events_append_only` | Before update on `game_events` | Refuses any change except `undone_at` (`23514`). |
| `game_events_bump_version` | After insert, or update of `undone_at`, on `game_events` (trigger of the same name) | Adds one to the game's `games.state_version` (an update that leaves `undone_at` as it was does nothing). So a start, a pitch, a ball in play, a free base, a substitution, an undo, the end and a reopen all move the version, whichever path wrote them (D-47). Security definer; applies to everyone, the service role included. Its update of `games` runs one trigger level down, which is how `games_update_guard` tells it from a client's write. |
| `games_default_scorer_team` | Before insert on `games` | Sets `scorer_team_id` to the home team when not given. |
| `games_snapshot_ruleset` | Before insert on `games` | When `ruleset_snapshot` is null or `{}`, copies the league's current ruleset (`leagues.ruleset_id`) into it as JSON; a league with no ruleset keeps `{}`. A non-empty snapshot is kept as given. Never fires on update; `games_update_snapshot_ruleset` refreshes the snapshot at the start. |
| `games_update_snapshot_ruleset` | Before update of `status` on `games`, when it goes from `scheduled` to `in_progress` | Takes `ruleset_snapshot` again from the league's current ruleset (a league with no ruleset keeps the game's snapshot), so rule edits reach every game that has not started and never a started one. A trigger, not a step in `start_game`, so a plain status update re-snapshots too. Its name sorts after `games_update_guard` (BEFORE row triggers fire in name order), so the guard sees only the status change a non-staff scorer made. Security definer; applies to everyone, the service role included. |
| `games_update_guard` | Before update on `games` | The [status transition table](#game-status-transitions): league staff may make only the listed moves (`23514`); non-league-staff scorers may change only `status`, and only `scheduled` to `in_progress` or `in_progress` to `final` (`42501`). A change of `state_version` is allowed only from `game_events_bump_version` (`pg_trigger_depth() > 1`); any other is `42501` for every signed-in user, league staff and super admins included. The non-staff whole-row comparison leaves `state_version` out, so the bump during a scorer's own write passes. |
| `games_reopen_undo_game_end` | After update of `status` on `games`, when it goes from `final` to `in_progress` | Marks the game's latest live `game_end` event undone (`undone_at = now()`, which `game_events_append_only` allows). Security definer; applies to everyone, the service role included. |
| `games_team_change_guard` | After update of `home_team_id` or `away_team_id` on `games` | Refuses a change of either team while `lineup_slots` exist for the game (`55000`, "game … has lineups; clear them before changing its teams"; the app matches "has lineups"). After, not before, so the update policy and `games_update_guard` refuse a caller first. Applies to everyone, the service role included. |
| `games_archived_start_guard` | After update of `status` on `games`, when it goes from `scheduled` to `in_progress` | Refuses the move when the game's season is archived (`55000`, "season … is archived; a game in it cannot be started"). After, so a caller the update policy or `games_update_guard` refuses gets their own `42501` first. Security definer; applies to everyone, the service role included. |
| `games_start_guard` | After update of `status` on `games`, when it goes from `scheduled` to `in_progress` | A game starts only through `start_game`'s checks (D-44). In order: a live `game_start` event for the game (`55000`, "game … has no game_start event; start the game with start_game"), a `P` in each lineup (`22023`), and `private.lineup_player_problem` null for every lineup player (`55000`, the same "… fix the lineup first" messages as `start_game`). `start_game` writes `game_start` before its status update and keeps its own pre-checks, which give the first, clearer error. Its name sorts after `games_archived_start_guard`, so an archived season's game gets that message first. Security definer; applies to everyone, the service role included. |
| `seasons_rpc_only_guard` | Before insert or update on `seasons` | For a signed-in client (`auth.uid()` set and `current_user` is `authenticated`): an insert with `is_current = true` or a non-null `archived_at`, or an update that changes either column, is refused (`42501`, "… use set_current_season / archive_season"). `set_current_season`, `archive_season` and `create_league` are security definer, so they run as their owner and pass. Security invoker on purpose: inside a definer function `current_user` would be the owner. |
| `archived_season_guard` | Before insert, or update of `season_id`, on `games` and `roster_entries` | The row's season must not be archived (`55000`). Applies to everyone, the service role included. Rows already in an archived season can still be edited. |
| `leagues_settings_guard` | Before insert, or update of `name` or `timezone`, on `leagues` | `timezone` must exactly match a `pg_timezone_names` name, as in `create_league` (`22023` "unknown timezone: …"): offsets such as `+05:00` and case variants are refused. `name` is trimmed with the [trim set](#conventions) and must then be 1 to 100 characters (`22023`). Both are checked on every insert (so `create_league` gets the length limit too); on update only a column that changed is checked, so a legacy row can still be edited. Applies to everyone, the service role included. |
| `rulesets_rest_rules_guard` | Before insert, or update of `pitch_count_rest_rules`, on `rulesets` | `pitch_count_rest_rules` must be a JSON array of objects with exactly the keys `min_pitches` and `rest_days`, both whole numbers: `min_pitches` 1 to 200, strictly decreasing from one tier to the next, and `rest_days` 0 to 7, never increasing (stored highest pitch count first, as the seed does). `[]` is allowed. `23514` with a message starting "rest tiers:". A trigger because a CHECK can't compare one array element with the next without a helper function that every writing role would need EXECUTE on. Checked whenever the ladder is written (the app always writes it), so a legacy row with a bad ladder can still be renamed or soft deleted. The migration ran every existing row through it and would have failed, naming the ruleset, on a bad one. Applies to everyone, the service role included. |
| `leagues_soft_delete_guard` | Before update of `leagues.deleted_at` | Only a commissioner or super admin may delete or restore a league (`42501`). |
| `teams_soft_delete_guard` | Before update of `teams.deleted_at` | League staff only (`42501`). |
| `players_soft_delete_guard` | Before update of `players.deleted_at` | League staff only (`42501`). |
| `league_accounts_billing_guard` | Before update of `league_accounts.plan` or `status` | Super admin only (`42501`). |
| `roster_entries_same_league` | Before insert or update on `roster_entries` | Team, season and player must be in one league (`23514`). |
| `roster_entries_no_poach` | Before insert or update on `roster_entries` | For a manager who is not league staff: current season only, and no player who is active on another team that season (`42501`). |
| `lineup_slots_team_in_game` | Before insert or update on `lineup_slots` | The team must be the game's home or away team (`23514`). |
| `lineup_slots_player_same_league` | Before insert or update on `lineup_slots` | The player must be in the game's league (`23514`). |
| `substitutions_players_same_league` | Before insert or update on `substitutions` | `player_in_id` and `player_out_id` (when not null) must be in the game's league (`23514`). |
| `plate_appearances_players_same_league` | Before insert, or update of `game_id`, `batter_id` or `pitcher_id`, on `plate_appearances` | The batter and the pitcher must be in the game's league (`23514`). |
| `runner_advances_player_same_league` | Before insert, or update of `play_id` or `runner_id`, on `runner_advances` | The runner must be in the league of the play's game (`23514`). |
| `fielding_credits_player_same_league` | Before insert, or update of `play_id` or `player_id`, on `fielding_credits` | The fielder must be in the league of the play's game (`23514`). |
| `pitching_appearances_player_same_league` | Before insert, or update of `game_id` or `pitcher_id`, on `pitching_appearances` | The pitcher must be in the game's league (`23514`). The four player triggers fire only when a player or game column is written, since the scoring RPCs update other columns of these rows constantly. |
| `substitutions_team_in_game` | Before insert or update on `substitutions` | The team must be the game's home or away team (`23514`). |
| `pitching_appearances_team_in_game` | Before insert or update on `pitching_appearances` | The team must be the game's home or away team (`23514`). |
| `pitching_appearances_rules_guard` | Before insert on `pitching_appearances`, every writer (security definer) | The pitch rules (D-50, D-51). A pitcher with `private.pitcher_rest_until` set and no `pitcher_rest_overrides` row for this game is refused (`55000` "pitcher … must rest: eligible on YYYY-MM-DD"); one who has already thrown the game's pitch limit is refused (`55000` "pitch limit reached: pitcher … has thrown N pitches in this game (limit L)"). Insert only: Undo reopens an appearance by update, so it is never blocked. |
| `pitcher_rest_overrides_team_in_game` | Before insert or update on `pitcher_rest_overrides` | The team must be the game's home or away team (`23514`). |
| `pitcher_rest_overrides_player_same_league` | Before insert or update on `pitcher_rest_overrides` | The pitcher must be in the game's league (`23514`). |
| `half_innings_teams_in_game` | Before insert or update on `half_innings` | Batting and fielding teams must be the game's two teams (`23514`). |

### Authorization helpers (`private` schema)

Row-level security policies and the RPCs above ask these small functions "may the current user do X?". They live in a separate `private` schema that clients cannot browse through the API. They are security definer (so they can read membership tables regardless of the caller's own access) and stable. Boolean helpers return `false`, never null, for unknown ids, and a super admin counts as staff in any league that exists. Details and the full rules are on the [Permissions](permissions.md) page.

| Helper | Meaning |
|---|---|
| `private.is_super_admin()` | The caller's `profiles.is_super_admin`. |
| `private.league_role(league)` | The caller's league role there, or null. |
| `private.team_role(team)` | The caller's team role there, or null. |
| `private.is_league_member(league)` | Has a league role, or a team role on any of its teams, or is a super admin. Decides read access. |
| `private.is_league_staff(league)` | Commissioner or league admin there, or super admin. |
| `private.is_commissioner(league)` | Commissioner there, or super admin. |
| `private.is_team_manager(team)` | Manager of the team, or league staff of its league. |
| `private.is_team_staff(team)` | Manager or team admin of the team, or league staff. |
| `private.is_manager_in_league(league)` | Manager of at least one team in the league (may create players). |
| `private.can_score_game(game)` | League staff, or staff of the game's `scorer_team_id`. |
| `private.can_edit_lineup(game, team)` | The team plays in the game, and the caller is its manager or team admin, or league staff (`private.is_team_staff`). Being the scorer team gives no right to the other team's lineup (since `20261025000900`; before, the scorer edited both). |
| `private.game_is_scheduled(game)` | The game's status is `scheduled`. No longer used by the lineup policies (since `20261025000900`); kept. |
| `private.game_lineup_writable(game, clearing)` | The game's lineup slots may be written: the game is `scheduled`, or `postponed` when `clearing` (a delete), and its season is not archived. Used by the `lineup_slots` policies. |
| `private.roster_player_problem(game, team, player)` | `not_on_roster` when the player has no live, active entry on the team in the game's season, or is soft-deleted; otherwise null. The one roster-eligibility rule, used by `lineup_player_problem` and by `substitute` for the incoming player (D-44). **Security invoker**, like `lineup_player_problem`. |
| `private.lineup_player_problem(game, team, player)` | Why that player may not be in that team's lineup for the game (`not_on_roster`, from `private.roster_player_problem`; `other_lineup`: in the other team's lineup), or null. **Security invoker**, unlike the others: it reads only what the caller's RLS shows, and its callers (`save_lineup`, `start_game`) are members of the game's league. `games_start_guard` calls it too, as its security definer owner. |
| `private.check_game_version(game, expected)` | Not a yes/no helper: raises `40001` ("game changed: expected version X, now Y") when `expected` is not null and differs from the game's `state_version`, otherwise returns nothing. Each scoring RPC calls it right after locking the game row (D-47). **Security invoker**: it runs inside the invoker scoring RPCs, after their lock has shown the caller can see the row. |
| `private.game_local_date(game)` | The game's date in its league's timezone: `(coalesce(scheduled_at, created_at) at time zone leagues.timezone)::date`. Security invoker. `v_pitcher_workload` inlines the same expression. |
| `private.pitcher_game_pitches(game, pitcher)` | Live pitches in that game on plate appearances with that `pitcher_id`, every stint. Security invoker. |
| `private.pitch_limit(game)` | The snapshot's `max_pitches_per_outing` when it is a positive whole number, otherwise null (no limit). Security invoker. |
| `private.pitcher_change_required(game)` | The game is in progress, a limit exists, no plate appearance is open, and the fielding team's pitcher is at or over the limit. Security invoker. |
| `private.pitcher_rest_until(game, pitcher)` | The latest `eligible_to_pitch_on` over the pitcher's other live (not soft-deleted) games with `game_date` on or before this game's local date, when it is after that date; otherwise null. Security invoker. |
| `private.rest_override_reason(game, reason)` | Not a yes/no helper: null for a null reason; otherwise `42501` unless the caller is league staff of the game's league, `22023` unless the reason is 1 to 200 characters after the trim set, and the trimmed reason. Used by `start_game` and `substitute`. |
| `private.record_rest_override(game, team, pitcher, reason)` | Writes the `pitcher_rest_overrides` row when the reason is not null and the pitcher is resting; an existing row is kept. Security invoker, so the insert policy (league staff) applies. |
| `private.can_edit_player(player)` | League staff of the player's league, or manager of a team with an active, live roster entry for the player in the current season. |
| `private.shares_league(user)` | The caller and that user are members of at least one common league (profile visibility). |
| `private.can_issue_invite(user, league, team, role)` | Whether that user may issue that invite. Not executable by clients; used by `create_invite` and `redeem_invite`. |
| `private.caller_can_issue_invite(league, team, role)` | The same, for the caller (used by the `invites` read policy). |
| `private.league_of_game(game)`, `private.league_of_team(team)`, `private.league_of_player(player)`, `private.league_of_ruleset(ruleset)`, `private.league_of_season(season)` | Look up a row's league. The update policies use them to pin `league_id` (the stored value is read, so a changed value fails the `WITH CHECK`). |
| `private.game_of_event(event)`, `private.game_of_play(play)` | Look up a row's game. |

## Row-level security

Every table has row-level security (RLS) turned on, and every policy applies to signed-in users (`authenticated`) only; anonymous visitors see nothing. Policies are written per table and per command (`<table>_select`, `<table>_insert`, `<table>_update`, and `lineup_slots_delete`; the one exception is `profiles_update_self`). The general shape is: **read** if you are a member of the row's league; **write** depending on the table (league staff for league settings, the team's manager for team details and rosters, the game's scorer for game tables, nobody directly for memberships and invites). Update policies repeat the rule in their `WITH CHECK`, so a row cannot be edited into a state the editor could not have made. `games_update`, `teams_update`, `players_update`, `rulesets_update` and `seasons_update` also pin `league_id`, so those rows cannot be moved into another league (the last two since `20261025000100_phase3_carryovers.sql`); `leagues_update` limits `ruleset_id` to the league's own rulesets. On top of RLS, client roles never have DELETE (except `lineup_slots`), TRUNCATE or MAINTAIN privileges, and the guard triggers above add rules RLS cannot express (column-level and state-transition rules). The full who-can-do-what matrix and where each rule is enforced are on the [Permissions](permissions.md) page.

## Seed data

`supabase/seed.sql` runs on every `npx supabase db reset` (local development only). It creates:

- **"MLLB Demo League"** (slug `mllb-demo`) with its `league_accounts` row (free, active).
- One ruleset, "MLLB rules": 6 innings; mercy rule on, 10 runs after the 4th inning; at most 85 pitches per outing; rest ladder 66+ pitches = 4 days, 51+ = 3, 36+ = 2, 21+ = 1. It is the league's current ruleset.
- One current season, named `<current year> Season`.
- One **archived** past season, "2025 Season" (April 1 to July 31, 2025), in which the first four players of each team (jerseys 1 to 4) were rostered on the same team: 20 roster entries.
- Five teams: Tigers (TIG), Hawks (HAW), Bears (BEA), Sharks (SHA), Eagles (EAG), each with colors, a head coach in `team_staff` (Tigers and Hawks also have an assistant coach), and 12 players rostered in the current season with jerseys 1 to 12 and positions P, C, 1B, 2B, 3B, SS, LF, CF, RF, DH, P, EH.
- Six **scheduled** games over the next two weeks at three venues, and one **postponed** game (Hawks at home to the Eagles, three days ago). The home team scores each by default. The Tigers' game tomorrow falls inside their starter's rest.
- One **final** game, yesterday (league-local, 18:00): the Tigers beat the Bears 1-0 at home. It is scored through `start_game`, `record_pitch` and `end_game` with nine-man lineups (jerseys 1 to 9). The Tigers' starter (jersey 1) throws 70 pitches over six innings, so with the seed ladder he may pitch again on yesterday + 5; the Bears' starter throws 61.

**Seed logins.** Every account uses the password `devtest123` and an `@example.test` address. These are local test accounts only.

| Login | Role |
|---|---|
| `super@example.test` | Super admin |
| `commish@example.test` | Commissioner |
| `dev-test1@example.test` | Commissioner (kept for continuity) |
| `leagueadmin@example.test` | League admin |
| `viewer@example.test` | League viewer |
| `manager.<team>@example.test` (tigers, hawks, bears, sharks, eagles) | Manager of that team |
| `scorer.<team>@example.test` (same teams) | Team admin (scorer) of that team |
| `dev-test2@example.test`, `dev-test3@example.test` | No memberships (for onboarding tests) |

## Known gaps and approximations

These are true of the database today. Most were conscious deferrals. Phase 3 Task 1 closed the `league_id` pinning gap, the function-hardening gap and the team-in-game and lineup/substitution same-league gaps. Phase 4 Task 1 (`20261026000100`) closed the player same-league gap on the other scoring rows, the missing roster check on `substitute`'s incoming player, and the `hit_locations` coordinate convention.

**Integrity gaps**

- `plate_appearances.result_event_id` is not pinned to the plate appearance's game (the other event references use composite `(id, game_id)` keys; this one cannot, because its `on delete set null` would null `game_id`).
- No table checks that a player is on the team's roster; the RPCs do. The starting lineup is checked by `save_lineup`, `start_game` and `games_start_guard`, `substitute` checks its incoming player (`private.roster_player_problem`), and the other scoring RPCs take players from the lineup. A direct write by a scorer (see below) is checked only to be in the game's league.
- The `private.*` helpers ignore soft deletion of leagues and teams: members of a soft-deleted league can still read and write it directly (only `my_memberships` hides it). This must be handled before a "delete league" feature ships.
- Supabase's own default privileges for objects created by the `supabase_admin` role still grant everything to `anon` and `authenticated`. This is harmless while every object is created by `postgres`, as all migrations are.

**Writes that rely on convention**

- The scoring RPCs validate plays (bases, outs, batter), but a scorer is also allowed by RLS to write the scoring tables directly. Direct writes skip those validations; the app always uses the RPCs.
- `pitches` rows should never be updated (correct a pitch by undoing it), but nothing enforces this. `plate_appearances.result` is mutable by design.
- `games.scheduled_at` is optional; derived dates fall back to `created_at`. The app sets it.
- `games.ruleset_snapshot` has no shape check. An empty or missing snapshot is filled from the league's current ruleset on insert (`games_snapshot_ruleset`, since `20261025000200_phase3_league_ops.sql`) and taken again at the start (`games_update_snapshot_ruleset`, since `20261025000900`), so app-created games now carry real rules; games created before that migration keep the `{}` the app used to send, and `v_pitcher_workload` shows no rest days for them.

**Statistics approximations**

- **Earned runs** deviate from official scoring rule 9.16: how a runner reached is not considered, inning-extending errors are not reconstructed, and inherited runners are charged to the pitcher on the mound when they score. All three over-count earned runs. Label `er` as approximate in any UI. Since `20261026000300` a run that scores on a passed ball or on an advance on an error (its own `advance_on_error` event, or an advance with reason `passed_ball` or `error` on any play) is unearned without any fielding credit (D-48).
- **Sac fly** is classified from the batted ball type alone (D-49): there is no fielder position yet, so an infield fly marked `fly` that scores a runner counts as a sacrifice fly.
- `plays.runs_scored` is advisory; runs come from `runner_advances`. (`plays.outs_recorded` is authoritative.)
- `double_play` and `triple_play` as a plate appearance result mix what the batter did with how many outs resulted.
- A pitching change in the middle of an at-bat splits that at-bat across two pitchers in `v_pitching_stats` (see the view notes above).
- Season-level batting stats and linescore game totals are not views; clients must sum component counts.

**Not built yet**

- Regulation innings and the mercy rule are stored but not enforced by scoring. The pitch limit and rest days are enforced (`20261026000400`).
- No RPC writes fielding credits or corrections.
- No `pitches.outcome` value for catcher's interference or a pitch-clock violation.
- No index on `roster_entries.player_id` alone, and no partial index on live events; neither matters at current scale.

Closed since the original follow-up list: lineup and half-inning team columns are now tied to the game's teams by trigger, and the "append into another owner's game with a leaked id" hole is gone (inserts into game tables now require the right to score that game).

## Migration history

Migrations run in file-name order. Each file is applied once; later files change earlier objects with `create or replace` or `alter`, never by editing an applied file.

| Migration | Summary |
|---|---|
| `20260918000000_enable_extensions.sql` | Enables `pgcrypto` (UUIDs, password hashing in the seed) and `pgtap` (database tests). |
| `20260918000100_identity_rules_org.sql` | Revokes DELETE, TRUNCATE and MAINTAIN from the client roles' default privileges; `profiles` with the sign-up trigger; `rulesets`, `leagues`, `seasons`, `teams`, `players`, `roster_entries` (single-owner model at the time). |
| `20260918000200_game_setup.sql` | `games`, `half_innings`, `lineup_slots` (the one table with a DELETE grant). |
| `20260918000300_event_spine.sql` | `game_events` (append-only, with its guard trigger), `plate_appearances`, `pitches`; composite same-game keys. |
| `20260918000400_play_resolution.sql` | `plays`, `hit_locations`, `runner_advances`, `fielding_credits`, `substitutions`, `pitching_appearances`. |
| `20260918000500_stats_views.sql` | The stats views (`v_scored_plate_appearances`, `v_play_pitcher`, batting, pitching, fielding, linescore, pitcher workload); final TRUNCATE/MAINTAIN revoke. |
| `20261016000100_scoring_rpcs.sql` | `start_game`, `record_pitch`, `get_game_state` and the `_` helpers; `walk` and `hit_by_pitch` play types. |
| `20261016000200_play_rpcs.sql` | `record_ball_in_play` and `record_free_base`. |
| `20261016000300_undo_sub_end.sql` | `undo_last`, `substitute`, `end_game`; `_lineup` and lineup-aware helpers. |
| `20261016000400_final_fixes.sql` | Undo takes an emptied plate appearance's start with it; a lineup player may come in to pitch. |
| `20261023000100_league_tenancy_schema.sql` | Phase 1 tenancy: clears dev data; `league_id` everywhere; `league_accounts`, `team_staff`, memberships, `invites`; `games.scorer_team_id`; the `private` helpers; same-league and team-in-game triggers; league soft-delete guard; `profiles.is_super_admin`. |
| `20261023000200_role_based_access.sql` | Removes `owner_id` everywhere; per-table role-based RLS policies; recreates the stats views and scoring functions without `owner_id`. |
| `20261023000250_games_update_guard.sql` | Pins `league_id` on game updates; scorers may change only a game's status; a league may only use its own rulesets. |
| `20261023000300_league_membership_rpcs.sql` | `create_league`, `create_invite`, `redeem_invite`, `revoke_invite`, `set_league_role`, `remove_league_member`, `set_team_role`, `remove_team_member`, `my_memberships`. |
| `20261023000400_phase1_hardening.sql` | Invites visible only to those who could issue them; lineups locked after the game starts; scorer status transitions; removing a league member removes their team roles; no-poach roster rule; player/team soft delete for league staff only; plan and status for super admins only. |
| `20261024000100_phase2_db.sql` | Managers roster and edit players only in the current season; `league_members`, `v_invites`, `update_my_profile` and the display-name guard. |
| `20261025000100_phase3_carryovers.sql` | Phase 3 carry-overs: `league_id` pinned on `rulesets` and `seasons` updates; `set_updated_at`, `game_events_append_only`, `games_default_scorer_team` and `handle_new_user` hardened (pinned `search_path`, EXECUTE revoked); same-league triggers for lineup and substitution players; team-in-game triggers for substitutions and pitching appearances. |
| `20261025000200_phase3_league_ops.sql` | Phase 3 league operations: `seasons.archived_at` with `set_current_season`, `archive_season` and `archived_season_guard`; statuses `postponed` and `cancelled`; `games.forfeit_winner_team_id`; the status transition table in `games_update_guard`; `games_snapshot_ruleset` (and a `{}` default for `ruleset_snapshot`); `transfer_player`; `save_lineup`. |
| `20261025000300_league_settings_guard.sql` | `leagues_settings_guard`: league name (1 to 100 characters) and time zone (an exact `pg_timezone_names` name) are checked on every insert (`create_league` included) and on updates that change them; the stored name is trimmed. |
| `20261025000400_ruleset_rules.sql` | The rules editor's checks on `rulesets`: CHECKs `rulesets_mercy_valid`, `rulesets_mercy_run_differential_range` and `rulesets_max_pitches_range`, and the `rulesets_rest_rules_guard` trigger for the rest-day ladder (all `23514`), with a sweep that fails the migration if an existing row has a bad ladder. |
| `20261025000500_team_details_checks.sql` | The team editor's and coaching staff editor's checks (all `23514`): `teams_name_length`, `teams_short_name_length`, `teams_abbreviation_format`; `team_staff_name_length`, `team_staff_title_length`, `team_staff_email_format`, `team_staff_phone_format`. |
| `20261025000600_player_roster_checks.sql` | The player and roster entry editors' checks (all `23514`): `players_first_name_length`, `players_last_name_length` (1 to 40 after trimming) and `roster_entries_jersey_number_format` (null or 1 to 3 digits). The existing position, bats and throws checks are kept; no rights change. |
| `20261025000700_game_venue_check.sql` | The schedule form's check on `games`: `games_venue_length` (null or 1 to 80 characters after trimming, `23514`). No rights change. |
| `20261025000800_reopen_and_lineup_team_guard.sql` | `games_reopen_undo_game_end` (a reopen marks the latest live `game_end` undone) and `games_team_change_guard` (no team change while lineups exist, `55000`). |
| `20261025000900_lineup_eligibility_and_archived_games.sql` | Phase 3 final review fixes: `private.lineup_player_problem` and `private.game_lineup_writable`; `save_lineup` refuses a player not active on the team in the game's season or already in the other lineup (`22023`), and a game in an archived season (`55000`), and lets a postponed game's lineup be cleared; `start_game` refuses a stale lineup or an archived season (`55000`); the `lineup_slots` policies allow a delete on a postponed game and nothing on an archived season's game; trigger `games_archived_start_guard`. The product owner's two rulings: `private.can_edit_lineup` lets each team's staff edit only its own lineup (league staff either), and trigger `games_update_snapshot_ruleset` takes the ruleset snapshot again when a game starts. |
| `20261026000100_phase4_integrity.sql` | Phase 4 integrity carry-overs: `private.roster_player_problem` (used by `private.lineup_player_problem` and `substitute`); `substitute` refuses an incoming player not on the team's roster and enforces the re-entry rule (own starting slot, once); trigger `games_start_guard` (a game starts only through `start_game`'s checks, every writer); unique index `lineup_slots_one_slot_per_player`; player same-league triggers on `plate_appearances`, `runner_advances`, `fielding_credits` and `pitching_appearances`; the `hit_locations` coordinate comments; the JS trim set in the seven trim CHECKs and in `profiles_display_name_guard`, `update_my_profile`, `leagues_settings_guard` and `create_league`; trigger `seasons_rpc_only_guard` (a season's current and archived flags change only through the RPCs). |
| `20261026000200_scoring_version_guard.sql` | Optimistic concurrency (D-47): column `games.state_version` and trigger `game_events_bump_version`; `games_update_guard` refuses any other change of the version (`42501`); `private.check_game_version`; a new last argument `p_expected_version` on `record_pitch`, `record_ball_in_play`, `record_free_base`, `substitute`, `undo_last` and `end_game` (dropped and recreated, a stale version is `40001`); `get_game_state` returns `version`; `save_lineup` takes `p_expected_slots` (a changed lineup is `40001`) and queues saves of one lineup on an advisory lock. |
| `20261026000300_baserunning_events.sql` | Baserunning events (D-48) and the sac fly (D-49): `record_runner_event`; `plays.play_type` gains `advance_on_error` and `runner_advances.advance_reason` gains `caught_stealing` and `pickoff`; a third out on the bases closes the open at-bat as `inning_ended` and `_current_batter` sends that slot up again; `record_ball_in_play` stores a qualifying fly or line out as `sac_fly` and refuses a sent `sac_fly` that is not one (`22023`); `save_lineup` refuses a malformed `p_expected_slots` element with `22023` before the `40001` comparison; `v_batting_stats` gains `sb` and `cs` (runner-only rows have `pa = 0`), `v_pitching_stats` gains `wp` and `bk`, and passed-ball and error-advance runs are unearned. |
| `20261026000400_pitch_rules.sql` | Pitch limit and rest days (D-50, D-51): `private.game_local_date`; `v_pitcher_workload` dates a game on its league-local day and makes `eligible_to_pitch_on` = date + rest + 1; helpers `private.pitcher_game_pitches`, `pitch_limit`, `pitcher_change_required`, `pitcher_rest_until`, `rest_override_reason` and `record_rest_override`; table `pitcher_rest_overrides` with its team-in-game and same-league triggers; trigger `pitching_appearances_rules_guard`; `_ensure_pa` refuses the next batter once a change is required; `start_game` and `substitute` take `p_rest_override_reason`; `game_pitcher_rest`; `get_game_state` adds `pitcher`, `pitch_limit`, `rest_rules` and `pitcher_change_required`. |

## How to change the schema

1. **Add a new migration file**, never edit an applied one: `supabase/migrations/<YYYYMMDD><6-digit counter>_<short_name>.sql`, sorting after the latest file (for example `20261025000100_phase3_seasons.sql`). Redefine existing functions with `create or replace` and existing policies with `drop policy` plus `create policy`.
2. Follow the conventions above: `league_id` or a parent for tenancy, soft delete, text + CHECK, policies `to authenticated`, pinned `search_path`, EXECUTE revoked from `public` and `anon` and granted to `authenticated` for RPCs, revoked from `public`, `anon` and `authenticated` for trigger functions (`service_role` keeps it by the Supabase default).
3. **Rebuild the local database:** `npx supabase db reset` (re-runs every migration and the seed; needs Docker and `npx supabase start`).
4. **Add pgTAP tests** in `supabase/tests/NN_<name>_test.sql` and run `npx supabase test db`.
5. **Regenerate the TypeScript types:** `npx supabase gen types typescript --local > src/lib/database.types.ts`.
6. **Update this page** (the tables, views or functions you changed, and a row in [Migration history](#migration-history)) and the [Permissions](permissions.md) page if access rules moved, in the same change. `npm test` runs `src/lib/__tests__/handbook.test.ts`, which fails if a migration file, a `public` function or a `public` view is missing from this page.

## Sources

- `supabase/migrations/` (all 29 files listed above): the authority for everything on this page
- `supabase/seed.sql`: demo data and logins
- `supabase/tests/`: pgTAP tests for each migration
- `src/lib/database.types.ts`: generated types
- `src/lib/ids.ts`, `src/lib/game-api.ts`: client-side ids, game creation and the `_lineup` call
- `src/lib/coords.ts`: how the app turns taps into zone and landing coordinates
- `docs/superpowers/specs/2026-09-18-baseball-scoring-data-model-design.md`: original design intent
- `docs/superpowers/specs/2026-09-19-schema-followups.md`: original list of gaps (checked against the current SQL)
- `docs/superpowers/specs/2026-10-23-mllb-platform-design.md`: Phase 1 tenancy design
- `docs/HANDOFF.md`: seed logins and deferred items
