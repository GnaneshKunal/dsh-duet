/**
 * The Computer tab: what this machine is doing for Duet right now.
 *
 * Machine facts come from Node; background jobs come from dsh's job registry
 * (`ctx.jobs`), narrowed to jobs owned by a Duet thread.
 */

import { statfs } from 'node:fs/promises'
import { freemem, hostname, loadavg, cpus, totalmem, uptime, userInfo } from 'node:os'

const TAIL_BYTES = 12_000

export function createComputer({ jobs, workspacePath, describeOwner, sessionIds }) {
  /**
   * The registry only shows a job to the session that owns it, so ask once
   * per Duet session. Each entry keeps the session to act as later.
   */
  function owned() {
    if (jobs === undefined) return []
    const out = []
    for (const sessionId of sessionIds()) {
      for (const job of jobs.list(sessionId)) {
        if (job.owner === sessionId) out.push({ job, sessionId })
      }
    }
    return out
  }

  async function machine() {
    const disk = await statfs(workspacePath).catch(() => undefined)
    return {
      hostname: hostname(),
      platform: process.platform,
      user: userInfo().username,
      uptimeSeconds: Math.round(uptime()),
      load: loadavg()[0],
      cores: cpus().length,
      memoryTotal: totalmem(),
      memoryFree: freemem(),
      diskTotal: disk === undefined ? undefined : disk.blocks * disk.bsize,
      diskFree: disk === undefined ? undefined : disk.bavail * disk.bsize,
    }
  }

  /** Duet-owned jobs, running first, then the most recent finished ones. */
  function jobList() {
    return owned()
      .map(({ job }) => ({
        id: String(job.id),
        kind: job.kind,
        label: job.label,
        status: job.status,
        progress: job.progress,
        exitCode: job.exitCode,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        owner: describeOwner(job.owner),
      }))
      .sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || b.startedAt - a.startedAt)
      .slice(0, 30)
  }

  const find = id => owned().find(({ job }) => String(job.id) === id)

  /** The last part of a job's retained output. */
  function output(id) {
    const found = find(id)
    if (found === undefined) return undefined
    const { job, sessionId } = found
    const from = Math.max(job.output.earliest, job.output.total - TAIL_BYTES)
    const read = jobs.readAt(job.id, from, sessionId)
    return { text: read.chunks.map(chunk => chunk.text).join(''), truncated: from > 0, status: job.status }
  }

  function stop(id) {
    const found = find(id)
    if (found === undefined) return undefined
    return jobs.kill(found.job.id, found.sessionId, 'stopped from Duet')
  }

  return { machine, jobList, output, stop }
}
