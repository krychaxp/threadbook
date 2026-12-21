import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { Session, User } from '@supabase/supabase-js';

const mockState = vi.hoisted(() => ({
  authChangeHandler: null as
    | ((event: string, session: Session | null) => void)
    | null,
  getBrowserClient: vi.fn(),
  getUser: vi.fn(),
  getClaims: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/profile',
}));

vi.mock('@/lib/supabase/config', () => ({
  isSupabaseConfigured: () => true,
  getSupabaseConfig: () => ({
    url: 'https://example.supabase.co',
    key: 'test-publishable',
  }),
}));

vi.mock('@/lib/supabase/client', () => ({
  getSupabaseBrowserClient: () => {
    mockState.getBrowserClient();
    return {
      auth: {
        getSession: async () => ({ data: { session: null } }),
        getUser: mockState.getUser,
        getClaims: mockState.getClaims,
        onAuthStateChange: (
          handler: (event: string, session: Session | null) => void
        ) => {
          mockState.authChangeHandler = handler;
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      },
    };
  },
}));

vi.mock('@supabase/ssr', () => ({
  createServerClient: (
    _url: string,
    _key: string,
    options: {
      cookies: {
        setAll: (
          cookies: Array<{
            name: string;
            value: string;
            options: Record<string, unknown>;
          }>,
          headers: Record<string, string>
        ) => void;
      };
    }
  ) => ({
    auth: {
      getClaims: async () => {
        options.cookies.setAll(
          [
            {
              name: 'review-session',
              value: 'synthetic-session',
              options: { path: '/' },
            },
          ],
          {
            'Cache-Control':
              'private, no-cache, no-store, must-revalidate, max-age=0',
            Expires: '0',
            Pragma: 'no-cache',
          }
        );
        // Simulate a subsequent cookie write with empty headers object
        options.cookies.setAll(
          [
            {
              name: 'review-session-extra',
              value: 'extra-value',
              options: { path: '/' },
            },
          ],
          {}
        );
        return { data: null, error: null };
      },
    },
  }),
}));

import { AuthProvider, useAuth } from '@/components/AuthProvider';
import { proxy } from '@/proxy';

function Harness() {
  const { user } = useAuth();
  return createElement('span', null, user?.id ?? 'anonymous');
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mockState.authChangeHandler = null;
  mockState.getBrowserClient.mockReset();
  mockState.getUser.mockReset();
  mockState.getClaims.mockReset();
  document.cookie = 'sb-example-auth-token=; max-age=0; path=/';
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.cookie = 'sb-example-auth-token=; max-age=0; path=/';
  vi.unstubAllGlobals();
});

describe('Auth security & race-condition regressions', () => {
  it('preserves anti-cache headers from Supabase setAll across proxy cookie writes', async () => {
    const response = await proxy(
      new NextRequest('https://threadbook.example/profile')
    );

    expect(response.cookies.get('review-session')?.value).toBe(
      'synthetic-session'
    );
    expect(response.cookies.get('review-session-extra')?.value).toBe(
      'extra-value'
    );
    expect(response.headers.get('cache-control')).toBe(
      'private, no-cache, no-store, must-revalidate, max-age=0'
    );
    expect(response.headers.get('expires')).toBe('0');
    expect(response.headers.get('pragma')).toBe('no-cache');
  });

  it('skips loading the Supabase client for anonymous guests until a session cookie appears', async () => {
    await act(async () => {
      root.render(
        createElement(AuthProvider, null, createElement(Harness, null))
      );
    });

    expect(container.textContent).toBe('anonymous');
    expect(mockState.getBrowserClient).not.toHaveBeenCalled();

    document.cookie = 'sb-example-auth-token=session; path=/';
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    expect(mockState.getBrowserClient).toHaveBeenCalledTimes(1);
    expect(mockState.authChangeHandler).not.toBeNull();
  });

  it('retries cookie-triggered Supabase connection after a transient load failure', async () => {
    mockState.getBrowserClient.mockImplementationOnce(() => {
      throw new Error('Chunk load failed');
    });

    await act(async () => {
      root.render(
        createElement(AuthProvider, null, createElement(Harness, null))
      );
    });

    document.cookie = 'sb-example-auth-token=session; path=/';
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    expect(mockState.getBrowserClient).toHaveBeenCalledTimes(1);
    expect(mockState.authChangeHandler).toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    expect(mockState.getBrowserClient).toHaveBeenCalledTimes(2);
    expect(mockState.authChangeHandler).not.toBeNull();
  });

  it('ignores delayed getUser() profile resolution after SIGNED_OUT', async () => {
    document.cookie = 'sb-example-auth-token=session; path=/';
    await act(async () => {
      root.render(
        createElement(AuthProvider, null, createElement(Harness, null))
      );
    });

    let finishGetUser:
      | ((value: { data: { user: User | null } }) => void)
      | undefined;
    mockState.getUser.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishGetUser = resolve;
        })
    );

    await act(async () => {
      mockState.authChangeHandler?.('SIGNED_IN', {
        user: { __isUserNotAvailableProxy: true },
      } as unknown as Session);
    });

    await act(async () => {
      mockState.authChangeHandler?.('SIGNED_OUT', null);
    });
    expect(container.textContent).toBe('anonymous');

    await act(async () => {
      finishGetUser?.({
        data: {
          user: {
            id: 'previous-user',
            app_metadata: {},
            user_metadata: {},
            aud: 'authenticated',
            created_at: '',
          } as User,
        },
      });
    });

    expect(container.textContent).toBe('anonymous');
  });
});
