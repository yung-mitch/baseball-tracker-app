# Phase 7 — Home built around your team, and player search: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Home opens on **My team** for anyone with a team role in the active league.
- The Stats screen gets a player and team search.

**Architecture:**
- App only, with no database changes.
- Two pure modules hold the logic: `buildTeamHome` in `src/lib/home.ts` and `searchLeague` in `src/lib/player-search.ts`.
- One new hook, `useLeaguePlayers`, provides the data both features need. The screens only render.

**Tech Stack:** Expo SDK 57, expo-router, React 19 with the React Compiler, React Query v5, supabase-js, AsyncStorage.

**Spec:** `docs/superpowers/specs/2026-10-27-mllb-phases-6-8-design.md`, Phase 7 (7.1 and 7.2) and rulings R8 and R10. Builds on Phase 6 (branch `feat/polish-ci`).

## Global Constraints

- **Expo SDK 57.** Read https://docs.expo.dev/versions/v57.0.0/ before using any Expo or expo-router API.
- **The database is the authority.** No new database objects in this phase. If a task finds it needs one, stop and report.
- **Conventions:**
  - UI primitives come from `src/components/ui.tsx`, colours and spacing from `useTheme()`, and imports use `@/`.
  - Pure logic goes in `src/lib/*.ts`, tested in `src/lib/__tests__/`. Screen tests go in `src/components/__tests__/` and use `src/test/personas.ts`.
  - Number formatting goes only through `src/lib/stat-format.ts`. ERA keeps its "approximate" note.
- **Query keys:** league-scoped keys put the league id second.
- **No raw server text on any screen.** Check query errors before any empty state. Validate any remembered pick (team or season) against the active league.
- **Pull to refresh and invalidation:** follow the Phase 5 rules (D-64, D-65). A game ending refreshes the team record and results.
- **Device storage:** use AsyncStorage only for per-device conveniences (the picked team). Wrap every read and write in try/catch, and the screen must work without it.
- **Layout:** works at 375 px with no page-level horizontal scroll, in light and dark.
- **Memory on this machine:** run Jest as `npx jest --maxWorkers=2 <paths>`, and set `NODE_OPTIONS=--max-old-space-size=3072` for `tsc` and lint.
- **Git hygiene:** never `git stash`, reset or checkout. Never touch others' files or `.env*`. No `String.replace` replacement strings on Markdown.
- **Commits:** conventional messages, each ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Handbook:** update it in the same commit. Decisions are pre-assigned:
  - D-72: Home's team view;
  - D-73: client-side search.

## Review Focus

1. **A user with two teams in one league.** The chip row picks the team, and the pick survives a restart. After a league switch, or if the user loses that team, it falls back to their first team. *Test: Task 2, "remembered team validated".*
2. **League staff who also manage a team.** They see My team first and the league sections below it. A league viewer with no team sees the Phase 5 Home unchanged. *Test: Task 2, persona matrix.*
3. **A team with no games or no stats yet.** It shows its header, "No games yet", and no empty leader cards. Nothing crashes on a null pct or a null ERA. *Test: Task 1, `buildTeamHome` "empty team".*
4. **Searching "jo smith", "Smith J" or "josé".** All find "José Smith". A two-letter query works, and one letter shows nothing. *Test: Task 1, `player-search` matching table.*
5. **Next game across midnight and daylight-saving time.** A 7 pm game in Chicago is "today" there, whatever the device's time zone. *Test: Task 1, `buildTeamHome` "league-local day".*

---

### Task 1: Pure logic and data hooks

**Files:**
- Create: `src/lib/player-search.ts`, with tests in `src/lib/__tests__/player-search.test.ts` and `src/lib/__tests__/home-team.test.ts` (or extend `home.test.ts`).
- Modify: `src/lib/home.ts` (add `buildTeamHome`); `src/lib/stats-api.ts` (add `useLeaguePlayers`, reusing or replacing the Phase 5 `stat-players` fetch).

**Interfaces:**

