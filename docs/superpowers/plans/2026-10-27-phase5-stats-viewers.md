# Phase 5 — Stats, standings and viewer experience: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** everyone in a league can follow the season and the games:
- standings, season and career stats, team and player pages with game logs, leaderboards;
- a pitcher eligibility board;
- a live, read-only game view that updates by itself;
- a Home tab with live, today's and upcoming games and recent finals.

Scorers can also record who fielded a play, which feeds fielding stats and earned runs.

**Architecture:**
- The database computes every number. There are four migrations:
  1. fielding credits on the scoring RPCs;
  2. game totals, standings and team stats;
  3. player season and career stats, the 9.16(h) pitching attribution and pitcher eligibility;
  4. the play-by-play view, Realtime on `game_events` and a richer seed.
- Each migration comes with its own pgTAP file. All the views are `security_invoker`, so RLS decides who sees what.
- The app reads the views through new `*-api.ts` hooks. Its only logic is presentation: leader sorting and qualification, play-by-play text and the Home tab's grouping. That logic is pure and unit tested.
- **Live updates:** a Realtime `postgres_changes` subscription on one game's `game_events` invalidates that game's queries. The app never patches state from the payload.

**Tech Stack:** Expo SDK 57, expo-router (NativeTabs, Stack), React 19 with the React Compiler, React Query v5, supabase-js 2.116 (Realtime channels), Postgres 17 with pgTAP.

**Spec:** `docs/superpowers/specs/2026-10-23-mllb-platform-design.md`, "Phase 5 — Stats, standings and viewer experience" and "Roles and permissions".
- The carry-overs are in `docs/HANDOFF.md` §5: fielding credits (D-55), forfeits in stats (D-53), and `bf/h/bb/k` after a mid-at-bat change (D-56).
- Read the handbook before starting a task: `docs/handbook/data-model.md` (the event spine, Views, Scoring, Known gaps), `permissions.md` and `architecture.md`.

## Global Constraints

- **Expo SDK 57.** Read https://docs.expo.dev/versions/v57.0.0/ before using any Expo or expo-router API (`AGENTS.md`).
- **The database is the authority on permissions and values.**
  - `usePermissions` only hides or disables controls; the DB enforces every value the app validates.
  - Every new or changed write path gets pgTAP tests for each persona it affects: super admin, commissioner, league admin, scorer-team manager, scorer-team team admin, the other team's manager, viewer, and a member of another league.
  - Every new view gets a visibility test: a member of another league sees no rows.
- **Which games count** (D-58): season, career, team and leader stats count games whose status is `final` or `forfeited`. A forfeited game's recorded plays count, whatever its state when forfeited. In-progress, suspended, scheduled, postponed and cancelled games never count. Per-game views (`v_batting_stats` and the like) stay as they are, every status.
- **Conventions:**
  - UI primitives come from `src/components/ui.tsx`; colours and spacing from `src/constants/theme.ts` via `useTheme()`; imports use the `@/` alias.
  - Pure logic goes in `src/lib/*.ts`, with tests in `src/lib/__tests__/`. Data hooks go in `src/lib/*-api.ts`.
  - Screen tests go in `src/components/__tests__/`. They mock `expo-router`, `@/lib/supabase`, the api modules and `@/lib/league-context`, and use the personas in `src/test/personas.ts`.
  - `TeamBadge` shows a team wherever a team is named.
- **Query keys:** league-scoped keys put the league id second (`['standings', leagueId, seasonId]`). Per-game keys start with the game key (`['play-by-play', gameId]`).
- **New migrations:**
  - name files `2026102700NN00_<name>.sql`, starting at `20261027000100`;
  - pin `search_path = public, pg_temp` on every function;
  - create views `with (security_invoker = true)`, and grant SELECT to `authenticated` only;
  - give callable RPCs EXECUTE for `authenticated` only;
  - use text plus CHECK, never enums.
- **Changing an RPC's arguments:** `drop function public.<name>(<old arg types>)`, then `create function` and re-grant. Every new argument has a default, so older callers and tests keep working.
- **Replacing a view's columns:** `create or replace view` keeps the existing columns in order and adds new ones only at the end. When a column must change, drop the view and its dependents, then recreate them in the same migration.
- **Regenerate types** after each migration: `npx supabase gen types typescript --local > src/lib/database.types.ts`.
- **Tests and errors:**
  - Every new pure function gets a unit test.
  - Every new or changed screen gets render tests for: loading, empty, error, a viewer, and, where controls differ, a scorer and league staff.
  - No raw server text on any screen. Errors go through a `FriendlyError`-aware mapper (`src/lib/friendly-error.ts`), and an unmapped error gets the mapper's fallback.
