# Architecture

Last verified: 2026-11-12 against d45f489

This page explains how the MLLB app is put together: the parts of the system, where code lives, how screens are routed, how state flows, and how the main features work end to end. Terms such as "plate appearance" or "light roster" are defined on the [Overview and glossary](overview.md) page. Tables and database functions are described on the [Data model](data-model.md) page, and who may do what on the [Permissions](permissions.md) page.

## The shape of the system

MLLB is one Expo app (iOS, Android and web from the same code) talking straight to one Supabase project. There is no server of our own in between.

```mermaid
flowchart LR
  subgraph Device["Expo app: iOS, Android, web"]
    UI["Screens: expo-router"]
    RQ["React Query cache"]
    SB["supabase-js client"]
    UI --> RQ --> SB
  end
  subgraph Supabase
    Auth["Auth: sign-in, sessions, reset email"]
    REST["PostgREST: tables, views, RPCs over HTTP"]
    subgraph PG["Postgres"]
      RLS["Row-level security policies"]
      RPC["Functions (RPCs): scoring, invites, memberships"]
      Views["Stats views"]
    end
  end
  SB -- "session, password reset" --> Auth
  SB -- "select / insert / rpc" --> REST
  REST --> RLS
  REST --> RPC
  REST --> Views
```

**The database is the authority.** Every business rule that matters lives in Postgres:

- **Who may do what** is enforced by row-level security (RLS) policies built on helper functions in a `private` schema (for example `private.can_score_game`). The app's own permission checks only decide which buttons to show.
- **Scoring rules** live in database functions called as RPCs: `start_game`, `record_pitch`, `record_free_base`, `record_ball_in_play`, `record_runner_event`, `undo_last`, `substitute` and `end_game`. They run as the caller (`security invoker`), so RLS still decides whether that person may score the game.
- **Game state is derived on the server.** `get_game_state` replays the game's events and returns the score, inning, outs, count, runners and the next three batters as one JSON object. Every scoring RPC returns this same object, so the app never replays events itself.
- **Membership changes** (create a league, redeem or revoke an invite, change a role) are `security definer` functions with their own checks, because they must write rows the caller could not write directly.

The app's job is to collect input, show the server's state, and make good suggestions (for example, which runners probably advanced on a single). The few rules the app does apply itself, such as cancelling a run that would score on a third out, are applied before sending; the server still refuses anything impossible.

### Production topology

In production the web build is static files on Cloudflare (`wrangler.jsonc`), talking straight to the hosted Supabase project. The [Production runbook](production.md) sets it all up.

```mermaid
flowchart LR
  Browser["Browser"]
  subgraph CF["Cloudflare"]
    Web["mllb-web Worker: static files"]
    KA["mllb-keep-alive Worker: cron"]
  end
  SB["Supabase Free project: Auth, REST, Realtime, Postgres"]
  GH["GitHub Actions: Deploy and Backup"]
  Browser -- "page and script files" --> Web
  Browser -- "sign-in, data, live updates" --> SB
  KA -- "ping every 3 days" --> SB
  GH -- "migrations, nightly dump (session pooler)" --> SB
  GH -- "wrangler deploy" --> Web
```

Two small pieces keep that project healthy:

- **Keep-alive Worker** (`workers/keep-alive`, name `mllb-keep-alive`). A Cloudflare cron trigger (`0 12 */3 * *`) runs `ping`, one anon-key `GET /rest/v1/leagues?select=id&limit=1` against Supabase. The Free plan pauses idle projects; RLS may return no rows, but the query still counts as activity. A non-2xx answer throws, so Cloudflare logs the failure. The owner deploys it by hand with `npx wrangler deploy` from that folder.
- **Backup workflow** (`.github/workflows/backup.yml`). GitHub Actions connects to Supabase through the session pooler (`PROD_DB_URL`), dumps and encrypts the database nightly. See "Restoring a backup" on the [Testing](testing.md) page.

## Code map

### Top-level folders

