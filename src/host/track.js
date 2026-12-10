/**
 * Tracked items: things the person wants kept in view, such as a deadline
 * from a Slack thread or a promise made in chat. Unlike a task, no agent runs
 * for one; it is a line in the Tasks tab until it is checked off.
 *
 * Used by the page's routes and by the agent's tools, so both follow the same
 * rules for what a valid item is.
 */

const DUE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/

export class TrackError extends Error {
  constructor(message) {
    super(message)
    this.status = 400
  }
}

/** A due date as stored: a calendar date, or a date and a wall-clock time. Undefined clears it. */
export function parseDue(value) {
  if (value === undefined || value === null || value === '') return undefined
  const text = String(value).trim().replace(' ', 'T').slice(0, 16)
  if (!DUE.test(text) || Number.isNaN(Date.parse(text.length === 10 ? `${text}T00:00` : text))) {
    throw new TrackError('due must be a date like 2026-12-19, or a date and time like 2026-12-19T17:00')
  }
  return text
}

const tidy = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** Where the item came from, as a link a later run can open to see whether it is finished. */
function parseLink(value) {
  const text = String(value ?? '').trim()
  if (text.length === 0) return undefined
  if (!/^https?:\/\/\S+$/i.test(text) || text.length > 600) throw new TrackError('link must be one http or https address')
  return text
}

/** How long a finished item stays in view, so a wrong close is easy to see and undo. */
export const CLOSED_VISIBLE_MS = 24 * 60 * 60 * 1000

export function createTracker({ store, onChange }) {
  const publicItem = i => ({
    id: i.id, title: i.title, due: i.due, note: i.note, source: i.source, channelId: i.channelId,
    taskId: i.taskId, status: i.status, createdAt: i.createdAt, updatedAt: i.updatedAt,
    link: i.link, critical: i.critical === true, closedBy: i.closedBy, closedAt: i.closedAt, closeNote: i.closeNote,
  })
  const list = () => store.items.map(publicItem)

  async function add({ title, due, note, source, link, critical, channelId }) {
    const name = tidy(title, 140)
    if (name.length === 0) throw new TrackError('title is required')
    const when = parseDue(due)
    // The same thing found twice (a routine reads the same thread every day) stays one item.
    const same = store.items.find(i => i.status === 'open' && i.title.toLowerCase() === name.toLowerCase())
    if (same !== undefined) {
      const patch = {}
      if (when !== undefined && same.due !== when) patch.due = when
      const where = parseLink(link)
      if (where !== undefined && same.link === undefined) patch.link = where
      if (critical === true && same.critical !== true) patch.critical = true
      if (Object.keys(patch).length > 0) {
        await store.patchItem(same.id, patch)
        onChange()
      }
      return { item: publicItem(same), existing: true }
    }
    const item = await store.addItem({ title: name, due: when, note: tidy(note, 400), source: tidy(source, 80), link: parseLink(link), critical: critical === true, channelId })
    onChange()
    return { item: publicItem(item), existing: false }
  }

  async function update(id, fields) {
    const patch = {}
    if (fields.title !== undefined) {
      patch.title = tidy(fields.title, 140)
      if (patch.title.length === 0) throw new TrackError('title must not be empty')
    }
    if (fields.due !== undefined) patch.due = parseDue(fields.due)
    if (fields.note !== undefined) patch.note = tidy(fields.note, 400)
    if (fields.taskId !== undefined) patch.taskId = fields.taskId
    if (fields.link !== undefined) patch.link = parseLink(fields.link)
    if (fields.critical !== undefined) patch.critical = fields.critical === true
    if (fields.done !== undefined) {
      patch.status = fields.done === true ? 'done' : 'open'
      // Who closed it and on what grounds, so the page can show it and offer an undo.
      patch.closedBy = fields.done === true ? (fields.by === 'duet' ? 'duet' : 'you') : undefined
      patch.closedAt = fields.done === true ? Date.now() : undefined
      patch.closeNote = fields.done === true ? tidy(fields.evidence, 240) : undefined
    }
    const item = await store.patchItem(id, patch)
    if (item === undefined) return undefined
    onChange()
    return publicItem(item)
  }

  async function remove(id) {
    if (!await store.removeItem(id)) return false
    onChange()
    return true
  }

  /** The open items as the agent reads them: soonest first, each with a short id. */
  function describe() {
    const open = store.items.filter(i => i.status === 'open')
      .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))
    const closed = store.items.filter(i => i.status === 'done' && Date.now() - (i.closedAt ?? 0) < CLOSED_VISIBLE_MS)
    const recent = closed.length === 0 ? '' : `\n\nClosed in the last day:\n${closed.map(i => `- ${i.title} (by ${i.closedBy === 'duet' ? 'you, Duet' : 'the person'}${i.closeNote ? `: ${i.closeNote}` : ''})`).join('\n')}`
    if (open.length === 0) return `Nothing is being tracked.${recent}`
    return open.map(i => [
      `[${i.id.slice(0, 8)}] ${i.critical === true ? 'CRITICAL ' : ''}${i.title}`,
      i.due === undefined ? 'no due date' : `due ${i.due}`,
      i.source.length > 0 ? `from ${i.source}` : '',
      i.link === undefined ? '' : i.link,
      i.note.length > 0 ? i.note : '',
    ].filter(Boolean).join(' · ')).join('\n') + recent
  }

  return { list, add, update, remove, describe, get: id => store.item(id) }
}
