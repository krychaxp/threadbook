import { afterEach, expect, it, vi } from 'vitest';
import { purgeLegacyStorage } from '../lib/legacyStorage';
import { WILGA_CACHE } from '../lib/wilgaAssets';

afterEach(() => vi.unstubAllGlobals());

it('retires old caches and the offline shell without losing Wilga or push registrations', async () => {
  const remove = vi.fn();
  const legacy = vi.fn();
  const push = vi.fn();
  vi.stubGlobal('caches', {
    keys: vi
      .fn()
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValue(['threadbook-pwa-v1', WILGA_CACHE, 'other-app']),
    delete: remove,
  });
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistrations: async () => [
        {
          active: { scriptURL: 'https://example.org/sw.js' },
          unregister: legacy,
        },
        {
          active: { scriptURL: 'https://example.org/push-sw.js' },
          unregister: push,
        },
      ],
    },
  });
  await expect(purgeLegacyStorage()).rejects.toThrow('Unavailable');
  await purgeLegacyStorage();
  expect(remove).toHaveBeenCalledExactlyOnceWith('threadbook-pwa-v1');
  expect(legacy).toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
});
