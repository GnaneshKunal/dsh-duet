import { useEffect, useRef, useState } from 'react'
import { keepAwake } from '../native'
import { keepsMicInBackground, onHangUp, shellDebug, shellLog, showVoice } from '../shell'
import { createPortal } from 'react-dom'
import { Mic, MicOff, X } from 'lucide-react'
import type { ThreadKind } from '../api'
import { Mark } from '../components/Glyphs'
import { useThread } from '../thread'
import { VoiceSession, type VoicePhase } from '../voice'

interface Props {
  kind: ThreadKind
  id: string
  /** Where the conversation is, for example "#gym". */
  where: string
  /** The bar's place in the open conversation; null while that conversation is not on screen. */
  slot: HTMLElement | null
  /** The place beside the message box for mute and end; null with the bar. */
  controls: HTMLElement | null
  /** Go back to the conversation. */
  onOpen: () => void
  onClose: () => void
}

const LABEL: Record<VoicePhase, string> = {
  listening: 'Listening',
  hearing: 'Listening',
  transcribing: 'Got it',
  thinking: 'Thinking',
  speaking: 'Speaking',
  paused: 'Paused',
}

/** Talk with the agent: it listens, answers out loud, and listens again. */
/**
 * Where the part meant only for reading starts: the first table row or code
 * block. Lists and headings that slip into a voice reply are still read out;
 * the computer drops their markers.
 */
