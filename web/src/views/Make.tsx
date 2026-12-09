import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowUp, Braces, Download, File, FileText, Globe, Image, MessageSquare, Presentation, SquarePen, Table } from 'lucide-react'
import { api, type MadeFile, type Task } from '../api'
import { Dots } from '../components/Glyphs'
import { Prose } from '../components/Prose'
import { useBack } from '../touch'

const ICONS = { doc: FileText, page: Globe, sheet: Table, deck: Presentation, pdf: FileText, image: Image, data: Braces, file: File }
const LABELS = { doc: 'Document', page: 'Page', sheet: 'Sheet', deck: 'Deck', pdf: 'PDF', image: 'Image', data: 'Data', file: 'File' }

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** What the box at the bottom can make, and what the task is told for each. */
const FORMS = [
  { id: 'brief', label: 'Brief', ask: 'Write a brief: one page, the conclusion first, then the few facts that support it, with sources. Save it as a Markdown file in made/.' },
  { id: 'comparison', label: 'Comparison', ask: 'Write a comparison: a table of the options against the criteria that matter, then a short recommendation. Save it as a Markdown file in made/.' },
  { id: 'plan', label: 'Plan', ask: 'Write a plan: the goal, the steps in order with owners and dates where known, the risks, and the first thing to do. Save it as a Markdown file in made/.' },
  { id: 'sheet', label: 'Sheet', ask: 'Build a sheet: one row per item, clear column headers, no merged or decorative rows. Save it as a CSV file in made/.' },
  { id: 'summary', label: 'Summary', ask: 'Write a summary: what it says in five lines or fewer, then decisions, open questions and what is asked of the person. Save it as a Markdown file in made/.' },
] as const

interface Props {
  refreshKey: number
  scopeId?: string
  /** Channel new work is filed under. */
  channelId?: string
  tasks: Task[]
  onOpenTask: (id: string) => void
}

