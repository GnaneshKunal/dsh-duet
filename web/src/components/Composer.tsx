import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, AudioLines, Mic, Plus, Square } from 'lucide-react'

interface Props {
  placeholder: string
  running: boolean
  disabled?: boolean
  onSend: (text: string) => void
  onStop: () => void
}

export function Composer({ placeholder, running, disabled, onSend, onStop }: Props) {
  const [text, setText] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const hasText = text.trim().length > 0

  useLayoutEffect(() => {
    const element = area.current
    if (element === null) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`
  }, [text])

  function submit() {
    if (!hasText || disabled) return
    onSend(text.trim())
    setText('')
  }

  // Touch keyboards use Return for a new line; the button sends.
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

  return (
    <div className="composer">
      <button className="composer-icon" disabled title="Attachments are not available yet" aria-label="Add attachment">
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
      {!hasText && (
        <button className="composer-icon" disabled title="Dictation is not available yet" aria-label="Dictate">
          <Mic size={24} strokeWidth={1.7} />
        </button>
      )}
      {hasText ? (
        <button className="composer-go" aria-label="Send" onClick={submit}><ArrowUp size={22} strokeWidth={2.2} /></button>
      ) : running ? (
        <button className="composer-go" aria-label="Stop" onClick={onStop}><Square size={16} fill="currentColor" /></button>
      ) : (
        <button className="composer-go" disabled title="Voice mode is not available yet" aria-label="Voice mode">
          <AudioLines size={22} strokeWidth={2} />
        </button>
      )}
    </div>
  )
}
