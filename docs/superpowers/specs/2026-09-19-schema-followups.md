# Schema Follow-Ups

Carried forward from the execution of `docs/superpowers/plans/2026-09-18-baseball-scoring-schema.md`.
Nothing here blocks use of the schema. Each item was reviewed, triaged, and consciously deferred.

## Known gaps in referential integrity

- **`plate_appearances.result_event_id` is not pinned to the PA's game.** `start_event_id`, `plays.event_id`
  and `substitutions.event_id` all use composite FKs `(event_id, game_id) -> game_events (id, game_id)`.
  `result_event_id` cannot use the same idiom because its `on delete set null` would have to null a
  `not null` `game_id`. Closing it needs a trigger, or changing the FK to `on delete restrict`.
- **Team columns are not tied to the game's teams.** `lineup_slots.team_id` and
  `half_innings.batting_team_id`/`fielding_team_id` reference `teams` generically. A half-inning naming a
  team that never played in that game makes every pitching statistic for that half-inning vanish silently,
  because `v_play_pitcher` matches `app.team_id = hi.fielding_team_id`. Documented in the migration; needs a
  trigger to enforce.
- **Cross-tenant append is possible with a leaked game id.** A user may insert a `game_events` row owned by
  themselves into another owner's game: FK checks bypass RLS and `owner_id = auth.uid()` is satisfied. The
  victim cannot see the row, but `unique (game_id, seq)` is global, so their legitimate append at that `seq`
  fails against a blocker they cannot see. Closing it needs `games unique (id, owner_id)` plus
  `(game_id, owner_id)` composite FKs.
- **`supabase_admin`-granted default ACL still grants all eight privileges to `anon`/`authenticated`.**
  Harmless today because every object in `public` is created by `postgres` (verified per-table). It would
  matter if a future migration or seed script ever ran as `supabase_admin`.

## Spec deliverables not built

The design spec asks for two things this plan never scoped:

- `v_batting_stats` per **season**, not only per game (spec §5).
- `v_linescore` **game totals**, not only per half-inning (spec §5).

Both are currently pushed onto the client. **Rate columns are per-game and are NOT summable** — a season
rollup must sum the component counts and recompute the ratios, never average the averages. The views carry
comments saying so.

## Known approximations

- **Earned runs** deviate from official rule 9.16 in three documented ways (see the comment block in
  `20260918000500_stats_views.sql`): runner-reach provenance is not tracked, inning-extending errors are not
  reconstructed, and inherited runners are charged to the reliever rather than the pitcher who put them on.
  All three need per-runner responsibility tracking — one work item, not three. **Label `er` as approximate
  in any UI that renders it.**
- **`plays.runs_scored` is advisory.** No view reads it; `runner_advances` is authoritative for runs.
  (`plays.outs_recorded` IS authoritative and IS read — do not conflate them.)
- **`double_play`/`triple_play` as a `plate_appearances.result`** conflates what the batter did with how many
  outs resulted, so GIDP is invisible to ground-ball/spray analysis. `plays.outs_recorded` carries the real
  out count, and the batting views correctly treat these as an AB and not a hit.

## Invariants the client must uphold

The client is the single writer of a game's log, and several invariants are conventions rather than
constraints:

- `seq` ordering must be coherent — a pitch can still be numbered before the plate appearance it belongs to.
- `plate_appearances.pitcher_id` should match the open pitching appearance. A mid-PA pitching change splits
  one pitcher's line across two identities in `v_pitching_stats` (counts under the PA's pitcher, outs and runs
  under the appearance's pitcher). This is now visible as zeros rather than a missing row.
- **Always set `games.scheduled_at`.** It is nullable; several derived dates fall back to `created_at`.
- Concurrent multi-device scoring of one game collides on `unique (game_id, seq)`; the loser renumbers and
  retries, as the spec prescribes.

## Deferred polish

- No standalone index on `roster_entries.player_id` — add when "every team this player has been on" becomes a
  real query.
- No partial index on `game_events (game_id, seq) where undone_at is null` — pure performance, irrelevant at
  current scale.
- No `pitches.outcome` value for catcher's interference or a pitch-clock automatic ball/strike. Categorical
  columns are `text` + CHECK precisely so adding one is a plain migration.
- The append-only guarantee covers deletion (DELETE and TRUNCATE both revoked) but not rewriting of payload
  tables. `plate_appearances.result` must stay mutable to close a PA; `pitches` rows should be treated as
  immutable by convention.
- `error_type` is optional on an error credit — deliberate, scorebooks record a bare "E6".
