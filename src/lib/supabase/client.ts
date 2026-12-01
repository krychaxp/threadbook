import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import { getSupabaseConfig } from './config';

const sessionUser = new Map<string, string>();

let browserClient: SupabaseClient<Database> | null = null;

export function getSupabaseBrowserClient(): SupabaseClient<Database> | null {
  if (typeof window === 'undefined') return null;

  const config = getSupabaseConfig();
  if (!config) return null;

  if (!browserClient) {
    browserClient = createBrowserClient<Database>(config.url, config.key, {
      auth: {
        // Login tokens use SSR cookies. The SDK's separate user cache stays in RAM.
        userStorage: {
          getItem: (key: string) => sessionUser.get(key) ?? null,
          setItem: (key: string, value: string) => {
            sessionUser.set(key, value);
          },
          removeItem: (key: string) => {
            sessionUser.delete(key);
          },
        },
      },
      cookies: {
        encode: 'tokens-only',
      },
    });
  }

  return browserClient;
}
