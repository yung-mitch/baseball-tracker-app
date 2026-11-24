# Storyboards and screen map

Last verified: 2026-11-24 against e89ba61

Real screens, in the order a person meets them, from the demo league (Metro Youth Baseball 12U: 8 teams, two seasons, scored through the real database functions). Every image is a 390 by 844 phone viewport of the web build in the light theme, captured with the demo logins. Reload the data any time with `npm run seed:demo`.

## The screen map

How the screens relate. The five bottom tabs are the spine; everything else opens from them.

```mermaid
flowchart TD
  subgraph Auth["Signed out"]
    SI["Sign in"] --- SU["Sign up"]
    JN["Join with code or link"]
  end
  subgraph Tabs["Bottom tabs"]
    H["Home"]
    G["Games: list or calendar"]
    R["Rosters"]
    S["Stats"]
    ST["Settings"]
  end
  SI --> H
  JN --> H
  H --> GO["Game overview"]
  G --> GO
  G --> SG["Schedule a game"]
  G --> NG["New game: teams, lineups"]
  GO -->|"scheduled"| LE["Lineup editor"]
  GO -->|"in progress, scorer"| P["Score pitch"]
  GO --> BX["Box score"]
  GO --> SB["Substitution"]
  P --> IP["Ball in play"]
  P --> RE["Runner event"]
  IP --> P
  RE --> P
  GO -->|"final"| FR["Final: play by play"]
  R --> T["Team"]
  R --> PL["Player directory"]
  T --> DL["Default lineup"]
  T --> CV["Convert name-only team"]
  S --> TS["Team stats"]
  S --> PS["Player stats"]
  S --> PA["Pitcher availability"]
  PS --> PG["A player's game: at-bats, charts"]
  TS --> PG
  ST --> RU["Rules"]
  ST --> SE["Seasons"]
  ST --> ME["Members"]
  ST --> IN["Invites"]
  ST --> LS["League settings"]
```

## Journey 1: Dana sets up a season (owner)

*Goal: from nothing to a published schedule, with the pitch rules the league plays by.*

| 1. Make the rules | 2. Start a season | 3. Add people | 4. Put a game on the calendar |
|---|---|---|---|
| ![Rules](images/16-rules.png) | ![Seasons](images/17-seasons.png) | ![Invites](images/19-invites.png) | ![Schedule a game](images/20-schedule-game.png) |
| Six innings, mercy rule, 85 pitches a day, and the rest ladder (66 pitches needs 4 days). | One current season at a time; last year's is archived and read-only. | Invite a scorer with a code, link or QR code (email invites are on in production). | Away team, "@", home team, date, time. |

| 5. See the season | 6. Rain happens | 7. Set the roster |
|---|---|---|
| ![Calendar](images/12-games-calendar.png) | ![Scheduled game actions](images/21-game-scheduled.png) | ![Team](images/14-team.png) |
| A dot on every game day. | Postpone, edit, cancel or forfeit. A postponed game offers only Reschedule and Cancel. | Roster, coaching staff and a default lineup in one place. |

**Emotional arc:** from "I have a spreadsheet and a group text" to "everyone has the same schedule, and the rules are set once."

## Journey 2: Sam scores a game (scorer)

*Goal: record a game from the stands, never fall behind, fix a mistake in one tap.*

| 1. Open the game | 2. Score a pitch | 3. The ball is hit | 4. Fix the runners |
|---|---|---|---|
| ![Game overview](images/30-game-live.png) | ![Score pitch](images/31-score-pitch.png) | ![Ball in play](images/32-ball-in-play.png) | ![Runner event](images/33-runner-event.png) |
| Scoreboard, who is up, on deck, pitcher at "66 of 85", last plays. Big green **Score at-bat**. | Count, outs and runners on top; pitch location optional; one big button per outcome. **Undo** is always there. | Tap where it landed, pick ball type and result; runners are suggested. | Steals, wild pitches, pickoffs and balks between pitches. |

| 5. Change the pitcher | 6. Check the book | 7. Game over |
|---|---|---|
| ![Substitution](images/34-substitution.png) | ![Box score](images/35-live-box-score.png) | ![Final](images/42-game-final.png) |
| The database refuses a pitcher who is over the limit or still resting, unless an owner records a reason. | Batting and pitching lines, live. | The app suggests the end at regulation or mercy; the scorer ends it. Stats and standings are already done. |

**Key moment:** step 5. The rule a volunteer would forget is the one the system will not let them break.

## Journey 3: Priya follows the team (viewer)

*Goal: know the score and how her daughter is doing, without asking anyone.*

| 1. Open the app | 2. Watch live | 3. Check the table | 4. Find her player |
|---|---|---|---|
| ![Viewer home](images/52-viewer-home.png) | ![Viewer live game](images/53-viewer-live-game.png) | ![Stats](images/40-stats.png) | ![Batter page](images/45-batter-page.png) |
| Home starts with her team: record, rank, next game. | The same live game the scorer sees, marked **View only**. | Standings, leaders and a private watchlist. | Season and career lines, game log. |

| 5. Look inside a game | 6. Look at every pitch |
|---|---|
| ![A player's game](images/46-player-game.png) | ![Pitcher page](images/44-pitcher-page.png) |
| Each at-bat opens to show its pitches in order, where the ball landed, and "count was 0-2". | Every pitch a pitcher has thrown, filtered by strikes, balls and balls in play. |

## Journey 4: Ray decides who can pitch (coach)

*Goal: on Thursday evening, pick a legal starter and build the lineup.*

| 1. Who is rested? | 2. Study the team | 3. Study the pitcher | 4. One-tap lineup |
|---|---|---|---|
| ![Pitcher availability](images/43-pitcher-availability.png) | ![Team stats](images/41-team-stats.png) | ![Pitcher page](images/44-pitcher-page.png) | ![Lineup editor](images/22-lineup-editor.png) |
| Available today, last outing, pitches thrown; star the ones to track. | Team batting and pitching totals. | Strike-zone map of every pitch. | "Use default lineup", then adjust. |

## Journey 5: Joining a league (everyone)

| 1. Sign in or create an account | 2. Create an account | 3. Choose your team |
|---|---|---|
| ![Sign in](images/01-sign-in.png) | ![Sign up](images/02-sign-up.png) | ![Scorer settings](images/51-scorer-settings.png) |
| Email and password, plus Google and GitHub on the web. | A join link kept through sign-up lands you in the league with the invited role. | "My team" makes Home and new games start from your team. |

## One role, three views of the same game

The same live game as seen by each role, to show that permissions change the **controls**, not the data.

| Owner | Scorer | Viewer |
|---|---|---|
| ![Owner](images/30-game-live.png) | see Sam's journey | ![Viewer](images/53-viewer-live-game.png) |
| Score at-bat, Box, Subs | Score at-bat, Box, Subs | Same scoreboard and plays; a "View only" badge, no scoring buttons |

## Presenting these

- **Start with the problem** (a paper scorebook nobody else can read) and show Journey 2 first; it is the most distinctive.
- **Use journey 2 step 5** to explain "the database is the authority".
- **Close on the screen map** to show how a small set of screens covers five jobs.
- To retake the screenshots: `npm run seed:demo`, then `npx expo start --web`, sign in with the demo logins in a 390 pixel wide window.

## Sources

- `src/app/`: one file per route
- `docs/handbook/architecture.md`: how routing and the main flows work
- `images/`: the screenshots used above
