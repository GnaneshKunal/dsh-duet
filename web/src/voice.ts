/**
 * Voice mode's audio engine: one microphone stream and one audio output for a
 * whole conversation. It decides when the person has finished a sentence,
 * hands the recording over for recognition, and plays the spoken reply.
 */

import { api } from './api'
import { explain, toWav } from './dictation'
import { voicePrefs } from './voiceprefs'

export type VoicePhase =
  /** Waiting for the person to start talking. */
  | 'listening'
  /** The person is talking. */
  | 'hearing'
  /** Turning the recording into words. */
  | 'transcribing'
  /** The agent is working on its answer. */
  | 'thinking'
  | 'speaking'
  /**
   * The app went to the background (or the system took the microphone), so
   * the microphone is off; it comes back by itself or with a tap.
   */
  | 'paused'

interface Callbacks {
  onPhase: (phase: VoicePhase) => void
  onLevel: (level: number) => void
  /**
   * The person started talking over the agent: while it spoke (`heard` is what
   * of the reply had started playing) or while it was still working.
   */
  onInterrupt: (during: 'speaking' | 'thinking', heard: string) => void
  /** The person said something; send it. */
  onHeard: (text: string) => void
  onError: (message: string) => void
}

const MIN_SPEECH_MS = 300
const MAX_UTTERANCE_MS = 60_000
/** Talking over the reply for this long stops it. */
const BARGE_MS = 350

/** Said the moment the person stops, so the wait is not dead air. Kept in step with the voice note in index.js. */
const ACKS = ['Lemme think.', 'Hmm, lemme see.', 'Hmm... lemme think.', 'One sec.', 'Okay, lemme check.', 'Uhh, lemme check.', 'Ooh, okay. Lemme see.']
/**
 * Said softly when the person talks over the agent, so they know it stopped to listen.
 * Never spelled "Mm": the voice says that as two letters, "M, M".
 */
const YIELD = ['Uh-huh.', 'Hmm?', 'Oh?', 'Oh, okay.']
/** Said when the agent has been quiet a while, working. */
const STILL = ['Still on it.', 'Uhh, still on it.', 'Ooh, hang on, nearly there.', 'Hmm, gimme a sec.', 'Bear with me, still checking.']

type Clip = { pcm: ArrayBuffer; rate: number }
/** Rendered clips, by voice, speed and text, kept for the life of the page. */
const clipCache = new Map<string, Promise<Clip | undefined>>()

function clip(text: string) {
  const { voice, speed } = voicePrefs()
  const key = `${voice}|${speed}|${text}`
  let found = clipCache.get(key)
  if (found === undefined) {
    found = api.speech(text)
      .then(async audio => (audio === undefined || audio === 'nothing' ? undefined : { pcm: await new Response(audio.body).arrayBuffer(), rate: audio.rate }))
      .catch(() => undefined)
    clipCache.set(key, found)
    // Not kept when it failed, so the next use asks again.
    void found.then(audio => { if (audio === undefined && clipCache.get(key) === found) clipCache.delete(key) })
  }
  return found
}

const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]

/** 16-bit little-endian PCM to samples, from any byte offset. */
function samplesOf(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Float32Array(bytes.byteLength >> 1)
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 0x8000
  return out
}

export class VoiceSession {
  private context?: AudioContext
  private stream?: MediaStream
  private nodes: AudioNode[] = []
  private phase: VoicePhase = 'listening'
  private chunks: Float32Array[] = []
  private preroll: Float32Array[] = []
  private floor = 0.004
  private loud = 0
  private speechMs = 0
  private silenceMs = 0
  private speechAbort?: AbortController
  private queue: Promise<void> = Promise.resolve()
  private waiting = 0
  private replyOpen = false
  private bargeMs = 0
  private closed = false
  private muted = false
  /** Counts pauses, so a resume still on its way knows the app left again. */
  private pauses = 0
  /** Short phrases queued or playing. */
  private clipping = 0
  /** The pieces of the current reply that have started playing, for an interruption. */
  private spoken: string[] = []
  /** When the last sound finished playing. */
  private lastSound = performance.now()
  /** Quiet this long after speech means the sentence is over; from settings. */
  private endSilenceMs = voicePrefs().pause

