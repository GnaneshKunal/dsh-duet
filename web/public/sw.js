// Duet service worker. It keeps a copy of the app on the device so it opens at
// once and still opens when the host cannot be reached, and it shows
// notifications and opens the right thread on tap.
// Conversations are not cached here: the page keeps its own copy, and the API
// always goes to the host.

const SHELL = 'duet-shell-v1'
const ASSETS = 'duet-assets-v1'
/** How long a page load waits for the host before the saved copy is used. */
const PATIENCE_MS = 2500
const MAX_ASSETS = 80

const scopePath = new URL(self.registration.scope).pathname

self.addEventListener('install', event => {
  self.skipWaiting()
  event.waitUntil(saveAll().catch(() => {}))
})

/** First install: the page loaded its files before this worker could see them, so fetch them now. */
async function saveAll() {
  const html = await (await saveShell()).text()
  const files = [...html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map(match => match[1])
  const save = url => asset(new Request(url, { credentials: 'same-origin' }))
  await Promise.all(files.map(async file => {
    const url = new URL(file, self.registration.scope)
    const response = await save(url).catch(() => undefined)
    if (response === undefined || !url.pathname.endsWith('.css')) return
    // Fonts are named inside the stylesheet.
    const fonts = [...(await response.clone().text()).matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)].map(match => new URL(match[1], url))
    await Promise.all(fonts.map(font => save(font).catch(() => {})))
  }))
}

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('duet-') && name !== SHELL && name !== ASSETS && name !== 'duet-intent') await caches.delete(name)
  await self.clients.claim()
})()))

const usable = response => response.ok && !response.redirected && response.type === 'basic'

/** Fetch the page and remember it; a sign-in redirect or an error is never saved. */
async function saveShell() {
  const response = await fetch(self.registration.scope, { credentials: 'same-origin', cache: 'no-cache' })
  if (usable(response)) await (await caches.open(SHELL)).put(self.registration.scope, response.clone())
  return response
}

/** The page itself: the host's copy when it answers in time, otherwise the saved one. */
async function page() {
  const saved = await (await caches.open(SHELL)).match(self.registration.scope)
  const fresh = saveShell()
  if (saved === undefined) return fresh
  fresh.catch(() => {})
  const late = new Promise(resolve => setTimeout(() => resolve(undefined), PATIENCE_MS))
  const first = await Promise.race([fresh.catch(() => undefined), late])
  // Any answer from the host wins, including "sign in first".
  return first ?? saved
}

/** Files that never change under their name: the saved copy first. */
async function asset(request, refresh = false) {
  const cache = await caches.open(ASSETS)
  const saved = await cache.match(request)
  if (saved !== undefined) {
    // Icons and the manifest keep their names across builds, so renew them behind the scenes.
    if (refresh) fetch(request).then(response => (usable(response) ? cache.put(request, response) : undefined)).catch(() => {})
    return saved
  }
  const response = await fetch(request)
  if (usable(response)) {
    await cache.put(request, response.clone())
    const keys = await cache.keys()
    // Oldest first: files from builds that are gone.
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await cache.delete(key)
  }
  return response
}

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scopePath)) return
  const path = url.pathname.slice(scopePath.length)
  // The API, the sign-in page and this worker always go to the host.
  if (path.startsWith('api/') || path === 'enter' || path === 'sw.js') return
  if (request.mode === 'navigate') { event.respondWith(page()); return }
  if (path.startsWith('assets/')) event.respondWith(asset(request))
  else if (/\.(png|svg|webmanifest)$/.test(path)) event.respondWith(asset(request, true))
})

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
    // Someone is looking at Duet right now (the push raced with them opening
    // it, or the host lost track of the page): the unread markers are enough.
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (open.some(client => client.visibilityState === 'visible')) return
    // A push must always show something, or the browser revokes the permission.
    if (notes.length === 0) notes = [{ title: 'Duet', body: 'Something is ready. Open Duet to see it.', tag: 'duet' }]
    await Promise.all(notes.map(show))
    // The Home Screen icon shows how many notifications are waiting; the page
    // sets the real count when it opens.
    const shown = await self.registration.getNotifications().catch(() => [])
    await self.navigator.setAppBadge?.(Math.max(shown.length, notes.length)).catch(() => {})
  })())
})

self.addEventListener('message', event => {
  if (event.data?.type === 'show') event.waitUntil(show(event.data.note))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const target = event.notification.data?.target
  event.waitUntil((async () => {
    // iOS may hand the message below to a page that is still waking up and
    // lose it, so also leave the target where the page looks when it shows.
    if (target !== undefined) {
      const cache = await caches.open('duet-intent')
      await cache.put('intent', new Response(JSON.stringify({ target, at: Date.now() }), { headers: { 'content-type': 'application/json' } }))
    }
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
