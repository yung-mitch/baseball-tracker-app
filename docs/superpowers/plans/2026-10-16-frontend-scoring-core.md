# Front-end Scoring Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A signed-in admin can create teams, players, and rosters, start a game with both lineups, and score it pitch by pitch on a phone, with everything saved in Supabase.

**Architecture:** Scoring writes go through transactional `SECURITY INVOKER` Postgres functions (RPCs); a `get_game_state` RPC derives score, outs, count, runners and batters so the app never replays events. The Expo Router app reads and writes with TanStack Query and draws the strike zone, field and diamond with `react-native-svg`. Pure logic (lineup validation, default runner advances, tap-to-coordinate mapping) lives in `src/lib/` and is unit-tested with `jest-expo`.

**Tech Stack:** Expo SDK 57, expo-router 57, React Native 0.86, `@supabase/supabase-js`, `@tanstack/react-query`, `react-native-svg`, `jest-expo`, Supabase Postgres + pgTAP.

**Spec:** `docs/superpowers/specs/2026-10-16-frontend-scoring-core-design.md`

## Global Constraints

- Read the Expo SDK 57 docs (`https://docs.expo.dev/versions/v57.0.0/`) before writing any screen code (`AGENTS.md`).
- Phone, portrait only (`app.json` already sets `"orientation": "portrait"`). Pitch and in-play screens must fit a 375x812 viewport with no scrolling.
- One persona: the signed-in user is an admin who owns every row. No role handling.
- Both teams are ordinary `teams` rows; the user scores both sides.
- Every inserted row sets `owner_id = auth.uid()`; RPCs run `SECURITY INVOKER` so RLS still applies. Child rows must carry `owner_id` too.
- Primary keys are client-generated UUIDs where the schema allows; `game_events.seq` is assigned inside the RPC.
- Batting order is not capped at 9 (`lineup_slots.batting_order > 0`, no upper bound).
- `roster_entries.season_id` is NOT NULL: the app silently creates and reuses one default season per user.
- Pitch location is optional and must be chosen *before* the outcome button; the button commits it. The marker clears after every commit.
- "In play" opens Screen B; Back from B saves nothing.
- Display `ip` as baseball notation (6.1, 6.2); label `er` as approximate.
- Sentence case for all UI copy.
- Run DB tests with `npx supabase test db`; `supabase start` must be running.
- Work on a new branch `feat/frontend-scoring` cut from `feat/db-schema`; commit after every task.

## Review Focus

