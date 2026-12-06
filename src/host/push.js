/**
 * Web Push without a library.
 *
 * A push carries no payload: it only wakes the page's service worker, which
 * then asks this host (with the login cookie) what to show. So nothing about
 * a conversation ever passes through the browser vendor's push service, and
 * no payload encryption is needed. Only the VAPID signature is.
 */

import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const b64url = input => Buffer.from(input).toString('base64url')

// Push services a browser can hand out. Anything else is refused, so a
// subscription cannot be used to make this host call an arbitrary address.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /(^|\.)push\.apple\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/,
]

export function isPushEndpoint(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && PUSH_HOSTS.some(pattern => pattern.test(url.hostname))
  } catch {
    return false
  }
}

export async function createPush({ file, contact, logger }) {
  let state
  try {
    state = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  if (state?.privateJwk === undefined) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    state = { privateJwk: privateKey.export({ format: 'jwk' }), subscriptions: [] }
  }
  if (!Array.isArray(state.subscriptions)) state.subscriptions = []

  const privateKey = createPrivateKey({ key: state.privateJwk, format: 'jwk' })
  // Uncompressed P-256 point, the form `applicationServerKey` expects.
  const publicKey = b64url(Buffer.concat([
    Buffer.from([4]),
    Buffer.from(state.privateJwk.x, 'base64url'),
    Buffer.from(state.privateJwk.y, 'base64url'),
  ]))

  let writing = Promise.resolve()
  const save = () => {
    const snapshot = JSON.stringify(state, null, 2)
    writing = writing.catch(() => {}).then(async () => {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, snapshot, { mode: 0o600 })
    })
    return writing
  }
  await save()

  function authorization(endpoint) {
    const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
    const claims = b64url(JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      sub: contact,
    }))
    const signature = sign('sha256', Buffer.from(`${header}.${claims}`), { key: privateKey, dsaEncoding: 'ieee-p1363' })
    return `vapid t=${header}.${claims}.${b64url(signature)}, k=${publicKey}`
  }

  async function subscribe(endpoint) {
    if (!isPushEndpoint(endpoint)) return false
    if (!state.subscriptions.some(s => s.endpoint === endpoint)) {
      state.subscriptions.push({ endpoint, createdAt: Date.now() })
      // A phone re-subscribes now and then; keep the list from growing forever.
      state.subscriptions = state.subscriptions.slice(-20)
      await save()
    }
    return true
  }

  async function unsubscribe(endpoint) {
    const before = state.subscriptions.length
    state.subscriptions = state.subscriptions.filter(s => s.endpoint !== endpoint)
    if (state.subscriptions.length !== before) await save()
  }

  /** Wake every subscribed device. Returns how many pushes were accepted. */
  async function wake() {
    const results = await Promise.all(state.subscriptions.map(async ({ endpoint }) => {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { authorization: authorization(endpoint), ttl: '3600', urgency: 'high', 'content-length': '0' },
          signal: AbortSignal.timeout(10_000),
        })
        // The browser dropped this subscription; forget it.
        if (response.status === 404 || response.status === 410) await unsubscribe(endpoint)
        else if (!response.ok) logger.warn(`duet: push service answered ${response.status}`)
        return response.ok
      } catch (error) {
        logger.warn(`duet: push failed (${error instanceof Error ? error.message : String(error)})`)
        return false
      }
    }))
    return results.filter(Boolean).length
  }

  return { publicKey, subscribe, unsubscribe, wake, get count() { return state.subscriptions.length } }
}
