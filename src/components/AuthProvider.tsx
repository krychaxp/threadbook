'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import {
  setAccountSession,
  getAccountSession,
  isGuestHydrated,
} from '../db/sessionStore';
import { restoreGuestLibrary } from '../db/guestStore';
import { clearAccountCache, readResumeMeta } from '../db/resumeCache';
import { purgeLegacyStorage } from '../lib/legacyStorage';
import { unsubscribeCurrentDeviceFromPush } from '../lib/pushClient';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import type { ToastMessage } from './Toast';

const SUPABASE_AUTH_COOKIE_RE =
  /(?:^|;\s*)sb-[a-zA-Z0-9-]+-auth-token(?:\.\d+)?=[^;]+/;

function hasSupabaseAuthCookie(): boolean {
  return (
    typeof document !== 'undefined' &&
    SUPABASE_AUTH_COOKIE_RE.test(document.cookie)
  );
}

function shouldLoadSupabaseClient(): boolean {
  if (hasSupabaseAuthCookie()) return true;
  if (readResumeMeta()?.ownerMode === 'account') return true;
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.has('auth') || params.has('auth_error')) return true;
  }
  return false;
}

async function loadSupabaseBrowserClient() {
  const { getSupabaseBrowserClient } = await import('@/lib/supabase/client');
  return getSupabaseBrowserClient();
}

export interface AuthContextValue {
  user: User | null;
  loading: boolean;
  actionPending: boolean;
  isConfigured: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}

function isRealUser(user: User | null | undefined): user is User {
  return Boolean(
    user &&
    !(user as unknown as { __isUserNotAvailableProxy?: boolean })
      .__isUserNotAvailableProxy
  );
}

async function resolveSessionUser(
  supabase: SupabaseClient,
  session: Session | null
): Promise<User | null> {
  if (!session) return null;
  if (isRealUser(session.user)) return session.user;

  if (typeof navigator === 'undefined' || navigator.onLine) {
    const { data } = await supabase.auth.getUser().catch(() => ({
      data: { user: null },
    }));
    if (data.user) return data.user;
  }

  // Offline fallback: decode claims directly from the JWT stored in cookies.
  const claimsRes = await supabase.auth.getClaims().catch(() => null);
  const claims = claimsRes?.data?.claims;
  if (!claims?.sub) return null;

  return {
    id: claims.sub,
    app_metadata: (claims.app_metadata as Record<string, unknown>) ?? {},
    user_metadata: (claims.user_metadata as Record<string, unknown>) ?? {},
    aud: typeof claims.aud === 'string' ? claims.aud : 'authenticated',
    created_at: '',
    email: typeof claims.email === 'string' ? claims.email : undefined,
  } as User;
}

interface AuthProviderProps {
  children: ReactNode;
  onNotify?: (kind: ToastMessage['kind'], text: string) => void;
}

