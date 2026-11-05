# Overview and glossary

Last verified: 2026-11-04 against 556bd42

This page explains what MLLB is, who it is for, what is built today, and what the words used in the app and the code mean. It is the place to start if you are new to the project.

## What MLLB is

MLLB ("Major Little League Baseball") is a phone app for running a youth baseball league and scoring its games. It runs on iOS, Android and the web, built with Expo (React Native) and backed by Supabase (a hosted Postgres database with sign-in built in).

Most volunteer leagues still keep score in a paper scorebook: one book per team, filled in by a parent in the stands, pitch by pitch. The books are hard to read, easy to lose, and nobody else in the league can see them. Season stats, standings and pitch-count rules (how many pitches a young pitcher may throw, and how many days of rest they need afterwards) all have to be worked out by hand from those books.

MLLB replaces the paper scorebook for the **whole league**, not just one team. The scorer records every pitch and every play on a phone. The league's teams, players, schedule and rules live in one shared place. Everyone in the league sees the same data, and each person can only change what their role allows.

## Who uses it

There are five personas (simple leagues, v2: D-86). The [Permissions](permissions.md) page has the full rules and says where each one is enforced.

| Persona | In one line |
|---|---|
| Super admin | Runs the platform; can do everything in every league, like an owner, but is never the original owner. Set only directly in the database. |
| Owner | Runs a league: settings, rules, seasons, schedule, teams, rosters, members, invites and scoring. The person who creates a league is its **original owner**, who can never be demoted, removed or leave. |
| Scorer | Scores any game of the league (including ad-hoc games against a typed opponent) and sets either team's lineup. Names a name-only side's batters. Cannot change the schedule, settings, teams or rosters. |
| Viewer | Reads everything in the league and changes nothing. The game overview shows a "View only" badge; other screens hide the controls they cannot use or show a "no access" notice. |
| Outsider | Anyone with no role in the league (an owner of another league included). Sees nothing of it. |

A person has at most one role per league, and can belong to several leagues with a different role in each. Roles are per league; there is nothing above a league and no team roles (the v1 organizations and team roles were dropped, D-86). A member may also pick a **my team** in each league.

## What exists today

The work is delivered in phases. The scoring core came first, then Phases 1 and 2, which are merged to `master`.

**Scoring core (built before Phase 1)**
- Create teams and players, and put players on a team's roster.
- Set up a game: pick home and away teams, build both batting orders, and start it.
- Score pitch by pitch, with an optional pitch location on a strike-zone grid.
- Record a ball in play: where it landed, the result, and what each runner did.
- Undo the last thing recorded (a pitch, a whole at-bat, or a substitution).
- Substitutions: pinch hitter, pinch runner, defensive change, pitching change, courtesy runner.
- A box score and per-game batting, pitching and fielding stats (as database views).

**Phase 1: tenancy and roles (database)**
- Leagues own everything: teams, players, seasons, rulesets and games.
- League memberships with roles (v1 also had team memberships, since dropped), invite codes, and row-level security so the database itself enforces who can read and write what.

**Phase 2: accounts and league context (app)**
- Sign-up, sign-in, and password reset by email.
- Onboarding for a new user: create a league, or join with an invite code.
- An "active league" you work in, remembered per user, with a league switcher in the header of Home, Games and Stats.
- Settings: your display name, "My team", Members and roles, Invites (at your own level or below), the league settings, Rules and Seasons (owners), and "Create a league" for another league of your own.
- Every screen is gated by role: controls you cannot use are hidden, screens you may not use show a "no access" notice, and the game overview shows a "View only" badge when you can look but not score.

