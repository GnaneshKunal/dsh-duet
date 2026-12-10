/**
 * Fan-out of app-level updates to every open page (one SSE stream each).
 * Each page also says whether it is on screen, so the host knows when nobody
 * is looking and the phone should be woken instead.
 */
export function createHub() {
  /** @type {Map<object, { id?: string, visible: boolean }>} */
  const clients = new Map()
  return {
    add(sse, initial, { id, visible = true } = {}) {
      clients.set(sse, { id, visible })
      for (const [event, data] of initial) sse.send(event, data)
      sse.signal.addEventListener('abort', () => clients.delete(sse), { once: true })
    },
    /** A page went to the background or came back. Returns false for an unknown page. */
    setVisible(id, visible) {
      let found = false
      for (const state of clients.values()) if (state.id === id) { state.visible = visible; found = true }
      return found
    },
    broadcast(event, data) {
      for (const sse of clients.keys()) sse.send(event, data)
    },
    get size() { return clients.size },
    /** For the log: which pages are connected and whether each is on screen. */
    describe() {
      return [...clients.values()].map(state => `${(state.id ?? 'anon').slice(0, 8)}:${state.visible ? 'visible' : 'hidden'}`).join(', ') || 'no pages connected'
    },
    /** True while at least one open page is on someone's screen. */
    get watched() {
      for (const state of clients.values()) if (state.visible) return true
      return false
    },
  }
}