  constructor(private readonly callbacks: Callbacks) {}

  private probed = { frames: 0, peak: 0 }

  /** For finding out why a phone stops hearing: what the microphone delivered since the last call. */
  probe() {
    const track = this.stream?.getAudioTracks()[0]
    const seen = { ...this.probed, phase: this.phase, context: this.context?.state, track: track === undefined ? 'none' : `${track.readyState}${track.muted ? ' muted' : ''}` }
    this.probed = { frames: 0, peak: 0 }
    return seen
  }

  /** Must be called from a tap: phones only start audio on a gesture. */
  async start() {
    try {
      audioSession('play-and-record')
      this.context = new AudioContext()
      await this.context.resume()
      await this.openMic()
      if (this.closed) return this.stop()
      // Left the screen while the microphone was opening: stay paused.
      if ((this.phase as VoicePhase) !== 'paused') this.setPhase('listening')
      // Render the short phrases now, so they play at once when wanted: one
      // at a time, so they never crowd out the voice of a reply.
      if (voicePrefs().ack) void [...ACKS, ...STILL, ...YIELD].reduce((done, text) => done.then(() => clip(text)), Promise.resolve<unknown>(undefined))
    } catch (failure) {
      this.callbacks.onError(explain(failure))
      this.stop()
    }
  }

  /** A fresh microphone stream, wired to `hear`. */
  private async openMic() {
    const context = this.context as AudioContext
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    if (this.closed || this.phase === 'paused') { for (const track of stream.getTracks()) track.stop(); return }
    this.closeMic()
    this.stream = stream
    for (const track of stream.getTracks()) {
      track.enabled = !this.muted
      // A phone call, Siri or another app took the microphone.
      track.addEventListener('ended', () => { if (this.stream === stream) this.pause() }, { once: true })
    }
    const input = context.createMediaStreamSource(stream)
    const tap = context.createScriptProcessor(2048, 1, 1)
    const mute = context.createGain()
    mute.gain.value = 0
    tap.onaudioprocess = event => this.hear(event.inputBuffer.getChannelData(0))
    input.connect(tap); tap.connect(mute); mute.connect(context.destination)
    this.nodes = [input, tap, mute]
  }

  private closeMic() {
    for (const node of this.nodes) node.disconnect()
    this.nodes = []
    for (const track of this.stream?.getTracks() ?? []) track.stop()
    this.stream = undefined
  }

  /**
   * The app left the screen: a phone freezes the page and cuts the
   * microphone, so stop cleanly instead of leaving a dead session that looks
   * alive. Whatever was being said or recorded is dropped.
   */
  pause() {
    if (this.closed || this.context === undefined) return
    this.pauses++
    if (this.phase === 'paused') return
    this.silence()
    this.closeMic()
    this.chunks = []
    this.preroll = []
    this.callbacks.onLevel(0)
    void this.context.suspend().catch(() => {})
    this.setPhaseKeeping('paused')
  }

  /**
   * Back on screen: open the microphone again and listen. A phone may want a
   * tap before audio restarts; then this returns false and stays paused.
   */
  async resume() {
    if (this.closed || this.phase !== 'paused') return true
    const pauses = this.pauses
    try {
      if (this.context === undefined || this.context.state === 'closed') this.context = new AudioContext()
      // An interrupted context can hang on resume rather than fail.
      await Promise.race([this.context.resume(), new Promise(resolve => setTimeout(resolve, 1500))])
      // Left the screen again while the audio was waking up.
      if (this.pauses !== pauses) { void this.context.suspend().catch(() => {}); return true }
      if (this.context.state !== 'running') return false
      this.phase = 'listening'
      await this.openMic()
      // Hidden again while the microphone was opening.
      if (this.closed || (this.phase as VoicePhase) === 'paused') return true
      this.setPhase('listening')
      return true
    } catch {
      this.closeMic()
      this.setPhaseKeeping('paused')
      return false
    }
  }

