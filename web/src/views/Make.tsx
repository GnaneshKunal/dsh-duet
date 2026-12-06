import { useEffect, useState } from 'react'
import { ArrowLeft, Braces, Download, File, FileText, Globe, Image, Presentation, SquarePen, Table } from 'lucide-react'
import { api, type MadeFile } from '../api'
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

export function Make({ refreshKey, scopeId }: { refreshKey: number; scopeId?: string }) {
  const [allFiles, setFiles] = useState<MadeFile[]>()
  const [error, setError] = useState<string>()
  const [open, setOpen] = useState<MadeFile>()

  // Finished work lands here when a task or chat turn ends, so reload then.
  useEffect(() => {
    let live = true
    api.made().then(value => { if (live) { setFiles(value.files); setError(undefined) } })
      .catch((failure: unknown) => { if (live) setError(failure instanceof Error ? failure.message : String(failure)) })
    return () => { live = false }
  }, [refreshKey])

  const files = scopeId === undefined ? allFiles : allFiles?.filter(file => file.channelId === scopeId)

  if (open !== undefined) return <Viewer file={open} onBack={() => setOpen(undefined)} />

  return (
    <div className="scroll">
      <div className="page">
        <div className="page-head"><h1>Make</h1></div>
        {error !== undefined && <p className="notice" role="alert">{error}</p>}
        {files !== undefined && files.length === 0 && (
          <div className="empty">
            <SquarePen size={28} strokeWidth={1.6} />
            <h2>Nothing made yet</h2>
            <p>{scopeId === undefined ? 'Finished work, such as briefs, sheets and pages, collects here when a task saves it.' : 'Nothing was made in this channel yet. Open Everything to see all files.'}</p>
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
  )
}

export function Viewer({ file, onBack, url = api.madeUrl, backLabel = 'Back to Make' }: {
  file: MadeFile
  onBack: () => void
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
          <div className="task-sub">{LABELS[file.kind]} · {size(file.size)} · {dateFormat.format(file.modifiedAt)}</div>
        </div>
        <a className="mini quiet" href={url(file.path, true)} download={file.name}><Download size={14} /> Download</a>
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
