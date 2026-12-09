import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowUp, CalendarClock, Plus, Check, CircleDot, ListChecks, Mic, Pause, Play, RotateCcw, ShieldQuestion, Sparkles, Trash2, Zap } from 'lucide-react'
import { api, type Approval, type Channel, type Routine, type Starter, type Suggestion, type Task, type TrackedItem } from '../api'
import { SuggestionCard } from '../components/SuggestionCard'
import { Dots } from '../components/Glyphs'
import { Chat } from './Chat'
import { useBack } from '../touch'
import { useDictation } from '../dictation'

interface Props {
  tasks: Task[]
  /** What the person is keeping track of; no agent runs for these. */
  items: TrackedItem[]
  /** What the agent offered and the person has not answered. */
  suggestions: Suggestion[]
  channels: Channel[]
  approvals: Approval[]
  /** Set inside a channel: only that channel's routines are listed. */
  scopeId?: string
  /** Changes when routines may have changed on the host. */
  rev: number
  /** Channel new tasks are filed under. */
  channelId?: string
  openId?: string
  onOpen: (id: string | undefined) => void
  onChannel?: (id: string) => void
}

type Shown = 'working' | 'needs' | 'review' | 'done'

const LABEL: Record<Shown, string> = {
  working: 'Working',
  needs: 'Needs you',
  review: 'Ready for review',
  done: 'Done',
}