**Not built yet** (from the platform spec and the build handoff)
- **Phase 3, league operations** (in progress on `feat/league-ops`): the League settings, Seasons and Rules screens, team details and coaching staff, and league-level players with per-season rosters (the player directory, player pages, "Add existing player" and the roster edit sheet), transfers between teams, and the league schedule (scheduling and editing games, postponing, cancelling, forfeiting, restoring and reopening them) are built. Still to come: lineups for a scheduled game and starting it from the schedule.
- **Phase 4, scoring depth:** baserunning events between pitches (stolen bases, wild pitches and so on), sac-fly detection, pitch-count and rest-day enforcement, the end-of-game suggestion for regulation innings and the mercy rule (the scorer still ends the game), and forfeiting a game that has started.
- **Phase 5, stats and viewers:** season and career stats, standings, leaderboards, a pitcher eligibility board, a live game view, and a Home tab. The Stats tab is a placeholder today.
- **Phase 6, polish and CI:** back buttons that always return to the previous screen, the in-play field moved lower, web layout fixes, automated CI and a README rewrite.
- **Phase 7, personal Home and search:** Home built around your team, and player search on Stats.
- **Phase 8, organizations (v1, dropped):** an organization above leagues was built on `feat/organizations` and then removed by the simple leagues trim (D-86), so it is not on this branch. The v1 code lives on `v1/full-organizations`.

**Simple leagues (v2, branch `v2/simple-leagues`)**
- Three league roles (owner, scorer, viewer) and a permanent original owner; invites at the same level or below (D-86, D-87).
- Name-only teams: a scorer types an opponent's name, scores against placeholder batters and can name them later (the light roster); ad-hoc games for scorers (D-88 to D-95).
- Placeholder-aware stats: player views leave placeholders out, team views keep them (D-96).
- "My team": each member's default team, used by Home and the new-game flow (D-98, D-100).
- Left out on purpose: organizations, team roles, transfers, billing, a scorer team (D-86, D-91).

## Glossary

Terms are in alphabetical order. Where a term is also a database table, column or code name, that name is given in `code` style.

**Active league.** The league the app is currently working in. Every list (games, teams, players, members) shows only that league's data. It is remembered per user on the device and changed in Settings. See [Architecture](architecture.md).

**Ad-hoc game.** A game started on the spot rather than from the schedule: on the Games tab, "+" then "Start an ad-hoc game" picks two teams, builds both lineups and starts scoring at once (the new-game flow). Scorers and owners. Either side may be a typed **name-only team**. Compare **Schedule**.

**Advance on error (`advance_on_error`).** A baserunning event: a runner takes one or more bases between pitches because a fielder misplays the ball, for example a wild pickoff throw. Its runner rows have the reason `error`, and a run that scores on it is unearned.

**Advance reason (`advance_reason`).** Why a runner moved on a play: `hit`, `error`, `fielders_choice`, `forced` or `tag_up`, among others; on a baserunning event, the kind (`steal`, `caught_stealing`, `wild_pitch`, `passed_ball`, `pickoff`, `balk`, `defensive_indifference`, or `error` for an advance on error). Every runner row sent to the server carries one.

**At-bat.** In everyday speech, a batter's turn at the plate. In the app, "Score at-bat" and "Confirm at-bat" mean one plate appearance. (Official statistics count "at-bats", AB, more narrowly: walks and hit-by-pitch are not at-bats.)

**Balk.** A baserunning event: an illegal motion by the pitcher with runners on base. Every runner moves up exactly one base. Counted for the pitcher as `bk`.

**Balls and strikes.** The pitch outcomes the umpire calls. Four balls is a walk; three strikes is a strikeout. A foul counts as a strike only until the batter has two strikes. The app records `ball`, `called_strike`, `swinging_strike`, `foul` and `foul_tip` from buttons. A foul tip counts as a strike, even the third.

**Ball in play.** A pitch the batter hits into fair territory (or that otherwise ends the at-bat with a play). The scorer marks where it landed, picks the result and confirms what each runner did, on the "Ball in play" screen. Sent with the `record_ball_in_play` function.

**Baserunning event.** Something the runners do between pitches, not because of the batter: a stolen base, caught stealing, wild pitch, passed ball, pickoff, balk, defensive indifference or advance on error. Each is one event of one kind (a mixed play is two events, D-48), sent with `record_runner_event` and undone like any other event. If it makes the third out while a batter is up, his at-bat ends as **inning ended**.