- **Number formatting** (D-59): `src/lib/stat-format.ts` (Task 6) is the only formatter.
  - AVG, OBP, SLG, OPS and PCT have three decimals with no leading zero below 1 (`.333`, `1.000`).
  - ERA and WHIP have two decimals.
  - IP is shown as `outs div 3` `.` `outs mod 3` (`4.2`).
  - A null rate shows `—`.
  - `er` and ERA keep the "approximate" note the box score already uses.
- **Respect D-26, D-27 and D-56.** Rules come from `games.ruleset_snapshot`, and status moves stay in `games_update_guard`. Pitch counts follow `v_pitch_pitcher`. Task 3 changes only how `bf`, `h`, `bb` and `k` are attributed.
- **Memory on this machine:**
  - run Jest as `npx jest --maxWorkers=2 <paths>`;
  - run `tsc` and lint with `NODE_OPTIONS=--max-old-space-size=3072`;
  - a suite that crashes once under load passes when re-run alone.
- **Keep green:** `npx tsc --noEmit`, `npm run lint`, Jest, and `npx supabase db reset && npx supabase test db`.
- **Git hygiene:**
  - Never `git stash`, reset, checkout or edit files you didn't change.
  - Never read or commit `.env*`.
  - No `String.replace` replacement strings on Markdown: edit Markdown with the Edit tool.
- **Commits:** use conventional messages (`feat(db): …`, `feat(app): …`), each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Handbook (binding, per `AGENTS.md`):**
  - Each task updates the `docs/handbook/` pages its change affects, in the same commit.
  - `src/lib/__tests__/handbook.test.ts` must stay green: every migration, `public` function and `public` view is in `data-model.md`.
  - The decision numbers are pre-assigned per task below, D-57 to D-65.

## Review Focus

The cases most likely to bite real users, each pinned by the named test:

1. **A forfeit in the standings.** A forfeited game counts as a W for `forfeit_winner_team_id` and an L for the other team, including a started game whose plays are kept. Its runs never enter RS or RA. A forfeited game's plays do count in player stats.
   *Tests: Task 2, `32_standings_test.sql` "forfeit counts W/L, not runs"; Task 3, `33_season_stats_test.sql` "forfeited game plays count".*
2. **A live game never leaks into season numbers.** An in-progress game's hits show in the live box score but not in season batting, standings or leaders until it is final.
   *Tests: Task 2 "in-progress game not in standings"; Task 3 "in-progress game not in season batting".*
3. **A walk after a mid-at-bat change on 2-1.** The walk and the batter faced go to the first pitcher (rule 9.16(h)). On a 1-1 count they go to the reliever. Pitch counts still split by who threw each pitch.
   *Test: Task 3, `33_season_stats_test.sql` "9.16(h) attribution table".*
4. **A viewer watching a live game.** When a scorer records a pitch on another device, the viewer's scoreboard and play-by-play update without a pull to refresh. Leaving the screen removes the channel.
   *Test: Task 8, `use-live-game.test.tsx` "event invalidates the game queries; unmount removes the channel".*
5. **Fielding credits and Undo.** Undoing a play with credits removes them from fielding stats, because the credits hang off the undone play. A credit naming a position nobody holds is refused.
   *Test: Task 1, `31_fielding_credits_test.sql` "undo drops the credits"; "empty position refused".*

---

### Task 1: Fielding credits on the scoring RPCs (DB)

**Files:**
- Create: `supabase/migrations/20261027000100_fielding_credits.sql`
- Create: `supabase/tests/31_fielding_credits_test.sql`
- Modify: `src/lib/database.types.ts` (regenerated); `docs/handbook/data-model.md`, `decisions.md`

**Interfaces:**
- Produces:
  - `record_ball_in_play(..., p_rbi int default 0, p_expected_version bigint default null, p_fielding jsonb default null)`;
  - `record_runner_event(p_game_id, p_kind, p_advances, p_expected_version bigint default null, p_fielding jsonb default null)`.
  - `p_fielding` is a JSON array, in order, of `{"position": 1..9, "credit": "putout"|"assist"|"error", "error_type"?: <existing CHECK values>}`.
  - The server writes one `fielding_credits` row per element, with `sequence` set to the element's index starting at 1.
  - Each `player_id` is the player holding that `position` for the **fielding** team at that moment (the current defensive lineup, as `_lineup` replays it).

