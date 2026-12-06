import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Mark } from '../components/Glyphs'
import type { Thread } from '../thread'
import { VoiceSession, type VoicePhase } from '../voice'

interface Props {
  thread: Thread
  send: (text: string, options?: { voice?: boolean }) => Promise<void>
  stop: () => void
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
/** Where the last complete sentence after `from` ends, or `from` when there is none yet. */
function sentenceEnd(text: string, from: number) {
  const ends = /[.!?]["')\]]*\s|\n/g
  ends.lastIndex = from
  let end = from
  for (let match = ends.exec(text); match !== null; match = ends.exec(text)) {
    // "1. " is a list number or a figure, not the end of a sentence.
    if (match[0][0] === '.' && /\d/.test(text[match.index - 1] ?? '')) continue
    end = match.index + match[0].length
  }
  return end
}

export function Voice({ thread, send, stop, onClose }: Props) {
  const [phase, setPhase] = useState<VoicePhase>('listening')
  const [heard, setHeard] = useState<string>()
  const [error, setError] = useState<string>()
  const orb = useRef<HTMLButtonElement>(null)
  const session = useRef<VoiceSession | undefined>(undefined)
  /**
   * Set while an answer is awaited: how many items the thread had, whether the
   * turn was seen running, and how far into each thing the agent said has
   * already been handed to the voice.
   */
  const pending = useRef<{ from: number; ran: boolean; said: number[] } | undefined>(undefined)
  const latest = useRef({ thread, send, stop })
  latest.current = { thread, send, stop }

  useEffect(() => {
    const voice = new VoiceSession({
      onPhase: setPhase,
      // The orb follows the voice directly; a re-render per audio frame would stutter.
      onLevel: level => orb.current?.style.setProperty('--level', level.toFixed(3)),
      onError: setError,
      onInterrupt: () => abandon(),
      onHeard: text => {
        setHeard(text)
        setError(undefined)
        pending.current = { from: latest.current.thread.items.length, ran: false, said: [] }
        void latest.current.send(text, { voice: true })
      },
    })
    session.current = voice
    void voice.start()
    return () => voice.stop()
  }, [])

  /** Stop following the current answer, and stop the agent if it is still working on it. */
  function abandon() {
    if (pending.current !== undefined && latest.current.thread.running) latest.current.stop()
    pending.current = undefined
  }

  // Speak the answer while it is being written: every finished sentence goes
  // to the voice as soon as it appears.
  useEffect(() => {
    const wait = pending.current
    if (wait === undefined) return
    if (thread.running || thread.streaming.length > 0) wait.ran = true
    const finished = wait.ran && !thread.running
    const done = thread.items.slice(wait.from).flatMap(item => (item.kind === 'assistant' ? [item.text] : []))
    const parts = thread.streaming.length > 0 && !finished ? [...done, thread.streaming] : done
    parts.forEach((text, index) => {
      const writing = index >= done.length
      let at = wait.said[index] ?? 0
      // A restarted attempt begins again; a finished one may be a little shorter than its stream.
      if (at > text.length) at = writing ? 0 : text.length
      const end = writing ? sentenceEnd(text, at) : text.length
      if (end <= at) return
      wait.said[index] = end
      const piece = text.slice(at, end).trim()
      if (piece.length > 0) session.current?.say(piece)
    })
    if (!finished) return
    pending.current = undefined
    if (thread.error !== undefined) setError(thread.error)
    session.current?.endReply()
  }, [thread.running, thread.items, thread.streaming, thread.error])

  const step = thread.items[thread.items.length - 1]
  const working = phase === 'thinking' && step?.kind === 'steps' ? step.steps.find(s => s.status === 'running')?.label : undefined

  function tapOrb() {
    if (phase === 'speaking' || phase === 'thinking') { abandon(); session.current?.listen() }
    else if (phase === 'hearing') session.current?.sendNow()
  }

  const hint = error ?? working ?? heard ?? (phase === 'speaking' ? 'Talk or tap the circle to interrupt' : phase === 'hearing' ? 'Pause when you are done' : phase === 'listening' ? 'Say something' : '\u00a0')

  // A bar above the message box: the conversation stays on screen and fills in as you talk.
  return (
    <div className="voice" role="group" aria-label="Voice mode">
      <button
        ref={orb}
        className="voice-orb"
        data-phase={phase}
        aria-label={phase === 'speaking' || phase === 'thinking' ? 'Stop' : phase === 'hearing' ? 'Send now' : LABEL[phase]}
        onClick={tapOrb}
      >
        <Mark size={30} />
      </button>
      <div className="voice-status" role="status" aria-live="polite">
        <b>{LABEL[phase]}</b>
        <span>{hint}</span>
      </div>
      <button className="voice-end" aria-label="End voice mode" onClick={onClose}><X size={22} /></button>
    </div>
  )
}
