import { NextResponse } from 'next/server';
import { getConfiguredSiteOrigin } from '@/lib/siteOrigin';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const DUMMY_ORIGIN = 'https://threadbook.invalid';

function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function sanitizeRedirectPath(
  nextParam: string | null | undefined,
  fallback = '/profile'
): string {
  if (!nextParam) return fallback;
  const trimmed = nextParam.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    hasControlCharacters(trimmed)
  ) {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, DUMMY_ORIGIN);
    if (parsed.origin !== DUMMY_ORIGIN || parsed.pathname.startsWith('//')) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get('code');
  const oauthError = requestUrl.searchParams.get('error');
  const oauthErrorDescription =
    requestUrl.searchParams.get('error_description');
  const nextPath = sanitizeRedirectPath(requestUrl.searchParams.get('next'));
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(
    requestUrl.hostname
  );
  const baseOrigin =
    getConfiguredSiteOrigin() || (isLoopback ? requestUrl.origin : undefined);
  if (!baseOrigin) {
    return new Response('Logowanie wymaga skonfigurowania adresu aplikacji.', {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const buildRedirect = (params: Record<string, string>) => {
    const target = new URL(nextPath, baseOrigin);
    for (const [key, value] of Object.entries(params)) {
      target.searchParams.set(key, value);
    }
    const response = NextResponse.redirect(target);
    response.headers.set(
      'Cache-Control',
      'private, no-cache, no-store, must-revalidate, max-age=0'
    );
    response.headers.set('Expires', '0');
    response.headers.set('Pragma', 'no-cache');
    return response;
  };

  if (oauthError) {
    return buildRedirect({
      auth_error:
        oauthErrorDescription || 'Logowanie przez Google zostało anulowane.',
    });
  }

  if (!code) {
    return buildRedirect({
      auth_error: 'Brak kodu autoryzacji OAuth w odpowiedzi.',
    });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return buildRedirect({
      auth_error: 'Konfiguracja Supabase jest niekompletna.',
    });
  }

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return buildRedirect({
      auth_error: error.message || 'Nie udało się dokończyć logowania.',
    });
  }

  return buildRedirect({ auth: 'ok' });
}
