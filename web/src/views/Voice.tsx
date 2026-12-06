import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Mark } from '../components/Glyphs'
import type { Thread } from '../thread'
import { VoiceSession, type VoicePhase } from '../voice'

interface Props {
  thread: Thread
  send: (text: string, options?: { voice?: boolean }) => Promise<void>
  onClose: () => void
}

const LABEL: Record<VoicePhase, string> = {
  listening: 'Listening',
  hearing: 'Listening',
  transcribing: 'Got it',
  thinking: 'Thinking',
  speaking: 'Speaking',
}

/** Talk with the agent: it listens, answers out loud, and listens again. */
export function Voice({ thread, send, onClose }: Props) {
  const [phase, setPhase] = useState<VoicePhase>('listening')
  const [heard, setHeard] = useState<string>()
  const [reply, setReply] = useState<string>()
  const [error, setError] = useState<string>()
  const orb = useRef<HTMLButtonElement>(null)
  const session = useRef<VoiceSession | undefined>(undefined)
  /** Set while an answer is awaited: how many items the thread had, and whether the turn was seen running. */
  const pending = useRef<{ from: number; ran: boolean } | undefined>(undefined)
  const latest = useRef({ thread, send })
  latest.current = { thread, send }

  useEffect(() => {
    const voice = new VoiceSession({
      onPhase: setPhase,
      // The orb follows the voice directly; a re-render per audio frame would stutter.
      onLevel: level => orb.current?.style.setProperty('--level', level.toFixed(3)),
      onError: setError,
      onHeard: text => {
        setHeard(text)
        setReply(undefined)
        setError(undefined)
        pending.current = { from: latest.current.thread.items.length, ran: false }
        void latest.current.send(text, { voice: true })
      },
    })
    session.current = voice
    void voice.start()
    return () => voice.stop()
  }, [])

  // The answer is the last thing the agent says in the turn our message started.
  useEffect(() => {
    const wait = pending.current
    if (wait === undefined) return
    if (thread.running) { wait.ran = true; return }
    if (!wait.ran) return
    pending.current = undefined
    const answer = thread.items.slice(wait.from).filter(item => item.kind === 'assistant').pop()
    if (answer === undefined || answer.kind !== 'assistant') {
      if (thread.error !== undefined) setError(thread.error)
      return session.current?.listen()
    }
    setReply(answer.text)
    void session.current?.speak(answer.text)
  }, [thread.running, thread.items, thread.error])

  const step = thread.items[thread.items.length - 1]
  const working = phase === 'thinking' && step?.kind === 'steps' ? step.steps.find(s => s.status === 'running')?.label : undefined

  function tapOrb() {
    if (phase === 'speaking') session.current?.listen()
    else if (phase === 'hearing') session.current?.sendNow()
  }

  return (
    <div className="voice" role="dialog" aria-label="Voice mode">
      <div className="voice-text">
        {heard !== undefined && <p className="voice-heard">{heard}</p>}
        {reply !== undefined && <p className="voice-reply">{reply}</p>}
      </div>

      <button
        ref={orb}
        className="voice-orb"
        data-phase={phase}
        aria-label={phase === 'speaking' ? 'Stop speaking' : phase === 'hearing' ? 'Send now' : LABEL[phase]}
        onClick={tapOrb}
      >
        <Mark size={96} />
      </button>

      <div className="voice-status" role="status" aria-live="polite">
        <b>{LABEL[phase]}</b>
        <span>
          {error ?? working ?? (phase === 'speaking' ? 'Tap the circle to interrupt' : phase === 'hearing' ? 'Pause when you are done' : phase === 'listening' ? 'Say something' : '\u00a0')}
        </span>
      </div>

      <button className="voice-end" aria-label="End voice mode" onClick={onClose}><X size={26} /></button>
    </div>
  )
}
