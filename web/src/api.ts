import { voicePrefs } from './voiceprefs'
/** Typed client for the plugin's /duet/api. All URLs are relative to the page. */

export interface Channel {
  id: string
  name: string
  main: boolean
  createdAt: number
  /** The agent is in a turn right now. */
  running: boolean
  /** Time of the latest reply, 0 when there is none. */
  lastAt: number
  /** Standing instructions for this channel; empty when there are none. */
  rules: string
  /** Read up to here, on any device; replies after it are new. */
  seenAt: number
  /** Replies since `seenAt`. */
  unread: number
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
  | { type: 'user/message'; seq: number; time: number; id: string; rpcId?: string; text: string; from?: string }
  | { type: 'routine/run'; seq: number; time: number; id: string; title: string; when?: string; routineId?: string }
  | { type: 'assistant/message'; seq: number; time: number; turn: number; step: number; text: string }
  | { type: 'tool/call'; seq: number; time: number; turn: number; callId: string; name: string; label: string; done?: boolean; failed?: boolean }
  | { type: 'tool/result'; seq: number; time: number; turn: number; callId: string; failed: boolean }
  | { type: 'turn/start'; seq: number; time: number; turn: number }
  | { type: 'turn/end'; seq: number; time: number; turn: number; reason: string; message?: string }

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

export type ThreadKind = 'channels' | 'tasks'

export interface Task {
  id: string
  title: string
  channelId?: string
  status: 'working' | 'review' | 'done'
  note: string
  createdAt: number
  updatedAt: number
  /** What it changed outside itself, newest last: "posted in Slack", "edited brief.md". */
  changes: string[]
  /** When the latest of those happened. */
  changedAt?: number
}

/** One meeting as the agent last read it from the calendar. Times are milliseconds. */
export interface ScheduleEvent {
  id: string
  title: string
  start: number
  end: number
  allDay: boolean
  location?: string
  /** Video call address. */
  link?: string
  attendees?: string
  response?: 'accepted' | 'tentative' | 'needsAction'
  /** The channel it belongs to, when the agent matched one. */
  channelId?: string
}

export interface Schedule {
  events: ScheduleEvent[]
  /** When the agent last read the calendar; 0 before the first read. */
  updatedAt: number
  /** A read is running now. */
  refreshing: boolean
  /** The calendar is re-read on its own every few hours (settings flag). */
  autoRefresh: boolean
}

/** Something the person keeps in view until it is done. No agent runs for it. */
export interface TrackedItem {
  id: string
  title: string
  /** `2026-12-19`, or `2026-12-19T17:00` when a time is known. */
  due?: string
  note: string
  /** Where it came from, such as "Slack #payments"; empty when the person added it. */
  source: string
  channelId?: string
  /** The task this item was handed to, when it was. */
  taskId?: string
  status: 'open' | 'done'
  createdAt: number
  updatedAt: number
  /** The thing itself: the merge request, message or ticket it came from. */
  link?: string
  /** Someone outside is waiting, or it is costly to miss. Decides what Duet asks about. */
  critical: boolean
  /** Who closed it; `duet` closes get an undo. */
  closedBy?: 'you' | 'duet'
  closedAt?: number
  /** What Duet saw that showed it was finished. */
  closeNote?: string
}

/** Something the agent offers; nothing happens until the person accepts. */
export interface Suggestion {
  id: string
  /** do: carry out a piece of work as a task. track: keep a deadline in view. */
  kind: 'do' | 'track' | 'channel' | 'routine' | 'close'
  title: string
  why: string
  /** channel: the name it would get. */
  name?: string
  /** routine: when it would run, such as "Weekdays at 08:30". */
  when?: string
  /** routine: clock time, 24-hour, and "weekdays", "daily" or day names. */
  time?: string
  days?: string
  channelId?: string
  createdAt: number
  due?: string
  source: string
  detail: string
  /** The work acts in the person's name (sends, accepts, merges), so accepting takes two taps. */
  acts: boolean
  /** The person set it aside: it waits in Tasks and no longer shows in the conversation. */
  later?: boolean
}

export interface MadeFile {
  path: string
  name: string
  kind: 'doc' | 'page' | 'sheet' | 'deck' | 'pdf' | 'image' | 'data' | 'file'
  viewable: boolean
  size: number
  modifiedAt: number
  /** The channel whose work produced the file, when known. */
  channelId?: string
  /** The task that made it, while that task is still in the list. */
  taskId?: string
}

export interface Routine {
  id: string
  title: string
  prompt: string
  status: 'active' | 'paused' | string
  nextAt?: string
  lastAt?: string
  channelId?: string
  taskId?: string
}

/** A routine offered for one tap. */
export interface Starter {
  kind: string
  title: string
  about: string
  /** Default clock time, 24-hour. */
  time: string
  days: string
  /** Already scheduled. */
  added: boolean
  /** Offered in a chat and kept for later; kind is "idea:<suggestion id>". */
  fromChat?: boolean
  channelId?: string
}

export interface ThreadRef { kind: 'task' | 'channel'; id: string; title: string }

export interface Job {
  id: string
  kind: string
  label: string
  status: 'running' | 'stopping' | 'completed' | 'killed' | 'failed'
  progress?: string
  exitCode?: number
  startedAt: number
  finishedAt?: number
  owner: ThreadRef
}

export interface ComputerState {
  machine: Machine & { uptimeSeconds: number; load: number; cores: number; diskTotal?: number; diskFree?: number }
  active: { label: string; since: number; owner: ThreadRef }[]
  jobs: Job[]
  files: MadeFile[]
}

export interface Note {
  id: string
  title: string
  body: string
  tag: string
  target?: { kind: 'task' | 'channel'; id: string }
}

export interface Remote {
  /** missing: Tailscale is not installed. stopped: installed but not connected. */
  state: 'missing' | 'stopped' | 'off' | 'on'
  name?: string
  /** This host accepts requests for the tailnet name. */
  trusted?: boolean
  /** The address is also open to the public internet (Tailscale Funnel). */
  public?: boolean
  url?: string
  detail?: string
}

export interface Connector {
  name: string
  state: string
  error?: string
  tools?: number
  needsSignIn: boolean
}

export interface Approval {
  id: string
  channelId?: string
  taskId?: string
  toolName: string
  callId?: string
  action: string
  reason?: string
  askedAt: number
}

/**
 * What a message sent during a turn does. steer: the agent reads it at its
 * next step and adjusts. queue: it waits and runs as the next turn.
 */
export type SendMode = 'steer' | 'queue'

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

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

/** What a spoken message asks of the host: the speed-ups chosen in settings. */
function voiceTurn() {
  const prefs = voicePrefs()
  return {
    voice: true,
    ...(prefs.effort === 'same' ? {} : { effort: prefs.effort }),
    ack: prefs.ack,
    turbo: prefs.turbo,
  }
}

export const api = {
  bootstrap: () => request<Bootstrap>('GET', 'bootstrap'),
  createChannel: (name: string) => request<{ channel: Channel }>('POST', 'channels', { name }),
  schedule: () => request<Schedule>('GET', 'schedule'),
  refreshSchedule: () => request<{ started: boolean }>('POST', 'schedule/refresh', {}),
  setScheduleAutoRefresh: (on: boolean) => request<{ autoRefresh: boolean }>('POST', 'schedule/auto-refresh', { on }),
  markSeen: (id: string, at: number) => request<{ channel: Channel }>('POST', `channels/${id}/seen`, { at }),
  updateChannel: (id: string, patch: { name?: string; rules?: string }) => request<{ channel: Channel }>('PATCH', `channels/${id}`, patch),
  removeChannel: (id: string) => request<{ ok: true }>('DELETE', `channels/${id}`, {}),
  /** `cutIn`: in voice mode, what of the last spoken reply the person heard before talking over it. */
  send: (kind: ThreadKind, id: string, text: string, requestId: string, voice = false, mode?: SendMode, cutIn?: string) => request<{ requestId: string }>('POST', `${kind}/${id}/messages`, {
    text,
    requestId,
    ...(voice ? voiceTurn() : {}),
    ...(voice && cutIn !== undefined ? { cutIn } : {}),
    ...(mode === undefined ? {} : { mode }),
    timeZone,
  }),
  cancel: (kind: ThreadKind, id: string) => request<{ ok: true }>('POST', `${kind}/${id}/cancel`, {}),
  createTask: (text: string, channelId?: string, title?: string) => request<{ task: Task }>('POST', 'tasks', { text, channelId, title, timeZone }),
  setTaskStatus: (id: string, status: 'done' | 'review') => request<{ task: Task }>('POST', `tasks/${id}/status`, { status }),
  removeTask: (id: string) => request<{ ok: true }>('DELETE', `tasks/${id}`, {}),
  updateItem: (id: string, patch: { done?: boolean; title?: string; due?: string | null; note?: string }) => request<{ item: TrackedItem }>('PATCH', `items/${id}`, patch),
  removeItem: (id: string) => request<{ ok: true }>('DELETE', `items/${id}`, {}),
  /** Hand a tracked item to the agent as a task. */
  itemToTask: (id: string) => request<{ task: Task }>('POST', `items/${id}/task`, { timeZone }),
  decideSuggestion: (id: string, decision: 'accept' | 'dismiss' | 'later', time?: string) =>
    request<{ ok: true; taskId?: string; itemId?: string; channelId?: string }>('POST', `suggestions/${id}`, { decision, timeZone, time }),
  routines: () => request<{ routines: Routine[] }>('GET', 'routines'),
  starters: (channelId?: string) => request<{ starters: Starter[] }>('GET', `routines/starters${channelId !== undefined ? `?channel=${encodeURIComponent(channelId)}` : ''}`),
  addStarter: (kind: string, time: string, channelId?: string) => request<{ routines: Routine[] }>('POST', 'routines/starters', { kind, time, channelId, timeZone }),
  routineAction: (id: string, action: 'pause' | 'resume' | 'run' | 'delete') =>
    request<{ routines: Routine[] }>('POST', `routines/${encodeURIComponent(id)}`, { action }),
  pushInfo: () => request<{ publicKey: string; devices: number }>('GET', 'push'),
  pushSubscribe: (endpoint: string) => request<{ devices: number }>('POST', 'push/subscribe', { endpoint }),
  pushUnsubscribe: (endpoint: string) => request<{ devices: number }>('POST', 'push/unsubscribe', { endpoint }),
  presence: (page: string, visible: boolean) => request<{ known: boolean }>('POST', 'presence', { page, visible }),
  pushTest: () => request<{ sent: number; devices: number }>('POST', 'push/test', {}),
  remote: () => request<Remote>('GET', 'remote'),
  setRemote: (on: boolean) => request<Remote>('POST', 'remote', { on }),
  remoteLink: () => request<{ url: string; signInUrl?: string }>('GET', 'remote/link'),
  upload: async (file: File) => {
    const response = await fetch(`api/uploads?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/octet-stream' },
      body: file,
    })
    const body = await response.json().catch(() => ({})) as { path?: string; error?: string }
    if (!response.ok || body.path === undefined) throw new ApiError(response.status, body.error ?? `Upload failed (${response.status})`)
    return body.path
  },
  connectors: () => request<{ available: boolean; connectors: Connector[] }>('GET', 'connectors'),
  restartConnector: (name: string) => request<{ ok: boolean }>('POST', `connectors/${encodeURIComponent(name)}/restart`, {}),
  dictation: () => request<{ available: boolean; maxSeconds?: number; listeners?: string[] }>('GET', 'dictation'),
  transcribe: async (wav: Blob) => {
    const { listener, terms } = voicePrefs()
    const query = new URLSearchParams({ listener, ...(listener === 'cloud' && terms.trim().length > 0 ? { terms } : {}) })
    const response = await fetch(`api/dictation?${query}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/octet-stream' },
      body: wav,
    })
    const body = await response.json().catch(() => ({})) as { text?: string; error?: string }
    if (!response.ok) throw new ApiError(response.status, body.error ?? `Dictation failed (${response.status})`)
    return body.text ?? ''
  },
  /** Spoken audio for a piece of a reply; 'nothing' when there is nothing to say; undefined when the computer has no voice. */
  speech: async (text: string, signal?: AbortSignal) => {
    const response = await fetch('api/speech', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, voice: voicePrefs().voice, speed: voicePrefs().speed }),
      signal,
    })
    if (response.status === 204) return 'nothing' as const
    if (response.status !== 200 || response.body === null) return undefined
    // The body is the voice as it is made: play it while it arrives.
    return { body: response.body, rate: Number(response.headers.get('x-sample-rate')) || 24000 }
  },
  computer: () => request<ComputerState>('GET', 'computer'),
  jobOutput: (id: string) => request<{ text: string; truncated: boolean; status: Job['status'] }>('GET', `jobs/${encodeURIComponent(id)}/output`),
  stopJob: (id: string) => request<{ result: string }>('POST', `jobs/${encodeURIComponent(id)}/stop`, {}),
  fileUrl: (path: string, download = false) => `api/files/file?path=${encodeURIComponent(path)}${download ? '&download=1' : ''}`,
  made: () => request<{ files: MadeFile[] }>('GET', 'made'),
  madeUrl: (path: string, download = false) => `./api/made/file?path=${encodeURIComponent(path)}${download ? '&download=1' : ''}`,
  decide: (id: string, decision: 'allow' | 'reject') => request<{ ok: true }>('POST', `approvals/${id}`, { decision }),
  streamUrl: (page: string, visible: boolean) => `./api/stream?page=${encodeURIComponent(page)}&visible=${visible ? 1 : 0}`,
  eventsUrl: (kind: ThreadKind, id: string) => `./api/${kind}/${id}/events`,
}