export function Make({ refreshKey, scopeId, channelId, tasks, onOpenTask }: Props) {
  const [allFiles, setFiles] = useState<MadeFile[]>()
  const [error, setError] = useState<string>()
  const [open, setOpen] = useState<MadeFile>()
  const [form, setForm] = useState<(typeof FORMS)[number]['id']>('brief')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  /** Tasks started from this box, so their progress shows here until the file lands. */
  const [started, setStarted] = useState<string[]>([])

  async function make(event: FormEvent) {
    event.preventDefault()
    const about = text.trim()
    if (about.length === 0 || busy) return
    const chosen = FORMS.find(f => f.id === form)!
    setBusy(true)
    setError(undefined)
    try {
      const { task } = await api.createTask(`${about}\n\n${chosen.ask} Use a clear file name. End with the file name and two lines on what is in it.`, channelId, `${chosen.label}: ${about}`)
      setStarted(current => [...current, task.id])
      setText('')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }
  const making = tasks.filter(task => task.status === 'working' && started.includes(task.id))

  // Finished work lands here when a task or chat turn ends, so reload then.
  useEffect(() => {
    let live = true
    api.made().then(value => { if (live) { setFiles(value.files); setError(undefined) } })
      .catch((failure: unknown) => { if (live) setError(failure instanceof Error ? failure.message : String(failure)) })
    return () => { live = false }
  }, [refreshKey])

  const files = scopeId === undefined ? allFiles : allFiles?.filter(file => file.channelId === scopeId)

  if (open !== undefined) {
    return <Viewer file={open} onBack={() => setOpen(undefined)} onOpenTask={open.taskId === undefined ? undefined : () => onOpenTask(open.taskId!)} />
  }

  return (
    <>
    <div className="scroll">
      <div className="page">
        <div className="page-head"><h1>Make</h1></div>
        {error !== undefined && <p className="notice" role="alert">{error}</p>}
        {making.length > 0 && (
          <ul className="tasks making">
            {making.map(task => (
              <li key={task.id}>
                <button className="task" onClick={() => onOpenTask(task.id)}>
                  <span className="task-icon working"><Dots /></span>
                  <span className="task-body">
                    <span className="task-title">{task.title}</span>
                    <span className="task-sub"><b data-status="working">Making</b>{task.note.length > 0 && <> · {task.note}</>}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {files !== undefined && files.length === 0 && making.length === 0 && (
          <div className="empty">
            <SquarePen size={28} strokeWidth={1.6} />
            <h2>Nothing made yet</h2>
            <p>{scopeId === undefined ? 'Pick what you want below and say what it is about. Finished briefs, sheets and summaries collect here.' : 'Nothing was made in this channel yet. Open Everything to see all files.'}</p>
          </div>
        )}
        <ul className="made">
          {files?.map(file => {
            const Icon = ICONS[file.kind]
            return (
              <li key={file.path}>
                <button className="made-card" onClick={() => setOpen(file)}>
                  <span className="made-kind"><Icon size={22} strokeWidth={1.7} /></span>
                  <span className="made-name">{file.name}</span>
                  <span className="made-meta">{LABELS[file.kind]} · {dateFormat.format(file.modifiedAt)}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
    <div className="dock">
      <div className="dock-chips" role="radiogroup" aria-label="What to make">
        {FORMS.map(f => (
          <button key={f.id} role="radio" aria-checked={form === f.id} onClick={() => setForm(f.id)}>{f.label}</button>
        ))}
      </div>
      <form className="composer" onSubmit={make}>
        <input
          value={text}
          placeholder={`A ${form} about…`}
          aria-label={`What the ${form} is about`}
          disabled={busy}
          onChange={event => setText(event.target.value)}
        />
        <button className="composer-go" type="submit" aria-label={`Make the ${form}`} disabled={busy || text.trim().length === 0}><ArrowUp size={22} strokeWidth={2.2} /></button>
      </form>
    </div>
    </>
  )
}

const TEXT = /\.(md|markdown|txt|csv|tsv|json|html?|xml|ya?ml|log)$/i
const PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i

/** A file known only by its path, such as one linked from a reply. */
export function fileFromPath(path: string): MadeFile {
  const name = path.split('/').pop() ?? path
  const kind = PICTURE.test(name) ? 'image' : /\.pdf$/i.test(name) ? 'pdf' : /\.(csv|tsv)$/i.test(name) ? 'sheet' : /\.json$/i.test(name) ? 'data' : /\.html?$/i.test(name) ? 'page' : TEXT.test(name) ? 'doc' : 'file'
  return { path, name, kind, viewable: TEXT.test(name) || PICTURE.test(name), size: 0, modifiedAt: 0 }
}

export function Viewer({ file, onBack, onOpenTask, url = api.madeUrl, backLabel = 'Back to Make' }: {
  file: MadeFile
  onBack: () => void
  /** Open the thread of the task that made this file, to ask for changes there. */
  onOpenTask?: () => void
  url?: (path: string, download?: boolean) => string
  backLabel?: string
}) {
  const [text, setText] = useState<string>()
  const [error, setError] = useState<string>()
  useBack(onBack)
  const asImage = file.kind === 'image' && file.viewable
  const asText = file.viewable && !asImage && file.kind !== 'pdf'

  useEffect(() => {
    if (!asText) return
    let live = true
    fetch(url(file.path), { credentials: 'same-origin' })
      .then(response => (response.ok ? response.text() : Promise.reject(new Error(`Could not open the file (${response.status})`))))
      .then(value => { if (live) setText(value) })
      .catch((failure: unknown) => { if (live) setError(failure instanceof Error ? failure.message : String(failure)) })
    return () => { live = false }
  }, [file.path, asText, url])

  const markdown = /\.(md|markdown)$/i.test(file.name)

  return (
    <>
      <div className="task-bar">
        <button className="icon-button" aria-label={backLabel} onClick={onBack}><ArrowLeft size={22} /></button>
        <div className="task-bar-text">
          <div className="task-bar-title">{file.name}</div>
          <div className="task-sub">{LABELS[file.kind]}{file.size > 0 && <> · {size(file.size)} · {dateFormat.format(file.modifiedAt)}</>}</div>
        </div>
        {onOpenTask !== undefined && <button className="mini quiet" onClick={onOpenTask}><MessageSquare size={14} /> Ask for changes</button>}
        <a className="mini quiet" href={url(file.path, true)} download={file.name} aria-label="Download"><Download size={14} />{onOpenTask === undefined && ' Download'}</a>
      </div>
      <div className="scroll">
        <div className="page">
          {error !== undefined && <p className="notice" role="alert">{error}</p>}
          {asImage && <div className="viewer"><img src={url(file.path)} alt={file.name} /></div>}
          {asText && text !== undefined && (
            <div className="viewer">{markdown ? <Prose text={text} /> : <pre>{text}</pre>}</div>
          )}
          {!asImage && !asText && (
            <div className="empty">
              <File size={28} strokeWidth={1.6} />
              <h2>No preview for this file type</h2>
              <p>Download it to open it on this device.</p>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
