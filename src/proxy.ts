import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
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

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|sw.js|push-sw.js|pdf.worker.min.mjs|manifest.webmanifest|icons/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