**Batted ball type.** How the ball left the bat: ground, line, fly, pop-up or bunt. Stored as `batted_ball_type` (and as `trajectory` on the hit location).

**Batting order (lineup).** The fixed order in which a team's players bat. The app needs at least nine slots and has no maximum. A slot is kept by a player until a substitution replaces them. See also **Lineup slot**.

**Box score.** The summary table of a game: for each player, at-bats, hits, runs batted in, walks and strikeouts; for each pitcher, innings pitched, hits, runs, earned runs, walks, strikeouts and pitches. Stolen bases, times caught stealing, wild pitches and balks show as short notes under each team's tables ("SB: Ruiz 2, Kim"). Built from the `v_batting_stats` and `v_pitching_stats` views.

**Cancelled (game).** A game that will not be played (status `cancelled`). Owners cancel a scheduled or postponed game from its page; it stays on the schedule, marked Cancelled, and can come back only when staff choose **Restore**. A cancelled game cannot be started or scored.

**Caught stealing (CS).** A baserunning event: a runner trying to steal is put out. Exactly one runner, out. Counted for the runner as `cs`.

**Continuous batting order.** A youth-baseball rule where every player present bats, in a fixed order, whether or not they are in the field, instead of only nine. A league turns it on in Settings > Rules (`continuous_batting_order` on the ruleset). The app's lineups already allow more than nine batters; the setting itself is stored but not used yet (Phase 4).

**Count.** The balls and strikes on the current batter, for example "2-1". The app also shows fouls. The server works the count out; the app only displays it.

**Courtesy runner.** A substitute who runs for a player (often the pitcher or catcher) without removing that player from the game. A youth-baseball rule a league may allow (`courtesy_runner_allowed` on the ruleset), set by owners in Settings > Rules. The Substitutions screen offers courtesy runners whatever the setting; checking it is Phase 4.

**Current season.** The one season of a league marked `is_current`. New games and new roster entries go into it. A league with no current season cannot start games.

**Defensive indifference.** A baserunning event: a runner takes a base because the defence lets him, without a throw. Not a stolen base.

**DH and EH.** Designated hitter (bats for a player who only fields, usually the pitcher) and extra hitter (an extra batter who does not field; youth leagues often allow several). Both are fielding positions in a lineup slot. Only one DH is allowed per lineup; EH may repeat.

**Earned run (ER).** A run the pitcher is held responsible for, as opposed to one that scored because of a fielding error. The pitching view uses a simplified rule: a run is unearned only if the play on which it scored was an error, a passed ball or an advance on error, if the runner's own advance was on a passed ball or an error, or if the play carried an error credit. A run on a wild pitch is earned. The view's own comments list where this differs from the official rule.

**Event spine (`game_events`).** The append-only log of everything that happens in a game, in order (`seq`): game start, plate-appearance start, pitch, ball in play, baserunning event, substitution, plate-appearance end, inning end, game end. Rows are never deleted, and the only thing ever changed on one is `undone_at`; every other scoring table hangs off an event. Undo marks events rather than deleting them.

**Fielding credit (`fielding_credits`).** Which fielder made a putout, an assist or an error on a play. Since `20261027000100` the database writes them when the scorer sends the fielders in order with a ball in play or a baserunning event (D-57); the app's screens for entering them come later in Phase 5.

**Fielding position.** Where a player plays: `P`, `C`, `1B`, `2B`, `3B`, `SS`, `LF`, `CF`, `RF`, plus `DH` and `EH`.

**Fielder's choice.** The batter reaches base because the fielders chose to put out another runner instead. The app suggests the runner on the lead forced base as the one put out.

