/**
 * dsh-duet — host plugin entry.
 *
 * Serves a standalone web app at `/duet` and a small JSON/SSE API at
 * `/duet/api/*`. Each channel is one long-lived dsh session inside a single
 * shared workspace; the page talks only to this API, never to dsh internals.
 *
 * Every route keeps the web server's default `required` auth: a request only
 * reaches a handler with a valid login cookie from an admitted host/origin.
 */

import { hostname, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApprovals } from './src/host/approvals.js'
import { createHostApi } from './src/host/hostapi.js'
import { createHub } from './src/host/hub.js'
import { openSse, readJson, sendJson, serveStatic } from './src/host/http.js'
import { seedWorkspace } from './src/host/seed.js'
import { Store, dshHome } from './src/host/store.js'
import { compactFrame, toolLabel } from './src/host/wire.js'

export const name = 'duet'
export const inject = ['webServer', 'typertGateway', 'connection']

const HERE = dirname(fileURLToPath(import.meta.url))
const MAIN_CHANNEL = 'Everything'

export async function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console
  const base = typeof config.path === 'string' && config.path.startsWith('/') ? config.path.replace(/\/+$/, '') : '/duet'
  const workspacePath = typeof config.workspacePath === 'string' && config.workspacePath.length > 0
    ? config.workspacePath
    : join(dshHome(), 'duet')
  const webRoot = join(HERE, 'web', 'dist')

  // Kept outside the workspace so the agent cannot edit it.
  const store = await new Store(join(dshHome(), 'state', 'duet', 'state.json')).load()
  await seedWorkspace(workspacePath)
  const host = createHostApi({
    gateway: ctx.get('typertGateway'),
    connection: ctx.get('connection'),
    workspacePath,
    logger,
  })

  const hub = createHub()

  /** Which Duet thing owns a session, if any. */
  const ownerOf = sessionId => {
    const channel = store.channels.find(c => c.sessionId === sessionId)
    return channel === undefined ? undefined : { channelId: channel.id }
  }

  // Tool calls seen on Duet sessions, so an approval card can show the action
  // being decided. Bounded: only the most recent calls matter.
  const recentCalls = new Map()
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'tool/call' || ownerOf(session?.id) === undefined) return
    recentCalls.set(`${session.id}:${event.data.callId}`, toolLabel(event.data.name, event.data.arguments))
    if (recentCalls.size > 200) recentCalls.delete(recentCalls.keys().next().value)
  })

  const approvals = createApprovals({
    ownerOf,
    labelFor: (sessionId, callId) => recentCalls.get(`${sessionId}:${callId}`),
    onChange: () => hub.broadcast('approvals', approvals.list()),
  })
  ctx.on('approval/request', approvals.answer, { prepend: true })
  ctx.effect(() => () => approvals.dispose(), 'duet: pending approvals')

  /** The main thread exists from the first visit; channels are added by the user. */
  let mainPromise
  function ensureMain() {
    const existing = store.channels.find(c => c.main)
    if (existing !== undefined) return Promise.resolve(existing)
    mainPromise ??= (async () => {
      const sessionId = await host.createSession('Duet')
      return store.addChannel({ name: MAIN_CHANNEL, sessionId, main: true })
    })().finally(() => { mainPromise = undefined })
    return mainPromise
  }

  const publicChannel = c => ({ id: c.id, name: c.name, main: c.main === true, createdAt: c.createdAt })

  /** @type {Record<string, (req: any, res: any, params: string[]) => Promise<void>>} */
  const routes = {
    'GET bootstrap': async (_req, res) => {
      await ensureMain()
      sendJson(res, 200, {
        channels: store.channels.map(publicChannel),
        machine: { hostname: hostname(), platform: process.platform, user: userInfo().username },
      })
    },

    'POST channels': async (req, res) => {
      const body = await readJson(req)
      const channelName = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : ''
      if (channelName.length === 0) return sendJson(res, 400, { error: 'name is required' })
      const sessionId = await host.createSession(`Duet · ${channelName}`)
      const channel = await store.addChannel({ name: channelName, sessionId })
      sendJson(res, 201, { channel: publicChannel(channel) })
    },

    'PATCH channels/:id': async (req, res, [id]) => {
      const body = await readJson(req)
      const channelName = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : ''
      if (channelName.length === 0) return sendJson(res, 400, { error: 'name is required' })
      const channel = await store.updateChannel(id, { name: channelName })
      if (channel === undefined) return sendJson(res, 404, { error: 'no such channel' })
      sendJson(res, 200, { channel: publicChannel(channel) })
    },

    'DELETE channels/:id': async (_req, res, [id]) => {
      const channel = store.channel(id)
      if (channel === undefined) return sendJson(res, 404, { error: 'no such channel' })
      if (channel.main) return sendJson(res, 400, { error: 'the main thread cannot be removed' })
      // The session itself is kept; it stays reachable from the stock UI.
      await store.removeChannel(id)
      sendJson(res, 200, { ok: true })
    },

    'GET channels/:id/events': async (req, res, [id]) => {
      const channel = store.channel(id)
      if (channel === undefined) return sendJson(res, 404, { error: 'no such channel' })
      const sse = openSse(req, res)
      try {
        // `?raw=1` passes dsh's frames through untouched, for development.
        const raw = new URL(req.url, 'http://duet.invalid').searchParams.get('raw') === '1'
        await host.follow(channel.sessionId, sse.signal, frame => {
          const compact = raw ? frame : compactFrame(frame)
          if (compact !== undefined) sse.send('frame', compact)
        }, { maxMessages: 60 })
      } catch (error) {
        if (!sse.signal.aborted) sse.send('failure', host.failure(error))
      } finally {
        sse.end()
      }
    },

    'POST channels/:id/messages': async (req, res, [id]) => {
      const channel = store.channel(id)
      if (channel === undefined) return sendJson(res, 404, { error: 'no such channel' })
      const body = await readJson(req)
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text.length === 0) return sendJson(res, 400, { error: 'text is required' })
      const receipt = await host.prompt(channel.sessionId, text, {
        requestId: typeof body.requestId === 'string' && /^[\w-]{8,64}$/.test(body.requestId) ? body.requestId : undefined,
        mode: body.mode,
        clientTimeZone: typeof body.timeZone === 'string' ? body.timeZone : undefined,
      })
      sendJson(res, 202, receipt)
    },

    'POST channels/:id/cancel': async (_req, res, [id]) => {
      const channel = store.channel(id)
      if (channel === undefined) return sendJson(res, 404, { error: 'no such channel' })
      await host.cancel(channel.sessionId)
      sendJson(res, 202, { ok: true })
    },

    'GET stream': async (req, res) => {
      const sse = openSse(req, res)
      hub.add(sse, [['approvals', approvals.list()]])
      await new Promise(resolve => sse.signal.addEventListener('abort', resolve, { once: true }))
    },

    'POST approvals/:id': async (req, res, [id]) => {
      const body = await readJson(req)
      if (body.decision !== 'allow' && body.decision !== 'reject') return sendJson(res, 400, { error: 'decision must be allow or reject' })
      if (!approvals.decide(id, body.decision === 'allow')) return sendJson(res, 404, { error: 'this request is no longer waiting' })
      sendJson(res, 200, { ok: true })
    },

    'GET channels/:id/state': async (_req, res, [id]) => {
      const channel = store.channel(id)
      if (channel === undefined) return sendJson(res, 404, { error: 'no such channel' })
      sendJson(res, 200, await host.state(channel.sessionId))
    },
  }

  const compiled = Object.entries(routes).map(([key, handler]) => {
    const [method, pattern] = key.split(' ')
    const regex = new RegExp(`^${pattern.replace(/:[a-z]+/g, '([^/]+)')}$`)
    return { method, regex, handler }
  })

  async function handleApi(req, res, path) {
    const candidates = compiled.filter(route => route.regex.test(path))
    if (candidates.length === 0) return sendJson(res, 404, { error: 'not found' })
    const route = candidates.find(r => r.method === req.method)
    if (route === undefined) return sendJson(res, 405, { error: 'method not allowed' })
    // A state-changing request must come from this app's own page: a JSON
    // content type cannot be sent cross-site without a CORS preflight.
    if (req.method !== 'GET' && !String(req.headers['content-type'] ?? '').startsWith('application/json')) {
      return sendJson(res, 415, { error: 'application/json required' })
    }
    try {
      await route.handler(req, res, route.regex.exec(path).slice(1).map(decodeURIComponent))
    } catch (error) {
      const failure = host.failure(error)
      logger.warn(`duet: ${req.method} ${path} failed (${failure.code}: ${failure.message})`)
      if (!res.headersSent) sendJson(res, error?.status ?? 500, { error: failure.message, code: failure.code })
      else res.end()
    }
  }

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'prefix',
      path: base,
      handler: async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://duet.invalid')
        const rest = url.pathname.slice(base.length)
        if (rest !== '' && !rest.startsWith('/')) {
          // `/duetfoo` shares the prefix but is not ours.
          res.statusCode = 404
          res.end('not found')
          return
        }
        if (rest === '/api' || rest.startsWith('/api/')) {
          await handleApi(req, res, rest.slice('/api/'.length))
          return
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.statusCode = 405
          res.end()
          return
        }
        if (rest === '') {
          // Relative asset URLs need the trailing slash.
          res.statusCode = 302
          res.setHeader('location', `${base}/`)
          res.end()
          return
        }
        await serveStatic(res, webRoot, rest.slice(1))
      },
    }),
    'duet: web app and api',
  )

  logger.info(`duet: serving ${base}/ (workspace ${workspacePath})`)
}