function spokenLimit(text: string) {
  const match = /^[ \t]*(?:\||```)/m.exec(text)
  return match === null ? text.length : match.index
}

/** Where the last complete sentence after `from` ends, or `from` when there is none yet. */
function sentenceEnd(text: string, from: number) {
  const ends = /[.!?]["')\]]*\s|\n/g
  ends.lastIndex = from
  let end = from
  for (let match = ends.exec(text); match !== null; match = ends.exec(text)) {
    // "1. " is a list number or a figure, not the end of a sentence.
    if (match[0][0] === '.' && /\d/.test(text[match.index - 1] ?? '')) continue
    // "so... yeah" is a pause inside one thought; speak it in one piece.
    if (match[0][0] === '.' && text[match.index - 1] === '.') continue
    end = match.index + match[0].length
  }
  return end
}

/**
 * Where the opening clause of a reply ends, for its very first piece: a comma,
 * semicolon, colon or dash after a few words. A short first clip comes back
 * from the voice sooner, so the reply starts sooner.
 */
function clauseEnd(text: string) {
  const match = /[,;:\u2014\u2013]\s/.exec(text.slice(12))
  if (match === null) return 0
  const end = 12 + match.index + match[0].length
  // Not "3,5" or a list in waiting; and long first clauses are better whole.
  return end <= 140 ? end : 0
}

export function Voice({ kind, id, where, slot, controls, onOpen, onClose }: Props) {
  const { thread, send, stop } = useThread(kind, id)
  const [muted, setMuted] = useState(false)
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
  /**
   * Set when the person talked over the agent, until what they say is sent:
   * while it spoke (`heard`, what of the reply they heard), or while it was
   * still working (`steer`: add to the running turn instead of stopping it).
   */
  const cutIn = useRef<{ heard: string; steer: boolean } | undefined>(undefined)
  const latest = useRef({ thread, send, stop })
  latest.current = { thread, send, stop }

  // A hands-free conversation should not let the screen lock mid-sentence.
  useEffect(() => keepAwake(), [])

  useEffect(() => {
    const voice = new VoiceSession({
      onPhase: setPhase,
      // The orb follows the voice directly; a re-render per audio frame would stutter.
      onLevel: level => orb.current?.style.setProperty('--level', level.toFixed(3)),
      onError: setError,
      onInterrupt: (during, heard) => {
        if (during === 'thinking') {
          // Let it keep working; what they say joins the running turn.
          cutIn.current = { heard: '', steer: true }
        } else {
          abandon()
          cutIn.current = { heard, steer: false }
        }
      },
      onHeard: text => {
        setHeard(text)
        setError(undefined)
        const cut = cutIn.current
        cutIn.current = undefined
        const steer = cut?.steer === true && latest.current.thread.running
        pending.current = { from: latest.current.thread.items.length, ran: false, said: [] }
        void latest.current.send(text, {
          voice: true,
          ...(steer ? { mode: 'steer' as const } : {}),
          ...(cut !== undefined && !cut.steer ? { cutIn: cut.heard } : {}),
        })
      },
    })
    session.current = voice
    void voice.start()
    return () => voice.stop()
  }, [])

  // A phone freezes a page that leaves the screen and cuts its microphone, so
  // voice mode pauses on the way out and picks up again on the way back. The
  // agent keeps working meanwhile: its reply stays in the chat, and the host
  // sends it as a notification since no page is on screen. A desktop tab keeps
  // its microphone in the background, so it carries on there, and so does the
  // iPhone app.
  useEffect(() => {
    if (keepsMicInBackground || !matchMedia('(pointer: coarse)').matches) return
    const onVisibility = () => {
      const voice = session.current
      if (voice === undefined) return
      if (document.hidden) {
        // Not `abandon()`: the answer is still wanted, only not out loud.
        pending.current = undefined
        cutIn.current = undefined
        voice.pause()
      } else void voice.resume()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  // In the iPhone app, voice mode shows on the Lock Screen and in the Dynamic
  // Island, with a button there to end it.
  useEffect(() => showVoice({ phase, where, muted }), [phase, where, muted])
  useEffect(() => () => showVoice('ended'), [])
  useEffect(() => {
    if (!shellDebug) return
    const timer = setInterval(() => shellLog({ hidden: document.hidden, ...session.current?.probe() }), 2000)
    return () => clearInterval(timer)
  }, [])
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => onHangUp(() => close.current()), [])

  /** Stop following the current answer, and stop the agent if it is still working on it. */
  function abandon() {
    if (pending.current !== undefined && latest.current.thread.running) latest.current.stop()
    pending.current = undefined
  }

  // While the agent works quietly (a search, a long think), say so now and
  // then instead of leaving dead air: at most twice for one answer.
  useEffect(() => {
    let said = 0
    let following: object | undefined
    const timer = setInterval(() => {
      const wait = pending.current
      if (wait === undefined) return
      if (wait !== following) { following = wait; said = 0 }
      if (said >= 2 || (session.current?.quietFor() ?? 0) < 6000) return
      session.current?.stillWorking()
      said++
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  // Speak the answer while it is being written: every finished sentence goes
  // to the voice as soon as it appears.
  useEffect(() => {
    const wait = pending.current
    if (wait === undefined) return
    // While they talk over it, hold the reply; it carries on if it was only a noise.
    if (phase === 'hearing' || phase === 'transcribing') return
    if (thread.running || thread.streaming.length > 0) wait.ran = true
    const finished = wait.ran && !thread.running
    const done = thread.items.slice(wait.from).flatMap(item => (item.kind === 'assistant' ? [item.text] : []))
    const parts = thread.streaming.length > 0 && !finished ? [...done, thread.streaming] : done
    parts.forEach((text, index) => {
      const writing = index >= done.length
      let at = wait.said[index] ?? 0
      // A restarted attempt begins again; a finished one may be a little shorter than its stream.
      if (at > text.length) at = writing ? 0 : text.length
      // Lists, tables and code are for reading: speech stops where they begin.
      const limit = spokenLimit(text)
      if (at >= limit && limit < text.length) return
      let end = limit < text.length ? limit : writing ? sentenceEnd(text, at) : text.length
      // The reply's first words: speak the opening clause without waiting for the full stop.
      if (writing && index === 0 && at === 0 && end === 0) end = Math.min(clauseEnd(text), limit)
      if (end <= at) return
      wait.said[index] = end
      const piece = text.slice(at, end).trim()
      if (piece.length > 0) session.current?.say(piece)
    })
    if (!finished) return
    pending.current = undefined
    if (thread.error !== undefined) setError(thread.error)
    session.current?.endReply()
  }, [thread.running, thread.items, thread.streaming, thread.error, phase])

  const step = thread.items[thread.items.length - 1]
  const working = phase === 'thinking' && step?.kind === 'steps' ? step.steps.find(s => s.status === 'running')?.label : undefined

  function tapOrb() {
    if (phase === 'paused') {
      setError(undefined)
      void session.current?.resume().then(ok => { if (!ok) setError('The microphone did not come back. End voice mode and start it again.') })
    } else if (phase === 'speaking' || phase === 'thinking') { abandon(); session.current?.listen() }
    else if (phase === 'hearing') session.current?.sendNow()
  }

  function toggleMute() {
    session.current?.setMuted(!muted)
    setMuted(!muted)
  }

  const label = muted && (phase === 'listening' || phase === 'hearing') ? 'Muted' : LABEL[phase]
  const hint = error ?? working ?? (muted && phase === 'listening' ? 'Tap the microphone to talk again' : undefined) ?? heard
    ?? (phase === 'paused' ? 'Tap the circle to keep talking' : phase === 'speaking' ? 'Talk or tap the circle to interrupt' : phase === 'hearing' ? 'Pause when you are done' : phase === 'listening' ? 'Say something' : '\u00a0')

  const orbButton = (size: number) => (
    <button
      ref={orb}
      className="voice-orb"
      data-phase={phase}
      aria-label={phase === 'speaking' || phase === 'thinking' ? 'Stop' : phase === 'hearing' ? 'Send now' : phase === 'paused' ? 'Keep talking' : label}
      onClick={tapOrb}
    >
      <Mark size={size} />
    </button>
  )
  const muteButton = (
    <button className="voice-mute" aria-pressed={muted} aria-label={muted ? 'Unmute microphone' : 'Mute microphone'} onClick={toggleMute}>
      {muted ? <MicOff size={20} /> : <Mic size={20} />}
    </button>
  )
  const endButton = <button className="voice-end" aria-label="End voice mode" onClick={onClose}><X size={20} /></button>

  // With the conversation open: just the circle above the message box, which
  // shows by itself whether it listens, thinks or talks; mute and end sit
  // beside the box. Words appear only for a problem; screen readers get them all.
  if (slot !== null) {
    return (
      <>
        {createPortal(
          <div className="voice" role="group" aria-label="Voice mode">
            {orbButton(48)}
            <div className="voice-status visually-hidden" role="status" aria-live="polite">{label}. {hint}</div>
            {error !== undefined && <p className="voice-error" role="alert">{error}</p>}
          </div>,
          slot,
        )}
        {controls !== null && createPortal(<>{muteButton}{endButton}</>, controls)}
      </>
    )
  }

  // Anywhere else: a small pill at the top, so the conversation carries on.
  return (
    <div className="voice-pill" role="group" aria-label="Voice mode">
      {orbButton(20)}
      <button className="voice-pill-text" onClick={onOpen} aria-label={`Voice in ${where}: ${label}. Open the conversation`}>
        <b>{label}</b>
        <span>{where}</span>
      </button>
      {muteButton}
      {endButton}
    </div>
  )
}
