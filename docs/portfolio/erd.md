# Entity-relationship diagrams

Last verified: 2026-11-24 against e89ba61

The MLLB database has 26 tables and 24 views, but it is easier to read as three small stories: **who belongs to a league**, **how a game is scheduled**, and **how a game is recorded**. Each diagram below is one story, with the columns that matter. The full column-by-column reference is the handbook's [Data model](../handbook/data-model.md) page.

Three ideas explain most of the design:

1. **The league is the tenant.** Almost every row belongs to exactly one league, and row-level security (RLS) decides who can see or change it.
2. **The scorebook is an append-only log.** A game is a list of events. Nothing is deleted; undo stamps an event with `undone_at`.
3. **Statistics are never stored.** Standings, averages, ERA and the box score are database views over the log, so they can never disagree with the plays.

## 1. People, leagues and rosters

Who belongs to a league, in what role, and which players are on which team in which season.

```mermaid
erDiagram
  profiles ||--o{ league_memberships : "holds"
  leagues  ||--o{ league_memberships : "has members"
  leagues  ||--o{ invites : "issues"
  leagues  ||--o{ rulesets : "owns"
  leagues  ||--o{ seasons : "has"
  leagues  ||--o{ teams : "has"
  leagues  ||--o{ players : "has"
  teams    |o--o{ league_memberships : "my team"
  teams    ||--o{ team_staff : "coached by"
  teams    ||--o{ roster_entries : "rosters"
  seasons  ||--o{ roster_entries : "in season"
  players  ||--o{ roster_entries : "placed by"
  teams    ||--o| team_default_lineups : "saved batting order"
  profiles ||--o{ pitcher_watchlist : "stars"
  players  ||--o{ pitcher_watchlist : "starred"

  profiles {
    uuid id PK "= the sign-in account"
    text display_name
    bool is_super_admin "set only in SQL"
  }
  leagues {
    uuid id PK
    text name
    text timezone
    uuid ruleset_id FK "current rules"
    uuid created_by FK "the original owner"
    timestamptz deleted_at "soft delete"
  }
  league_memberships {
    uuid league_id PK
    uuid user_id PK
    text role "owner, scorer or viewer"
    uuid my_team_id FK "optional default team"
  }
  invites {
    text code "8 characters, unique"
    text role
    int max_uses
    timestamptz expires_at
    text email "emailed invites only"
  }
  rulesets {
    int regulation_innings "default 6"
    bool mercy_rule_enabled
    int max_pitches_per_outing
    json pitch_count_rest_rules "rest ladder"
  }
  seasons {
    text name
    bool is_current "one per league"
    timestamptz archived_at
  }
  teams {
    text name
    text kind "rostered or name_only"
    text primary_color
  }
  players {
    text first_name
    text last_name
    text bats "L, R or S"
    text throws "L or R"
    bool light "named while scoring"
  }
  roster_entries {
    text jersey_number
    text primary_position
    bool active
  }
```

**Reading it.** A *player* belongs to the league, not to a team. A *roster entry* puts that player on one team for one season, which is why a returning player is added to a new season's roster instead of being typed in again. A *name-only team* is the exception: a scorer types an opponent's name, and the app scores the game against placeholder batters that can be named later (the "light roster").

## 2. The schedule

A game links two teams inside a season, carries a frozen copy of the rules, and starts from a saved lineup.

```mermaid
erDiagram
  seasons ||--o{ games : "contains"
  teams   ||--o{ games : "home or away"
  games   ||--o{ lineup_slots : "starting lineups"
  players ||--o{ lineup_slots : "bats and fields"
  games   ||--o{ pitcher_rest_overrides : "owner exceptions"

  games {
    uuid id PK
    uuid season_id FK
    uuid home_team_id FK
    uuid away_team_id FK
    timestamptz scheduled_at
    text venue
    text status "scheduled, in_progress, final, suspended, postponed, cancelled, forfeited"
    json ruleset_snapshot "rules frozen at first pitch"
    bigint state_version "bumps on every event"
  }
  lineup_slots {
    int batting_order
    text fielding_position "P, C, 1B ... DH, EH"
  }
  pitcher_rest_overrides {
    text reason "1 to 200 characters"
    uuid created_by "who allowed it"
  }
```