- [ ] **Step 1: Write the failing pgTAP tests** in `31_fielding_credits_test.sql`:
  - **Shapes:**
    - "6-3 ground out" writes credits SS assist (seq 1) and 1B putout (seq 2), resolved to the right players.
    - "E6 reach on error" writes one error credit to the SS.
    - "caught stealing 2-6" through `record_runner_event` writes a catcher assist and an SS putout.
    - "advance_on_error E1" writes one error.
  - **Refusals:**
    - a position outside 1–9, or an unknown credit, gets `22023`;
    - "empty position refused": a position no fielder holds gets `22023`;
    - more putouts than the play's `outs_recorded` gets `22023`;
    - `p_result = 'error'` with a `p_fielding` that has no error credit gets `22023`;
    - a non-array `p_fielding` gets `22023`.
  - **Undo and stats:**
    - "undo drops the credits": after `undo_last`, `v_fielding_stats` no longer shows the play's PO/A/E.
    - An error credit makes a run on that play unearned in `v_pitching_stats`.
  - **Callers:**
    - `p_fielding` null keeps the Phase 4 behaviour: no credits.
    - Personas: the scorer-team team admin and league staff may send credits. A viewer, the other team's manager and another league's member are refused as before.
- [ ] **Step 2: Run** `npx supabase db reset && npx supabase test db`. Expect: FAIL, because the functions don't exist with the new argument.
- [ ] **Step 3: Write the migration.**
  - Drop and recreate both RPCs with `p_fielding` last, keeping their bodies and adding the credit write after the `plays` row is inserted.
  - Validate the whole array before writing anything.
  - Re-grant EXECUTE.
  - Re-pin any phrases that Phase 4 tests match (`pitch limit reached`, `must rest`), unchanged.
- [ ] **Step 4: Run** the DB tests (all pass), then regenerate types.
- [ ] **Step 5: Handbook.**
  - `data-model.md`: the `fielding_credits` row ("written by `record_ball_in_play` and `record_runner_event` since `20261027000100`"), both RPC rows, the Known gaps ("No RPC writes fielding credits" becomes the D-57 gaps), and the migration history.
  - `decisions.md` **D-57 · Fielding credits are a fielder sequence per play; strikeout putouts are not credited.** The app sends the fielders in order. A strikeout's catcher putout is not recorded, because strikeouts don't carry fielders, so catchers' PO are low. Multi-out plays are credited only as the scorer enters them. Supersedes D-55's first bullet.
- [ ] **Step 6: Commit** `feat(db): fielding credits on ball-in-play and runner events`.

### Task 2: Game totals, standings and team season stats (DB)

**Files:**
- Create: `supabase/migrations/20261027000200_standings.sql`, `supabase/tests/32_standings_test.sql`
- Modify: types; `docs/handbook/data-model.md`, `decisions.md`

**Interfaces:**
- Produces three views:
  - `v_game_totals`: one row per game, of every status: `game_id`, `league_id`, `season_id`, `status`, `home_team_id`, `away_team_id`, `home_runs`, `away_runs`, `home_hits`, `away_hits`, `home_errors`, `away_errors`, `forfeit_winner_team_id`, `innings` (the highest inning with a half). Built from `v_linescore`; a team with no half yet has 0.
  - `v_standings`: one row per (`season_id`, `team_id`) for every non-deleted team that has a roster entry or a game in the season. Columns:
    - `league_id`, `gp`, `w`, `l`, `t`, `pct` (numeric, null when `gp = 0`), `gb` (numeric);
    - `rs`, `ra`, `run_diff`;
    - `streak` (text like `W3`, `L1`, `T1`, null when no games);
    - `home_w`, `home_l`, `home_t`, `away_w`, `away_l`, `away_t`;
    - `rank` (integer, 1-based).
  - `v_team_season_stats`: one row per (`season_id`, `team_id`): `gp`, `rs`, `ra`, `ab`, `h`, `hr`, `bb`, `k`, `sb`, `avg`, `obp`, `slg`, `team_outs_pitched`, `team_er`, `team_era`, `team_whip`, `team_e`. Counted games only.
- Formulas (D-59):
  - `pct = (w + 0.5*t) / gp`;
  - `gb = ((leader.w - w) + (l - leader.l)) / 2`, where the leader is the team with the greatest `w - l` in the season;
  - `rank` orders by `pct desc nulls last`, then `w desc`, then `run_diff desc`, then team name;
  - a `final` game's winner is decided by `v_game_totals` runs, and equal runs are a tie;
  - a `forfeited` game is a W for `forfeit_winner_team_id` and an L for the other team, and adds nothing to `rs`, `ra` or `run_diff` (D-58);
  - the streak is the run of identical results ending at the team's latest counted game, ordered by `coalesce(scheduled_at, created_at)`.

