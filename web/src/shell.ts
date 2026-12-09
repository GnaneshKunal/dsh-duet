/**
 * The iPhone app (ios/): the same page inside a native shell that keeps the
 * microphone on in the background and shows voice mode on the Lock Screen and
 * in the Dynamic Island. Everything here does nothing in a browser.
 */
interface Shell { version: number; backgroundAudio: boolean; debug?: boolean }

type ShellWindow = Window & {
  duetNative?: Shell
  webkit?: { messageHandlers?: { duet?: { postMessage: (message: unknown) => void } } }
}

const shell = (window as ShellWindow).duetNative
const port = (window as ShellWindow).webkit?.messageHandlers?.duet

/** Whether the microphone keeps working while another app is on screen. */
export const keepsMicInBackground = shell?.backgroundAudio === true && port !== undefined

/** Tell the app what voice mode is doing; `ended` takes it off the Lock Screen. */
export function showVoice(state: { phase: string; where: string; muted: boolean } | 'ended') {
  try {
    port?.postMessage(state === 'ended' ? { type: 'voice', phase: 'ended' } : { type: 'voice', ...state })
  } catch { /* an older app */ }
}

/** Run `handler` when "End" is tapped on the Lock Screen or in the Dynamic Island. */
export function onHangUp(handler: () => void) {
  if (port === undefined) return () => {}
  window.addEventListener('duet:hangup', handler)
  return () => window.removeEventListener('duet:hangup', handler)
}

/** Whether the app was started to record what voice mode does, for chasing a fault. */
export const shellDebug = shell?.debug === true && port !== undefined

/** A line for the app's fault log. */
export function shellLog(entry: object) {
  try { port?.postMessage({ type: 'log', text: JSON.stringify(entry) }) } catch { /* an older app */ }
}
