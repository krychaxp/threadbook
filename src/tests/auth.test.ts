import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GET as authCallbackGet,
  sanitizeRedirectPath,
} from '../app/auth/callback/route';

const mockExchangeCodeForSession = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: {
      exchangeCodeForSession: mockExchangeCodeForSession,
    },
  })),
}));

beforeEach(() => {
  mockExchangeCodeForSession.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/auth/callback route', () => {
  it('sanitizes redirect paths to prevent open redirects', () => {
    expect(sanitizeRedirectPath('/profile')).toBe('/profile');
    expect(sanitizeRedirectPath('/?tab=1')).toBe('/?tab=1');
    expect(sanitizeRedirectPath('https://evil.example')).toBe('/profile');
    expect(sanitizeRedirectPath('//evil.example')).toBe('/profile');
    expect(sanitizeRedirectPath('/\t/external.example')).toBe('/profile');
    expect(sanitizeRedirectPath('/\n/external.example')).toBe('/profile');
    expect(sanitizeRedirectPath('/\\evil')).toBe('/profile');
    expect(sanitizeRedirectPath(null)).toBe('/profile');
  });

  it('exchanges PKCE code, blocks encoded tab open redirects, and disables caching', async () => {
    mockExchangeCodeForSession.mockResolvedValue({ error: null });

    const response = await authCallbackGet(
      new Request(
        'http://localhost:3000/auth/callback?code=abc123&next=%2F%09%2Fexternal.example'
      )
    );

    expect(mockExchangeCodeForSession).toHaveBeenCalledWith('abc123');
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/profile?auth=ok'
    );
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('uses the configured origin regardless of forwarded headers', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://reader.example');
    mockExchangeCodeForSession.mockResolvedValue({ error: null });
    const response = await authCallbackGet(
      new Request('https://deploy.example/auth/callback?code=abc123', {
        headers: {
          'x-forwarded-host': 'untrusted.example',
          'x-forwarded-proto': 'http',
        },
      })
    );

    expect(response.headers.get('location')).toBe(
      'https://reader.example/profile?auth=ok'
    );
  });

  it('redirects with auth_error when OAuth returns an error or code exchange fails', async () => {
    const denied = await authCallbackGet(
      new Request(
        'http://localhost:3000/auth/callback?error=access_denied&error_description=Anulowano'
      )
    );
    expect(denied.headers.get('location')).toBe(
      'http://localhost:3000/profile?auth_error=Anulowano'
    );

    mockExchangeCodeForSession.mockResolvedValue({
      error: { message: 'Invalid grant' },
    });
    const failed = await authCallbackGet(
      new Request('http://localhost:3000/auth/callback?code=bad')
    );
    expect(failed.headers.get('location')).toBe(
      'http://localhost:3000/profile?auth_error=Invalid+grant'
    );
  });
});
