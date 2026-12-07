import type { SendMode } from './api'

/** What a message sent while the agent is working does, chosen once in the account menu. */
const KEY = 'duet:send-mode'

export const SEND_MODES: { id: SendMode; label: string; hint: string }[] = [
  { id: 'steer', label: 'Steer', hint: 'It reads your message at its next step and changes course.' },
  { id: 'queue', label: 'Queue', hint: 'Your message waits and runs after the current turn.' },
]

export function sendMode(): SendMode {
  try { return localStorage.getItem(KEY) === 'queue' ? 'queue' : 'steer' } catch { return 'steer' }
}

export function setSendMode(mode: SendMode) {
  try { localStorage.setItem(KEY, mode) } catch { /* the choice lasts until reload */ }
}
