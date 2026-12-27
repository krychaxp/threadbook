import { expect, it, vi } from 'vitest';

it('allows Fast Refresh in development but only WASM evaluation in production', async () => {
  async function policy(mode: 'development' | 'production') {
    vi.stubEnv('NODE_ENV', mode);
    vi.stubEnv('VERCEL', mode === 'production' ? '1' : '');
    vi.resetModules();
    const { SECURITY_HEADERS } = await import('../lib/securityHeaders');
    return SECURITY_HEADERS.find((h) => h.key === 'Content-Security-Policy')
      ?.value;
  }

  try {
    expect(await policy('development')).toContain("'unsafe-eval'");
    const production = await policy('production');
    expect(production).toContain("'wasm-unsafe-eval'");
    expect(production).not.toContain("'unsafe-eval'");
    expect(production).not.toContain('http://127.0.0.1:*');
    expect(production).toContain('upgrade-insecure-requests');
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
