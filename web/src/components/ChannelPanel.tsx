import { useEffect, useState } from 'react'
import { Check, FileText, ListChecks, ShieldQuestion } from 'lucide-react'
import { api, type Approval, type Channel, type MadeFile, type Task } from '../api'
import { Dots } from './Glyphs'

const SHOWN = 6
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

type Shown = 'working' | 'needs' | 'review' | 'done'
const LABEL: Record<Shown, string> = { working: 'Working', needs: 'Needs you', review: 'Ready to review', done: 'Done' }

interface Props {
  channel: Channel
  /** The tasks of this channel; every task when the channel is the main thread. */
  tasks: Task[]
  approvals: Approval[]
  /** Bumped when files may have changed on the host. */
  rev: number
  onOpenTask: (id: string) => void
  onOpenFile: (file: MadeFile) => void
  onAllTasks: () => void
  onAllFiles: () => void
  onSettings: () => void
}

/** Wide screens only: what the open channel is working on and what it has made. */
export function ChannelPanel({ channel, tasks, approvals, rev, onOpenTask, onOpenFile, onAllTasks, onAllFiles, onSettings }: Props) {
  const [files, setFiles] = useState<MadeFile[]>()

  useEffect(() => {
    let live = true
    api.made().then(value => { if (live) setFiles(value.files) }).catch(() => { if (live) setFiles([]) })
    return () => { live = false }
  }, [rev])

  const status = (task: Task): Shown => (approvals.some(a => a.taskId === task.id) ? 'needs' : task.status)
  // Open work first, then the latest finished.
  const listed = [...tasks].sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || b.updatedAt - a.updatedAt)
  const made = (channel.main ? files : files?.filter(file => file.channelId === channel.id))
    ?.slice().sort((a, b) => b.modifiedAt - a.modifiedAt)

  return (
    <aside className="panel" aria-label={channel.main ? 'Everything' : `About #${channel.name}`}>
      <section>
        <h2>{channel.main ? 'Tasks' : 'Tasks from this channel'}</h2>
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
      </section>

      <section>
        <h2>{channel.main ? 'Made' : 'Made here'}</h2>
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
      </section>

      <section>
        <h2>{channel.main ? 'Main thread' : 'This channel'}</h2>
        <p className="panel-empty">
          {channel.rules.length > 0 ? 'Has standing instructions.' : 'No standing instructions.'} Memory is shared with every channel.
        </p>
        <button className="panel-more" onClick={onSettings}>Channel settings</button>
      </section>
    </aside>
  )
}
