/** Small HTTP helpers for the Duet routes: JSON, SSE and static files. */

import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'

const MAX_BODY = 1024 * 1024

export function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

export async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw Object.assign(new Error('request body too large'), { status: 413 })
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    throw Object.assign(new Error('invalid JSON body'), { status: 400 })
  }
}

/** Read a raw request body, refusing anything over `max` bytes. */
export async function readBytes(req, max) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > max) throw Object.assign(new Error('file too large'), { status: 413 })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** Open a Server-Sent Events response. Returns `{ send, signal }`. */
export function openSse(req, res) {
  const controller = new AbortController()
  res.statusCode = 200
  res.setHeader('content-type', 'text/event-stream; charset=utf-8')
  res.setHeader('cache-control', 'no-store, no-transform')
  res.setHeader('x-accel-buffering', 'no')
  // Identity encoding keeps the host's gzip layer from buffering the stream.
  res.setHeader('content-encoding', 'identity')
  res.flushHeaders?.()
  res.write(': open\n\n')
  const ping = setInterval(() => { res.write(': ping\n\n') }, 20_000)
  const close = () => { clearInterval(ping); controller.abort() }
  req.on('close', close)
  res.on('close', close)
  return {
    signal: controller.signal,
    send(event, data) {
      if (controller.signal.aborted) return
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    },
    end() { close(); res.end() },
  }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

/**
 * Serve one file from `root`; unknown paths fall back to index.html so the
 * page can own its own client-side routes.
 */
export async function serveStatic(res, root, relativePath) {
  const safe = normalize(relativePath).replace(/^([/\\]|\.\.[/\\]?)+/, '')
  let file = join(root, safe)
  if (file !== root && !file.startsWith(root + sep)) file = join(root, 'index.html')
  let info = await stat(file).catch(() => undefined)
  if (info === undefined || info.isDirectory()) {
    // Missing asset files are a real 404; anything else is an app route.
    if (extname(safe) !== '' && extname(safe) !== '.html') {
      res.statusCode = 404
      res.end('not found')
      return
    }
    file = join(root, 'index.html')
    info = await stat(file).catch(() => undefined)
  }
  if (info === undefined) {
    res.statusCode = 503
    res.setHeader('content-type', 'text/plain; charset=utf-8')
    res.end('Duet web app is not built yet. Run `npm run build` in the dsh-duet checkout.')
    return
  }
  const type = TYPES[extname(file)] ?? 'application/octet-stream'
  res.statusCode = 200
  res.setHeader('content-type', type)
  res.setHeader('content-length', String(info.size))
  // Vite fingerprints everything under assets/; the shell must always revalidate.
  res.setHeader('cache-control', file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache')
  createReadStream(file).pipe(res)
}