- [ ] **Step 1: Write the failing pgTAP tests.** Build games with the scoring RPCs or direct SQL as superuser, in a new season of the seed league so the seed doesn't interfere:
  - "final W/L/T and pct": the W/L/T counts and the pct are exact;
  - "gb vs leader";
  - "home/away split";
  - "streak W2 then L1";
  - "forfeit counts W/L, not runs": cover both a scheduled forfeit and a started forfeit with runs kept;
  - "in-progress game not in standings";
  - "team with roster entry but no games": `gp = 0`, `pct` null, `rank` last;
  - "v_game_totals hits and errors match v_linescore";
  - team season stats: "avg and team_era over two games";
  - visibility: "another league sees no rows" for all three views; a viewer sees them.
- [ ] **Step 2: Run** the DB tests. Expect: FAIL.
- [ ] **Step 3: Write the migration** with the three views and their grants.
- [ ] **Step 4: Run** the DB tests (all pass), then regenerate types.
- [ ] **Step 5: Handbook.**
  - `data-model.md`: the Views rows and the migration history.
  - **D-58 · Season stats count final and forfeited games; a forfeit is W/L without runs.** Why: the plays happened, and the forfeit decides only the result. Cost if wrong: MLB voids stats of a forfeit before regulation; ours keep them.
  - **D-59 · Standings formulas.** Ties count as half a win in PCT, the GB formula, the rank order and the number formatting.
- [ ] **Step 6: Commit** `feat(db): game totals, standings and team season stats`.

### Task 3: Player season and career stats, 9.16(h), pitcher eligibility (DB)

**Files:**
- Create: `supabase/migrations/20261027000300_season_stats.sql`, `supabase/tests/33_season_stats_test.sql`
- Modify: `v_pitching_stats` (same migration); types; `docs/handbook/data-model.md`, `decisions.md`

**Interfaces:**
- **`v_pitching_stats`:** same columns, but `bf`, `h`, `bb` and `k` go to the pitcher who was pitching when the plate appearance ended, with one exception. When the plate appearance spans a pitching change, the count at the change was 2-0, 2-1, 3-0, 3-1 or 3-2, and the result is a walk or intentional walk, the walk and the batter faced go to the pitcher who left (official rule 9.16(h)). `pitches` is unchanged (`v_pitch_pitcher`).
- **`v_game_batting_log`:** one row per (`game_id`, `player_id`, `team_id`), built from `v_batting_stats` plus the batting team, the game date (`private.game_local_date`), `opponent_team_id`, `is_home` and `status`. Every status: the app filters.
- **`v_game_pitching_log`:** the same shape, from `v_pitching_stats`.
- **`v_season_batting`:** one row per (`season_id`, `team_id`, `player_id`), counted games only.
  - Columns: `league_id`, `g`, every counting column of `v_batting_stats`, then `avg`, `obp`, `slg`, `ops`.
  - `qualified`: `pa >= 2 * team gp`, where team gp is `v_standings.gp` (D-60).
- **`v_season_pitching`:** the same key.
  - Columns: `g`, `gs` (started: entered on `game_start`), `outs_recorded`, `ip` (the same display as `v_pitching_stats`), `bf`, `h`, `bb`, `k`, `pitches`, `r`, `er`, `wp`, `bk`, `era`, `whip`.
  - `qualified`: `outs_recorded >= 1.5 * team gp`, which is half an inning per team game (D-60).
- **`v_season_fielding`:** one row per (`season_id`, `team_id`, `player_id`): `po`, `a`, `e`, `fielding_pct` (null when there are no chances).
- **`v_career_batting`** and **`v_career_pitching`:** one row per (`league_id`, `player_id`), summed over every season, with no `qualified` column.
- **`v_pitcher_eligibility`:** one row per active roster entry in a non-archived season (`season_id`, `team_id`, `player_id`).
  - Columns: `league_id`, `last_pitched_on` (date), `last_pitches`, `eligible_on` (the max `eligible_to_pitch_on` from `v_pitcher_workload` over every game in the league, null if he never pitched), `today` (the league-local current date), `available_today` (`eligible_on is null or eligible_on <= today`).
- The season and career views are a player's line per team stint, so a transferred player has two season rows (D-62).

