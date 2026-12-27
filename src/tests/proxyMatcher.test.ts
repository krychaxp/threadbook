// @vitest-environment node
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import { config } from '@/proxy';

function matches(url: string, cookies: Record<string, string> = {}) {
  return unstable_doesMiddlewareMatch({ config, url, cookies });
}

describe('Supabase session refresh matcher', () => {
  const session = { 'sb-example-auth-token': 'session' };

  it('matches only requests carrying a non-empty or chunked Supabase session cookie', () => {
    expect(matches('/')).toBe(false);
    expect(matches('/profile', { theme: 'dark' })).toBe(false);
    expect(matches('/', { 'sb-example-auth-token': '' })).toBe(false);
    expect(
      matches('/auth/callback?code=example', {
        'sb-example-auth-token-code-verifier': 'verifier',
      })
    ).toBe(false);

    expect(matches('/', session)).toBe(true);
    expect(
      matches('/api/push/preferences', {
        'sb-local-host-auth-token.0': 'part1',
        'sb-local-host-auth-token.1': 'part2',
      })
    ).toBe(true);
  });

  it('skips cron and static asset routes even with an active session', () => {
    expect(matches('/api/cron/reading-reminders', session)).toBe(false);
    expect(matches('/api/cron/reading-reminders/', session)).toBe(false);
    expect(matches('/_next/static/chunks/test.js', session)).toBe(false);
    expect(
      matches('/audiobook-runtime/v1/ort-wasm-simd-threaded.wasm', session)
    ).toBe(false);
  });
});
