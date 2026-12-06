/** Fan-out of app-level updates to every open page (one SSE stream each). */
export function createHub() {
  const clients = new Set()
  return {
    add(sse, initial) {
      clients.add(sse)
      for (const [event, data] of initial) sse.send(event, data)
      sse.signal.addEventListener('abort', () => clients.delete(sse), { once: true })
    },
    broadcast(event, data) {
      for (const sse of clients) sse.send(event, data)
    },
    get size() { return clients.size },
  }
}