- [ ] **Step 1: Write the failing pgTAP tests:**
  - "9.16(h) attribution table": changes at 2-1 then a walk (to the old pitcher), 1-1 then a walk (to the reliever), 3-2 then a strikeout (to the reliever) and 2-0 then a single (to the reliever). Check `bf`, `bb`, `k`, `h` and `pitches` for both pitchers each time.
  - "season batting sums two final games".
  - "in-progress game not in season batting".
  - "forfeited game plays count".
  - "qualified threshold edge": exactly 2 × gp is qualified, one less is not.
  - "career sums two seasons".
  - "transfer gives two season rows".
  - "season fielding from credits".
  - "eligibility today", using `v_pitcher_workload` rows from a game the day before with a 1-day rest tier: not available today, available tomorrow.
  - "never pitched is available".
  - "game logs carry opponent and is_home".
  - Visibility: another league sees no rows in each view.
- [ ] **Step 2: Run** the DB tests. Expect: FAIL.
- [ ] **Step 3: Write the migration.** Change `v_pitching_stats` within the column-order rule in Global Constraints, then create the new views and grants.
- [ ] **Step 4: Run** the DB tests. All pass, including the Phase 4 pitching tests: re-check `30_pitch_credit_test.sql`, and change only the assertions that 9.16(h) knowingly changes, naming that in the commit. Then regenerate types.
- [ ] **Step 5: Handbook.**
  - `data-model.md`: Views, the Known gaps entry on 9.16(h) (now applied for walks), the migration history.
  - **D-60 · Leader qualification:** 2 PA and half an inning per team game. Why: youth leagues play about 6 innings with pitch limits, so MLB's 3.1 PA and 1 IP would leave few qualifiers.
  - **D-61 · `bf/h/bb/k` follow the pitcher at the end of the at-bat, with 9.16(h) for walks.** Revises D-56's attribution note. A strikeout with two strikes at the change goes to the reliever; we don't apply the two-strike rule.
  - **D-62 · Season lines per team stint; career per league; no pitcher W/L/SV yet.** Decisions need the lead-change history, which belongs to a later phase.
  - **D-63 · The eligibility board uses the league-local today and `v_pitcher_workload`.** Same-day rest and rest overrides behave as they do in scoring; an override is per game and is not shown on the board.
- [ ] **Step 6: Commit** `feat(db): season and career stats, 9.16(h) walks, pitcher eligibility`.

### Task 4: Play-by-play view, Realtime on game events, richer seed (DB)

**Files:**
- Create: `supabase/migrations/20261027000400_live_feed.sql`, `supabase/tests/34_live_feed_test.sql`
- Modify: `supabase/seed.sql`; types; `docs/handbook/data-model.md`, `architecture.md`, `testing.md`

