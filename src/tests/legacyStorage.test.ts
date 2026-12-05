import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WILGA_CACHE } from '../lib/wilgaAssets';

vi.mock('../lib/supabase/config', () => ({
  getSupabaseConfig: () => ({ url: 'https://project.supabase.co' }),
}));
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('retiring legacy caches', () => {
  it('cleans old caches while preserving reader data, preferences and the downloaded voice', async () => {
    localStorage.setItem('threadbook-old', 'private');
    localStorage.setItem('sb-project-auth-token-user', 'old profile');
    localStorage.setItem('other-app', 'keep');
    sessionStorage.setItem('threadbook-reader', 'private');
    const request: { onsuccess?: () => void } = {};
    const deleteDatabase = vi.fn(() => {
      queueMicrotask(() => request.onsuccess?.());
      return request;
    });
    const removeCache = vi.fn().mockResolvedValue(true);
    const unregisterLegacy = vi.fn().mockResolvedValue(true);
    const unregisterPush = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('indexedDB', { deleteDatabase });
    vi.stubGlobal('caches', {
      keys: async () => [
        'threadbook-pwa-v1',
        'threadbook-piper-v1',
        WILGA_CACHE,
        'other-app',
      ],
      delete: removeCache,
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistrations: async () => [
          {
            active: {
              scriptURL: 'https://threadbook.example/sw.js',
            },
            unregister: unregisterLegacy,
          },
          {
            active: {
              scriptURL: 'https://threadbook.example/push-sw.js',
            },
            unregister: unregisterPush,
          },
        ],
      },
    });
    const { purgeLegacyStorage } = await import('../lib/legacyStorage');
    await Promise.all([purgeLegacyStorage(), purgeLegacyStorage()]);
    expect(deleteDatabase).not.toHaveBeenCalled();
    expect(removeCache).toHaveBeenCalledTimes(2);
    expect(removeCache).toHaveBeenCalledWith('threadbook-pwa-v1');
    expect(removeCache).toHaveBeenCalledWith('threadbook-piper-v1');
    expect(unregisterLegacy).toHaveBeenCalledOnce();
    expect(unregisterPush).not.toHaveBeenCalled();
    expect(localStorage.getItem('other-app')).toBe('keep');
    expect(localStorage.getItem('threadbook-old')).toBe('private');
    expect(localStorage.getItem('sb-project-auth-token-user')).toBeNull();
    expect(sessionStorage.getItem('threadbook-reader')).toBe('private');
    delete (navigator as unknown as Record<string, unknown>).serviceWorker;
  });

  it('retries cleanup after an unavailable cache API without deleting reader storage', async () => {
    const keys = vi
      .fn()
      .mockRejectedValueOnce(new Error('Cache unavailable'))
      .mockResolvedValue([]);
    vi.stubGlobal('caches', { keys });
    const deleteDatabase = vi.fn();
    vi.stubGlobal('indexedDB', { deleteDatabase });
    const { purgeLegacyStorage } = await import('../lib/legacyStorage');
    await expect(purgeLegacyStorage()).rejects.toThrow('Cache unavailable');
    await expect(purgeLegacyStorage()).resolves.toBeUndefined();
    expect(keys).toHaveBeenCalledTimes(2);
    expect(deleteDatabase).not.toHaveBeenCalled();
  });
});
