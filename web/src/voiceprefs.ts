/**
 * Voice settings chosen in the account menu: who transcribes what you say,
 * which voice answers, and how fast it talks. Kept on this device.
 */

export type Listener = 'parakeet' | 'dsh'

export const LISTENERS: { id: Listener; label: string; hint: string }[] = [
  { id: 'parakeet', label: 'Parakeet', hint: 'NVIDIA Parakeet on the computer: most accurate, about a tenth of a second.' },
  { id: 'dsh', label: 'SenseVoice', hint: "dsh's own recogniser, as the profile sets it up." },
]

/** Qwen voices; the id is what the host sends to the speech model. */
export const VOICES: { id: string; label: string }[] = [
  { id: 'Luna_v3.1', label: 'Luna' },
  { id: 'Emily_v3.1', label: 'Emily' },
  { id: 'Ava_v3.1', label: 'Ava' },
  { id: 'Eric_v3.1', label: 'Eric' },
  { id: 'Brian_v3.1', label: 'Brian' },
  { id: 'Andy_v3.1', label: 'Andy' },
]

export const SPEEDS: { value: number; label: string }[] = [
  { value: 0.9, label: '0.9×' },
  { value: 1, label: '1×' },
  { value: 1.15, label: '1.15×' },
  { value: 1.3, label: '1.3×' },
  { value: 1.5, label: '1.5×' },
]

export interface VoicePrefs { listener: Listener; voice: string; speed: number }

const KEY = 'duet:voice'
const DEFAULTS: VoicePrefs = { listener: 'parakeet', voice: 'Luna_v3.1', speed: 1 }

export function voicePrefs(): VoicePrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<VoicePrefs>
    return {
      listener: LISTENERS.some(l => l.id === saved.listener) ? saved.listener as Listener : DEFAULTS.listener,
      voice: VOICES.some(v => v.id === saved.voice) ? saved.voice as string : DEFAULTS.voice,
      speed: SPEEDS.some(s => s.value === saved.speed) ? saved.speed as number : DEFAULTS.speed,
    }
  } catch {
    return DEFAULTS
  }
}

export function setVoicePrefs(change: Partial<VoicePrefs>) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...voicePrefs(), ...change })) } catch { /* lasts until reload */ }
}
