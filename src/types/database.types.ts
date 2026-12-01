export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          last_used_at: string
          p256dh: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          last_used_at?: string
          p256dh: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          last_used_at?: string
          p256dh?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      reading_activity_days: {
        Row: {
          activity_date: string
          first_read_hour: number | null
          goal_met: boolean
          pages_read: number
          posts_read: number
          updated_at: string
          user_id: string
        }
        Insert: {
          activity_date: string
          first_read_hour?: number | null
          goal_met?: boolean
          pages_read?: number
          posts_read?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          activity_date?: string
          first_read_hour?: number | null
          goal_met?: boolean
          pages_read?: number
          posts_read?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_books: {
        Row: {
          author: string
          book_id: string
          bookmarked_indices: number[]
          cover_color: string
          created_at: number
          file_hash: string
          file_size: number
          format: string
          last_read_at: number
          notes: Json
          original_bookmarked_pages: number[]
          original_page_count: number | null
          original_read_pages: number[]
          preferred_view: string | null
          read_indices: number[]
          storage_path: string
          storage_ready: boolean
          title: string
          total_posts: number
          updated_at: string
          user_id: string
        }
        Insert: {
          author: string
          book_id: string
          bookmarked_indices?: number[]
          cover_color?: string
          created_at: number
          file_hash: string
          file_size: number
          format: string
          last_read_at: number
          notes?: Json
          original_bookmarked_pages?: number[]
          original_page_count?: number | null
          original_read_pages?: number[]
          preferred_view?: string | null
          read_indices?: number[]
          storage_path: string
          storage_ready?: boolean
          title: string
          total_posts?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          author?: string
          book_id?: string
          bookmarked_indices?: number[]
          cover_color?: string
          created_at?: number
          file_hash?: string
          file_size?: number
          format?: string
          last_read_at?: number
          notes?: Json
          original_bookmarked_pages?: number[]
          original_page_count?: number | null
          original_read_pages?: number[]
          preferred_view?: string | null
          read_indices?: number[]
          storage_path?: string
          storage_ready?: boolean
          title?: string
          total_posts?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_notification_preferences: {
        Row: {
          enabled: boolean
          enabled_at: string | null
          last_notified_at: string | null
          last_notified_local_date: string | null
          last_rescue_notified_at: string | null
          last_rescue_notified_local_date: string | null
          reminder_hour: number
          schedule_mode: string
          timezone: string
          updated_at: string
          user_id: string
        }
        Insert: {
          enabled?: boolean
          enabled_at?: string | null
          last_notified_at?: string | null
          last_notified_local_date?: string | null
          last_rescue_notified_at?: string | null
          last_rescue_notified_local_date?: string | null
          reminder_hour?: number
          schedule_mode?: string
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          enabled?: boolean
          enabled_at?: string | null
          last_notified_at?: string | null
          last_notified_local_date?: string | null
          last_rescue_notified_at?: string | null
          last_rescue_notified_local_date?: string | null
          reminder_hour?: number
          schedule_mode?: string
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_settings: {
        Row: {
          settings: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          settings?: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          settings?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_request_quota: {
        Args: { p_operation: string; p_user_id: string }
        Returns: boolean
      }
      claim_daily_reading_reminder: {
        Args: {
          p_local_today: string
          p_now: string
          p_user_id: string
        }
        Returns: string | null
      }
      compute_auto_reminder_hour: {
        Args: { p_reference_date?: string; p_user_id: string }
        Returns: {
          effective_hour: number
          sample_days: number
        }[]
      }
      get_due_reminder_candidates: {
        Args: { p_now?: string }
        Returns: {
          current_streak: number
          days_inactive: number
          last_book_id: string | null
          last_book_title: string | null
          local_today: string
          subscriptions: Json
          user_id: string
        }[]
      }
      get_due_smart_reminder_candidates: {
        Args: { p_now?: string }
        Returns: {
          current_streak: number
          days_inactive: number
          last_book_id: string | null
          last_book_title: string | null
          local_today: string
          reminder_kind: string
          subscriptions: Json
          user_id: string
        }[]
      }
      mutate_book: {
        Args: { p_action: string; p_book_id: string; p_payload?: Json }
        Returns: Json
      }
      patch_reader_settings: { Args: { p_patch: Json }; Returns: Json }
      resolve_valid_timezone: { Args: { p_tz: string }; Returns: string }
      upsert_push_subscription: {
        Args: {
          p_auth: string
          p_endpoint: string
          p_p256dh: string
          p_user_agent?: string | null
        }
        Returns: string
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

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
