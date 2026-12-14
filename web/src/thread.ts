/** Turns the channel's frame stream into the list the chat view renders. */

import { useCallback, useEffect, useReducer, useRef } from 'react'
import { api, type Frame, type SendMode, type ThreadKind, type WireEvent } from './api'
import { recallThread, rememberThread } from './cache'

/** Items of a thread kept on the device for the next visit. */
const KEPT = 80

export interface Step {
  callId: string
  label: string
  status: 'running' | 'done' | 'failed'
}

export type Item =
  | { kind: 'user'; key: string; text: string; time: number; pending?: boolean; failed?: boolean; from?: string }
  | { kind: 'assistant'; key: string; text: string; time: number }
  | { kind: 'steps'; key: string; steps: Step[] }
  /** A routine started this turn on its schedule. */
  | { kind: 'routine'; key: string; title: string; when?: string; routineId?: string; time: number; failed?: string }

export interface Thread {
  status: 'connecting' | 'live' | 'offline'
  items: Item[]
  running: boolean
  /** Text of the assistant reply being streamed right now. */
  streaming: string
  thinking: boolean
  error?: string
}

type Action =
  | { type: 'frame'; frame: Frame }
  | { type: 'status'; status: Thread['status'] }
  | { type: 'optimistic'; rpcId: string; text: string }
  | { type: 'send-failed'; rpcId: string; error: string }
  | { type: 'reset'; items?: Item[] }

const EMPTY: Thread = { status: 'connecting', items: [], running: false, streaming: '', thinking: false }

function applyEvent(thread: Thread, event: WireEvent): Thread {
  const items = thread.items
  switch (event.type) {
    case 'user/message': {
      const key = `u:${event.rpcId ?? event.id}`
      const item: Item = { kind: 'user', key, text: event.text, time: event.time, from: event.from }
      const index = items.findIndex(i => i.key === key)
      return { ...thread, items: index === -1 ? [...items, item] : items.map((i, n) => (n === index ? item : i)) }
    }
    case 'assistant/message':
      return {
        ...thread,
        streaming: '',
        thinking: false,
        items: [...items, { kind: 'assistant', key: `a:${event.seq}`, text: event.text, time: event.time }],
      }
    case 'tool/call': {
      const step: Step = { callId: event.callId, label: event.label, status: event.done === true ? (event.failed === true ? 'failed' : 'done') : 'running' }
      const last = items[items.length - 1]
      // Consecutive tool calls collapse into one group.
      if (last?.kind === 'steps') {
        return { ...thread, items: [...items.slice(0, -1), { ...last, steps: [...last.steps, step] }] }
      }
      return { ...thread, items: [...items, { kind: 'steps', key: `s:${event.seq}`, steps: [step] }] }
    }
    case 'routine/run': {
      const key = `r:${event.id}`
      if (items.some(i => i.key === key)) return thread
      return { ...thread, items: [...items, { kind: 'routine', key, title: event.title, when: event.when, routineId: event.routineId, time: event.time }] }
    }
    case 'tool/result':
      return {
        ...thread,
        items: items.map(item => (item.kind !== 'steps' ? item : {
          ...item,
          steps: item.steps.map(s => (s.callId === event.callId ? { ...s, status: event.failed ? 'failed' : 'done' } : s)),
        })),
      }
    case 'turn/start':
      return { ...thread, running: true, error: undefined }
    case 'turn/end': {
      const failed = event.reason === 'error' ? (event.message ?? 'Stopped: error') : undefined
      // A routine whose run failed before it said anything carries the reason on its own row.
      const runAt = failed === undefined ? -1 : items.map(i => i.kind).lastIndexOf('routine')
      const silent = runAt !== -1 && !items.slice(runAt + 1).some(i => i.kind === 'assistant' || i.kind === 'user')
      return {
        ...thread,
        running: false,
        streaming: '',
        thinking: false,
        error: event.reason === 'completed' || event.reason === 'cancelled' ? undefined : failed ?? `Stopped: ${event.reason}`,
        // A step still marked running when the turn ends was interrupted.
        items: items.map((item, index) => (item.kind === 'routine' && index === runAt && silent ? { ...item, failed }
          : item.kind !== 'steps' ? item : {
            ...item,
            steps: item.steps.map(s => (s.status === 'running' ? { ...s, status: 'failed' } : s)),
          })),
      }
    }
  }
}

