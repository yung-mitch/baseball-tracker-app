# Persona briefs

Last verified: 2026-11-24 against e89ba61

MLLB has three league roles (owner, scorer, viewer), plus the platform operator and anyone with no role. This page gives each a face: who they are, what they are trying to get done, what frustrates them today, and which screens they live in.

> **These personas are composites, not research findings.** They are written from the product spec and the real rules of youth leagues (the 12U demo league's 85-pitch limit and rest ladder are typical). Their names and details are invented. If you present them, call them "design personas".

**Demo logins** (local demo league only, password `devtest123`): `demo-owner@example.test` (Dana), `demo-scorer@example.test` (Sam), `demo-viewer@example.test` (Priya and Ray). Load the data with `npm run seed:demo`. See [Testing](../handbook/testing.md#demo-data).

| Persona | League role | Core job | Home screens |
|---|---|---|---|
| [Dana, the commissioner](#dana-the-commissioner) | Owner | Run the league: schedule, rules, rosters, people | Settings, Games, Rosters |
| [Sam, the scorekeeper parent](#sam-the-scorekeeper-parent) | Scorer | Score a game from the stands, pitch by pitch | Games, Score at-bat, Ball in play |
| [Priya, the parent](#priya-the-parent) | Viewer | Follow the team and her kid's stats | Home, Game, Stats |
| [Ray, the coach](#ray-the-coach) | Viewer (or scorer) | Decide who can pitch, plan the lineup | Pitcher availability, Team, Stats |
| [The platform operator](#the-platform-operator) | Super admin | Keep the service healthy | Database only |

---

## Dana, the commissioner

**Role: Owner (the league's original owner).** Volunteer who runs an 8-team 12U league on top of a day job.

| | |
|---|---|
| **Goals** | Publish a schedule that survives rainouts. Keep rules (innings, mercy rule, pitch limits) consistent across every team. Know that no child is over-pitched. Add a team, a player or a volunteer in a minute, not an evening. |
| **Frustrations today** | A spreadsheet schedule that gets emailed as a screenshot. Pitch counts collected by text message after the game. Standings rebuilt by hand every Sunday. Parents asking "who pitched Thursday?" |
| **How she uses MLLB** | Creates the league and sets its rules once (6 innings, mercy rule, 85 pitches, rest ladder). Schedules the season, postpones games for rain, rosters teams, invites scorers. Overrides a pitcher's rest, with a reason, when a team is short-handed. |
| **What she needs to trust** | Her changes reach every game that has not started, but never rewrite a game already played. Nobody else can change the schedule or rules. |
| **Success looks like** | Saturday morning she opens Home, sees four games, one postponed, and spends zero time on stats. |

**Key screens:** [Settings](images/15-settings.png), [Rules](images/16-rules.png), [Seasons](images/17-seasons.png), [Members](images/18-members.png), [Invites](images/19-invites.png), [Schedule a game](images/20-schedule-game.png), [Rosters](images/13-rosters.png).

**Decisions shaped by Dana:** owners alone edit the schedule and rules (D-86); the game freezes its rules at first pitch; the original owner can never be demoted or removed.

---

## Sam, the scorekeeper parent

**Role: Scorer.** A parent who volunteers to keep the book for the home team. Standing in the stands on a phone, one hand on a coffee, with the sun on the screen.

| | |
|---|---|
| **Goals** | Record every pitch and play without falling behind. Fix a mistake instantly. Start a game against a team with no roster on file. |
| **Frustrations today** | A paper scorebook is hard to read, impossible to share and easy to lose. Mid-inning corrections mean erasing. Nobody can check the score from home. |
| **How he uses MLLB** | Opens the game, taps Ball or Strike for each pitch, optionally dropping the pitch in the strike zone. On a hit he taps where the ball landed, picks the result and confirms the runners the app suggests. Undo takes back the last pitch, play or substitution. |
| **What he needs to trust** | The app suggests runner movement but he can correct it. The server refuses impossible plays, so a fat-fingered tap cannot corrupt the game. The score is visible to everyone as it happens. |
| **Success looks like** | The game ends, he taps End game, and the box score, stats and standings are already done. |

**Key screens:** [Game overview](images/30-game-live.png), [Score pitch](images/31-score-pitch.png), [Ball in play](images/32-ball-in-play.png), [Runner event](images/33-runner-event.png), [Substitution](images/34-substitution.png), [Lineup editor](images/22-lineup-editor.png).

**Decisions shaped by Sam:** name-only opponent teams scored with placeholder batters (D-88 to D-95), optional pitch location, undo as a marker rather than a delete, and a server that decides the count, outs and score so the phone only displays them.

---

## Priya, the parent

**Role: Viewer, with a "my team" chosen.** Her daughter pitches and plays shortstop. She is at work during the Tuesday game.

| | |
|---|---|
| **Goals** | See the live score from her desk. See how her daughter is doing this season. Know when and where the next game is. |
| **Frustrations today** | Finding out the score after the fact. A season of stats she cannot see. Not knowing a game moved. |
| **How she uses MLLB** | Opens the app, which starts on Home with her team's record, rank and next game. Opens a live game for the line score and last plays. Browses the standings, leaders and her daughter's page, including each at-bat. Stars pitchers to follow. |
| **What she needs to trust** | She can look at everything in her league and change nothing: the "View only" badge says so rather than hiding the reason. |
| **Success looks like** | She learns the Comets are down by two in the 4th, before she gets the text from another parent. |

**Key screens:** [Home](images/52-viewer-home.png), [Live game (view only)](images/53-viewer-live-game.png), [Stats](images/40-stats.png), [Player page](images/45-batter-page.png), [A player's game and at-bats](images/46-player-game.png).

**Decisions shaped by Priya:** "my team" as the first thing Home shows (D-72, D-98); read-only access that is enforced in the database, not just hidden in the app; a watchlist that is private to each person (D-142).

---

## Ray, the coach

**Role: Viewer (or scorer).** Coaches the Lynx. His main question each week is who can pitch.

| | |
|---|---|
| **Goals** | Know which pitchers are rested before game day. Build a lineup quickly. Understand where an opposing hitter hits the ball and how his own pitchers work the zone. |
| **Frustrations today** | Counting pitches from three different parents' notes. Re-typing the same batting order every week. |
| **How he uses MLLB** | Opens Pitcher availability to see who is rested, who last threw and how many pitches. Stars the pitchers he is tracking on his watchlist. Saves a default lineup so a new game starts from it in one tap. Studies pitch charts and at-bat insights ("count was 0-2"). |
| **What he needs to trust** | The eligibility board uses the same rest ladder the scorer is held to, so it never promises a pitcher who will be refused at the mound. |
| **Success looks like** | Thursday evening he sees three eligible pitchers, picks one, and the lineup is a single tap. |

**Key screens:** [Pitcher availability](images/43-pitcher-availability.png), [Team page](images/41-team-stats.png), [Pitcher page with pitch chart](images/44-pitcher-page.png), [At-bat insights](images/46-player-game.png).

**Decisions shaped by Ray:** pitch-count and rest rules enforced from the game's frozen rules (D-50, D-51); the eligibility board (D-63); default lineups (D-112); pitch location and at-bat charts (D-148, D-154).

---

## The platform operator

**Role: Super admin.** Runs the hosted service. Can act as an owner in every league, but never becomes the original owner and cannot impersonate anyone. The flag can only be set directly in the database, so no screen offers it. This persona has no screens of its own; it is the reason the [Production runbook](../handbook/production.md) exists.

## Anyone with no role

An **outsider** sees nothing of a league. This is as important as any feature: the database checks league membership on every read and write, so a person in one league cannot see another's schedule, rosters or stats. The `06_permission_matrix_test.sql` pgTAP test checks each persona in the table against every capability ([Permissions](../handbook/permissions.md)).

## Persona-to-capability summary

| Capability | Dana (owner) | Sam (scorer) | Priya / Ray (viewer) |
|---|---|---|---|
| Read schedule, rosters, standings, stats | ✔ | ✔ | ✔ |
| Score a game, set either lineup | ✔ | ✔ | ✖ |
| Schedule, postpone, cancel, forfeit | ✔ | ✖ | ✖ |
| Edit rules, seasons, teams, rosters | ✔ | ✖ | ✖ |
| Override a pitcher's rest | ✔ | ✖ | ✖ |
| Grant roles | ✔ | ✖ | ✖ |
| Invite at own level or below | ✔ | ✔ | ✔ |
| Keep a private watchlist, pick my team | ✔ | ✔ | ✔ |

## Sources

- `docs/handbook/overview.md`: personas and glossary
- `docs/handbook/permissions.md`: the full capability matrix
- `docs/superpowers/specs/2026-11-04-simple-leagues-design.md`: "People and roles"
- `supabase/seeds/demo.sql`: the demo league and logins
