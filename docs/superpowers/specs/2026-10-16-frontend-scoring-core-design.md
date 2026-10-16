# Front-end first pass: scoring core on real data (design)

## Context
The Supabase schema (6 migrations on `feat/db-schema`) is done, but the Expo app is still the template (Home/Explore tabs). We are building the first real screens. Brainstormed with the user; decisions below are theirs unless marked **(my call)**.

**User and device:** A team parent scoring from the stands on a **phone, portrait**. Single persona for now: an **admin** who creates players, rosters, games. Other personas/authorization come later. She scores **both teams** (full rosters for both; opponents are ordinary teams).

**Effort level:** "Scoring core, real data" -- everything needed to create a game and score it, saving to Supabase. Stats, settings, past-game detail, and full box score are placeholders or minimal.

## Scope

### In
1. **Entrance:** splash, then a simple email/password sign-in screen (**my call**: RLS needs `auth.uid()`; nothing else exists). Signed-in users land on Games.
2. **Navigation shell:** bottom tabs **Games, Rosters, Stats, Settings**. Stats and Settings are placeholders (Settings has sign-out only, **my call**).
3. **Games tab:** in-progress game first, then past games (list only). "+" starts the New game flow.
4. **Rosters tab (minimal):** teams list, team detail with players, create team, create player, add player to roster (jersey, position). A hidden default season is created silently because `roster_entries.season_id` is NOT NULL (**my call**).
5. **New game flow:** pick home team, pick away team, set away lineup, set home lineup (batting order, position, starting pitcher), confirm, start. Cannot start until both lineups are complete. "Add player" available inline. Batting order length is not hard-coded to 9.
6. **Game overview:** inning-by-inning scoreboard (current inning highlighted), situation (inning, outs, count, runners on diamond), batting order with now/on deck/in the hole, "Score at-bat" primary action. Secondary: Box score (simple table), Substitutions (**my call**, flagged to user; can be cut).
7. **Pitch screen (A):** optional pitch-location tap on a strike-zone grid, then commit with Ball / Called strike / Swing and miss / Foul / **In play**. Location must be chosen *before* the outcome button; the button commits (with location if set); marker clears after each commit. Undo, Walk, Hit by pitch shortcuts. Count shown live. A fourth ball / third strike ends the at-bat.
8. **Ball-in-play screen (B):** opened by "In play"; Back returns to A without saving. (1) tap hit location on the field, (2) result (1B/2B/3B/HR, ground out, fly out, error, fielder's choice), (3) per-runner outcome rows (stay / advance / out), rows only for runners on base, suggested defaults the user can override. One **Confirm at-bat**.

### Out (this pass)
Roles/permissions, stats screens, settings beyond sign-out, past-game detail, editing/deleting rosters, offline sync (`expo-sqlite` outbox), tablet layouts, generated-types polish beyond what the client needs.

## Step 0: Database work first (user chose RPCs)
New migration `supabase/migrations/2026…_scoring_rpcs.sql` plus pgTAP tests in `supabase/tests/07_scoring_rpcs_test.sql` (same harness as `00_harness_test.sql`). All `SECURITY INVOKER` so RLS (`owner_id = auth.uid()`) still applies; each function is one transaction.

- `start_game(game_id, ...)`: game_start event, first half_inning with correct batting/fielding teams, starting `pitching_appearances`, status to `in_progress`.
- `record_pitch(game_id, outcome, zone_x, zone_y)`: opens the plate appearance if none is open, assigns `seq`, computes `balls_before`/`strikes_before` server-side, and closes the at-bat on walk/strikeout.
- `record_ball_in_play(game_id, result, batted_ball_type, landing_x, landing_y, runner_advances jsonb, ...)`: event, play, hit location, runner advances, PA close, `outs_recorded`, advances half-inning on third out.
- `record_walk_or_hbp(...)`: closes the PA and records forced advances. **Open design point:** `runner_advances` hangs off `plays.play_id` and `play_type` has no walk value. Options: add `'walk'`/`'hit_by_pitch'` to the `plays.play_type` CHECK, or relax the FK. Decide inside this step, with a test.
- `undo_last(game_id)`: marks the last pitch, or the whole PA subtree if it was a PA start, via `undone_at`.
- `substitute(...)`.
- `get_game_state(game_id)` returns jsonb: score, inning/half, outs, count, runners, current/on-deck/in-hole batters (**my call**: server owns derivation so the client never replays events).

Run: `npx supabase test db`.

## Step 1: App foundation
- `npx expo install react-native-svg` (needed for zone grid, field, diamond). Also a state/data layer (**my call**: TanStack Query for fetch/mutate; no global store).
- Generate `src/lib/database.types.ts` (`supabase gen types typescript --local`), type the client in `src/lib/supabase.ts` (reuse existing client, keep LargeSecureStore).
- Replace template: delete `src/app/index.tsx`, `explore.tsx`, `src/components/app-tabs*.tsx`, `animated-icon*`, `hint-row`, `web-badge`, `external-link`, `ui/collapsible`, template images, `scripts/reset-project.js`. Remove the temporary `getSession` smoke-check in `src/app/_layout.tsx`.
- Extend `src/constants/theme.ts` with accent/danger/success and ball/strike/out colors; keep `themed-text`, `themed-view`, `use-theme`.
- **Read the Expo SDK 57 docs before writing screens** (`AGENTS.md`: https://docs.expo.dev/versions/v57.0.0/).

## Step 2: Routes (expo-router, under `src/app/`)
```
(auth)/sign-in.tsx
(tabs)/games/index.tsx          list + "+"
(tabs)/rosters/index.tsx, team/[id].tsx, new-team.tsx, new-player.tsx
(tabs)/stats.tsx, settings.tsx  placeholders
new-game/ teams.tsx, lineup-away.tsx, lineup-home.tsx, confirm.tsx
game/[id]/index.tsx             overview
game/[id]/pitch.tsx             Screen A
game/[id]/in-play.tsx           Screen B
game/[id]/box-score.tsx, substitutions.tsx
```
Root `_layout.tsx` gates on session (redirect to sign-in).

## Step 3: Shared components (`src/components/`)
`StrikeZone` (svg, tap to place marker), `Field` (svg, tap to place hit), `Diamond` (runners), `Scoreboard`, `BattingOrderList`, `CountBadge`, `RunnerRow`. Large touch targets, one-handed reach, no scrolling on A and B.

## Reuse
- `src/lib/supabase.ts` (client + secure session storage).
- Existing views `v_linescore` (scoreboard; sum totals on client), `v_batting_stats` / `v_pitching_stats` / `v_fielding_stats` (box score), `v_pitcher_workload` (later).
- Insert order examples in `supabase/tests/04_play_resolution_test.sql` and `05_stats_views_test.sql` for the RPC internals.

## Verification
1. `npx supabase test db`: all existing tests plus new `07_scoring_rpcs_test.sql` pass.
2. `npx tsc --noEmit` and `npm run lint` clean.
3. Run the app with `npx expo start` against local Supabase (`supabase start`); in the browser pane or Expo Go:
   - sign in, create two teams with rosters, create a game with both lineups, start it;
   - score one at-bat each way: ball/strike count, foul, strikeout, walk, a single with a runner advancing, a ground-out double play;
   - confirm the scoreboard, outs, count, runners, and batting order update after each;
   - Undo a pitch and an entire at-bat; verify state reverts;
   - check pitch with and without a location, and "Back" from Screen B saves nothing.
4. Spot-check phone portrait viewport (375x812) has no scrolling on the pitch and in-play screens.

## Risks / things flagged
- Walk/HBP runner-advance gap (Step 0) is a schema decision.
- No offline support; scoring needs connectivity this pass.
- Substitutions and default-season auto-creation are my additions; easy to cut.