```ts
// src/lib/home.ts
export type TeamHome = {
  teamId: string;
  record: { w: number; l: number; t: number; rank: number | null; streak: string | null; rs: number; ra: number } | null;
  live: HomeGame | null;        // an in-progress game of this team
  next: HomeGame | null;        // the first scheduled or postponed game from league-local today on
  upcoming: HomeGame[];         // up to 5 after `next`
  recent: HomeGame[];           // up to 5 final or forfeited, newest first, with scores or forfeit W/L
  leaders: {
    avg: LeaderRow[];
    hr: LeaderRow[];
    rbi: LeaderRow[];
    era: LeaderRow[];
    k: LeaderRow[];
  };                            // each list holds the top 3
};

export type LeaderRow = { playerId: string; name: string; value: number | null };

export function buildTeamHome(input: {
  teamId: string;
  games: GameListItem[];
  totals: GameTotals[];
  standings: StandingRow[];
  batting: BattingLine[];
  pitching: PitchingLine[];
  now: Date;
  timeZone: string | null;
}): TeamHome;
```

Leader rules:
- AVG needs at least 1 PA. ERA needs at least 3 outs.
- HR, RBI and K drop rows with 0.
- Ties break by name.
- With a null `timeZone`, fall back the way `groupHomeGames` does, without past-dated games (the Phase 6 rule).

```ts
// src/lib/stats-api.ts
export type LeaguePlayer = {
  id: string;
  name: string;
  teamId: string | null;    // the current season's roster entry
  jersey: string | null;
  position: string | null;
  active: boolean;
};

export function useLeaguePlayers(): UseQueryResult<LeaguePlayer[]>;
```

The key is `['league-players', leagueId, currentSeasonId]`. Page at 1000 rows, as Phase 5 does. Phase 5's name lookup keeps working; it may read this hook.

```ts
// src/lib/player-search.ts
export type SearchResult =
  | { kind: 'player'; player: LeaguePlayer; score: number }
  | { kind: 'team'; team: { id: string; name: string }; score: number };

export function normalizeName(s: string): string;   // lower case, accents stripped (NFD and drop \p{M}), spaces collapsed

export function searchLeague(
  query: string,
  players: LeaguePlayer[],
  teams: { id: string; name: string }[],
  limit = 25,
): SearchResult[];
```

Search rules:
- A query with fewer than 2 characters after normalising returns `[]`.
- Every query word must prefix-match some word of the name. Name words split on spaces, hyphens and apostrophes.
- Scoring:
  - 3: the whole name starts with the query;
  - 2: every word prefix-matches, in order;
  - 1: every word prefix-matches, in any order.
- Order results by score, then players before teams, then active before inactive, then name.

- [ ] **Step 1:** Write failing tests:
  - `buildTeamHome`:
    - "empty team";
    - "league-local day": a Chicago evening game, with the device's zone elsewhere;
    - "live replaces next";
    - "upcoming capped at 5";
    - "recent newest first with forfeit W/L";
    - "leaders rules";
    - "null zone drops past-dated games".
  - `searchLeague`:
    - "matching table": "jo smith", "smith j", "josé" and "jose" against "José Smith"; "o'brien" against "O'Brien"; "a" returns nothing;
    - "ranking order";
    - "limit 25";
    - "teams included".
  - `useLeaguePlayers`: maps roster entries to `teamId`, `jersey`, `position` and `active` (with mocked supabase).
- [ ] **Step 2:** Implement until green, then run `tsc` and lint.
- [ ] **Step 3: Handbook.** In `architecture.md`, cover the data flow for Home and search. Add **D-73 · Search runs in the app over the cached league player list.** Its trade-off: a very large league would want a server search.
- [ ] **Step 4:** Commit `feat(app): team home and league search logic`.

### Task 2: My team on Home

**Files:**
- Modify: `src/app/(tabs)/home/index.tsx`
- Create: `src/components/TeamHomeSection.tsx`, `src/lib/team-pick.ts` (the per-device remembered team: `loadTeamPick(leagueId)`, `saveTeamPick(leagueId, teamId)`, both try/catch). Add tests to `HomeScreen.test.tsx` and a new `src/lib/__tests__/team-pick.test.ts`.
- Modify: `docs/handbook/architecture.md`, `overview.md`, `decisions.md`