  private setPhase(phase: VoicePhase) {
    this.phase = phase
    if (phase === 'listening') { this.endSilenceMs = voicePrefs().pause; this.chunks = []; this.preroll = []; this.loud = 0; this.speechMs = 0; this.silenceMs = 0 }
    this.callbacks.onPhase(phase)
  }

  private hear(samples: Float32Array) {
    if (this.context === undefined || this.muted || this.phase === 'transcribing' || this.phase === 'paused') return
    let sum = 0
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
    const rms = Math.sqrt(sum / samples.length)
    this.probed.frames++
    if (rms > this.probed.peak) this.probed.peak = rms
    const ms = samples.length / this.context.sampleRate * 1000
    if (this.phase !== 'speaking') this.callbacks.onLevel(Math.min(1, rms * 7))

    // The room's own noise: follows quiet moments quickly and loud ones slowly.
    this.floor = rms < this.floor ? rms * 0.3 + this.floor * 0.7 : this.floor * 1.002
    const speaking = rms > Math.max(0.012, this.floor * 3.5)
    const copy = new Float32Array(samples)

    if (this.phase === 'speaking' || this.phase === 'thinking') {
      // Talking over the agent, while it speaks or while it works. Only a
      // clear, sustained voice counts, so its own sounds do not stop it.
      this.preroll.push(copy)
      if (this.preroll.length > 12) this.preroll.shift()
      const loud = rms > Math.max(0.04, this.floor * 6)
      this.bargeMs = loud ? this.bargeMs + ms : Math.max(0, this.bargeMs - ms)
      if (this.bargeMs < BARGE_MS) return
      const during = this.phase
      const heard = this.spoken.join(' ')
      this.silence()
      this.chunks = this.preroll
      this.preroll = []
      this.speechMs = this.bargeMs
      this.silenceMs = 0
      this.setPhaseKeeping('hearing')
      this.callbacks.onInterrupt(during, heard)
      // A soft "mm-hm" that it heard; the echo canceller keeps it out of the recording.
      if (voicePrefs().ack) this.sayClip(pick(YIELD), 0.55)
      return
    }

    if (this.phase === 'listening') {
      this.preroll.push(copy)
      if (this.preroll.length > 6) this.preroll.shift()
      this.loud = speaking ? this.loud + 1 : 0
      if (this.loud >= 2) {
        // Keep the moment just before the voice was noticed, or first words are clipped.
        this.chunks = this.preroll
        this.preroll = []
        this.speechMs = ms * 2
        this.silenceMs = 0
        this.setPhaseKeeping('hearing')
      }
      return
    }

    this.chunks.push(copy)
    if (speaking) { this.speechMs += ms; this.silenceMs = 0 } else this.silenceMs += ms
    const total = this.chunks.length * ms
    if ((this.silenceMs >= this.endSilenceMs && this.speechMs >= MIN_SPEECH_MS) || total >= MAX_UTTERANCE_MS) void this.finishUtterance()
    else if (this.silenceMs >= Math.max(1400, this.endSilenceMs * 2)) this.setPhase('listening')
  }

  /** Change phase without clearing what has been recorded. */
  private setPhaseKeeping(phase: VoicePhase) {
    this.phase = phase
    this.callbacks.onPhase(phase)
  }

  /** A muted microphone hears nothing; a reply that is being spoken carries on. */
  setMuted(muted: boolean) {
    this.muted = muted
    for (const track of this.stream?.getTracks() ?? []) track.enabled = !muted
    if (muted && this.phase === 'hearing') this.setPhase('listening')
    if (muted) this.callbacks.onLevel(0)
  }

  /** Stop waiting for a pause and send what was said so far. */
  sendNow() {
    if (this.phase === 'hearing') void this.finishUtterance()
  }

