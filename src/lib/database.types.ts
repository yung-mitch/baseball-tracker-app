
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
                    "created_at": string,"credit_type": string,"error_type": string | null,"id": string,"owner_id": string,"play_id": string,"player_id": string,"position": string,"sequence": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"credit_type": string,"error_type"?: string | null,"id"?: string,"owner_id": string,"play_id": string,"player_id": string,"position": string,"sequence": number
                  }
                  Update: {
                    "created_at"?: string,"credit_type"?: string,"error_type"?: string | null,"id"?: string,"owner_id"?: string,"play_id"?: string,"player_id"?: string,"position"?: string,"sequence"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "fielding_credits_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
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
                    "corrects_event_id": string | null,"created_by": string | null,"event_type": string,"game_id": string,"half_inning_id": string | null,"id": string,"owner_id": string,"recorded_at": string,"seq": number,"undone_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "corrects_event_id"?: string | null,"created_by"?: string | null,"event_type": string,"game_id": string,"half_inning_id"?: string | null,"id"?: string,"owner_id": string,"recorded_at"?: string,"seq": number,"undone_at"?: string | null
                  }
                  Update: {
                    "corrects_event_id"?: string | null,"created_by"?: string | null,"event_type"?: string,"game_id"?: string,"half_inning_id"?: string | null,"id"?: string,"owner_id"?: string,"recorded_at"?: string,"seq"?: number,"undone_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "game_events_corrects_event_id_fkey"
      columns: ["corrects_event_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id"]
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
      foreignKeyName: "game_events_half_inning_id_game_id_fkey"
      columns: ["half_inning_id","game_id"]
isOneToOne: false
      referencedRelation: "half_innings"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "game_events_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"games": {
                  Row: {
                    "away_team_id": string,"created_at": string,"deleted_at": string | null,"home_team_id": string,"id": string,"owner_id": string,"ruleset_snapshot": NonNullable<Json>,"scheduled_at": string | null,"season_id": string | null,"status": string,"updated_at": string,"venue": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "away_team_id": string,"created_at"?: string,"deleted_at"?: string | null,"home_team_id": string,"id"?: string,"owner_id": string,"ruleset_snapshot": NonNullable<Json>,"scheduled_at"?: string | null,"season_id"?: string | null,"status"?: string,"updated_at"?: string,"venue"?: string | null
                  }
                  Update: {
                    "away_team_id"?: string,"created_at"?: string,"deleted_at"?: string | null,"home_team_id"?: string,"id"?: string,"owner_id"?: string,"ruleset_snapshot"?: NonNullable<Json>,"scheduled_at"?: string | null,"season_id"?: string | null,"status"?: string,"updated_at"?: string,"venue"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "games_away_team_id_fkey"
      columns: ["away_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_home_team_id_fkey"
      columns: ["home_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "games_season_id_fkey"
      columns: ["season_id"]
isOneToOne: false
      referencedRelation: "seasons"
      referencedColumns: ["id"]
    }
                  ]
                },"half_innings": {
                  Row: {
                    "batting_team_id": string,"created_at": string,"fielding_team_id": string,"game_id": string,"half": string,"id": string,"inning_number": number,"owner_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batting_team_id": string,"created_at"?: string,"fielding_team_id": string,"game_id": string,"half": string,"id"?: string,"inning_number": number,"owner_id": string
                  }
                  Update: {
                    "batting_team_id"?: string,"created_at"?: string,"fielding_team_id"?: string,"game_id"?: string,"half"?: string,"id"?: string,"inning_number"?: number,"owner_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "half_innings_batting_team_id_fkey"
      columns: ["batting_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "half_innings_fielding_team_id_fkey"
      columns: ["fielding_team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "half_innings_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "half_innings_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"hit_locations": {
                  Row: {
                    "created_at": string,"distance_ft": number | null,"id": string,"landing_x": number,"landing_y": number,"owner_id": string,"play_id": string,"stroke_path": Json | null,"trajectory": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"distance_ft"?: number | null,"id"?: string,"landing_x": number,"landing_y": number,"owner_id": string,"play_id": string,"stroke_path"?: Json | null,"trajectory": string
                  }
                  Update: {
                    "created_at"?: string,"distance_ft"?: number | null,"id"?: string,"landing_x"?: number,"landing_y"?: number,"owner_id"?: string,"play_id"?: string,"stroke_path"?: Json | null,"trajectory"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "hit_locations_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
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
                },"leagues": {
                  Row: {
                    "created_at": string,"deleted_at": string | null,"id": string,"name": string,"owner_id": string,"ruleset_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"name": string,"owner_id": string,"ruleset_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"name"?: string,"owner_id"?: string,"ruleset_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "leagues_owner_id_fkey"
      columns: ["owner_id"]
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
                    "batting_order": number,"created_at": string,"fielding_position": string,"game_id": string,"id": string,"owner_id": string,"player_id": string,"team_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batting_order": number,"created_at"?: string,"fielding_position": string,"game_id": string,"id"?: string,"owner_id": string,"player_id": string,"team_id": string,"updated_at"?: string
                  }
                  Update: {
                    "batting_order"?: number,"created_at"?: string,"fielding_position"?: string,"game_id"?: string,"id"?: string,"owner_id"?: string,"player_id"?: string,"team_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lineup_slots_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lineup_slots_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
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
    }
                  ]
                },"pitches": {
                  Row: {
                    "balls_before": number,"created_at": string,"event_id": string,"id": string,"outcome": string,"owner_id": string,"pitch_number": number,"plate_appearance_id": string,"strikes_before": number,"zone_x": number | null,"zone_y": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "balls_before": number,"created_at"?: string,"event_id": string,"id"?: string,"outcome": string,"owner_id": string,"pitch_number": number,"plate_appearance_id": string,"strikes_before": number,"zone_x"?: number | null,"zone_y"?: number | null
                  }
                  Update: {
                    "balls_before"?: number,"created_at"?: string,"event_id"?: string,"id"?: string,"outcome"?: string,"owner_id"?: string,"pitch_number"?: number,"plate_appearance_id"?: string,"strikes_before"?: number,"zone_x"?: number | null,"zone_y"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "pitches_event_id_fkey"
      columns: ["event_id"]
isOneToOne: true
      referencedRelation: "game_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitches_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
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
                    "created_at": string,"entered_event_id": string,"entered_in_inning": number,"exited_event_id": string | null,"game_id": string,"id": string,"owner_id": string,"pitcher_id": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"entered_event_id": string,"entered_in_inning": number,"exited_event_id"?: string | null,"game_id": string,"id"?: string,"owner_id": string,"pitcher_id": string,"team_id": string
                  }
                  Update: {
                    "created_at"?: string,"entered_event_id"?: string,"entered_in_inning"?: number,"exited_event_id"?: string | null,"game_id"?: string,"id"?: string,"owner_id"?: string,"pitcher_id"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pitching_appearances_entered_event_id_fkey"
      columns: ["entered_event_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_exited_event_id_fkey"
      columns: ["exited_event_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pitching_appearances_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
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
    }
                  ]
                },"plate_appearances": {
                  Row: {
                    "batter_id": string,"batting_order": number,"created_at": string,"game_id": string,"half_inning_id": string,"id": string,"is_complete": boolean,"owner_id": string,"pa_number_in_game": number,"pitcher_id": string,"rbi": number,"result": string | null,"result_event_id": string | null,"start_event_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batter_id": string,"batting_order": number,"created_at"?: string,"game_id": string,"half_inning_id": string,"id"?: string,"is_complete"?: boolean,"owner_id": string,"pa_number_in_game": number,"pitcher_id": string,"rbi"?: number,"result"?: string | null,"result_event_id"?: string | null,"start_event_id": string
                  }
                  Update: {
                    "batter_id"?: string,"batting_order"?: number,"created_at"?: string,"game_id"?: string,"half_inning_id"?: string,"id"?: string,"is_complete"?: boolean,"owner_id"?: string,"pa_number_in_game"?: number,"pitcher_id"?: string,"rbi"?: number,"result"?: string | null,"result_event_id"?: string | null,"start_event_id"?: string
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
      foreignKeyName: "plate_appearances_half_inning_id_game_id_fkey"
      columns: ["half_inning_id","game_id"]
isOneToOne: false
      referencedRelation: "half_innings"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "plate_appearances_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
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
      foreignKeyName: "plate_appearances_start_event_id_game_id_fkey"
      columns: ["start_event_id","game_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id","game_id"]
    }
                  ]
                },"players": {
                  Row: {
                    "bats": string | null,"birthdate": string | null,"created_at": string,"deleted_at": string | null,"first_name": string,"id": string,"last_name": string,"owner_id": string,"throws": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bats"?: string | null,"birthdate"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"first_name": string,"id"?: string,"last_name": string,"owner_id": string,"throws"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "bats"?: string | null,"birthdate"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"first_name"?: string,"id"?: string,"last_name"?: string,"owner_id"?: string,"throws"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "players_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"plays": {
                  Row: {
                    "batted_ball_type": string | null,"created_at": string,"event_id": string,"game_id": string,"id": string,"outs_recorded": number,"owner_id": string,"plate_appearance_id": string | null,"play_type": string,"runs_scored": number
                  }
                  ComputedFields: never
                  Insert: {
                    "batted_ball_type"?: string | null,"created_at"?: string,"event_id": string,"game_id": string,"id"?: string,"outs_recorded"?: number,"owner_id": string,"plate_appearance_id"?: string | null,"play_type": string,"runs_scored"?: number
                  }
                  Update: {
                    "batted_ball_type"?: string | null,"created_at"?: string,"event_id"?: string,"game_id"?: string,"id"?: string,"outs_recorded"?: number,"owner_id"?: string,"plate_appearance_id"?: string | null,"play_type"?: string,"runs_scored"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "plays_event_id_game_id_fkey"
      columns: ["event_id","game_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "plays_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "plays_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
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
                    "created_at": string,"display_name": string | null,"id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name"?: string | null,"id": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string | null,"id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"roster_entries": {
                  Row: {
                    "active": boolean,"created_at": string,"deleted_at": string | null,"id": string,"jersey_number": string | null,"owner_id": string,"player_id": string,"primary_position": string | null,"season_id": string,"team_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"jersey_number"?: string | null,"owner_id": string,"player_id": string,"primary_position"?: string | null,"season_id": string,"team_id": string,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"jersey_number"?: string | null,"owner_id"?: string,"player_id"?: string,"primary_position"?: string | null,"season_id"?: string,"team_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "roster_entries_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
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
    }
                  ]
                },"rulesets": {
                  Row: {
                    "continuous_batting_order": boolean,"courtesy_runner_allowed": boolean,"created_at": string,"deleted_at": string | null,"dh_allowed": boolean,"id": string,"max_pitches_per_outing": number | null,"mercy_after_inning": number | null,"mercy_rule_enabled": boolean,"mercy_run_differential": number | null,"name": string,"owner_id": string,"pitch_count_rest_rules": NonNullable<Json>,"regulation_innings": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "continuous_batting_order"?: boolean,"courtesy_runner_allowed"?: boolean,"created_at"?: string,"deleted_at"?: string | null,"dh_allowed"?: boolean,"id"?: string,"max_pitches_per_outing"?: number | null,"mercy_after_inning"?: number | null,"mercy_rule_enabled"?: boolean,"mercy_run_differential"?: number | null,"name": string,"owner_id": string,"pitch_count_rest_rules"?: NonNullable<Json>,"regulation_innings"?: number,"updated_at"?: string
                  }
                  Update: {
                    "continuous_batting_order"?: boolean,"courtesy_runner_allowed"?: boolean,"created_at"?: string,"deleted_at"?: string | null,"dh_allowed"?: boolean,"id"?: string,"max_pitches_per_outing"?: number | null,"mercy_after_inning"?: number | null,"mercy_rule_enabled"?: boolean,"mercy_run_differential"?: number | null,"name"?: string,"owner_id"?: string,"pitch_count_rest_rules"?: NonNullable<Json>,"regulation_innings"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "rulesets_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"runner_advances": {
                  Row: {
                    "advance_reason": string,"created_at": string,"from_base": number,"id": string,"is_out": boolean,"out_number": number | null,"owner_id": string,"play_id": string,"runner_id": string,"to_base": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "advance_reason": string,"created_at"?: string,"from_base": number,"id"?: string,"is_out"?: boolean,"out_number"?: number | null,"owner_id": string,"play_id": string,"runner_id": string,"to_base"?: number | null
                  }
                  Update: {
                    "advance_reason"?: string,"created_at"?: string,"from_base"?: number,"id"?: string,"is_out"?: boolean,"out_number"?: number | null,"owner_id"?: string,"play_id"?: string,"runner_id"?: string,"to_base"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "runner_advances_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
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
                    "created_at": string,"deleted_at": string | null,"ends_on": string | null,"id": string,"league_id": string | null,"name": string,"owner_id": string,"starts_on": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"ends_on"?: string | null,"id"?: string,"league_id"?: string | null,"name": string,"owner_id": string,"starts_on"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"ends_on"?: string | null,"id"?: string,"league_id"?: string | null,"name"?: string,"owner_id"?: string,"starts_on"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "seasons_league_id_fkey"
      columns: ["league_id"]
isOneToOne: false
      referencedRelation: "leagues"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "seasons_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"substitutions": {
                  Row: {
                    "batting_order": number | null,"created_at": string,"event_id": string,"game_id": string,"id": string,"new_position": string | null,"owner_id": string,"player_in_id": string,"player_out_id": string | null,"sub_type": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batting_order"?: number | null,"created_at"?: string,"event_id": string,"game_id": string,"id"?: string,"new_position"?: string | null,"owner_id": string,"player_in_id": string,"player_out_id"?: string | null,"sub_type": string,"team_id": string
                  }
                  Update: {
                    "batting_order"?: number | null,"created_at"?: string,"event_id"?: string,"game_id"?: string,"id"?: string,"new_position"?: string | null,"owner_id"?: string,"player_in_id"?: string,"player_out_id"?: string | null,"sub_type"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "substitutions_event_id_game_id_fkey"
      columns: ["event_id","game_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "substitutions_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "substitutions_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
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
    },{
      foreignKeyName: "substitutions_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"teams": {
                  Row: {
                    "created_at": string,"deleted_at": string | null,"id": string,"name": string,"owner_id": string,"short_name": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"name": string,"owner_id": string,"short_name"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"name"?: string,"owner_id"?: string,"short_name"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "teams_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "v_batting_stats": {
                  Row: {
                    "ab": number | null,"avg": number | null,"bb": number | null,"doubles": number | null,"game_id": string | null,"h": number | null,"hbp": number | null,"hr": number | null,"k": number | null,"obp": number | null,"ops": number | null,"owner_id": string | null,"pa": number | null,"player_id": string | null,"rbi": number | null,"sf": number | null,"singles": number | null,"slg": number | null,"triples": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "plate_appearances_batter_id_fkey"
      columns: ["player_id"]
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
      foreignKeyName: "plate_appearances_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"v_fielding_stats": {
                  Row: {
                    "a": number | null,"e": number | null,"fielding_pct": number | null,"game_id": string | null,"owner_id": string | null,"player_id": string | null,"po": number | null,"position": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "fielding_credits_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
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
    }
                  ]
                },"v_linescore": {
                  Row: {
                    "batting_team_id": string | null,"errors": number | null,"game_id": string | null,"half": string | null,"hits": number | null,"inning_number": number | null,"owner_id": string | null,"runs": number | null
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
      foreignKeyName: "half_innings_game_id_fkey"
      columns: ["game_id"]
isOneToOne: false
      referencedRelation: "games"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "half_innings_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"v_pitcher_workload": {
                  Row: {
                    "eligible_to_pitch_on": string | null,"game_date": string | null,"game_id": string | null,"owner_id": string | null,"pitcher_id": string | null,"pitches_thrown": number | null,"rest_days_required": number | null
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
      foreignKeyName: "pitching_appearances_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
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
                    "bb": number | null,"bf": number | null,"er": number | null,"era": number | null,"game_id": string | null,"h": number | null,"ip": number | null,"k": number | null,"outs_recorded": number | null,"owner_id": string | null,"pitches": number | null,"player_id": string | null,"r": number | null,"whip": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"v_play_pitcher": {
                  Row: {
                    "game_id": string | null,"half_inning_id": string | null,"owner_id": string | null,"pitcher_id": string | null,"play_id": string | null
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
      foreignKeyName: "plays_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"v_scored_plate_appearances": {
                  Row: {
                    "batter_id": string | null,"batting_order": number | null,"created_at": string | null,"game_id": string | null,"half_inning_id": string | null,"id": string | null,"is_complete": boolean | null,"owner_id": string | null,"pa_number_in_game": number | null,"pitcher_id": string | null,"rbi": number | null,"result": string | null,"result_event_id": string | null,"start_event_id": string | null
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
      foreignKeyName: "plate_appearances_half_inning_id_game_id_fkey"
      columns: ["half_inning_id","game_id"]
isOneToOne: false
      referencedRelation: "half_innings"
      referencedColumns: ["id","game_id"]
    },{
      foreignKeyName: "plate_appearances_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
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
      foreignKeyName: "plate_appearances_start_event_id_game_id_fkey"
      columns: ["start_event_id","game_id"]
isOneToOne: false
      referencedRelation: "game_events"
      referencedColumns: ["id","game_id"]
    }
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
"inning_number": number,
"owner_id": string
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
"owner_id": string,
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
"owner_id": string,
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
"end_game":
{ Args: { "p_game_id": string }; Returns: Json
                           },
"get_game_state":
{ Args: { "p_game_id": string }; Returns: Json
                           },
"record_ball_in_play":
{ Args: { "p_advances": Json,"p_batted_ball_type": string,"p_game_id": string,"p_landing_x": number,"p_landing_y": number,"p_rbi"?: number,"p_result": string,"p_zone_x": number,"p_zone_y": number }; Returns: Json
                           },
"record_free_base":
{ Args: { "p_game_id": string,"p_kind": string,"p_zone_x"?: number,"p_zone_y"?: number }; Returns: Json
                           },
"record_pitch":
{ Args: { "p_game_id": string,"p_outcome": string,"p_zone_x"?: number,"p_zone_y"?: number }; Returns: Json
                           },
"start_game":
{ Args: { "p_game_id": string }; Returns: Json
                           },
"substitute":
{ Args: { "p_game_id": string,"p_new_position"?: string,"p_player_in": string,"p_player_out": string,"p_sub_type": string,"p_team_id": string }; Returns: Json
                           },
"undo_last":
{ Args: { "p_game_id": string }; Returns: Json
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
