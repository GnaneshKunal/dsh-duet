/**
 * Phone access over Tailscale.
 *
 * `tailscale serve` puts an HTTPS address in front of this host that only the
 * person's own tailnet devices can reach. This module reads that state, turns
 * it on and off, and never touches Funnel (the public-internet variant).
 *
 * dsh refuses requests for a hostname it was not started with
 * (`--trusted-host`), and a plugin cannot change that at runtime, so the
 * status also reports whether this host accepts the tailnet name.
 */

import { execFile } from 'node:child_process'
import { request } from 'node:http'

const BINARIES = ['tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale']
// 443 gives the shortest address; the others are used when it is taken.
const HTTPS_PORTS = [443, 8443, 10443, 10444, 10445]

function run(binary, args) {
  return new Promise((resolve, reject) => {
    execFile(binary, args, { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(new Error((stderr || error.message).trim().split('\n')[0]), { code: error.code }))
      else resolve(stdout)
    })
  })
}

export function createRemote({ port, mountPath, logger }) {
  let binary
  async function tailscale(args) {
    if (binary !== undefined) return run(binary, args)
    for (const candidate of BINARIES) {
      try {
        const out = await run(candidate, args)
        binary = candidate
        return out
      } catch (error) {
        if (error.code !== 'ENOENT') { binary = candidate; throw error }
      }
    }
    throw Object.assign(new Error('Tailscale is not installed'), { code: 'ENOENT' })
  }

  /** Does this host answer requests addressed to `name`? */
  function trusts(name) {
    return new Promise(resolve => {
      const req = request({ host: '127.0.0.1', port: port(), path: `${mountPath}/enter`, headers: { host: name }, timeout: 4000 }, res => {
        res.resume()
        resolve(res.statusCode !== 403)
      })
      req.on('error', () => resolve(false))
      req.on('timeout', () => { req.destroy(); resolve(false) })
      req.end()
    })
  }

  async function serveConfig() {
    const text = await tailscale(['serve', 'status', '--json'])
    return text.trim().length === 0 ? {} : JSON.parse(text)
  }

  /** The serve mapping that points at this host, if there is one. */
  function findMapping(config) {
    const target = new RegExp(`^https?://(127\\.0\\.0\\.1|localhost):${port()}/?$`)
    for (const [authority, web] of Object.entries(config.Web ?? {})) {
      const proxy = web?.Handlers?.['/']?.Proxy
      if (typeof proxy === 'string' && target.test(proxy)) {
        return { authority, httpsPort: Number(authority.split(':').pop()), public: config.AllowFunnel?.[authority] === true }
      }
    }
    return undefined
  }

  async function status() {
    let self
    try {
      const info = JSON.parse(await tailscale(['status', '--json']))
      if (info.BackendState !== 'Running') return { state: 'stopped' }
      self = String(info.Self?.DNSName ?? '').replace(/\.$/, '')
      if (self.length === 0) return { state: 'stopped' }
    } catch (error) {
      return error.code === 'ENOENT' ? { state: 'missing' } : { state: 'stopped', detail: error.message }
    }
    const [config, trusted] = await Promise.all([serveConfig().catch(() => ({})), trusts(self)])
    const mapping = findMapping(config)
    const base = mapping === undefined ? undefined : `https://${self}${mapping.httpsPort === 443 ? '' : `:${mapping.httpsPort}`}`
    return {
      state: mapping === undefined ? 'off' : 'on',
      name: self,
      trusted,
      public: mapping?.public === true,
      url: base === undefined ? undefined : `${base}${mountPath}/`,
      base,
    }
  }

  async function enable() {
    const config = await serveConfig()
    if (findMapping(config) !== undefined) return
    const taken = new Set(Object.keys(config.TCP ?? {}).map(Number))
    const httpsPort = HTTPS_PORTS.find(candidate => !taken.has(candidate))
    if (httpsPort === undefined) throw new Error('No free Tailscale HTTPS port is left on this machine')
    await tailscale(['serve', '--bg', `--https=${httpsPort}`, `http://127.0.0.1:${port()}`])
    logger.info(`duet: phone access on (tailnet only, https port ${httpsPort})`)
  }

  async function disable() {
    const mapping = findMapping(await serveConfig())
    if (mapping === undefined) return
    await tailscale(['serve', `--https=${mapping.httpsPort}`, 'off'])
    logger.info('duet: phone access off')
  }

  return { status, enable, disable }
}

/** The page a scanned code lands on: it trades the code for a login, then opens Duet. */
export const ENTER_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>Duet</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f8f8f6;color:#1c1c1a;font:17px/1.4 system-ui,sans-serif;text-align:center;padding:24px}
@media(prefers-color-scheme:dark){body{background:#1b1b1a;color:#eee}}</style></head>
<body><p id="m">Signing in…</p><script>
(async () => {
  const code = location.hash.slice(1)
  // Keep the code out of history and out of anything shared from this page.
  history.replaceState(null, '', location.pathname)
  const say = text => { document.getElementById('m').textContent = text }
  if (code.length === 0) return location.replace('./')
  try {
    const response = await fetch('/?' + code, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store' })
    if (response.type !== 'opaqueredirect' && !response.ok) return say('This code no longer works. Open Duet on the computer and show a new one.')
    location.replace('./')
  } catch { say('Could not reach the computer. Check that Tailscale is on, then scan again.') }
})()
</script></body></html>`
