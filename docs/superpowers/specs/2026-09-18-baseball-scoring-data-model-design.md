# Baseball Scoring — Backend Data Model Design

**Date:** 2026-09-18
**Status:** Approved for planning
**Scope:** Backend entities only (Postgres/Supabase). No UI, no API surface, no client sync implementation.

## Context

A cross-platform Expo app for scoring and tracking baseball games. The scorer records **every pitch** live from the stands or dugout — balls, strikes, fouls, outs, baserunning — and draws where each batted ball went. The app must produce accurate box scores and season statistics from that record.

This document defines the entity model only. It is the first of several specs; the scoring UI, sync engine, and stats presentation each get their own.

The app currently has no schema: a fresh Expo SDK 57 scaffold with a configured Supabase client at `src/lib/supabase.ts` and nothing else.

## Decisions

Settled with the product owner before design:

| Decision | Choice | Consequence |
|---|---|---|
| Connectivity | **Offline-first** | Client-generated UUID PKs, soft deletes, append-only log, sync reconciliation |
| Event modeling | **Append-only event log** | Stats derived by replay; undo is non-destructive |
| Event storage shape | **Thin ordered spine + typed detail tables** | One total order per game, real columns for constraints and views |
| Opponent detail | **Full rosters both sides** | Opponents are first-class teams with real players |
| Access control | **Single owner** | `owner_id = auth.uid()` RLS; membership/roles deferred |
| Rules | **Configurable ruleset per league** | One app serves youth, high school, and adult play |
| Hit location | **Normalized coords + raw strokes** | Coords drive spray charts; strokes preserve what was drawn |
| Pitch detail | **Outcome + zone location** | No pitch type or velocity — unknowable for a lone scorer |
| Statistics | **Derived SQL views** | Single source of truth; recomputable when a rule is wrong |
| Player identity | **Global player, linked per roster** | Career stats span teams; needs a merge tool eventually |

## Architecture

### The event spine

Everything that happens in a game is an append-only row in `game_events`, carrying only identity and ordering. Each event's specifics live in a typed table joined 1:1 by `event_id`.

```
game_events (game_id, seq, event_type, undone_at)
    │
    ├─1:1─ pitches
    ├─1:1─ plays ──┬─1:1─ hit_locations
    │              ├─1:N─ runner_advances
    │              └─1:N─ fielding_credits
    ├─1:1─ substitutions
    └─1:1─ plate_appearances (opened by an event, closed by another)
```

This buys three things a single JSONB table cannot: a **total order** per game (`unique (game_id, seq)`) that makes replay and undo trivial; **referential integrity** on every batter, pitcher, and fielder reference; and **typed columns** the stats views can aggregate without JSONB parsing.

### Undo

Scorers mistap constantly. **Undo sets `undone_at`; it never deletes.** Every derived view filters `undone_at IS NULL`. The physical log stays complete for audit and for diagnosing "why does this box score look wrong."

Undoing an event that opened a plate appearance cascades to the events inside it — enforced in application logic, not a DB cascade, so the rows survive for inspection.

### Offline-first threading

- **All PKs are client-generated UUIDs.** No sequences, no serials — a device with no signal must mint IDs that will never collide.
- **Mutable tables** (`teams`, `players`, `roster_entries`, `games`) carry `updated_at` and `deleted_at`. Soft delete only; a hard delete can't be replicated to a device that's been offline for a week.
- **The event log is append-only, so it is conflict-free by construction.** Two devices can't disagree about an event that only ever gets inserted.
- **Ordering guard:** `unique (game_id, seq)`. If two devices score the same game concurrently, the loser renumbers and retries. `recorded_at` breaks ties for display.
- Mutable-row conflicts resolve last-write-wins on `updated_at`. Acceptable because single-owner means genuine concurrent edits are rare.
- The client-side outbox and local mirror live in expo-sqlite and are **out of scope for this spec**.

### Conventions

- Categorical columns are `text` with `CHECK` constraints, not Postgres `enum` types. Adding a value is a plain migration rather than `ALTER TYPE`, and text maps cleanly onto the offline client.
- `owner_id` is **denormalized onto every table**, including children. RLS policies stay single-predicate (`owner_id = auth.uid()`) instead of joining up to the game on every row read. Costs a redundant column; buys simple, fast policies.
- Timestamps are `timestamptz`. Dates with no time (season start, eligibility) are `date`.
- Positions are the standard codes: `P C 1B 2B 3B SS LF CF RF DH EH`.

## Entities

### 1 · Identity & access

**`profiles`** — one row per authenticated user.
`id` (PK, = `auth.users.id`), `display_name`, `created_at`, `updated_at`.

Every other table carries `owner_id → profiles.id` with RLS `owner_id = auth.uid()`.

### 2 · Rules & organization

