import { env } from '@/utils/env';

export interface SupabaseEnvConfig {
  url: string;
  key: string;
}

export function getSupabaseConfig(): SupabaseEnvConfig | null {
  const isTest = process.env.NODE_ENV === 'test';
  const url = (
    isTest ? process.env.NEXT_PUBLIC_SUPABASE_URL : env.NEXT_PUBLIC_SUPABASE_URL
  )?.trim();
  const publishableKey = (
    isTest
      ? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
      : env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  )?.trim();
  const anonKey = (
    isTest
      ? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
      : env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  const key = publishableKey || anonKey;

  if (!url || !key) return null;
  return { url, key };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}
