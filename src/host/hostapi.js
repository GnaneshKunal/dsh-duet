/**
 * Thin adapter over the host's own Typert Remotes.
 *
 * Everything Duet does to a session goes through the running host
 * (`session.create`, `session.prompt`, `session/follow`), so Duet's sessions
 * are first-class: they show up in the stock UI, resume and replay normally.
 */

import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'

const EMPTY_UPLINK = { async *[Symbol.asyncIterator]() {} }

export function createHostApi({ gateway, connection, workspacePath, logger }) {
  // One owner Peer speaks for Duet. The page itself is admitted by the web
  // server's cookie check before any of this runs.
  const peer = connection.createPeer({ principal: { kind: 'owner' }, interactions: 'answer' })
  const invoke = (namespace, method, args, signal) => gateway.invoke({ namespace, method, args, peer, signal })

  let workspacePromise
  function ensureWorkspace() {
    workspacePromise ??= (async () => {
      await mkdir(workspacePath, { recursive: true })
      const value = await invoke('workspace', 'create', { request: { path: workspacePath } })
      const id = value?.workspace?.workspaceId
      if (typeof id !== 'string' || id.length === 0) throw new TypeError('workspace.create returned no workspaceId')
      logger.info(`duet: workspace ${workspacePath}`)
      return id
    })().catch(error => { workspacePromise = undefined; throw error })
    return workspacePromise
  }

  async function createSession(title) {
    const workspaceId = await ensureWorkspace()
    const { sessionId } = await invoke('session', 'create', { request: { workspaceId } })
    if (typeof title === 'string' && title.length > 0) {
      // Best effort: a title makes the session recognisable in the stock UI.
      await invoke('session', 'rename', { request: { sessionId, title } }).catch(() => {})
    }
    return sessionId
  }

  function prompt(sessionId, text, { requestId = randomUUID(), mode = 'queue', clientTimeZone } = {}) {
    return invoke('session', 'prompt', {
      request: {
        requestId,
        sessionId,
        mode: mode === 'steer' ? 'steer' : 'queue',
        content: [{ type: 'text', text }],
        ...(clientTimeZone ? { clientTimeZone } : {}),
      },
    }).then(() => ({ requestId }))
  }

  const cancel = sessionId => invoke('session', 'cancel', { request: { sessionId } })
  const state = sessionId => invoke('session', 'state', { request: { sessionId } })
  const list = () => invoke('session', 'list', { _request: {} })

  /** Follow one session: a `snapshot`, then `event` and `assistant-stream` frames. */
  async function follow(sessionId, signal, onFrame, { maxMessages } = {}) {
    const source = await gateway.wireStream.open('session/follow', {
      args: {
        request: {
          address: { kind: 'session', sessionId },
          assistantStream: true,
          ...(maxMessages ? { maxMessages } : {}),
        },
      },
    }, EMPTY_UPLINK, peer, signal)
    for await (const frame of source) {
      if (signal.aborted) break
      onFrame(frame)
    }
  }

  function failure(error) {
    // dsh allows one writer per session across every dsh process on the machine.
    if (/already owned by an active write handle/.test(String(error?.message))) {
      return {
        code: 'session-open-elsewhere',
        message: 'This conversation is open in another dsh app on this computer (a second dsh host, the terminal app or the desktop app). Close it there, then send again.',
      }
    }
    try {
      const mapped = gateway.wireStream.failure(error)
      if (mapped && typeof mapped.code === 'string') return { code: mapped.code, message: String(mapped.message) }
    } catch { /* fall through */ }
    return {
      code: typeof error?.code === 'string' ? error.code : 'internal',
      message: error instanceof Error ? error.message : String(error),
    }
  }

  return { invoke, ensureWorkspace, createSession, prompt, cancel, state, list, follow, failure }
}