  private async finishUtterance() {
    if (this.context === undefined) return
    const chunks = this.chunks
    this.setPhaseKeeping('transcribing')
    this.callbacks.onLevel(0)
    try {
      const text = await api.transcribe(await toWav(chunks, this.context.sampleRate))
      if (this.closed || this.phase === 'paused') return
      if (text.length === 0) return this.setPhase('listening')
      this.setPhaseKeeping('thinking')
      this.spoken = []
      this.preroll = []
      this.bargeMs = 0
      this.acknowledge()
      this.callbacks.onHeard(text)
    } catch (failure) {
      if (this.closed || this.phase === 'paused') return
      this.callbacks.onError(explain(failure))
      this.setPhase('listening')
    }
  }

  /**
   * Say one piece of the reply. Pieces are fetched at once and played in the
   * order given, so speech starts while the rest is still being written.
   */
  say(text: string) {
    if (this.closed || this.context === undefined || this.phase === 'paused') return
    if (this.speechAbort === undefined || this.speechAbort.signal.aborted) this.speechAbort = new AbortController()
    const signal = this.speechAbort.signal
    this.replyOpen = true
    this.waiting++
    const fetched = api.speech(text, signal).catch(() => undefined)
    this.queue = this.queue.then(async () => {
      const audio = await fetched
      if (signal.aborted || this.closed || audio === 'nothing') return
      if (this.phase !== 'speaking') { this.preroll = []; this.bargeMs = 0; this.setPhaseKeeping('speaking') }
      this.spoken.push(text)
      if (audio === undefined) await this.deviceVoice(text, signal)
      else await this.playStream(audio.body, audio.rate, signal)
    }).catch(() => {}).then(() => {
      if (signal.aborted) return
      this.waiting--
      this.settle(signal)
    })
  }

  /** "Lemme think" ahead of the reply, when wanted. The microphone is off while thinking. */
  private acknowledge() {
    if (voicePrefs().ack) this.sayClip(pick(ACKS))
  }

  /**
   * While the agent works in silence: a short "still on it". Only when nothing
   * is playing or waiting to play, so it never talks over the answer.
   */
  stillWorking() {
    if (!voicePrefs().ack || this.closed || this.phase === 'paused' || this.waiting > 0 || this.clipping > 0) return
    if (performance.now() - this.lastSound < 4000) return
    this.sayClip(pick(STILL))
  }

  /** How long nothing has been playing, in milliseconds. */
  quietFor() {
    return this.waiting > 0 || this.clipping > 0 ? 0 : performance.now() - this.lastSound
  }

  /** Play a short pre-rendered phrase, in turn with the reply. */
  private sayClip(text: string, volume = 1) {
    if (this.context === undefined || this.phase === 'paused') return
    if (this.speechAbort === undefined || this.speechAbort.signal.aborted) this.speechAbort = new AbortController()
    const signal = this.speechAbort.signal
    // Only if it is already rendered: a late phrase would land on top of the answer.
    const ready = Promise.race([clip(text), new Promise<undefined>(resolve => setTimeout(resolve, 150, undefined))])
    this.clipping++
    this.queue = this.queue.then(async () => {
      const audio = await ready
      if (audio === undefined || signal.aborted || this.closed) return
      await this.play(audio.pcm, audio.rate, signal, volume)
    }).catch(() => {}).then(() => { this.clipping--; this.lastSound = performance.now() })
  }

  /** The reply is complete; listen again once everything queued has been said. */
  endReply() {
    this.replyOpen = false
    this.settle(this.speechAbort?.signal)
  }

  private settle(signal?: AbortSignal) {
    if (this.replyOpen || this.waiting > 0 || this.closed) return
    // Let the speaker's tail die away so it is not heard as the person.
    setTimeout(() => {
      if (this.closed || signal?.aborted || this.replyOpen || this.waiting > 0) return
      if (this.phase === 'speaking' || this.phase === 'thinking') this.setPhase('listening')
    }, 250)
  }

  private silence() {
    this.speechAbort?.abort()
    this.waiting = 0
    this.replyOpen = false
  }

