import { WILGA_CACHE } from './wilgaAssets';
import { getSupabaseConfig } from './supabase/config';
let cleanup: Promise<void> | undefined;

export const PUSH_SW_PATH = '/push-sw.js';

function isPushServiceWorker(registration: ServiceWorkerRegistration): boolean {
  const scriptUrl =
    registration.active?.scriptURL ??
    registration.waiting?.scriptURL ??
    registration.installing?.scriptURL;
  if (!scriptUrl) return false;
  try {
    return new URL(scriptUrl).pathname === PUSH_SW_PATH;
  } catch {
    return scriptUrl.endsWith(PUSH_SW_PATH);
  }
}

// Retire the old offline shell and SDK profile cache. Preserve reader data,
// the downloaded voice, preferences and the push-only Service Worker.
export function purgeLegacyStorage(): Promise<void> {
  cleanup ??= (async () => {
    if (typeof window === 'undefined') return;
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations
          .filter((registration) => !isPushServiceWorker(registration))
          .map((registration) => registration.unregister())
      );
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('threadbook-') && key !== WILGA_CACHE)
          .map((key) => caches.delete(key))
      );
    }
    const config = getSupabaseConfig();
    const project = config ? new URL(config.url).hostname.split('.')[0] : null;
    if (project)
      window.localStorage.removeItem(`sb-${project}-auth-token-user`);
  })().catch((error) => {
    cleanup = undefined;
    throw error;
  });
  return cleanup;
}