**Game status** moves along a fixed table (for example a cancelled game can only be restored, a forfeited game cannot change). The same table is enforced for owners, scorers and the app alike; see [Game status transitions](../handbook/data-model.md#game-status-transitions).

## 3. The scorebook (the event spine)

Everything that happens in a game hangs off `game_events`, an ordered, append-only log. This is the part of the schema that makes undo, live viewing and trustworthy statistics possible.

```mermaid
erDiagram
  games           ||--o{ half_innings : "innings"
  games           ||--o{ game_events : "log"
  half_innings    ||--o{ game_events : "happens in"
  game_events     ||--o| plate_appearances : "pa_start opens"
  plate_appearances ||--o{ pitches : "pitches"
  plate_appearances ||--o{ plays : "resolved by"
  game_events     ||--o| plays : "pa_end carries"
  plays           ||--o| hit_locations : "landed at"
  plays           ||--o{ runner_advances : "runners moved"
  plays           ||--o{ fielding_credits : "putouts, assists, errors"
  game_events     ||--o| substitutions : "lineup change"
  games           ||--o{ pitching_appearances : "who pitched"

  game_events {
    int seq "1, 2, 3 per game"
    text event_type "game_start, pitch, ball_in_play, substitution ..."
    timestamptz undone_at "undo is a marker"
  }
  plate_appearances {
    uuid batter_id FK
    uuid pitcher_id FK
    text result "single, strikeout, walk ..."
    int rbi
  }
  pitches {
    int pitch_number
    text outcome "ball, called_strike, foul, in_play ..."
    float zone_x "location in the strike zone"
    float zone_y
    int balls_before "the count was"
    int strikes_before
  }
  plays {
    text play_type "hit, out, error, stolen_base ..."
    text batted_ball_type "ground, line, fly, pop, bunt"
    int outs_recorded
  }
  hit_locations {
    float landing_x "spray chart point"
    float landing_y
  }
  runner_advances {
    int from_base "0 is the batter"
    int to_base "4 is a run"
    bool is_out
    text advance_reason
  }
  fielding_credits {
    text position
    text credit_type "putout, assist, error"
  }
```

### From events to statistics

No statistic is stored. Each is a view that reads the log and ignores undone events.

```mermaid
flowchart LR
  E["game_events<br/>(append-only)"] --> PA["plate_appearances<br/>pitches, plays"]
  PA --> V1["v_season_batting<br/>AVG, HR, RBI, SB"]
  PA --> V2["v_pitching_stats<br/>IP, ERA, K, BB, pitches"]
  PA --> V3["v_standings<br/>W-L-T, PCT, GB, streak"]
  PA --> V4["v_pitcher_eligibility<br/>who may pitch today"]
  PA --> V5["v_pitch_locations<br/>pitch charts"]
  PA --> V6["v_linescore, v_game_totals<br/>scoreboard"]
```

## Design choices worth talking about

| Choice | Why it matters | Where it is explained |
|---|---|---|
| Append-only log with `undone_at` | Undo never loses data, and live viewers see the same history the scorer does | [D-2](../handbook/decisions.md), data model "Conventions" |
| Stats as views, not columns | One source of truth; fixing a play fixes every report | Data model, "Views" |
| Rules frozen onto each game | Editing the league rules never rewrites a game already played | `ruleset_snapshot`, [Overview](../handbook/overview.md) glossary "Ruleset" |
| Text plus CHECK instead of enums | Adding a play type is a plain migration | Data model "Conventions" |
| Client-minted UUIDs | A retried tap cannot create a duplicate pitch | `src/lib/ids.ts`, data model "Conventions" |
| Server computes the game state | The app never replays events itself; every scoring call returns the same JSON state | [Architecture](../handbook/architecture.md) |
| Name-only teams with placeholders | A scorer can score an opponent with no roster, then credit the real players later | D-88 to D-95, D-155 |

## Sources

- `docs/handbook/data-model.md`: the full reference, tables, views and functions
- `supabase/migrations/`: the schema as executable SQL (final authority)
