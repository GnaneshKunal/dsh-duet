/**
 * Voice settings chosen in the account menu: who transcribes what you say,
 * which voice answers, how fast it talks, and how hard it tries to answer
 * quickly. Kept on this device.
 */

export type Listener = 'parakeet' | 'cloud' | 'dsh'

export const LISTENERS: { id: Listener; label: string; hint: string }[] = [
  { id: 'parakeet', label: 'Parakeet', hint: 'NVIDIA Parakeet on the computer: free and instant, but loses words in noise.' },
  { id: 'cloud', label: 'Cloud', hint: 'Microsoft MAI-Transcribe through OpenRouter: holds up with people talking nearby, and spells your names right. About a second slower; around 10¢ an hour of talking.' },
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

/** How hard the agent thinks on a voice turn; 'same' keeps the profile's effort. */
export type VoiceEffort = 'off' | 'low' | 'medium' | 'same'

export const EFFORTS: { value: VoiceEffort; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'same', label: 'Typed' },
]

/** How long a quiet moment ends your turn. */
export const PAUSES: { value: number; label: string }[] = [
  { value: 450, label: '0.45 s' },
  { value: 600, label: '0.6 s' },
  { value: 800, label: '0.8 s' },
  { value: 1100, label: '1.1 s' },
]

export interface VoicePrefs {
  listener: Listener
  voice: string
  speed: number
  effort: VoiceEffort
  pause: number
  /** Play a short "mm" the moment you stop talking. */
  ack: boolean
  /** Ask the agent for turbo web search on voice turns. */
  turbo: boolean
  /** Names and words the cloud listener should expect, comma-separated. */
  terms: string
}

const KEY = 'duet:voice'
const DEFAULTS: VoicePrefs = { listener: 'cloud', voice: 'Luna_v3.1', speed: 1, effort: 'low', pause: 600, ack: true, turbo: true, terms: '' }

export function voicePrefs(): VoicePrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<VoicePrefs> & { picked?: boolean }
    return {
      // Only a recogniser the person picked counts: older saves wrote the old default along with every other setting.
      listener: saved.picked === true && LISTENERS.some(l => l.id === saved.listener) ? saved.listener as Listener : DEFAULTS.listener,
      voice: VOICES.some(v => v.id === saved.voice) ? saved.voice as string : DEFAULTS.voice,
      speed: SPEEDS.some(s => s.value === saved.speed) ? saved.speed as number : DEFAULTS.speed,
      effort: EFFORTS.some(e => e.value === saved.effort) ? saved.effort as VoiceEffort : DEFAULTS.effort,
      pause: PAUSES.some(p => p.value === saved.pause) ? saved.pause as number : DEFAULTS.pause,
      ack: typeof saved.ack === 'boolean' ? saved.ack : DEFAULTS.ack,
      turbo: typeof saved.turbo === 'boolean' ? saved.turbo : DEFAULTS.turbo,
      terms: typeof saved.terms === 'string' ? saved.terms.slice(0, 2000) : DEFAULTS.terms,
    }
  } catch {
    return DEFAULTS
  }
}

export function setVoicePrefs(change: Partial<VoicePrefs>) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...voicePrefs(), picked: change.listener !== undefined || savedPicked(), ...change })) } catch { /* lasts until reload */ }
}

function savedPicked() {
  try { return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as { picked?: boolean }).picked === true } catch { return false }
}