**Interfaces:**
- Consumes `buildTeamHome`, `useLeaguePlayers` (for names), `useStandings`, `useSeasonBatting`, `useSeasonPitching`, `useGames` and `useGameTotals`.
- The user's teams come from the active league's `LeagueMembership.teams`, which covers any team role.

What the screen shows is spec 7.1:
- the header card: badge, name, W-L-T, rank, streak, RS and RA, linking to `/stats/team/[id]`;
- Live now or Next game;
- Upcoming;
- Recent results;
- the team leaders, each row linking to `/stats/player/[id]`;
- a "Pitcher availability" link to `/stats/pitchers?teamId=…`.

Sections and order:
- A team chip row appears only when the user has 2 or more teams.
- League staff also see the existing league sections below, as does anyone with no team.
- A league viewer with no team sees exactly the Phase 5 and 6 Home.

- [ ] **Step 1:** Write failing tests:
  - the persona matrix: a team manager with one team; a user with two teams; league staff with a team; league staff with no team; a league viewer; a team viewer;
  - "remembered team validated": a stored team the user no longer has falls back to the first team;
  - loading, error and empty states;
  - pull to refresh refetches the team queries;
  - links open the right routes.
- [ ] **Step 2:** Implement.
- [ ] **Step 3:** Check it in the browser at 375 px. Sign in as `manager.tigers@example.test`, then as `commish@example.test` (password `devtest123`; start the stack and the web server, and stop them afterwards).
- [ ] **Step 4:** Run the touched tests, the full Jest suite once, `tsc` and lint.
- [ ] **Step 5: Handbook.** Update `architecture.md` and `overview.md`. Add **D-72 · Home leads with the user's team in the active league.** Its trade-off: no cross-league view (R10).
- [ ] **Step 6:** Commit `feat(app): home built around your team`.

### Task 3: Search on Stats

**Files:**
- Modify: `src/app/(tabs)/stats/index.tsx`
- Create: `src/components/LeagueSearch.tsx`, with tests in `StatsScreen.test.tsx` or a new `LeagueSearch.test.tsx`
- Modify: `docs/handbook/architecture.md`

Behaviour:
- A search field sits at the top of Stats, labelled "Search players and teams".
- Typing filters with `searchLeague`. It is debounce-free: the search is local and cheap.
- While the query is 2 or more characters, results replace the Standings and Leaders sections. Clearing the field brings them back.
- **Player result:** name, `TeamBadge` and team name (or "No team this season"), `#jersey`, position, and an "Inactive" tag. It opens `/stats/player/[id]`.
- **Team result:** opens `/stats/team/[id]`.
- **States:**
  - while players load: "Loading players…";
  - on error: the mapper's fallback, with Retry;
  - with no matches: "No players or teams match".
- A league switch clears the query.
- **Accessibility:** the field has an accessible label, results are buttons with full-text labels, and the keyboard's "search" return key dismisses the keyboard.

- [ ] **Step 1:** Write failing tests:
  - typing "smi" shows the player and hides Standings;
  - a single letter shows nothing;
  - tapping a result navigates;
  - clearing restores Standings;
  - error, then Retry;
  - a league switch clears the query;
  - a viewer can search.
- [ ] **Step 2:** Implement, then check it in the browser at 375 px.
- [ ] **Step 3:** Run the touched tests, `tsc` and lint.
- [ ] **Step 4:** Update the handbook.
- [ ] **Step 5:** Commit `feat(app): player and team search on Stats`.

---

## Verification (end of phase)

1. Full Jest suite, `tsc` and lint all pass. The DB suite is unchanged and still passes.
2. In the browser at 375 px:
   - `manager.tigers@` sees Tigers on Home with the right record;
   - `commish@` sees the league Home;
   - searching "jo" on Stats finds seeded players.
3. CI is green on the pushed branch.
