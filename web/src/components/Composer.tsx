import { useLayoutEffect, useRef, useState, type ChangeEvent } from 'react'
import { ArrowUp, AudioLines, FileText, Mic, Plus, Square, X } from 'lucide-react'
import { api } from '../api'
import { withAttachments } from '../attachments'

interface Props {
  placeholder: string
  running: boolean
  disabled?: boolean
  onSend: (text: string) => void
  onStop: () => void
}

interface Attachment {
  key: string
  name: string
  /** Set once the file is saved on the computer. */
  path?: string
  error?: string
  /** Local preview for pictures. */
  preview?: string
}

const MAX_BYTES = 25 * 1024 * 1024

export function Composer({ placeholder, running, disabled, onSend, onStop }: Props) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attachment[]>([])
  const area = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  const uploading = files.some(f => f.path === undefined && f.error === undefined)
  const ready = files.filter(f => f.path !== undefined)
  const canSend = (text.trim().length > 0 || ready.length > 0) && !uploading

  useLayoutEffect(() => {
    const element = area.current
    if (element === null) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`
  }, [text])

  function patch(key: string, change: Partial<Attachment>) {
    setFiles(current => current.map(f => (f.key === key ? { ...f, ...change } : f)))
  }

  function remove(file: Attachment) {
    if (file.preview !== undefined) URL.revokeObjectURL(file.preview)
    setFiles(current => current.filter(f => f.key !== file.key))
  }

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const chosen = [...(event.target.files ?? [])]
    event.target.value = ''
    for (const file of chosen) {
      const key = crypto.randomUUID()
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined
      if (file.size > MAX_BYTES) {
        setFiles(current => [...current, { key, name: file.name, preview, error: 'Larger than 25 MB' }])
        continue
      }
      setFiles(current => [...current, { key, name: file.name, preview }])
      api.upload(file).then(
        path => patch(key, { path }),
        (failure: unknown) => patch(key, { error: failure instanceof Error ? failure.message : String(failure) }),
      )
    }
  }

  function submit() {
    if (!canSend || disabled) return
    onSend(withAttachments(text.trim(), ready.map(f => f.path as string)))
    for (const file of files) if (file.preview !== undefined) URL.revokeObjectURL(file.preview)
    setText('')
    setFiles([])
  }

  // Touch keyboards use Return for a new line; the button sends.
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

  return (
    <div className="composer-wrap">
      {files.length > 0 && (
        <ul className="attachments">
          {files.map(file => (
            <li key={file.key} className="attachment" data-state={file.error !== undefined ? 'failed' : file.path === undefined ? 'sending' : 'ready'}>
              {file.preview !== undefined ? <img src={file.preview} alt="" /> : <span className="attachment-icon"><FileText size={18} strokeWidth={1.7} /></span>}
              <span className="attachment-text">
                <span className="attachment-name">{file.name}</span>
                {file.error !== undefined && <span className="attachment-note" role="alert">{file.error}</span>}
                {file.error === undefined && file.path === undefined && <span className="attachment-note">Sending…</span>}
              </span>
              <button className="icon-button" aria-label={`Remove ${file.name}`} onClick={() => remove(file)}><X size={15} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="composer">
        <input ref={picker} type="file" multiple hidden onChange={pick} />
        <button className="composer-icon" disabled={disabled} aria-label="Attach a file or photo" onClick={() => picker.current?.click()}>
          <Plus size={26} strokeWidth={1.7} />
        </button>
        <textarea
          ref={area}
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label={placeholder}
          disabled={disabled}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !coarse && !event.nativeEvent.isComposing) {
              event.preventDefault()
              submit()
            }
          }}
        />
        {!canSend && files.length === 0 && (
          <button className="composer-icon" disabled title="Dictation is not available yet" aria-label="Dictate">
            <Mic size={24} strokeWidth={1.7} />
          </button>
        )}
        {canSend || files.length > 0 ? (
          <button className="composer-go" aria-label="Send" disabled={!canSend} onClick={submit}><ArrowUp size={22} strokeWidth={2.2} /></button>
        ) : running ? (
          <button className="composer-go" aria-label="Stop" onClick={onStop}><Square size={16} fill="currentColor" /></button>
        ) : (
          <button className="composer-go" disabled title="Voice mode is not available yet" aria-label="Voice mode">
            <AudioLines size={22} strokeWidth={2} />
          </button>
        )}
      </div>
    </div>
  )
}
