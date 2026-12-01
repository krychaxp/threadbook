import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import { env } from '@/utils/env';

export function createSupabaseAdminClient(): SupabaseClient<Database> | null {
  const isTest = process.env.NODE_ENV === 'test';
  const url = (
    isTest ? process.env.NEXT_PUBLIC_SUPABASE_URL : env.NEXT_PUBLIC_SUPABASE_URL
  )?.trim();
  const serviceRoleKey = (
    isTest
      ? process.env.SUPABASE_SERVICE_ROLE_KEY
      : env.SUPABASE_SERVICE_ROLE_KEY
  )?.trim();

  if (!url || !serviceRoleKey) return null;

  return createClient<Database>(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
    },
  });
}