| Folder | What goes there |
|---|---|
| `src/app/` | Screens, one file per route (expo-router file-based routing). Layout files (`_layout.tsx`) define navigators and gates. |
| `src/components/` | Reusable UI: scoring widgets (`StrikeZone`, `Field`, `Diamond`, `Scoreboard`, `CountBadge` and `CountBeads`, `RunnerRow`, `BattingOrderList`, `BoxScoreTables`), `TeamBadge`, `MonthGrid` (D-110), `SeasonCalendar` (the Games tab's calendar view; D-111), `GameRow` (a game's compact row, shared by the Games list and the calendar's day list), `FilterSheet` (the "Filters" button and slide-up sheet that hold a screen's team and season chips; D-108), the schedule screen (`ScheduleGameScreen`) and a game's schedule and status actions (`GameScheduleActions`), a scheduled game's lineup statuses, "Edit lineup" and "Start game" (`ScheduledGameLineups`), the lineup editor (`lineup-editor.tsx`: the presentational `LineupBuilder`, the new-game wrapper `LineupEditor` and `UseDefaultLineupButton`, "Use default lineup", shown only when the team has a default and shared with the scheduled game's lineup screen), role-gating UI (`role-ui.tsx`: the "View only" badge, `NoAccess`, the one notice every gated screen uses, Settings screens included, and `ScoringGuard`), league forms (`league/`), and the shared primitives in `ui.tsx`. `DismissKeyboard` (D-120) closes the keyboard on a tap of blank space; `FormScreen` and the sign-in screen use it. `OAuthButtons` (D-135) is the web-only "Continue with Google / GitHub" pair on the sign-in and sign-up screens. |
| `src/components/__tests__/` | Screen and component tests (Jest with React Native Testing Library). |
| `src/lib/` | Everything that is not a screen: the Supabase client, auth, league context, permissions, data-access hooks, and pure logic. |
| `src/lib/__tests__/` | Unit tests for `src/lib`, including the handbook check (`handbook.test.ts`). |
| `src/hooks/` | Small React hooks: theme (`useTheme`, `useThemeName`, `useElevation`, `useHighContrast`: Dark in dark mode, High contrast when the system asks for more contrast, else Standard) and color scheme, sign-out, resending the sign-up confirmation email (`useResendConfirmation`), the tab reset on league switch, and `useLiveGame` (the Realtime subscription of a live game). |
| `src/constants/theme.ts` | The Ballpark Tradition design tokens (D-81): `Colors` (every color role for the `standard`, `highContrast` and `dark` themes, copied from the design system's `tokens.json`, plus three app-derived roles: `onPrimaryFill`, `onTrophyGold`, `dividerOnPrimaryFill`), `Elevation` (card shadow and border width per theme), `FontFamily` and `fontFor`, the `Type` styles, `Spacing` (the 8px scale: `xxs` 2 … `xxxl` 64), `Radius`, `Touch` (48 and 64), `MaxContentWidth`. `src/constants/fonts.ts` lists the font files. |
| `src/test/personas.ts` | Role fixtures for screen tests, mirroring the v2 seed: `superAdmin`, `originalOwner`, `owner`, `scorer`, `viewer` (the scorer and viewer default to the home team) and `soloViewer`, plus `SOLO_USER` / `soloContext` for the two-league user. `leagueContext(persona)` is what a test feeds a mocked `useLeague()`. |
| `supabase/migrations/` | The database schema as SQL, applied in file-name order. |
| `supabase/tests/` | Database tests (pgTAP). |
| `supabase/seed.sql` | Demo data for local development. |
| `docs/` | This handbook, the design specs and plans, and the build handoff. |

### `src/lib` modules by role

**Supabase client and auth**

| Module | Purpose |
|---|---|
| `supabase.ts` | The one typed Supabase client, its session storage (`LargeSecureStore` on native) and the PKCE settings. |
| `database.types.ts` | Types generated from the database schema. |
| `auth.tsx` | `AuthProvider` / `useSession`: the session, sign-in (password, or Google / GitHub with `signInWithProvider`), sign-up, password reset, sign-out, and clearing the cache when the user changes. |
| `auth-redirect.ts` | Reads an auth link: is it the `/reset-password`, `/confirm-email` or `/sign-in` (OAuth return) route, and does it carry a `?code=` or an error. |
| `confirmation-links.ts` | Uses a sign-up confirmation link: signs the person in when this device can, otherwise reports the email as confirmed; fixed error wording. |
| `oauth-links.ts` | Finishes a Google or GitHub sign-in returning to `/sign-in`: exchanges the code unless someone is signed in; fixed failure wording (D-135). |
| `recovery-links.ts` | Uses a reset link safely: the checks before exchanging the code, the handled-link memory, the timeout, and the fixed error wording. |
| `auth-validation.ts` | Form checks for email (blank, then a minimal shape: one @, a dot in the domain, no spaces; also used for the billing email), password and display name. |
| `route-gate.ts` | The pure decision of which part of the app the root layout shows (loading, signed out, recovery, confirmation, error, onboarding, app). |
| `league-switcher.ts` | Pure label for the league switcher (`leagueRoleLabel`: Original owner, Owner, Scorer, Viewer, or Super admin for a league reached without a membership row). |

**League context and permissions**

| Module | Purpose |
|---|---|
| `league-context.tsx` | `LeagueProvider` / `useLeague`: the user's memberships, the active league, switching it, and dropping the old league's cache (D-76, D-86). |
| `memberships.ts` | Types and parsing for `my_memberships`: per league `{id, name, role, isOriginalOwner, myTeamId}` (`role` is `owner`, `scorer`, `viewer` or null for a super admin without a membership row), and `isSuperAdmin`. A league without a string `league_id` and `league_name` is dropped, an unknown role reads as null (never guessed). Also `LeagueRole`, `LEAGUE_ROLES` and `leagueRoleRank` (viewer 1, scorer 2, owner 3, like `private.league_role_rank`), `LeagueMember` (a `league_members` row), `pickActiveLeague`, `resolveMyTeamId` (a default team that is not one of the league's live teams reads as none, since the foreign key only clears it on a hard delete) and the storage key. |
| `permissions.ts` | `computePermissions(league, isSuperAdmin)` (pure) and `usePermissions`: a client-side mirror of the role rules (owner, scorer, viewer, super admin). |
| `league-nav.ts` | Pure helper that works out the tab reset after a league switch. |
| `calendar.ts` | Month-grid maths for `MonthGrid` (D-110): `monthMatrix`, `addMonths`, `monthTitle`, `dayLabel`, the 12-hour conversions `to12h` and `to24h`, and the season calendar's `gameDay`, `gamesByDay` and `initialCalendarMonth` (D-111). |
| `at-bat-flow.ts` | Where the scorer goes after a scoring write (D-109): `afterPlay(before, after)` is `stay`, `overview` (the half or inning changed, or an end of game is suggested) or `results` (the game is `final`); `useLeaveAfterPlay(gameId)` applies it for the pitch, in-play and runner screens. |
| `season.ts` | The active league's current season (`useCurrentSeason`) and `requireSeasonScope` for writes, which refetches (and waits for) a stale cached season first. |

**Data access (React Query hooks)**

| Module | Purpose |
|---|---|
| `query-client.tsx` | The single `QueryClient` and the app-focus wiring. |
| `games-api.ts` | The games list (`useGames(seasonId)`: one season's games, or every season's when `seasonId` is null, key `['games', L, seasonId]` (`'all'` for every season) under the league prefix `gamesKey(L)` that writes invalidate; each game with both teams' names, abbreviations and colours, its venue, forfeit winner and season) and the older live-first sort order (`sortGames`). |
| `game-api.ts` | One game: create and start an ad-hoc game (`useStartGame`: `create_adhoc_game`, then `save_lineup` or `prepare_name_only_lineup` per side, then `start_game`; the season re-read with `requireSeasonScope`, refused with `SEASON_CHANGED_MESSAGE` if the lineups were checked against another season), a scheduled game's starting lineups (`useLineupSlots`, key `['lineup', gameId, 'slots']`), saving or clearing one (`useSaveLineup(gameId, teamId)`, `save_lineup`) and starting it (`useStartScheduledGame(gameId)`, `start_game`, with an optional `restOverrideReason` for owners), who must rest (`useGamePitcherRest`, `game_pitcher_rest`, key `['pitcher-rest', gameId]`) and the overrides recorded in the game (`useRestOverrides`, key `['rest-overrides', gameId]`; a start, a substitution and an undo refresh both), game state, teams (`useGameTeams`: with their abbreviations and colours, for the scoreboard, and the game's status, time, venue, forfeit winner season and whether that season is archived, for the overview's schedule line, status actions and lineup block), game roster (jerseys from the roster entries of the game's own season), scoring writes, undo, substitutions, box score, end game. |
| `roster-api.ts` | Teams (with short name, abbreviation and colours); a team's roster in a season (`usePlayers`, active entries, for lineups and substitutions; `useTeamRoster`, inactive ones too, for the team screen; both default to the current season); the league's player directory (`useLeaguePlayers`) and one player with their roster history (`usePlayer`); create team, create player (two writes, with a checked cleanup that throws `PlayerNotRosteredError`: D-35), `useUpdatePlayer`, `useUpdateRosterEntry` and `useAddToRoster` (re-checks the current season with `requireSeasonScope` and writes nothing if it changed). Only `useTeamRoster` (the team screen's season picker) keeps the same team's previous season as placeholder data while another season loads; `usePlayers` never does, so a lineup or substitution picker cannot offer last season's players for a moment. |
| `team-api.ts` | Team details and coaching staff, and `useCreateNameOnlyTeam` (an owner adds a `name_only` team from the schedule form): `useUpdateTeam` (checks with `validateTeamInput` before writing), `useTeamStaff`, `useSaveStaffMember` (insert or update) and `useRemoveStaffMember` (soft delete). |
| `league-api.ts` | Redeem invite, profile, members, invites, and the league row itself (`useLeagueDetails`: name and time zone; `useUpdateLeague`, which refuses an invalid name or zone before writing). |
| `seasons-api.ts` | The league's seasons (`useSeasons`) and the season writes: create, make current, archive and unarchive. |
| `schedule-api.ts` | The schedule writes, each checked with `validateScheduleInput` and converted with `toUtcIso` before writing: `useScheduleGame` (inserts a `scheduled` game with a client id and no `ruleset_snapshot`, in the season staff picked or the current one from `requireSeasonScope`; a duplicate-key retry counts as done), `useUpdateScheduledGame` (time and venue, plus teams, scorer and season before the game is under way, which also refetches `['lineup', gameId]` and `['game-players', gameId]`; a blank date and time leave the game unscheduled; `reschedule` also moves a postponed game to `scheduled`) and `useSetGameStatus` (`{ gameId, status, forfeitWinnerTeamId?, from? }`: postpone, cancel, forfeit with its winner, restore, reopen). Updates are filtered on the status the screen showed, and one that matches no row is reported. |
| `rules-api.ts` | The league's current ruleset (`useLeagueRuleset`, null when `leagues.ruleset_id` is null) and `useUpdateRuleset`, which updates that ruleset in place or, for a league with none, adds one and points `leagues.ruleset_id` at it. |
| `new-game-store.tsx` | In-memory draft of the new-game flow (per side: an existing team id or a typed name, the Batters count for a name-only side, and the lineup of a rostered one), shared by its screens. |

**Pure logic (unit tested, no I/O)**

| Module | Purpose |
|---|---|
| `invites.ts` | Invite status, expiry, uses, the open-invite limit and `canRevokeInvite` (the creator, or an owner). Which roles the caller may issue is `Permissions.issuableRoles` (the ladder, D-87): your own level and below. `inviteErrorMessage` turns the open-invite refusal (22023) into plain words. |
| `members.ts` | Grouping members by role (owners, scorers, viewers), `leagueRowActions` (owners change and remove any role; anyone removes themselves; the original owner has no actions) and `sortRoles` (owner, scorer, viewer). |
| `league-settings.ts` | Role labels, which Settings sections to show, friendly error text (`adminErrorMessage`, which shows a message only for a `FriendlyError` and otherwise the screen's fallback, and `leagueSettingsErrorMessage` for the League settings save), account form clean-up. |
| `stat-definitions.ts` | The Stats tab's column meanings (`STAT_DEFINITIONS`: name and one line for each standings column and leader category, matching the views' formulas) and the standings column sets (`STANDINGS_GROUPS`, with their column widths). |
| `seasons.ts` | The `SeasonRow` type, season order (`sortSeasons`), new-season checks, status, chip (`seasonChipText`, for the team roster's and the games list's season pickers) and date labels, season error text. |
| `ruleset.ts` | The rules form (`RulesForm`) and its lossless round trip to a `rulesets` row, `validateRules` (the same rules the database enforces), the defaults a league with no ruleset shows (`DEFAULT_RULES`), read-only summaries, and rules error text (`rulesErrorMessage`). Rest-day tiers keep their stored order, highest pitch count first. |
| `roster.ts` | Players and rosters: `POSITIONS`, `validatePlayerInput` and `validateRosterEntry` (the same rules the database enforces), `canEditRosterEntry` and `canEditPlayer` (the mirror of `roster_entries_update`, `roster_entries_no_poach` and `can_edit_player`), the directory search (`filterPlayers`, `isUnrostered`), `addToRosterCandidates`, roster history by season (`historyBySeason`), labels, and roster error text (`rosterErrorMessage`, which shows a code-less error only when it is a `FriendlyError`). |
| `light-roster.ts` | Name-only sides' players: `displayPlayerName` (the one name formatter: "Batter 3", "Pitcher", "#7", "Jake #7"; `fullName` in `format.ts` delegates to it), the `light_roster` quick-pick type and `slotWriteErrorMessage` for naming and add-batter refusals. |
| `friendly-error.ts` | `FriendlyError`: an error whose message was written for people (form checks, "no league", "no current season"). The Phase 3 mappers apply the rule: `rosterErrorMessage` `scheduleErrorMessage`, `saveLineupErrorMessage`, `startGameErrorMessage`, `createGameErrorMessage`, and `adminErrorMessage` with the mappers built on it (`leagueSettingsErrorMessage`, `seasonErrorMessage`, `rulesErrorMessage`, `teamErrorMessage`). Each shows a `FriendlyError` as it is and gives any other error without a mapped code (a network failure included) its fallback text. The scoring mappers use it too: `scoringErrorMessage` (`scoring-errors.ts`) shows a `FriendlyError` or a timeout as it is, maps the rest by SQLSTATE (and, for `55000`, the two pinned phrases), and gives anything else the fallback; `substitutionErrorMessage` (`substitution.ts`) first matches its known rule-violation messages (two of them pinned phrases), then `55000` "pitch limit reached", then a general `22023` line, and hands everything else to `scoringErrorMessage`. So no scoring screen shows `error.message`. `friendlyLoadError(error, fallback)` does the same for a screen that could not load: a `FriendlyError` as it is, anything else the fallback (the scoring screens use `LOAD_GAME_ERROR`), so a query's own text or a parser message such as "Invalid game state: missing …" never reaches a person. |
| `team.ts` | Team details and coaching staff: `TEAM_PALETTE` (12 colours with 3:1 contrast on both the light and dark backgrounds), `validateTeamInput` and `validateStaffInput` (the same rules the database enforces), `badgeTextColor` (black or white, whichever has the higher WCAG 2.x contrast), `defaultAbbreviation` ("Hawks" → "HAW", "Blue Jays" → "BJ"), `teamLook`, and team error text (`teamErrorMessage`). |
| `schedule.ts` | The league schedule: `toUtcIso` and `fromUtcIso` (a league-local date and time to and from a UTC instant, by `Intl.DateTimeFormat` with an explicit zone; D-38), labels (`localDateTitle`, `timeLabel`, `gameWhenLabel`), `groupGamesByLocalDate`, `scheduleSections` ("Live now" first), `firstUpcomingSectionIndex`, `filterGamesByTeam` and `teamFilterOptions` for the games list, `isUsableTimeZone` (the zone, and a known instant read back), `allowedStatusActions` (the status actions owners are offered, a mirror of the transition table, forfeit on a started or final game included; D-39, D-53) and `canChangeTeams`, `validateScheduleInput` (the same rules the database enforces), and `scheduleErrorMessage`. |
| `home.ts` | The Home tab's grouping: `groupHomeGames` (live, today, upcoming and recent games by the league's local days, with scores and W/L for a forfeit; live is in progress, then suspended; `attention` holds past scheduled games never started and postponed games dated today or earlier, D-71; without a usable zone, no day windows and no `attention`); and `buildTeamHome`, one team's Home (record from `v_standings`, live game, next game, five after, last five results, and its top three in AVG, HR, RBI, ERA and K). |
| `player-search.ts` | `searchLeague` and `normalizeName`: the in-app search over the cached league player list and the teams (D-73). |
| `league-onboarding.ts` | League name and time zone checks (`validateLeagueSettings`, which checks the zone only when it changed; `isKnownTimezone`, a first check that refuses offsets and wrong-case names and leaves the final word to the database; `timezoneLabel`), invite code normalisation, error text. |
| `lineup.ts` | Batting-order validation: at least nine slots, no player twice, no fielding position repeated (except EH, which may repeat), each of the nine fielding positions (P, C, 1B, 2B, 3B, SS, LF, CF, RF) present (one message lists the missing ones; D-116; the database enforces the same rule in `save_lineup` and `start_game`, D-122), and batting orders running 1, 2, 3 with no gaps. `applyDefaultLineup(current, defaults, eligible)` (fills only empty slots from a default, skipping players not eligible or already placed; D-114). Plain text for every `save_lineup` and `start_game` refusal (`saveLineupErrorMessage`, `startGameErrorMessage`) and for a failed insert of an ad-hoc game (`createGameErrorMessage`; its lineup insert uses `saveLineupErrorMessage`). |
| `default-lineup-api.ts` | A team's default lineup (D-112): `useDefaultLineup(teamId)` (key `['default-lineup', leagueId, teamId]`, `DraftSlot[]` or null), `useSaveDefaultLineup` (`save_default_lineup`) and `useClearDefaultLineup` (`clear_default_lineup`); both invalidate that key. `applyDefaultLineup` and `defaultLineupErrorMessage` are in `lineup.ts`. |
| `lineup-candidates.ts` | Who a lineup or substitution may use: `lineupCandidates(roster, seasonId)` (active, live entries of the game's season, sorted like `sortRoster`), `lineupStatus(slots, eligible?)` (`none`; `stale` when a saved player is not in `eligible`; `invalid` or `ready` by the `lineup.ts` rules), `eligiblePlayerIds(candidates, otherLineup)` (the candidates less the other team's lineup, as `save_lineup` and `start_game` check) and `draftFromSlots` (a saved lineup as the editor's starting draft; players no longer offered leave their slot empty). |
| `format.ts` | Innings-pitched notation. |
| `coords.ts` | Turning taps into strike-zone and field coordinates. |
| `ids.ts` | Client-generated UUIDs, so inserts can be retried safely. |
| `confirm.ts` | Confirm dialogs that work on native and web: `confirmDestructive`, and `confirmAction` for weighty but undoable actions such as changing the current season. |

**Scoring logic**

| Module | Purpose |
|---|---|
| `game-state.ts` | The `GameState` type, `PlayerInfo` (name, jersey and, when known, `bats`; `fetchGameRoster` reads the side from `players.bats`), a strict parser for `get_game_state`'s JSON (the pitch fields `pitcher`, `pitch_limit`, `rest_rules`, `pitcher_change_required` and `end_reason` are required; a ladder entry that is not a pair of whole numbers is dropped), and labels ("Top 3rd", "Runners on first and third"). |
| `pitch-rules.ts` | The words and thresholds for the pitch limit and the end of the game, from the state `get_game_state` returns: `pitchCountStatus` (`none`, `ok`, `warning` from 10 pitches before the limit, `limit`), `restDaysFor` (the rest the count so far earns), `pitchBannerText`/`pitchBanner`, `shouldPromptEnd` (true only when a write makes `end_reason` appear), `endPromptCopy`, and `cleanRestReason` (the rest-override reason, trimmed, 1 to 200 characters). It only describes; the database enforces the limit and the rest days (D-50, D-51). |
| `advances.ts` | Suggested runner movement for each result, the third-out rule, double/triple play detection, the sac fly (`isSacFly`, which mirrors D-49), RBI, and checks before sending. |
| `runner-events.ts` | Baserunning events between pitches: the eight kinds (`RUNNER_EVENT_KINDS`), `suggestRunnerMoves` (the likely account of each kind), `runnerEventProblem` (the exact mirror of `record_runner_event`'s rules, in plain text) and the sheet's row helpers (`runnerRows`, `movesFromRows`). |
| `substitution.ts` | Substitution types (re-entry included), which players may come in, `reEntryOptions` (which replaced starters may come back, mirroring the database's re-entry rule), when the form can be sent, and plain-language errors (a refused rest override included, and `PITCHER_AT_LIMIT_MESSAGE` for a pitcher brought back after reaching the pitch limit). |
| `play-by-play.ts` | `describePlay`, the one-line text of a `v_play_by_play` row ("Smith singled", "Jones grounded out 6-3", "Pitching change: Diaz replaces Kim"), and `groupPlays`, the feed grouped by half inning, newest first. An unknown value reads "Play". |
| `box-score.ts` | Splits stat rows into the two teams' box scores, with the baserunning columns (SB, CS, WP, BK), and `baserunningNotes`, the short lines shown under a team's tables. |
| `scoring-errors.ts` | The scoring timeout (15 s), the "check the count before trying again" wording, `LOAD_GAME_ERROR`, `isStaleStateError`, and `scoringErrorMessage`/`scoringErrorText`: `40001` (the game changed elsewhere), `55000` "pitch limit reached" / "must rest" / any other, `22023` (impossible play), `P0002`/`42501` (not allowed to score), else a fallback: `SCORING_SERVER_ERROR` ("Something went wrong.") for an unmapped refusal that carries a code, such as `23514`, and `SCORING_NETWORK_ERROR` ("Couldn't reach the server.") only for an error with no code (a network failure). |

### Conventions

- **Imports use the `@/` alias** for `src/` (set in `tsconfig.json`), for example `import { supabase } from '@/lib/supabase'`.
- **UI primitives come from `src/components/ui.tsx`**: `PrimaryButton`, `SecondaryButton`, `HeaderButton`, `TextField`, `ChipGroup` (with `formatLabel` when its options are ids, as the season picker's are), `SwitchField`, `FormScreen` (the one keyboard-avoiding scroll wrapper; the Invites screen uses it too), `EmptyState`, `LoadingState` (behind a query that can be disabled, show it on `isLoading`, not `isPending`: a disabled query with no data is pending forever), `ListError`, `ErrorText`, `StaleDataBanner`, `Card`, `Chip`, `SectionLabel`, `SectionHeading`, `StatusPill`, `groupedRowFrame`, `BottomBar` (the pinned in-game bars), `Sheet` (a bottom sheet, the game menu), `inputFont`, and `MIN_TOUCH` (48 pt minimum touch target). Text and backgrounds use `ThemedText` (its `type` is a design-system type style such as `headlineMd` or `labelSm`, or one of the older names mapped onto them) and `ThemedView`.
- **Colors, type, spacing and radius come from the design system's tokens** in `src/constants/theme.ts`, read through `useTheme()`; screens do not hard-code colors. Use roles, not hues: `surface` is the page, `surfaceContainerLowest` a card, `primaryContainer` the pine brand fill with `onPrimaryFill` on it, `secondary` (clay) for outs, strikes and alerts, `trophyGold` for standings and occupied bases. Status is never color alone: a word or a shape goes with it.
- **Pure logic goes in `src/lib/*.ts`** with its tests in `src/lib/__tests__/`. Screens stay thin and call those functions.
- **Screen tests live in `src/components/__tests__/`**, even for screens under `src/app/`, and use the personas in `src/test/personas.ts` to check role gating.

## Routing

The app uses expo-router: each file under `src/app/` is a route, and each `_layout.tsx` wraps the routes in its folder. Folder names in parentheses, such as `(tabs)`, group routes without adding to the URL.

| Route | What it is |
|---|---|
| `_layout.tsx` | Root layout: providers, splash screen, and the gate that picks which part of the app is reachable. |
| `index.tsx` | Redirects to `/home`. The root layout registers it only for users with an active league; everyone else sees onboarding. |
| `(auth)/sign-in`, `(auth)/sign-up`, `(auth)/forgot-password` | The signed-out screens. |
| `reset-password.tsx` | Choose a new password after opening a reset link. |
| `confirm-email.tsx` | Where the sign-up confirmation link lands: a spinner while the link is checked, then "Email confirmed" (Sign in, or Continue when signed in) or why the link failed. |
| `onboarding/` (`index`, `create-league`, `join`) | For a signed-in user in no league: "Create a league" (`create-league`: league name and time zone, one `create_league` call; the creator becomes the league's original owner) or "Join with an invite code" (`join`). |
| `(tabs)/` | The five bottom tabs (native tabs), Home first. |
| `(tabs)/home/` | Stack: `index` (the first tab. Anyone with a default team ("My team" in Settings; D-72, D-100) sees it first: `TeamHomeSection` for that one team (no chip row), the header card (badge, name, W-L-T, rank, streak, RS, RA; opens `/stats/team/[id]`), "Live now" or "Next game", "Upcoming", "Recent results" (each row starts with the team's own W, L or T), "Team leaders" (rows open `/stats/player/[id]`) and a "Pitcher availability" button (`/stats/pitchers?teamId=…`); see [Team Home and league search](#team-home-and-league-search-data-flow). Owners, and anyone with no team, also get the league sections: "Live now" (in progress, then suspended games, whose row reads "Suspended"), "Today", "Coming up" and "Recent results" for the current season, by the league's local days; rows show both team badges and the score, or W/L for a forfeit, and open `/game/[id]`; empty state "No games this week"; owners get a "Schedule a game" shortcut to `/games/schedule-game` and a "Needs attention" section after Today: past scheduled games never started and postponed games dated today or earlier, which nobody else sees (D-71)). Data: `useGames` and `useGameTotals` (`games-api.ts`, key `['game-totals', leagueId, seasonId]`, from `v_game_totals`), grouped by `groupHomeGames` (`src/lib/home.ts`); pull-to-refresh refetches both. Play in a live game (pitch, ball in play, runner event, substitution, undo) invalidates only game totals (`invalidateGameTotals`), since season stats count final and forfeited games only; ending a game, status moves, schedule, season and team changes also call `invalidateGameDerived` (`stats-api.ts`), which marks totals, standings and every stats query stale. `src/app/index.tsx` sends signed-in users here (D-65). |
| `(tabs)/games/` | Stack: `index` (one season's games by local date, as a compact grouped list: each section's games share one card, fixed 84 pt rows with the time, both teams, the venue and a status pill, "Live now" outlined in clay (D-82), the current season by default with a season picker for owners, and a team filter, both in the filter sheet; "+" for owners offers "Schedule a game" and "Start an ad-hoc game"), `schedule-game` (modal: schedule a game; `?gameId=` edits one, `&reschedule=1` reschedules it; owners, `NoAccess` for anyone else). |
| `(tabs)/rosters/` | Stack: `index` (teams; a name-only team carries a "Name only" badge), `team/[id]` (a team's badge, roster, and links to edit it and its staff; a name-only team shows a "Name only" badge and its light roster read-only, with no Add player even for owners: D-104), `team/[id]/edit` (name, short name, abbreviation and colours: palette chips plus hex entry; owners), `team/[id]/staff` (the coaching staff: everyone reads it, owners add, edit and remove), `team/[id]/default-lineup` (a rostered team's default lineup: `LineupBuilder` over the current season's roster with Save and Clear, for owners and scorers via `canEditDefaultLineup`; the team screen's "Default lineup" card opens it and is hidden from viewers and on name-only teams; D-112, D-114), `players` (the league's player directory, placeholders left out: search by name, "Unrostered this season" filter; everyone, read-only), `player/[id]` (a player's details and roster history by season; "Edit player" for owners), `new-team`, `new-player` and `add-to-roster?teamId=` (modals; `add-to-roster` picks an existing league player for the current season; owners, and a player may be on several teams). There is no transfer screen: a player moves by being added to another roster. On `team/[id]`, owners pick the season (archived ones included); everyone else sees the current season. Each row opens an edit sheet (jersey, position, active) for whoever `canEditRosterEntry` allows (owners), and the player's page for everyone else (D-34). `team/[id].tsx` stays a file beside the `team/[id]/` folder, which has no layout of its own, so all three are screens of the one Rosters stack (D-33). |
| `(tabs)/stats/` | Stack: `index`, `team/[id]`, `player/[id]`, `pitchers`. `index` (one season's standings and leaders; the current season by default, with a season picker, in the filter sheet, for every member). Standings (`v_standings`) keep rank and team (badge and short name) fixed and show one column set at a time, picked with a Record / Runs / Form segmented control (`STANDINGS_GROUPS` in `src/lib/stat-definitions.ts`): W, L, T, PCT, GB; RS, RA, DIFF; STRK, HOME, AWAY. The table never scrolls sideways (D-83). Every column name, and each leader card's category, is a button that opens a one-line meaning (`STAT_DEFINITIONS`) in a panel with a close button; a second tap closes it. A negative DIFF and a losing streak are clay and bold, and the sign or the L says it too. Leaders show the top five per category (`LEADER_CATEGORIES`: AVG, OBP, OPS, H, HR, RBI, SB, ERA, WHIP, K, IP; rate categories need `qualified`; a counting category (H, HR, RBI, SB, K, IP) leaves out rows at 0; ERA carries the "approximate" earned-runs note). Empty state "No finished games yet". Rows push `/stats/team/[id]` and `/stats/player/[id]`; a button opens `/stats/pitchers`. `team/[id]`: team badge, rank and record (`v_standings`), team batting and pitching totals (`v_team_season_stats`, `useTeamSeasonStats`), and roster batting and pitching tables (the team's rows of `useSeasonBatting`/`useSeasonPitching`); a season picker validated against the league's seasons. `player/[id]`: season lines and a Career row per side (`usePlayerSeasonLines`, `useCareer`: `v_season_*`, `v_career_*`) and a game log (`usePlayerGameLog`: `v_game_batting_log`/`v_game_pitching_log`, final or forfeited only, newest first; H/AB, HR, RBI or IP, K, ER) whose rows open `/game/[id]/box-score`. `pitchers`: `usePitcherEligibility` (`v_pitcher_eligibility` plus roster positions) grouped "Available today" and "Resting" by `pitcher-board.ts`; by default it lists players who have pitched or are rostered as P, with a team filter every active player of that team; `eligible_on` shows as a calendar date (`localDateTitle`, no zone needed). "View stats" on the roster player screen opens the player page. Tables are `stat-table.tsx`, which scrolls sideways inside itself. Keys: `['team-season-stats'\|'player-season-lines'\|'career', leagueId, …]`, `['player-game-log', leagueId, playerId, seasonId]`, `['pitcher-eligibility', leagueId, seasonId, teamId]`. Data flow: `useStandings`, `useSeasonBatting` and `useSeasonPitching` (`stats-api.ts`, keys `['standings'\|'season-batting'\|'season-pitching', leagueId, seasonId]`) read the views and join player names (`displayPlayerName`, so a jersey-only light player reads "#7"; placeholders are filtered out of the lookup); `leaders.ts` ranks and `stat-format.ts` is the only number formatter (D-59). Every Stats screen has pull-to-refresh (`usePullRefresh`, `src/hooks/use-pull-refresh.ts`), which refetches its queries. The `stats` NativeTabs trigger resolves to this folder route. |
| `(tabs)/settings/` | Stack: `index` (profile; the league card with the caller's role; **"My team"**, a chip picker over the league's live teams plus "None" for any role, which calls `useSetMyTeam` (`set_my_team`) and shows the stored `myTeamId` through `resolveMyTeamId`; links to League settings, Seasons, Rules, Members and Invites; "Join another league" and "Create a league"; Sign out), `league` (name and time zone), `seasons`, `rules` (the game rules), `members` (the directory, grouped Owners, Scorers, Viewers: every member reads it; owners also get role chips and Remove on every row, with a confirmation before granting Owner; anyone gets "Leave league" on their own row; the original owner's row shows "Original owner" with no chips, no Remove and no Leave) and `invites` (every member creates invites at their own level or below: the form offers exactly `Permissions.issuableRoles`, so an owner sees Owner/Scorer/Viewer, a scorer Scorer/Viewer and a viewer Viewer, with max uses and an expiry; an owner revokes any invite, anyone else only their own). There are no organization screens. |
| `new-game/` | Modal stack: `teams` → `lineup-away` → `lineup-home` → `confirm`, plus `new-player`. Scorers and owners (`canStartAdHocGame`). |
| `game/[id]/` | Stack for one game: `index` (overview), `lineup?teamId=` (one team's lineup: edit, save and clear for whoever `canEditLineup` allows while the game is `scheduled`, read-only otherwise), `pitch`, `in-play`, `runners` (the runner sheet: a form sheet over the pitch screen on iOS and Android, a transparent modal that draws its own tray on the web; D-85), `box-score`, `substitutions`, `schedule` (modal: the same schedule screen for this game, `?reschedule=1` for a postponed one, so Back returns to the overview; D-39). |
| `league/` (`join`, `create`) | Join with an invite code, or create another league, for users who already have a league (both opened from Settings). |

### The root gate

The root layout computes one value with `routeGate()` (`src/lib/route-gate.ts`) and uses it to switch `Stack.Protected` groups on and off. A route in a group whose guard is false cannot be reached; expo-router sends the user to the first reachable screen.

```mermaid
flowchart TD
  A["App opens or state changes"] --> B{"Reset link being handled?"}
  B -- yes --> R["recovery: reset-password screen"]
  B -- no --> B2{"Confirmation link being handled?"}
  B2 -- yes --> R2["confirmation: confirm-email screen"]
  B2 -- no --> C{"Stored session still loading?"}
  C -- yes --> L["loading: splash screen stays up"]
  C -- no --> D{"Signed in?"}
  D -- no --> S["signed-out: sign-in, sign-up, forgot-password"]
  D -- yes --> E{"Memberships still loading?"}
  E -- yes --> L
  E -- no --> F{"Has an active league?"}
  F -- yes --> P["app: tabs, game, new-game, league"]
  F -- no --> G{"Memberships failed to load?"}
  G -- yes --> X["error: MembershipsError with Retry and Sign out"]
  G -- no --> O["onboarding: create or join a league"]
```

Points worth knowing:

- **A reset link wins over everything**, so neither onboarding nor the tabs can appear before the new password is chosen.
- **A confirmation link comes next**, before the signed-in check, so the `confirm-email` screen can be seen by a signed-in user (its button then reads "Continue"). `emailConfirmation` is cleared on sign-out.
- **The splash screen stays up** until the first decision is not "loading", so nobody sees a flash of the wrong screen. A later loading state (a sign-in, a Retry) shows a spinner instead.
- **A failed background refresh does not block the app** when a league is already in hand. Only a user with no league and a failed load sees the error screen, which is never routed past silently.
- **A super admin in no league** gets onboarding like anyone else (the database has no leagues to reach).

### Tabs and nested stacks

`(tabs)/_layout.tsx` uses `NativeTabs` from `expo-router/unstable-native-tabs`: the platform's own tab bar, with SF Symbols on iOS and Material icons on Android. The tabs are Home, Games, Rosters, Stats and Settings, in that order; Home is first, so it is the tab the app opens on (D-65). Home, Games, Rosters, Stats and Settings each have their own native stack, so they can push screens and show a header. On the web, `(tabs)/_layout.web.tsx` is used instead: the JS `Tabs` from `expo-router/js-tabs`, docked at the bottom with text labels, because `NativeTabs` on the web is a pill fixed over the top of the page that covers the headers (D-70).

Native tabs keep each tab's stack when you switch tabs. That is a problem after a league switch: a team from the old league could still be open in Rosters. `useResetTabsOnLeagueSwitch` (called in the tabs layout) watches the active league id and, when it changes (a switch, or the league dropping out of the memberships), resets the tab navigator so every tab is back at its root screen and the focused tab stays focused. The reset state is worked out by the pure `tabsResetTarget` in `src/lib/league-nav.ts`.

### Back navigation

Back returns to the screen the user came from (D-67). The stacks never fix a previous-screen title, and screens do not `replace` where `back` is meant. The pieces:

- `src/lib/nav.ts`: `goBackOr(router, parent)` calls `router.back()` when there is history and otherwise `router.replace(parent)`; `parentOf(pathname)` gives a route's logical parent (`/stats/player/x` to `/stats`, `/game/x/pitch` to `/game/x`, `/game/x` to `/home`, `/rosters/...` to `/rosters`, `/settings/...` to `/settings`, `/games/...` and `/new-game/...` to `/games`, otherwise `/home`). `useGoBackOr(parent)` is the hook for screens that call it from a form: it counts only stack history (`hasStackHistory` walks the screen's navigator and the stacks containing it, and stops at a tab navigator).
- `src/components/BackButton.tsx`: `BackButton` (label "Back", 44 pt target) and `backHeaderLeft`, the `headerLeft` of the non-first screens of the Stats, Rosters, Settings, `league` and `game/[id]` stacks. It is always drawn, because a `headerLeft` that returns nothing hides the platform's own back control. It goes back when the screen's own stack has a screen below it, otherwise to the logical parent. Inside a tab it does not use the router's `canGoBack()` for that choice: that also counts other tabs, so a deep link to a player would "go back" to the Home tab.
- Modals and forms show Cancel or Close (`HeaderButton`) and return to where they opened. They and their saves call `useGoBackOr(parent)`, never `router.back()`, so a reload or deep link (no history) lands on the parent (the team page, Rosters, the game, Games) instead of dead-ending. The in-play screen's own header, the sign-up and forgot-password screens and the `NoAccess` notice use `goBackOr`.
- `replace` and `dismissTo` stay only where a flow must not be returned to: the auth and onboarding gates, after creating or joining a league, creating a game, ending a game, and the new-game "pick your teams first" dead end. Each has a one-line comment.
- The scoring screens go back to the game overview with `useGoToOverview(gameId)` (`goToOverview` in `src/lib/nav.ts`, D-113): the pitch screen after a result banner that ends the half inning or suggests the end of the game (otherwise it stays for the next batter, D-109) and its "Back to game", and the in-play screen after such an at-bat and its "Back to game" (otherwise `useGoToPitch` returns to the pitch screen beneath it, or replaces itself with it after a deep link). `afterPlay` and `useLeaveAfterPlay` (`src/lib/at-bat-flow.ts`) pick between staying, the overview and the results. It reads the game stack's own state: with the overview below it pops to it (`dismissTo`, so the overview already on screen is kept); without one (a deep link, a web reload) it resets the game stack to the overview alone. It never asks the router's `canGoBack()`, which counts tab history and would send the scorer out of the game to a tab.
- `src/components/__tests__/Navigation.test.tsx` drives the real stack layouts with `renderRouter`: back returns to the opener (Stats, team, player; Stats, player; Home, game), every non-first stack screen shows a Back control, a deep link's Back goes to the parent, and a scoring screen returns to the overview (popped to from pitch and from in-play, kept in the game when pitch sits straight on a tab, and opened alone after a deep link). `FormsColdLoad.test.tsx` loads forms cold and checks that Save and Cancel leave for the parent.

### The new-game flow

The Games tab's "+" offers up to two ways to add a game: "Schedule a game" (owners; see [The schedule](#the-schedule)) and "Start an ad-hoc game" (scorers and owners), which opens this flow. `new-game/_layout.tsx` checks `canStartAdHocGame`; a viewer sees a "You can't start games" notice instead of the flow. A `NewGameProvider` holds the draft: per side an existing team id or a typed name, the Batters count (default 9, 1 to 30) and the lineup. On `teams` each side lists the league's teams (name-only ones marked "Name only") and a "Type a name" field; a typed name that matches a team (`matchTeamByName`: trimmed, case-insensitive, as `create_adhoc_game` matches) selects that team in the UI, and the same team on both sides is refused with "Pick two different teams." A side is name-only when it is a typed name or a `name_only` team (`sideIsNameOnly`). On the lineup steps (`LineupEditor`) a rostered side gets the lineup builder over the team's roster in the current season (the season an ad-hoc game goes in; "Add player" only when `canManageRoster`, so owners), and a name-only side gets one "Batters" stepper and nothing else. `confirm` checks each rostered lineup is still on its roster, then calls `useStartGame` with the season it checked; the hook re-reads the current season (`requireSeasonScope`) and refuses if it has changed, then calls `create_adhoc_game` (a typed name becomes or reuses a name-only team in the database), reads the created game's two team ids and their kinds, then calls `save_lineup` for a rostered team and `prepare_name_only_lineup` with the stepper value for a name-only one, by the stored kind and not the cached team list (away first, then home; a typed name that turned out to be a rostered team gets the plain "That team has a roster, so pick its lineup" error with no Retry, D-105), then `start_game`. If a step after the game exists fails, the hook throws a `GameSetupError` ("The game was set up but couldn't be started." plus the reason) carrying the game id; nothing is rolled back. The store keeps the id (`gameId`, cleared when a team or name changes), confirm's button becomes "Retry", and the retry passes it as `resumeGameId`, so it saves the lineups and starts the same game and `create_adhoc_game` runs once. The modal is then replaced with the new game's overview. Database errors become plain text (`createGameErrorMessage`, `saveLineupErrorMessage`, `startGameErrorMessage`). A scheduled game takes the other route: see [Starting a scheduled game](#starting-a-scheduled-game).

### Team badges

`TeamBadge` (`src/components/TeamBadge.tsx`) is a round crest with a team's abbreviation (smaller type for three or four letters, so every crest is the same circle), in four sizes (`xs` 20, `sm` 24, `md` 32, `lg` 40). The crest is the team's primary colour, or `primaryContainer` when it has none; the text is the abbreviation, or `defaultAbbreviation(name)`; the text colour is `badgeTextColor`, black or white by WCAG contrast. It always sits next to the team's name, so screen readers skip it. It shows in the Rosters team list, on the team screen and the edit screen's preview, in the games list (both teams) and on the scoreboard (one per row).

### The game screens

- **Overview (`game/[id]/index`)** (D-84): one pine score card at the top (`Scoreboard` with a `situation`: each team's runs in large figures, the half inning, the bases (`Diamond onPine`), the count and three out dots (`CountBadge`), and the line score under it), the at-bat card (`BattingOrderList`: the batter large, on deck and in the hole on one line), the pitcher with his count against the limit as a bar, and the last three plays with "See all". A bar pinned to the bottom (`BottomBar`) holds Box, Subs and Score at-bat; a viewer's bar holds Box only. End game, and an owner's schedule and status actions of a live game, are in the header's game menu (a `Sheet`); a game that is not live keeps those actions in the page. Everyone sees the rest overrides owners recorded in the game ("Rest override: <pitcher> — <reason>", or "Couldn't load the rest overrides." when that read fails); a scorer also gets the end-of-game question and banner. Below them `GameScheduleActions` shows everyone the game's date, time (in the league's zone) and venue, and a forfeit's winner, and gives owners of the game's league the schedule and status actions (see [The schedule](#the-schedule)); a game not started yet shows the same block under its "Not started yet" note, after its lineups (`ScheduledGameLineups`: see [Starting a scheduled game](#starting-a-scheduled-game)). Scoring buttons only show to someone who may score; otherwise a "View only" badge shows. A game of another league than the active one gets a note saying so. Every game that has started also shows **Play-by-play** (`PlayByPlay`, from `usePlayByPlay`): the plays grouped by half inning, newest first, to everyone who can open the game, scorers and viewers alike. A live game updates itself (see [Live updates](#live-updates)); the box score does too.
- **Naming an opponent (overview only, D-103)**: for a scorer on a name-only side the overview carries two optional controls and nothing more: a small "Name" text button on each batting-order row of the batting team (and on the "Pitching:" line of the fielding team, slot 0), which opens `SlotNameSheet` (quick picks of `light_roster` players the team used before, then first name, last name and jersey; any one is enough, Save is disabled while all are empty; picks send `p_player_id`, typing always creates a new player), and "Add batter" at the end of the batting team's order list (`add_lineup_slot`, disabled while it is pending). A collapsed-by-default "<Team> lineup" section for each name-only team of a live game (`TeamLineup`, scorers only) lists every slot from the game roster (`useGameRoster`: starting slots plus `add_slot` substitutions) with its display name, a "Name" per slot (so a batter who already hit can be named without waiting for the order to come round) and "Add batter". Viewers and rostered teams see neither; nothing prompts for a name, and the pitch screen shows only the batter's display name. `useNameSlot` and `useAddSlot` (`game-api.ts`) send `p_expected_version` and, because a rename writes no `game_event` (D-93) and so no Realtime push, invalidate the game state, game roster, lineups, box score, play-by-play and `['light-roster']` after a success, and the game state after a stale write (`40001`). Names come from `displayPlayerName` (`light-roster.ts`, the one formatter; `fullName` delegates to it): a placeholder reads "Batter 3" or "Pitcher", a jersey alone "#7", a name with a jersey "Jake #7". The roster marks such players `light: true` on `PlayerInfo`, so `scorebookName` does not add the jersey twice. A name-only side has no substitutions (`substitute` refuses it): the Subs button is hidden when both sides are name-only, the Substitutions screen explains it for such a team, and the pitch screen's "Pitching change" button is not offered.
- **Pitch (`pitch`)** (D-84): the header shows the batter ("#4 Ann Ace", "Batting 4th · Bats R") and Undo. Under it a pinned situation strip (score, half inning, bases, the pitcher's count), then the 64 pt ball, strike and out counters (`CountBeads`), the large strike zone in catcher's view with an optional tap (`StrikeZone`, which draws the batter on their side of the plate from the player's `bats`: a right-handed batter left of the plate, a left-handed one right; no figure for a switch hitter or an unknown side), and the results at the bottom: Ball, Called strike, Swinging strike; Foul and In play; then Hit by pitch, Int. walk, **Foul tip** (a strike, and strike three when it comes with two strikes) and **Runners**, which opens the runner sheet and is disabled while the bases are empty. When an at-bat ends, a short result banner shows (the screen is locked meanwhile) and the screen then stays on the next batter; only a side change, an end-of-game prompt or a finished game leaves it, for the overview or the results (D-109). There is no Walk button: ball four records the walk (D-54). Above the strike zone, `PitchCountBanner` shows the fielding pitcher's count against the game's limit (see [Pitch limits and rest](#pitch-limits-and-rest)), and `EndGameBanner` shows once the game could end (see [Ending a game](#ending-a-game)).
- **Ball in play (`in-play`)** (D-84): its own pine header (batter, half inning, outs, runners); the result in two groups (hits, then outs and other); the field open by default ("Skip" hides it), which also draws where the runners end up (`Field runners`); the ball type as one chip on the field's header, preset from the result; one row per runner (`RunnerRow`: name and base beside a Stay / bases / Scores / Out segmented picker); and a pinned bar with the summary ("Double to right field", "0 RBI · Runners on 2nd and 3rd", or what is still missing) next to Confirm, which sends it and goes back to the pitch screen for the next batter, or to the overview when the side is retired or an end of game is suggested (D-109). A fly out that meets the sac fly rule shows "Sac fly" and is sent as `sac_fly`.
- **Runners (`runners`)**: a sheet over the pitch screen (D-85), with its own title, the half inning, outs and the count it leaves alone, and Close. The scorer picks what happened from a two-column grid (stolen base, caught stealing, wild pitch, passed ball, pickoff, balk, defensive indifference, advance on error), the runners are filled in, and the pinned Confirm, which says what it records ("Confirm steal of 2nd", "Confirm wild pitch"), sends the event and returns to the pitch screen (to the overview when it retired the side, D-109). Cancel sits beside it; on iOS and Android a swipe down dismisses it too. See [A baserunning event](#scoring-a-game).
- **Results (`results`)**: where the scorer lands when a game ends (`useEndGameFlow` and `useLeaveAfterPlay` replace to `results?ended=1`, so Back never reopens the scoring screens; on that path the header has no Back and the iOS swipe is off, while the overview's "Results" link opens it with the normal Back; D-115). It shows the final score card (`Scoreboard`), a note when the game ended early (`summaryLine`: "Ended early: mercy rule"), then one card per team with its record (`recordLabel` over `useStandings`: "4-2", "4-2-1" with ties, "0-0" with no row) and its next game (`nextGameFor` over `useGames` for the game's season: the earliest `scheduled` game with a time after this game's, shown as "Next: <date · time> · vs/at <opponent> · <venue>", or "No game scheduled"), and the box score (`BoxScoreSections`, shared with the box-score screen). A pinned **Home** button does `router.replace('/home')`. The overview shows a "Results" button in its bottom bar for a `final` game. Standings and games refresh because `end_game` invalidates the game-derived queries.
- **Substitutions (`substitutions`)** and **Box score (`box-score`)**. Substitutions also opens preselected: `/game/<id>/substitutions?teamId=<team>&type=pitching_change` (what the pitch screen's "Pitching change" button opens) starts on that team and type; an unknown team or type is ignored.

`pitch`, `in-play`, `runners` and `substitutions` are wrapped in `ScoringGuard` (`src/components/role-ui.tsx`), so opening them by a deep link without scoring rights shows a read-only notice, never the controls.

## Providers and state

The root layout nests the providers in this order, outermost first:

1. `AppThemeProvider` (`src/hooks/use-theme.ts`): reads the system contrast setting once for the whole app, so `useTheme` picks Standard, High contrast or Dark without a listener per component. It also holds the per-device Appearance choice (`system`, `standard`, `dark`, `highContrast`; AsyncStorage key `appearance`, `src/lib/appearance.ts`, `useAppearance`, set in Settings): an explicit choice overrides system detection, and `system` ("Match device") keeps the system rule, dark mode first, then contrast (D-107).
2. `AuthProvider` (`src/lib/auth.tsx`): the session and the password-reset state.
3. `AppQueryClientProvider` (`src/lib/query-client.tsx`): the React Query cache.
4. `LeagueProvider` (`src/lib/league-context.tsx`): memberships and the active league. It needs both the session and the query client, so it sits inside both.
5. `ThemeProvider` (from expo-router): the navigation theme built from the active design-system theme (pine headers with `onPrimaryFill` titles in Outfit, the `surface` page). Fonts load with `useFonts` in `RootNavigator`; until they load (or fail) the gate stays on loading, so no screen draws in the wrong font.
6. `RootNavigator`: the gate and the root stack.

The new-game flow adds its own `NewGameProvider` inside `new-game/_layout.tsx`.

There is no global state store. Server data lives in the React Query cache; session state lives in `AuthProvider`; the active league lives in `LeagueProvider`; everything else is local component state.

### React Query conventions

- **One client.** `queryClient` is a module singleton, not created inside the provider, so `AuthProvider` (which sits above the provider) can clear it. Defaults: `retry: 1`, `staleTime: 30_000` (30 seconds).
- **League-scoped keys.** Any query that belongs to a league puts the league id second: `['teams', leagueId]`, `['players', leagueId, teamId, seasonId]` (a team's roster in a season; `seasonId` is `''` when the current season was asked for and there is none), `['players', leagueId, 'directory', seasonId]` (the player directory), `['players', leagueId, 'player', playerId]` (one player), `['players', leagueId, 'search', seasonId]` (the Stats search list; under the roster prefix on purpose, so every roster write that invalidates `['players', leagueId]` refreshes it), `['games', leagueId, seasonId]` (one season's games list, `'all'` for every season), `['season', leagueId]` (the current season), `['seasons', leagueId]` (all its live seasons), `['league', leagueId]` (the league row: name and time zone), `['ruleset', leagueId]` (the league's current rules), `['team-staff', leagueId, teamId]` (a team's coaching staff), `['members', leagueId]`, `['invites', leagueId]`. When the active league changes, `LeagueProvider` removes every query whose second key part is the old league id.
- **Keys that are not league-scoped.** `['memberships']`, `['profile', userId]`, and the per-game keys (`['game-state', gameId]`, `['game-teams', gameId]`, `['game-players', gameId]`, `['box-score', gameId]`, `['lineup', gameId, …]`, including a scheduled game's starting slots under `['lineup', gameId, 'slots']`) do not depend on the active league.
- **Invalidation after writes.** Mutations invalidate the keys they affect. Scoring writes put the returned game state straight into `['game-state', gameId]` and then invalidate the game state, the games list (`['games']`, every league) and the box score; undo also refreshes the lineups and the game roster. A substitution refreshes the game state, box score, lineups and game roster, but not the games list; a failed substitution refreshes the lineups and game roster too, because it may have gone through. A runner event refreshes what any other scoring write does. Saving or clearing a scheduled game's lineup refreshes `['lineup', gameId]` and `['game-players', gameId]`, after a refusal too; starting it puts the returned state in `['game-state', gameId]` and refreshes the games list (`['games']`), the state and `['game-teams', gameId]` (its status), after a refusal too. A season change (create, make current, archive, unarchive) refreshes `['seasons', L]`, `['season', L]`, every roster (`['players', L]`), `['games', L]` and `['teams', L]`, so rosters, the current-season label and new-game defaults switch at once; so does a wrong-state refusal (`55000`, the season changed on another device), while any other refusal refreshes only the season list. Saving the league settings refreshes `['league', L]` and the memberships (the league card and switcher show the name). Saving the rules refreshes `['ruleset', L]`, after a refusal too (it usually means the screen was stale); games are not refreshed: no screen shows a game's snapshot, and a game takes it again when it starts (D-26). Saving a team's details refreshes `['teams', L]`, `['games', L]` and every game's `['game-teams', …]`, because all three show the team's badge; a coaching staff change refreshes `['team-staff', L, teamId]`. Every player and roster write (create player, edit player, edit an entry, add to roster) refreshes `['players', L]` (every roster in every season, the directory and player pages); editing a player or an entry also refreshes every game's `['game-players', …]`, where names and jerseys show. Scheduling, editing or moving a game (`schedule-api.ts`) refreshes `['games', L]`, that game's `['game-teams', gameId]` and its `['game-state', gameId]` (the overview's status banner reads the state); a schedule insert refused for an archived season (`55000`) also refreshes `['seasons', L]` and `['season', L]`.
- **Refetch on return to the app.** On native, an `AppState` listener tells React Query's `focusManager` when the app comes to the foreground, so stale queries (above all the memberships, which every permission comes from) refetch. The web build keeps React Query's own window-focus listener.
- **The cache is cleared** on sign-out, when the session ends any other way, and when a different user signs in without a sign-out in between. Nothing cached for one user is shown to the next.

### Live updates

Supabase Realtime streams database changes to subscribed clients. Since `20261027000400`, `public.game_events` is in the `supabase_realtime` publication, so every scoring write (each one appends at least one event) and every undo (which sets `undone_at`) reaches a client subscribed to that game's events (filter `game_id=eq.<id>`). Only `game_events` is published: a change notice only says "this game moved on", and a client is expected to refetch the per-game keys (`['game-state', gameId]`, `['play-by-play', gameId]`, the box score) rather than rebuild state from the change itself. The feed comes from the `v_play_by_play` view, one row per live play, substitution, inning end and game start or end with the running score.

**The app side.** `useLiveGame(gameId, enabled)` (`src/hooks/use-live-game.ts`) opens `supabase.channel('game:<id>')` with a `postgres_changes` listener on `game_events` (filter `game_id=eq.<id>`) and, on each message, invalidates `gameStateKey`, `boxScoreKey`, `playByPlayKey` and the game totals; a `game_end` event also refreshes the games list, standings and stats (D-64). The topic is new on every effect run. It removes the channel when the screen unmounts or `enabled` turns false. The overview and the box score enable it while the game is `in_progress`; a final or suspended game opens no channel. Pull-to-refresh on the overview stays as a fallback and the AppState refetch covers foreground resume. A scorer's own write is also invalidated by the write itself, so the event that comes back costs one extra refetch.

**Who receives what.** Realtime checks each subscriber's row-level security before delivering a change: `game_events_select` lets only members of the game's league read its events, so a member of another league (or a signed-out client) receives nothing, exactly as a `select` would return nothing. Nothing about the publication widens access.

### The active league

- `LeagueProvider` loads the user's leagues and roles with the `my_memberships` RPC (only while signed in). `useLeague()` returns `memberships` (every league the user reaches, by name; every league for a super admin), `activeLeague` (`{id, name, role, isOriginalOwner, myTeamId}`), `isSuperAdmin`, `setActiveLeague`, `refresh`, `loading` and `error` (D-76, D-86). There is nothing above the league: no organization, no team roles.
- One thing is stored per user in AsyncStorage: the last league used, under `mllb.activeLeague.<userId>`. Storage is read and written only in effects and event handlers, never while rendering, so the static web render never touches it, and every read and write is in try/catch (a failure only means starting on the first one).
- `pickActiveLeague` chooses the remembered league if the user still has it, otherwise the first by name. A league picked before it appears in the memberships list (just after a create or join) is remembered and takes effect once the refreshed list includes it; until then the current one stays active. `setActiveLeague` drops the previous league's cached queries and triggers the tab reset below. `refresh` refetches the memberships (a changed default team included) and throws if that fails.
- `myTeamId` is the member's default team as stored. It can name a soft-deleted team, so it is exposed raw and a screen resolves it with `resolveMyTeamId(myTeamId, liveTeams)` before using it (Task 11 does this where a default team is applied).

### `usePermissions`

`usePermissions()` runs the pure `computePermissions(activeLeague, isSuperAdmin)` and returns `role`, `isOwner`, `isOriginalOwner`, `isViewerOnly`, `myTeamId`, the booleans `canManageLeague`, `canStartAdHocGame`, `canEditDefaultLineup` (scorers and owners), `canScheduleGames`, `canOverrideRest`, `canDeleteLeague`, `issuableRoles` (the invite ladder), and the checks `canManageTeam(teamId)`, `canManageRoster(teamId)`, `canScoreGame(game)` and `canEditLineup(game, teamId)`. Owners (and super admins) get every league right; scorers score any game, edit either lineup of a game and start ad-hoc games; viewers read. `canDeleteLeague` is the original owner or a super admin. It mirrors the database helpers so screens can hide what the user cannot do. It is not a security boundary: the database checks every write again. Detail is on the [Permissions](permissions.md) page.

## Key flows end to end

### Sign-up

1. `(auth)/sign-up.tsx` checks the form with `validateSignUp` (`auth-validation.ts`).
2. `signUp` in `auth.tsx` calls `supabase.auth.signUp` with the display name in the user metadata.
3. A database trigger (`handle_new_user`) creates the user's profile and copies the display name into it.
4. Email confirmations are off (`supabase/config.toml`), so a session comes back at once. The auth listener stores it, `LeagueProvider` finds no leagues, and the gate shows onboarding. If confirmations are on (production; local Supabase leaves them off), the screen shows "check your email" instead; see [Sign-up confirmation](#sign-up-confirmation-pkce).

### Sign-in

1. `(auth)/sign-in.tsx` calls `signIn`, which calls `supabase.auth.signInWithPassword`.
2. `onAuthStateChange` in `AuthProvider` sets the session (and clears the cache if it belongs to another user).
3. `LeagueProvider` fetches memberships and reads the stored active league; the splash or spinner shows meanwhile.
4. The gate opens the app (or onboarding, or the memberships error screen), and `index.tsx` redirects to `/games`.

### Password reset (PKCE)

PKCE ("proof key for code exchange") means the reset link carries only a one-time code, and the code is worthless without a secret (the "code verifier") that stays on the device that asked for the reset. This stops someone tricking a user into signing in to the attacker's account through a crafted link (login CSRF), and means no session tokens ever travel in a URL.

```mermaid
sequenceDiagram
  participant U as User
  participant App as App (requesting device)
  participant Auth as Supabase Auth
  participant Mail as Email
  U->>App: Forgot password, enter email
  App->>Auth: resetPasswordForEmail(redirectTo = /reset-password)
  Note over App: supabase-js stores the code verifier on this device
  Auth->>Mail: Reset email with link
  U->>Mail: Open the newest email on the same device
  Mail->>App: /reset-password?code=...
  App->>App: Checks: handled before? session readable? already signed in?
  App->>Auth: exchangeCodeForSession(code) with the verifier, 30 s limit
  Auth-->>App: Recovery session (PASSWORD_RECOVERY event)
  App->>U: Reset screen: choose a new password
  U->>App: New password
  App->>Auth: updateUser(password)
```

Step by step:

1. **Request.** `(auth)/forgot-password.tsx` calls `requestPasswordReset`, which calls `supabase.auth.resetPasswordForEmail` with `redirectTo` set to the app's `/reset-password` URL (`Linking.createURL`, for example `baseballscoringapp://reset-password`). The URL must be on the exact allow-list in `supabase/config.toml`. supabase-js stores the code verifier in the auth storage, so it survives an app restart while the user is in their mail app.
2. **Email.** Auth sends the email. The link goes to Supabase, which redirects to the app with `?code=…` (or with an error if the link is used or expired).
3. **Link arrives.** `AuthProvider` watches every URL the operating system hands the app (the launch URL and later `url` events; the same link opened twice counts as two deliveries). `parseRecoveryLink` (`auth-redirect.ts`) only accepts a URL whose route is exactly `/reset-password`, reads the code from the query only, and reduces any error to "expired or not". Any other link is ignored. While a reset is already verifying or ready, further links are ignored so a re-tap cannot wipe the form.
4. **Gate.** `passwordRecovery` becomes `verifying`, so the root gate shows `reset-password` with a spinner at once. On web the code is removed from the address bar.
5. **Checks, in order** (`handleRecoveryLink` in `recovery-links.ts`):
   1. A link handled before (a fingerprint of its code is kept in AsyncStorage under `mllb.handledRecoveryLinks`, for 7 days, at most 20) is never exchanged again: ignored if signed in, reported as expired if signed out. This covers Android re-delivering the launch link.
   2. If the stored session cannot be read, nothing is exchanged (fail closed).
   3. If someone is already signed in, nothing is exchanged, because the exchange would replace their session. The user is told to sign out and request a new link.
   4. Otherwise the link is marked as handled first, then the code is exchanged with a 30-second limit (`EXCHANGE_TIMEOUT_MS`). The spinner screen has a "Back to sign in" button.
6. **Recovery session.** supabase-js fires `PASSWORD_RECOVERY`; `passwordRecovery` becomes `ready` and the reset screen shows the new-password form.
7. **Save.** `reset-password.tsx` checks the password with `validateNewPassword` and calls `updatePassword`, which calls `supabase.auth.updateUser({ password })`. The reset ends and the user is signed in normally.

Every failure is shown in fixed app wording; no text from the link or the server is ever displayed.

**Known limit: only the newest email on the requesting device works.** The app does not send a flow id, so supabase-js keeps one "current" verifier per device, belonging to the newest reset request. Opening an older email uses up that verifier, so the newest email then fails too; a failed second request also spends it. A link opened on another device always fails ("request a new link, then open the most recent email on the device where you asked for it"). The user's remedy is always the same: request a new link and open the newest email on that device.

### Sign-up confirmation (PKCE)

With confirmations on, `signUp` passes `emailRedirectTo` (`confirmEmailRedirectUrl()`, the app's `/confirm-email` URL, on the same allow-list in `supabase/config.toml` as the reset URL) and the sign-up screen shows "Check your email". Auth confirms the address when the link is opened, then redirects to the app with a one-time `?code=`.

1. **Link arrives.** `parseConfirmationLink` (`auth-redirect.ts`) accepts only the `/confirm-email` route. `emailConfirmation` becomes `verifying` and the gate shows `confirm-email`. **A confirmation link opened while a password reset is in progress is ignored**; the user taps it again afterwards.
2. **Handled by `handleConfirmationLink`** (`confirmation-links.ts`): someone already signed in is never replaced (result `confirmed`); an unreadable stored session exchanges nothing; otherwise the code is exchanged (30 s limit). Success signs this device in: the state clears and the gate moves on to onboarding or the app. A code that cannot be exchanged (the link was opened on another device, was spent or expired) still ends `confirmed`, because the email is confirmed server-side. There is no handled-link memory: opening the link again just shows "Email confirmed". Only a link carrying an error, or an unexpected failure, ends `failed`.
3. **Screen.** `confirm-email.tsx` shows "Email confirmed" with the user told to sign in, or the fixed failure wording; its button calls `endEmailConfirmation`.
4. **Resend.** The "Check your email" view has "Resend email". Sign-in shows "Confirm your email first. Check your inbox for the link." with "Resend confirmation email" when `signIn` fails with `email_not_confirmed`. Both go through `useResendConfirmation` (`resendConfirmation` in `auth.tsx`, `supabase.auth.resend`) and show only fixed wording ("Sent. Check your inbox." or "Couldn't send the email. Try again in a minute."), never the server's text.

### Sign in with Google or GitHub (web, PKCE)

D-135. Web only; native shows no buttons.

1. **Start.** `OAuthButtons` (sign-in and sign-up screens) calls `signInWithProvider('google' | 'github')`, which calls `supabase.auth.signInWithOAuth` with `redirectTo: oauthRedirectUrl()` (the app's `/sign-in` URL). supabase-js stores a code verifier and sends the browser to the provider.
2. **Return.** Auth redirects to `/sign-in?code=…` (or `?error=…` when the user cancels). The signed-out gate already shows the sign-in screen. `parseOAuthLink` (`auth-redirect.ts`) accepts only the `/sign-in` route; `oauthSignIn` becomes `verifying` and `OAuthButtons` shows a spinner in place of the buttons. A return is ignored while a reset or confirmation is in progress, or another OAuth return is verifying.
3. **Handled by `handleOAuthLink`** (`oauth-links.ts`): an error link fails; someone already signed in is never replaced; an unreadable stored session exchanges nothing; otherwise the code is exchanged (30 s limit). Success clears `oauthSignIn` and the auth listener moves the gate on to onboarding or the app. Any failure shows "Sign-in was cancelled or could not be completed. Please try again." above the buttons. `OAuthButtons` then `router.replace`s to plain `/sign-in`, because on a cold load Expo Router rewrites the URL after `AuthProvider` cleared it, and a refresh must not replay the code or error.
4. **New account.** The first sign-in creates the user; `handle_new_user` takes the display name from the provider's `full_name`, `name` or `user_name`. An OAuth sign-in with the same verified email as an existing account joins that account (Supabase's automatic linking).

### Onboarding: create a league or join with a code

1. The gate shows `onboarding/index` to a signed-in user in no league ("Create a league", "Join with an invite code", Sign out).
2. **Create:** `CreateLeagueForm` (`src/components/league/`) checks the league name and time zone and calls `useCreateLeague`, which calls the `create_league` RPC. The database creates the league with a default ruleset and a current season and makes the caller its original owner; the hook then refetches the memberships. The form calls `setActiveLeague` with the new id, and the gate swaps onboarding for the app, whose index route redirects to Home. If the refetch fails, the form shows the reload message and Try again only reloads; it never creates a second league.
3. **Join:** `JoinLeagueForm` normalises the code and calls `redeem_invite`, which returns the league, the role now held and whether anything changed (`parseRedeemResult`: it never demotes). The form refetches the memberships and makes that league active. If the reload fails, the form stops and Try again only reloads: the code may be single-use.
4. Errors go through `createLeagueErrorMessage` and `redeemErrorMessage`, which map codes and `FriendlyError` text only and give anything else a fixed fallback, never the raw message.
5. The onboarding screens pass an empty `onDone` (the gate does the navigation). `JoinLeagueForm` is reused under `league/join` from Settings, where `onDone` returns to `/games`. `TimezoneField` is the shared time zone chips. A user who already has a league creates another from Settings, "Create a league" (`league/create`, the same form; it then makes the new league active and goes Home).

### Switching league

1. The header title of Home, Games and Stats is `LeagueSwitcher` (set as `headerTitle` on each stack's `index` screen only, never on pushed screens or on Rosters and Settings): the active league's name with a ▾. With two or more leagues it opens a sheet listing all of the user's leagues, each with their role (`membershipRoleSummary`: Original owner, Owner, Scorer, Viewer or Super admin); with one it is plain text.
2. Tapping a league calls `setActiveLeague`, which updates the selection and stores it for the user (`mllb.activeLeague.<userId>`).
3. `LeagueProvider` removes the old league's queries from the cache.
4. `useResetTabsOnLeagueSwitch` resets every tab to its root screen.
5. Screens re-render against the new league: their league-scoped queries load fresh, and `usePermissions` reflects the role in the new league.

### Scoring a game

All scoring screens read the game the same way: `useGameState(gameId)` calls the `get_game_state` RPC and parses the result strictly with `parseGameState` (a mismatch between server and client fails loudly rather than drawing nonsense). Player names come from `useGameRoster`/`usePlayerMap`, built from the lineups, substitutions and roster entries.

**A pitch**
1. On `pitch.tsx` the scorer optionally taps the strike zone, then taps an outcome.
2. `useRecordPitch` calls `record_pitch(game, outcome, zone_x, zone_y)`. The server opens a plate appearance if none is open, works out the count, and closes the at-bat on ball four or strike three.
3. The RPC returns the new game state. The mutation writes it straight into the cache and refreshes the games list and box score in the background.
4. If the at-bat ended, a short banner shows the result. The screen then stays for the next batter; a retired side or an end-of-game suggestion (`afterPlay`, `src/lib/at-bat-flow.ts`) goes back to the overview instead, and a finished game to its results (D-109).

Hit by pitch and intentional walk use `useRecordFreeBase` (`record_free_base`) the same way.

**A ball in play**
1. "In play" opens `in-play.tsx`, carrying the zone (if marked) in the route parameters. Nothing is saved yet; Back returns without saving.
2. The scorer taps where the ball landed (or skips), picks the result and the batted ball type.
3. `suggestAdvances` (`advances.ts`) fills one row per runner (batter first); the scorer corrects any that moved differently.
4. `buildAtBat` applies the third-out rule, turns a groundout that retires two (or three) runners on the play into a double (or triple) play, sets each row's advance reason, and computes the RBI. `advancesProblem` blocks impossible rows before sending.
5. `useRecordBallInPlay` calls `record_ball_in_play`, which writes the play, hit location and runner advances, closes the plate appearance and, on the third out, starts the next half-inning. The returned state goes into the cache and the app returns to the pitch screen for the next batter, or to the overview when the side is retired or an end of game is suggested (D-109).
6. **Fielders (D-57).** When the play makes an out, a "Fielded by" row of position chips 1-9 (`FieldingPicker`) lets the scorer tap the sequence; `creditsForSequence` (`fielding.ts`) gives the last fielder the putout and each earlier one an assist (6-3 is an SS assist, a 1B putout). On a "Reached on error" result the row is "Error by", a single choice that is required (Confirm stays off with "Choose who made the error."). The credits go as `p_fielding`; no fielders sends null and writes no credits. The chips are cleared when the result changes. The database resolves each position to the player holding it and refuses more putouts than outs, an empty position or a malformed credit with `22023`; the screen shows `scoringErrorMessage`'s general text for any `22023` ("That play isn't possible from the current situation. Check the runners and try again."), with no wording of its own for a fielding refusal.

**A baserunning event**
1. "Runners" on the pitch screen opens `runners.tsx`. The scorer picks one of the eight kinds; `suggestRunnerMoves` fills one row per runner on base (lead runner first) and the scorer corrects any. For a stolen base it suggests the trailing runner whose next base is open (with runners on 1st and 3rd, the runner on 1st takes 2nd), and a steal of home, which scores a run on one tap, only when no other runner can steal. A runner left on "Stay" is not sent. A balk's rows are shown, not editable: every runner moves up one.
2. `runnerEventProblem` mirrors `record_runner_event`'s rules and blocks the rest before sending: a caught stealing or pickoff puts out exactly one runner, no other kind puts anyone out, a balk moves each runner exactly one base, nobody moves backwards, nobody ends on a base another runner holds, and no more than three outs. The reason is shown in text and "Confirm" stays off.
3. `useRecordRunnerEvent` calls `record_runner_event` with `{ kind, moves, expectedVersion }`, where the version is the one the sheet opened at. The state goes into the cache and the box score refreshes, like any scoring write, and the app returns to the pitch screen.
4. A third out on the bases closes the batter's at-bat unfinished and starts the next half inning (D-48), so the pitch screen then shows the other team's batter. Undo takes the event back and the screen shows the restored at-bat with its count.
5. **Fielders.** Caught stealing and pickoff offer "Put out by" (tap order, the last fielder gets the putout, the rest assists); Advance on error requires "Error by". Other kinds show no fielders and send null. `useRecordRunnerEvent` sends them as `fielding`, which `recordRunnerEvent` passes as `p_fielding`.
6. A failed send behaves like the in-play draft: if the refetched version is unchanged the sheet stays for another try, and if it moved the sheet says the game changed while the event was being sent, with "Back to game" and "Start over". A new attempt (Confirm again, another kind, a changed row) clears the earlier failure.

**Undo**
1. "Undo" on the pitch screen calls `useUndoLast` → `undo_last`.
2. The server stamps `undone_at` on the last event and whatever belongs with it (a whole at-bat, an inning change with the play that caused it, or a substitution, whose side effects are put back).
3. The returned state goes into the cache; lineups and the game roster are refreshed too.

**A substitution**
1. `substitutions.tsx` loads the team's current batting order (`_lineup` RPC), the current pitcher (the open pitching appearance) and the team's roster in the game's own season (`usePlayers(teamId, game.seasonId)` through `lineupCandidates`), leaving out anyone who plays for the other team in this game.
2. `substitution.ts` decides who may come in and when the form is complete (for example, a pitching change must take out the current pitcher).
3. `useSubstitute` calls `substitute` with the game version the form opened at (and the 15 s timeout, like every scoring write); errors are rewritten into plain language by `substitutionErrorMessage`.
4. **Re-entry** is a sixth type with a single pick. `reEntryOptions` compares the team's starting lineup (`useLineupSlots`) with the current batting order and the players who already re-entered (`GameRoster.reEntered`, from live `re_entry` substitutions) and lists each replaced starter who has not re-entered, with the player now in his slot. The scorer picks "Ann Ace, for Bench One, batting 1"; the app sends the starter in for that player, with that player's position. The database still enforces the rule.

**Versioned writes (D-47).** Every scoring write (pitch, free base, ball in play, undo, substitution, end game) sends `p_expected_version`: the `version` of the game state the screen was showing when the scorer's input began, not whatever the cache holds at send time, so a background refetch cannot let a stale tap through. `parseGameState` requires `version`. The database refuses a stale one with `40001` and writes nothing. Saving a lineup sends `p_expected_slots`, the lineup the editor started from; `40001` there reads "Someone else changed this lineup. Go back, open the lineup again and redo your changes."

**The substitution form's version.** The form keeps the version it opened at, with one exception: when a write is refused as stale (`40001`) nothing was written and the failed write has already refetched the game (and the lineups), so the form takes the version the screen now shows and a retry can go through. Any other failure keeps the old version, because the write may have been recorded and a retry against the old version is then refused. The lineup editor does not do this (it would overwrite the other person's change): its `40001` text tells the scorer to go back, open the lineup again and redo the changes.

**If a scoring write fails or hangs:** every scoring write, substitutions and End game included, goes through `useStateMutation` and `withTimeout`: it gives up after 15 seconds (`SCORING_TIMEOUT_MS`). Because the write may still have reached the server, the app refetches the game state before unlocking the screen. The error text comes from `scoringErrorMessage` (through `substitutionErrorMessage` for a substitution; a stale version says "This game changed on another device, or your last tap already went through…", never the server's words).

**The in-play draft.** `InPlayForm` remembers the version it mounted at (`draftVersion`). After a failed send the refetched version is compared with it: if equal, nothing was recorded and the draft stays as it was for another try; if it differs, the at-bat may already be recorded, so the form is replaced by "This at-bat changed while it was being sent. It may already be recorded." with "Back to game" and "Start over" (a remount with a fresh draft and version). The draft is never sent twice. A new attempt (Confirm again, or any change to the draft) clears the failure, so a later change of the game by another device is not called a committed write.

### Pitch limits and rest

The game's own ruleset snapshot (D-26) decides; the database enforces it (D-50, D-51), and `get_game_state` hands the app what it needs to say so first: `pitcher` (the fielding team's pitcher and his pitches in this game), `pitch_limit`, `rest_rules` and `pitcher_change_required`.

1. **Banner.** `pitchBanner` (`pitch-rules.ts`) turns that into `PitchCountBanner` on the pitch screen: nothing below 10 pitches from the limit; a warning from there ("Pitch count 78 of 85 · 7 left · 4 days' rest if he stops now", the rest from `restDaysFor`); "Pitch limit reached (85). Finish this batter, then change pitchers." at the limit, because the batter at the plate is finished (D-50).
2. **Forced change.** Once no at-bat is open and the pitcher is at the limit, `pitcher_change_required` is true. The banner then reads "Change pitchers before the next batter." and offers "Pitching change"; every pitch, free-base and In play button is disabled. Undo and Runners stay open, as the database allows them. "Pitching change" opens substitutions on the fielding team with the type chosen.
3. **Resting pitchers.** The substitution form reads `useGamePitcherRest` for a pitching change and marks each resting pitcher "Can pitch on <date>" (the date `game_pitcher_rest` gives, already in the league's zone). Anyone but an owner cannot select them (the row is disabled, with a note). Owners can; picking one shows a "Rest override reason" field, and the change cannot be sent until the reason is 1 to 200 characters after trimming (`cleanRestReason`). It is sent as `restOverrideReason`, which the database trims again and stores with who and when. The form waits for the rest list before it can be sent. If the list cannot be loaded the form says so and sends anyway: the database refuses a resting pitcher with "must rest" (`scoringErrorMessage`).
4. **Starting.** On a scheduled game, `ScheduledGameLineups` checks each lineup's P slot against `useGamePitcherRest`. A scorer who is not an owner sees "Start game" disabled with "<name> can't pitch until <date>. Change the pitcher, or ask an owner to override." Owners see the same pitcher with a "Rest override reason" field instead, and Start stays disabled until it is valid; the reason goes to `start_game` as `restOverrideReason`. The field sits above the button, not in the confirmation dialog, because a native alert cannot hold a text field.
5. **Seeing it afterwards.** The overview lists every override for everyone ("Rest override: <pitcher> — <reason>", `useRestOverrides`).

### Ending a game

Nothing ends a game by itself (D-52). `get_game_state` returns `end_reason` (`mercy`, `regulation` or null) and the app asks the scorer, once:

1. The overview asks once, when the suggestion appears (`shouldPromptEnd(state, asked)`: `end_reason` is set and they have not been asked yet), mid at-bat included: a wild pitch, passed ball, balk or steal of home can bring in a walk-off or mercy run with the batter still up, and `end_game` accepts an open at-bat (it stays open, uncharged). A scorer (`canScoreGame`) of a game in progress gets `confirmAction` with `endPromptCopy` ("Mercy rule: Bears leads 12–2. End the game?" or "Regulation complete: Bears wins 5–3. End the game?"). Confirming calls `useEndGame` with the version of the state it asked about and opens the game's results (`/game/<id>/results?ended=1`). Opening a game that already has an `end_reason` does not ask (the banner is there), and if the suggestion goes away (an undo) and returns it asks again. Any mounted scorer overview is asked, on whichever device. A viewer is never asked and sees no banner. This is the only place the app asks; the pitch screen has no prompt of its own.
2. Declining ends nothing. While `end_reason` stays set, the overview and the pitch screen show `EndGameBanner` (the same words and an "End game" button, which still asks before ending; the plain "End game" button is replaced by it). The banner's button works mid at-bat too (`useEndGameFlow` allows it whenever `end_reason` is set); only the plain "End game", shown when no end is suggested, waits for the at-bat to close ("Finish or undo the current at-bat first."). The scorer can keep scoring, and those plays count.

### Forfeiting a game

Owners forfeit from the game's page with `GameScheduleActions` ("Forfeit", then the winner). A game that was started (in progress, suspended or final) says "Forfeit this game?" / "The plays recorded so far are kept, but it can't be scored or reopened." (D-53); a scheduled one keeps its own wording. `allowedStatusActions` offers it on exactly the statuses the transition table allows.

### Starting a scheduled game

1. Owners schedule the game (see [The schedule](#the-schedule)); it opens as "Not started yet".
2. In an archived season (`GameTeams.seasonArchived`) `ScheduledGameLineups` shows only "This season is archived.": no "Edit lineup" and no "Start game". Otherwise it reads both starting lineups (`useLineupSlots`) and shows everyone each team's status by `lineupStatus`: "No lineup yet", "Lineup incomplete" or "Lineup set". It also reads both rosters in the game's own season (`usePlayers`) and passes each lineup the players it may hold (`eligiblePlayerIds`), so a lineup with a player who has been deactivated or moved to the other lineup since, or who is in both lineups, reads "Lineup needs changes" with a line saying how many saved players can't play. "Edit lineup" shows for each team `canEditLineup(game, teamId)` allows: owners and scorers, for either team, which is exactly whom `save_lineup` accepts. A postponed game shows the statuses with "View lineup" for a saved lineup, where it can only be cleared; a cancelled or forfeited game shows none of this.
3. "Edit lineup" opens `/game/<id>/lineup?teamId=`. The screen offers `lineupCandidates` of the team's roster in the game's own season and starts from the saved lineup (`draftFromSlots`); a saved player no longer on the roster leaves an empty slot, with a note. "Save lineup" is enabled once the draft passes the `lineup.ts` rules and sends the whole lineup to `save_lineup` (one transaction), then goes back. "Clear lineup" asks first, then sends `[]`. Refusals are shown by `saveLineupErrorMessage`. On a postponed game an editor sees the saved lineup with only "Clear lineup". Anyone else, and everyone once the game is under way, sees the saved lineup read-only, with names and jerseys from the game roster.
4. The scorer (`canScoreGame`) sees "Start game", disabled until both lineups are "Lineup set" and until the rest list has loaded (a starter who must rest blocks it too; see [Pitch limits and rest](#pitch-limits-and-rest)). It asks first (`confirmAction`: "Start <away> at <home>?", "This can't be undone."), then calls `useStartScheduledGame` (`start_game`, which checks the players again and takes the ruleset snapshot again); the returned state turns the overview into the live game. Refusals are shown by `startGameErrorMessage`.

### Moving a player between teams

There is no transfer flow any more (the `transfer_player` function and the `/rosters/transfer` screen are gone). An owner adds a player to another team with "Add existing player" (`add-to-roster`); a player may be on several rosters, and nothing is ended on the old team. Owners deactivate the old entry from the team's roster sheet.

### The schedule

**Time zones.** A league's games are entered and shown in the league's time zone (`leagues.timezone`, read with `useLeagueDetails`, key `['league', L]`), never the device's, and stored as UTC in `games.scheduled_at`. `toUtcIso(date, time, zone)` and `fromUtcIso(iso, zone)` in `schedule.ts` do the conversion with `Intl.DateTimeFormat` and an explicit `timeZone`, so a league in Chicago shows 7:00 PM on a phone set to Tokyo. A local time in the spring-forward gap moves forward to the first valid minute (02:30 becomes 03:00), and one in the fall-back overlap takes the earlier instant (D-38). Day titles ("Sun, Mar 8, 2026") and 12-hour times are built from the converted date and time without `Intl`.

**The games list.** A List / Calendar switch at the top of `(tabs)/games/index` picks how the season is shown; the calendar (`SeasonCalendar`: `MonthGrid` with game days marked, a pressed day's games below as `GameRow`s) uses the same season and team state and the same filter sheet, and both views start the team filter on the member's my team (D-111). The list shows one season's games: the current season (`useCurrentSeason`, waited for so the list never shows every season first), or for owners the season picked in a chip row of every live season (`useSeasons`, `seasonChipText`), as on the team roster; a league with no current season lists every season. A past season with no games says "No games this season". It waits for the games and the league's zone. `scheduleSections` puts games in progress or suspended under "Live now" at the top and the rest by their local date (earliest first, games with no time last under "Unscheduled"); a team chip filters them (`filterGamesByTeam`; tap the team again for every game). On first show the list scrolls once to the first section dated today or later (`firstUpcomingSectionIndex`), unless a game is live (D-40). Each row shows both team badges, a status chip, the time and the venue. If this device can't use the league's zone (`isUsableTimeZone`), every game is still listed, without times, under "All games" with a banner that says why, so live games stay reachable. Switching season re-scrolls to that season's first upcoming section (`GamesList` is keyed by season). A failed load shows fixed text with Try again, never the raw error; so do the Rosters tab and the new-game team picker (`friendlyLoadError`).

**Scheduling a game.**
1. An owner presses "+", then "Schedule a game", which opens `/games/schedule-game` (a scorer's "+" offers only the ad-hoc game).
2. The form (`ScheduleGameScreen`) offers the live seasons that are not archived (the current one is preselected), the home and away teams (any team, name-only ones marked; "New name-only team" under each picker adds one and picks it, `useCreateNameOnlyTeam` in `team-api.ts`), the date on a month grid (`MonthGrid`; a new game opens on today in the league's zone), the time as hour, minute and AM/PM chips (stored as 24-hour `HH:MM`; D-37, D-110) and a text field for the venue (up to 80 characters, optional). It says which zone the time is in; an edit also has "Clear date and time".
3. "Schedule game" runs `validateScheduleInput`; problems show under their fields and clear as they are fixed. Then `useScheduleGame` checks again, converts the time with `toUtcIso`, and inserts a `scheduled` game with the form's client id and no ruleset snapshot (the database takes one, and `archived_season_guard` refuses an archived season). With the current season left selected, the hook re-reads it with `requireSeasonScope` first.
4. On success the modal closes; a refusal shows `scheduleErrorMessage`'s text and the form stays open.

**Editing and status moves.** On a game's page, owners of the game's league see the actions `allowedStatusActions` offers for its status (D-39): Edit schedule, Postpone, Cancel game, Forfeit, Restore, Reschedule and Reopen game. Edit opens `/game/<id>/schedule`, the same form prefilled in the league's zone; before the game is under way it also changes the teams, scoring team and season (refused with plain text while the game has lineups: `games_team_change_guard`), afterwards only the time and venue; "Clear date and time" keeps the game unscheduled. Reschedule opens it with `?reschedule=1` and saves the new time and `scheduled` in one update. Postpone, restore and reopen ask with `confirmAction` (a reopen also takes back the game's `game_end` in the database, so Undo and End game work as before), cancel with `confirmDestructive`; Forfeit first asks "Who wins by forfeit?" and then confirms, and the winner goes in the same update as the status. Each write is filtered on the status the screen showed, so a game changed elsewhere matches no row and the app says so. The database (`games_update_guard`) decides in the end.

### Team Home and league search (data flow)

**Team Home.** `buildTeamHome` (`src/lib/home.ts`) is pure: it takes the league's games and game totals (`useGames`, `useGameTotals`), the standings (`useStandings`), the season's batting and pitching lines (`useSeasonBatting`, `useSeasonPitching`), `now` and the league's zone, and returns one team's record, live game, next game, upcoming games, recent results and leaders. Days are the league's local days, as in `groupHomeGames`; with no usable zone a pending game counts only while it has not passed. A game in progress (or, failing that, suspended) is `live` and replaces `next`. With no current season the screen gives it no games, so My team reads "No games played yet" instead of listing other seasons' results.

**Home screen.** `(tabs)/home/index.tsx` calls `useGames` and `useGameTotals` as before and, only for a user with a team in the active league, `useStandings`, `useSeasonBatting` and `useSeasonPitching` (given no season otherwise, so they stay idle); pull-to-refresh refetches all five. The user's team is their default team: `resolveMyTeamId(myTeamId, useTeams().data)` (D-98, D-100), with no per-device pick (D-104). `TeamHomeSection` (`src/components/TeamHomeSection.tsx`) draws the team half and owns `HomeRow`. A load error in the shared queries shows once: in the league sections when they are on screen (owners, or no team), otherwise in the team section; an error in the three team queries reads "Couldn't load your team's numbers." A user with no team and no staff role sees the Phase 5 and 6 Home unchanged. The team's badge colours come from any game the team plays in; with none it shows the default badge.

**Search.** `useSearchPlayers` (`stats-api.ts`, key `['players', leagueId, 'search', currentSeasonId]`; not the roster directory's `useLeaguePlayers` in `roster-api.ts`) pages the league's players and the current season's roster entries (1000 rows a page) and joins them into `LeaguePlayer` (team, jersey, position, active; a player with no entry has no team and is not active). `searchLeague` (`player-search.ts`) filters that cached list and the teams in the app (D-73).

**Search on Stats.** The Stats screen starts with a "Search players and teams" field (`SearchField` in `src/components/LeagueSearch.tsx`; the "search" return key dismisses the keyboard). The query lives in the screen, with no debounce (the search is local); at 2 or more characters `SearchResults` replaces Standings and Leaders, and clearing the field brings them back. A player result shows the name, team badge and name (or "No team this season"), `#jersey`, position and an "Inactive" tag, and opens `/stats/player/[id]`; a team result opens `/stats/team/[id]`. Results are buttons with full-text labels. While the players load it reads "Loading players…", a failed load shows the mapped fallback ("Couldn't load the players.") with Try again, and no matches reads "No players or teams match". A league switch (a change of `activeLeague.id`) clears the query. Viewers search like anyone else.

### A role-gated screen in "View only"

Take a viewer opening a game:

1. The games list shows the game; there is no "+" button, because `canManageLeague` is false.
2. The overview loads the game state and the game's teams (`useGameTeams`, which includes the league id).
3. `usePermissions().canScoreGame(teams)` is false, so the overview shows the "View only" badge and hides Score at-bat, Substitutions and End game. Box score is still available.
4. If the viewer opens `/game/<id>/pitch` directly (a deep link), `ScoringGuard` shows "You can't score this game" with a way back, never the controls.
5. If they somehow sent a scoring call anyway, the database would refuse it. Treat both P0002 ("not found", because RLS hides the row) and 42501 ("permission denied") as failure.

The same pattern is used elsewhere: Rosters hides "+" and add-player controls, `new-team`, `new-player`, `add-to-roster` and the new-game flow show a `NoAccess` notice, roster rows open the edit sheet only for those `canEditRosterEntry` allows, a player's page shows "Edit player" only when `canEditPlayer` allows (the "View only" badge otherwise), and the Settings screens list Members and Invites to every member (Invites only while the caller can issue at least one role). League settings, Seasons and Rules are listed for every member and open read-only below an owner; Rules also shows the "View only" badge. On a team, "Edit" and "Edit staff" show only to owners (`canManageTeam`, true for an owner or super admin on every team of the league; there are no team managers); everyone else gets "Coaching staff", a read-only list with the "View only" badge, and the edit screen opened by a deep link shows a `NoAccess` notice.

## Platform notes

- **Native session storage.** `expo-secure-store` (the iOS Keychain or Android Keystore) can hold only about 2 KB per value, which is too small for a Supabase session. `LargeSecureStore` in `supabase.ts` therefore encrypts the session with a fresh random AES-256 key, keeps only that key in SecureStore, and keeps the encrypted session in AsyncStorage. The PKCE code verifier lives in the same storage.
- **Session refresh only in the foreground.** On native, an `AppState` listener starts the session's auto-refresh when the app is active and stops it in the background.
- **Web is statically rendered** (`"web": { "output": "static" }` in `app.json`), which means each page is first rendered ahead of time in Node, where there is no `window`. So on web the Supabase client uses supabase-js's own SSR-safe default storage, AsyncStorage is only touched from effects, the AppState wiring is skipped, and `use-color-scheme.web.ts` reports light until the page has hydrated.
- **Links.** The app scheme is `baseballscoringapp` (`app.json`), so reset links on a device look like `baseballscoringapp://reset-password`. In Expo Go they look like `exp://<host>:8081/--/reset-password`, and on web `http://localhost:8081/reset-password`. supabase-js never reads URLs itself (`detectSessionInUrl: false`); the app handles every link through one code path.
- **React Compiler is on** (`experiments.reactCompiler`), so components are memoised automatically.
- **Typed routes are on** (`experiments.typedRoutes`), so `router.push` targets are type-checked. A few places cast to `Href` on purpose, for example `/games`, which the generated types list as `/games/index`. The generated `.expo/types/router.d.ts` is not committed; `expo start` rewrites it, so a new route type-checks once the dev server has run.
- **Tests.** Jest uses the `jest-expo` preset; `jest.setup.js` swaps AsyncStorage for its in-memory mock. See the [Testing](testing.md) page.

## Sources

- `src/app/_layout.tsx`, `src/app/index.tsx`, `src/app/(tabs)/_layout.tsx` and the stack layouts under `src/app/`
- `src/app/(auth)/*.tsx`, `src/app/reset-password.tsx`, `src/app/onboarding/*.tsx`, `src/app/league/*.tsx`
- `src/app/(tabs)/games/index.tsx`, `src/app/(tabs)/rosters/*`, `src/app/(tabs)/settings/*`, `src/app/(tabs)/stats/*`
- `src/app/new-game/*.tsx`, `src/app/game/[id]/*.tsx`
- `src/lib/supabase.ts`, `src/lib/auth.tsx`, `src/lib/auth-redirect.ts`, `src/lib/recovery-links.ts`, `src/lib/route-gate.ts`
- `src/lib/query-client.tsx`, `src/lib/league-context.tsx`, `src/lib/memberships.ts`, `src/lib/permissions.ts`, `src/lib/league-nav.ts`, `src/lib/season.ts`
- `src/lib/lineup.ts`, `src/lib/lineup-candidates.ts`, `src/components/lineup-editor.tsx`, `src/components/ScheduledGameLineups.tsx`, `src/app/game/[id]/lineup.tsx`
- `src/lib/schedule.ts`, `src/lib/schedule-api.ts`, `src/components/ScheduleGameScreen.tsx`, `src/components/GameScheduleActions.tsx`, `src/app/(tabs)/games/schedule-game.tsx`, `src/app/game/[id]/schedule.tsx`
- `src/lib/game-api.ts`, `src/lib/games-api.ts`, `src/lib/roster-api.ts`, `src/lib/league-api.ts`, `src/lib/game-state.ts`, `src/lib/pitch-rules.ts`, `src/components/PitchCountBanner.tsx`, `src/components/EndGameBanner.tsx`, `src/lib/advances.ts`, `src/lib/runner-events.ts`, `src/lib/substitution.ts`, `src/lib/box-score.ts`, `src/lib/scoring-errors.ts`, `src/lib/friendly-error.ts`
- `src/app/game/[id]/pitch.tsx`, `src/app/game/[id]/runners.tsx`, `src/app/game/[id]/in-play.tsx`, `src/app/game/[id]/substitutions.tsx`, `src/components/BoxScoreTables.tsx`
- `src/components/ui.tsx`, `src/components/role-ui.tsx`, `src/components/TeamBadge.tsx`, `src/components/league/*.tsx`
- `src/lib/team.ts`, `src/lib/team-api.ts`, `src/lib/roster.ts`
- `src/hooks/use-reset-tabs-on-league-switch.ts`, `src/hooks/use-color-scheme.web.ts`
- `workers/keep-alive/*`, `.github/workflows/backup.yml`, `wrangler.jsonc`
- `src/constants/theme.ts`, `app.json`, `tsconfig.json`, `jest.setup.js`, `supabase/config.toml`
- `supabase/migrations/20261016000100_scoring_rpcs.sql`, `supabase/migrations/20261023000200_role_based_access.sql`, `supabase/migrations/20261023000300_league_membership_rpcs.sql`