export function AuthProvider({ children, onNotify }: AuthProviderProps) {
  const pathname = usePathname() ?? '/';
  const isConfigured = isSupabaseConfigured();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionPending, setActionPending] = useState(false);

  useEffect(() => {
    let active = true;
    let authVersion = 0;
    let supabaseConnected = false;
    let unsubscribeAuth: (() => void) | null = null;

    void purgeLegacyStorage().catch(() => {});

    const syncFromSession = async (
      supabase: SupabaseClient | null,
      session: Session | null,
      version = ++authVersion
    ) => {
      if (!active || version !== authVersion) return;

      const resolved =
        supabase && session
          ? await resolveSessionUser(supabase, session)
          : null;
      if (!active || version !== authVersion) return;

      const resolvedId = resolved?.id ?? null;
      const currentAccountId = getAccountSession()?.userId ?? null;

      if (currentAccountId !== resolvedId) {
        if (currentAccountId !== null) {
          await clearAccountCache();
          if (!active || version !== authVersion) return;
        }
        setAccountSession(resolvedId);
        if (!resolvedId) {
          await restoreGuestLibrary();
        }
      } else if (!resolvedId && !isGuestHydrated()) {
        await restoreGuestLibrary();
      }

      if (!active || version !== authVersion) return;
      setUser(resolved);
      setLoading(false);
    };

    const connectSupabase = async () => {
      if (supabaseConnected || !active) return;
      supabaseConnected = true;

      const initialVersion = ++authVersion;
      let subscribed = false;
      try {
        const supabase = await loadSupabaseBrowserClient();
        if (!active) return;
        if (!supabase) {
          await syncFromSession(null, null, initialVersion);
          return;
        }

        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange((_event, session) => {
          if (!session) {
            setUser(null);
          }
          void syncFromSession(supabase, session).catch((error) => {
            if (active) {
              setLoading(false);
              onNotify?.(
                'error',
                error instanceof Error
                  ? error.message
                  : 'Nie udało się wczytać konta.'
              );
            }
          });
        });
        unsubscribeAuth = () => subscription.unsubscribe();
        subscribed = true;

        const { data } = await supabase.auth.getSession();
        await syncFromSession(supabase, data.session, initialVersion);
      } catch (error) {
        if (!subscribed) {
          supabaseConnected = false;
        }
        if (!active || initialVersion !== authVersion) return;
        if (getAccountSession() !== null) {
          await clearAccountCache().catch(() => {});
          setAccountSession(null);
        }
        if (!isGuestHydrated()) {
          await restoreGuestLibrary().catch(() => {});
        }
        if (!active || initialVersion !== authVersion) return;
        onNotify?.(
          'error',
          error instanceof Error
            ? error.message
            : 'Nie udało się przygotować biblioteki. Odśwież stronę.'
        );
        setLoading(false);
      }
    };

    if (!isConfigured) {
      void syncFromSession(null, null).catch((error) => {
        if (!active) return;
        onNotify?.(
          'error',
          error instanceof Error
            ? error.message
            : 'Nie udało się wczytać lokalnej biblioteki.'
        );
        setLoading(false);
      });
      return () => {
        active = false;
      };
    }

    if (shouldLoadSupabaseClient()) {
      void connectSupabase();
      return () => {
        active = false;
        unsubscribeAuth?.();
      };
    }

    // Local-first guest fast path: skip downloading Supabase SDK until a session cookie appears.
    void syncFromSession(null, null).catch((error) => {
      if (!active) return;
      onNotify?.(
        'error',
        error instanceof Error
          ? error.message
          : 'Nie udało się wczytać lokalnej biblioteki.'
      );
      setLoading(false);
    });

    const checkForSessionCookie = () => {
      if (!supabaseConnected && hasSupabaseAuthCookie()) {
        void connectSupabase();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkForSessionCookie();
      }
    };
    window.addEventListener('focus', checkForSessionCookie);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      active = false;
      window.removeEventListener('focus', checkForSessionCookie);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubscribeAuth?.();
    };
  }, [isConfigured, onNotify]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const authStatus = url.searchParams.get('auth');
    const authError = url.searchParams.get('auth_error');
    if (!authStatus && !authError) return;

    url.searchParams.delete('auth');
    url.searchParams.delete('auth_error');
    const cleaned = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, '', cleaned);

    if (authStatus === 'ok') {
      onNotify?.('success', 'Zalogowano pomyślnie przez Google.');
    } else if (authError) {
      onNotify?.('error', authError);
    }
  }, [pathname, onNotify]);

  const signInWithGoogle = useCallback(async () => {
    if (!isConfigured) {
      onNotify?.('error', 'Logowanie przez Google nie jest skonfigurowane.');
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      onNotify?.(
        'error',
        'Brak połączenia z internetem. Połącz się z siecią, aby się zalogować.'
      );
      return;
    }

    setActionPending(true);
    try {
      const supabase = await loadSupabaseBrowserClient();
      if (!supabase) {
        onNotify?.('error', 'Logowanie przez Google nie jest skonfigurowane.');
        setActionPending(false);
        return;
      }
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=/profile`,
        },
      });
      if (error) {
        onNotify?.(
          'error',
          error.message || 'Nie udało się rozpocząć logowania przez Google.'
        );
        setActionPending(false);
      }
    } catch (err) {
      onNotify?.(
        'error',
        err instanceof Error
          ? err.message
          : 'Nie udało się rozpocząć logowania przez Google.'
      );
      setActionPending(false);
    }
  }, [isConfigured, onNotify]);

  const signOut = useCallback(async () => {
    setActionPending(true);
    try {
      const supabase = await loadSupabaseBrowserClient();
      if (!supabase) return;
      await unsubscribeCurrentDeviceFromPush().catch(() => {});
      const { error } = await supabase.auth.signOut();
      if (error) {
        onNotify?.(
          'error',
          error.message || 'Nie udało się wylogować z konta.'
        );
        return;
      }
      await clearAccountCache();
      setAccountSession(null);
      setUser(null);
      setLoading(true);
      await restoreGuestLibrary();
      setLoading(false);
      onNotify?.('info', 'Wylogowano z konta.');
    } catch (err) {
      onNotify?.(
        'error',
        err instanceof Error ? err.message : 'Nie udało się wylogować z konta.'
      );
    } finally {
      setLoading(false);
      setActionPending(false);
    }
  }, [onNotify]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      actionPending,
      isConfigured,
      signInWithGoogle,
      signOut,
    }),
    [user, loading, actionPending, isConfigured, signInWithGoogle, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
