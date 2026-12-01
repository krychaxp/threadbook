import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../components/AuthProvider';
import { db, setAccountSession, useSessionQuery } from '../db/sessionStore';
import { saveGuestSettings } from '../db/guestStore';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('../lib/supabase/config', () => ({
  isSupabaseConfigured: () => false,
  getSupabaseConfig: () => null,
}));
vi.mock('../lib/supabase/client', () => ({
  getSupabaseBrowserClient: () => null,
}));

function Harness() {
  const { loading, user, isConfigured } = useAuth();
  const theme = useSessionQuery(
    () => db.settings.get('reader-settings')?.theme,
    []
  );
  return (
    <span>
      {loading
        ? 'loading'
        : `${user ? 'account' : 'guest'}:${theme}:${isConfigured}`}
    </span>
  );
}
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('indexedDB', new IDBFactory());
  setAccountSession('reset');
  setAccountSession(null);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setAccountSession('reset');
  setAccountSession(null);
  vi.unstubAllGlobals();
});
it('restores local settings and finishes initialization when Supabase is not configured', async () => {
  await saveGuestSettings({ theme: 'light' });
  setAccountSession('account');
  setAccountSession(null);
  await act(async () => {
    root.render(
      <AuthProvider>
        <Harness />
      </AuthProvider>
    );
  });
  await vi.waitFor(async () => {
    // IndexedDB completes on later event-loop tasks. Flush each React update
    // separately rather than waiting for DOM changes inside a single act batch.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.textContent).toBe('guest:light:false');
  });
});
