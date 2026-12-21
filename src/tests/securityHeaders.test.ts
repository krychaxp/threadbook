// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildContentSecurityPolicy,
  PERMISSIONS_POLICY,
  SECURITY_HEADERS,
} from '@/lib/securityHeaders';

describe('security headers', () => {
  it('builds a strict production CSP without unsafe-eval while allowing WASM and Wilga/Supabase origins', () => {
    const csp = buildContentSecurityPolicy({
      upgradeInsecureRequests: true,
      allowLocalConnect: false,
      supabaseOrigin: null,
    });

    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).toContain("media-src 'self' blob: data:");
    expect(csp).toContain('https://huggingface.co');
    expect(csp).toContain('https://*.hf.co');
    expect(csp).toContain('https://*.supabase.co');
    expect(csp).toContain('upgrade-insecure-requests');
    expect(csp).not.toContain('http://127.0.0.1:*');
  });

  it('omits upgrade-insecure-requests and allows localhost connect for local/test builds', () => {
    const csp = buildContentSecurityPolicy({
      upgradeInsecureRequests: false,
      allowLocalConnect: true,
      allowUnsafeEval: false,
      supabaseOrigin: 'https://custom-supabase.example.com',
    });

    expect(csp).not.toContain('upgrade-insecure-requests');
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain('http://127.0.0.1:*');
    expect(csp).toContain('https://custom-supabase.example.com');
  });

  it('allows unsafe-eval only when explicitly enabled for development Fast Refresh', () => {
    const devCsp = buildContentSecurityPolicy({
      upgradeInsecureRequests: false,
      allowLocalConnect: true,
      allowUnsafeEval: true,
      supabaseOrigin: null,
    });

    expect(devCsp).toContain("'unsafe-eval'");
    expect(devCsp).toContain("'wasm-unsafe-eval'");
  });

  it('allows self microphone for voice recall and blocks sensitive sensors in Permissions-Policy', () => {
    expect(PERMISSIONS_POLICY).toContain('microphone=(self)');
    expect(PERMISSIONS_POLICY).toContain('camera=()');
    expect(PERMISSIONS_POLICY).toContain('geolocation=()');
    expect(PERMISSIONS_POLICY).toContain('browsing-topics=()');
  });

  it('exports the full baseline set of security headers', () => {
    const keys = new Map(SECURITY_HEADERS.map((h) => [h.key, h.value]));
    expect(keys.get('X-Frame-Options')).toBe('DENY');
    expect(keys.get('X-Content-Type-Options')).toBe('nosniff');
    expect(keys.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(keys.get('Strict-Transport-Security')).toContain('max-age=63072000');
    expect(keys.get('Content-Security-Policy')).toBeTruthy();
    expect(keys.get('Permissions-Policy')).toBe(PERMISSIONS_POLICY);
  });
});
