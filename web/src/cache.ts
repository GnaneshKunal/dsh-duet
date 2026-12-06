/**
 * What the page last saw, kept on the device so Duet opens and switches
 * threads at once, and still shows something when the host cannot be reached.
 * The host stays the source of truth: everything here is replaced on arrival.
 */

const PREFIX = 'duet:cache:'
const THREAD = `${PREFIX}thread:`
/** Threads kept on the device; the least recently opened one goes first. */
const MAX_THREADS = 24

export function recall<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw === null ? undefined : JSON.parse(raw) as T
  } catch {
    return undefined
  }
}

function write(key: string, raw: string) {
  try {
    localStorage.setItem(key, raw)
    return true
  } catch {
    return false
  }
}

export function remember(key: string, value: unknown) {
  const raw = JSON.stringify(value)
  // Storage is full: saved threads are the only large entries, so drop the oldest.
  while (!write(PREFIX + key, raw)) if (!dropOldestThread()) return
}

interface Stored<T> { at: number; value: T }

function threadKeys() {
  const keys: string[] = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key !== null && key.startsWith(THREAD)) keys.push(key)
  }
  return keys
}

function age(key: string) {
  try { return (JSON.parse(localStorage.getItem(key) ?? '{}') as Stored<unknown>).at ?? 0 } catch { return 0 }
}

function dropOldestThread() {
  try {
    const keys = threadKeys()
    if (keys.length === 0) return false
    localStorage.removeItem(keys.reduce((oldest, key) => (age(key) < age(oldest) ? key : oldest)))
    return true
  } catch {
    return false
  }
}

// Threads opened in this page stay in memory too, which makes going back to one instant.
const threads = new Map<string, unknown>()

export function recallThread<T>(id: string): T | undefined {
  if (threads.has(id)) return threads.get(id) as T
  return recall<Stored<T>>(`thread:${id}`)?.value
}

export function rememberThread(id: string, value: unknown) {
  threads.set(id, value)
  remember(`thread:${id}`, { at: Date.now(), value } satisfies Stored<unknown>)
  try {
    const keys = threadKeys()
    if (keys.length > MAX_THREADS) dropOldestThread()
  } catch { /* storage is unavailable; the memory copy still works */ }
}

/** Forget everything saved, for example after signing out. */
export function forgetAll() {
  threads.clear()
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key)
  } catch { /* nothing to clear */ }
}

/** Ask the browser not to evict Duet's storage when the device runs low. */
export function keepStorage() {
  void navigator.storage?.persist?.().catch(() => {})
}