function ago(time: number) {
  const minutes = Math.max(0, Math.round((Date.now() - time) / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h`
  return `${Math.round(minutes / 60 / 24)}d`
}

const isToday = (time: number) => new Date(time).toDateString() === new Date().toDateString()

const dueDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const dueTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const DAY = 24 * 60 * 60 * 1000

/** When a tracked item is due, as the list says it: "Today 5:00 PM", "Overdue 2d", "Fri 19 Dec". */
function dueLabel(due: string | undefined, now = new Date()): { text: string; tone: 'late' | 'today' | 'later' } | undefined {
  if (due === undefined) return undefined
  const timed = due.length > 10
  const at = new Date(timed ? due : `${due}T23:59:59`)
  if (Number.isNaN(at.getTime())) return undefined
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const days = Math.floor((new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() - startOfToday) / DAY)
  const clock = timed ? ` ${dueTime.format(at)}` : ''
  if (at.getTime() < now.getTime()) return { text: days === 0 ? `Overdue since${clock}` : `Overdue ${-days}d`, tone: 'late' }
  if (days === 0) return { text: `Today${clock}`, tone: 'today' }
  if (days === 1) return { text: `Tomorrow${clock}`, tone: 'later' }
  return { text: `${dueDay.format(at)}${clock}`, tone: 'later' }
}

/** Open and due today or earlier: what the Tasks badge counts. */
export function isDue(item: TrackedItem) {
  if (item.status !== 'open') return false
  const tone = dueLabel(item.due)?.tone
  return tone === 'late' || tone === 'today'
}

function StatusIcon({ status }: { status: Shown }) {
  if (status === 'working') return <span className="task-icon working"><Dots /></span>
  if (status === 'needs') return <span className="task-icon needs"><ShieldQuestion size={22} strokeWidth={1.9} /></span>
  if (status === 'review') return <span className="task-icon review"><CircleDot size={22} strokeWidth={2.2} /></span>
  return <span className="task-icon done"><Check size={22} strokeWidth={2.2} /></span>
}

export function Tasks({ tasks, items, suggestions, channels, approvals, scopeId, rev, channelId, openId, onOpen, onChannel }: Props) {
  const [scope, setScope] = useState<'today' | 'all'>('today')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const dictation = useDictation(heard => setText(current => (current.trim().length === 0 ? heard : `${current.trimEnd()} ${heard}`)))

  const waiting = new Set(approvals.map(a => a.taskId))
  const shown = (task: Task): Shown => (waiting.has(task.id) ? 'needs' : task.status)

  const open = tasks.find(t => t.id === openId)
  if (open !== undefined) {
    return (
      <TaskPage
        task={open}
        status={shown(open)}
        channel={channels.find(c => c.id === open.channelId)}
        approvals={approvals.filter(a => a.taskId === open.id)}
        onBack={() => onOpen(undefined)}
      />
    )
  }

  // Today: anything still open, plus whatever changed today.
  const visible = tasks
    .filter(task => scope === 'all' || task.status !== 'done' || isToday(task.updatedAt))
    .sort((a, b) => b.updatedAt - a.updatedAt)

  // Open items by due date, undated last; finished ones only on the day they were done, or under All.
  const tracked = items
    .filter(item => item.status === 'open' || scope === 'all' || isToday(item.updatedAt))
    .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || (a.due ?? '9999').localeCompare(b.due ?? '9999') || b.createdAt - a.createdAt)

  async function act(action: () => Promise<unknown>) {
    setError(undefined)
    try {
      await action()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault()
    const value = text.trim()
    if (value.length === 0 || busy) return
    setBusy(true)
    setError(undefined)
    try {
      await api.createTask(value, channelId)
      setText('')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="scroll">
        <div className="page">
          <div className="page-head">
            <div className="scopes" role="tablist">
              <button role="tab" aria-selected={scope === 'today'} onClick={() => setScope('today')}>Today</button>
              <button role="tab" aria-selected={scope === 'all'} onClick={() => setScope('all')}>All</button>
            </div>
          </div>

          {suggestions.length > 0 && (
            <section className="section suggested">
              <h2>Suggested</h2>
              {suggestions.map(suggestion => {
                const from = channels.find(c => c.id === suggestion.channelId)
                return <SuggestionCard key={suggestion.id} suggestion={suggestion} where={from !== undefined && !from.main && scopeId === undefined ? `#${from.name}` : undefined} onChannel={onChannel} />
              })}
            </section>
          )}

          {tracked.length > 0 && (
            <section className="section tracked">
              <h2>Keeping track</h2>
              <ul className="tasks">
                {tracked.map(item => {
                  const done = item.status === 'done'
                  const when = done ? undefined : dueLabel(item.due)
                  const channel = channels.find(c => c.id === item.channelId)
                  const handed = item.taskId !== undefined && tasks.some(t => t.id === item.taskId)
                  return (
                    <li key={item.id} className={`routine item${done ? ' is-done' : ''}`}>
                      <button
                        className="item-check"
                        role="checkbox"
                        aria-checked={done}
                        aria-label={done ? `Reopen ${item.title}` : `Mark ${item.title} done`}
                        onClick={() => void act(() => api.updateItem(item.id, { done: !done }))}
                      >
                        {done && <Check size={15} strokeWidth={3} />}
                      </button>
                      <span className="task-body">
                        <span className="task-title">{item.title}</span>
                        <span className="task-sub">
                          {when !== undefined && <b data-due={when.tone}>{when.text}</b>}
                          {when === undefined && !done && 'No date'}
                          {done && 'Done'}
                          {item.source.length > 0 && <> · {item.source}</>}
                          {channel !== undefined && !channel.main && scopeId === undefined && <> · #{channel.name}</>}
                          {item.note.length > 0 && <> · {item.note}</>}
                        </span>
                      </span>
                      <span className="routine-actions">
                        {!done && (handed ? (
                          <button className="icon-button" aria-label={`Open the task for ${item.title}`} title="Open its task" onClick={() => onOpen(item.taskId)}><ListChecks size={17} /></button>
                        ) : (
                          <button className="icon-button" aria-label={`Have Duet do ${item.title}`} title="Have Duet do it" onClick={() => void act(() => api.itemToTask(item.id))}><Sparkles size={17} /></button>
                        ))}
                        <button className="icon-button" aria-label={`Remove ${item.title}`} title="Remove" onClick={() => void act(() => api.removeItem(item.id))}><Trash2 size={16} /></button>
                      </span>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          {tracked.length > 0 && visible.length > 0 && <h2 className="section-title">Duet is on it</h2>}

          {visible.length === 0 && (tracked.length > 0 || suggestions.length > 0) ? null : visible.length === 0 ? (
            <div className="empty compact">
              <ListChecks size={28} strokeWidth={1.6} />
              <h2>{scope === 'today' ? 'Nothing in progress' : 'No tasks yet'}</h2>
              <p>{scopeId === undefined ? 'Add a task below. It runs in its own thread, and shows here as working, needing you, or ready for review. Deadlines you mention in chat are kept here too.' : 'No tasks in this channel. Open Everything to see tasks from all channels.'}</p>
            </div>
          ) : (
            <ul className="tasks">
              {visible.map(task => {
                const status = shown(task)
                const channel = channels.find(c => c.id === task.channelId)
                return (
                  <li key={task.id}>
                    <button className="task" onClick={() => onOpen(task.id)}>
                      <StatusIcon status={status} />
                      <span className="task-body">
                        <span className="task-title">{task.title}</span>
                        <span className="task-sub">
                          <b data-status={status}>{LABEL[status]}</b>
                          {task.note.length > 0 && status !== 'done' && <> · {task.note}</>}
                          {channel !== undefined && !channel.main && task.note.length === 0 && <> · #{channel.name}</>}
                        </span>
                      </span>
                      <span className="task-time">{ago(task.updatedAt)}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          <Routines channels={channels} rev={rev} scopeId={scopeId} channelId={channelId} />
        </div>
      </div>

      <div className="dock">
        <form className="composer" onSubmit={add}>
          <input
            value={text}
            placeholder={dictation.state === 'recording' ? 'Listening…' : dictation.state === 'transcribing' ? 'Writing it down…' : 'Add a task…'}
            aria-label="Add a task"
            disabled={busy}
            onChange={event => setText(event.target.value)}
          />
          {text.trim().length > 0 ? (
            <button className="composer-go" type="submit" aria-label="Add task" disabled={busy}><ArrowUp size={22} strokeWidth={2.2} /></button>
          ) : (
            <button
              className={`composer-go${dictation.state === 'recording' ? ' live' : ''}`}
              type="button"
              disabled={!dictation.available || dictation.state === 'starting' || dictation.state === 'transcribing'}
              aria-label={dictation.state === 'recording' ? 'Finish dictation' : 'Dictate a task'}
              onClick={() => (dictation.state === 'recording' ? dictation.stop() : void dictation.start())}
            >
              {dictation.state === 'recording' ? <Check size={22} strokeWidth={2.4} /> : <Mic size={22} strokeWidth={2} />}
            </button>
          )}
        </form>
        {(error ?? dictation.error) !== undefined && <p className="dock-error" role="alert">{error ?? dictation.error}</p>}
      </div>
    </>
  )
}

function TaskPage({ task, status, channel, approvals, onBack }: {
  task: Task
  status: Shown
  channel?: Channel
  approvals: Approval[]
  onBack: () => void
}) {
  const [error, setError] = useState<string>()
  useBack(onBack)

  async function run(action: () => Promise<unknown>) {
    setError(undefined)
    try {
      await action()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  async function remove() {
    if (!window.confirm('Remove this task from the list? Its conversation stays available in the dsh app.')) return
    await run(async () => { await api.removeTask(task.id); onBack() })
  }

  return (
    <>
      <div className="task-bar">
        <button className="icon-button" aria-label="Back to tasks" onClick={onBack}><ArrowLeft size={22} /></button>
        <div className="task-bar-text">
          <div className="task-bar-title">{task.title}</div>
          <div className="task-sub">
            <b data-status={status}>{LABEL[status]}</b>
            {channel !== undefined && !channel.main && <> · #{channel.name}</>}
          </div>
        </div>
        <button className="icon-button" aria-label="Remove task" onClick={() => void remove()}><Trash2 size={18} /></button>
        {task.status === 'done' ? (
          <button className="mini quiet" onClick={() => void run(() => api.setTaskStatus(task.id, 'review'))}>
            <RotateCcw size={14} /> Reopen
          </button>
        ) : (
          <button className="mini" disabled={task.status === 'working'} onClick={() => void run(() => api.setTaskStatus(task.id, 'done'))}>
            <Check size={14} /> Done
          </button>
        )}
      </div>
      {error !== undefined && <p className="dock-error task-bar-error" role="alert">{error}</p>}
      <Chat
        kind="tasks"
        id={task.id}
        placeholder="Reply in this task"
        emptyTitle="Starting…"
        emptyText="The task has been handed off."
        approvals={approvals}
      />
    </>
  )
}

const nextFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Schedules the agent set up through dsh's scheduler, for example a morning brief. */
function Routines({ channels, rev, scopeId, channelId }: { channels: Channel[]; rev: number; scopeId?: string; channelId?: string }) {
  const [all, setRoutines] = useState<Routine[]>([])
  const [starters, setStarters] = useState<Starter[]>([])
  /** Times the person changed before adding, by starter kind. */
  const [times, setTimes] = useState<Record<string, string>>({})
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState<string>()

  useEffect(() => {
    let live = true
    const load = () => {
      api.routines().then(value => { if (live) setRoutines(value.routines) }).catch(() => {})
      api.starters().then(value => { if (live) setStarters(value.starters) }).catch(() => {})
    }
    void load()
    // Next-run times move on their own, so refresh while the tab is open.
    const timer = setInterval(load, 30_000)
    return () => { live = false; clearInterval(timer) }
  }, [rev])

  async function act(routine: Routine, action: 'pause' | 'resume' | 'run' | 'delete') {
    if (action === 'delete' && !window.confirm(`Delete the routine "${routine.title}"?`)) return
    setBusy(routine.id)
    setError(undefined)
    try {
      setRoutines((await api.routineAction(routine.id, action)).routines)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(undefined)
    }
  }

  async function add(starter: Starter) {
    setBusy(starter.kind)
    setError(undefined)
    try {
      setRoutines((await api.addStarter(starter.kind, times[starter.kind] ?? starter.time, channelId)).routines)
      setStarters(current => current.map(s => (s.kind === starter.kind ? { ...s, added: true } : s)))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(undefined)
    }
  }

  const routines = scopeId === undefined ? all : all.filter(r => r.channelId === scopeId)
  const offered = starters.filter(s => !s.added)
  if (routines.length === 0 && offered.length === 0) return null

  return (
    <section className="section routines">
      {routines.length > 0 && <h2>Routines</h2>}
      <ul className="tasks">
        {routines.map(routine => {
          const channel = channels.find(c => c.id === routine.channelId)
          const paused = routine.status !== 'active'
          return (
            <li key={routine.id} className="routine">
              <span className="task-icon done"><CalendarClock size={22} strokeWidth={1.8} /></span>
              <span className="task-body">
                <span className="task-title">{routine.title}</span>
                <span className="task-sub">
                  {paused ? <b data-status="done">Paused</b> : routine.nextAt !== undefined ? <>Next {nextFormat.format(new Date(routine.nextAt))}</> : 'Scheduled'}
                  {channel !== undefined && !channel.main && <> · #{channel.name}</>}
                </span>
              </span>
              <span className="routine-actions">
                <button className="icon-button" disabled={busy === routine.id} aria-label={`Run ${routine.title} now`} title="Run now" onClick={() => void act(routine, 'run')}><Zap size={17} /></button>
                <button className="icon-button" disabled={busy === routine.id} aria-label={paused ? `Resume ${routine.title}` : `Pause ${routine.title}`} title={paused ? 'Resume' : 'Pause'} onClick={() => void act(routine, paused ? 'resume' : 'pause')}>
                  {paused ? <Play size={17} /> : <Pause size={17} />}
                </button>
                <button className="icon-button" disabled={busy === routine.id} aria-label={`Delete ${routine.title}`} title="Delete" onClick={() => void act(routine, 'delete')}><Trash2 size={16} /></button>
              </span>
            </li>
          )
        })}
      </ul>
      {offered.length > 0 && (
        <>
          <h2 className={routines.length > 0 ? 'section-title' : undefined}>Routines to add</h2>
          <ul className="tasks">
            {offered.map(starter => (
              <li key={starter.kind} className="routine starter">
                <span className="task-icon done"><CalendarClock size={22} strokeWidth={1.8} /></span>
                <span className="task-body">
                  <span className="task-title">{starter.title}</span>
                  <span className="starter-about">{starter.about}</span>
                  <span className="task-sub">
                    {starter.days === 'weekdays' ? 'Weekdays' : starter.days === 'daily' ? 'Every day' : 'Fridays'} at{' '}
                    <input
                      className="starter-time"
                      type="time"
                      value={times[starter.kind] ?? starter.time}
                      aria-label={`Time for ${starter.title}`}
                      onChange={event => setTimes(current => ({ ...current, [starter.kind]: event.target.value }))}
                    />
                  </span>
                </span>
                <button className="mini quiet" disabled={busy === starter.kind} onClick={() => void add(starter)}><Plus size={14} /> Add</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {error !== undefined && <p className="notice" role="alert">{error}</p>}
    </section>
  )
}
