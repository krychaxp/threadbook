import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';
import { DEFAULT_READER_SETTINGS } from '../db/database';
import {
  getSupabaseConfig,
  isSupabaseConfigured,
} from '../lib/supabase/config';
import {
  GET as authCallbackGet,
  sanitizeRedirectPath,
} from '../app/auth/callback/route';
import { ProfileView } from '../components/ProfileView';

const mockExchangeCodeForSession = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: {
      exchangeCodeForSession: mockExchangeCodeForSession,
    },
  })),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mockExchangeCodeForSession.mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Supabase config helper', () => {
  it('returns null when URL or keys are missing', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');

    expect(getSupabaseConfig()).toBeNull();
    expect(isSupabaseConfigured()).toBe(false);
  });

  it('prefers publishable key and falls back to anon key', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');

    expect(getSupabaseConfig()).toEqual({
      url: 'https://example.supabase.co',
      key: 'anon-key',
    });

    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_key');
    expect(getSupabaseConfig()).toEqual({
      url: 'https://example.supabase.co',
      key: 'sb_publishable_key',
    });
    expect(isSupabaseConfigured()).toBe(true);
  });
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

describe('ProfileView auth UI', () => {
  const baseProps = {
    settings: DEFAULT_READER_SETTINGS,
    activeBook: null,
    activeView: 'text' as const,
    isOffline: false,
    onUpdate: vi.fn(),
    children: <div>Filters</div>,
  };

  it('renders Google sign-in button when configured and logged out', async () => {
    const onSignInWithGoogle = vi.fn();

    await act(async () => {
      root.render(
        <ProfileView
          {...baseProps}
          auth={{
            user: null,
            loading: false,
            actionPending: false,
            isConfigured: true,
            onSignInWithGoogle,
            onSignOut: vi.fn(),
          }}
        />
      );
    });

    const btn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Zaloguj się przez Google')
    );
    expect(btn).toBeTruthy();
    expect(btn?.disabled).toBe(false);

    await act(async () => {
      btn?.click();
    });
    expect(onSignInWithGoogle).toHaveBeenCalledTimes(1);
  });

  it('disables Google sign-in when offline and hides it when not configured', async () => {
    await act(async () => {
      root.render(
        <ProfileView
          {...baseProps}
          isOffline
          auth={{
            user: null,
            loading: false,
            actionPending: false,
            isConfigured: true,
            onSignInWithGoogle: vi.fn(),
            onSignOut: vi.fn(),
          }}
        />
      );
    });

    const offlineBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('Zaloguj się przez Google')
    );
    expect(offlineBtn?.disabled).toBe(true);
    expect(container.textContent).toContain(
      'Logowanie przez Google wymaga połączenia z internetem.'
    );

    await act(async () => {
      root.render(
        <ProfileView
          {...baseProps}
          auth={{
            user: null,
            loading: false,
            actionPending: false,
            isConfigured: false,
            onSignInWithGoogle: vi.fn(),
            onSignOut: vi.fn(),
          }}
        />
      );
    });

    expect(container.textContent).toContain(
      'Logowanie nie jest skonfigurowane'
    );
  });

  it('renders logged-in user details and triggers signOut', async () => {
    const onSignOut = vi.fn();
    const fakeUser = {
      id: 'user-1',
      email: 'jan@example.com',
      user_metadata: {
        full_name: 'Jan Kowalski',
        avatar_url: 'https://example.com/avatar.png',
      },
    } as unknown as User;

    await act(async () => {
      root.render(
        <ProfileView
          {...baseProps}
          auth={{
            user: fakeUser,
            loading: false,
            actionPending: false,
            isConfigured: true,
            onSignInWithGoogle: vi.fn(),
            onSignOut,
          }}
        />
      );
    });

    expect(container.textContent).toContain('Jan Kowalski');
    expect(container.textContent).toContain('jan@example.com');
    const avatar = container.querySelector('img');
    expect(avatar?.getAttribute('src')).toBe('https://example.com/avatar.png');

    const signOutBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('Wyloguj się')
    );
    expect(signOutBtn).toBeTruthy();

    await act(async () => {
      signOutBtn?.click();
    });
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
