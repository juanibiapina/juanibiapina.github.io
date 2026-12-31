// Plays without a connection what was played with one. With one, it is always the newest.
addEventListener('install', () => skipWaiting())
addEventListener('activate', e => e.waitUntil(clients.claim()))
addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return
  e.respondWith((async () => {
    const kept = await caches.open('games')
    try {
      const fresh = await fetch(e.request, { cache: 'no-cache', signal: AbortSignal.timeout(4000) })
      if (fresh.ok) await kept.put(e.request, fresh.clone())
      return fresh
    } catch (problem) {
      const old = await kept.match(e.request, { ignoreSearch: e.request.mode === 'navigate' })
      if (old) return old
      throw problem
    }
  })())
})
