/**
 * Small touches that make the installed web app feel like a phone app, each
 * one feature-detected so older browsers simply go without.
 */
import { flushSync } from 'react-dom'

export type Direction = 'forward' | 'back' | 'fade'

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Run a state change as an animated view transition: the page slides in the
 * direction of travel while the bars around it stay put. Safari 18+, Chrome 111+.
 */
export function transition(update: () => void, direction: Direction = 'fade') {
  const start = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition
  if (start === undefined || reduced() || document.hidden) return update()
  document.documentElement.dataset.nav = direction
  start.call(document, () => flushSync(update))
}

/**
 * A light tap of the haptic engine. iOS has no Vibration API, but since iOS 18
 * toggling a switch control gives a haptic tick, so click a hidden one. Must be
 * called from a tap.
 */
export function haptic() {
  if (typeof navigator.vibrate === 'function') { navigator.vibrate(8); return }
  try {
    const label = document.createElement('label')
    label.ariaHidden = 'true'
    label.style.display = 'none'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.setAttribute('switch', '')
    label.appendChild(input)
    document.body.appendChild(label)
    label.click()
    label.remove()
  } catch { /* no haptics here */ }
}

/** The number on the Home Screen icon (installed app with notifications allowed). */
export function setBadge(count: number) {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  if (count > 0) void nav.setAppBadge?.(count).catch(() => {})
  else void nav.clearAppBadge?.().catch(() => {})
}

/** Keep the screen on while `active`, taking the lock back after the app returns. */
export function keepAwake() {
  type Sentinel = { release: () => Promise<void> }
  const lock = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<Sentinel> } }).wakeLock
  if (lock === undefined) return () => {}
  let sentinel: Sentinel | undefined
  let stopped = false
  const take = () => {
    if (stopped || document.hidden) return
    lock.request('screen').then(s => { if (stopped) void s.release(); else sentinel = s }).catch(() => {})
  }
  const onVisible = () => { if (!document.hidden) take() }
  document.addEventListener('visibilitychange', onVisible)
  take()
  return () => {
    stopped = true
    document.removeEventListener('visibilitychange', onVisible)
    void sentinel?.release().catch(() => {})
  }
}

/** Where a tapped notification asked to go, saved by the service worker. */
const INTENT_CACHE = 'duet-intent'

export interface Intent { kind: 'task' | 'channel'; id: string }

/** Take the target of a notification tapped in the last minute, if any. */
export async function claimIntent(): Promise<Intent | undefined> {
  try {
    const cache = await caches.open(INTENT_CACHE)
    const response = await cache.match('intent')
    if (response === undefined) return undefined
    await cache.delete('intent')
    const { target, at } = await response.json() as { target?: Intent; at: number }
    return target !== undefined && Date.now() - at < 60_000 ? target : undefined
  } catch {
    return undefined
  }
}