function reduce(thread: Thread, action: Action): Thread {
  switch (action.type) {
    case 'reset':
      // What this device saved shows at once; the host's snapshot replaces it.
      return action.items === undefined ? EMPTY : { ...EMPTY, items: action.items }
    case 'status':
      return { ...thread, status: action.status }
    case 'optimistic':
      return {
        ...thread,
        items: [...thread.items, { kind: 'user', key: `u:${action.rpcId}`, text: action.text, time: Date.now(), pending: true }],
      }
    case 'send-failed':
      return {
        ...thread,
        error: action.error,
        items: thread.items.map(i => (i.key === `u:${action.rpcId}` && i.kind === 'user' ? { ...i, pending: false, failed: true } : i)),
      }
    case 'frame': {
      const frame = action.frame
      if (frame.type === 'snapshot') {
        // Messages sent but not yet in the log survive a reconnect.
        const pending = thread.items.filter(i => i.kind === 'user' && i.pending)
        let next: Thread = { ...EMPTY, status: 'live' }
        for (const event of frame.events) next = applyEvent(next, event)
        const known = new Set(next.items.map(i => i.key))
        next = { ...next, items: [...next.items, ...pending.filter(i => !known.has(i.key))] }
        if (frame.live !== undefined) next = { ...next, running: true, streaming: frame.live.text }
        return next
      }
      if (frame.type === 'event') return applyEvent(thread, frame.event)
      switch (frame.op) {
        case 'start':
          return { ...thread, running: true, streaming: '', thinking: false }
        case 'thinking':
          return { ...thread, thinking: true }
        case 'text':
          return { ...thread, thinking: false, streaming: thread.streaming + frame.text }
        case 'end':
          // A committed attempt arrives as an assistant/message event.
          return frame.committed ? thread : { ...thread, streaming: '', thinking: false }
      }
    }
  }
}

export function useThread(kind: ThreadKind, threadId: string | undefined) {
  const [thread, dispatch] = useReducer(reduce, EMPTY)
  const ref = useRef({ kind, id: threadId })
  ref.current = { kind, id: threadId }

  useEffect(() => {
    dispatch({ type: 'reset', items: threadId === undefined ? undefined : recallThread<Item[]>(`${kind}:${threadId}`) })
    if (threadId === undefined) return
    const source = new EventSource(api.eventsUrl(kind, threadId))
    source.addEventListener('frame', event => {
      dispatch({ type: 'frame', frame: JSON.parse((event as MessageEvent<string>).data) as Frame })
    })
    source.addEventListener('open', () => dispatch({ type: 'status', status: 'live' }))
    // EventSource reconnects on its own; the next snapshot rebuilds the list.
    source.addEventListener('error', () => dispatch({ type: 'status', status: 'offline' }))
    return () => source.close()
  }, [kind, threadId])

  // Save what the host confirmed, a little after it settles.
  useEffect(() => {
    if (threadId === undefined || thread.status !== 'live' || thread.running) return
    const key = `${kind}:${threadId}`
    const items = thread.items.filter(i => i.kind !== 'user' || (i.pending !== true && i.failed !== true)).slice(-KEPT)
    const timer = setTimeout(() => rememberThread(key, items), 400)
    return () => clearTimeout(timer)
  }, [kind, threadId, thread.items, thread.status, thread.running])

  const send = useCallback(async (text: string, options?: { voice?: boolean; mode?: SendMode; cutIn?: string }) => {
    const { kind: k, id } = ref.current
    if (id === undefined) return
    const rpcId = crypto.randomUUID()
    dispatch({ type: 'optimistic', rpcId, text })
    try {
      await api.send(k, id, text, rpcId, options?.voice === true, options?.mode, options?.cutIn)
    } catch (error) {
      dispatch({ type: 'send-failed', rpcId, error: error instanceof Error ? error.message : String(error) })
    }
  }, [])

  const stop = useCallback(() => {
    const { kind: k, id } = ref.current
    if (id !== undefined) void api.cancel(k, id).catch(() => {})
  }, [])

  return { thread, send, stop }
}
