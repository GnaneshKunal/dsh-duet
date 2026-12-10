import { useEffect, useState, type ReactNode } from 'react'
import { Check, ChevronRight, FileText, Flag, ListChecks, MessageCircle, ShieldQuestion, Video } from 'lucide-react'
import { api, type Approval, type Channel, type MadeFile, type ScheduleEvent, type Task, type TrackedItem } from '../api'
import { dueLabel } from '../views/Tasks'
import { Dots } from './Glyphs'

const SHOWN = 6
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const FOLDED = 'duet:panel-folded'

type Shown = 'working' | 'needs' | 'review' | 'done'
const LABEL: Record<Shown, string> = { working: 'Working', needs: 'Needs you', review: 'Ready to review', done: 'Done' }

interface Props {
  channel: Channel
  /** The tasks of this channel; every task when the channel is the main thread. */
  tasks: Task[]
  approvals: Approval[]
  /** This channel's meetings today and tomorrow; all of them for the main thread. */
  events: ScheduleEvent[]
  /** This channel's open tracked items: what the person has to do; all of them for the main thread. */
  items: TrackedItem[]
  /** Open a tracked item: its task when one is doing it, else the Tasks page where the list lives. */
  onOpenItem: (item: TrackedItem) => void
  /** Bumped when files may have changed on the host. */
  rev: number
  onOpenTask: (id: string) => void
  onOpenFile: (file: MadeFile) => void
  onAllTasks: () => void
  onAllFiles: () => void
  onAsk: (event: ScheduleEvent) => void
}

/** Which sections the person folded away, kept between visits. */
function useFolded() {
  const [folded, setFolded] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(FOLDED) ?? '{}') as Record<string, boolean> } catch { return {} }
  })
  const toggle = (id: string) => setFolded(current => {
    const next = { ...current, [id]: !current[id] }
    localStorage.setItem(FOLDED, JSON.stringify(next))
    return next
  })
  return [folded, toggle] as const
}

function Section({ id, title, count, folded, onToggle, children }: { id: string; title: string; count?: number; folded: boolean; onToggle: (id: string) => void; children: ReactNode }) {
  return (
    <section className={`panel-section${folded ? ' folded' : ''}`}>
      <button className="panel-head" aria-expanded={!folded} data-tip={folded ? `Show ${title.toLowerCase()}` : `Fold ${title.toLowerCase()} away`} onClick={() => onToggle(id)}>
        <ChevronRight size={14} className="panel-chevron" />
        <h2>{title}</h2>
        {count !== undefined && count > 0 && <span className="panel-count">{count}</span>}
      </button>
      {!folded && children}
    </section>
  )
}

