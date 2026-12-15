// @vitest-environment node
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import { config } from '@/proxy';

function matches(url: string, cookies: Record<string, string> = {}) {
  return unstable_doesMiddlewareMatch({ config, url, cookies });
}

describe('Supabase session refresh matcher', () => {
  const session = { 'sb-example-auth-token': 'session' };

  it('skips guests, unrelated cookies and PKCE without a session', () => {
    expect(matches('/')).toBe(false);
    expect(matches('/profile', { theme: 'dark', analytics: '1' })).toBe(false);
    expect(matches('/', { 'sb-example-auth-token': '' })).toBe(false);
    expect(
      matches('/auth/callback?code=example', {
        'sb-example-auth-token-code-verifier': 'verifier',
      })
    ).toBe(false);
  });

  it.each(['/', '/profile', '/api/push/preferences', '/auth/callback'])(
    'refreshes sessions on %s including chunked cookies',
    (url) => {
      expect(matches(url, session)).toBe(true);
      expect(
        matches(url, {
          theme: 'dark',
          'sb-local-host-auth-token.0': 'part1',
          'sb-local-host-auth-token.1': 'part2',
          analytics: '1',
        })
      ).toBe(true);
    }
  );

  it.each([
    '/api/cron/reading-reminders',
    '/api/cron/reading-reminders/',
    '/_next/static/chunks/test.js',
    '/_next/image?url=/og-image.png',
    '/audiobook-runtime/v1/ort-wasm-simd-threaded.wasm',
    '/third-party/wilga-notice.txt',
    '/pdf.worker.min.mjs',
    '/push-sw.js',
    '/sw.js',
    '/manifest.webmanifest',
    '/icons/icon.svg',
    '/og-image.png',
    '/favicon.ico',
  ])('skips %s even with a session', (url) => {
    expect(matches(url, session)).toBe(false);
  });
});