  private play(pcm: ArrayBuffer, rate: number, signal: AbortSignal, volume = 1) {
    const context = this.context as AudioContext
    const ints = new Int16Array(pcm, 0, Math.floor(pcm.byteLength / 2))
    const buffer = context.createBuffer(1, Math.max(1, ints.length), rate)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < ints.length; i++) channel[i] = ints[i] / 0x8000
    return new Promise<void>(resolve => {
      const source = context.createBufferSource()
      source.buffer = buffer
      if (volume === 1) source.connect(context.destination)
      else {
        const gain = context.createGain()
        gain.gain.value = volume
        source.connect(gain)
        gain.connect(context.destination)
      }
      source.onended = () => resolve()
      signal.addEventListener('abort', () => { try { source.stop() } catch {} }, { once: true })
      source.start()
    })
  }

  /**
   * Play audio while it downloads: each block is scheduled right after the
   * last, so the voice starts with the first bytes instead of the whole clip.
   */
  private async playStream(body: ReadableStream<Uint8Array>, rate: number, signal: AbortSignal) {
    const context = this.context as AudioContext
    const reader = body.getReader()
    const sources = new Set<AudioBufferSourceNode>()
    const stopAll = () => { for (const source of sources) try { source.stop() } catch {} }
    signal.addEventListener('abort', stopAll, { once: true })
    // Blocks of at least a tenth of a second: fewer nodes, no clicks.
    const block = Math.round(rate * 0.1) * 2
    let pending = new Uint8Array(0)
    let end = 0
    const schedule = (bytes: Uint8Array) => {
      const samples = samplesOf(bytes)
      if (samples.length === 0) return
      const buffer = context.createBuffer(1, samples.length, rate)
      buffer.getChannelData(0).set(samples)
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      // A small lead on the first block, or when the download fell behind.
      const start = Math.max(end, context.currentTime + 0.04)
      source.start(start)
      end = start + buffer.duration
      sources.add(source)
      source.onended = () => sources.delete(source)
    }
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (signal.aborted) { void reader.cancel().catch(() => {}); return }
        if (done) break
        const joined = new Uint8Array(pending.length + value.length)
        joined.set(pending); joined.set(value, pending.length)
        pending = joined
        if (pending.length >= block) {
          const even = pending.length & ~1
          schedule(pending.subarray(0, even))
          pending = pending.slice(even)
        }
      }
    } catch {
      if (signal.aborted) return
    }
    if (pending.length >= 2) schedule(pending.subarray(0, pending.length & ~1))
    // Resolve once the last block has played, or at once when stopped.
    await new Promise<void>(resolve => {
      const left = end - context.currentTime
      if (left <= 0 || signal.aborted) return resolve()
      const timer = setTimeout(resolve, left * 1000)
      signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
    })
    this.lastSound = performance.now()
  }

  /** The phone's or browser's own voice, when the computer has none. */
  private deviceVoice(text: string, signal: AbortSignal) {
    if (!('speechSynthesis' in window)) return Promise.resolve()
    return new Promise<void>(resolve => {
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.rate = voicePrefs().speed
      utterance.onend = () => resolve()
      utterance.onerror = () => resolve()
      signal.addEventListener('abort', () => { speechSynthesis.cancel(); resolve() }, { once: true })
      speechSynthesis.speak(utterance)
    })
  }

  /** Stop talking and listen. Also used when there is nothing to say. */
  listen() {
    this.silence()
    if (!this.closed && this.phase !== 'paused') this.setPhase('listening')
  }

  stop() {
    this.closed = true
    this.speechAbort?.abort()
    this.closeMic()
    void this.context?.close().catch(() => {})
    this.context = undefined
    audioSession('auto')
  }
}

/**
 * Say what kind of sound the page makes (Safari 16.4+). A two-way session is
 * what lets the iPhone app keep listening and talking with another app on
 * screen: WebKit pauses any other page's audio the moment it is hidden.
 */
function audioSession(type: 'play-and-record' | 'auto') {
  try {
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
    if (session !== undefined) session.type = type
  } catch { /* not this browser */ }
}
