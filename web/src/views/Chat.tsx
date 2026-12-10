import { haptic } from '../native'
import { Fragment, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronRight, ShieldQuestion, Sparkles, X } from 'lucide-react'
import { FileText } from 'lucide-react'
import { api, type Approval, type Suggestion, type ThreadKind } from '../api'
import { SuggestionCard } from '../components/SuggestionCard'
import { isImage, shortName, splitAttachments } from '../attachments'
import { Composer } from '../components/Composer'
import { Dots } from '../components/Glyphs'
import { Prose, withoutVoiceTags } from '../components/Prose'
import { useThread, type Item, type Step } from '../thread'
import { VoiceMode } from '../voicemode'

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
const dayKey = (time: number) => new Date(time).toDateString()

interface Props {
  kind: ThreadKind
  id?: string
  placeholder: string
  emptyTitle: string
  emptyText: string
  approvals: Approval[]
  /** What the agent offered in this conversation and the person has not answered. */
  suggestions?: Suggestion[]
  /** Open a channel that an accepted suggestion just created. */
  onChannel?: (id: string) => void
}

export function Chat({ kind, id, placeholder, emptyTitle, emptyText, approvals, suggestions = [], onChannel }: Props) {
  const { thread, send, stop } = useThread(kind, id)
  const voiceMode = useContext(VoiceMode)
  /** Voice mode is running in this very conversation. */
  const voice = id !== undefined && voiceMode.active?.kind === kind && voiceMode.active.id === id
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  /** More than two offers fold into one line until asked for. */
  const [offersOpen, setOffersOpen] = useState(false)

  // Stay at the bottom while new content arrives, unless the reader scrolled up.
  useLayoutEffect(() => {
    const element = scroller.current
    // While talking nobody is scrolling by hand, so the newest words always stay in view.
    if (element !== null && (pinned.current || voice)) element.scrollTop = element.scrollHeight
  }, [thread.items, thread.streaming, thread.running, approvals.length, suggestions.length, offersOpen, voice])

  useEffect(() => { pinned.current = true; setOffersOpen(false) }, [kind, id])

  const lastSteps = thread.items[thread.items.length - 1]
  const activeStep = lastSteps?.kind === 'steps' ? lastSteps.steps.find(s => s.status === 'running') : undefined
  const empty = thread.items.length === 0 && thread.status !== 'connecting'

  let previousDay: string | undefined

  return (
    <>
      <div
        className="scroll"
        ref={scroller}
        onScroll={event => {
          const el = event.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
        }}
      >
        <div className="thread">
          {empty && (
            <div className="empty">
              <h2>{emptyTitle}</h2>
              <p>{emptyText}</p>
            </div>
          )}

          {thread.items.map(item => {
            const day = 'time' in item ? dayKey(item.time) : previousDay
            const showDay = 'time' in item && day !== previousDay
            previousDay = day
            return (
              <Fragment key={item.key}>
                {showDay && <div className="day">{dayFormat.format('time' in item ? item.time : 0)}</div>}
                <Row item={item} />
              </Fragment>
            )
          })}

          {thread.streaming.length > 0 && (
            <div className="bubble assistant streaming"><Prose text={withoutVoiceTags(thread.streaming)} /></div>
          )}

          {approvals.map(approval => <ApprovalCard key={approval.id} approval={approval} />)}

          {/* Offers wait until the reply that explains them has landed. */}
          {!thread.running && suggestions.length > 2 && !offersOpen && (
            <button className="offers-fold" onClick={() => setOffersOpen(true)}>
              <Sparkles size={16} strokeWidth={1.9} />
              <span>{suggestions.length} offers from Duet</span>
              <ChevronRight size={15} />
            </button>
          )}
          {!thread.running && (suggestions.length <= 2 || offersOpen) && suggestions.map(suggestion => <SuggestionCard key={suggestion.id} compact suggestion={suggestion} onChannel={onChannel} />)}

          {thread.running && thread.streaming.length === 0 && approvals.length === 0 && (
            <div className="working" role="status">
              <Dots />
              <span>{activeStep?.label ?? (thread.thinking ? 'Thinking' : 'Working')}</span>
            </div>
          )}

          {thread.error !== undefined && <div className="notice" role="alert">{thread.error}</div>}
        </div>
      </div>

      <div className="dock">
        {voice && <div className="voice-slot" ref={voiceMode.setSlot} />}
        <Composer
          placeholder={placeholder}
          running={thread.running}
          disabled={id === undefined}
          onSend={send}
          onStop={stop}
          onVoice={() => { if (id !== undefined) voiceMode.toggle({ kind, id }) }}
          voiceOn={voice}
          voiceControls={voiceMode.setControls}
        />
      </div>
    </>
  )
}

function ApprovalCard({ approval }: { approval: Approval }) {
  const [busy, setBusy] = useState<'allow' | 'reject'>()
  const [error, setError] = useState<string>()

  async function decide(decision: 'allow' | 'reject') {
    haptic()
    setBusy(decision)
    setError(undefined)
    try {
      await api.decide(approval.id, decision)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setBusy(undefined)
    }
  }

  return (
    <div className="card approval" role="group" aria-label="Approval needed">
      <div className="approval-head"><ShieldQuestion size={18} strokeWidth={1.9} /><span>Needs your OK</span></div>
      <code className="approval-action">{approval.action}</code>
      {approval.reason !== undefined && <p className="approval-reason">{approval.reason}</p>}
      <div className="approval-buttons">
        <button className="button quiet" disabled={busy !== undefined} onClick={() => void decide('reject')}>
          {busy === 'reject' ? 'Declining…' : 'Decline'}
        </button>
        <button className="button" disabled={busy !== undefined} onClick={() => void decide('allow')}>
          {busy === 'allow' ? 'Approving…' : 'Approve once'}
        </button>
      </div>
      {error !== undefined && <p className="approval-error" role="alert">{error}</p>}
    </div>
  )
}

function Row({ item }: { item: Item }) {
  if (item.kind === 'steps') return <Steps steps={item.steps} />
  if (item.kind === 'user') {
    const { text, paths } = splitAttachments(item.text)
    return (
      <div className={`bubble user${item.pending ? ' pending' : ''}${item.failed ? ' failed' : ''}`}>
        {paths.length > 0 && (
          <span className="sent-files">
            {paths.map(path => (isImage(path)
              ? <a key={path} href={api.fileUrl(path)} target="_blank" rel="noreferrer"><img src={api.fileUrl(path)} alt={shortName(path)} loading="lazy" /></a>
              : <a key={path} className="sent-file" href={api.fileUrl(path, true)}><FileText size={16} strokeWidth={1.7} />{shortName(path)}</a>
            ))}
          </span>
        )}
        {text}
        {item.failed && <span className="bubble-note">Not sent</span>}
      </div>
    )
  }
  return <div className="bubble assistant"><Prose text={withoutVoiceTags(item.text)} /></div>
}

function Steps({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState(false)
  const running = steps.some(s => s.status === 'running')
  const failed = steps.filter(s => s.status === 'failed').length
  // The live step is shown in the "working" row; the group stays collapsed.
  const summary = running
    ? `Step ${steps.length}`
    : `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}${failed > 0 ? ` · ${failed} failed` : ''}`
  return (
    <div className="steps">
      <button className="steps-toggle" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <ChevronRight size={15} className="chevron" />
        <span>{summary}</span>
      </button>
      {open && (
        <ul>
          {steps.map(step => (
            <li key={step.callId} data-status={step.status}>
              {step.status === 'running' ? <Dots /> : step.status === 'failed' ? <X size={14} /> : <Check size={14} />}
              <span>{step.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
