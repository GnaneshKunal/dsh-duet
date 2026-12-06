// Duet service worker: shows notifications and opens the right thread on tap.
// It caches nothing; the page always loads from the host.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

const show = note => self.registration.showNotification(note.title, {
  body: note.body,
  tag: note.tag,
  icon: 'icon-192.png',
  badge: 'icon-192.png',
  data: { target: note.target },
})

// A push has no payload. Ask the host what happened, using the login cookie.
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let notes = []
    try {
      const response = await fetch('api/notifications/pending', { credentials: 'same-origin' })
      if (response.ok) notes = (await response.json()).notifications
    } catch {}
    // A push must always show something, or the browser revokes the permission.
    if (notes.length === 0) notes = [{ title: 'Duet', body: 'Something is ready. Open Duet to see it.', tag: 'duet' }]
    await Promise.all(notes.map(show))
  })())
})

self.addEventListener('message', event => {
  if (event.data?.type === 'show') event.waitUntil(show(event.data.note))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const target = event.notification.data?.target
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const page = pages.find(client => new URL(client.url).pathname.startsWith(new URL(self.registration.scope).pathname))
    if (page !== undefined) {
      page.postMessage({ type: 'open', target })
      return page.focus()
    }
    const hash = target === undefined ? '' : `#${target.kind}=${encodeURIComponent(target.id)}`
    return self.clients.openWindow(`${self.registration.scope}${hash}`)
  })())
})
