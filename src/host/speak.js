/**
 * Turn a reply into speech for voice mode.
 *
 * First choice is an expressive cloud voice through OpenRouter, when a key is
 * set: it performs delivery tags such as [laughing] and [sighing]. Then dsh's
 * own text-to-speech service. When neither works, a Mac speaks with its
 * built-in system voice: the audio is made on this machine and nothing is sent
 * anywhere.
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const RATE = 24_000
const OPENROUTER_SPEECH = 'https://openrouter.ai/api/v1/audio/speech'

/** Delivery tags the agent may write in a spoken reply. Kept in step with the voice note in index.js. */
export const VOICE_TAGS = [
  'laughing', 'giggles', 'sighing', 'gasp', 'clears throat',
  'excited', 'curious', 'empathetic', 'whispers', 'tired', 'sarcastic', 'mischievously', 'serious',
]
const TAG = new RegExp(`\\[(?:${VOICE_TAGS.join('|')})\\]`, 'gi')

/** Remove delivery tags, for voices that would read them out as words. */
export function untagged(text) {
  return text.replace(TAG, ' ').replace(/[ \t]{2,}/g, ' ').trim()
}

/**
 * The cloud voices to try in order. Qwen performs the tags and follows a style
 * note; Kokoro is plain but cheap, billed per character, and stands in when
 * Qwen is refused (for example a 402 while the account is low).
 */
const DEFAULT_CLOUD = [
  { model: 'qwen/qwen-audio-3.1-tts-flash', voice: 'Luna_v3.1', tags: true, instructions: 'Casual, warm and relaxed, like chatting with a friend. Natural pauses, a little playful.' },
  { model: 'hexgrad/kokoro-82m', voice: 'af_heart', tags: false },
]
/** After a provider failure, do not ask it again for this long. */
const RETRY_AFTER = 10 * 60_000
/**
 * OpenRouter's Qwen voice refuses a fourth request in flight ("429: too many
 * requests"); a reply's sentences and the page's short phrases are asked for
 * together, so keep at most this many starting at once and queue the rest.
 */
const CLOUD_AT_ONCE = 2
/** Waits before asking again after a 429, in milliseconds. */
const BUSY_WAITS = [400, 900, 1800]

/** At most `limit` tasks run at once; the rest wait their turn, in order. */
function limiter(limit) {
  let running = 0
  const waiting = []
  return async function run(task) {
    if (running >= limit) await new Promise(resolve => waiting.push(resolve))
    running++
    try {
      return await task()
    } finally {
      running--
      waiting.shift()?.()
    }
  }
}

const pause = (ms, signal) => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason)
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
})

/** Markdown and other things that sound wrong when read out, reduced to plain sentences. */
export function speakable(text, max = 1500) {
  const plain = String(text)
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
    // A spoken "..." is a beat of hesitation; keep it as one character so the
    // punctuation clean-up below does not fold it into a full stop.
    .replace(/\.{3,}/g, '…')
    // The voice reads "mm" as two letters ("M, M"): say "hmm" and "uh-huh"
    // instead. Not after a number, where "mm" is millimetres.
    .replace(/(?<!\d\s?)\bmm+[- ]?hm+\b/gi, match => (match[0] === 'M' ? 'Uh-huh' : 'uh-huh'))
    .replace(/(?<!\d\s?)\bm{2,}\b/gi, match => (match[0] === 'M' ? 'Hmm' : 'hmm'))
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' a link ')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>|]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, ', ')
    .replace(/\s+([.,])/g, '$1')
    .replace(/([.,])(?:\s*[.,])+/g, '$1')
    .trim()
  if (plain.length <= max) return plain
  const cut = plain.slice(0, max)
  return `${cut.slice(0, Math.max(cut.lastIndexOf('. '), max - 200) + 1)} The rest is on screen.`
}

/** Speak with macOS `say`. Resolves to 16-bit mono PCM at 24 kHz. */
function systemVoice(text, voice, signal, speed = 1) {
  const file = join(tmpdir(), `duet-say-${randomUUID()}.wav`)
  return new Promise((resolve, reject) => {
    // The text goes in on stdin, so it can never be read as an option.
    const child = spawn('/usr/bin/say', [...(voice === undefined ? [] : ['-v', voice]), ...(speed === 1 ? [] : ['-r', String(Math.round(175 * speed))]), '-o', file, `--data-format=LEI16@${RATE}`], { stdio: ['pipe', 'ignore', 'ignore'], signal })
    child.on('error', reject)
    child.on('close', code => (code === 0 ? resolve() : reject(new Error(`say exited with ${code}`))))
    child.stdin.end(text)
  }).then(async () => {
    const wav = await readFile(file)
    // Find the data chunk; the header length varies.
    let at = 12
    while (at + 8 <= wav.length) {
      const size = wav.readUInt32LE(at + 4)
      if (wav.toString('latin1', at, at + 4) === 'data') return wav.subarray(at + 8, Math.min(wav.length, at + 8 + size))
      at += 8 + size + (size & 1)
    }
    throw new Error('say produced no audio')
  }).finally(() => rm(file, { force: true }))
}

/**
 * Ask OpenRouter for 16-bit PCM. Throws with the status on any refusal.
 * OpenRouter sends the audio as it is made (first sound in about 0.6 s, then
 * faster than it plays), so the result carries the open stream rather than
 * waiting for the whole clip.
 */
