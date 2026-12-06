/**
 * The Make tab: finished work the agent saved in the workspace's `made/` folder.
 *
 * Read-only. Names are resolved against the folder and anything that escapes
 * it is refused.
 */

import { readdir, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'

const KINDS = {
  '.md': 'doc', '.markdown': 'doc', '.txt': 'doc',
  '.html': 'page', '.htm': 'page',
  '.csv': 'sheet', '.tsv': 'sheet', '.xlsx': 'sheet',
  '.pptx': 'deck', '.key': 'deck',
  '.pdf': 'pdf', '.docx': 'doc',
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.gif': 'image', '.webp': 'image', '.svg': 'image',
  '.json': 'data', '.yaml': 'data', '.yml': 'data',
}

// Types the page may render itself. Everything is sent as an attachment or as
// inert text/image content; HTML is never served as a live document here.
const SAFE_TYPES = {
  '.md': 'text/plain; charset=utf-8', '.markdown': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8', '.tsv': 'text/plain; charset=utf-8',
  '.json': 'text/plain; charset=utf-8', '.yaml': 'text/plain; charset=utf-8', '.yml': 'text/plain; charset=utf-8',
  '.html': 'text/plain; charset=utf-8', '.htm': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.pdf': 'application/pdf',
}

export function createMade(root) {
  async function list() {
    const out = []
    async function walk(dir, depth) {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (depth < 3) await walk(full, depth + 1)
        } else if (entry.isFile()) {
          const info = await stat(full).catch(() => undefined)
          if (info === undefined) continue
          const ext = extname(entry.name).toLowerCase()
          out.push({
            path: relative(root, full).split(sep).join('/'),
            name: entry.name,
            kind: KINDS[ext] ?? 'file',
            viewable: ext in SAFE_TYPES,
            size: info.size,
            modifiedAt: info.mtimeMs,
          })
        }
      }
    }
    await walk(root, 0)
    return out.sort((a, b) => b.modifiedAt - a.modifiedAt)
  }

  /** Resolve a listed path, or undefined when it is not a file inside the folder. */
  async function locate(path) {
    if (typeof path !== 'string' || path.length === 0) return undefined
    const full = resolve(root, path)
    if (!full.startsWith(root + sep)) return undefined
    const info = await stat(full).catch(() => undefined)
    return info?.isFile() ? { full, info } : undefined
  }

  async function send(res, path, { download }) {
    const found = await locate(path)
    if (found === undefined) return false
    const ext = extname(found.full).toLowerCase()
    const type = download ? 'application/octet-stream' : SAFE_TYPES[ext]
    if (type === undefined) return false
    res.statusCode = 200
    res.setHeader('content-type', type)
    res.setHeader('content-length', String(found.info.size))
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('content-security-policy', "default-src 'none'; sandbox")
    if (download) {
      const name = found.full.split(sep).pop().replace(/[^\w.\- ]/g, '_')
      res.setHeader('content-disposition', `attachment; filename="${name}"`)
    }
    createReadStream(found.full).pipe(res)
    return true
  }

  return { list, send }
}