1. Walk with bases loaded forces a run in; walk with a runner on 2nd only does not move that runner.
2. A foul with two strikes does not strike the batter out; a foul with fewer than two strikes adds a strike.
3. Third out flips the half-inning with the correct batting/fielding teams, and the batting order resumes with the next hitter after the last one up, not slot 1.
4. Undoing an in-play at-bat restores outs, runners, score, and the batter.
5. Lineup with a missing position, a duplicate player, a duplicate position, or no pitcher is rejected; a 10-player lineup is accepted.
6. Rapid double-tap on an outcome button records one pitch, not two.
7. Hit-location taps outside the field clamp to 0..1. Pitch-location taps are zone-relative (0..1 = inside the strike zone, outside that = the ball area, matching the schema's "outside 0..1 means off the plate"), are stored unclamped by the RPCs, and the client clamps them to [-0.5, 1.5].

---

## File Structure

```
supabase/migrations/20261016000100_scoring_rpcs.sql        start_game, record_pitch, get_game_state, helpers
supabase/migrations/20261016000200_play_rpcs.sql           record_ball_in_play, record_free_base, plays.play_type widening
supabase/migrations/20261016000300_undo_sub_end.sql        undo_last, substitute, end_game
supabase/tests/07_scoring_core_test.sql
supabase/tests/08_play_rpcs_test.sql
supabase/tests/09_undo_sub_end_test.sql
src/lib/database.types.ts                generated
src/lib/query-client.tsx                 QueryClientProvider
src/lib/auth.tsx                         session context + useSession
src/lib/season.ts                        getOrCreateDefaultSeason()
src/lib/lineup.ts                        validateLineup()
src/lib/advances.ts                      suggestAdvances()
src/lib/coords.ts                        zoneFromTap(), fieldFromTap()
src/lib/game-api.ts                      typed wrappers around the RPCs
src/lib/__tests__/*.test.ts
src/components/ StrikeZone, Field, Diamond, Scoreboard, BattingOrderList, CountBadge, RunnerRow
src/app/ ... (routes below)
```

Routes: `(auth)/sign-in`, `(tabs)/games/index`, `(tabs)/rosters/{index,new-team,new-player,team/[id]}`, `(tabs)/stats`, `(tabs)/settings`, `new-game/{teams,lineup-away,lineup-home,confirm}`, `game/[id]/{index,pitch,in-play,box-score,substitutions}`.

## Game state JSON (produced by `get_game_state`, consumed by the app)

```ts
type GameState = {
  status: 'scheduled'|'in_progress'|'final'|'suspended'|'forfeited';
  inning: number; half: 'top'|'bottom';
  outs: 0|1|2|3; balls: number; strikes: number; fouls: number;
  score: { home: number; away: number };
  linescore: { inning: number; half: 'top'|'bottom'; runs: number }[];
  runners: { first: string|null; second: string|null; third: string|null }; // player ids
  batting_team_id: string; fielding_team_id: string;
  batter:  { player_id: string; batting_order: number } | null;
  on_deck: { player_id: string; batting_order: number } | null;
  in_hole: { player_id: string; batting_order: number } | null;
  pa_open: boolean;
  pitch_number_in_pa: number;
};
```

---

### Task 1: Game start, pitch recording, and game state RPCs

**Files:**
- Create: `supabase/migrations/20261016000100_scoring_rpcs.sql`
- Test: `supabase/tests/07_scoring_core_test.sql`

**Interfaces:**
- Consumes: existing tables (`games`, `half_innings`, `lineup_slots`, `game_events`, `plate_appearances`, `pitches`, `pitching_appearances`, `substitutions`, `plays`, `runner_advances`) and `v_linescore`. Read `supabase/tests/04_play_resolution_test.sql` first for the real insert order and required columns.
- Produces:
  - `start_game(p_game_id uuid) returns jsonb` -- game_start event, first top-of-1st `half_innings` row (batting = away, fielding = home), starting `pitching_appearances` for both teams from the lineup slot whose `fielding_position = 'P'`, status to `in_progress`. Errors if either team has no 'P' slot or the game is not `scheduled`.
  - `record_pitch(p_game_id uuid, p_outcome text, p_zone_x numeric default null, p_zone_y numeric default null) returns jsonb` -- outcome in `ball|called_strike|swinging_strike|foul|foul_tip`; opens a PA (pa_start event + `plate_appearances` row for the current batter) if none open; inserts pitch event + `pitches` row with server-computed `balls_before`/`strikes_before`; closes the PA on 4th ball (`walk`, forced advances recorded) or 3rd strike (`strikeout_swinging`/`strikeout_looking`); returns the new state.
  - `get_game_state(p_game_id uuid) returns jsonb` -- shape above.
  - Internal helpers (prefix `_`, not granted to `authenticated`): `_next_seq(game_id)`, `_current_batter(game_id)`, `_close_pa(...)`, `_advance_half_if_three_outs(game_id)`.

- [ ] **Step 1: Write failing pgTAP tests** in `07_scoring_core_test.sql` using the harness from `00_harness_test.sql`: `start_game` sets status `in_progress` and creates one half-inning (top 1, batting = away); `start_game` raises when a team has no pitcher; four `ball` calls end the PA as `walk` and put the batter on first in `get_game_state`; two strikes then `foul` leaves `strikes = 2` and the PA open; two strikes then `swinging_strike` records `strikeout_swinging` and `outs = 1`; three outs flip to `bottom` of the same inning with batting/fielding swapped and the batter resumes at the next order slot (Review Focus 2, 3); bases loaded + ball four scores one run, runner only on 2nd + ball four leaves 2nd occupied (Review Focus 1).
- [ ] **Step 2: Run** `npx supabase test db` -- expect the new tests FAIL (functions missing).
- [ ] **Step 3: Implement** the four functions in the migration plus the helpers. Count and outs derive from non-undone events (`undone_at is null`) so Task 3's undo works unchanged. Grant `execute` on the public functions to `authenticated`.
- [ ] **Step 4: Run** `npx supabase test db` -- expect all PASS including existing files.
- [ ] **Step 5: Commit** `git add supabase && git commit -m "feat(db): add start_game, record_pitch, get_game_state RPCs"`

### Task 2: Ball-in-play and free-base RPCs

**Files:**
- Create: `supabase/migrations/20261016000200_play_rpcs.sql`
- Test: `supabase/tests/08_play_rpcs_test.sql`

**Interfaces:**
- Consumes: Task 1 helpers and state.
- Produces:
  - `record_ball_in_play(p_game_id uuid, p_result text, p_batted_ball_type text, p_zone_x numeric, p_zone_y numeric, p_landing_x numeric, p_landing_y numeric, p_advances jsonb, p_rbi int default 0) returns jsonb`. `p_result` in `single|double|triple|home_run|groundout|flyout|lineout|popout|sac_fly|sac_bunt|fielders_choice|reached_on_error|double_play|triple_play`. `p_advances` is `[{runner_id, from_base 0..3, to_base 1..4|null, is_out, advance_reason}]`; batter is `from_base = 0`. Inserts the `in_play` pitch, `ball_in_play` event, `plays` (`outs_recorded` = count of `is_out`), `hit_locations` (landing coords clamped 0..1, trajectory = batted type), `runner_advances`, the `pa_end` event, closes the PA, then calls `_advance_half_if_three_outs`. Raises if resulting outs would exceed 3 or `to_base` goes backwards.
  - `record_free_base(p_game_id uuid, p_kind text, p_zone_x numeric default null, p_zone_y numeric default null) returns jsonb`, `p_kind` in `intentional_walk|hbp`. `hbp` also inserts a `hit_by_pitch` pitch.
  - Migration widens the `plays.play_type` CHECK with `walk` and `hit_by_pitch` (decision for the walk/HBP runner-advance gap: a real `plays` row carries the forced `runner_advances`; update `record_pitch` ball-four path from Task 1 to use it).
  - Fielding credits are out of scope this pass (fielding stats stay empty).

- [ ] **Step 1: Write failing tests**: single with runner on 1st and `to_base = 3` leaves runners on 1st and 3rd; ground-out double play (batter out + runner out, `outs_recorded = 2`) yields `outs = 2`; ground out as the third out flips the half and scores no unforced run; `home_run` scores batter plus every runner (runs via `v_linescore`); `hbp` with bases loaded forces a run; after a walk the `runner_advances` rows hang off a `plays` row of type `walk`; hit coordinates `1.4` are stored as `1.000` (Review Focus 7).
- [ ] **Step 2: Run** `npx supabase test db` -- expect FAIL.
- [ ] **Step 3: Implement** the migration (CHECK widening via drop/add constraint, then the two functions; update `record_pitch`'s walk path).
- [ ] **Step 4: Run** `npx supabase test db` -- expect all PASS (07 still green after the walk-path change).
- [ ] **Step 5: Commit** `git commit -m "feat(db): add record_ball_in_play and record_free_base RPCs"`

### Task 3: Undo, substitution, and end-game RPCs

**Files:**
- Create: `supabase/migrations/20261016000300_undo_sub_end.sql`
- Test: `supabase/tests/09_undo_sub_end_test.sql`

**Interfaces:**
- Produces:
  - `undo_last(p_game_id uuid) returns jsonb` -- sets `undone_at = now()` on the most recent non-undone event; if that event belongs to a PA that is complete, undo every event of that PA (start through end) and any `inning_end` it triggered; if it is a lone pitch in an open PA, undo just that pitch; if it is the `pa_start` of an otherwise empty PA, undo the start. Also reopens the half-inning row logic so state returns to the earlier half (an undone `inning_end` removes the extra half-inning from the state).
  - `substitute(p_game_id uuid, p_team_id uuid, p_player_out uuid, p_player_in uuid, p_sub_type text, p_new_position text) returns jsonb` -- `substitutions` row at the same batting order; for `pitching_change` closes the open `pitching_appearances` and opens a new one.
  - `end_game(p_game_id uuid) returns jsonb` -- `game_end` event, status `final`.

- [ ] **Step 1: Write failing tests**: undo a lone ball restores `balls`; undo the last pitch of a strikeout restores `outs` and open PA; undo a completed single with runners restores runners, score, and batter (Review Focus 4); undo a third-out at-bat returns to the earlier half-inning; `substitute` pinch_hit puts the new player in `batter`; `end_game` sets `final`; `anon` role cannot execute any of the functions.
- [ ] **Step 2: Run** `npx supabase test db` -- expect FAIL.
- [ ] **Step 3: Implement** the three functions.
- [ ] **Step 4: Run** `npx supabase test db` -- expect all PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(db): add undo_last, substitute, end_game RPCs"`

### Task 4: App foundation, auth gate, and test setup

**Files:**
- Modify: `package.json`, `src/app/_layout.tsx`, `src/constants/theme.ts`, `src/lib/supabase.ts`
- Delete: `src/app/index.tsx`, `src/app/explore.tsx`, `src/components/{app-tabs.tsx,app-tabs.web.tsx,animated-icon.tsx,animated-icon.web.tsx,animated-icon.module.css,hint-row.tsx,web-badge.tsx,external-link.tsx}`, `src/components/ui/collapsible.tsx`, template images under `assets/images/` (tab icons, tutorial, react-logo, expo-badge, logo-glow), `scripts/reset-project.js` plus its npm script
- Create: `src/lib/database.types.ts` (generated), `src/lib/query-client.tsx`, `src/lib/auth.tsx`, `src/app/(auth)/sign-in.tsx`, `src/lib/__tests__/auth.test.tsx`

**Interfaces:**
- Produces:
  - `AuthProvider` and `useSession(): { session: Session | null; loading: boolean; signIn(email: string, password: string): Promise<void>; signOut(): Promise<void> }` from `src/lib/auth.tsx`.
  - `Database`-typed `supabase` client from `src/lib/supabase.ts` (`createClient<Database>`).
  - Theme additions in `src/constants/theme.ts`: `Colors.{light,dark}` gain `accent`, `danger`, `success`, `ball`, `strike`, `out`.
  - Root layout redirects unauthenticated users to `/(auth)/sign-in` and authenticated users away from it.

- [ ] **Step 1: Install** `npx expo install react-native-svg @tanstack/react-query` and dev deps `jest-expo @types/jest @testing-library/react-native`; add `"test": "jest"` and the `jest-expo` preset to `package.json`.
- [ ] **Step 2: Write failing test** `auth.test.tsx`: with a mocked supabase client returning no session, `useSession().session` is `null` and `loading` becomes `false`; `signIn` calls `supabase.auth.signInWithPassword`.
- [ ] **Step 3: Run** `npx jest src/lib/__tests__/auth.test.tsx` -- expect FAIL.
- [ ] **Step 4: Implement** `auth.tsx`, wrap root layout in `AuthProvider` + `QueryClientProvider`, remove the temporary `getSession` effect, add the sign-in screen (email, password, one button, error text), generate types with `npx supabase gen types typescript --local > src/lib/database.types.ts`, type the client, delete the listed template files, extend theme colors.
- [ ] **Step 5: Run** `npx jest`, `npx tsc --noEmit`, `npm run lint` -- expect clean. Start the app and confirm sign-in with a locally created user reaches an empty placeholder.
- [ ] **Step 6: Commit** `git commit -m "feat(app): replace template with auth-gated shell"`

### Task 5: Tab shell, Games list, Rosters

**Files:**
- Create: `src/app/(tabs)/_layout.tsx`, `src/app/(tabs)/games/index.tsx`, `src/app/(tabs)/rosters/{index,new-team,new-player}.tsx`, `src/app/(tabs)/rosters/team/[id].tsx`, `src/app/(tabs)/stats.tsx`, `src/app/(tabs)/settings.tsx`, `src/lib/season.ts`
- Test: `src/lib/__tests__/season.test.ts`

**Interfaces:**
- Produces:
  - `getOrCreateDefaultSeason(): Promise<string>` -- returns the user's season id named "Default season", creating it when absent (idempotent: two concurrent calls yield one season).
  - Hooks `useTeams()`, `usePlayers(teamId)`, `useCreateTeam()`, `useCreatePlayer()` (creates `players` row then `roster_entries` row with jersey number and primary position) in `src/lib/roster-api.ts`.
  - Tab bar: Games, Rosters, Stats, Settings (Stats and Settings placeholders; Settings has Sign out).

- [ ] **Step 1: Write failing test** for `getOrCreateDefaultSeason` with a mocked client: creates once, reuses on the second call.
- [ ] **Step 2: Run** `npx jest src/lib/__tests__/season.test.ts` -- expect FAIL.
- [ ] **Step 3: Implement** `season.ts` and `roster-api.ts`.
- [ ] **Step 4: Build screens**: teams list with "+" (new team: name), team detail listing players with jersey and position with "Add player" (first name, last name, jersey, position picker over `P C 1B 2B 3B SS LF CF RF DH EH`), Games list showing in-progress games first then others by `scheduled_at` desc with a "+" to `/new-game/teams`. Empty states invite the first action.
- [ ] **Step 5: Run** `npx jest`, `npx tsc --noEmit`, `npm run lint`; manually create two teams with players.
- [ ] **Step 6: Commit** `git commit -m "feat(app): tabs, games list, and roster management"`

### Task 6: New game flow

**Files:**
- Create: `src/app/new-game/{teams,lineup-away,lineup-home,confirm}.tsx`, `src/lib/lineup.ts`, `src/lib/new-game-store.tsx` (in-memory draft held in a context)
- Test: `src/lib/__tests__/lineup.test.ts`

**Interfaces:**
- Produces:
  - `type LineupSlot = { batting_order: number; player_id: string; fielding_position: string }`
  - `validateLineup(slots: LineupSlot[]): { ok: true } | { ok: false; errors: string[] }` -- fails on: fewer than 9 slots is allowed only if the ruleset allows it (this pass: minimum 9), duplicate `player_id`, duplicate `fielding_position` (except `DH`/`EH`), no `P` slot, `batting_order` not contiguous from 1. No maximum.
  - `createGameAndStart(draft): Promise<string>` in `src/lib/game-api.ts` -- inserts `games` (`ruleset_snapshot: {}`, `scheduled_at: now`), inserts both teams' `lineup_slots`, calls `start_game`, returns the game id.

- [ ] **Step 1: Write failing tests** for `validateLineup`: valid 9 passes; valid 10 passes (Review Focus 5); missing `P` fails; duplicate player fails; duplicate position fails; non-contiguous order fails.
- [ ] **Step 2: Run** `npx jest src/lib/__tests__/lineup.test.ts` -- expect FAIL.
- [ ] **Step 3: Implement** `validateLineup` and `createGameAndStart`.
- [ ] **Step 4: Build screens**: pick home then away (cannot be the same team), lineup screens (add roster players to batting slots, choose position per slot, "Add player" opens the roster player form inline and returns), confirm screen summarising both lineups with errors from `validateLineup`; "Start game" disabled with the reason shown until both are valid; on start, navigate to `/game/[id]`.
- [ ] **Step 5: Run** `npx jest`, `npx tsc --noEmit`, `npm run lint`; manually start a game, then check rows in Studio.
- [ ] **Step 6: Commit** `git commit -m "feat(app): new game flow with lineup validation"`

### Task 7: Game overview and shared display components

**Files:**
- Create: `src/lib/game-api.ts` additions (`useGameState(gameId)`), `src/components/{Scoreboard,Diamond,BattingOrderList,CountBadge}.tsx`, `src/app/game/[id]/index.tsx`
- Test: `src/components/__tests__/Scoreboard.test.tsx`

**Interfaces:**
- Consumes: `GameState` shape above, `get_game_state`.
- Produces:
  - `useGameState(gameId: string): UseQueryResult<GameState>`; mutations invalidate this key.
  - `<Scoreboard linescore state />` (rows Away/Home, columns innings 1..max(6, current), R total, current half highlighted), `<Diamond runners />`, `<BattingOrderList batter onDeck inHole players />`, `<CountBadge balls strikes fouls />`.
  - Overview screen: scoreboard, situation panel (inning, outs, count, diamond), batting order for the batting team, primary "Score at-bat" to `/game/[id]/pitch`, secondary "Box score" and "Substitutions", "End game" in an overflow menu.

- [ ] **Step 1: Write failing test**: `Scoreboard` given a linescore of three innings renders the right run totals and marks the current half; a bottom-half game with no bottom runs yet shows an empty (not 0) cell for the unplayed half.
- [ ] **Step 2: Run** `npx jest src/components/__tests__/Scoreboard.test.tsx` -- expect FAIL.
- [ ] **Step 3: Implement** the components and screen; player names come from a `usePlayerMap(gameId)` lookup over both lineups.
- [ ] **Step 4: Run** `npx jest`, `npx tsc --noEmit`, `npm run lint`; open a started game and confirm the overview.
- [ ] **Step 5: Commit** `git commit -m "feat(app): game overview screen"`

### Task 8: Pitch screen (Screen A)

**Files:**
- Create: `src/components/StrikeZone.tsx`, `src/lib/coords.ts` (`zoneFromTap`), `src/app/game/[id]/pitch.tsx`
- Test: `src/lib/__tests__/coords.test.ts`

**Interfaces:**
- Produces:
  - `zoneFromTap(x: number, y: number, size: { width: number; height: number }, zoneRect: { x: number; y: number; width: number; height: number }): { zone_x: number; zone_y: number }` -- zone-relative: `zone_x = (x - zoneRect.x) / zoneRect.width`, same for y with height, so 0..1 is inside the strike zone and values outside 0..1 are the ball area; clamped to [-0.5, 1.5]; origin top-left, y grows downward (documented in the file header). `fieldFromTap` in Task 9 normalizes 0..1 over the whole field drawing instead and clamps to 0..1 (it feeds `hit_locations`, which are clamped server-side too).
  - `<StrikeZone value onChange />` where `value: {zone_x, zone_y} | null`.
  - `recordPitch(gameId, outcome, zone)`, `recordFreeBase(gameId, kind, zone)`, `undoLast(gameId)` in `game-api.ts` as `useMutation` hooks that invalidate `useGameState`.

- [ ] **Step 1: Write failing tests** for `zoneFromTap` with `size = {width: 260, height: 230}` and `zoneRect = {x: 55, y: 40, width: 150, height: 150}`: a tap at the zone centre `(130, 115)` returns `(0.5, 0.5)`; a tap at the zone's top-left corner `(55, 40)` returns `(0, 0)`; a tap just outside the zone on the right `(235, 115)` returns `zone_x = 1.2`, `zone_y = 0.5` (ball area, not clamped to 1); a tap at `(-10, 5000)` clamps to `(-0.5, 1.5)` (Review Focus 7).
- [ ] **Step 2: Run** `npx jest src/lib/__tests__/coords.test.ts` -- expect FAIL.
- [ ] **Step 3: Implement** `coords.ts`, `StrikeZone`, and the screen: count badge and batter at top, zone, a 2x2 grid of Ball / Called strike / Swing and miss / Foul, a full-width "In play" that routes to `/game/[id]/in-play` passing the pending zone through router params (nothing written), a row with Undo, Hit by pitch, Walk. Outcome buttons are disabled while a mutation is in flight (Review Focus 6). When the returned state has `pa_open === false`, show a brief toast naming the result and return to the overview.
- [ ] **Step 4: Run** `npx jest`, `npx tsc --noEmit`, `npm run lint`; manually score: ball, strike, foul with two strikes, a strikeout, a walk, undo.
- [ ] **Step 5: Commit** `git commit -m "feat(app): pitch entry screen"`

### Task 9: Ball-in-play screen (Screen B)

**Files:**
- Create: `src/components/{Field,RunnerRow}.tsx`, `src/lib/advances.ts`, `src/app/game/[id]/in-play.tsx`
- Modify: `src/lib/coords.ts` (`fieldFromTap`)
- Test: `src/lib/__tests__/advances.test.ts`, `src/lib/__tests__/coords.test.ts`

**Interfaces:**
- Produces:
  - `type Result = 'single'|'double'|'triple'|'home_run'|'groundout'|'flyout'|'fielders_choice'|'reached_on_error'`
  - `type Advance = { runner_id: string; from_base: 0|1|2|3; to_base: 1|2|3|4|null; is_out: boolean; advance_reason: string }`
  - `suggestAdvances(result: Result, runners: {first: string|null; second: string|null; third: string|null}, batterId: string): Advance[]` -- hit: batter to N bases, each runner forced/moved N bases (capped at 4); `groundout`/`flyout`: batter out, runners stay; `fielders_choice`: batter to 1st, runner on 1st out; `reached_on_error`: batter to 1st, runners stay unless forced; `home_run`: everyone scores.
  - `fieldFromTap(x, y, size): { landing_x: number; landing_y: number }` -- home plate at bottom centre, clamped 0..1, same top-left origin convention as `zoneFromTap`.
  - `<Field value onChange />`, `<RunnerRow label advance onChange />` with choices Stay / 2nd / 3rd / Home / Out limited to bases at or past the current one.
  - Screen: hit spot, result buttons, runner rows only for occupied bases (batter row always), "Confirm at-bat" calls `record_ball_in_play` once and returns to the overview.

- [ ] **Step 1: Write failing tests**: `suggestAdvances('double', {first:'r1', second:null, third:null}, 'b')` gives batter to 2, runner to 3; `'single'` with bases loaded scores the runner from 3rd; `'groundout'` marks only the batter out; `'fielders_choice'` with a runner on 1st marks that runner out and the batter safe at 1st; `fieldFromTap` clamps out-of-field taps.
- [ ] **Step 2: Run** `npx jest src/lib/__tests__/advances.test.ts src/lib/__tests__/coords.test.ts` -- expect FAIL.
- [ ] **Step 3: Implement** `advances.ts`, `fieldFromTap`, `Field`, `RunnerRow`, and the screen. Selecting a result re-runs `suggestAdvances` and resets runner rows; manual changes persist until the next result change. Block "Confirm" until a result is selected; a hit location is optional only if the user taps "Skip location" (default requires it, since the user wants hit location recorded).
- [ ] **Step 4: Run** `npx jest`, `npx tsc --noEmit`, `npm run lint`; manually score a single with a runner advancing, a double play, and a home run; confirm Back writes nothing.
- [ ] **Step 5: Commit** `git commit -m "feat(app): ball-in-play screen"`

### Task 10: Box score, substitutions, end game, and end-to-end check

**Files:**
- Create: `src/app/game/[id]/box-score.tsx`, `src/app/game/[id]/substitutions.tsx`, `src/lib/format.ts`
- Test: `src/lib/__tests__/format.test.ts`

**Interfaces:**
- Produces:
  - `formatInnings(outs: number): string` -- `formatInnings(19)` is `"6.1"`, `formatInnings(20)` is `"6.2"`, `formatInnings(18)` is `"6.0"`.
  - Box score screen: batting table per team from `v_batting_stats` (AB, H, R? omitted this pass, RBI, BB, K) and pitching table from `v_pitching_stats` with `IP` via `formatInnings` and `ER` labelled "ER (approx.)".
  - Substitutions screen: pick team, pick outgoing lineup player, pick incoming roster player, type and position, call `substitute`.
  - "End game" on the overview calls `end_game` and routes to Games.

- [ ] **Step 1: Write failing test** for `formatInnings` at 0, 1, 2, 3, 19, 20.
- [ ] **Step 2: Run** `npx jest src/lib/__tests__/format.test.ts` -- expect FAIL.
- [ ] **Step 3: Implement** `format.ts` and the three screens.
- [ ] **Step 4: Full verification**: `npx supabase test db`, `npx jest`, `npx tsc --noEmit`, `npm run lint` all pass. Then run the verification checklist in the spec (sign in, two rosters, lineups, start, score balls/strikes/foul/strikeout/walk/single with advancing runner/double play, undo a pitch and an at-bat, Back from Screen B saves nothing) at a 375x812 viewport using the built-in browser or Expo Go, and confirm no scrolling on Screens A and B.
- [ ] **Step 5: Commit** `git commit -m "feat(app): box score, substitutions, and end game"`

---

## Self-review

- **Spec coverage:** sign-in (T4), tabs and placeholders (T4/T5), games list (T5), roster minimal CRUD and default season (T5), new game flow with inline add-player and validation (T6), overview with scoreboard/situation/order/Substitutions (T7/T10), pitch screen with optional pre-selected location and Walk/HBP/Undo (T8), in-play screen with Back-saves-nothing, hit location, results, runner rows (T9), RPC step including walk/HBP gap decision and undo (T1-T3). Box score table (T10).
- **Types:** `GameState` defined once above and used in T7-T9; RPC names (`start_game`, `record_pitch`, `record_ball_in_play`, `record_free_base`, `undo_last`, `substitute`, `end_game`, `get_game_state`) match across tasks; `LineupSlot`, `Advance`, `Result` are defined where first produced.
- **Not covered, deliberately:** fielding credits (fielding stats empty), offline, roles, past-game detail, editing/deleting rosters.