**`rulesets`** — a named rule configuration.
`id`, `owner_id`, `name`, `regulation_innings` (default 6), `mercy_rule_enabled`, `mercy_run_differential`, `mercy_after_inning`, `dh_allowed`, `courtesy_runner_allowed`, `continuous_batting_order`, `max_pitches_per_outing` (nullable — null means no limit), `pitch_count_rest_rules` (jsonb), `created_at`, `updated_at`, `deleted_at`.

`pitch_count_rest_rules` is JSONB deliberately: it is a variable-length threshold ladder that differs per league and is never queried relationally — e.g. `[{"min_pitches":66,"rest_days":4},{"min_pitches":51,"rest_days":3}]`.

**`leagues`** — `id`, `owner_id`, `name`, `ruleset_id`, timestamps.
**`seasons`** — `id`, `owner_id`, `league_id`, `name`, `starts_on`, `ends_on`, timestamps.
**`teams`** — `id`, `owner_id`, `name`, `short_name`, timestamps. Season-independent; a team persists across seasons.
**`players`** — `id`, `owner_id`, `first_name`, `last_name`, `birthdate` (nullable), `bats` (`L/R/S`), `throws` (`L/R`), timestamps. A person, not a roster position.

**`roster_entries`** — joins a player to a team for a season.
`id`, `owner_id`, `team_id`, `season_id`, `player_id`, `jersey_number` (**text** — `"00"` is a distinct number from `"0"`), `primary_position`, `active`, timestamps. `unique (team_id, season_id, player_id)`.

There is deliberately no `team_seasons` table: a team's participation in a season is implied by its roster entries and its games. Adding one now would be speculative.

### 3 · Game setup

**`games`** — `id`, `owner_id`, `season_id` (nullable, for scrimmages), `home_team_id`, `away_team_id`, `scheduled_at`, `venue`, `status` (`scheduled | in_progress | final | suspended | forfeited`), `ruleset_snapshot` (jsonb, **not null**), timestamps.

`ruleset_snapshot` is a frozen copy of the ruleset taken at first pitch. Without it, editing a league's mercy rule in July silently rewrites how April's games should have ended.

Scores are **not** stored here — they are derived (see `v_linescore`).

**`half_innings`** — `id`, `owner_id`, `game_id`, `inning_number`, `half` (`top | bottom`), `batting_team_id`, `fielding_team_id`. `unique (game_id, inning_number, half)`. Makes the linescore a straight aggregation instead of a window function over events.

**`lineup_slots`** — the **starting** lineup only.
`id`, `owner_id`, `game_id`, `team_id`, `batting_order`, `player_id`, `fielding_position`. The current lineup at any point is the starting lineup replayed through `substitutions`, consistent with the event log being the source of truth.

### 4 · Event spine

**`game_events`** — the spine.
`id`, `owner_id`, `game_id`, `seq` (bigint, monotonic per game, client-assigned), `event_type`, `half_inning_id` (nullable), `recorded_at`, `undone_at` (nullable), `created_by`. `unique (game_id, seq)`.

`event_type` ∈ `pa_start | pitch | ball_in_play | baserunning | substitution | pa_end | inning_end | correction`.

**`plate_appearances`** — `id`, `owner_id`, `game_id`, `half_inning_id`, `start_event_id`, `result_event_id` (nullable), `batter_id`, `pitcher_id`, `batting_order`, `pa_number_in_game`, `result` (nullable until closed), `rbi`, `is_complete`.

`result` ∈ `single | double | triple | home_run | walk | intentional_walk | hbp | strikeout_swinging | strikeout_looking | groundout | flyout | lineout | popout | sac_fly | sac_bunt | fielders_choice | reached_on_error | double_play | triple_play | catcher_interference`.

**`pitches`** — `id`, `owner_id`, `event_id` (unique), `plate_appearance_id`, `pitch_number`, `outcome`, `zone_x`, `zone_y`, `balls_before`, `strikes_before`.

`outcome` ∈ `ball | called_strike | swinging_strike | foul | foul_tip | in_play | hit_by_pitch`.

`zone_x`/`zone_y` are normalized to the strike zone (`0..1` within the zone, values outside that range are balls off the plate), so the heat map renders identically regardless of the batter's height or the device's screen.

`balls_before`/`strikes_before` snapshot the count at the moment of the pitch. Denormalized on purpose: "show me every 3-2 pitch" becomes a plain filter instead of a running aggregate over the log.

**`plays`** — resolution of a ball in play or a baserunning event.
`id`, `owner_id`, `event_id` (unique), `plate_appearance_id` (**nullable** — steals, pickoffs, and wild pitches happen between plate appearances), `play_type`, `batted_ball_type` (nullable), `outs_recorded`, `runs_scored`.

