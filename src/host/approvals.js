/**
 * Pending approvals for Duet's own sessions.
 *
 * dsh asks "may this action proceed?" through the `approval/request`
 * waterfall. For a session Duet owns, the request is parked here until the
 * person answers it from the page; any other session is passed on untouched.
 */

import { randomUUID } from 'node:crypto'
import { toolLabel } from './wire.js'

export function createApprovals({ ownerOf, labelFor, onChange }) {
  /** @type {Map<string, { view: object, settle: (outcome: string) => void }>} */
  const pending = new Map()

  const list = () => [...pending.values()].map(entry => entry.view)

  /** The `approval/request` listener. */
  function answer(request, next) {
    const sessionId = request?.agent?.session?.id
    const owner = typeof sessionId === 'string' ? ownerOf(sessionId) : undefined
    if (owner === undefined) return next()

    return new Promise(resolve => {
      const id = randomUUID()
      const settle = outcome => {
        if (!pending.delete(id)) return
        request.signal?.removeEventListener('abort', withdrawn)
        onChange()
        resolve(outcome)
      }
      // The asker can withdraw the question, for example when the turn is cancelled.
      const withdrawn = () => settle('cancelled')
      if (request.signal?.aborted) return resolve('cancelled')
      request.signal?.addEventListener('abort', withdrawn, { once: true })

      pending.set(id, {
        settle,
        view: {
          id,
          ...owner,
          toolName: request.toolName,
          callId: request.callId,
          action: labelFor(sessionId, request.callId) ?? toolLabel(request.toolName, {}),
          reason: typeof request.reason === 'string' ? request.reason : undefined,
          askedAt: Date.now(),
        },
      })
      onChange()
    })
  }

  /** Apply the person's decision. Returns false when the request is gone. */
  function decide(id, allow) {
    const entry = pending.get(id)
    if (entry === undefined) return false
    entry.settle(allow ? 'allowed-once' : 'rejected')
    return true
  }

  /** Fail closed when the plugin is unloaded. */
  function dispose() {
    for (const entry of [...pending.values()]) entry.settle('unavailable')
  }

  return { answer, decide, list, dispose }
}
