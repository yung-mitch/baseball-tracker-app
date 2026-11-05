# UX improvements suite — design

Date: 2026-11-05
Branch: new branch `v2/ux-improvements` from `v2/simple-leagues` *(my call)*

## Intent

The operator is a parent scoring their kid's game, one-handed, at the field. Every extra tap, dead-end spinner or trip back to the overview costs them a pitch. This suite removes friction from scoring and setup, and adds the two views families ask for: "how did it end?" and "when do we play?".

Success: a parent sets a lineup in about one tap per slot, scores a whole half inning without leaving the pitch screen, sees a results screen when the game ends, and finds next week's game on a calendar.

## Goals

1. **At-bat flow.** After an at-bat ends, stay on the pitch screen for the next batter. Go back to the game overview only when the half inning ends.
2. **Results screen** when a game ends. It shows a summary, the box score, each team's updated record and each team's next scheduled game, with a button home.
3. **Season calendar** for the whole league, filterable by team.
4. **Scheduling**: a date picker and a 12-hour time with AM/PM.
5. **Default lineup** per team, applied with one tap.
6. **Stuck spinner fixed**: the loading spinner that never clears.
7. **Fewer lineup taps**: slots auto-advance.
8. **Appearance setting**: dark mode and high contrast reachable in the app.
9. **Filter sheet**: filters move behind one button that opens a slide-up sheet.

## Non-goals

- No change to scoring rules, the event log or the permission model (except the new default-lineup write).
- No theme button in screen headers. Settings only, for now.
- No calendar export, reminders or notifications.

## Anti-goals

- Nothing may add a tap to the pitch-by-pitch path.
- Auto-advance must never move the user while they're editing a slot that's already filled.

## Details

### 1. At-bat flow (`src/app/game/[id]/pitch.tsx`, `in-play.tsx`)

- Today a finished at-bat shows the result banner, then `goToOverview` after `RESULT_BANNER_MS`. The in-play screen `dismissTo`s the overview.
- New behaviour after a plate appearance ends (walk, HBP, strikeout, ball in play, free base):
  - **Same half inning**: the banner shows as it does today, then the pitch screen shows the next batter in place. Ball in play: in-play returns to the pitch screen, not to the overview.
  - **Half inning over** (the side changed, or 3 outs): back to the game overview.
  - **Game over** (status completed, or the end-of-game prompt is accepted): go to the results screen.
- Runner events from the runner sheet that end the half inning (for example a caught stealing for the third out) also return to the overview.

### 2. Results screen (new route, e.g. `src/app/game/[id]/results.tsx`)

