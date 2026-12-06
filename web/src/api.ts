/** Typed client for the plugin's /duet/api. All URLs are relative to the page. */

export interface Channel {
  id: string
  name: string
  main: boolean
  createdAt: number
}

export interface Machine {
  hostname: string
  platform: string
  user: string
}

export interface Bootstrap {
  channels: Channel[]
  machine: Machine
}

export type WireEvent =
  | { type: 'user/message'; seq: number; time: number; id: string; rpcId?: string; text: string }
  | { type: 'assistant/message'; seq: number; time: number; turn: number; step: number; text: string }
  | { type: 'tool/call'; seq: number; time: number; turn: number; callId: string; name: string; label: string }
  | { type: 'tool/result'; seq: number; time: number; turn: number; callId: string; failed: boolean }
  | { type: 'turn/start'; seq: number; time: number; turn: number }
  | { type: 'turn/end'; seq: number; time: number; turn: number; reason: string }

export type Frame =
  | {
    type: 'snapshot'
    sessionId: string
    cursor: number
    hasMore: boolean
    title?: string
    events: WireEvent[]
    live?: { attemptId: string; text: string }
  }
  | { type: 'event'; event: WireEvent }
  | { type: 'stream'; op: 'start' | 'thinking'; attemptId: string }
  | { type: 'stream'; op: 'text'; attemptId: string; text: string }
  | { type: 'stream'; op: 'end'; attemptId: string; committed: boolean }

export interface Approval {
  id: string
  channelId?: string
  toolName: string
  callId?: string
  action: string
  reason?: string
  askedAt: number
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`./api/${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`
    try {
      const parsed = await response.json()
      if (typeof parsed?.error === 'string') message = parsed.error
    } catch { /* keep the status text */ }
    throw new ApiError(response.status, message)
  }
  return response.json() as Promise<T>
}

export const api = {
  bootstrap: () => request<Bootstrap>('GET', 'bootstrap'),
  createChannel: (name: string) => request<{ channel: Channel }>('POST', 'channels', { name }),
  renameChannel: (id: string, name: string) => request<{ channel: Channel }>('PATCH', `channels/${id}`, { name }),
  removeChannel: (id: string) => request<{ ok: true }>('DELETE', `channels/${id}`, {}),
  send: (id: string, text: string, requestId: string) => request<{ requestId: string }>('POST', `channels/${id}/messages`, {
    text,
    requestId,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }),
  cancel: (id: string) => request<{ ok: true }>('POST', `channels/${id}/cancel`, {}),
  decide: (id: string, decision: 'allow' | 'reject') => request<{ ok: true }>('POST', `approvals/${id}`, { decision }),
  streamUrl: './api/stream',
  eventsUrl: (id: string) => `./api/channels/${id}/events`,
}
