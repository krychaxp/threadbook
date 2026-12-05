// Retirement worker: old installations discard their offline shell caches
// here. Keep the downloaded voice cache used by the reader.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('threadbook-') && key !== 'threadbook-wilga-v1')
        .map((key) => caches.delete(key))
    );
    await self.registration.unregister();
  })());
});
