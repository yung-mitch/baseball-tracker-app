# UX Improvements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut taps and dead ends from scoring and setup, and add a results screen, a season calendar, default lineups and an in-app appearance setting.

**Architecture:** Mostly app-side work in the Expo Router app. Shared pieces are built once and reused: a `MonthGrid` (calendar and date picker), a `FilterSheet` (every filtered list) and a pure `applyDefaultLineup`. The one database change is a `team_default_lineups` table written only through a SECURITY DEFINER RPC.

**Tech Stack:** Expo SDK 57 (expo-router), TypeScript strict, TanStack Query, Supabase Postgres (RLS, pgTAP), Jest + React Native Testing Library, `@react-native-async-storage/async-storage` (already a dependency).

**Spec:** `docs/superpowers/specs/2026-11-05-ux-improvements-design.md`

## Global Constraints

- Branch: `v2/ux-improvements`, cut from `v2/simple-leagues`.
- Expo SDK 57. Read https://docs.expo.dev/versions/v57.0.0/ before writing app code (AGENTS.md).
- The database is the authority. The app's permission mirror (`src/lib/permissions.ts`) only hides controls.
- Every new migration and `public` function, table or view goes in `docs/handbook/data-model.md`. `src/lib/__tests__/handbook.test.ts` must pass.
- Update the handbook pages a change affects in the same commit (see "Keeping it current" in `docs/handbook/README.md`). Number new decisions in `docs/handbook/decisions.md` from **D-106** up.
- Times are entered and shown in the **league's time zone** (`src/lib/schedule.ts` `fromUtcIso` / `toUtcIso`), never the device's.
- Nothing adds a tap to the pitch-by-pitch path.
- Never stage `.env.example`, `.env.development`, `Modelfile` or `.claude/launch.json`.
- Gates before each commit: `npx tsc --noEmit`, `npm run lint`, and the jest tests touched. For DB tasks also run `npx supabase test db`. The final task runs everything.

## Review Focus

1. **A plate appearance ends the game** (walk-off, or the end-of-game suggestion appears). The pitch screen must not show a "next batter" for a finished game; the end banner stays reachable. Covered in Task 5.
2. **A double tap during the result banner** must not record a pitch against the next batter before the screen refreshes. The banner lock stays until the next batter is shown. Covered in Task 5.
3. **Re-opening a filled lineup slot to change only the position** must not jump to another slot. Covered in Task 1.
4. **A default lineup naming a player who has left the team** fills that slot empty and never errors. Covered in Tasks 9 and 10.
5. **12-hour edge times**: 12:00 AM is 00:00 and 12:00 PM is 12:00, in both directions. Covered in Task 7.

---

### Task 1: Lineup slot auto-advance

**Files:**
- Modify: `src/components/lineup-editor.tsx` (`LineupBuilder`, around lines 233–371)
- Test: `src/components/__tests__/LineupScreen.test.tsx` (add a `describe('auto-advance')` block)

**Interfaces:**
- Produces: `LineupBuilder` keeps its props. New behaviour only.

- [ ] **Step 1: Write failing tests**

Render `LineupBuilder` with 3 candidates (A with primary position `SS`, B with none, C with `CF`) and an empty 9-slot draft held in a test wrapper's state.
- `picks a player with a usual position → slot 1 collapses, slot 2 opens`: press `Slot 1 player A`. Expect `Batting slot 1` to have `expanded: false` and `Batting slot 2` to have `expanded: true`.
- `picks a player with no usual position → slot stays open until a position is chosen`: press `Slot 1 player B`. Expect slot 1 still expanded. Press position `C` in `Position for slot 1`. Expect slot 2 expanded.
- `editing a filled slot never advances`: fill slot 1 (A, SS). Tap `Batting slot 1` to reopen it, then choose position `2B`. Expect slot 1 still expanded and slot 2 not.
- `advances to the next unfilled slot, not just the next index`: fill slots 1–2, reopen slot 1 (stays as edit), close it, then fill slot 3. Expect slot 4 open. Then, with every slot filled except slot 2 empty, filling slot 9 opens slot 2.
- `last slot filled → everything closes`: when no unfilled slot remains, no slot has `expanded: true`.

