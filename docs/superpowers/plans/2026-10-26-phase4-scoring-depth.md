# Phase 4 — Scoring depth and rule enforcement: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** scorers record everything that happens between pitches, and the database enforces the league's rules during play:
- baserunning events (SB, CS, WP, PB, pickoff, balk, DI, advance on error) with undo and stats;
- sac fly auto-classification and passed-ball runs as unearned;
- live pitch counts, a forced change at the limit, rest-day blocks with a recorded staff override;
- regulation and mercy end suggestions;
- an optimistic-concurrency guard on every scoring write.

The plan also closes the Phase 3 carry-overs (`docs/HANDOFF.md` §5).

**Architecture:**
- The database stays the authority. Five migrations, in order: integrity carry-overs; the state-version guard; baserunning events and stats; pitch rules; game completion. Each comes with its own pgTAP file.
- `get_game_state` grows the fields the app needs (`version`, the pitcher's count, the limit, `pitcher_change_required`, `end_reason`), so the app derives nothing about rules itself.
- The app tasks consume those fields: the version on every write, a runner sheet, pitch-count banners, rest overrides and an end-of-game prompt.

**Tech Stack:** Expo SDK 57, expo-router (NativeTabs, `Stack.Protected`), React 19 with the React Compiler, React Query v5, supabase-js 2.116, Postgres 17 with pgTAP.

**Spec:** `docs/superpowers/specs/2026-10-23-mllb-platform-design.md`, "Phase 4 — Scoring depth and rule enforcement" and "Roles and permissions". The carry-overs are in `docs/HANDOFF.md` §5. The current system is in `docs/handbook/`: read `data-model.md` (scoring RPCs, the event spine, Undo, status transitions, `v_pitcher_workload`), `permissions.md` and `architecture.md` ("Scoring a game") before starting a task.

## Global Constraints

- Expo SDK 57. Read https://docs.expo.dev/versions/v57.0.0/ before using any Expo or expo-router API (`AGENTS.md`).
- **The database is the authority on permissions and values.**
  - App gating (`usePermissions`) only hides or disables controls.
  - The DB enforces every value and permission the app validates.
  - Every new write path gets pgTAP tests for each persona it affects: super admin, commissioner, league admin, scorer-team manager, scorer-team team admin, the other team's manager, viewer, and a member of another league.
- **Conventions:**
  - UI primitives come from `src/components/ui.tsx`; colours and spacing from `src/constants/theme.ts` via `useTheme()`; imports use the `@/` alias.
  - Pure logic goes in `src/lib/*.ts`, with tests in `src/lib/__tests__/`.
  - Data hooks go in `src/lib/*-api.ts`.
  - Screen tests go in `src/components/__tests__/`. They mock `expo-router`, `@/lib/supabase`, the api modules and `@/lib/league-context`, and use the personas in `src/test/personas.ts`.
- **Query keys:** league-scoped keys put the league id second (`['seasons', leagueId]`); per-game keys start with the game key (`['game-state', gameId]`).
- **New migrations:**
  - name files `2026102600NN00_<name>.sql`; the first is `20261026000100`;
  - pin `search_path = public, pg_temp` on every function;
  - give callable RPCs EXECUTE for `authenticated` only;
  - revoke EXECUTE on trigger functions from everyone;
  - use text plus CHECK, never enums;
  - use soft delete, never hard delete.
- **Changing an RPC's arguments:** `drop function public.<name>(<old arg types>)`, then `create function` and re-grant. `create or replace` with a new argument list makes an overload. Every new argument has a default, so SQL callers and older tests keep working.
- **Pinned phrases:** RPC message text the app matches is pinned by exact phrase in pgTAP (as D-36 does). Phase 4 pins `pitch limit reached` and `must rest`. The app matches every other refusal by SQLSTATE only.
- **Regenerate types** after each migration: `npx supabase gen types typescript --local > src/lib/database.types.ts`.
- **Every new pure function gets a unit test.** Every new or changed screen gets render tests for its role-gated states: at least a viewer, a scorer (team admin), and league staff.
- **No raw server text on any screen.** Every error shown to a person goes through a `FriendlyError`-aware mapper (`src/lib/friendly-error.ts`). An unmapped error gets the mapper's fallback text, never `error.message`.
- **Respect D-26 and D-27.**
  - Rules come from `games.ruleset_snapshot`, never from the live ruleset.
  - Status moves stay in the `games_update_guard` table.
  - Reopening a game keeps undoing its `game_end` (`games_reopen_undo_game_end`).
- **Keep green:** `npx tsc --noEmit`, `npm run lint`, `npm test`, `npx supabase db reset && npx supabase test db`.
- **Git hygiene:** never `git stash`, reset, checkout or edit files you didn't change. Never read or commit `.env*`.
- **No `String.replace` replacement strings on Markdown.** `$&`, `$1` and `$$` corrupt handbook pages. Edit Markdown with the Edit tool, or use a replacer function.
- **Commits:** use conventional messages (`feat(db): …`, `feat(app): …`, `fix(…): …`), each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Handbook (binding, per `AGENTS.md`):**
  - Each task updates the `docs/handbook/` pages its change affects, in the same commit. The README's "Keeping it current" table says which.
  - `src/lib/__tests__/handbook.test.ts` must stay green: new migrations, `public` functions and `public` views must be in `data-model.md`.
  - A choice someone could question later gets a numbered entry in `decisions.md`. The numbers are pre-assigned per task below, starting at D-44.

## Review Focus

These are the cases most likely to bite real scorers. Each is pinned by the named test.

1. **Third out on the bases mid-at-bat, then Undo.**
   - The batter's at-bat closes as `inning_ended`, and he leads off the next inning with a fresh count.
   - Undo reopens his at-bat with its count intact.

   *Tests: Task 3, `27_baserunning_test.sql` "caught stealing for the third out, then undo"; Task 7, `PitchScreen.test.tsx` "undo after a runner event shows the restored count".*
2. **Pitch limit reached mid-batter.**
   - The pitcher finishes the batter.
   - The next pitch is refused until a pitching change, and undoing the change blocks again.

   *Tests: Task 4, `28_pitch_rules_test.sql` "limit reached mid-batter"; Task 8, `PitchScreen.test.tsx` "outcomes locked when a change is required".*
3. **Mercy end.**
   - With the home team ahead by 10 after the top of the 4th, the game is over without the bottom half.
   - With the away team ahead, it is over only after the bottom half.
   - The scorer is asked once, and declining leaves an "End game" banner.

   *Tests: Task 5, `29_game_completion_test.sql` "end_reason table"; Task 8, `GameOverview.test.tsx` "mercy prompt once".*
4. **Two devices on one game.**
   - A write against a stale version is refused (`40001`) and nothing is written. This includes a second Undo.
   - An in-play draft whose at-bat was already recorded is never re-sent.

   *Tests: Task 2, `26_version_guard_test.sql` "stale version writes nothing"; Task 6, `InPlayScreen.test.tsx` "committed write is explained, not re-sent".*
5. **A rest override is recorded with its reason.**
   - Only league staff may override.
   - The reason is trimmed, 1–200 characters, and stored with who and when.

   *Tests: Task 4, `28_pitch_rules_test.sql` "override per persona"; Task 8, `SubstitutionsScreen.test.tsx` "staff override sends the reason".*
6. **An evening game west of UTC** counts on its league-local date for rest days. *Tests: Task 4, `28_pitch_rules_test.sql` "league-local game date".*

---

### Task 1: DB integrity carry-overs

**Files:**
- Create: `supabase/migrations/20261026000100_phase4_integrity.sql`, `supabase/tests/25_phase4_integrity_test.sql`
- Modify: `docs/handbook/data-model.md`, `docs/handbook/permissions.md`, `docs/handbook/decisions.md`

**Interfaces:**
- Consumes: `private.lineup_player_problem`, `start_game`, `substitute`, `save_lineup`, `games_update_guard`, `set_current_season`, `archive_season`.
- Produces:
  - **`private.roster_player_problem(p_game uuid, p_team uuid, p_player uuid) returns text`**: `'not_on_roster'` or null. It holds the roster half of `lineup_player_problem`, which now calls it. Security invoker, like `lineup_player_problem`.
  - **`substitute`** refuses a `p_player_in` with a roster problem: `22023`, message containing "not active on this team's roster".
  - **`re_entry`:** `p_player_in` must be in this team's starting lineup, at the batting order now held by `p_player_out`, and must not have re-entered already in this game. Otherwise `22023`. Today the DB treats `re_entry` like a pinch hitter; Task 7's control relies on this rule.
  - **Trigger `games_start_guard`** (after update of `status`, `scheduled` → `in_progress`, everyone including the service role). In order, it requires:
    1. a live `game_start` event for the game (`55000`, "start the game with start_game");
    2. a `P` in each lineup (`22023`);
    3. `lineup_player_problem` null for every lineup player (`55000`, "… fix the lineup first").
  - **Unique index `lineup_slots_one_slot_per_player` on `(game_id, team_id, player_id)`.**
  - **Triggers `plate_appearances_players_same_league`** (`batter_id`, `pitcher_id`), **`runner_advances_player_same_league`**, **`fielding_credits_player_same_league`** and **`pitching_appearances_player_same_league`**. Each raises `23514`, matching `lineup_slots_player_same_league`.
  - **`hit_locations` column comments** rewritten to the app's convention: 0–1 across and down the field drawing, origin top left, y down, home plate about (0.5, 1).
  - **The JS trim set in every trim.** Every trim in a CHECK or guard uses the full JS `String.prototype.trim` set as one literal: `E' \t\n\u000b\f\r                 　﻿'`.
    - Checks: `teams_name_length`, `teams_short_name_length`, `team_staff_name_length`, `team_staff_title_length`, `players_first_name_length`, `players_last_name_length`, `games_venue_length`.
    - Functions: `profiles_display_name_guard`, `update_my_profile`, `leagues_settings_guard`, `create_league`.
  - **Trigger `seasons_rpc_only_guard`** (before insert or update on `seasons`). When `auth.uid()` is set and `current_user = 'authenticated'`:
    - an insert with `is_current = true` or a non-null `archived_at` raises `42501`;
    - an update that changes either column raises `42501`, "use set_current_season / archive_season".

    The two RPCs are security definer, so they pass.

- [ ] **Step 1: Write failing pgTAP tests in `25_phase4_integrity_test.sql`**, using the harness and fixtures from `24_lineup_eligibility_test.sql`.
  - **Plain-update start:** a scorer runs `update games set status='in_progress'` on a scheduled game with valid lineups. It raises `55000` "start the game with start_game", even for the commissioner.
    - With a live `game_start` inserted directly but a transferred lineup player, it raises `55000` "fix the lineup first".
    - `start_game` still succeeds on a valid game.
  - **Substitution:** `substitute` with a league player not on the team's roster in the game's season gives `22023` "not active on this team's roster". A rostered bench player succeeds.
  - **Re-entry:**
    - a replaced starter re-entering his own slot succeeds;
    - a non-starter gives `22023`, and so does a starter entering a different slot or re-entering a second time.
  - **Lineup duplicate:** a direct second `lineup_slots` insert of the same player for the same team gives `23505`.
  - **Same league:** another league's player in each of the four tables gives `23514`.
  - **NBSP:** a team name of `E' '` and a venue of `E'　'` give `23514`; a name with an inner NBSP is accepted.
  - **Seasons:** a commissioner's direct `update seasons set is_current = true` gives `42501`, and so does `archived_at = now()`. An insert with `is_current = true` gives `42501`. `set_current_season` and `archive_season` still work.
  - **Coordinates:** `col_description` for `landing_x` contains "top left".
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx supabase db reset && npx supabase test db`.
- [ ] **Step 3: Write the migration.**
  - `start_game` keeps its own pre-checks, which give the first, clearer error.
  - Recreate the CHECKs with `drop constraint` plus `add constraint`.
- [ ] **Step 4: Run the tests and confirm they pass.** Run `npx supabase db reset && npx supabase test db`. Every file must pass.
- [ ] **Step 5: Regenerate the types**, then run `npx tsc --noEmit` and `npm test`.
- [ ] **Step 6: Update the handbook.**
  - `data-model.md`: the new triggers, index and helper; the trim set in each row it changes; the `hit_locations` row with the warning removed; the "Known gaps" items closed (player-league checks, `substitute` roster check, coordinate convention); the migration row.
  - `permissions.md`: seasons' current and archived flags are RPC-only; remove the closed known gap.
  - `decisions.md`:
    - **D-44** "A game starts only through `start_game`'s checks, enforced by trigger; one roster-eligibility helper".
    - **D-45** "Hit locations use the drawing-relative convention", because the app has stored that since Phase 0.
    - **D-46** "`_` scoring helpers stay in `public` for good". It supersedes D-25: they are security invoker, so moving them gains no security, and the move would touch every scoring function and `_lineup`'s client call. Mark D-25 "Superseded by D-46".
- [ ] **Step 7: Commit** as `fix(db): start guard, roster-checked substitutions, player league checks, NBSP trims, RPC-only season flags`.

### Task 2: DB state-version guard

**Files:**
- Create: `supabase/migrations/20261026000200_scoring_version_guard.sql`, `supabase/tests/26_version_guard_test.sql`
- Modify: `supabase/tests/07_*`–`10_*` only where a changed signature breaks a call, `docs/handbook/data-model.md`, `docs/handbook/decisions.md`

**Interfaces:**
- Produces, used by Tasks 3–6:
  - **`games.state_version bigint not null default 0`.**
  - **Trigger `game_events_bump_version`** (after insert, or update of `undone_at`, on `game_events`; security definer). It runs `update games set state_version = state_version + 1 where id = new.game_id`.
    - `games_update_guard` allows a `state_version` change only when `pg_trigger_depth() > 1` (from the bump trigger). Any other change raises `42501` for everyone with `auth.uid()` set.
  - **`private.check_game_version(p_game uuid, p_expected bigint) returns void`.** It raises `40001`, "game changed: expected version X, now Y", when `p_expected` is not null and differs. It is called right after the `for update` lock.
  - **New last argument `p_expected_version bigint default null`** on `record_pitch`, `record_ball_in_play`, `record_free_base`, `substitute`, `undo_last` and `end_game`. `start_game` takes none: a second start already fails with `55000`.
  - **`get_game_state` returns `'version'`**, the game's `state_version`.
  - **`save_lineup(p_game_id, p_team_id, p_slots, p_expected_slots jsonb default null)`.** When `p_expected_slots` is given and the team's current slots, compared as a set of `{batting_order, player_id, fielding_position}`, differ, it raises `40001` "lineup changed".

- [ ] **Step 1: Write failing tests in `26_version_guard_test.sql`.**
  - The version increments on a pitch, a ball in play, a free base, a substitution, an undo and the end.
  - **"stale version writes nothing":** take version v, then `record_pitch(…, v)` succeeds. A second `record_pitch(…, v)` gives `40001`, and the live event count is unchanged. `undo_last(…, v)` after another write gives `40001`, and nothing more is undone.
  - A null version skips the check.
  - A scorer's direct `update games set state_version = 99` gives `42501`.
  - **`save_lineup`:** with a stale `p_expected_slots` it gives `40001` and the stored lineup is unchanged; with the matching set it succeeds.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx supabase db reset && npx supabase test db`.
- [ ] **Step 3: Write the migration.** Drop and recreate each changed RPC, starting from its latest definition (the newest migration that defines it).
- [ ] **Step 4: Run the tests and confirm they pass.** Every file must pass.
- [ ] **Step 5: Regenerate the types**, then run `npx tsc --noEmit` and `npm test`.
- [ ] **Step 6: Update the handbook.**
  - `data-model.md`: the column, the trigger, the helper, the new arguments, `version` in `get_game_state`, `40001` in the error-code table, and the migration row.
  - `decisions.md`, **D-47** "Optimistic concurrency by a per-game state version":
    - a trigger bumps it, so no write path can forget;
    - `40001` is the SQLSTATE for "retry on fresh data";
    - lineups compare slot sets, so one team's save never blocks the other team's;
    - the app sends the version its input began from (Task 6).
- [ ] **Step 7: Commit** as `feat(db): optimistic-concurrency state version on scoring RPCs and save_lineup`.

### Task 3: DB baserunning events, sac fly, earned runs, stats

**Files:**
- Create: `supabase/migrations/20261026000300_baserunning_events.sql`, `supabase/tests/27_baserunning_test.sql`
- Modify: `docs/handbook/data-model.md`, `docs/handbook/overview.md` (glossary: each event kind, sac fly), `docs/handbook/decisions.md`

**Interfaces:**
- Consumes: Task 2's version guard.
- Produces, used by Task 7:
  - **CHECK changes:**
    - `plays.play_type` gains `advance_on_error`;
    - `runner_advances.advance_reason` gains `caught_stealing` and `pickoff`.
  - **`public.record_runner_event(p_game_id uuid, p_kind text, p_advances jsonb, p_expected_version bigint default null) returns jsonb`** (the game state). Security invoker; scorer only.
    - **`p_kind`** is one of `stolen_base`, `caught_stealing`, `wild_pitch`, `passed_ball`, `pickoff`, `balk`, `defensive_indifference`, `advance_on_error`.
    - **`p_advances`** is an array of `{runner_id, from_base 1–3, to_base 2–4 | null, is_out}`. Runners not listed stay put.
    - **Common rules** (`22023` for each):
      - the game is in progress (`55000` otherwise);
      - each runner is on its `from_base` now; no runner is listed twice;
      - a safe runner moves forward; no two runners end on one base, counting runners who stay;
      - outs before plus outs on the event are at most 3.
    - **Per kind:**
      - `stolen_base`, `wild_pitch`, `passed_ball`, `defensive_indifference`, `advance_on_error`: at least one row, all safe.
      - `caught_stealing`, `pickoff`: exactly one row, and it is out.
      - `balk`: one row per runner on base, each moving exactly one base, none out.
    - **Writes:**
      - one `baserunning` event in the current half;
      - one `plays` row: `play_type = p_kind`, `plate_appearance_id` null, `outs_recorded` = the outs;
      - one `runner_advances` row per runner, with its `out_number`. The reason is the kind: `steal`, `caught_stealing`, `wild_pitch`, `passed_ball`, `pickoff`, `balk`, `defensive_indifference` or `error`.
    - **On the third out:** if a plate appearance is open, close it with result `inning_ended` and this event as its result event. Then call `_advance_half_if_three_outs`.
  - **`_current_batter`:** when the batting team's last plate appearance ended `inning_ended`, that same slot bats next. Remove the "no RPC closes … `inning_ended`" comments in the migration.
  - **`undo_last`:** a `baserunning` event is undone alone, with its `inning_end` when it made the third out. Its at-bat reopens because the result event is undone. Change the code only if the tests show the existing path fails.
  - **Sac fly in `record_ball_in_play`:**
    - The result is stored as `sac_fly` when all of these hold: `p_result` is `flyout` or `lineout`; the batted ball type is `fly` or `line`; there were fewer than 2 outs before the play; exactly one out on the play, the batter's; and at least one non-batter runner is safe at 4.
    - A sent `sac_fly` that fails those conditions gives `22023`, "a sacrifice fly needs a run to score with fewer than two out".
  - **Views** (append columns only; `create or replace view` can't reorder):
    - `v_pitching_stats`: `er` also treats as unearned a run whose play type is `passed_ball` or `advance_on_error`, or whose `advance_reason` is `passed_ball` or `error`. New columns `wp` and `bk` count live `wild_pitch` and `balk` plays charged through `v_play_pitcher`.
    - `v_batting_stats`: new columns `sb` (safe rows on `stolen_base` plays) and `cs` (out rows on `caught_stealing` plays). A runner with a steal but no plate appearance gets a row with `pa = 0`.

- [ ] **Step 1: Write failing tests in `27_baserunning_test.sql`.**
  - **Per persona:**
    - commissioner, league admin, scorer-team manager and team admin record a stolen base;
    - the other team's manager, a viewer and another league's member get `P0002`.
  - **Per kind:** one valid and one refused example each. For example: a CS with two out rows, a balk that leaves a runner behind, a steal of an occupied base, a backward move.
  - **"caught stealing for the third out, then undo":**
    1. With 2 out and a 2–1 count, the runner on first is caught stealing.
    2. The at-bat is `inning_ended`, `inning_end` is written, the half flips, and that batter is `batter` when his team next bats, with 0–0.
    3. Undo gives 2 out, the runner back on first, the same batter with 2–1 and `pa_open` true.
  - **Runs:** a runner scoring on a wild pitch counts in the linescore and in `get_game_state` `score`.
  - **Sac fly:**
    - 1 out, runner on third, a flyout of type `fly`, the runner scoring: stored `sac_fly`, `sf = 1`, `ab = 0`, `rbi = 1`;
    - the same with 2 out: stored `flyout`;
    - `p_result = 'sac_fly'` with no run scoring: `22023`.
  - **Earned runs:** a run scoring on a passed ball is in `r` and not in `er`. A wild-pitch run is earned.
  - **Stats:** `sb` and `cs` for the runner; `wp` and `bk` for the pitcher on the mound.
  - **Version:** `record_runner_event` with a stale version gives `40001`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx supabase db reset && npx supabase test db`.
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run the tests and confirm they pass.** Every file must pass.
- [ ] **Step 5: Regenerate the types**, then run `npx tsc --noEmit` and `npm test`.
- [ ] **Step 6: Update the handbook.**
  - `data-model.md`:
    - the RPC row;
    - the `baserunning` row in "Which event carries what";
    - the Undo section;
    - the new CHECK values, the view columns and the earned-run note;
    - "Not built yet" without baserunning;
    - the migration row.
  - `overview.md`: the glossary.
  - `decisions.md`:
    - **D-48** "One kind per runner event; a mixed play is two events". A third out on the bases ends the at-bat as `inning_ended`, and that batter leads off next time. An error advance is its own play type, so its run is unearned without fielding credits.
    - **D-49** "Sac fly is classified by the server". The test is an outfield-type batted ball (`fly`/`line`) caught for the only out, with fewer than two out and a run scoring. The trade-off: there is no fielder position yet, so an infield fly marked `fly` could qualify.
- [ ] **Step 7: Commit** as `feat(db): record_runner_event, sac fly classification, SB/CS/WP/BK and unearned passed-ball runs`.

### Task 4: DB pitch rules — counts, limit, rest, override

**Files:**
- Create: `supabase/migrations/20261026000400_pitch_rules.sql`, `supabase/tests/28_pitch_rules_test.sql`
- Modify: `supabase/seed.sql`, `docs/handbook/data-model.md`, `docs/handbook/permissions.md`, `docs/handbook/decisions.md`

**Interfaces:**
- Consumes: Task 2's arguments on `substitute`, and `start_game`.
- Produces, used by Task 8:
  - **`private.game_local_date(p_game uuid) returns date`:** `(coalesce(scheduled_at, created_at) at time zone leagues.timezone)::date`.
  - **`v_pitcher_workload`** (same columns):
    - `game_date` is `game_local_date`;
    - `eligible_to_pitch_on = game_date + rest_days_required + 1`. Rest days are full calendar days off, as Little League counts them; pitching today blocks any other game today.
  - **`private.pitcher_game_pitches(p_game uuid, p_pitcher uuid) returns int`:** live pitches with `pa.pitcher_id = p_pitcher` in that game, all stints.
  - **`private.pitch_limit(p_game uuid) returns int`:** `ruleset_snapshot->>'max_pitches_per_outing'`, or null.
  - **`private.pitcher_change_required(p_game uuid) returns boolean`:** a limit exists, the fielding team's current pitcher is at or over it, and no plate appearance is open.
  - **`private.pitcher_rest_until(p_game uuid, p_pitcher uuid) returns date`:** the latest `eligible_to_pitch_on` over that pitcher's other games with `game_date <= game_local_date(p_game)`, when it is after `game_local_date(p_game)`; otherwise null. Security invoker.
  - **Table `pitcher_rest_overrides`:**
    - columns `id`, `game_id`, `team_id`, `pitcher_id`, `reason` (CHECK: 1–200 characters after the Task 1 trim set), `created_by` (default `auth.uid()`), `created_at`;
    - unique `(game_id, pitcher_id)`;
    - team-in-game and same-league triggers;
    - RLS: select for league members; insert for `private.is_league_staff` of the game's league; no update or delete grants.
  - **Trigger `pitching_appearances_rules_guard`** (before insert, everyone):
    - `pitcher_rest_until` is not null and there is no override row: `55000`, "pitcher … must rest: eligible on YYYY-MM-DD";
    - `pitcher_game_pitches` is at least `pitch_limit`: `55000`, "pitch limit reached".
  - **`_ensure_pa`:** before opening a plate appearance, when `pitcher_change_required` is true, raise `55000` "pitch limit reached: change pitchers before the next batter". This covers pitches, balls in play and both free bases. Runner events are never blocked.
  - **`start_game(p_game_id, p_rest_override_reason text default null)`** and **`substitute(…, p_rest_override_reason text default null)`** (pitching changes only):
    - a non-null reason from a caller who isn't league staff gives `42501`;
    - a reason that is blank after trimming, or over 200 characters, gives `22023`;
    - otherwise, insert an override row for each incoming pitcher who is resting, before the appearance. A reason for a pitcher who isn't resting writes nothing.
  - **`public.game_pitcher_rest(p_game_id uuid) returns table(team_id uuid, player_id uuid, eligible_on date)`:** players active on either team's roster in the game's season for whom `pitcher_rest_until` is not null. Security invoker; league members.
  - **`get_game_state` adds:**
    - `'pitcher'`: `{player_id, pitches}` for the fielding team's current pitcher, or null;
    - `'pitch_limit'`;
    - `'rest_rules'`: the snapshot ladder, or `[]` when malformed;
    - `'pitcher_change_required'`.
  - **Seed:** a `final` game yesterday, league-local, Tigers at home to the Bears.
    - It is built with `start_game`, `record_pitch` loops and `end_game`.
    - The Tigers' starter (jersey 1, P) throws 70 pitches, so with the seed ladder he can pitch again on yesterday + 5.
    - Make sure a scheduled Tigers game falls within the next 3 days, adding one if needed.

- [ ] **Step 1: Write failing tests in `28_pitch_rules_test.sql`.**
  - **"league-local game date":** in an `America/Los_Angeles` league, a game at 19:00 local on 2026-06-10 (02:00 UTC on the 11th) has `game_date` 2026-06-10.
  - **Workload:** 70 pitches on the 10th give `eligible_to_pitch_on` 2026-06-15. A start on the 14th is refused with `55000` "must rest"; the 15th is allowed.
  - **"limit reached mid-batter"** (limit 85):
    1. The 85th pitch is a ball with a 2–1 count; the at-bat continues.
    2. The 86th pitch is still accepted, and the at-bat ends.
    3. The next `record_pitch` gives `55000` "pitch limit reached", and so does an intentional walk.
    4. A stolen base is still accepted.
    5. After a pitching change, pitches are accepted again; after undoing the change, the next pitch is refused again.
    6. Bringing the same pitcher back in gives "pitch limit reached".
  - **"override per persona":**
    - the commissioner and league admin start with a reason padded with spaces; the row stores the trimmed reason, `created_by` and the pitcher;
    - the scorer-team manager and team admin with a reason get `42501`;
    - a viewer gets `P0002`;
    - a blank reason gives `22023`, and so does a 201-character one;
    - a direct insert into `pitcher_rest_overrides` by a team admin is refused by RLS;
    - a pitching change to a resting pitcher with a staff reason succeeds.
  - **`game_pitcher_rest`** lists the resting starter with his date, and a viewer can read it.
  - **`get_game_state`:** `pitcher.pitches` matches `v_pitcher_workload.pitches_thrown`, `pitch_limit` is 85, and `pitcher_change_required` flips as above.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx supabase db reset && npx supabase test db`.
- [ ] **Step 3: Write the migration, then update the seed.**
- [ ] **Step 4: Run the tests and confirm they pass.** Every file must pass.
- [ ] **Step 5: Regenerate the types**, then run `npx tsc --noEmit` and `npm test`.
- [ ] **Step 6: Update the handbook.**
  - `data-model.md`:
    - the table, the trigger, the helpers, the RPC changes, `game_pitcher_rest` and the `get_game_state` fields;
    - the `v_pitcher_workload` row, with the UTC-date gap removed;
    - the `rulesets` row: the rules are now enforced;
    - the seed's final game;
    - the migration row.
  - `permissions.md`: a new "Override a pitcher's rest" row (league staff, enforced by RLS and the RPC check).
  - `decisions.md`:
    - **D-50** "The pitch limit counts a pitcher's whole game and lets him finish the batter". It is enforced when the next at-bat opens and when a pitcher enters. The app warns 10 pitches before the limit.
    - **D-51** "Rest is checked on the league-local date, as full calendar days off". It is enforced by a `pitching_appearances` trigger. A league-staff override is a row with a reason, so it shows in the record and covers re-entry after an undo.
- [ ] **Step 7: Commit** as `feat(db): pitch limit and rest-day enforcement with recorded staff override`.

### Task 5: DB game completion — end suggestion and forfeiting a started game

**Files:**
- Create: `supabase/migrations/20261026000500_game_completion.sql`, `supabase/tests/29_game_completion_test.sql`
- Modify: `docs/handbook/data-model.md`, `docs/handbook/permissions.md`, `docs/handbook/decisions.md`, `docs/handbook/overview.md` (glossary: mercy rule, regulation game)

**Interfaces:**
- Produces, used by Task 8:
  - **`private.game_end_reason(p_game uuid) returns text`:** `'mercy'`, `'regulation'` or null; null unless the game is `in_progress`. Read from the snapshot:
    - R = `regulation_innings` (6 when missing);
    - mercy is on only when `mercy_rule_enabled` is true; D = `mercy_run_differential`, A = `mercy_after_inning`.

    With h and a the home and away runs, "the X half of inning N is over" means it has a live `inning_end`:
    - **mercy** (checked first): either h − a ≥ D and the top half of some inning ≥ A is over; or a − h ≥ D and the bottom half of some inning ≥ A is over.
    - **regulation:** either the current half is the bottom of an inning ≥ R and h > a (this covers a walk-off and the home team leading after the top half); or the bottom of an inning ≥ R is over and h ≠ a.
    - A tie after regulation gives null (extra innings).
  - **`get_game_state` adds `'end_reason'`.** Nothing is ever auto-ended: `end_game` is unchanged, and scoring goes on if the scorer declines.
  - **`games_update_guard` transitions:** `in_progress`, `suspended` and `final` gain → `forfeited`, for league staff only, with the winner set in the same update.
    - Events are kept, and no `game_end` is written or undone.
    - `forfeited` still has no way out (D-27).

- [ ] **Step 1: Write failing tests in `29_game_completion_test.sql`.**
  - **"end_reason table"**, with R = 6, D = 10 and A = 4. Build each case with scoring RPCs: score runs with home runs, outs with strikeouts.
    - home 10–0 after the top of the 4th: `mercy`;
    - home 10–0 after the top of the 3rd: null;
    - away 10–0 after the top of the 4th: null; after the bottom of the 4th: `mercy`;
    - home 12–2 reached mid-bottom of the 4th: `mercy`;
    - 3–2 home after the top of the 6th: `regulation`;
    - 2–3 after the top of the 6th: null; home takes a 4–3 lead mid-bottom of the 6th: `regulation`;
    - 3–3 after the bottom of the 6th: null;
    - away 4–3 after the bottom of the 7th: `regulation`;
    - mercy off: null at 15–0;
    - a final game: null.
  - **Forfeit:** commissioner and league admin forfeit an in-progress game, a suspended one and a final one. The events are kept, and `record_pitch` afterwards gives `55000`. A scorer gets `42501`. No winner gives `23514`. `forfeited` → `in_progress` gives `23514`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx supabase db reset && npx supabase test db`.
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run the tests and confirm they pass.** Every file must pass.
- [ ] **Step 5: Regenerate the types**, then run `npx tsc --noEmit` and `npm test`.
- [ ] **Step 6: Update the handbook.**
  - `data-model.md`: `end_reason`, the transition table, and the migration row.
  - `permissions.md`: forfeiting a started game is staff only.
  - `overview.md`: the glossary.
  - `decisions.md`:
    - **D-52** "The server suggests the end; only the scorer ends the game". It gives the mercy and regulation definitions above. The trade-off: a scorer can keep scoring past a mercy end.
    - **D-53** "A started or final game can be forfeited by league staff; its plays are kept". This revises D-27's trade-off: how standings and stats treat them is Phase 5's call.
- [ ] **Step 7: Commit** as `feat(db): end-of-game suggestion and forfeiting a started game`.

### Task 6: App — versioned writes, friendly scoring errors, substitution timeout, in-play draft

**Files:**
- Modify:
  - `src/lib/game-state.ts`: `version: number`, parsed strictly.
  - `src/lib/scoring-errors.ts`.
  - `src/lib/game-api.ts`: each write takes `expectedVersion`; `useSubstitute` and `useEndGame` move onto `useStateMutation` with `withTimeout`; `useSaveLineup` takes `expectedSlots`.
  - `src/lib/substitution.ts`: its error mapper becomes `FriendlyError`-aware.
  - `src/app/game/[id]/pitch.tsx`, `in-play.tsx`, `substitutions.tsx`, `index.tsx` (End game), `lineup.tsx`.
- Test: `src/lib/__tests__/scoring-errors.test.ts` (create), `game-state.test.ts`, `game-api.test.ts`, `substitution.test.ts`, `src/components/__tests__/InPlayScreen.test.tsx`, `PitchScreen.test.tsx`, `SubstitutionsScreen.test.tsx`, `LineupScreen.test.tsx`
- Modify: `docs/handbook/architecture.md`, `docs/handbook/decisions.md` (complete D-47's app half)

**Interfaces:**
- Consumes: Task 2's arguments and `version`; the `55000` phrases from Task 4.
- Produces:
  - **`scoringErrorMessage(error: unknown): string`** in `scoring-errors.ts`:
    - a `FriendlyError` or `ScoringTimeoutError`: its own message;
    - `40001`: `STALE_STATE_MESSAGE` = "This game changed on another device, or your last tap already went through. The screen now shows the latest; check it before trying again.";
    - `55000` with "pitch limit reached": "Pitch limit reached. Make a pitching change before the next batter.";
    - `55000` with "must rest": "That pitcher must rest today. Only league staff can override.";
    - any other `55000`: "This game isn't being scored right now.";
    - `22023`: "That play isn't possible from the current situation. Check the runners and try again.";
    - `P0002` or `42501`: "You can't score this game.";
    - anything else: "Couldn't reach the server. " + `CHECK_COUNT_HINT`.

    `scoringErrorText` uses it. Every `` `Could not … ${messageOf(error)}` `` in a scoring write goes.
  - **Write signatures:** `recordPitch(gameId, outcome, zone, expectedVersion: number)`, and the same last argument on `recordFreeBase`, `recordBallInPlay`, `undoLast`, `substitute` and `endGame`. Each hook's vars gain `expectedVersion`. **The screen passes the version its input began from** (choice: reading the cache at send time would let a stale draft through after a background refetch).
  - **`useSaveLineup(gameId, teamId)`** vars `{ slots, expectedSlots }`. `40001` maps to "Someone else changed this lineup. Reload it and redo your changes."
  - **In-play:** `InPlayForm` captures `state.version` on mount as `draftVersion`.
    - After a failed write, if the refetched `version` equals `draftVersion`, the draft is kept as it was.
    - If it differs, the form is replaced by the panel "This at-bat changed while it was being sent. It may already be recorded.", with "Back to game" and "Start over" (a remount, with a fresh draft and version). The draft is never re-sent.

- [ ] **Step 1: Write failing unit tests.**
  - `scoring-errors.test.ts`: every branch above, including a raw `Error('boom')` giving the fallback and never "boom".
  - `game-state.test.ts`: a missing `version` fails parsing.
  - `game-api.test.ts`:
    - each write sends `p_expected_version`;
    - "40001 refetches and shows the changed-elsewhere text";
    - `useSubstitute` times out after `SCORING_TIMEOUT_MS` and refetches the game state before settling.
- [ ] **Step 2: Write failing screen tests.**
  - `InPlayScreen.test.tsx`:
    - "keeps the draft after a failed write that did not commit";
    - "committed write is explained, not re-sent": the refetched version differs, the panel shows, and the mutation was called once.
  - `PitchScreen.test.tsx`: a pitch sends the displayed version.
  - `SubstitutionsScreen.test.tsx`: the timeout text.
  - `LineupScreen.test.tsx`: the save sends `expectedSlots`, and `40001` shows its message.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests.** Run the focused tests, then `tsc`, `lint` and `npm test`.
- [ ] **Step 5: Update the handbook.**
  - `architecture.md`: "If a scoring write fails or hangs", with the substitution caveat removed; the version on every write; the in-play rule; the `friendly-error.ts` row (the scoring mappers now use it).
  - `decisions.md`: D-47, the app half.
- [ ] **Step 6: Commit** as `feat(app): versioned scoring writes, friendly scoring errors, substitution timeout`.

### Task 7: App — runner sheet, foul tip, re-entry, baserunning in the box score

**Files:**
- Create: `src/lib/runner-events.ts`, `src/app/game/[id]/runners.tsx` (modal in the game stack, wrapped in `ScoringGuard`)
- Modify:
  - `src/app/game/[id]/_layout.tsx` and `pitch.tsx`: a "Runners…" button, disabled with no runners on base; a "Foul tip" button.
  - `src/lib/game-api.ts`: `useRecordRunnerEvent`; `BallInPlayArgs.battedBallType` feeds sac fly.
  - `src/lib/advances.ts`: `buildAtBat(result, advances, outsBefore, battedBallType)`, with `finalResult` returning `sac_fly`.
  - `src/lib/substitution.ts` and `src/app/game/[id]/substitutions.tsx`: `re_entry`.
  - `src/lib/box-score.ts` and `src/components/BoxScoreTables.tsx`: the stat columns and notes.
- Test: `src/lib/__tests__/runner-events.test.ts`, `advances.test.ts`, `substitution.test.ts`, `box-score.test.ts`, `src/components/__tests__/RunnersScreen.test.tsx`, `PitchScreen.test.tsx`, `SubstitutionsScreen.test.tsx`, `BoxScoreScreen.test.tsx`
- Modify: `docs/handbook/architecture.md`, `docs/handbook/overview.md`, `docs/handbook/decisions.md`

**Interfaces:**
- Consumes: Task 3's `record_runner_event`, the stat columns and the sac fly rule; Task 6's `expectedVersion` and `scoringErrorMessage`.
- Produces:
  - **`RunnerEventKind`** and **`RUNNER_EVENT_KINDS`** (value and label): Stolen base, Caught stealing, Wild pitch, Passed ball, Pickoff, Balk, Defensive indifference, Advance on error.
  - **`RunnerMove = { runner_id: string; from_base: 1 | 2 | 3; to_base: 2 | 3 | 4 | null; is_out: boolean }`.**
  - **`suggestRunnerMoves(kind, runners: RunnerIds): RunnerMove[]`:**
    - SB: the lead runner whose next base is open moves up one;
    - CS and pickoff: the lead runner is out;
    - balk: every runner moves up one (the rows are locked);
    - WP, PB, DI and error: every runner moves up one, lead runner first.
  - **`runnerEventProblem(kind, moves, outsBefore): string | null`:** the exact mirror of Task 3's rules, with plain text.
  - **`useRecordRunnerEvent(gameId)`**, vars `{ kind, moves, expectedVersion }`. It is a `useStateMutation`.
  - **`isSacFly(result, battedBallType, advances, outsBefore): boolean`**, mirroring D-49. The banner then reads "Sac fly".
  - **`reEntryOptions(starting: LineupEntry[], current: LineupEntry[], reEntered: ReadonlySet<string>)`** returns `{ playerIn, playerOut, battingOrder }[]`: a starter not in the current lineup and not yet re-entered, back into his own slot. This mirrors Task 1's `re_entry` rule.
  - **`baserunningNotes(lines)`:** `{ sb: string | null; cs: string | null; wp: string | null; bk: string | null }`, for example "SB: Ruiz 2, Kim". They show under the tables, so the tables get no wider at 375 pt.

- [ ] **Step 1: Write failing unit tests.**
  - `suggestRunnerMoves` for each kind with runners on first and third.
  - `runnerEventProblem` refusals: two outs on a CS; a balk row that doesn't move; a steal of an occupied base; more than 3 outs.
  - `isSacFly`: the D-49 cases.
  - `reEntryOptions`: a starter who was replaced; one already re-entered; a non-starter excluded.
  - `baserunningNotes`.
- [ ] **Step 2: Write failing screen tests.**
  - **Runners screen:**
    - a viewer gets the `ScoringGuard` notice;
    - a team admin picks Caught stealing, which sends `{kind, moves, expectedVersion}` and returns to the pitch screen;
    - a blocked move shows its problem text and disables Confirm.
  - **Pitch screen:**
    - "Runners…" is disabled with the bases empty;
    - "Foul tip" sends `foul_tip`;
    - "undo after a runner event shows the restored count": mock the state sequence from Task 3's undo case.
  - **Substitutions:** re-entry lists only the options from `reEntryOptions`.
  - **Box score:** the SB and WP notes render.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests.** Run the focused tests, then `tsc`, `lint` and `npm test`.
- [ ] **Step 5: Update the handbook.**
  - `architecture.md`: the runner-event flow under "Scoring a game", the `runners` route, the new modules.
  - `overview.md`: the foul tip and re-entry are now offered.
  - `decisions.md`, **D-54** "No pitch-less Walk button". Ball four already records a walk; a walk without pitches would under-count the pitch limit and rest that Task 4 enforces. This closes the "walk control" carry-over.
- [ ] **Step 6: Commit** as `feat(app): runner sheet, foul tip, re-entry and baserunning notes`.

### Task 8: App — pitch-count banners, forced change, rest overrides, end prompt, forfeit

**Files:**
- Create: `src/lib/pitch-rules.ts`, `src/components/PitchCountBanner.tsx`, `src/components/EndGameBanner.tsx`
- Modify:
  - `src/lib/game-state.ts`: `pitcher`, `pitch_limit`, `rest_rules`, `pitcher_change_required`, `end_reason`.
  - `src/lib/game-api.ts`: `useGamePitcherRest`, `useRestOverrides`; start and substitute take `restOverrideReason?`.
  - `src/app/game/[id]/pitch.tsx`, `index.tsx`, `substitutions.tsx` (accepts `?teamId=&type=pitching_change`).
  - `src/components/ScheduledGameLineups.tsx` and `GameScheduleActions.tsx`.
  - `src/lib/schedule.ts`: `allowedStatusActions` adds `forfeit` for `in_progress`, `suspended` and `final`.
- Test: `src/lib/__tests__/pitch-rules.test.ts`, `game-state.test.ts`, `schedule.test.ts`, `src/components/__tests__/PitchScreen.test.tsx`, `GameOverview.test.tsx`, `SubstitutionsScreen.test.tsx`, `ScheduledGameScreen.test.tsx`
- Modify: `docs/handbook/architecture.md`, `docs/handbook/permissions.md`, `docs/handbook/testing.md`, `docs/handbook/decisions.md` (complete D-52's app half)

**Interfaces:**
- Consumes: Task 4's state fields, `game_pitcher_rest`, `pitcher_rest_overrides` and the override arguments; Task 5's `end_reason` and forfeit transitions; `usePermissions().canManageLeague` and `canScoreGame`; `confirmAction`.
- Produces:
  - **`PITCH_WARNING_MARGIN = 10`.**
  - **`pitchCountStatus(pitches, limit): 'none' | 'ok' | 'warning' | 'limit'`:** `none` when there is no limit; `warning` from limit − 10; `limit` at the limit or over.
  - **`restDaysFor(pitches, ladder): number`:** the first tier whose `min_pitches` ≤ pitches, otherwise 0.
  - **`pitchBannerText(status, pitches, limit, restDays)`.** The copy:
    - warning: "Pitch count 78 of 85 · 7 left · 4 days' rest if he stops now";
    - limit: "Pitch limit reached (85). Finish this batter, then change pitchers.";
    - change required: "Change pitchers before the next batter."
  - **`shouldPromptEnd(prev: GameState | undefined, next: GameState): boolean`:** true only when `prev?.end_reason` is null and `next.end_reason` is not.
  - **`endPromptCopy(reason, score, teams)`:**
    - mercy: "Mercy rule: <team> leads <x>–<y>. End the game?";
    - regulation: "Regulation complete: <team> wins <x>–<y>. End the game?"
  - **`useGamePitcherRest(gameId)`**, key `['pitcher-rest', gameId]`. Invalidate it on start, substitution and undo.
  - **`useRestOverrides(gameId)`**, key `['rest-overrides', gameId]`.
  - **Behaviour:**
    - **Pitch screen:** `PitchCountBanner` shows when the status isn't `ok` or `none`. When `pitcher_change_required` is true, the outcome buttons are disabled and the banner offers "Pitching change", which opens substitutions preselected.
    - **Pitching change:** resting pitchers carry "Can pitch on <date>" (`eligible_on`, in the league's zone).
      - Non-staff can't pick them.
      - League staff can, and then must enter a reason (1–200 characters after trim, checked before sending) that is sent as `restOverrideReason`.
    - **Start game:** if a lineup's P is resting, non-staff see Start disabled with "<name> can't pitch until <date>. Change the pitcher, or ask league staff to override."; staff get the same reason field in the start confirmation.
    - **Overview:** it lists rest overrides for everyone: "Rest override: <pitcher> — <reason>". When `shouldPromptEnd` is true for a scorer, it shows `confirmAction` with `endPromptCopy`, and confirming calls `useEndGame`. While `end_reason` is set, `EndGameBanner` shows the same copy with an "End game" button. The pitch screen shows the banner too.
    - **Forfeit on a started game:** confirmation copy "Forfeit this game? The plays recorded so far are kept, but it can't be scored or reopened."

- [ ] **Step 1: Write failing unit tests.**
  - `pitchCountStatus` at 74, 75, 84, 85 and 90 with a limit of 85, and with no limit.
  - `restDaysFor` with the seed ladder at 20, 21, 65 and 66.
  - `shouldPromptEnd`, every transition.
  - `endPromptCopy`.
  - `allowedStatusActions`: forfeit on `in_progress`, `suspended` and `final`, staff only.
  - The parser accepts and requires the new fields.
- [ ] **Step 2: Write failing screen tests.**
  - **Pitch screen:** "outcomes locked when a change is required"; the warning banner text at 78 of 85.
  - **Overview, "mercy prompt once":** after a write that sets `end_reason`, the prompt shows once; declining leaves `EndGameBanner`; a viewer gets no prompt and no banner.
  - **Substitutions, "staff override sends the reason":** a team admin can't pick a resting pitcher; the commissioner can, and only with a reason.
  - **Scheduled game:** a resting starter blocks the scorer's Start.
  - **Overview:** the rest overrides list renders.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests.** Run the focused tests, then `tsc`, `lint` and `npm test`.
- [ ] **Step 5: Update the handbook.**
  - `architecture.md`: the pitch rules and end-of-game flows.
  - `permissions.md`: the override UI row.
  - `testing.md`: the manual checks. A seeded resting Tigers starter is blocked; a mercy game ends early.
  - `decisions.md`: D-52, the app half (prompt once, banner after).
- [ ] **Step 6: Commit** as `feat(app): pitch-count banners, forced pitching change, rest overrides and end-of-game prompt`.

### Task 9: App carry-over cleanup and deferrals

Small, independent fixes, reviewed as one unit.

**Files:** as listed per item, plus their tests and the handbook pages that describe them.

- [ ] **Step 1: Fix each item with a test that fails first.**
  1. **Archived season:** a scheduled game in an archived season shows neither "Edit lineup" nor "Start game", only "This season is archived." `GameTeams` gains `seasonArchived`. Test in `ScheduledGameScreen.test.tsx`.
  2. **Games list:** key `GamesList` by season id, so switching season re-scrolls to that season's first upcoming section. Test in `GamesScreen.test.tsx`.
  3. **Onboarding errors:** `redeemErrorMessage` and `createLeagueErrorMessage` map codes and `FriendlyError` only, never raw `message`. Test in `league-onboarding.test.ts` that `Error('boom')` gives the fallback.
  4. **Invites keyboard:** check the SDK 57 docs for `KeyboardAvoidingView`. Replace `invites.tsx`'s own wrapper with the shared one in `ui.tsx` (`FormScreen`), keeping its behaviour.
  5. **Forgot password:** add a screen test for the "check your email" message in `AuthScreens.test.tsx`.
- [ ] **Step 2: Run the tests.** Run `npx tsc --noEmit`, `npm run lint` and `npm test`. The output must have no warnings.
- [ ] **Step 3: Update the handbook and the handoff.**
  - `architecture.md` for items 1–4.
  - `decisions.md`, **D-55** "Deferred from Phase 4":
    - writing fielding credits, to the Phase 5 stats work that first reads `v_fielding_stats`;
    - correcting an event deep in the log. Undo, plus reopen for a final game, covers corrections during play.
  - `docs/HANDOFF.md` §5: mark every Phase 4 carry-over done or deferred, with its task or decision.
- [ ] **Step 4: Commit** as `fix(app): Phase 4 carry-over cleanup`.

---

## Carry-over map (`docs/HANDOFF.md` §5)

| Carry-over | Where |
|---|---|
| Baserunning events, sac fly, pitch and rest rules, auto-end, version guard | Tasks 2–8 |
| `useSubstitute` timeout | Task 6 |
| In-play draft lost after a committed write | Task 6 |
| `substitute` roster check; player league checks; hit-location origin | Task 1 |
| Fielding credits | Deferred (D-55) |
| Walk control | Not added (D-54) |
| Foul-tip and re-entry controls | Task 7 (the re-entry DB rule is in Task 1) |
| Correction tooling; reopen and `game_end` | Forfeiting a started game: Task 5. Editing past events: deferred (D-55). Reopen stays as D-27. |
| `_` helpers to `private` | Stay in `public` (D-46) |
| Plain-update start bypass; duplicate lineup player | Task 1 |
| Archived-season overview controls; games list re-scroll; onboarding mappers; keyboard, forgot-password test | Task 9 |
| `v_pitcher_workload` UTC date | Task 4 |
| Lineup draft overwrite | Task 2 (DB), Task 6 (app) |
| `btrim` and NBSP; staff updating `seasons` directly | Task 1 |

## Out of scope (stays in later phases)

- **Phase 5:**
  - standings, season stats and leaderboards;
  - the pitcher eligibility board (it reuses `game_pitcher_rest` and `v_pitcher_workload`);
  - the live view;
  - fielding credits.
- **Not planned:**
  - enforcing DH, courtesy-runner and continuous-batting-order rules;
  - catcher's interference;
  - pitch type and velocity.