**Interfaces:**
- **`v_play_by_play`:** one row per live (not undone) event of type `pa_end`, `baserunning`, `substitution`, `inning_end`, `game_start` or `game_end`. Columns, in this order:
  - `game_id`, `seq`, `event_id`, `event_type`;
  - `inning_number`, `half`, `batting_team_id`;
  - `batter_id` (null when there is no plate appearance), `pitcher_id` (the fielding team's pitcher, from `v_play_pitcher` for plays);
  - `result`: the plate appearance's result for `pa_end`, the `play_type` for `baserunning`, `sub_type` for `substitution`, else null;
  - `outs_recorded` (0 when there is no play), `runs_scored` (runner advances to home not out on this event's play);
  - `fielding` (text such as `6-4-3` or `E6`, built from `fielding_credits` in sequence order: assists and putouts as positions joined with `-`, an error as `E<pos>`; null when there are no credits);
  - `player_in_id`, `player_out_id`, `new_position` (substitutions);
  - `score_home`, `score_away` (running totals after this event).
- **Realtime:** `alter publication supabase_realtime add table public.game_events`, guarded so a re-run doesn't fail when the table is already in the publication. RLS on `game_events` already limits rows to league members.
- **Seed** (`supabase/seed.sql`): keep the existing final game. Add, through the scoring RPCs as each team's scorer:
  - one more final game with hits, a run, a walk, a stolen base and a fielding credit (`6-3`);
  - one game forfeited by league staff after it started;
  - one game left `in_progress` in the bottom of an inning, so the live view and Home have something to show.

  Then standings show at least three teams with games.

- [ ] **Step 1: Write the failing pgTAP tests:**
  - "play-by-play order and score": a short game whose `score_home`/`score_away` running totals and `runs_scored` match;
  - "undone event absent";
  - "fielding text 6-4-3 and E6";
  - "substitution row";
  - "game_events in supabase_realtime publication": query `pg_publication_tables`;
  - "another league sees no rows".
- [ ] **Step 2: Run** the DB tests. Expect: FAIL.
- [ ] **Step 3: Write the migration and extend the seed.**
- [ ] **Step 4: Run** `npx supabase db reset` (the seed must load clean) and `npx supabase test db`, all passing. Any seed-count assertions in earlier test files that the new seed games change are updated deliberately; list them in the report. Then regenerate types.
- [ ] **Step 5: Handbook.**
  - `data-model.md`: Views, the Seed data section and the migration history.
  - `architecture.md`: a "Live updates" subsection on Realtime, the publication and RLS.
  - `testing.md`: the new seed games, for the browser checks.
- [ ] **Step 6: Commit** `feat(db): play-by-play view, realtime game events, seed games`.

### Task 5: Fielding entry in the scoring UI (App)

**Files:**
- Create: `src/lib/fielding.ts`, `src/lib/__tests__/fielding.test.ts`
- Modify: `src/app/game/[id]/in-play.tsx`, `src/app/game/[id]/runners.tsx`, `src/lib/game-api.ts` (send `p_fielding`), the matching screen tests; `docs/handbook/architecture.md`

**Interfaces:**
- Consumes the `p_fielding` element shape from Task 1.
- Produces:
  - `type FieldingCredit = { position: number; credit: 'putout' | 'assist' | 'error' }`;
  - `creditsForSequence(positions: number[], outs: number): FieldingCredit[]`, where the last position gets the putout and the earlier ones assists; with `outs = 0` it returns `[]`;
  - `errorCredit(position: number): FieldingCredit`;
  - `formatFielding(credits: FieldingCredit[]): string`, giving `"6-4-3"` or `"E6"`.

- [ ] **Step 1: Write the failing unit tests:**
  - `creditsForSequence([6,3],1)` gives an SS assist and a 1B putout;
  - `creditsForSequence([8],1)` gives a CF putout;
  - `creditsForSequence([],1)` gives `[]`;
  - `formatFielding` covers both shapes.
- [ ] **Step 2: Write the failing screen tests:**
  - In-play, "fielders optional": saving an out with no fielders sends `p_fielding` null.
  - In-play, "6-3 sends credits".
  - In-play, "error result requires a fielder": Save is disabled until one is picked.
  - Runners, caught stealing: the sheet offers "Put out by" positions and sends the credits; a steal sends none.
- [ ] **Step 3: Implement.** Add a "Fielded by" row of position chips 1–9 (tap order is the sequence, with a clear button) on outs, and an "Error by" single choice on the `error` result and on `advance_on_error`. Only the scorer sees these screens, so no new gating is needed.
- [ ] **Step 4: Run** Jest on the touched files, `tsc` and lint. All green.
- [ ] **Step 5: Handbook:** the scoring flow in `architecture.md`.
- [ ] **Step 6: Commit** `feat(app): record fielders on plays`.

### Task 6: Stats tab — standings and leaders (App)

**Files:**
- Create:
  - `src/app/(tabs)/stats/_layout.tsx` and `src/app/(tabs)/stats/index.tsx` (replacing `src/app/(tabs)/stats.tsx`);
  - `src/lib/stats-api.ts`, `src/lib/stat-format.ts`, `src/lib/leaders.ts`;
  - the tests for each; `src/components/__tests__/StatsScreen.test.tsx`.
- Modify: `docs/handbook/architecture.md`

**Interfaces:**
- Consumes `v_standings`, `v_season_batting` and `v_season_pitching` (Tasks 2 and 3).
- Produces:
  - Hooks: `useStandings(seasonId)` with key `['standings', leagueId, seasonId]`; `useSeasonBatting(seasonId)` with key `['season-batting', leagueId, seasonId]`; `useSeasonPitching(seasonId)` with key `['season-pitching', leagueId, seasonId]`. Each returns typed rows.
  - `stat-format.ts`: `fmtRate(n: number | null): string` (`.333`), `fmtEra(n)`, `fmtIp(outs: number)` (`4.2`), `fmtPct(n)`, `fmtGb(n)` (`—` for 0, `1.5`).
  - `leaders.ts`: `type LeaderCategory` with id, label, source `'batting'|'pitching'`, field, direction `'desc'|'asc'` and `requiresQualified`; `LEADER_CATEGORIES`; `topLeaders(rows, category, limit = 5)`, which filters to qualified rows when required and sorts by the field (with ties broken by player name), and drops rows with a null value.
  - The categories:
    - batting: AVG, OBP, OPS (qualified), and H, HR, RBI, SB;
    - pitching: ERA and WHIP (qualified, ascending), and K, IP (outs).

- [ ] **Step 1: Write the failing unit tests:**
  - `fmtRate(0.3333)` gives `.333`, `fmtRate(1)` gives `1.000` and null gives `—`;
  - `fmtIp(14)` gives `4.2`;
  - `topLeaders`: "ERA ascending, unqualified excluded", "ties by name", "nulls dropped".
- [ ] **Step 2: Write the failing screen tests** for the Stats screen:
  - a season picker, defaulting to the current season as the Games list does;
  - a Standings table with rank, team badge, W, L, T, PCT, GB, RS, RA, DIFF and STRK, plus home and away in a second row or an expandable row;
  - a Leaders section;
  - states: loading, empty (no counted games: "No finished games yet"), error (mapper fallback), and the viewer seeing it all;
  - tapping a team opens `/stats/team/[id]` and tapping a leader opens `/stats/player/[id]`.
- [ ] **Step 3: Implement.** Turn the stats tab into a Stack. Check that the NativeTabs trigger name `stats` still resolves to the folder route (Expo v57 docs). Make sure the table fits 375px: drop columns or scroll horizontally inside the table only, never the page.
- [ ] **Step 4: Run** Jest on the touched files, `tsc` and lint.
- [ ] **Step 5: Handbook:** the screens list and data flow in `architecture.md`.
- [ ] **Step 6: Commit** `feat(app): stats tab with standings and leaders`.

### Task 7: Team and player stat pages, pitcher eligibility board (App)

**Files:**
- Create:
  - the routes `src/app/(tabs)/stats/team/[id].tsx`, `src/app/(tabs)/stats/player/[id].tsx` and `src/app/(tabs)/stats/pitchers.tsx`;
  - their screen tests.
- Modify: `src/lib/stats-api.ts`; `src/app/(tabs)/rosters/player/[id].tsx` (a "View stats" link); `docs/handbook/architecture.md`

**Interfaces:**
- Consumes `v_team_season_stats`, `v_season_*`, `v_career_*`, `v_game_*_log` and `v_pitcher_eligibility` (Tasks 2 and 3), and `stat-format.ts` (Task 6).
- Produces hooks:
  - `useTeamSeasonStats(seasonId, teamId)`;
  - `usePlayerSeasonLines(playerId)`: all seasons' batting and pitching lines;
  - `usePlayerGameLog(playerId, seasonId)`: counted games only, newest first;
  - `useCareer(playerId)`;
  - `usePitcherEligibility(seasonId, teamId?)`.
  - Keys put the league id second.

- [ ] **Step 1: Write the failing screen tests:**
  - **Team page:** the team header with badge and record from `v_standings`; team batting and pitching lines; a roster batting table and a pitching table from `v_season_*` filtered to the team; empty and error states.
  - **Player page:** the season and career lines; a game log with a row per game (date, opponent, H/AB, HR, RBI, or IP/K/ER for pitchers), where tapping a row opens `/game/[id]/box-score`; "no games yet".
  - **Pitchers board:** active pitchers grouped "Available today" and "Resting", with `eligible_on` as a league-local weekday and date, the last outing's pitches and a team filter; "never pitched" shows as available. Players with no pitching appearances who aren't rostered as `P` are listed under "Available" only when the team filter is set. A link from the Stats screen and from the team page.
  - A viewer sees all three.
- [ ] **Step 2: Implement.** League-local dates use the Phase 3 Intl helpers in `src/lib/schedule.ts`.
- [ ] **Step 3: Run** Jest on the touched files, `tsc` and lint.
- [ ] **Step 4: Handbook:** `architecture.md`.
- [ ] **Step 5: Commit** `feat(app): team and player stat pages, pitcher eligibility board`.

### Task 8: Live game view (App)

**Files:**
- Create: `src/hooks/use-live-game.ts`, `src/hooks/__tests__/use-live-game.test.tsx` (or under `src/components/__tests__/`, following the repo), `src/lib/play-by-play.ts`, `src/lib/__tests__/play-by-play.test.ts`, `src/components/PlayByPlay.tsx`
- Modify: `src/lib/game-api.ts` (`usePlayByPlay`, `playByPlayKey = (gameId) => ['play-by-play', gameId]`), `src/app/game/[id]/index.tsx`, `src/app/game/[id]/box-score.tsx`, the matching screen tests; `docs/handbook/architecture.md`, `permissions.md`

**Interfaces:**
- Consumes `v_play_by_play` and the Realtime publication (Task 4).
- Produces:
  - `useLiveGame(gameId: string, enabled: boolean): void`. It subscribes to `supabase.channel('game:' + gameId)` with `postgres_changes` (`event: '*'`, `schema: 'public'`, `table: 'game_events'`, `filter: 'game_id=eq.' + gameId`). On each message it invalidates `gameStateKey`, `boxScoreKey` and `playByPlayKey` for that game. It calls `supabase.removeChannel` on unmount or when `enabled` becomes false. It is enabled while the game is `in_progress`.
  - `describePlay(row, names: (id) => string): string`, which gives text like "Smith singled", "Jones grounded out 6-3", "Lee stole 2nd", "Pitching change: Diaz replaces Kim" and "2 runs score". It covers every `result` value in the plate appearance result CHECK, every runner-event kind and every `sub_type`, with an unknown value falling back to a neutral "Play".

- [ ] **Step 1: Write the failing tests:**
  - `use-live-game.test.tsx`, "event invalidates the game queries; unmount removes the channel", with a mocked `supabase.channel`;
  - "disabled when not in progress": no channel opened;
  - `describePlay`: one case per result group, plus the unknown fallback.
- [ ] **Step 2: Write the failing screen tests:**
  - **Game overview as a viewer:** a scoreboard, the situation (outs, count, runners, batter and pitcher), a "Play-by-play" list grouped by half inning with the newest first, a link to the box score and no scoring controls.
  - **As a scorer:** the same plus the existing controls.
  - **A final game:** play-by-play is shown with no live subscription.
- [ ] **Step 3: Implement.** Pull-to-refresh stays as a fallback. The existing AppState refetch covers foreground resume.
- [ ] **Step 4: Run** Jest on the touched files, `tsc` and lint.
- [ ] **Step 5: Handbook.**
  - `architecture.md`: "Live updates".
  - `permissions.md`: viewers see live games read-only.
  - **D-64 · Live updates invalidate queries rather than patch state.** Why: one source of truth, `get_game_state`; an event costs a refetch. Cost: a refetch per event on busy games.
- [ ] **Step 6: Commit** `feat(app): live game view with play-by-play`.

### Task 9: Home tab (App)

**Files:**
- Create: `src/app/(tabs)/home/_layout.tsx`, `src/app/(tabs)/home/index.tsx`, `src/lib/home.ts`, `src/lib/__tests__/home.test.ts`, `src/components/__tests__/HomeScreen.test.tsx`
- Modify: `src/app/(tabs)/_layout.tsx` (Home first, initial route), `src/hooks/use-reset-tabs-on-league-switch.ts` if it lists tabs, `src/lib/games-api.ts` (`useGameTotals(seasonId)`, key `['game-totals', leagueId, seasonId]`); `docs/handbook/architecture.md`, `overview.md`

**Interfaces:**
- Consumes `v_game_totals` (Task 2), `useGames` and the league-local date helpers.
- Produces `groupHomeGames(games, totals, now: Date, timeZone: string): { live; today; upcoming; recent }`:
  - `live`: in progress;
  - `today`: scheduled for the league-local today;
  - `upcoming`: the next 7 days after today, scheduled or postponed, at most 10;
  - `recent`: final or forfeited in the last 7 days, newest first, at most 10, each with its score.

- [ ] **Step 1: Write the failing unit tests:**
  - "groups by league-local day across midnight UTC": an evening game west of UTC is "today";
  - "upcoming capped at 10";
  - "forfeit shows W/L text, not a score".
- [ ] **Step 2: Write the failing screen tests:**
  - sections with team badges and scores, where tapping a game opens `/game/[id]`;
  - the empty state "No games this week";
  - error and loading states;
  - a viewer sees everything;
  - league staff see a "Schedule a game" shortcut and nobody else does.
- [ ] **Step 3: Implement.** Add the `home` trigger first with icons `sf="house"` / `md="home"`, and make it the initial tab (check the Expo v57 NativeTabs docs for the initial-route API). Signed-in landing (`src/app/index.tsx`) goes to Home.
- [ ] **Step 4: Run** Jest on the touched files, `tsc` and lint.
- [ ] **Step 5: Handbook.**
  - `architecture.md` and `overview.md`: the tabs.
  - **D-65 · Home is the first tab.** Why: viewers, the largest group, come to see games. Cost: scorers take one tap more to reach the Games list.
- [ ] **Step 6: Commit** `feat(app): home tab`.

---

## Verification (end of phase)

1. `npx supabase db reset && npx supabase test db`: everything passes.
2. Jest (`--maxWorkers=2`), `tsc` and lint are clean.
3. Browser preview (`npx expo start --web`):
   - as `viewer@`, Home shows the seeded live game, and the standings show the seeded finals and forfeit;
   - as a scorer in a second tab, record a pitch in the live game, and the viewer's scoreboard updates without a refresh;
   - a player page shows a game log;
   - the pitcher board shows the seeded final's pitchers resting by their rest tier.