`play_type` ∈ `hit | out | error | fielders_choice | stolen_base | caught_stealing | wild_pitch | passed_ball | balk | pickoff | defensive_indifference`.
`batted_ball_type` ∈ `ground | line | fly | popup | bunt`.

**`hit_locations`** — `id`, `owner_id`, `play_id` (unique), `landing_x`, `landing_y`, `trajectory`, `distance_ft` (nullable), `stroke_path` (jsonb, nullable).

`landing_x`/`landing_y` are normalized field coordinates (home plate at origin, `0..1` scaled to the park) so spray charts aggregate across differently-sized fields. `stroke_path` holds the raw drawn polyline for visual replay — never queried, only rendered.

**`runner_advances`** — one row **per runner moved**, because a single play moves several.
`id`, `owner_id`, `play_id`, `runner_id`, `from_base` (`0` = batter at the plate, `1 2 3`), `to_base` (`1 2 3`, `4` = scored, null if out), `is_out`, `out_number` (nullable), `advance_reason`.

Modeling advances as rows rather than columns on `plays` is what makes a bases-loaded double play with a run scoring representable at all.

**`fielding_credits`** — one row per fielder involved.
`id`, `owner_id`, `play_id`, `player_id`, `position`, `credit_type` (`putout | assist | error`), `error_type` (`fielding | throwing | catching`, nullable), `sequence`.

`sequence` preserves the order in a 6-4-3, so the scorebook notation can be reconstructed exactly.

**`substitutions`** — `id`, `owner_id`, `event_id` (unique), `game_id`, `team_id`, `player_out_id` (nullable), `player_in_id`, `batting_order` (nullable), `new_position` (nullable), `sub_type`.

`sub_type` ∈ `pinch_hit | pinch_run | defensive | pitching_change | courtesy_runner | re_entry`.

**`pitching_appearances`** — the *fact* of a pitcher entering and leaving.
`id`, `owner_id`, `game_id`, `pitcher_id`, `entered_event_id`, `exited_event_id` (nullable), `entered_in_inning`.

Pitch counts and rest eligibility are **not** stored here — they are derived (see `v_pitcher_workload`). Only the entry/exit facts are recorded.

### 5 · Derived statistics (views)

All views filter `undone_at IS NULL` and respect RLS through the underlying tables.

| View | Produces |
|---|---|
| `v_batting_stats` | PA, AB, H, 1B/2B/3B/HR, BB, K, RBI, AVG, OBP, SLG, OPS — per player per game and per season |
| `v_pitching_stats` | IP, BF, H, R, ER, BB, K, pitch count, ERA, WHIP |
| `v_fielding_stats` | PO, A, E, fielding percentage, by position |
| `v_linescore` | Runs, hits, errors per half-inning; game totals |
| `v_pitcher_workload` | Pitches thrown per outing, required rest from the game's `ruleset_snapshot`, next eligible date |

`v_pitcher_workload` is a compliance artifact, not a vanity stat: most youth leagues mandate pitch limits and rest days, and a scorer needs the number live during the game.

## Implementation phasing

Five migrations, each independently useful:

1. **Identity, rules, org** — `profiles`, `rulesets`, `leagues`, `seasons`, `teams`, `players`, `roster_entries`
2. **Game setup** — `games`, `half_innings`, `lineup_slots`
3. **Event spine** — `game_events`, `plate_appearances`, `pitches`
4. **Play resolution** — `plays`, `hit_locations`, `runner_advances`, `fielding_credits`, `substitutions`, `pitching_appearances`
5. **Views** — the five derived views

After migration 3 a game can be scored pitch-by-pitch, which makes it the first genuinely demoable milestone.

## Deliberately out of scope

- Client sync engine, local expo-sqlite mirror, outbox — a later spec
- Multi-user team membership and roles — deferred by decision; `owner_id` is designed so a `team_members` table can be added without reshaping core entities
- Pitch type and velocity — rejected as unknowable for a lone scorer
- Player dedupe/merge tooling — a known consequence of global player identity, needed before the roster grows large
- Live game-state cache (current count, bases occupied) — derived by replay for now; revisit if replay proves too slow on device

## Known complexity to resolve during implementation

These are genuinely hard in baseball scoring and should not be hand-waved in the plan:

- **Earned vs unearned runs** requires reconstructing the inning as it *would* have gone without errors. Derive in `v_pitching_stats`; expect it to be the hardest view.
- **Courtesy runners** (youth rules for catcher/pitcher) do not count as substitutions and the replaced player stays in the game — `sub_type = 'courtesy_runner'` must be excluded from lineup replay.
- **Continuous batting order** makes `batting_order` exceed 9, so no `CHECK (batting_order <= 9)`.
- **Suspended and forfeited games** have a `status` but an incomplete event log; views must not assume a game reached regulation.
- **Re-entry rules** vary by ruleset and affect whether a `re_entry` substitution is legal.
