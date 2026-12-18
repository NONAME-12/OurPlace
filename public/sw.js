const version = '__VERSION__'
const shell = ['__PRECACHE__']
const root = self.registration.scope
const prefix = 'ourplace:' + new URL(root).pathname + ':'
const cacheName = prefix + version
const urls = new Set(shell.map((path) => new URL(path, root).href))
self.addEventListener('install', (event) =>
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll([...urls]))),
)
self.addEventListener('message', (event) => {
  if (event.data === 'activate') self.skipWaiting()
})
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const nav = event.request.mode === 'navigate' && event.request.url.startsWith(root)
  if (!nav && !urls.has(event.request.url)) return
  const url = nav ? new URL('index.html', root).href : event.request.url
  event.respondWith(
    caches.open(cacheName).then(async (cache) => (await cache.match(url)) || fetch(event.request)),
  )
})
const titles = {
  invite: 'Приглашение в комнату',
  chat: 'Новое сообщение',
  arrival: 'Партнёр вошёл в комнату',
  departure: 'Партнёр вышел',
  waiting: 'Партнёр ждёт вас',
  plan: 'Скоро встреча',
}
const routes = ['/home', '/home?chat=1', '/plans']
const allowed = (to) => routes.includes(to) || /^\/invites\/[\w-]{16,80}$/.test(to)
// Safari on iPhone drops the push subscription after three pushes that do not
// show a notification, so every push shows one. The Worker skips pushes while
// one of the partner's devices has the app on screen.
self.addEventListener('push', (event) =>
  event.waitUntil(
    (async () => {
      let data = {}
      try {
        data = event.data?.json() || {}
      } catch {
        /* show the generic notification */
      }
      const kind = Object.hasOwn(titles, data.kind) ? data.kind : 'invite'
      const id = /^[\w-]{16,80}$/.test(data.id) ? data.id : ''
      const to =
        kind === 'invite'
          ? id
            ? '/invites/' + id
            : '/home'
          : kind === 'plan'
            ? '/plans'
            : kind === 'chat'
              ? '/home?chat=1'
              : '/home'
      await self.registration.showNotification(id ? titles[kind] : 'OurPlace', {
        body: 'Открыть OurPlace',
        icon: new URL('icon-192.png', root).href,
        badge: new URL('icon-192.png', root).href,
        tag: kind === 'invite' && id ? id : kind,
        data: { id, to },
      })
    })(),
  ),
)
// Open the right place in the window that is already running, or start one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  let to = data.to
  if (!to && /^[\w-]{16,80}$/.test(data.id || '')) to = '/invites/' + data.id
  if (!allowed(to)) to = '/home'
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const client = windows.find((c) => c.url.startsWith(root))
      if (client) {
        await client.focus().catch(() => {})
        client.postMessage({ type: 'ourplace-open', to })
        return
      }
      await self.clients.openWindow(root + '#' + to)
    })(),
  )
})