**Force (forced runner).** A runner who must move up because the batter (or the runner behind) needs their base. The app uses forces to suggest runner movement. (Whether a run counts on a third out is decided by the type of play instead: if a groundout, flyout or fielder's choice makes the third out, no run counts.)

**Forfeit (forfeited game).** A game one team wins without it being played, for example because the other team could not field enough players (status `forfeited`). Owners forfeit a game and must pick the winner, the home or away team (`forfeit_winner_team_id`). A scheduled game is forfeited from its page; since Phase 4 the database also lets staff forfeit a game that is in progress, suspended or final, keeping the plays already scored (D-53). A forfeit is final: a forfeited game cannot be moved to any other status, though staff can still correct its date, time and venue.

**Free base.** The app's name for an intentional walk or a hit-by-pitch (HBP), sent with `record_free_base`. An ordinary walk happens on ball four through `record_pitch`.

**Game status (`games.status`).** Where a game stands: scheduled, in progress, final, suspended, postponed, cancelled or forfeited. It changes only along a fixed table of moves (see [Data model](data-model.md), "Game status transitions"); for example a cancelled game can only be restored, and a forfeited one cannot change at all.

**Half-inning (`half_innings`).** One team's turn at bat: the top (visitors bat) or bottom (home team bats) of an inning. It ends after three outs.

**Hit location (spray).** Where a ball in play landed, tapped on a field drawing and stored as `landing_x`/`landing_y` from 0 to 1 across and down the field drawing, with home plate at the bottom centre (`hit_locations`; see [Data model](data-model.md) for a convention gap to settle before spray charts). A spray chart is a map of many of these; spray charts are a later idea, not built.

**Inning ended (`inning_ended`).** The result of an at-bat cut short because the third out was made on the bases (a caught stealing or a pickoff) while the batter was up. It is not counted as a plate appearance, and the same batter leads off his team's next inning with a fresh count. Undo reopens the at-bat with its count.

**Innings pitched (IP).** Shown in baseball notation from outs recorded: 19 outs is "6.1" (six innings and one out), never 6.33.

**Invite code.** A short code that lets someone join a league with a role. Anyone may create invites at their own level or below (an owner issues owner, scorer or viewer; a scorer scorer or viewer; a viewer viewer), in Settings > Invites, with an expiry and a maximum number of uses, and the creator or an owner can revoke them. Redeemed with `redeem_invite`.

**League.** A group of teams playing each other. A league owns its teams, players, seasons, rulesets, games and members. There is nothing above it (v1 organizations were dropped, D-86).

**League staff.** v1 and code wording for owners (and the super admin): `canManageLeague` and the database helper `private.is_league_staff` both mean owner now. Some app text still says "league staff".

**Lineup slot (`lineup_slots`).** One row of a team's starting batting order in one game: batting order number, player and fielding position. A scorer or an owner sets either team's lineup. Every player must be active on the team's roster in the game's season and not in the other lineup. Lineups are locked once the game starts (a postponed game's can only be cleared); after that, changes are substitutions.

**Membership.** A person's role in a league (`league_memberships`: owner, scorer or viewer), with an optional **my team**. The app loads all of a user's memberships with the `my_memberships` function.

**Mercy rule.** A rule that ends a game early when one team leads by a set number of runs after a set inning. A ruleset can store it (`mercy_rule_enabled`, `mercy_run_differential`, `mercy_after_inning`; set in Settings > Rules, where the run difference is 1 to 99 and the inning must be within regulation). Since Phase 4 the database works out when it applies and suggests the end (`end_reason` `mercy` in the game state): with the home team ahead by the run difference once the top half of the set inning (or a later one) is over, or the away team ahead once the bottom half is over. Nothing ends a game automatically; the scorer ends it, or plays on (D-52).

**On deck, in the hole.** The batter after the current one, and the one after that. Shown on the game overview.

**Outs.** Zero to three per half-inning. The third out ends the half-inning; no run can score on a third out made by a force or by the batter.

**Passed ball.** A baserunning event: runners advance on a pitch the catcher should have held. A run that scores on it is unearned.

**Pickoff.** A baserunning event: the pitcher or catcher throws out a runner who is off his base, not while he is stealing. Exactly one runner, out.

**Pitch count and rest rules.** Limits on how many pitches a pitcher may throw in one outing (`max_pitches_per_outing`) and how many days of rest a number of pitches requires (`pitch_count_rest_rules`, a ladder such as "66 or more pitches needs 4 days"). Stored on the ruleset (see **Rest-day tiers**) and summarised by the `v_pitcher_workload` view. Enforced since Phase 4 from each game's snapshot: the limit counts the pitcher's whole game and he finishes the batter he is facing (D-50); rest is full calendar days off on the league-local date, so in a league with pitch rules a pitcher who threw a pitch today can't pitch another game today. A league with no ladder and no limit, or a pitcher relieved before his first pitch, has no same-day rule (D-51). See **Rest override**.

**Pitching appearance (`pitching_appearances`).** One pitcher's stint on the mound in one game, from the event they entered to the event they left. A team has exactly one open appearance at a time: its current pitcher.

**Plate appearance (PA, `plate_appearances`).** One batter's complete turn at the plate, from the first pitch to its result (hit, out, walk, strikeout and so on). It is "open" until the result is recorded.

**Play (`plays`).** What happened on a ball in play (or a walk's forced advances): its type, how many outs it made, and the runner movements under it.

**Player directory.** Every player of the league in one list (Rosters > Players), searchable by name, with a filter for players **unrostered this season** (not active on any team in the current season). A returning player is put on a new season's roster from here ("Add existing player"), not typed in again.

**Postponed (game).** A scheduled game put off to a later date, for example for rain (status `postponed`). It stays on the schedule, marked Postponed, until owners **reschedule** it (pick a new date and time; it goes back to scheduled) or cancel it. A postponed game cannot be started or scored.

**RBI (runs batted in).** Runs that score because of the batter's plate appearance. The app works it out from the runner rows (none on an error or a double play, at most four).

**Redeem.** Using an invite code to join a league or team.

**Regulation game.** A game that has gone its full length (see **Regulation innings**), so it may end. Since Phase 4 the database suggests the end (`end_reason` `regulation` in the game state) when the home team leads in the bottom of the last regulation inning or a later one (it needn't bat once it leads after the top half, and a walk-off ends it at once), or when such a bottom half ends with the score not tied. A tie goes to extra innings. The scorer still ends the game (D-52).

**Regulation innings.** How many innings a full game lasts in this league (`regulation_innings` on the ruleset, 1 to 15, default 6). Used for the end-of-game suggestion (see **Regulation game**).

**Reopen.** Owners putting a final game back in progress, for a game ended by mistake. Asked for confirmation; nobody else can do it. The game's end is taken back in the log (the `game_end` event is marked undone, as Undo would), so scoring carries on and the next Undo takes back the last real play.

**Reschedule, restore.** Putting a game back on the schedule as scheduled: **reschedule** a postponed game (with a new date and time), **restore** a cancelled one. Owners only.

**Rest-day tiers.** The rows of a league's pitch-count rest ladder (`pitch_count_rest_rules`). Each says that a pitcher who throws at least so many pitches in a day must rest so many days, for example "66+ pitches: 4 days of rest". They are stored, shown and edited highest pitch count first: down the list the pitch counts must go down and the rest days may not go up, with 1 to 200 pitches and 0 to 7 days per tier. No tiers means no rest rule. `v_pitcher_workload` applies the highest tier the pitcher reached.

**Rest override (`pitcher_rest_overrides`).** Owners letting a pitcher who is still resting pitch in one game anyway, with a reason of 1 to 200 characters that is kept with who gave it and when. Given when the game starts or at the pitching change; it covers that pitcher for the rest of that game (D-51).

**Roster entry (`roster_entries`).** A player's place on one team for one season, with a jersey number and position. Players belong to the league; roster entries put them on a team. An entry is **active** or **inactive**: an inactive player stays on the roster, marked "Inactive", but is left out of lineups.

**Ruleset (`rulesets`).** A league's game rules: regulation innings, mercy rule, DH, courtesy runners, continuous batting order, pitch limits and rest rules. Each game carries a copy (`ruleset_snapshot`), which the database takes from the league's current rules when the game is created and again when it starts; editing the rules reaches every game that hasn't started yet, and a game already started keeps the rules it started with. Owners edit the current ruleset in Settings > Rules; every member can read it there. A league with no current ruleset (`leagues.ruleset_id` is null, which only leagues made outside the app can have): the Rules screen shows the defaults, and new games get an empty snapshot until the first save creates one.

**Runner advance (`runner_advances`).** One row per runner on a play: the base they started from (0 is the batter), the base they reached (4 is home, a run), or out. The app suggests these rows and the scorer corrects them.

**Sac fly (sacrifice fly, SF).** A fly ball or line drive caught for an out, with fewer than two out, on which a runner tags up and scores. It is not an at-bat. The server decides it (D-49): a flyout or lineout of batted ball type fly or line, the batter the only out, a runner scoring, is stored as `sac_fly` whatever the app sent, and a `sac_fly` that is not one is refused.

**Home.** The first tab, which the app opens on. It shows the league's games around today in the league's time zone: "Live now", "Today", "Coming up" (the next 7 days), and "Recent results" (the last 7 days, with scores; a forfeit shows W or L). Anyone in the league sees it; owners also get a "Schedule a game" shortcut (D-65). Since Phase 7 anyone with a team in the active league sees their team first (D-72): its record, rank and streak, its live or next game, upcoming games, recent results, its top three in AVG, HR, RBI, ERA and K, and a link to pitcher availability. With two or more teams a chip row picks one, remembered on that device. Owners, and anyone with no team, also see the league's games as above.

**Schedule.** A league's games over its seasons, each with a date and time (shown in the league's time zone, whatever the device's) and an optional venue. The Games tab lists games in progress or suspended first, under "Live now", then the rest by date, opens at today's games, and has a team filter. Owners schedule a game with "+" then "Schedule a game" (two teams, the season, date, time and venue), and edit, postpone, cancel, forfeit, restore, reschedule or reopen it from its page. A game with no time is listed under "Unscheduled".

**Scorer.** A league role that scores any game of the league and edits either team's lineup, but cannot change the schedule, settings, teams or rosters. See **Owner**.

**Season (`seasons`).** A league's season, such as "Spring 2026". Rosters and games belong to a season. A finished season can be **archived**: it keeps its games and rosters, but takes no new ones. See **Current season**.

**Name-only team.** A team that is only a name a scorer typed (`teams.kind = 'name_only'`), such as an opponent who turned up for one game. It has no roster page, players or staff; it is scored with **placeholder** batters, whom a scorer can name later (the **light roster**). Its pitchers have no pitch limit or rest rule. Compare a rostered team.

**My team (`my_team_id`).** A member's default team in one league, chosen in Settings (any role, or none). Home shows it first and the new-game flow starts from it. Resolved against the league's live teams at the point of use (D-98).

**Light roster.** The named players of a name-only team that a scorer has typed in over time (`players.light`, with a roster entry for the game's season). "Quick picks" suggest them when naming a slot in a later game (`light_roster`, D-92 to D-95).

**Original owner.** The owner who created the league (`leagues.created_by`). Cannot be demoted, removed or leave, and with a super admin is the only one who may delete or restore the league.

**Owner.** The league role that runs everything in a league, scoring included, and can appoint other owners. A league may have several; one of them is the original owner.

**Placeholder.** A stand-in player (`players.placeholder_team_id`, `placeholder_slot`) that `start_game` creates for each slot of a **name-only team**: slot 0 pitches, slots 1 to n bat. Never shown in player lists or player-level stats, but its at-bats count in team totals (D-88, D-96). Naming a slot turns it into a **light roster** player and re-credits the earlier at-bats.

**Standings (`v_standings`).** A season's table of teams: games played, wins, losses and ties (W-L-T), PCT (winning percentage, a tie counting as half a win), GB (games behind the leader), runs scored and allowed, the current streak and the rank. Only final and forfeited games count; a forfeit is a win and a loss with no runs (D-58, D-59).

**Qualified.** A season line long enough to rank on a leaderboard: at least 2 plate appearances, or half an inning pitched, per team game played (D-60).

**Eligibility board (`v_pitcher_eligibility`).** For each rostered player, when he last pitched, how many pitches, the first date he may pitch again under the rest rules, and whether he is available today (D-63).

**Stolen base (SB).** A baserunning event: one or more runners take a base on their own, with no hit or error. Counted for each runner as `sb`; a runner caught is a **caught stealing** instead.

**Soft delete (`deleted_at`).** Eight tables (leagues, rulesets, seasons, teams, team staff, players, roster entries and games) are never emptied: a row is "deleted" by setting `deleted_at`. The app's own list queries skip such rows, but the database's access rules and the stats views do not yet, which is a known gap (see [Data model](data-model.md)). This keeps game history intact.

**Substitution (`substitutions`).** Replacing a player during a game: pinch hitter, pinch runner, defensive change, pitching change, courtesy runner or re-entry (a starter who left comes back once, into his own batting spot). Sent with the `substitute` function and recorded as an event, so it can be undone.

**Super admin.** The platform operator, flagged on the profile (`is_super_admin`). Can do everything in every league. Can only be set directly in the database.

**Team.** A team in a league, with a name and an optional short name, either rostered (with a roster per season and coaching staff) or **name-only**.

**Undo (`undone_at`).** Takes back the last thing recorded in a game: a pitch, a whole at-bat, a baserunning event, an inning-ending play together with the inning change, or a substitution. Nothing is deleted: the events are stamped with `undone_at`, and every view ignores stamped events. Sent with `undo_last`.

**Venue.** Where a game is played, such as "Memorial Field": free text of up to 80 characters, or none (`games.venue`).

**View only.** The label the app shows on a screen the user may look at but not change, for example a game they cannot score. The database refuses the writes anyway; the label just explains why the controls are missing.

**Viewer.** A read-only league role.

**Walk (base on balls).** The batter goes to first after four balls. An intentional walk is awarded without pitches. Both force runners up a base when needed.

**Wild pitch (WP).** A baserunning event: runners advance on a pitch too wild for the catcher to handle. Charged to the pitcher on the mound as `wp`; a run that scores on it is earned.

**Retired v1 terms.** Commissioner, league admin, team manager, team admin, organization (and its billing account), effective league role, scorer team and transfer belong to the full-organizations design on branch `v1/full-organizations` (D-74 to D-78). The app on this branch has none of them: commissioner and league admin became owner, team manager and team admin became scorer or owner, and `games.scorer_team_id` still exists but is ignored (D-91).

## Sources

- `docs/superpowers/specs/2026-10-23-mllb-platform-design.md` (personas, phases)
- `docs/superpowers/specs/2026-10-16-frontend-scoring-core-design.md` (scoring core)
- `docs/HANDOFF.md` (what is done and what is next)
- `src/lib/game-state.ts`, `src/lib/advances.ts`, `src/lib/substitution.ts`, `src/lib/lineup.ts`, `src/lib/format.ts`, `src/lib/permissions.ts`, `src/lib/memberships.ts`, `src/lib/invites.ts`
- `src/app/game/[id]/pitch.tsx`, `src/app/game/[id]/in-play.tsx`, `src/app/(tabs)/stats/index.tsx`
- `src/lib/schedule.ts`, `src/app/(tabs)/games/index.tsx`, `src/components/ScheduleGameScreen.tsx`, `src/components/GameScheduleActions.tsx` (the schedule and game statuses)
- `supabase/migrations/20260918000100_identity_rules_org.sql` (rulesets)
- `supabase/migrations/20260918000300_event_spine.sql`, `supabase/migrations/20260918000400_play_resolution.sql`, `supabase/migrations/20260918000500_stats_views.sql`
- `supabase/migrations/20261023000100_league_tenancy_schema.sql`, `supabase/migrations/20261023000300_league_membership_rpcs.sql`
- `supabase/migrations/20261026000300_baserunning_events.sql` (baserunning events, inning ended, sac fly, earned runs)
- `supabase/migrations/20261026000400_pitch_rules.sql` (pitch limit, rest days, rest override)
