import { createContext } from 'react'
import type { ThreadKind } from './api'

export interface VoiceTarget { kind: ThreadKind; id: string }

/** Voice mode belongs to the app, not to one view: it keeps going while you look at other tabs. */
export const VoiceMode = createContext<{
  active?: VoiceTarget
  /** Start talking in a thread, or stop if that thread is the one being talked in. */
  toggle: (target: VoiceTarget) => void
  /** The place in the open conversation where the voice bar goes; null when that conversation is not on screen. */
  setSlot: (element: HTMLElement | null) => void
  /** The place inside the message box where mute and end go. */
  setControls: (element: HTMLElement | null) => void
}>({ toggle() {}, setSlot() {}, setControls() {} })