- Shown when a game ends through the app. Also reachable for any completed game *(my call: the game overview of a completed game links to it)*.
- Contents:
  - final score and teams
  - a one-line summary (for example the end reason when it isn't regulation: mercy or time)
  - the box score: line score plus batting and pitching lines (reuse the existing box-score screen's parts)
  - each team's updated record for the season (W-L-T from standings)
  - each team's next scheduled game: date, 12-hour time, opponent and location, or "No game scheduled"
- One primary button: **Home**. It replaces the navigation stack so Back doesn't return into the finished game.

### 3. Season calendar

- A month grid with a dot on each game day, and arrows to move between months. It opens on the current month *(my call: or on the season's first month when the season hasn't started)*.
- Tapping a day lists that day's games: time (12-hour), teams, location and status. Tapping a game opens it.
- **Team filter** in the filter sheet (§9). It starts on the current user's "my team" when one is set, and otherwise on the whole league.
- Season: the active season by default, switchable in the same filter sheet *(my call)*.
- Placement: a Calendar view on the Games tab, beside the list *(my call)*.

### 4. Scheduling date and time (`schedule-game.tsx`, `game/[id]/schedule.tsx`)

- Date: the calendar's month grid, reused as the date picker. It works the same on web and phone, so there's no native picker dependency *(my call)*.
- Time: hour (1–12), minute and an AM/PM toggle. Stored as the same timestamp as today, entered in the league's time zone (as today's form does).
- Every displayed game time across the app uses the 12-hour format with AM/PM *(my call, for consistency)*.

### 5. Default lineup

- One default lineup per team: an ordered batting order with positions. It's set from the team's page through the same `LineupBuilder`.
- **Who can set it: owners and scorers** (the product owner's answer). This is new: scorers can't edit rosters, but they can edit default lineups. The database enforces it (RLS or an RPC).
- When a game's lineup is set (ad-hoc new-game flow or scheduled game lineup), a **"Use default lineup"** button fills it in one tap. It never fills automatically.
- If a default player isn't eligible for the game (not on that season's roster), their slot is left empty for the user to fill. Positions carry over.
- Name-only teams don't have default lineups.
- *(My call)* Storage is per team, not per season.

### 6. Stuck spinner

- Symptom: a spinner that never clears, mostly when returning from the at-bat screen to the game overview (web build).
- To be diagnosed (reproduce, find the cause, fix it, add a regression test) before §1 changes that navigation. The fix must hold for the new navigation too.

### 7. Lineup slot auto-advance (`src/components/lineup-editor.tsx` `LineupBuilder`)

- Picking a player in the open slot:
  - **The slot then has a player and a position** (the position was already chosen, or the player's usual position filled it): collapse it and open the next unfilled slot. If none is left, close everything.
  - **The slot has no position yet**: stay open. Picking a position then collapses and advances in the same way.
- Changing a slot that was already filled before it was opened (re-tapping it to edit) never auto-advances. The user closes it as today.
- This applies everywhere `LineupBuilder` is used (new game, scheduled game lineup, default lineup).

### 8. Appearance setting

- A new **Appearance** section at the top of the Settings tab, visible to every member: Match device (the default), Standard, Dark, High contrast.
- Saved per device (local storage), not per account *(my call)*.
- `useThemeName` uses the saved choice when one is set and otherwise falls back to today's system detection.

### 9. Filter sheet

- On the Games list, Stats (players, pitchers, team) and the calendar: replace the always-visible filter chips with one **Filters** button showing how many filters are on ("Filters · 2").
- Tapping it opens a slide-up sheet, presented like the runner sheet (form sheet on native, transparent modal on web). It holds the same filter controls the screen had.
- Filters apply as they change *(my call)* and the sheet closes by swipe or a Done button.

## Calls made after the builder check (mine, not the product owner's)

- **Stuck spinner**: diagnosis gets a time box. If it can't be reproduced, ship a defensive fix with a test and continue to §1. If the cause is the navigation §1 rewrites, fix it as part of §1.
- **Default-lineup scope**: scorers are league-wide in v2, so an owner or scorer can set the default lineup of any rostered team in the league. The team page shows the editor only to them.
- **Next scheduled game**: the team's next game with status `scheduled` after this game's start, in the same season. If there isn't one: "No game scheduled". Name-only teams show their record like any team (standings already include them).
- **Calendar contents**: every game of the season, ad-hoc ones included, placed on the local day of their scheduled time (or start time when there's no schedule). Cancelled and postponed games show with their status. Days use the league's time zone, as the Games list already does.
- **At-bat edge cases**: declining the end-of-game prompt keeps the pitch screen. A name-only side always has placeholder batters, so there's always a next batter. Only the user who ended the game is taken to results automatically; everyone else reaches it from the completed game's overview.
- **Use default lineup**: fills only empty slots and skips players already in the lineup, so it never overwrites anything. On an empty lineup it sets the whole order.
- **Filter count**: counts every filter that's on, the calendar's starting "my team" included, so a filtered view is always visible. Search boxes stay on the screen; sort controls move into the sheet.
- **High contrast**: already a theme (`highContrast`). The setting only forces it.
- **Time zone**: times stay `timestamptz`, entered and displayed in the league's time zone, as today.

## Constraints

- Expo SDK 57. Read https://docs.expo.dev/versions/v57.0.0/ before writing app code (AGENTS.md).
- The database stays the authority. A default lineup needs a migration, listed in `docs/handbook/data-model.md`.
- Update the handbook in the same change: permissions (default lineups), data model, decisions (the calls marked above), architecture as affected.
- pgTAP and Jest suites pass. tsc and lint are clean.

## Left to the builder

- Route names, component names, and how the date/time fields are built.
- Default-lineup storage shape (table vs JSON column) and its RPC.
- How the pitch screen learns a half inning ended (compare `next` state's half/inning with the previous state, or a flag in state).
- The order of the work, except that §6 comes before §1.
