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
self.addEventListener('push', (event) =>
  event.waitUntil(
    (async () => {
      const { id, kind = 'invite' } = event.data?.json() || {}
      const titles = {
        invite: 'Приглашение в комнату',
        chat: 'Новое сообщение',
        arrival: 'Партнёр вошёл в комнату',
        departure: 'Партнёр вышел',
        waiting: 'Партнёр ждёт вас',
        plan: 'Скоро встреча',
      }
      if (!Object.hasOwn(titles, kind)) return
      if (!/^[\w-]{16,80}$/.test(id)) return
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      if (windows.some((w) => w.visibilityState === 'visible' && w.url.startsWith(root))) return
      await self.registration.showNotification(titles[kind], {
        body: 'Открыть OurPlace',
        icon: new URL('icon-192.png', root).href,
        tag: kind === 'invite' ? id : kind,
        data: {
          id,
          to:
            kind === 'invite'
              ? ''
              : kind === 'plan'
                ? '/plans'
                : kind === 'chat'
                  ? '/home?chat=1'
                  : '/home',
        },
      })
    })(),
  ),
)
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const to = event.notification.data?.to
  if (['/plans', '/home', '/home?chat=1'].includes(to)) {
    event.waitUntil(self.clients.openWindow(root + '#' + to))
    return
  }
  const id = event.notification.data?.id
  if (!/^[\w-]{16,80}$/.test(id)) return
  const url = root + '#/invites/' + id
  event.waitUntil(
    (async () => {
      const client = (await self.clients.matchAll({ type: 'window' })).find((c) =>
        c.url.startsWith(root),
      )
      if (client) {
        await client.navigate(url)
        await client.focus()
      } else await self.clients.openWindow(url)
    })(),
  )
})
