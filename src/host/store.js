/**
 * Duet's own durable state: channels and (later) tasks.
 *
 * dsh sessions carry no tags or custom metadata, so the channel → session map
 * lives here, in one JSON file under the dsh home.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

/** The dsh home directory, honouring DSH_HOME. */
export function dshHome() {
  const fromEnv = process.env.DSH_HOME
  return typeof fromEnv === 'string' && fromEnv.length > 0 ? fromEnv : join(homedir(), '.dsh')
}

const EMPTY = { version: 1, workspaceId: undefined, channels: [], tasks: [], items: [], suggestions: [] }

export class Store {
  /** @param {string} file absolute path of the state file. */
  constructor(file) {
    this.file = file
    this.state = structuredClone(EMPTY)
    this.writing = Promise.resolve()
  }

  async load() {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8'))
      if (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.channels)) {
        this.state = { ...structuredClone(EMPTY), ...parsed }
        for (const key of ['tasks', 'items', 'suggestions']) if (!Array.isArray(this.state[key])) this.state[key] = []
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    return this
  }

  /** Serialise writes; each one replaces the file atomically. */
  save() {
    const snapshot = JSON.stringify(this.state, null, 2)
    this.writing = this.writing.catch(() => {}).then(async () => {
      await mkdir(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.${process.pid}.tmp`
      await writeFile(tmp, snapshot, { mode: 0o600 })
      await rename(tmp, this.file)
    })
    return this.writing
  }

  get channels() { return this.state.channels }

  channel(id) { return this.state.channels.find(c => c.id === id) }

  async addChannel({ name, sessionId, main = false }) {
    const channel = { id: randomUUID(), name, sessionId, main, createdAt: Date.now() }
    this.state.channels.push(channel)
    await this.save()
    return channel
  }

  async updateChannel(id, patch) {
    const channel = this.channel(id)
    if (channel === undefined) return undefined
    Object.assign(channel, patch)
    await this.save()
    return channel
  }

  get tasks() { return this.state.tasks }

  task(id) { return this.state.tasks.find(t => t.id === id) }

  taskBySession(sessionId) { return this.state.tasks.find(t => t.sessionId === sessionId) }

  async addTask({ title, sessionId, channelId }) {
    const now = Date.now()
    const task = { id: randomUUID(), title, sessionId, channelId, status: 'working', note: '', createdAt: now, updatedAt: now }
    this.state.tasks.push(task)
    await this.save()
    return task
  }

  /** Apply a patch; returns the task when something actually changed. */
  patchTask(id, patch) {
    const task = this.task(id)
    if (task === undefined) return undefined
    const changed = Object.entries(patch).some(([key, value]) => task[key] !== value)
    if (!changed) return undefined
    Object.assign(task, patch, { updatedAt: Date.now() })
    void this.save()
    return task
  }

  async removeTask(id) {
    const index = this.state.tasks.findIndex(t => t.id === id)
    if (index === -1) return false
    this.state.tasks.splice(index, 1)
    await this.save()
    return true
  }

  /** Things the person is keeping track of: a title, maybe a due date. No agent runs for these. */
  get items() { return this.state.items }

  /** Find by id, or by the short prefix the agent is shown. */
  item(id) {
    if (typeof id !== 'string' || id.length < 6) return undefined
    return this.state.items.find(i => i.id === id) ?? this.state.items.find(i => i.id.startsWith(id))
  }

  async addItem({ title, due, note = '', source = '', link, critical = false, channelId }) {
    const now = Date.now()
    const item = { id: randomUUID(), title, due, note, source, link, critical, channelId, status: 'open', createdAt: now, updatedAt: now }
    this.state.items.push(item)
    await this.save()
    return item
  }

  async patchItem(id, patch) {
    const item = this.item(id)
    if (item === undefined) return undefined
    Object.assign(item, patch, { updatedAt: Date.now() })
    await this.save()
    return item
  }

  async removeItem(id) {
    const index = this.state.items.findIndex(i => i.id === id)
    if (index === -1) return false
    this.state.items.splice(index, 1)
    await this.save()
    return true
  }

  /** What the agent offered: open cards, plus recent answers so an idea is not raised twice. */
  get suggestions() { return this.state.suggestions }

  suggestion(id) { return this.state.suggestions.find(s => s.id === id) }

  async addSuggestion(fields) {
    const suggestion = { id: randomUUID(), status: 'open', createdAt: Date.now(), ...fields }
    this.state.suggestions.push(suggestion)
    // Set-aside cards are still waiting on the person, so they are not thinned out.
    const answered = this.state.suggestions.filter(s => s.status !== 'open' && s.status !== 'later')
    if (answered.length > 80) {
      const drop = new Set(answered.slice(0, answered.length - 80).map(s => s.id))
      this.state.suggestions = this.state.suggestions.filter(s => !drop.has(s.id))
    }
    await this.save()
    return suggestion
  }

  async removeChannel(id) {
    const index = this.state.channels.findIndex(c => c.id === id)
    if (index === -1) return false
    this.state.channels.splice(index, 1)
    await this.save()
    return true
  }
}
