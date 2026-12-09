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

export function createTracker({ store, onChange }) {
  const publicItem = i => ({
    id: i.id, title: i.title, due: i.due, note: i.note, source: i.source, channelId: i.channelId,
    taskId: i.taskId, status: i.status, createdAt: i.createdAt, updatedAt: i.updatedAt,
  })
  const list = () => store.items.map(publicItem)

  async function add({ title, due, note, source, channelId }) {
    const name = tidy(title, 140)
    if (name.length === 0) throw new TrackError('title is required')
    const when = parseDue(due)
    // The same thing found twice (a routine reads the same thread every day) stays one item.
    const same = store.items.find(i => i.status === 'open' && i.title.toLowerCase() === name.toLowerCase())
    if (same !== undefined) {
      if (when !== undefined && same.due !== when) {
        await store.patchItem(same.id, { due: when })
        onChange()
      }
      return { item: publicItem(same), existing: true }
    }
    const item = await store.addItem({ title: name, due: when, note: tidy(note, 400), source: tidy(source, 80), channelId })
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
    if (fields.done !== undefined) patch.status = fields.done === true ? 'done' : 'open'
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
    if (open.length === 0) return 'Nothing is being tracked.'
    return open.map(i => [
      `[${i.id.slice(0, 8)}] ${i.title}`,
      i.due === undefined ? 'no due date' : `due ${i.due}`,
      i.source.length > 0 ? `from ${i.source}` : '',
      i.note.length > 0 ? i.note : '',
    ].filter(Boolean).join(' · ')).join('\n')
  }

  return { list, add, update, remove, describe, get: id => store.item(id) }
}