async function openRouterVoice(text, { key, model, voice, instructions, speed }, signal) {
  const response = await fetch(OPENROUTER_SPEECH, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'x-title': 'Duet' },
    body: JSON.stringify({ model, voice, input: text, response_format: 'pcm', ...(instructions === undefined ? {} : { instructions }), ...(speed === undefined || speed === 1 ? {} : { speed }) }),
    signal,
  })
  if (!response.ok) {
    const body = await response.json().catch(() => undefined)
    const error = new Error(`${model}: ${response.status} ${body?.error?.message?.slice(0, 160) ?? ''}`.trim())
    error.status = response.status
    throw error
  }
  const rate = Number(/rate=(\d+)/.exec(response.headers.get('content-type') ?? '')?.[1]) || RATE
  if (response.body === null) throw new Error(`${model}: no audio returned`)
  // Wait for the first sound, so an empty answer can still fall through to the next voice.
  const reader = response.body.getReader()
  let first = await reader.read()
  while (!first.done && first.value.length === 0) first = await reader.read()
  if (first.done) throw new Error(`${model}: no audio returned`)
  async function* stream() {
    try {
      yield Buffer.from(first.value)
      for (let next = await reader.read(); !next.done; next = await reader.read()) yield Buffer.from(next.value)
    } finally {
      reader.releaseLock()
    }
  }
  return { stream: stream(), rate }
}

/**
 * `cloud.key()` gives the OpenRouter key, or undefined for none; `cloud.voices`
 * overrides the list above.
 */
export function createSpeaker({ textToSpeech, voice = 'Samantha', logger, cloud }) {
  let providerDownUntil = 0
  let systemVoiceName = voice
  /** Per cloud model: do not ask again before this time. */
  const cloudDownUntil = new Map()
  /** A slot is held until the voice starts arriving, not while it plays. */
  const cloudSlot = limiter(CLOUD_AT_ONCE)

  /** One cloud voice; a 429 means "busy", so wait and ask the same voice again before giving up on it. */
  async function askCloud(said, options, signal) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await cloudSlot(() => openRouterVoice(said, options, signal))
      } catch (error) {
        if (error.status !== 429 || attempt >= BUSY_WAITS.length || signal.aborted) throw error
        await pause(BUSY_WAITS[attempt], signal)
      }
    }
  }

  /** `wish.voice` replaces the voice of the model whose voices share its naming; `wish.speed` applies to all. */
  async function viaCloud(text, signal, wish) {
    const key = await cloud?.key()
    if (key === undefined) return undefined
    for (const choice of cloud.voices ?? DEFAULT_CLOUD) {
      if (Date.now() < (cloudDownUntil.get(choice.model) ?? 0)) continue
      const said = choice.tags ? text : untagged(text)
      if (!/[\p{L}\p{N}]/u.test(said)) continue
      try {
        const voice = wish.voice !== undefined && wish.voice.endsWith('_v3.1') && choice.model.startsWith('qwen/qwen-audio-3.1') ? wish.voice : choice.voice
        return { ...(await askCloud(said, { key, ...choice, voice, speed: wish.speed }, signal)), source: choice.model }
      } catch (error) {
        if (signal.aborted) throw error
        // A refusal (no credit, blocked model, bad key) will not pass on the
        // next sentence either: rest that model for a while. A one-off failure
        // only skips this sentence.
        // Still busy after the retries: only skip it for a moment, so one busy
        // spell does not hand the rest of the reply to a different voice.
        const refused = [401, 402, 403, 404].includes(error.status)
        cloudDownUntil.set(choice.model, Date.now() + (refused ? RETRY_AFTER : error.status === 429 ? 2_000 : 15_000))
        logger.warn(`duet: cloud voice failed, trying the next (${error instanceof Error ? error.message : String(error)})`)
      }
    }
    return undefined
  }

  async function viaProvider(text, signal) {
    const tts = textToSpeech()
    if (tts === undefined || Date.now() < providerDownUntil) return undefined
    try {
      const spec = tts.resolve({ text })
      const parts = []
      for await (const chunk of tts.synthesize(spec, signal)) parts.push(Buffer.from(chunk))
      if (parts.length === 0) throw new Error('no audio returned')
      const rate = tts.snapshot().providers.find(p => p.id === tts.snapshot().selected)?.audio?.sampleRate ?? RATE
      return { pcm: Buffer.concat(parts), rate, source: 'provider' }
    } catch (error) {
      if (signal.aborted) throw error
      providerDownUntil = Date.now() + RETRY_AFTER
      logger.warn(`duet: dsh speech provider failed, using the system voice (${error instanceof Error ? error.message : String(error)})`)
      return undefined
    }
  }

  /**
   * Returns `{ rate, source }` with either `stream`, audio as it arrives, or
   * `pcm`, the whole clip; `'nothing'` when there is nothing to say; undefined
   * when this machine cannot speak.
   */
  async function speak(raw, signal, wish = {}) {
    const tagged = speakable(raw)
    if (!/[\p{L}\p{N}]/u.test(untagged(tagged))) return 'nothing'
    const fromCloud = await viaCloud(tagged, signal, wish)
    if (fromCloud !== undefined) return fromCloud
    const text = untagged(tagged)
    const fromProvider = await viaProvider(text, signal)
    if (fromProvider !== undefined) return fromProvider
    if (process.platform !== 'darwin') return undefined
    try {
      return { pcm: await systemVoice(text, systemVoiceName, signal, wish.speed), rate: RATE, source: 'system' }
    } catch (error) {
      if (signal.aborted || systemVoiceName === undefined) throw error
      // The chosen voice is not installed on this Mac; use its default from now on.
      systemVoiceName = undefined
      return { pcm: await systemVoice(text, undefined, signal, wish.speed), rate: RATE, source: 'system' }
    }
  }

  return { speak }
}
