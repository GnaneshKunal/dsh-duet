/**
 * Turn a reply into speech for voice mode.
 *
 * First choice is dsh's own text-to-speech service. When the profile has no
 * working provider, a Mac speaks with its built-in system voice instead: the
 * audio is made on this machine and nothing is sent anywhere.
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const RATE = 24_000
/** After a provider failure, do not ask it again for this long. */
const RETRY_AFTER = 10 * 60_000

/** Markdown and other things that sound wrong when read out, reduced to plain sentences. */
export function speakable(text, max = 1500) {
  const plain = String(text)
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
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
function systemVoice(text, voice, signal) {
  const file = join(tmpdir(), `duet-say-${randomUUID()}.wav`)
  return new Promise((resolve, reject) => {
    // The text goes in on stdin, so it can never be read as an option.
    const child = spawn('/usr/bin/say', [...(voice === undefined ? [] : ['-v', voice]), '-o', file, `--data-format=LEI16@${RATE}`], { stdio: ['pipe', 'ignore', 'ignore'], signal })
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

export function createSpeaker({ textToSpeech, voice = 'Samantha', logger }) {
  let providerDownUntil = 0
  let systemVoiceName = voice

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

  /** Returns `{ pcm, rate, source }`; `'nothing'` when there is nothing to say; undefined when this machine cannot speak. */
  async function speak(raw, signal) {
    const text = speakable(raw)
    if (!/[\p{L}\p{N}]/u.test(text)) return 'nothing'
    const fromProvider = await viaProvider(text, signal)
    if (fromProvider !== undefined) return fromProvider
    if (process.platform !== 'darwin') return undefined
    try {
      return { pcm: await systemVoice(text, systemVoiceName, signal), rate: RATE, source: 'system' }
    } catch (error) {
      if (signal.aborted || systemVoiceName === undefined) throw error
      // The chosen voice is not installed on this Mac; use its default from now on.
      systemVoiceName = undefined
      return { pcm: await systemVoice(text, undefined, signal), rate: RATE, source: 'system' }
    }
  }

  return { speak }
}