/** What the open channel has coming up, is working on and has made. A column on wide screens, a sheet elsewhere. */
export function ChannelPanel({ channel, tasks, approvals, events, items, rev, onOpenTask, onOpenFile, onAllTasks, onAllFiles, onAsk, onOpenItem }: Props) {
  const [files, setFiles] = useState<MadeFile[]>()
  const [folded, toggle] = useFolded()
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    let live = true
    api.made().then(value => { if (live) setFiles(value.files) }).catch(() => { if (live) setFiles([]) })
    return () => { live = false }
  }, [rev])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const status = (task: Task): Shown => (approvals.some(a => a.taskId === task.id) ? 'needs' : task.status)
  // Open work first, then the latest finished.
  const listed = [...tasks].sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || b.updatedAt - a.updatedAt)
  const made = (channel.main ? files : files?.filter(file => file.channelId === channel.id))
    ?.slice().sort((a, b) => b.modifiedAt - a.modifiedAt)
  const upcoming = events.filter(e => e.end > now)
  const today = new Date(now).toDateString()

  return (
    <div className="panel-body">
      <Section id="upcoming" title="Upcoming" count={upcoming.length} folded={folded.upcoming === true} onToggle={toggle}>
        {upcoming.length === 0 && (
          <p className="panel-empty">{channel.main ? 'No meetings left today or tomorrow.' : `No #${channel.name} meetings today or tomorrow.`}</p>
        )}
        {upcoming.slice(0, SHOWN).map(event => {
          const live = !event.allDay && event.start <= now
          const day = new Date(event.start).toDateString() === today ? '' : 'Tomorrow '
          return (
            <div key={event.id} className={`panel-row meeting${live ? ' live-now' : ''}`}>
              <span className="panel-when">{event.allDay ? 'All day' : live ? 'Now' : `${day}${clock.format(event.start)}`}</span>
              <span className="panel-text">
                <span className="panel-name">{event.title}</span>
                {event.attendees !== undefined && <span className="task-sub">{event.attendees}</span>}
              </span>
              {event.link !== undefined && (
                <a className="icon-button small" href={event.link} target="_blank" rel="noreferrer" aria-label={`Join ${event.title}`} data-tip="Join the call"><Video size={15} /></a>
              )}
              <button
                className="icon-button small"
                aria-label={`Ask about ${event.title}`}
                data-tip={event.channelId === undefined ? 'Ask about it: starts a prep task with a short brief' : 'Ask about it in its channel'}
                onClick={() => onAsk(event)}
              >
                <MessageCircle size={15} />
              </button>
            </div>
          )
        })}
      </Section>

      <Section id="todo" title="To do" count={items.length} folded={folded.todo === true} onToggle={toggle}>
        {items.length === 0 && <p className="panel-empty">Nothing tracked for you{channel.main ? '' : ' here'}. Deadlines and asks Duet finds show up here.</p>}
        {[...items]
          // Overdue and critical first, then by date; undated last.
          .sort((a, b) => Number(b.critical) - Number(a.critical) || (a.due ?? '9999').localeCompare(b.due ?? '9999'))
          .slice(0, SHOWN)
          .map(item => {
            const due = dueLabel(item.due)
            return (
              <button key={item.id} className="panel-row" onClick={() => onOpenItem(item)} data-tip={item.taskId !== undefined ? 'Open the task working on it' : 'Open it in Tasks, where you can tick it off or have Duet do it'}>
                <span className={`task-icon todo ${due?.tone ?? ''}${item.critical ? ' critical' : ''}`}><Flag size={15} strokeWidth={1.9} /></span>
                <span className="panel-text">
                  <span className="panel-name">{item.title}</span>
                  <span className="task-sub">
                    {due !== undefined && <b className={`due-${due.tone}`}>{due.text}</b>}
                    {item.critical && <>{due !== undefined ? ' · ' : ''}<b className="due-late">Critical</b></>}
                    {item.source.length > 0 && <>{due !== undefined || item.critical ? ' · ' : ''}{item.source}</>}
                  </span>
                </span>
              </button>
            )
          })}
        {items.length > SHOWN && <button className="panel-more" onClick={onAllTasks}>All {items.length} to do</button>}
      </Section>

      <Section id="tasks" title={channel.main ? 'Tasks' : 'Tasks from here'} count={listed.filter(t => t.status !== 'done').length} folded={folded.tasks === true} onToggle={toggle}>
        {listed.length === 0 && <p className="panel-empty">No tasks yet. Ask for something that takes a while and it shows up here.</p>}
        {listed.slice(0, SHOWN).map(task => {
          const shown = status(task)
          return (
            <button key={task.id} className="panel-row" onClick={() => onOpenTask(task.id)}>
              <span className={`task-icon ${shown}`}>
                {shown === 'working' ? <Dots /> : shown === 'needs' ? <ShieldQuestion size={16} strokeWidth={1.9} /> : shown === 'review' ? <ListChecks size={16} strokeWidth={1.9} /> : <Check size={16} />}
              </span>
              <span className="panel-text">
                <span className="panel-name">{task.title}</span>
                <span className="task-sub"><b data-status={shown}>{LABEL[shown]}</b>{task.note.length > 0 && shown === 'working' && <> · {task.note}</>}</span>
              </span>
            </button>
          )
        })}
        {listed.length > SHOWN && <button className="panel-more" onClick={onAllTasks}>All {listed.length} tasks</button>}
      </Section>

      <Section id="made" title={channel.main ? 'Made' : 'Made here'} folded={folded.made === true} onToggle={toggle}>
        {made !== undefined && made.length === 0 && <p className="panel-empty">Nothing made yet.</p>}
        {made?.slice(0, SHOWN).map(file => (
          <button key={file.path} className="panel-row" onClick={() => onOpenFile(file)}>
            <span className="task-icon done"><FileText size={16} strokeWidth={1.7} /></span>
            <span className="panel-text">
              <span className="panel-name">{file.name}</span>
              <span className="task-sub">{dateFormat.format(file.modifiedAt)}</span>
            </span>
          </button>
        ))}
        {made !== undefined && made.length > SHOWN && <button className="panel-more" onClick={onAllFiles}>All {made.length} files</button>}
      </Section>
    </div>
  )
}
