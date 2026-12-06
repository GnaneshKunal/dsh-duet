import { useEffect, useState } from 'react'
import { ChevronRight, FileText, Laptop, Square, TerminalSquare } from 'lucide-react'
import { api, type ComputerState, type Job, type MadeFile, type Machine, type ThreadRef } from '../api'
import { Dots } from '../components/Glyphs'
import { Viewer } from './Make'
import { Phone } from './Phone'
import { Connectors } from './Connectors'

const PLATFORMS: Record<string, string> = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(bytes < 10 * 1024 ** 3 ? 1 : 0)} GB`

function span(seconds: number) {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h`
  return `${Math.round(seconds / 86_400)}d`
}

const JOB_STATUS: Record<Job['status'], string> = {
  running: 'Running', stopping: 'Stopping', completed: 'Finished', killed: 'Stopped', failed: 'Failed',
}

interface Props {
  machine: Machine
  /** Changes when something on the host may have changed. */
  rev: number
  onOpenThread: (thread: ThreadRef) => void
}

export function Computer({ machine, rev, onOpenThread }: Props) {
  const [state, setState] = useState<ComputerState>()
  const [error, setError] = useState<string>()
  const [file, setFile] = useState<MadeFile>()

  useEffect(() => {
    let live = true
    const load = () => api.computer()
      .then(value => { if (live) { setState(value); setError(undefined) } })
      .catch((failure: unknown) => { if (live) setError(failure instanceof Error ? failure.message : String(failure)) })
    void load()
    // Steps and job output move every few seconds while work is running.
    const timer = setInterval(() => { if (!document.hidden) void load() }, 3000)
    return () => { live = false; clearInterval(timer) }
  }, [rev])

  if (file !== undefined) return <Viewer file={file} onBack={() => setFile(undefined)} url={api.fileUrl} backLabel="Back to Computer" />

  const m = state?.machine
  const busy = (state?.active.length ?? 0) > 0

  return (
    <div className="scroll">
      <div className="page">
        <div className="page-head"><h1>Computer</h1></div>

        <div className="card machine">
          <span className="machine-icon"><Laptop size={26} strokeWidth={1.7} /></span>
          <div className="machine-text">
            <div className="machine-name">{machine.hostname}</div>
            <div className="machine-sub">{PLATFORMS[machine.platform] ?? machine.platform} · signed in as {machine.user}</div>
          </div>
          <span className="live" data-state={error !== undefined ? 'off' : busy ? 'busy' : 'on'}>
            {error !== undefined ? 'Unreachable' : busy ? 'Working' : 'Idle'}
          </span>
        </div>

        {m !== undefined && (
          <dl className="facts">
            <div><dt>Up</dt><dd>{span(m.uptimeSeconds)}</dd></div>
            <div><dt>Load</dt><dd>{m.load.toFixed(1)} <small>/ {m.cores} cores</small></dd></div>
            {m.diskFree !== undefined && <div><dt>Free disk</dt><dd>{gb(m.diskFree)}</dd></div>}
          </dl>
        )}

        {error !== undefined && <p className="notice" role="alert">{error}</p>}

        <section className="block">
          <h2>Working now</h2>
          {state !== undefined && state.active.length === 0 && <p className="page-note">Nothing is running.</p>}
          <ul className="tasks">
            {state?.active.map(item => (
              <li key={`${item.owner.kind}:${item.owner.id}`}>
                <button className="task" onClick={() => onOpenThread(item.owner)}>
                  <span className="task-icon working"><Dots /></span>
                  <span className="task-body">
                    <span className="task-title">{item.owner.title}</span>
                    <span className="task-sub mono">{item.label}</span>
                  </span>
                  <span className="task-time">{span((Date.now() - item.since) / 1000)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <Connectors rev={rev} />

        <Phone />

        {state !== undefined && state.jobs.length > 0 && (
          <section className="block">
            <h2>Background jobs</h2>
            <ul className="jobs">
              {state.jobs.map(job => <JobRow key={job.id} job={job} />)}
            </ul>
          </section>
        )}

        {state !== undefined && state.files.length > 0 && (
          <section className="block">
            <h2>Workspace</h2>
            <ul className="files">
              {state.files.map(entry => (
                <li key={entry.path}>
                  <button className="file-row" onClick={() => setFile(entry)}>
                    <FileText size={18} strokeWidth={1.7} />
                    <span>{entry.path}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="page-note">The folder Duet works in. Its instructions and memory live here; finished work is in Make.</p>
          </section>
        )}
      </div>
    </div>
  )
}

function JobRow({ job }: { job: Job }) {
  const [open, setOpen] = useState(false)
  const [output, setOutput] = useState<{ text: string; truncated: boolean }>()
  const [error, setError] = useState<string>()
  const running = job.status === 'running'

  useEffect(() => {
    if (!open) return
    let live = true
    const load = () => api.jobOutput(job.id)
      .then(value => { if (live) setOutput(value) })
      .catch((failure: unknown) => { if (live) setError(failure instanceof Error ? failure.message : String(failure)) })
    void load()
    if (!running) return () => { live = false }
    const timer = setInterval(load, 2000)
    return () => { live = false; clearInterval(timer) }
  }, [open, job.id, running])

  async function stop() {
    if (!window.confirm('Stop this job?')) return
    try { await api.stopJob(job.id) } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }

  return (
    <li className="job">
      <div className="job-head">
        <button className="job-toggle" aria-expanded={open} onClick={() => setOpen(v => !v)}>
          <ChevronRight size={15} className="chevron" />
          <TerminalSquare size={18} strokeWidth={1.7} />
          <span className="job-text">
            <span className="job-label mono">{job.label}</span>
            <span className="task-sub">
              <b data-status={running ? 'working' : job.status === 'failed' ? 'needs' : 'done'}>{JOB_STATUS[job.status]}</b>
              {job.exitCode !== undefined && job.exitCode !== 0 && <> · exit {job.exitCode}</>}
              {' · '}{job.owner.title}
            </span>
          </span>
        </button>
        {running && <button className="icon-button" aria-label="Stop job" title="Stop" onClick={() => void stop()}><Square size={15} /></button>}
      </div>
      {open && (
        <pre className="job-output">
          {output === undefined ? 'Loading…' : output.text.length === 0 ? 'No output yet.' : `${output.truncated ? '…\n' : ''}${output.text}`}
        </pre>
      )}
      {error !== undefined && <p className="notice" role="alert">{error}</p>}
    </li>
  )
}
