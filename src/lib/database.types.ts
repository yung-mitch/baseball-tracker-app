
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "fielding_credits": {
                  Row: {
                    "created_at": string,"credit_type": string,"error_type": string | null,"id": string,"play_id": string,"player_id": string | null,"position": string,"sequence": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"credit_type": string,"error_type"?: string | null,"id"?: string,"play_id": string,"player_id"?: string | null,"position": string,"sequence": number
                  }
                  Update: {
                    "created_at"?: string,"credit_type"?: string,"error_type"?: string | null,"id"?: string,"play_id"?: string,"player_id"?: string | null,"position"?: string,"sequence"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "fielding_credits_play_id_fkey"
      columns: ["play_id"]
isOneToOne: false
      referencedRelation: "plays"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fielding_credits_play_id_fkey"
      columns: ["play_id"]
isOneToOne: false
      referencedRelation: "v_play_pitcher"
      referencedColumns: ["play_id"]
    },{
      foreignKeyName: "fielding_credits_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"game_events": {
                  Row: {
                    "corrects_event_id": string | null,"created_by": string | null,"event_type": string,"game_id": string,"half_inning_id": string | null,"id": string,"recorded_at": string,"seq": number,"undone_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "corrects_event_id"?: string | null,"created_by"?: string | null,"event_type": string,"game_id": string,"half_inning_id"?: string | null,"id"?: string,"recorded_at"?: string,"seq": number,"undone_at"?: string | null
                  }
                  Update: {
                    "corrects_event_id"?: string | null,"created_by"?: string | null,"event_type"?: string,"game_id"?: string,"half_inning_id"?: string | null,"id"?: string,"recorded_at"?: string,"seq"?: number,"undone_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "game_events_corrects_event_id_fkey"
      columns: ["corrects_event_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "game_events_corrects_event_id_fkey"
      columns: ["corrects_event_id"]
isOneToOne: false
      referencedRelation: "v_play_by_play"
      referencedColumns: ["event_id"]
    },{
      foreignKeyName: "game_events_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "game_events_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "game_events_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "game_events_half_inning_id_game_id_fkey"
      columns: ["half_inning_id","game_id"]
isOneToOne: false
      referencedRelation: "half_innings"
      referencedColumns: ["id","game_id"]
    }
                  ]
                },"games": {
                  Row: {
                    "away_team_id": string,"created_at": string,"created_by": string | null,"deleted_at": string | null,"forfeit_winner_team_id": string | null,"home_team_id": string,"id": string,"league_id": string,"ruleset_snapshot": NonNullable<Json>,"scheduled_at": string | null,"scorer_team_id": string | null,"season_id": string,"state_version": number,"status": string,"updated_at": string,"venue": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "away_team_id": string,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"forfeit_winner_team_id"?: string | null,"home_team_id": string,"id"?: string,"league_id": string,"ruleset_snapshot"?: NonNullable<Json>,"scheduled_at"?: string | null,"scorer_team_id"?: string | null,"season_id": string,"state_version"?: number,"status"?: string,"updated_at"?: string,"venue"?: string | null
                  }
                  Update: {
                    "away_team_id"?: string,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"forfeit_winner_team_id"?: string | null,"home_team_id"?: string,"id"?: string,"league_id"?: string,"ruleset_snapshot"?: NonNullable<Json>,"scheduled_at"?: string | null,"scorer_team_id"?: string | null,"season_id"?: string,"state_version"?: number,"status"?: string,"updated_at"?: string,"venue"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "games_away_team_id_fkey"
      columns: ["away_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_away_team_id_fkey"
      columns: ["away_team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "games_away_team_id_fkey"
      columns: ["away_team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "games_away_team_in_league"
      columns: ["away_team_id","league_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","league_id"]
    },{
      foreignKeyName: "games_away_team_in_league"
      columns: ["away_team_id","league_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id","league_id"]
    },{
      foreignKeyName: "games_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_home_team_id_fkey"
      columns: ["home_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_home_team_id_fkey"
      columns: ["home_team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "games_home_team_id_fkey"
      columns: ["home_team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "games_home_team_in_league"
      columns: ["home_team_id","league_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","league_id"]
    },{
      foreignKeyName: "games_home_team_in_league"
      columns: ["home_team_id","league_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id","league_id"]
    },{
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_in_league"
      columns: ["season_id","league_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id","league_id"]
    }
                  ]
                },"half_innings": {
                  Row: {
                    "batting_team_id": string,"created_at": string,"fielding_team_id": string,"game_id": string,"half": string,"id": string,"inning_number": number
                  }
                  ComputedFields: never
                  Insert: {
                    "batting_team_id": string,"created_at"?: string,"fielding_team_id": string,"game_id": string,"half": string,"id"?: string,"inning_number": number
                  }
                  Update: {
                    "batting_team_id"?: string,"created_at"?: string,"fielding_team_id"?: string,"game_id"?: string,"half"?: string,"id"?: string,"inning_number"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "half_innings_batting_team_id_fkey"
      columns: ["batting_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "half_innings_batting_team_id_fkey"
      columns: ["batting_team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "half_innings_batting_team_id_fkey"
      columns: ["batting_team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "half_innings_fielding_team_id_fkey"
      columns: ["fielding_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "half_innings_fielding_team_id_fkey"
      columns: ["fielding_team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "half_innings_fielding_team_id_fkey"
      columns: ["fielding_team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "half_innings_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "half_innings_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    }
                  ]
                },"hit_locations": {
                  Row: {
                    "created_at": string,"distance_ft": number | null,"id": string,"landing_x": number,"landing_y": number,"play_id": string,"stroke_path": Json | null,"trajectory": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"distance_ft"?: number | null,"id"?: string,"landing_x": number,"landing_y": number,"play_id": string,"stroke_path"?: Json | null,"trajectory": string
                  }
                  Update: {
                    "created_at"?: string,"distance_ft"?: number | null,"id"?: string,"landing_x"?: number,"landing_y"?: number,"play_id"?: string,"stroke_path"?: Json | null,"trajectory"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "hit_locations_play_id_fkey"
      columns: ["play_id"]
isOneToOne: true
      referencedRelation: "plays"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "hit_locations_play_id_fkey"
      columns: ["play_id"]
isOneToOne: true
      referencedRelation: "v_play_pitcher"
      referencedColumns: ["play_id"]
    }
                  ]
                },"invites": {
                  Row: {
                    "code": string,"created_at": string,"created_by": string | null,"email": string | null,"expires_at": string,"id": string,"league_id": string,"max_uses": number,"revoked_at": string | null,"role": string,"use_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"created_at"?: string,"created_by"?: string | null,"email"?: string | null,"expires_at"?: string,"id"?: string,"league_id": string,"max_uses"?: number,"revoked_at"?: string | null,"role": string,"use_count"?: number
                  }
                  Update: {
                    "code"?: string,"created_at"?: string,"created_by"?: string | null,"email"?: string | null,"expires_at"?: string,"id"?: string,"league_id"?: string,"max_uses"?: number,"revoked_at"?: string | null,"role"?: string,"use_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "invites_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invites_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    }
                  ]
                },"league_memberships": {
                  Row: {
                    "created_at": string,"league_id": string,"my_team_id": string | null,"role": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"league_id": string,"my_team_id"?: string | null,"role": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"league_id"?: string,"my_team_id"?: string | null,"role"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "league_memberships_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "league_memberships_my_team_in_league"
      columns: ["my_team_id","league_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","league_id"]
    },{
      foreignKeyName: "league_memberships_my_team_in_league"
      columns: ["my_team_id","league_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id","league_id"]
    },{
      foreignKeyName: "league_memberships_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"leagues": {
                  Row: {
                    "created_at": string,"created_by": string | null,"deleted_at": string | null,"id": string,"name": string,"ruleset_id": string | null,"slug": string | null,"timezone": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"id"?: string,"name": string,"ruleset_id"?: string | null,"slug"?: string | null,"timezone"?: string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"id"?: string,"name"?: string,"ruleset_id"?: string | null,"slug"?: string | null,"timezone"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "leagues_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "leagues_ruleset_id_fkey"
      columns: ["ruleset_id"]
isOneToOne: false
      referencedRelation: "rulesets"
      referencedColumns: ["id"]
    }
                  ]
                },"lineup_slots": {
                  Row: {
                    "batting_order": number,"created_at": string,"fielding_position": string | null,"game_id": string,"id": string,"player_id": string,"team_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batting_order": number,"created_at"?: string,"fielding_position"?: string | null,"game_id": string,"id"?: string,"player_id": string,"team_id": string,"updated_at"?: string
                  }
                  Update: {
                    "batting_order"?: number,"created_at"?: string,"fielding_position"?: string | null,"game_id"?: string,"id"?: string,"player_id"?: string,"team_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lineup_slots_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lineup_slots_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "lineup_slots_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lineup_slots_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lineup_slots_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "lineup_slots_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    }
                  ]
                },"passed_balls": {
                  Row: {
                    "catcher_id": string,"created_at": string,"game_id": string,"play_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "catcher_id": string,"created_at"?: string,"game_id": string,"play_id": string
                  }
                  Update: {
                    "catcher_id"?: string,"created_at"?: string,"game_id"?: string,"play_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "passed_balls_catcher_id_fkey"
      columns: ["catcher_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "passed_balls_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "passed_balls_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "passed_balls_play_id_fkey"
      columns: ["play_id"]
isOneToOne: true
      referencedRelation: "plays"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "passed_balls_play_id_fkey"
      columns: ["play_id"]
isOneToOne: true
      referencedRelation: "v_play_pitcher"
      referencedColumns: ["play_id"]
    }
                  ]
                },"pitcher_rest_overrides": {
                  Row: {
                    "created_at": string,"created_by": string | null,"game_id": string,"id": string,"pitcher_id": string,"reason": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"game_id": string,"id"?: string,"pitcher_id": string,"reason": string,"team_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"game_id"?: string,"id"?: string,"pitcher_id"?: string,"reason"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pitcher_rest_overrides_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitcher_rest_overrides_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitcher_rest_overrides_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "pitcher_rest_overrides_pitcher_id_fkey"
      columns: ["pitcher_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitcher_rest_overrides_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitcher_rest_overrides_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "pitcher_rest_overrides_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    }
                  ]
                },"pitcher_watchlist": {
                  Row: {
                    "created_at": string,"league_id": string,"player_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"league_id": string,"player_id": string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"league_id"?: string,"player_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pitcher_watchlist_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitcher_watchlist_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"pitches": {
                  Row: {
                    "balls_before": number,"created_at": string,"event_id": string,"id": string,"outcome": string,"pitch_number": number,"plate_appearance_id": string,"strikes_before": number,"zone_x": number | null,"zone_y": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "balls_before": number,"created_at"?: string,"event_id": string,"id"?: string,"outcome": string,"pitch_number": number,"plate_appearance_id": string,"strikes_before": number,"zone_x"?: number | null,"zone_y"?: number | null
                  }
                  Update: {
                    "balls_before"?: number,"created_at"?: string,"event_id"?: string,"id"?: string,"outcome"?: string,"pitch_number"?: number,"plate_appearance_id"?: string,"strikes_before"?: number,"zone_x"?: number | null,"zone_y"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "pitches_event_id_fkey"
      columns: ["event_id"]
isOneToOne: true
      referencedRelation: "game_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitches_event_id_fkey"
      columns: ["event_id"]
isOneToOne: true
      referencedRelation: "v_play_by_play"
      referencedColumns: ["event_id"]
    },{
      foreignKeyName: "pitches_plate_appearance_id_fkey"
      columns: ["plate_appearance_id"]
isOneToOne: false
      referencedRelation: "plate_appearances"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitches_plate_appearance_id_fkey"
      columns: ["plate_appearance_id"]
isOneToOne: false
      referencedRelation: "v_scored_plate_appearances"
      referencedColumns: ["id"]
    }
                  ]
                },"pitching_appearances": {
                  Row: {
                    "created_at": string,"entered_event_id": string,"entered_in_inning": number,"exited_event_id": string | null,"game_id": string,"id": string,"pitcher_id": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"entered_event_id": string,"entered_in_inning": number,"exited_event_id"?: string | null,"game_id": string,"id"?: string,"pitcher_id": string,"team_id": string
                  }
                  Update: {
                    "created_at"?: string,"entered_event_id"?: string,"entered_in_inning"?: number,"exited_event_id"?: string | null,"game_id"?: string,"id"?: string,"pitcher_id"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pitching_appearances_entered_event_id_fkey"
      columns: ["entered_event_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_entered_event_id_fkey"
      columns: ["entered_event_id"]
isOneToOne: false
      referencedRelation: "v_play_by_play"
      referencedColumns: ["event_id"]
    },{
      foreignKeyName: "pitching_appearances_exited_event_id_fkey"
      columns: ["exited_event_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_exited_event_id_fkey"
      columns: ["exited_event_id"]
isOneToOne: false
      referencedRelation: "v_play_by_play"
      referencedColumns: ["event_id"]
    },{
      foreignKeyName: "pitching_appearances_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "pitching_appearances_pitcher_id_fkey"
      columns: ["pitcher_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "pitching_appearances_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    }
                  ]
                },"plate_appearances": {
                  Row: {
                    "batter_id": string,"batting_order": number,"created_at": string,"game_id": string,"half_inning_id": string,"id": string,"is_complete": boolean,"pa_number_in_game": number,"pitcher_id": string,"rbi": number,"result": string | null,"result_event_id": string | null,"start_event_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batter_id": string,"batting_order": number,"created_at"?: string,"game_id": string,"half_inning_id": string,"id"?: string,"is_complete"?: boolean,"pa_number_in_game": number,"pitcher_id": string,"rbi"?: number,"result"?: string | null,"result_event_id"?: string | null,"start_event_id": string
                  }
                  Update: {
                    "batter_id"?: string,"batting_order"?: number,"created_at"?: string,"game_id"?: string,"half_inning_id"?: string,"id"?: string,"is_complete"?: boolean,"pa_number_in_game"?: number,"pitcher_id"?: string,"rbi"?: number,"result"?: string | null,"result_event_id"?: string | null,"start_event_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "plate_appearances_batter_id_fkey"
      columns: ["batter_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plate_appearances_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plate_appearances_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "plate_appearances_half_inning_id_game_id_fkey"
      columns: ["half_inning_id","game_id"]
isOneToOne: false
      referencedRelation: "half_innings"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "plate_appearances_pitcher_id_fkey"
      columns: ["pitcher_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plate_appearances_result_event_id_fkey"
      columns: ["result_event_id"]
isOneToOne: true
      referencedRelation: "game_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plate_appearances_result_event_id_fkey"
      columns: ["result_event_id"]
isOneToOne: true
      referencedRelation: "v_play_by_play"
      referencedColumns: ["event_id"]
    },{
      foreignKeyName: "plate_appearances_start_event_id_game_id_fkey"
      columns: ["start_event_id","game_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "plate_appearances_start_event_id_game_id_fkey"
      columns: ["start_event_id","game_id"]
isOneToOne: false
      referencedRelation: "v_play_by_play"
      referencedColumns: ["event_id","game_id"]
    }
                  ]
                },"players": {
                  Row: {
                    "bats": string | null,"birthdate": string | null,"created_at": string,"deleted_at": string | null,"first_name": string | null,"id": string,"last_name": string | null,"league_id": string,"light": boolean,"placeholder_slot": number | null,"placeholder_team_id": string | null,"throws": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bats"?: string | null,"birthdate"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"first_name"?: string | null,"id"?: string,"last_name"?: string | null,"league_id": string,"light"?: boolean,"placeholder_slot"?: number | null,"placeholder_team_id"?: string | null,"throws"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "bats"?: string | null,"birthdate"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"first_name"?: string | null,"id"?: string,"last_name"?: string | null,"league_id"?: string,"light"?: boolean,"placeholder_slot"?: number | null,"placeholder_team_id"?: string | null,"throws"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "players_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "players_placeholder_team_in_league"
      columns: ["placeholder_team_id","league_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","league_id"]
    },{
      foreignKeyName: "players_placeholder_team_in_league"
      columns: ["placeholder_team_id","league_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id","league_id"]
    }
                  ]
                },"plays": {
                  Row: {
                    "batted_ball_type": string | null,"created_at": string,"event_id": string,"game_id": string,"id": string,"outs_recorded": number,"plate_appearance_id": string | null,"play_type": string,"runs_scored": number
                  }
                  ComputedFields: never
                  Insert: {
                    "batted_ball_type"?: string | null,"created_at"?: string,"event_id": string,"game_id": string,"id"?: string,"outs_recorded"?: number,"plate_appearance_id"?: string | null,"play_type": string,"runs_scored"?: number
                  }
                  Update: {
                    "batted_ball_type"?: string | null,"created_at"?: string,"event_id"?: string,"game_id"?: string,"id"?: string,"outs_recorded"?: number,"plate_appearance_id"?: string | null,"play_type"?: string,"runs_scored"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "plays_event_id_game_id_fkey"
      columns: ["event_id","game_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "plays_event_id_game_id_fkey"
      columns: ["event_id","game_id"]
isOneToOne: false
      referencedRelation: "v_play_by_play"
      referencedColumns: ["event_id","game_id"]
    },{
      foreignKeyName: "plays_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plays_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "plays_plate_appearance_id_fkey"
      columns: ["plate_appearance_id"]
isOneToOne: false
      referencedRelation: "plate_appearances"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plays_plate_appearance_id_fkey"
      columns: ["plate_appearance_id"]
isOneToOne: false
      referencedRelation: "v_scored_plate_appearances"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"display_name": string | null,"id": string,"is_super_admin": boolean,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name"?: string | null,"id": string,"is_super_admin"?: boolean,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string | null,"id"?: string,"is_super_admin"?: boolean,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"roster_entries": {
                  Row: {
                    "active": boolean,"created_at": string,"deleted_at": string | null,"id": string,"jersey_number": string | null,"player_id": string,"primary_position": string | null,"season_id": string,"team_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"jersey_number"?: string | null,"player_id": string,"primary_position"?: string | null,"season_id": string,"team_id": string,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"jersey_number"?: string | null,"player_id"?: string,"primary_position"?: string | null,"season_id"?: string,"team_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "roster_entries_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roster_entries_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roster_entries_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roster_entries_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "roster_entries_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    }
                  ]
                },"rulesets": {
                  Row: {
                    "continuous_batting_order": boolean,"courtesy_runner_allowed": boolean,"created_at": string,"deleted_at": string | null,"dh_allowed": boolean,"id": string,"league_id": string,"max_pitches_per_outing": number | null,"mercy_after_inning": number | null,"mercy_rule_enabled": boolean,"mercy_run_differential": number | null,"name": string,"pitch_count_rest_rules": NonNullable<Json>,"regulation_innings": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "continuous_batting_order"?: boolean,"courtesy_runner_allowed"?: boolean,"created_at"?: string,"deleted_at"?: string | null,"dh_allowed"?: boolean,"id"?: string,"league_id": string,"max_pitches_per_outing"?: number | null,"mercy_after_inning"?: number | null,"mercy_rule_enabled"?: boolean,"mercy_run_differential"?: number | null,"name": string,"pitch_count_rest_rules"?: NonNullable<Json>,"regulation_innings"?: number,"updated_at"?: string
                  }
                  Update: {
                    "continuous_batting_order"?: boolean,"courtesy_runner_allowed"?: boolean,"created_at"?: string,"deleted_at"?: string | null,"dh_allowed"?: boolean,"id"?: string,"league_id"?: string,"max_pitches_per_outing"?: number | null,"mercy_after_inning"?: number | null,"mercy_rule_enabled"?: boolean,"mercy_run_differential"?: number | null,"name"?: string,"pitch_count_rest_rules"?: NonNullable<Json>,"regulation_innings"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "rulesets_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    }
                  ]
                },"runner_advances": {
                  Row: {
                    "advance_reason": string,"created_at": string,"from_base": number,"id": string,"is_out": boolean,"out_number": number | null,"play_id": string,"runner_id": string,"to_base": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "advance_reason": string,"created_at"?: string,"from_base": number,"id"?: string,"is_out"?: boolean,"out_number"?: number | null,"play_id": string,"runner_id": string,"to_base"?: number | null
                  }
                  Update: {
                    "advance_reason"?: string,"created_at"?: string,"from_base"?: number,"id"?: string,"is_out"?: boolean,"out_number"?: number | null,"play_id"?: string,"runner_id"?: string,"to_base"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "runner_advances_play_id_fkey"
      columns: ["play_id"]
isOneToOne: false
      referencedRelation: "plays"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "runner_advances_play_id_fkey"
      columns: ["play_id"]
isOneToOne: false
      referencedRelation: "v_play_pitcher"
      referencedColumns: ["play_id"]
    },{
      foreignKeyName: "runner_advances_runner_id_fkey"
      columns: ["runner_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"seasons": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"deleted_at": string | null,"ends_on": string | null,"id": string,"is_current": boolean,"league_id": string,"name": string,"starts_on": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"ends_on"?: string | null,"id"?: string,"is_current"?: boolean,"league_id": string,"name": string,"starts_on"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"ends_on"?: string | null,"id"?: string,"is_current"?: boolean,"league_id"?: string,"name"?: string,"starts_on"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "seasons_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    }
                  ]
                },"substitutions": {
                  Row: {
                    "batting_order": number | null,"created_at": string,"event_id": string,"game_id": string,"id": string,"new_position": string | null,"player_in_id": string,"player_out_id": string | null,"sub_type": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batting_order"?: number | null,"created_at"?: string,"event_id": string,"game_id": string,"id"?: string,"new_position"?: string | null,"player_in_id": string,"player_out_id"?: string | null,"sub_type": string,"team_id": string
                  }
                  Update: {
                    "batting_order"?: number | null,"created_at"?: string,"event_id"?: string,"game_id"?: string,"id"?: string,"new_position"?: string | null,"player_in_id"?: string,"player_out_id"?: string | null,"sub_type"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "substitutions_event_id_game_id_fkey"
      columns: ["event_id","game_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "substitutions_event_id_game_id_fkey"
      columns: ["event_id","game_id"]
isOneToOne: false
      referencedRelation: "v_play_by_play"
      referencedColumns: ["event_id","game_id"]
    },{
      foreignKeyName: "substitutions_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "substitutions_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "substitutions_player_in_id_fkey"
      columns: ["player_in_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "substitutions_player_out_id_fkey"
      columns: ["player_out_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "substitutions_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "substitutions_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "substitutions_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    }
                  ]
                },"team_default_lineups": {
                  Row: {
                    "league_id": string,"slots": NonNullable<Json>,"team_id": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "league_id": string,"slots": NonNullable<Json>,"team_id": string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "league_id"?: string,"slots"?: NonNullable<Json>,"team_id"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_default_lineups_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_default_lineups_team_id_fkey"
      columns: ["team_id"]
isOneToOne: true
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_default_lineups_team_id_fkey"
      columns: ["team_id"]
isOneToOne: true
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "team_default_lineups_team_id_fkey"
      columns: ["team_id"]
isOneToOne: true
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    }
                  ]
                },"team_staff": {
                  Row: {
                    "created_at": string,"deleted_at": string | null,"email": string | null,"id": string,"name": string,"phone": string | null,"team_id": string,"title": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"email"?: string | null,"id"?: string,"name": string,"phone"?: string | null,"team_id": string,"title"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"email"?: string | null,"id"?: string,"name"?: string,"phone"?: string | null,"team_id"?: string,"title"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_staff_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_staff_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "team_staff_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    }
                  ]
                },"teams": {
                  Row: {
                    "abbreviation": string | null,"created_at": string,"deleted_at": string | null,"id": string,"kind": string,"league_id": string,"name": string,"primary_color": string | null,"secondary_color": string | null,"short_name": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "abbreviation"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"kind"?: string,"league_id": string,"name": string,"primary_color"?: string | null,"secondary_color"?: string | null,"short_name"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "abbreviation"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"kind"?: string,"league_id"?: string,"name"?: string,"primary_color"?: string | null,"secondary_color"?: string | null,"short_name"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "teams_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "v_batting_stats": {
                  Row: {
                    "ab": number | null,"avg": number | null,"bb": number | null,"cs": number | null,"doubles": number | null,"game_id": string | null,"h": number | null,"hbp": number | null,"hr": number | null,"k": number | null,"obp": number | null,"ops": number | null,"pa": number | null,"player_id": string | null,"rbi": number | null,"sb": number | null,"sf": number | null,"singles": number | null,"slg": number | null,"triples": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"v_career_batting": {
                  Row: {
                    "ab": number | null,"avg": number | null,"bb": number | null,"cs": number | null,"doubles": number | null,"g": number | null,"h": number | null,"hbp": number | null,"hr": number | null,"k": number | null,"league_id": string,"obp": number | null,"ops": number | null,"pa": number | null,"player_id": string | null,"rbi": number | null,"sb": number | null,"sf": number | null,"singles": number | null,"slg": number | null,"triples": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    }
                  ]
                },"v_career_pitching": {
                  Row: {
                    "bb": number | null,"bf": number | null,"bk": number | null,"er": number | null,"era": number | null,"g": number | null,"gs": number | null,"h": number | null,"ip": number | null,"k": number | null,"league_id": string,"outs_recorded": number | null,"pitches": number | null,"player_id": string | null,"r": number | null,"whip": number | null,"wp": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    }
                  ]
                },"v_fielding_stats": {
                  Row: {
                    "a": number | null,"e": number | null,"fielding_pct": number | null,"game_id": string,"player_id": string | null,"po": number | null,"position": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "fielding_credits_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plays_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plays_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    }
                  ]
                },"v_game_batting_log": {
                  Row: {
                    "ab": number | null,"avg": number | null,"bb": number | null,"cs": number | null,"doubles": number | null,"game_date": string | null,"game_id": string | null,"h": number | null,"hbp": number | null,"hr": number | null,"is_home": boolean | null,"k": number | null,"league_id": string,"obp": number | null,"opponent_team_id": string | null,"ops": number | null,"pa": number | null,"player_id": string | null,"rbi": number | null,"sb": number | null,"season_id": string,"sf": number | null,"singles": number | null,"slg": number | null,"status": string,"team_id": string | null,"triples": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_in_league"
      columns: ["season_id","league_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id","league_id"]
    }
                  ]
                },"v_game_pitching_log": {
                  Row: {
                    "bb": number | null,"bf": number | null,"bk": number | null,"er": number | null,"era": number | null,"game_date": string | null,"game_id": string | null,"h": number | null,"ip": number | null,"is_home": boolean | null,"k": number | null,"league_id": string,"opponent_team_id": string | null,"outs_recorded": number | null,"pitches": number | null,"player_id": string | null,"r": number | null,"season_id": string,"status": string,"team_id": string | null,"whip": number | null,"wp": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_in_league"
      columns: ["season_id","league_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id","league_id"]
    }
                  ]
                },"v_game_player_team": {
                  Row: {
                    "game_id": string | null,"player_id": string | null,"team_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"v_game_totals": {
                  Row: {
                    "away_errors": number | null,"away_hits": number | null,"away_runs": number | null,"away_team_id": string,"forfeit_winner_team_id": string | null,"game_id": string,"home_errors": number | null,"home_hits": number | null,"home_runs": number | null,"home_team_id": string,"innings": number | null,"league_id": string,"season_id": string,"status": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "games_away_team_id_fkey"
      columns: ["away_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_away_team_id_fkey"
      columns: ["away_team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "games_away_team_id_fkey"
      columns: ["away_team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "games_away_team_in_league"
      columns: ["away_team_id","league_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","league_id"]
    },{
      foreignKeyName: "games_away_team_in_league"
      columns: ["away_team_id","league_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id","league_id"]
    },{
      foreignKeyName: "games_home_team_id_fkey"
      columns: ["home_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_home_team_id_fkey"
      columns: ["home_team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "games_home_team_id_fkey"
      columns: ["home_team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "games_home_team_in_league"
      columns: ["home_team_id","league_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","league_id"]
    },{
      foreignKeyName: "games_home_team_in_league"
      columns: ["home_team_id","league_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id","league_id"]
    },{
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_in_league"
      columns: ["season_id","league_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id","league_id"]
    }
                  ]
                },"v_invites": {
                  Row: {
                    "code": string,"created_at": string,"created_by": string | null,"created_by_name": string | null,"email": string | null,"expires_at": string,"id": string,"league_id": string,"max_uses": number,"revoked_at": string | null,"role": string,"use_count": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "invites_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invites_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    }
                  ]
                },"v_linescore": {
                  Row: {
                    "batting_team_id": string,"errors": number | null,"game_id": string,"half": string,"hits": number | null,"inning_number": number,"runs": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "half_innings_batting_team_id_fkey"
      columns: ["batting_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "half_innings_batting_team_id_fkey"
      columns: ["batting_team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "half_innings_batting_team_id_fkey"
      columns: ["batting_team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "half_innings_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "half_innings_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    }
                  ]
                },"v_pitch_locations": {
                  Row: {
                    "balls_before": number,"batter_id": string,"game_id": string,"game_status": string,"league_id": string,"outcome": string,"pitch_id": string,"pitch_number": number,"pitcher_id": string,"plate_appearance_id": string,"season_id": string,"strikes_before": number,"zone_x": number | null,"zone_y": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "game_events_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "game_events_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_in_league"
      columns: ["season_id","league_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id","league_id"]
    },{
      foreignKeyName: "pitches_plate_appearance_id_fkey"
      columns: ["plate_appearance_id"]
isOneToOne: false
      referencedRelation: "plate_appearances"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitches_plate_appearance_id_fkey"
      columns: ["plate_appearance_id"]
isOneToOne: false
      referencedRelation: "v_scored_plate_appearances"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_pitcher_id_fkey"
      columns: ["pitcher_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plate_appearances_batter_id_fkey"
      columns: ["batter_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"v_pitch_pitcher": {
                  Row: {
                    "game_id": string,"half_inning_id": string,"pitch_id": string,"pitcher_id": string,"plate_appearance_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "game_events_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "game_events_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "pitches_plate_appearance_id_fkey"
      columns: ["plate_appearance_id"]
isOneToOne: false
      referencedRelation: "plate_appearances"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitches_plate_appearance_id_fkey"
      columns: ["plate_appearance_id"]
isOneToOne: false
      referencedRelation: "v_scored_plate_appearances"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_pitcher_id_fkey"
      columns: ["pitcher_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"v_pitcher_eligibility": {
                  Row: {
                    "available_today": boolean | null,"eligible_on": string | null,"last_pitched_on": string | null,"last_pitches": number | null,"league_id": string,"player_id": string,"season_id": string,"team_id": string,"today": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "roster_entries_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roster_entries_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roster_entries_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roster_entries_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "roster_entries_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "seasons_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    }
                  ]
                },"v_pitcher_workload": {
                  Row: {
                    "eligible_to_pitch_on": string | null,"game_date": string | null,"game_id": string,"pitcher_id": string,"pitches_thrown": number | null,"rest_days_required": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "pitching_appearances_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "pitching_appearances_pitcher_id_fkey"
      columns: ["pitcher_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"v_pitching_stats": {
                  Row: {
                    "bb": number | null,"bf": number | null,"bk": number | null,"er": number | null,"era": number | null,"game_id": string | null,"h": number | null,"ip": number | null,"k": number | null,"outs_recorded": number | null,"pitches": number | null,"player_id": string | null,"r": number | null,"whip": number | null,"wp": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"v_play_by_play": {
                  Row: {
                    "batter_id": string | null,"batting_team_id": string | null,"event_id": string,"event_type": string,"fielding": string | null,"game_id": string,"half": string | null,"inning_number": number | null,"new_position": string | null,"outs_recorded": number | null,"pitcher_id": string | null,"player_in_id": string | null,"player_out_id": string | null,"result": string | null,"runs_scored": number | null,"score_away": number | null,"score_home": number | null,"seq": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "game_events_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "game_events_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "half_innings_batting_team_id_fkey"
      columns: ["batting_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "half_innings_batting_team_id_fkey"
      columns: ["batting_team_id"]
isOneToOne: false
      referencedRelation: "v_standings"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "half_innings_batting_team_id_fkey"
      columns: ["batting_team_id"]
isOneToOne: false
      referencedRelation: "v_team_season_stats"
      referencedColumns: ["team_id"]
    },{
      foreignKeyName: "pitching_appearances_pitcher_id_fkey"
      columns: ["pitcher_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plate_appearances_batter_id_fkey"
      columns: ["batter_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "substitutions_player_in_id_fkey"
      columns: ["player_in_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "substitutions_player_out_id_fkey"
      columns: ["player_out_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"v_play_pitcher": {
                  Row: {
                    "game_id": string,"half_inning_id": string,"pitcher_id": string,"play_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "pitching_appearances_pitcher_id_fkey"
      columns: ["pitcher_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plays_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plays_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    }
                  ]
                },"v_scored_plate_appearances": {
                  Row: {
                    "batter_id": string,"batting_order": number,"created_at": string,"game_id": string,"half_inning_id": string,"id": string,"is_complete": boolean,"pa_number_in_game": number,"pitcher_id": string,"rbi": number,"result": string | null,"result_event_id": string | null,"start_event_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "plate_appearances_batter_id_fkey"
      columns: ["batter_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plate_appearances_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plate_appearances_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "v_game_totals"
      referencedColumns: ["game_id"]
    },{
      foreignKeyName: "plate_appearances_half_inning_id_game_id_fkey"
      columns: ["half_inning_id","game_id"]
isOneToOne: false
      referencedRelation: "half_innings"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "plate_appearances_pitcher_id_fkey"
      columns: ["pitcher_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plate_appearances_result_event_id_fkey"
      columns: ["result_event_id"]
isOneToOne: true
      referencedRelation: "game_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plate_appearances_result_event_id_fkey"
      columns: ["result_event_id"]
isOneToOne: true
      referencedRelation: "v_play_by_play"
      referencedColumns: ["event_id"]
    },{
      foreignKeyName: "plate_appearances_start_event_id_game_id_fkey"
      columns: ["start_event_id","game_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "plate_appearances_start_event_id_game_id_fkey"
      columns: ["start_event_id","game_id"]
isOneToOne: false
      referencedRelation: "v_play_by_play"
      referencedColumns: ["event_id","game_id"]
    }
                  ]
                },"v_season_batting": {
                  Row: {
                    "ab": number | null,"avg": number | null,"bb": number | null,"cs": number | null,"doubles": number | null,"g": number | null,"h": number | null,"hbp": number | null,"hr": number | null,"k": number | null,"league_id": string,"obp": number | null,"ops": number | null,"pa": number | null,"player_id": string | null,"qualified": boolean | null,"rbi": number | null,"sb": number | null,"season_id": string,"sf": number | null,"singles": number | null,"slg": number | null,"team_id": string | null,"triples": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_in_league"
      columns: ["season_id","league_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id","league_id"]
    }
                  ]
                },"v_season_fielding": {
                  Row: {
                    "a": number | null,"e": number | null,"fielding_pct": number | null,"league_id": string,"player_id": string | null,"po": number | null,"season_id": string,"team_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "fielding_credits_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_in_league"
      columns: ["season_id","league_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id","league_id"]
    }
                  ]
                },"v_season_passed_balls": {
                  Row: {
                    "league_id": string,"pb": number | null,"player_id": string,"season_id": string,"team_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_in_league"
      columns: ["season_id","league_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id","league_id"]
    },{
      foreignKeyName: "passed_balls_catcher_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"v_season_pitching": {
                  Row: {
                    "bb": number | null,"bf": number | null,"bk": number | null,"er": number | null,"era": number | null,"g": number | null,"gs": number | null,"h": number | null,"ip": number | null,"k": number | null,"league_id": string,"outs_recorded": number | null,"pitches": number | null,"player_id": string | null,"qualified": boolean | null,"r": number | null,"season_id": string,"team_id": string | null,"whip": number | null,"wp": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "games_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_in_league"
      columns: ["season_id","league_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id","league_id"]
    }
                  ]
                },"v_standings": {
                  Row: {
                    "away_l": number | null,"away_t": number | null,"away_w": number | null,"gb": number | null,"gp": number | null,"home_l": number | null,"home_t": number | null,"home_w": number | null,"l": number | null,"league_id": string,"pct": number | null,"ra": number | null,"rank": number | null,"rs": number | null,"run_diff": number | null,"season_id": string | null,"streak": string | null,"t": number | null,"team_id": string,"w": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "teams_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    }
                  ]
                },"v_team_season_stats": {
                  Row: {
                    "ab": number | null,"avg": number | null,"bb": number | null,"gp": number | null,"h": number | null,"hr": number | null,"k": number | null,"obp": number | null,"ra": number | null,"rs": number | null,"sb": number | null,"season_id": string | null,"slg": number | null,"team_e": number | null,"team_er": number | null,"team_era": number | null,"team_id": string,"team_outs_pitched": number | null,"team_whip": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "_advance_half_if_three_outs":
{ Args: { "p_game_id": string }; Returns: boolean
                           },
"_close_pa":
{ Args: { "p_pa_id": string,"p_rbi"?: number,"p_result": string,"p_result_event_id": string }; Returns: undefined
                           },
"_current_batter":
{ Args: { "p_game_id": string }; Returns: {
              "batting_order": number,"player_id": string
            }[]
                           },
"_current_half":
{ Args: { "p_game_id": string }; Returns: {
              "batting_team_id": string,
"created_at": string,
"fielding_team_id": string,
"game_id": string,
"half": string,
"id": string,
"inning_number": number
            }
                          SetofOptions: {
        from: "*"
        to: "half_innings"
        isOneToOne: true
        isSetofReturn: false
      } },
"_ensure_pa":
{ Args: { "p_game_id": string }; Returns: {
              "batter_id": string,
"batting_order": number,
"created_at": string,
"game_id": string,
"half_inning_id": string,
"id": string,
"is_complete": boolean,
"pa_number_in_game": number,
"pitcher_id": string,
"rbi": number,
"result": string | null,
"result_event_id": string | null,
"start_event_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "plate_appearances"
        isOneToOne: true
        isSetofReturn: false
      } },
"_lineup":
{ Args: { "p_game_id": string,"p_team_id": string }; Returns: {
              "batting_order": number,"player_id": string
            }[]
                           },
"_lineup_slot_after":
{ Args: { "p_game_id": string,"p_offset": number,"p_order": number,"p_team_id": string }; Returns: {
              "batting_order": number,"player_id": string
            }[]
                           },
"_new_event":
{ Args: { "p_event_type": string,"p_game_id": string,"p_half_inning_id": string }; Returns: string
                           },
"_next_seq":
{ Args: { "p_game_id": string }; Returns: number
                           },
"_open_pa":
{ Args: { "p_game_id": string }; Returns: {
              "batter_id": string,
"batting_order": number,
"created_at": string,
"game_id": string,
"half_inning_id": string,
"id": string,
"is_complete": boolean,
"pa_number_in_game": number,
"pitcher_id": string,
"rbi": number,
"result": string | null,
"result_event_id": string | null,
"start_event_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "plate_appearances"
        isOneToOne: true
        isSetofReturn: false
      } },
"_outs":
{ Args: { "p_half_inning_id": string }; Returns: number
                           },
"_pa_count":
{ Args: { "p_pa_id": string }; Returns: {
              "balls": number,"fouls": number,"pitches": number,"strikes": number
            }[]
                           },
"_record_forced_walk":
{ Args: { "p_game_id": string,"p_pa_id": string,"p_result": string }; Returns: string
                           },
"_runners":
{ Args: { "p_game_id": string }; Returns: (string)[]
                           },
"add_lineup_slot":
{ Args: { "p_expected_version": number,"p_game_id": string,"p_team_id": string }; Returns: number
                           },
"archive_season":
{ Args: { "p_archived": boolean,"p_season": string }; Returns: undefined
                           },
"clear_default_lineup":
{ Args: { "p_team_id": string }; Returns: undefined
                           },
"convert_name_only_team":
{ Args: { "p_mappings"?: Json,"p_team": string }; Returns: undefined
                           },
"create_adhoc_game":
{ Args: { "p_away_name"?: string,"p_away_team"?: string,"p_home_name"?: string,"p_home_team"?: string,"p_season": string,"p_venue"?: string }; Returns: string
                           },
"create_email_invites":
{ Args: { "p_emails": (string)[],"p_expires_in"?: string,"p_league": string,"p_role": string }; Returns: {
              "code": string,"email": string,"id": string
            }[]
                           },
"create_invite":
{ Args: { "p_expires_in"?: string,"p_league": string,"p_max_uses"?: number,"p_role": string }; Returns: {
              "code": string,"id": string
            }[]
                           },
"create_league":
{ Args: { "p_name": string,"p_timezone"?: string }; Returns: string
                           },
"end_game":
{ Args: { "p_expected_version"?: number,"p_game_id": string }; Returns: Json
                           },
"game_pitcher_rest":
{ Args: { "p_game_id": string }; Returns: {
              "eligible_on": string,"player_id": string,"team_id": string
            }[]
                           },
"get_game_state":
{ Args: { "p_game_id": string }; Returns: Json
                           },
"invite_preview":
{ Args: { "p_code": string }; Returns: Json
                           },
"league_members":
{ Args: { "p_league": string }; Returns: {
              "display_name": string,"email": string,"is_original_owner": boolean,"my_team_id": string,"role": string,"user_id": string
            }[]
                           },
"light_roster":
{ Args: { "p_team": string }; Returns: {
              "first_name": string,"jersey_number": string,"last_name": string,"last_seen": string,"player_id": string
            }[]
                           },
"my_memberships":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"name_lineup_slot":
{ Args: { "p_expected_version": number,"p_first_name"?: string,"p_game_id": string,"p_jersey"?: string,"p_last_name"?: string,"p_player_id"?: string,"p_slot": number,"p_team_id": string }; Returns: string
                           },
"name_only_placeholders":
{ Args: { "p_team": string }; Returns: {
              "games": number,"player_id": string,"slot": number
            }[]
                           },
"prepare_name_only_lineup":
{ Args: { "p_game_id": string,"p_slots"?: number,"p_team_id": string }; Returns: undefined
                           },
"record_ball_in_play":
{ Args: { "p_advances": Json,"p_batted_ball_type": string,"p_expected_version"?: number,"p_fielding"?: Json,"p_game_id": string,"p_landing_x": number,"p_landing_y": number,"p_rbi"?: number,"p_result": string,"p_zone_x": number,"p_zone_y": number }; Returns: Json
                           },
"record_free_base":
{ Args: { "p_expected_version"?: number,"p_game_id": string,"p_kind": string,"p_zone_x"?: number,"p_zone_y"?: number }; Returns: Json
                           },
"record_pitch":
{ Args: { "p_expected_version"?: number,"p_game_id": string,"p_outcome": string,"p_zone_x"?: number,"p_zone_y"?: number }; Returns: Json
                           },
"record_runner_event":
{ Args: { "p_advances": Json,"p_expected_version"?: number,"p_fielding"?: Json,"p_game_id": string,"p_kind": string }; Returns: Json
                           },
"redeem_invite":
{ Args: { "p_code": string }; Returns: Json
                           },
"remove_league_member":
{ Args: { "p_league": string,"p_user": string }; Returns: undefined
                           },
"revoke_invite":
{ Args: { "p_invite": string }; Returns: undefined
                           },
"save_default_lineup":
{ Args: { "p_slots": Json,"p_team_id": string }; Returns: undefined
                           },
"save_lineup":
{ Args: { "p_expected_slots"?: Json,"p_game_id": string,"p_slots": Json,"p_team_id": string }; Returns: undefined
                           },
"set_current_season":
{ Args: { "p_season": string }; Returns: undefined
                           },
"set_league_role":
{ Args: { "p_league": string,"p_role": string,"p_user": string }; Returns: undefined
                           },
"set_my_team":
{ Args: { "p_league": string,"p_team": string }; Returns: undefined
                           },
"start_game":
{ Args: { "p_game_id": string,"p_rest_override_reason"?: string }; Returns: Json
                           },
"substitute":
{ Args: { "p_expected_version"?: number,"p_game_id": string,"p_new_position"?: string,"p_player_in": string,"p_player_out": string,"p_rest_override_reason"?: string,"p_sub_type": string,"p_team_id": string }; Returns: Json
                           },
"undo_last":
{ Args: { "p_expected_version"?: number,"p_game_id": string }; Returns: Json
                           },
"update_my_profile":
{ Args: { "p_display_name": string }; Returns: undefined
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
