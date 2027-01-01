
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "ai_inference_usage": {
                  Row: {
                    "created_at": string,"estimated_cost_microusd": number,"id": number,"owner_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"estimated_cost_microusd"?: number,"id"?: never,"owner_id": string
                  }
                  Update: {
                    "created_at"?: string,"estimated_cost_microusd"?: number,"id"?: never,"owner_id"?: string
                  }
                  Relationships: [

                  ]
                },"ai_model_call_usage": {
                  Row: {
                    "actual_cost_microusd": number | null,"created_at": string,"id": number,"input_tokens": number | null,"model": string,"output_tokens": number | null,"owner_id": string,"prompt_chars": number,"reserved_cost_microusd": number,"settled_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actual_cost_microusd"?: number | null,"created_at"?: string,"id"?: never,"input_tokens"?: number | null,"model": string,"output_tokens"?: number | null,"owner_id": string,"prompt_chars": number,"reserved_cost_microusd": number,"settled_at"?: string | null
                  }
                  Update: {
                    "actual_cost_microusd"?: number | null,"created_at"?: string,"id"?: never,"input_tokens"?: number | null,"model"?: string,"output_tokens"?: number | null,"owner_id"?: string,"prompt_chars"?: number,"reserved_cost_microusd"?: number,"settled_at"?: string | null
                  }
                  Relationships: [

                  ]
                },"project_tasks": {
                  Row: {
                    "completed_at": string | null,"created_at": string,"due_date": string | null,"id": string,"owner_id": string,"phase_id": string,"position": number,"status": string,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "completed_at"?: string | null,"created_at"?: string,"due_date"?: string | null,"id"?: string,"owner_id": string,"phase_id": string,"position": number,"status"?: string,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "completed_at"?: string | null,"created_at"?: string,"due_date"?: string | null,"id"?: string,"owner_id"?: string,"phase_id"?: string,"position"?: number,"status"?: string,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_tasks_phase_owner_fkey"
      columns: ["phase_id","owner_id"]
isOneToOne: false
      referencedRelation: "roadmap_phases"
      referencedColumns: ["id","owner_id"]
    }
                  ]
                },"projects": {
                  Row: {
                    "approved_at": string,"approved_brief": NonNullable<Json>,"created_at": string,"id": string,"name": string,"owner_id": string,"source_revision": number,"source_session_id": string,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string,"approved_brief": NonNullable<Json>,"created_at"?: string,"id"?: string,"name": string,"owner_id": string,"source_revision": number,"source_session_id": string,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "approved_at"?: string,"approved_brief"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"name"?: string,"owner_id"?: string,"source_revision"?: number,"source_session_id"?: string,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "projects_source_session_owner_fkey"
      columns: ["source_session_id","owner_id"]
isOneToOne: false
      referencedRelation: "wizard_sessions"
      referencedColumns: ["id","owner_id"]
    }
                  ]
                },"roadmap_phases": {
                  Row: {
                    "created_at": string,"id": string,"owner_id": string,"position": number,"project_id": string,"status": string,"target_date": string | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"owner_id": string,"position": number,"project_id": string,"status"?: string,"target_date"?: string | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"owner_id"?: string,"position"?: number,"project_id"?: string,"status"?: string,"target_date"?: string | null,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "roadmap_phases_project_owner_fkey"
      columns: ["project_id","owner_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","owner_id"]
    }
                  ]
                },"strategy_workspaces": {
                  Row: {
                    "owner_id": string,"revision": number,"state": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "owner_id": string,"revision"?: number,"state": NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "owner_id"?: string,"revision"?: number,"state"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [

                  ]
                },"wizard_answers": {
                  Row: {
                    "answers": NonNullable<Json>,"created_at": string,"id": string,"owner_id": string,"session_id": string,"step": number,"suggestions": Json | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answers": NonNullable<Json>,"created_at"?: string,"id"?: string,"owner_id": string,"session_id": string,"step": number,"suggestions"?: Json | null,"updated_at"?: string
                  }
                  Update: {
                    "answers"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"owner_id"?: string,"session_id"?: string,"step"?: number,"suggestions"?: Json | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "wizard_answers_session_owner_fkey"
      columns: ["session_id","owner_id"]
isOneToOne: false
      referencedRelation: "wizard_sessions"
      referencedColumns: ["id","owner_id"]
    }
                  ]
                },"wizard_sessions": {
                  Row: {
                    "approved_at": string | null,"created_at": string,"current_step": number,"id": string,"owner_id": string,"review_snapshot": Json | null,"reviewed_revision": number | null,"revision": number,"schema_version": number,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"created_at"?: string,"current_step"?: number,"id"?: string,"owner_id": string,"review_snapshot"?: Json | null,"reviewed_revision"?: number | null,"revision"?: number,"schema_version"?: number,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "approved_at"?: string | null,"created_at"?: string,"current_step"?: number,"id"?: string,"owner_id"?: string,"review_snapshot"?: Json | null,"reviewed_revision"?: number | null,"revision"?: number,"schema_version"?: number,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "approve_wizard":
{ Args: { "p_expected_reviewed_revision"?: number,"p_expected_revision": number,"p_session_id": string }; Returns: Json
                           },
"get_strategy_workspace":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"prepare_review":
{ Args: { "p_expected_revision": number,"p_session_id": string }; Returns: Json
                           },
"reserve_ai_inference":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"reserve_ai_model_call":
{ Args: { "p_model": string,"p_owner_id": string,"p_prompt_chars": number }; Returns: Json
                           },
"save_strategy_workspace":
{ Args: { "p_expected_revision": number,"p_state": Json }; Returns: Json
                           },
"save_wizard_step":
{ Args: { "p_answers": Json,"p_expected_revision": number,"p_session_id": string,"p_step": number,"p_suggestions"?: Json }; Returns: Json
                           },
"settle_ai_model_call":
{ Args: { "p_call_id": number,"p_input_tokens": number,"p_output_tokens": number,"p_owner_id": string }; Returns: Json
                           },
"start_wizard":
{ Args: { "p_session_id"?: string }; Returns: Json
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
  "public": {
          Enums: {
            
          }
        }
} as const
