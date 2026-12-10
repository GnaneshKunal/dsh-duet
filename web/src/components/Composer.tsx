import { useLayoutEffect, useRef, useState, type ChangeEvent } from 'react'
import { ArrowUp, AudioLines, Check, FileText, Mic, Plus, Square, X } from 'lucide-react'
import { useDictation } from '../dictation'
import { api, type SendMode } from '../api'
import { sendMode } from '../sendmode'
import { haptic } from '../native'
import { withAttachments } from '../attachments'

interface Props {
  placeholder: string
  running: boolean
  disabled?: boolean
  onSend: (text: string, options?: { mode?: SendMode }) => void
  onStop: () => void
  onVoice?: () => void
  /** Voice mode is on in this conversation: mute and end take the place of the dictate and voice buttons. */
  voiceOn?: boolean
  /** Receives the spot in the box where voice mode puts mute and end. */
  voiceControls?: (element: HTMLElement | null) => void
  /** Text to start the draft with, such as "About the standup: "; a new `key` puts it in again. */
  seed?: { key: number; text: string }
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
export function Composer({ placeholder, running, disabled, onSend, onStop, onVoice, voiceOn = false, voiceControls, seed }: Props) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attachment[]>([])
  const area = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  // Dictated words join the draft; the person still decides when to send.
  const dictation = useDictation(heard => {
    setText(current => (current.trim().length === 0 ? heard : `${current.trimEnd()} ${heard}`))
    area.current?.focus()
  })

  useLayoutEffect(() => {
    if (seed === undefined) return
    setText(seed.text)
    const element = area.current
    if (element === null) return
    element.focus()
    element.setSelectionRange(seed.text.length, seed.text.length)
  }, [seed?.key])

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
    haptic()
    // The choice from the account menu only means something while a turn is running.
    onSend(withAttachments(text.trim(), ready.map(f => f.path as string)), running ? { mode: sendMode() } : undefined)
    for (const file of files) if (file.preview !== undefined) URL.revokeObjectURL(file.preview)
    setText('')
    setFiles([])
  }

  // Touch keyboards use Return for a new line; the button sends.
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

  if (dictation.state === 'recording' || dictation.state === 'transcribing') {
    const recording = dictation.state === 'recording'
    return (
      <div className="composer-wrap">
        <div className="composer recording" role="status" aria-live="polite">
          <button className="composer-icon" aria-label="Cancel dictation" disabled={!recording} onClick={dictation.cancel}><X size={22} /></button>
          <div className="recording-body">
            {recording ? (
              <>
                <span className="recording-dot" />
                <span className="recording-bars" aria-hidden="true">
                  {[0.55, 0.85, 1, 0.7, 0.9, 0.6, 0.8].map((weight, index) => (
                    <i key={index} style={{ transform: `scaleY(${Math.max(0.12, dictation.level * weight)})` }} />
                  ))}
                </span>
                <span className="recording-time">{Math.floor(dictation.seconds / 60)}:{String(dictation.seconds % 60).padStart(2, '0')}</span>
              </>
            ) : <span className="recording-note">Writing it down…</span>}
          </div>
          <button className="composer-go" aria-label="Finish dictation" disabled={!recording} onClick={dictation.stop}><Check size={22} strokeWidth={2.4} /></button>
        </div>
      </div>
    )
  }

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
          placeholder={voiceOn ? 'Type instead' : placeholder}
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
        {/* In voice mode the microphone is already listening: mute and end sit here instead. */}
        {voiceOn && <span className="voice-controls" ref={voiceControls} />}
        {!voiceOn && (
          <button
            className="composer-icon"
            disabled={disabled || !dictation.available || dictation.state !== 'idle'}
            title={dictation.available ? 'Dictate' : 'Dictation is not set up on this computer'}
            aria-label="Dictate"
            data-tip="Dictate: speak, and the words are typed here for you to send"
            onClick={() => void dictation.start()}
          >
            <Mic size={24} strokeWidth={1.7} />
          </button>
        )}
        {canSend || files.length > 0 ? (
          <button className="composer-go" aria-label="Send" disabled={!canSend} onClick={submit}><ArrowUp size={22} strokeWidth={2.2} /></button>
        ) : running ? (
          <button className="composer-go" aria-label="Stop" onClick={onStop}><Square size={16} fill="currentColor" /></button>
        ) : voiceOn ? null : (
          <button
            className="composer-go"
            disabled={disabled || onVoice === undefined || !dictation.available}
            data-tip={dictation.available ? 'Voice mode: talk with Duet out loud, and it answers out loud' : 'Voice needs dictation, which is not set up on this computer'}
            aria-label="Voice mode"
            onClick={onVoice}
          >
            <AudioLines size={22} strokeWidth={2} />
          </button>
        )}
      </div>
      {dictation.error !== undefined && <p className="dock-error" role="alert">{dictation.error}</p>}
    </div>
  )
}