- [ ] **Step 2: Run them and see them fail**

Run: `npx jest src/components/__tests__/LineupScreen.test.tsx -t auto-advance`
Expected: FAIL.

- [ ] **Step 3: Implement**

Track whether the open slot was **filled when it was opened** (`openedFilled` state set on header press and when auto-opened). After `choosePlayer` or a position change, compute the patched slot. If `!openedFilled` and the slot has both `player_id` and `fielding_position`, set `activeIndex` to the first index after the current one (wrapping) whose slot lacks a player or position, or `null` if none. Deselecting a player (tapping the selected one) never advances.

- [ ] **Step 4: Run tests and see them pass**

Run: `npx jest src/components/__tests__/LineupScreen.test.tsx`
Expected: PASS (existing tests too).

- [ ] **Step 5: Handbook and commit**

Add D-106 "Lineup slots auto-advance once a player and position are set; editing a filled slot never moves you" to `docs/handbook/decisions.md`.

```bash
git add src/components/lineup-editor.tsx src/components/__tests__/LineupScreen.test.tsx docs/handbook/decisions.md
git commit -m "feat(app): lineup slots auto-advance"
```

---

### Task 2: Appearance setting

**Files:**
- Create: `src/lib/appearance.ts`
- Modify: `src/hooks/use-theme.ts` (`AppThemeProvider`, `useThemeName`)
- Modify: `src/app/(tabs)/settings/index.tsx` (an Appearance section at the top, visible to every member)
- Test: `src/hooks/__tests__/use-theme.test.tsx`, `src/components/__tests__/SettingsScreens.test.tsx`

**Interfaces:**
- Produces:
  - `export type AppearanceChoice = 'system' | 'standard' | 'dark' | 'highContrast'`
  - `export const APPEARANCE_STORAGE_KEY = 'appearance'`
  - `export function resolveThemeName(choice: AppearanceChoice, systemScheme: 'light' | 'dark' | null | undefined, systemHighContrast: boolean): ThemeName`
  - `export function useAppearance(): { choice: AppearanceChoice; setChoice: (c: AppearanceChoice) => void }`, from the context `AppThemeProvider` now provides

- [ ] **Step 1: Failing tests**

- `resolveThemeName`:
  - `('system', 'dark', false) → 'dark'`
  - `('system', 'light', true) → 'highContrast'`
  - `('system', 'light', false) → 'standard'`
  - `('dark', 'light', false) → 'dark'`
  - `('standard', 'dark', true) → 'standard'`
  - `('highContrast', 'dark', false) → 'highContrast'`
- Provider: with AsyncStorage mocked to return `'dark'` for `APPEARANCE_STORAGE_KEY`, a component calling `useThemeName()` renders `dark` once loaded. `setChoice('standard')` writes `'standard'` to storage.
- An unknown stored value falls back to `'system'`.
- Settings screen: an `Appearance` radio group with the labels `Match device`, `Standard`, `Dark` and `High contrast`, shown to a viewer. Pressing `Dark` calls `setChoice('dark')`.

- [ ] **Step 2: Run them and see them fail**

Run: `npx jest src/hooks/__tests__/use-theme.test.tsx src/components/__tests__/SettingsScreens.test.tsx`

- [ ] **Step 3: Implement**

`AppThemeProvider` loads the stored choice once on mount (default `'system'` until loaded) and keeps it in state. `useThemeName` uses `resolveThemeName`. Outside the provider, the choice is `'system'`. Use `ChipGroup` (or the existing radio pattern in `ui.tsx`) for the Settings control.

- [ ] **Step 4: Run tests and see them pass**

- [ ] **Step 5: Handbook and commit**

- `docs/handbook/architecture.md` (theming section): the in-app choice overrides system detection.
- D-107: "Appearance is a per-device setting in Settings, not per account."

```bash
git commit -m "feat(app): appearance setting in Settings"
```

---

### Task 3: Filter sheet

