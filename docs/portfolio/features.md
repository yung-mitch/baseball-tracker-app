# Feature breakdown

Last verified: 2026-11-24 against e89ba61

What MLLB does, grouped by the job it does for someone. Each row names the persona, the screen, and the database mechanism that makes it trustworthy. "D-n" is an entry in the handbook's [Decision log](../handbook/decisions.md).

## At a glance

```mermaid
mindmap
  root((MLLB))
    Run the league
      Leagues and seasons
      Rules and pitch limits
      Teams, players, rosters
      Schedule and game status
      People, roles, invites
    Score the game
      Lineups
      Pitch by pitch
      Ball in play and runners
      Substitutions
      Undo and end game
    Follow the season
      Home and live games
      Box score and play by play
      Standings and leaders
      Player and team pages
      Pitch and at-bat charts
    Protect the kids
      Pitch count limit
      Rest day ladder
      Eligibility board
      Owner override with reason
```

## 1. Run the league (owner)

| Feature | What it does | Screen | Under the hood |
|---|---|---|---|
| Create a league, join with a code | A new user creates a league or redeems an invite; one person can be in several leagues | Onboarding, Join | `create_league`, `redeem_invite`; active league remembered per user |
| League settings and time zone | Name and time zone; game times show in the league's zone whatever the device says | [Settings](images/15-settings.png) | `leagues_settings_guard` validates the zone |
| Rules | Regulation innings, mercy rule, DH, courtesy runners, continuous batting order, max pitches, rest-day tiers | [Rules](images/16-rules.png) | `rulesets`; each game freezes a copy (`ruleset_snapshot`) |
| Seasons | One current season; finished seasons are archived and become read-only | [Seasons](images/17-seasons.png) | `set_current_season`, `archive_season`, `archived_season_guard` |
| Teams and coaching staff | Colours, short names, coaching staff list | [Team](images/14-team.png) | CHECKs on names and colours; owner-only writes |
| Players and rosters | League-wide player directory; roster entries per team per season; add an existing player to a new season | [Rosters](images/13-rosters.png) | `players` vs `roster_entries`; no re-typing returning players |
| Schedule a game | Head-to-head picker (away, "@", home), date, time, venue | [Schedule a game](images/20-schedule-game.png) | `games`; the same two teams cannot be chosen twice |
| Game status actions | Postpone, reschedule, cancel, forfeit (naming the winner), restore, reopen | [Scheduled game](images/21-game-scheduled.png) | Fixed status transition table enforced by `games_update_guard` |
| Calendar and list | Month calendar with a dot per game day, or a list that pins live games | [Calendar](images/12-games-calendar.png), [List](images/11-games-list.png) | Client views over the same query |
| Members and roles | Promote, demote, remove; the original owner is permanent | [Members](images/18-members.png) | `set_league_role`; `leagues_created_by_guard` |
| Invites | Code, link or QR code at your own level or below; emailed invites (production) work only for that address | [Invites](images/19-invites.png) | `create_invite`, `create_email_invites`; D-143 |

## 2. Score the game (scorer)

| Feature | What it does | Screen | Under the hood |
|---|---|---|---|
| Lineups | Pick batting order and positions from the roster, or use the team's saved default lineup in one tap | [Lineup editor](images/22-lineup-editor.png) | `save_lineup`, `team_default_lineups`; eligibility checked again at start |
| Name-only opponents | Type an opponent's name; score against placeholder batters; name them later; convert to a full roster and credit past games | New game | `teams.kind = 'name_only'`, placeholders, `convert_name_only_team` (D-88 to D-95, D-155) |
| Start game | Both lineups must be valid; rules frozen | [Game overview](images/30-game-live.png) | `start_game` is the only way to start (`games_start_guard`) |
| Score a pitch | Ball, called strike, swinging strike, foul, foul tip, hit by pitch, intentional walk; optional location in the strike zone; live count and outs | [Score pitch](images/31-score-pitch.png) | `record_pitch`; the server works out count and outs |
| Ball in play | Tap where it landed, pick ball type and result; the app suggests each runner's move and the scorer corrects it | [Ball in play](images/32-ball-in-play.png) | `record_ball_in_play`; fielders picked on a field (D-156) |
| Runner events | Stolen base, caught stealing, wild pitch, passed ball, pickoff, balk, defensive indifference, advance on error | [Runner event](images/33-runner-event.png) | `record_runner_event` |
| Substitutions | Pinch hitter, pinch runner, defensive change, pitching change, courtesy runner, re-entry | [Substitution](images/34-substitution.png) | `substitute`; roster and rest checks |
| Undo | Takes back the last pitch, whole at-bat, runner event or substitution, repeatedly | Undo button | `undo_last` stamps `undone_at`; nothing is deleted |
| End of game help | The app suggests the end at regulation or mercy; the scorer decides | Game overview | `get_game_state` `end_reason` (D-52) |
| Live box score | Batting and pitching lines update as the game goes | [Box score](images/35-live-box-score.png) | Views over the event log |
| Two scorers, one game | A stale tap is refused instead of overwriting | n/a | `state_version` and `p_expected_version` (D-47) |

