/**
 * Dictation: record the microphone, hand the recording to the host, get text.
 *
 * dsh's speech service takes one complete 16 kHz mono 16-bit WAV file, so the
 * page records raw samples, resamples them and writes that header itself.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'

const RATE = 16_000

export type DictationState = 'idle' | 'starting' | 'recording' | 'transcribing'

let support: Promise<{ available: boolean; maxSeconds?: number }> | undefined
/** Whether the host can recognise speech; asked once per page load. */
function hostSupport() {
  support ??= api.dictation().catch(() => ({ available: false }))
  return support
}

export async function toWav(chunks: Float32Array[], sourceRate: number): Promise<Blob> {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(length * RATE / sourceRate)), RATE)
  const buffer = offline.createBuffer(1, Math.max(1, length), sourceRate)
  const channel = buffer.getChannelData(0)
  let at = 0
  for (const chunk of chunks) { channel.set(chunk, at); at += chunk.length }
  const source = offline.createBufferSource()
  source.buffer = buffer
  source.connect(offline.destination)
  source.start()
  const samples = (await offline.startRendering()).getChannelData(0)

  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)) }
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE')
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
  }
  return new Blob([view], { type: 'audio/wav' })
}

export function explain(failure: unknown) {
  const name = failure instanceof DOMException ? failure.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Microphone access is blocked for this page. Allow it in the browser or phone settings.'
  if (name === 'NotFoundError') return 'No microphone was found.'
  return failure instanceof Error ? failure.message : String(failure)
}

/** `onText` receives the recognised words when a recording is finished. */
export function useDictation(onText: (text: string) => void) {
  const [available, setAvailable] = useState(false)
  const [state, setState] = useState<DictationState>('idle')
  const [level, setLevel] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState<string>()
  const deliver = useRef(onText)
  deliver.current = onText
  const session = useRef<{ stop: (keep: boolean) => void } | undefined>(undefined)

  useEffect(() => {
    let live = true
    const canRecord = typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof AudioContext === 'function'
    void hostSupport().then(value => { if (live) setAvailable(value.available && canRecord) })
    return () => { live = false; session.current?.stop(false) }
  }, [])

  const start = useCallback(async () => {
    if (session.current !== undefined) return
    setError(undefined)
    setState('starting')
    try {
      const { maxSeconds = 120 } = await hostSupport()
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
      const context = new AudioContext()
      await context.resume()
      const input = context.createMediaStreamSource(stream)
      // The older processor node is the one recorder every phone browser runs.
      const tap = context.createScriptProcessor(4096, 1, 1)
      const mute = context.createGain()
      mute.gain.value = 0
      const chunks: Float32Array[] = []
      const began = performance.now()
      let ended = false

      const finish = (keep: boolean) => {
        if (ended) return
        ended = true
        session.current = undefined
        clearInterval(timer)
        tap.onaudioprocess = null
        input.disconnect(); tap.disconnect(); mute.disconnect()
        for (const track of stream.getTracks()) track.stop()
        const rate = context.sampleRate
        void context.close()
        setLevel(0)
        if (!keep || chunks.length === 0) return setState('idle')
        setState('transcribing')
        toWav(chunks, rate).then(api.transcribe).then(
          text => {
            setState('idle')
            if (text.length > 0) deliver.current(text)
            else setError('No speech was heard.')
          },
          (failure: unknown) => { setState('idle'); setError(explain(failure)) },
        )
      }

      tap.onaudioprocess = event => {
        const samples = event.inputBuffer.getChannelData(0)
        chunks.push(new Float32Array(samples))
        let sum = 0
        for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
        setLevel(Math.min(1, Math.sqrt(sum / samples.length) * 6))
      }
      input.connect(tap); tap.connect(mute); mute.connect(context.destination)

      const timer = setInterval(() => {
        const elapsed = (performance.now() - began) / 1000
        setSeconds(Math.floor(elapsed))
        // The host refuses longer recordings; stop cleanly just before.
        if (elapsed >= maxSeconds - 2) finish(true)
      }, 250)

      session.current = { stop: finish }
      setSeconds(0)
      setState('recording')
    } catch (failure) {
      setState('idle')
      setError(explain(failure))
    }
  }, [])

  const stop = useCallback(() => session.current?.stop(true), [])
  const cancel = useCallback(() => session.current?.stop(false), [])

  return { available, state, level, seconds, error, start, stop, cancel }
}
