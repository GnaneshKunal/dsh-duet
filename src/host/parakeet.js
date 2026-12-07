/**
 * Local speech-to-text with NVIDIA Parakeet on Apple Silicon.
 *
 * The model runs in a small Python server (parakeet_server.py) that `uv`
 * starts with parakeet-mlx; it stays loaded, so a sentence takes about a
 * tenth of a second. The audio never leaves this machine. When the server
 * cannot run (not a Mac with Apple Silicon, no `uv`, a failed download),
 * `transcribe` returns undefined and the caller uses dsh's speech service.
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'stt', 'parakeet_server.py')
/** The first start may download the model (about 600 MB). */
const START_TIMEOUT = 10 * 60_000
/** After the server fails to start, do not try again for this long. */
const RETRY_AFTER = 10 * 60_000

function findUv() {
  const candidates = [
    ...(process.env.PATH ?? '').split(':').filter(Boolean).map(dir => join(dir, 'uv')),
    join(homedir(), '.local', 'bin', 'uv'),
    join(homedir(), '.cargo', 'bin', 'uv'),
    '/opt/homebrew/bin/uv',
    '/usr/local/bin/uv',
  ]
  return candidates.find(path => existsSync(path))
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

export function createParakeet({ model = 'mlx-community/parakeet-tdt-0.6b-v2', logger }) {
  const supported = process.platform === 'darwin' && process.arch === 'arm64'
  let child
  let ready
  let downUntil = 0
  let stopped = false

  async function start() {
    const uv = findUv()
    if (uv === undefined) throw new Error('uv is not installed')
    const port = await freePort()
    child = spawn(uv, ['run', '--quiet', '--with', 'parakeet-mlx', 'python', SCRIPT, String(port), model], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, HF_HUB_DISABLE_PROGRESS_BARS: '1' },
    })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000) })
    const exited = new Promise(resolve => child.once('exit', code => resolve(code)))
    exited.then(code => {
      child = undefined
      ready = undefined
      if (!stopped) logger.warn(`duet: parakeet stopped (exit ${code}) ${stderr.trim().split('\n').pop() ?? ''}`)
    })
    const base = `http://127.0.0.1:${port}`
    const deadline = Date.now() + START_TIMEOUT
    while (Date.now() < deadline) {
      const health = await fetch(`${base}/health`).then(r => r.ok, () => false)
      if (health) {
        logger.info?.(`duet: parakeet ready (${model})`)
        return base
      }
      const code = await Promise.race([exited, new Promise(resolve => setTimeout(() => resolve('waiting'), 500))])
      if (code !== 'waiting') throw new Error(`exited with ${code}: ${stderr.trim().split('\n').pop() ?? ''}`)
    }
    child?.kill()
    throw new Error('took too long to start')
  }

  /** The server's address once it is up; starts it on first use. */
  function server() {
    if (!supported || stopped || Date.now() < downUntil) return Promise.resolve(undefined)
    ready ??= start().catch(error => {
      downUntil = Date.now() + RETRY_AFTER
      ready = undefined
      logger.warn(`duet: parakeet unavailable, using dsh's speech service (${error.message})`)
      return undefined
    })
    return ready
  }

  /** The text of a WAV recording, or undefined when Parakeet cannot be used. */
  async function transcribe(wav) {
    const base = await server()
    if (base === undefined) return undefined
    try {
      const response = await fetch(`${base}/transcribe`, { method: 'POST', body: wav, headers: { 'content-type': 'audio/wav' } })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error ?? `status ${response.status}`)
      return typeof body.text === 'string' ? body.text : ''
    } catch (error) {
      logger.warn(`duet: parakeet failed on a recording, using dsh's speech service (${error.message})`)
      return undefined
    }
  }

  return {
    supported,
    /** Start loading now, so the first sentence does not wait. */
    warm: () => void server(),
    transcribe,
    stop() {
      stopped = true
      child?.kill()
    },
  }
}
