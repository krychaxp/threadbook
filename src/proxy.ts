import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest, type ProxyConfig } from 'next/server';
import type { Database } from '@/types/database.types';
import { getSupabaseConfig } from './lib/supabase/config';

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const config = getSupabaseConfig();
  if (!config) {
    return supabaseResponse;
  }

  const appliedHeaders = new Map<string, string>();
  const appliedCookies = new Map<
    string,
    {
      name: string;
      value: string;
      options: Parameters<typeof supabaseResponse.cookies.set>[2];
    }
  >();

  const supabase = createServerClient<Database>(config.url, config.key, {
    cookies: {
      encode: 'tokens-only',
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value, options } of cookiesToSet) {
          request.cookies.set(name, value);
          appliedCookies.set(name, { name, value, options });
        }
        for (const [key, value] of Object.entries(headers ?? {})) {
          appliedHeaders.set(key, value);
        }
        supabaseResponse = NextResponse.next({ request });
        for (const { name, value, options } of appliedCookies.values()) {
          supabaseResponse.cookies.set(name, value, options);
        }
        for (const [key, value] of appliedHeaders.entries()) {
          supabaseResponse.headers.set(key, value);
        }
      },
    },
  });

  // Refresh the auth token if needed; errors are ignored so offline/anonymous use never breaks.
  await supabase.auth.getClaims().catch(() => null);

  return supabaseResponse;
}

export const config: ProxyConfig = {
  matcher: [
    {
      // The reminder endpoint authenticates with CRON_SECRET, never a user session.
      source:
        '/((?!api/cron/reading-reminders(?:/|$)|_next/static|_next/image|icons/|audiobook-runtime/|third-party/|.*\\.(?:js|mjs|wasm|webmanifest|svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)',
      // Match Supabase session cookies (including chunks) before invoking Proxy.
      // A PKCE code verifier alone is handled by the OAuth callback.
      has: [
        {
          type: 'header',
          key: 'cookie',
          value:
            '(?:.*;\\s*)?sb-[a-zA-Z0-9-]+-auth-token(?:\\.\\d+)?=[^;]+(?:;.*)?',
        },
      ],
    },
  ],
};
