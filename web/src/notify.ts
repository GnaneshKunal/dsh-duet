/** Notifications: permission, the service worker, and this device's push subscription. */

import { useCallback, useEffect, useState } from 'react'
import { api, type Note } from './api'

export type NotifyState =
  /** This browser cannot notify at all (on an iPhone: add Duet to the Home Screen first). */
  | 'unsupported'
  | 'off'
  | 'blocked'
  /** Works while Duet is open somewhere; this device has no push subscription. */
  | 'page'
  /** Reaches this device even when Duet is closed. */
  | 'push'

const supported = () => 'Notification' in window && 'serviceWorker' in navigator

let registration: Promise<ServiceWorkerRegistration> | undefined
function worker() {
  registration ??= navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)
  return registration
}

async function currentState(): Promise<NotifyState> {
  if (!supported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  if (Notification.permission !== 'granted') return 'off'
  const reg = await worker()
  const subscription = 'pushManager' in reg ? await reg.pushManager.getSubscription() : null
  if (subscription === null) return 'page'
  // Register again on every load: cheap, and it repairs a host that lost the device.
  try { await api.pushSubscribe(subscription.endpoint) } catch { return 'page' }
  return 'push'
}

/** Show a notification from an open page, through the worker so a tap can route. */
export async function showNote(note: Note) {
  if (!supported() || Notification.permission !== 'granted') return
  const reg = await worker()
  reg.active?.postMessage({ type: 'show', note })
}

export function useNotifications() {
  const [state, setState] = useState<NotifyState>(supported() ? 'off' : 'unsupported')
  const [error, setError] = useState<string>()

  useEffect(() => {
    if (!supported()) return
    void currentState().then(setState).catch(() => {})
  }, [])

  const enable = useCallback(async () => {
    setError(undefined)
    try {
      if (await Notification.requestPermission() !== 'granted') return setState(await currentState())
      const reg = await worker()
      if ('pushManager' in reg) {
        const { publicKey } = await api.pushInfo()
        const subscription = await reg.pushManager.getSubscription()
          ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey })
        await api.pushSubscribe(subscription.endpoint)
      }
      setState(await currentState())
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setState(await currentState().catch(() => 'off' as const))
    }
  }, [])

  const disable = useCallback(async () => {
    setError(undefined)
    try {
      const subscription = await (await worker()).pushManager?.getSubscription()
      if (subscription != null) {
        await api.pushUnsubscribe(subscription.endpoint)
        await subscription.unsubscribe()
      }
      setState(await currentState())
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }, [])

  return { state, error, enable, disable }
}