## 3. Follow the season (everyone)

| Feature | What it does | Screen | Under the hood |
|---|---|---|---|
| Home | Built around "my team": record, rank, streak, live or next game; for owners, today's league games and a scheduling shortcut | [Home](images/10-home.png), [Viewer home](images/52-viewer-home.png) | D-65, D-72 |
| Live game | Scoreboard, line score, current batter, on deck, last plays; updates without refreshing | [Live game](images/53-viewer-live-game.png) | Realtime subscription (`useLiveGame`) |
| Final game | Line score, play by play, box score for both teams | [Final game](images/42-game-final.png) | `v_play_by_play`, `v_linescore` |
| Standings | W-L-T, PCT, games behind, runs, streak and splits | [Stats](images/40-stats.png) | `v_standings` (D-58, D-59) |
| Leaders | Qualified leaders in AVG, HR, RBI, ERA, K | [Stats](images/40-stats.png) | Qualification rule D-60 |
| Team page | Team batting and pitching, roster, filters by season | [Team stats](images/41-team-stats.png) | `v_team_season_stats` |
| Player page | Season and career batting, pitching and fielding; game log | [Batter](images/45-batter-page.png), [Pitcher](images/44-pitcher-page.png) | `v_season_batting`, `v_career_batting` and friends |
| Pitch locations | Every pitch on a strike-zone map, filtered by strikes, balls, in play | [Pitcher page](images/44-pitcher-page.png) | `v_pitch_locations` (D-148) |
| At-bat insights | Each plate appearance with its pitches numbered, where the ball landed and "count was 0-2" | [A player's game](images/46-player-game.png) | D-154, D-158; legend D-161 |
| Search and watchlist | Search players and teams; star pitchers to follow; the star list is private to you | [Stats](images/40-stats.png) | `pitcher_watchlist` (D-142, D-146) |

## 4. Protect the kids (pitch rules)

This is the feature that justifies the whole design: rules that a tired volunteer would forget are enforced by the database.

| Feature | What it does | Screen | Under the hood |
|---|---|---|---|
| Pitch limit | A pitcher cannot enter a game already at the limit, and finishes the batter he is facing at the limit | Substitution, Score pitch | `pitching_appearances_rules_guard` (D-50) |
| Rest ladder | "66+ pitches needs 4 days", and so on; rest is counted in whole league-local days | Rules, Substitution | `pitch_count_rest_rules`, `v_pitcher_workload` (D-51) |
| Eligibility board | Who is available today, last outing, pitches thrown, first day eligible | [Pitcher availability](images/43-pitcher-availability.png) | `v_pitcher_eligibility` (D-63) |
| Owner override | An owner may let a resting pitcher pitch, with a written reason recorded with who and when | Substitution | `pitcher_rest_overrides` |
| Pitch counter on screen | "Pitching: Mateo Delgado, 66 of 85 pitches" with a progress bar | [Game overview](images/30-game-live.png) | `get_game_state` |

## 5. Foundations

| Area | What it gives | Where |
|---|---|---|
| Roles enforced in the database | The app hides buttons, but Postgres decides; a viewer's request to score is refused | [Permissions](../handbook/permissions.md) |
| Three themes | Standard, dark and high contrast, following the system setting ("Ballpark Tradition" design system, D-81) | Settings > Appearance |
| One codebase | iOS, Android and web from Expo; web deployed to Cloudflare | [Tech stack](../handbook/tech-stack.md) |
| Tested at four layers | 52 pgTAP files for the database, Jest for the app, a handbook drift test, CI on every pull request | [Testing](../handbook/testing.md) |
| Demo data | One command loads a believable two-season league scored through the real functions | [Testing, Demo data](../handbook/testing.md#demo-data) |
| Production runbook | Hosted web app, nightly encrypted backups, keep-alive for the free tier | [Production](../handbook/production.md) |

## Left out on purpose

Organizations above leagues, team-level roles, transfers, billing, and a "scorer team" were built and then removed to keep the product simple (D-86, D-91). The code lives on the `v1/full-organizations` branch. Showing what you chose **not** to build is a useful portfolio story.

## Sources

- `docs/handbook/overview.md`, `architecture.md`, `permissions.md`, `decisions.md`
- `src/app/` (screens), `src/lib/` (logic), `supabase/migrations/` (rules)
