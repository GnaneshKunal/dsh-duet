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

const EMPTY = { version: 1, workspaceId: undefined, channels: [], tasks: [] }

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
        if (!Array.isArray(this.state.tasks)) this.state.tasks = []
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

  async removeChannel(id) {
    const index = this.state.channels.findIndex(c => c.id === id)
    if (index === -1) return false
    this.state.channels.splice(index, 1)
    await this.save()
    return true
  }
}