**Files:**
- Create: `src/components/FilterSheet.tsx`
- Modify: `src/app/(tabs)/games/index.tsx`, `src/app/(tabs)/stats/index.tsx`, `src/app/(tabs)/stats/pitchers.tsx`, `src/app/(tabs)/stats/team/[id].tsx`. Each one's always-visible filter chips (team, season, sort) move into the sheet. Search boxes stay on the screen.
- Test: `src/components/__tests__/FilterSheet.test.tsx`, plus updates to `GamesScreen.test.tsx`, `StatsScreen.test.tsx`, `PitchersScreen.test.tsx` and `TeamStatsScreen.test.tsx`

**Interfaces:**
- Produces:
  - `export function filterButtonLabel(activeCount: number): string`. Returns `'Filters'` for 0 and `` `Filters · ${n}` `` otherwise.
  - `export function FilterSheet({ activeCount, children, title = 'Filters' }: { activeCount: number; children: ReactNode; title?: string }): JSX.Element`. It renders a button labelled `filterButtonLabel(activeCount)`. Pressing it opens a slide-up `Modal` (`animationType="slide"`, transparent, bottom-anchored panel, matching the runner sheet's look: rounded top corners, grabber) with `children` and a `Done` button. Filters apply as they change.

  *(The runner sheet is a route-level form sheet. Filters live inside a screen, so this sheet is a component-level `Modal`. Record this as D-108.)*

- [ ] **Step 1: Failing tests**

- `filterButtonLabel(0) === 'Filters'` and `filterButtonLabel(2) === 'Filters · 2'`.
- `FilterSheet`: the children aren't rendered until the button is pressed. After pressing, they are. `Done` hides them.
- Games screen: with a team picked, the button reads `Filters · 1`, and the `Team` chips aren't on screen until the button is pressed. Each stats screen gets the same assertion for its own filters.

- [ ] **Step 2: Run them and see them fail. Step 3: Implement. Step 4: Run them and see them pass.**

Run: `npx jest src/components/__tests__/FilterSheet.test.tsx src/components/__tests__/GamesScreen.test.tsx src/components/__tests__/StatsScreen.test.tsx src/components/__tests__/PitchersScreen.test.tsx src/components/__tests__/TeamStatsScreen.test.tsx`

- [ ] **Step 5: Handbook and commit**

Record D-108, and update the screens' descriptions in `docs/handbook/architecture.md` if it lists them.

```bash
git commit -m "feat(app): filters move into a slide-up sheet"
```

---

### Task 4: Stuck spinner (diagnose first)

**Files:**
- Investigate: `src/app/game/[id]/index.tsx`, `src/app/game/[id]/pitch.tsx` (`goToOverview` → `goBackOr(router, …)`, which uses `router.canGoBack()`, which counts tab history), `src/app/game/[id]/in-play.tsx` (`router.dismissTo`), `src/lib/nav.ts`, `src/hooks/use-live-game.ts`, `src/lib/game-api.ts` (the query keys and `enabled` flags of the overview's queries)
- Test: `src/components/__tests__/GameOverview.test.tsx` or `Navigation.test.tsx`

Use superpowers:systematic-debugging.

- [ ] **Step 1: Reproduce in the web build**

Use the `web` launch config, the seeded `scorer@` account and an in-progress game. Score at-bats until the overview shows a spinner that never clears. Record:
- which query is pending (React Query devtools or `queryClient.getQueryCache()` in the console)
- its `fetchStatus` (`paused`, `idle` or `fetching`) and its `enabled` flag
- the navigation state

Time box: 45 minutes.

- [ ] **Step 2: Write a failing test** that pins the cause you found. Typical shapes:
  - a query whose `enabled` depends on a param that is undefined after `dismissTo`
  - a mutation that leaves a query in `pending` with `fetchStatus: 'idle'`
  - a `LoadingState` branch that keys on `isPending` of a disabled query (`isPending` stays true forever for a disabled query with no data, so use `isLoading`, or check `enabled`)

- [ ] **Step 3: Fix the cause.** If you couldn't reproduce it within the time box, make the defensive fix: audit every `LoadingState` branch on the game screens for `isPending` on a query that can be disabled, switch those to `isLoading`, and test one such case. Say in the report that it wasn't reproduced.

- [ ] **Step 4: Run the game screen tests**

Run: `npx jest src/components/__tests__/GameOverview.test.tsx src/components/__tests__/PitchScreen.test.tsx src/components/__tests__/InPlayScreen.test.tsx src/components/__tests__/Navigation.test.tsx`

- [ ] **Step 5: Handbook and commit**

Add a `docs/handbook/testing.md` note if a new test pattern was used, and a decision entry only if the fix is a choice someone could question.

```bash
git commit -m "fix(app): overview spinner never clears after an at-bat"
```

---

### Task 5: At-bat flow stays on the pitch screen

**Files:**
- Create: `src/lib/at-bat-flow.ts`
- Modify:
  - `src/app/game/[id]/pitch.tsx`: the `submit` `onSuccess`. Rename `RESULT_BANNER_MS`'s doc comment to "before the next batter or the overview".
  - `src/app/game/[id]/in-play.tsx`: its `onSuccess` and "Back to game".
  - `src/app/game/[id]/runners.tsx`: after a runner event that retires the side.
  - `src/components/EndGameBanner.tsx`: `useEndGameFlow` `onSuccess` → `router.replace(`/game/${gameId}/results`)` instead of `/games`.
- Test: `src/lib/__tests__/at-bat-flow.test.ts`, `PitchScreen.test.tsx`, `InPlayScreen.test.tsx`, `RunnersScreen.test.tsx`

**Interfaces:**
- Produces: `export type AfterPlay = 'stay' | 'overview' | 'results'` and `export function afterPlay(before: GameState, after: GameState): AfterPlay`
  - `'results'` when `after.status === 'completed'`
  - `'overview'` when `after.inning !== before.inning || after.half !== before.half`, or when `after.end_reason !== null` (the end-of-game prompt is up, so the scorer decides on the overview)
  - `'stay'` otherwise
- Consumes: Task 6's route `/game/[id]/results` (in tests, assert on the `router.replace` argument).

- [ ] **Step 1: Failing tests**

- `afterPlay`:
  - same half, outs 0→1 → `'stay'`
  - half `top`→`bottom` → `'overview'`
  - inning 3→4 → `'overview'`
  - `end_reason` null→`'mercy'` → `'overview'`
  - status → `'completed'` → `'results'`
- PitchScreen: a strikeout with outs 0→1 shows the banner. After `RESULT_BANNER_MS` (fake timers), `router.back` and `replace` were **not** called, the banner is gone and the new batter's name shows. During the banner, pressing `Ball` records nothing.
- PitchScreen: a strikeout that retires the side navigates to the overview as before.
- InPlay: success with the same half → `router.dismissTo('/game/<id>/pitch')`. A side change → `dismissTo('/game/<id>')`.
- Runners: an event that makes the third out → the sheet closes and the overview shows (`dismissTo('/game/<id>')`). Any other event closes the sheet back to the pitch screen, as today.
- `useEndGameFlow` success → `router.replace('/game/<id>/results')`.

- [ ] **Step 2: Run them and see them fail**

Run: `npx jest src/lib/__tests__/at-bat-flow.test.ts src/components/__tests__/PitchScreen.test.tsx src/components/__tests__/InPlayScreen.test.tsx src/components/__tests__/RunnersScreen.test.tsx`

- [ ] **Step 3: Implement**

- In `pitch.tsx`, after the banner timer: on `'stay'`, `setBanner(null)`, which unlocks the screen with the new state. On `'overview'`, call the existing `goToOverview`, using Task 4's fixed navigation. On `'results'`, `router.replace` to results.
- `in-play.tsx` uses `afterPlay(stateBeforeSend, next)`.
- Keep the busy/locked guards.

- [ ] **Step 4: Run them and see them pass**

- [ ] **Step 5: Handbook and commit**

- `docs/handbook/architecture.md` (scoring flow): the pitch screen stays for the next batter.
- D-109: "After an at-bat the pitch screen stays for the next batter; side changes and end-of-game prompts return to the overview."

```bash
git commit -m "feat(app): stay on the pitch screen between batters"
```

---

### Task 6: Results screen

**Files:**
- Create: `src/app/game/[id]/results.tsx`, `src/lib/results.ts`
- Modify:
  - `src/app/game/[id]/_layout.tsx`: register `results` with `title: 'Final'` and `headerBackVisible: false`
  - `src/app/game/[id]/index.tsx`: a completed game shows a "Results" link
  - `src/lib/games-api.ts` or `src/lib/results.ts`: a next-game query
- Reuse: `src/components/BoxScoreTables.tsx`, `src/lib/box-score.ts` (`buildBoxScore`), the box-score screen's data hooks, `useStandings` (`src/lib/stats-api.ts`), `gameWhenLabel` (`src/lib/schedule.ts`)
- Test: `src/lib/__tests__/results.test.ts`, `src/components/__tests__/ResultsScreen.test.tsx`

**Interfaces:**
- Produces:
  - `export function recordLabel(row: Pick<StandingRow, 'wins' | 'losses' | 'ties'> | undefined): string`. Returns `'4-2'`, or `'4-2-1'` with ties, or `'0-0'` when there's no row. Check `StandingRow`'s real field names.
  - `export function nextGameFor<T extends Pick<GameListItem, 'id' | 'status' | 'scheduledAt' | 'homeTeamId' | 'awayTeamId'>>(games: readonly T[], teamId: string, after: string): T | null`. It returns the earliest `status === 'scheduled'` game involving `teamId` with `scheduledAt > after`, from games of the same season.
  - `export function summaryLine(endReason: EndReason | null): string | null`. Mercy → `'Ended early: mercy rule'`, time → `'Ended early: time limit'`, null or regulation → null. Match the real `EndReason` values in `game-state.ts`.

- [ ] **Step 1: Failing tests**

- `nextGameFor`:
  - skips `cancelled`, `postponed`, `completed` and earlier games
  - skips games with a null `scheduledAt`
  - picks the earliest later game
  - returns null when there's none
- `recordLabel` covers the three cases above.
- The screen, with mocked data, shows:
  - the final score
  - both teams' records
  - each team's next game: `gameWhenLabel` text, opponent name and venue, or `No game scheduled`
  - the box score tables
  - a `Home` button that calls `router.replace('/home')`

- [ ] **Step 2: Run them and see them fail. Step 3: Implement. Step 4: Run them and see them pass.**

The `after` argument is the game's `scheduledAt`, or its start time when it has no `scheduledAt`.

Run: `npx jest src/lib/__tests__/results.test.ts src/components/__tests__/ResultsScreen.test.tsx src/components/__tests__/GameOverview.test.tsx`

- [ ] **Step 5: Handbook and commit**

Update `docs/handbook/architecture.md` (screens list).

```bash
git commit -m "feat(app): end-of-game results screen"
```

---

### Task 7: Month grid, date picker and 12-hour time

**Files:**
- Create: `src/components/MonthGrid.tsx`, `src/lib/calendar.ts`
- Modify:
  - `src/components/ScheduleGameScreen.tsx` (lines ~279–299): replace the date and time `TextField`s with `MonthGrid` (date) plus hour, minute and AM/PM controls
  - `src/lib/schedule.ts`: `ScheduleInput.time` stays `HH:MM` 24-hour internally, converted at the edge. Update `TIME_MESSAGE` and `DATE_MESSAGE` copy.
  - Every game-time display that isn't already 12-hour uses `timeLabel`
- Test: `src/lib/__tests__/calendar.test.ts`, `src/lib/__tests__/schedule.test.ts`, `src/components/__tests__/ScheduleGameScreen.test.tsx`

**Interfaces:**
- Produces:
  - `export function monthMatrix(year: number, month: number /* 1-12 */): (string | null)[][]`. Returns weeks Sunday-first, each cell a `YYYY-MM-DD` or `null` padding.
  - `export function addMonths(year: number, month: number, delta: number): { year: number; month: number }`
  - `export function to12h(time24: string): { hour: number /* 1-12 */; minute: number; meridiem: 'AM' | 'PM' }`
  - `export function to24h(hour: number, minute: number, meridiem: 'AM' | 'PM'): string /* HH:MM */`
  - `export function MonthGrid({ year, month, selected, marked, onSelect, onMonthChange }: { year: number; month: number; selected?: string | null; marked?: ReadonlySet<string>; onSelect: (date: string) => void; onMonthChange: (ym: { year: number; month: number }) => void })`
    - each day is a button labelled like `November 5, 2026`, with `selected` state
    - marked days get a dot and `, games` in the accessibility label
    - prev/next arrows are labelled `Previous month` and `Next month`

- [ ] **Step 1: Failing tests**

- `to12h`:
  - `'00:00'` → 12, 0, AM
  - `'12:00'` → 12, 0, PM
  - `'13:05'` → 1, 5, PM
  - `'11:59'` → 11, 59, AM
- `to24h` is the inverse of all four.
- `monthMatrix(2026, 11)`: the first week starts `'2026-11-01'` (a Sunday) and the last real cell is `'2026-11-30'`. `monthMatrix(2027, 2)` has 28 days.
- `addMonths(2026, 12, 1)` → `{2027, 1}`, and `addMonths(2026, 1, -1)` → `{2025, 12}`.
- ScheduleGameScreen:
  - picking Nov 12 and 7:30 PM submits `toUtcIso('2026-11-12', '19:30', tz)`
  - an edit of a game at 18:00 local shows `6`, `00` and PM selected
  - an edit allowed to be unscheduled still has a way to clear the date and time (a `Clear date and time` button)

- [ ] **Step 2: Run them and see them fail. Step 3: Implement. Step 4: Run them and see them pass.**

Hour and minute controls: hour as chips 1–12, minute as chips 00/15/30/45 plus a numeric field for other minutes *(builder may choose steppers instead; keep them one-tap)*.

Run: `npx jest src/lib/__tests__/calendar.test.ts src/lib/__tests__/schedule.test.ts src/components/__tests__/ScheduleGameScreen.test.tsx`

- [ ] **Step 5: Handbook and commit**

D-110: "One in-app month grid serves as the calendar and the date picker; no native picker dependency."

```bash
git commit -m "feat(app): date picker and 12-hour time for scheduling"
```

---

### Task 8: Season calendar

**Files:**
- Create: `src/components/SeasonCalendar.tsx`
- Modify: `src/app/(tabs)/games/index.tsx`. Add a `List` / `Calendar` view switch at the top. It's one tap and isn't a filter, so it stays visible. The calendar uses the same season and team state as the list. Its filters live in Task 3's `FilterSheet`.
- Reuse: `MonthGrid`, `filterGamesByTeam`, `groupGamesByLocalDate`/`fromUtcIso`, `resolveMyTeamId` (`src/lib/memberships.ts`)
- Test: `src/lib/__tests__/calendar.test.ts` (add to it), `src/components/__tests__/GamesScreen.test.tsx`

**Interfaces:**
- Produces:
  - `export function gameDay(game: Pick<GameListItem, 'scheduledAt' | 'startedAt'>, timeZone: string): string | null`. Returns the local date of `scheduledAt`, else of `startedAt`, else null. Check the real field names on `GameListItem`, and add `startedAt` to the `useGames` select if it's missing.
  - `export function gamesByDay<T>(games: readonly T[], timeZone: string, day: (g: T, tz: string) => string | null): Map<string, T[]>`. Each day's games are sorted by time.
  - `export function initialCalendarMonth(today: string, seasonGameDays: readonly string[]): { year: number; month: number }`. Returns today's month, or the first game day's month when every game day is after today.

- [ ] **Step 1: Failing tests**

- `gameDay` uses `scheduledAt` in the league time zone: 2026-11-06T03:00Z in `America/Chicago` → `'2026-11-05'`. With no schedule it falls back to `startedAt`.
- `initialCalendarMonth('2026-11-05', ['2027-03-01'])` → `{2027, 3}`. `('2026-11-05', ['2026-10-01', '2026-12-01'])` → `{2026, 11}`.
- Games screen:
  - pressing `Calendar` shows the month grid with game days marked
  - pressing a marked day lists its games (time, teams, venue, status), and pressing a game opens `/game/<id>`
  - for a member with my team set, the filter starts on that team and the button reads `Filters · 1`. A member without one starts on every team.

- [ ] **Step 2: Run them and see them fail. Step 3: Implement. Step 4: Run them and see them pass.**

The team filter's starting value comes from `resolveMyTeamId`, applied to both views. Today the list starts on every team. Starting the list on my team as well keeps the two views consistent *(builder call; record it as D-111)*.

- [ ] **Step 5: Handbook and commit**

Update `docs/handbook/architecture.md` and record D-111.

```bash
git commit -m "feat(app): season calendar on the Games tab"
```

---

### Task 9: Default lineup — database

**Files:**
- Create: `supabase/migrations/20261105000100_default_lineups.sql`, `supabase/tests/49_default_lineups_test.sql`
- Modify: `src/lib/database.types.ts` (regenerate), `docs/handbook/data-model.md` (table, RPC, migration history), `docs/handbook/permissions.md` (matrix row "Set a team's default lineup: owner ✓, scorer ✓, viewer ✗")

**Interfaces:**
- Produces:
  - Table `public.team_default_lineups`:
    - `team_id uuid primary key references public.teams(id) on delete cascade`
    - `league_id uuid not null references public.leagues(id) on delete cascade`, set from the team
    - `slots jsonb not null`: an array of `{ "player_id": uuid|null, "fielding_position": text|null }`, 1–30 entries
    - `updated_at timestamptz not null default now()`
    - `updated_by uuid references auth.users(id)`
  - RLS: select for `private.is_league_member(league_id)`. No direct insert, update or delete grants.
  - `public.save_default_lineup(p_team_id uuid, p_slots jsonb) returns void`: SECURITY DEFINER, `search_path = public, pg_temp`, granted to `authenticated` only. It raises:
    - `42501` unless `private.is_league_scorer(team's league)`
    - `22023` if the team's `kind` is `'name_only'`
    - `22023` if `p_slots` isn't a 1–30 element array of objects with those two keys
    - `22023` if a non-null `player_id` repeats, or isn't a non-placeholder, non-light player who has a `roster_entries` row on this team in any season
    - `22023` if a non-null position isn't one of the app's positions (reuse the check `save_lineup` uses)
    - otherwise it upserts
  - `public.clear_default_lineup(p_team_id uuid) returns void`: same auth and kind checks, then deletes the row.

- [ ] **Step 1: Write the pgTAP tests**, following the fixtures of `48_final_review_fixes_test.sql`:
  - an owner saves, then reads the row back
  - a scorer saves
  - a viewer gets `42501`
  - a non-member can't select the row
  - a name-only team gets `22023`
  - a duplicate player, a player from another team, a placeholder player and 31 slots each get `22023`
  - an empty slot (`player_id` null) is allowed
  - a second save replaces the first
  - clearing deletes the row
  - a direct `insert` as an authenticated user is denied

- [ ] **Step 2: Run them and see them fail**

Run: `npx supabase test db`
Expected: 49 fails.

- [ ] **Step 3: Write the migration. Step 4: Reset, test and regenerate**

Run:
- `npx supabase db reset`
- `npx supabase test db` (expect all pass)
- `npx supabase gen types typescript --local > src/lib/database.types.ts`
- `npx jest src/lib/__tests__/handbook.test.ts` (expect PASS after the handbook edits)

- [ ] **Step 5: Commit**

D-112: "Default lineups are per team, not per season, and owners and scorers set them through an RPC."

```bash
git commit -m "feat(db): team default lineups"
```

---

### Task 10: Default lineup — app

**Files:**
- Create: `src/lib/default-lineup-api.ts`
- Modify:
  - `src/lib/lineup.ts`: add `applyDefaultLineup`
  - `src/lib/permissions.ts`: add `canEditDefaultLineup = canScoreGame`-level (owner or scorer)
  - `src/app/(tabs)/rosters/team/[id].tsx`: for rostered teams, add a "Default lineup" section. It opens an editor that uses `LineupBuilder` with the team's current-season candidates, plus `Save` and `Clear`, shown to `canEditDefaultLineup` only. Everyone else sees it read-only or not at all. Put the editor in a new route `src/app/(tabs)/rosters/team/[id]/default-lineup.tsx`.
  - `src/components/lineup-editor.tsx` (new-game `LineupEditor`) and `src/app/game/[id]/lineup.tsx`: a `Use default lineup` button, shown only when the team has a default.
- Test: `src/lib/__tests__/lineup.test.ts`, `src/lib/__tests__/permissions.test.ts`, `src/components/__tests__/LineupScreen.test.tsx`, a new `src/components/__tests__/DefaultLineupScreen.test.tsx`

**Interfaces:**
- Consumes: Task 9's `team_default_lineups` table and `save_default_lineup` / `clear_default_lineup`.
- Produces:
  - `export function applyDefaultLineup(current: DraftSlot[], defaults: readonly DraftSlot[], eligible: ReadonlySet<string>): DraftSlot[]`. The result length is `max(current.length, defaults.length)`. For each index, keep a current slot that has a player. Otherwise take the default slot's player only if it's in `eligible` and not already used anywhere in the result. Take the default's position whenever the slot's own position is empty and the default slot's player was taken, or when both players are null.
  - `useDefaultLineup(teamId: string)`: a query keyed `['default-lineup', leagueId, teamId]`, returning `DraftSlot[] | null`
  - `useSaveDefaultLineup()` and `useClearDefaultLineup()`: mutations that invalidate that key

- [ ] **Step 1: Failing tests**

- `applyDefaultLineup`:
  - an empty current → the defaults are copied, minus ineligible players (their slots stay empty but keep the position)
  - a partly filled current → filled slots are untouched, and a default player already placed elsewhere is skipped
  - a longer default extends the lineup
- `permissions`: owner and scorer → `canEditDefaultLineup` true, viewer → false.
- The team page shows `Default lineup` for a scorer and not for a viewer, and doesn't show it on a name-only team.
- The editor's Save calls `save_default_lineup` with the slots.
- On the new-game lineup, `Use default lineup` fills the draft, and it doesn't render when the team has no default.

- [ ] **Step 2: Run them and see them fail. Step 3: Implement. Step 4: Run them and see them pass.**

Run: `npx jest src/lib/__tests__/lineup.test.ts src/lib/__tests__/permissions.test.ts src/components/__tests__/LineupScreen.test.tsx src/components/__tests__/DefaultLineupScreen.test.tsx src/components/__tests__/TeamRosterScreen.test.tsx`

- [ ] **Step 5: Handbook and commit**

Update `docs/handbook/permissions.md` (the app mirror) and `architecture.md` (screens).

```bash
git commit -m "feat(app): default lineups with one-tap use"
```

---

### Task 11: Seed, full verification and browser smoke test

**Files:**
- Modify: `supabase/seed.sql`. Give Riverside Rockets a default lineup of nine of its rostered players.
- Modify: `docs/handbook/README.md` "Keeping it current" if new kinds of change appeared. Add a short "UX improvements" note to `docs/HANDOFF.md`.

- [ ] **Step 1: Seed, then reset and run every check**

Run:
- `npx supabase db reset`
- `npx supabase test db`
- `npx tsc --noEmit`
- `npm run lint`
- `npm test`

Expected: all green.

- [ ] **Step 2: Browser smoke test** (`web` launch config, as `scorer@`)

1. Set the Appearance to Dark.
2. Open the calendar and pick a day.
3. Start an ad-hoc game against a name-only team.
4. Use the default lineup.
5. Score a strikeout and see the next batter on the pitch screen.
6. Retire the side and see the overview.
7. End the game and see the results screen.
8. Press Home.

Confirm no spinner gets stuck.

- [ ] **Step 3: Commit**

```bash
git commit -m "chore: seed default lineup, handbook sweep"
```
