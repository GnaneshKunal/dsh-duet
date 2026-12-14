import { haptic } from '../native'
import { Fragment, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CalendarClock, Check, ChevronRight, Hash, ListChecks, ShieldQuestion, Sparkles, X } from 'lucide-react'
import { FileText } from 'lucide-react'
import { api, type Approval, type Suggestion, type Task, type ThreadKind } from '../api'
import { SuggestionCard } from '../components/SuggestionCard'
import { isImage, shortName, splitAttachments } from '../attachments'
import { Composer } from '../components/Composer'
import { Dots } from '../components/Glyphs'
import { Prose, withoutVoiceTags } from '../components/Prose'
import { useThread, type Item, type Step } from '../thread'
import { VoiceMode } from '../voicemode'

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
const dayKey = (time: number) => new Date(time).toDateString()
const stampFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const fullFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
/** Messages closer than this to the next one from the same side share one time. */
const RUN_GAP = 5 * 60_000

/** Whether a message ends its run: the other side speaks next, a while passes, or nothing follows. */
function endsRun(items: Item[], index: number) {
  const item = items[index]
  if (item.kind === 'steps' || item.kind === 'routine' || ('pending' in item && item.pending === true)) return false
  const next = items.slice(index + 1).find(other => other.kind !== 'steps')
  return next === undefined || next.kind !== item.kind || ('time' in next && next.time - item.time > RUN_GAP)
}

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
  /** This conversation's tasks; the ones that changed something show as one row each. */
  tasks?: Task[]
  onOpenTask?: (id: string) => void
  /** Replies after this time were unread when the conversation was opened; Infinity when none were. */
  newSince?: number
  /** Text to start the message box with. */
  seed?: { key: number; text: string }
}

export function Chat({ kind, id, placeholder, emptyTitle, emptyText, approvals, suggestions = [], onChannel, tasks = [], onOpenTask, newSince = Infinity, seed }: Props) {
  const { thread, send, stop } = useThread(kind, id)
  const voiceMode = useContext(VoiceMode)
  /** Voice mode is running in this very conversation. */
  const voice = id !== undefined && voiceMode.active?.kind === kind && voiceMode.active.id === id
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const divider = useRef<HTMLDivElement>(null)
  /** The opening the view last jumped to the first unread reply for. */
  const jumped = useRef<string | undefined>(undefined)
  /** More than two offers fold into one line until asked for. */
  const [offersOpen, setOffersOpen] = useState(false)

  // Stay at the bottom while new content arrives, unless the reader scrolled up.
  useLayoutEffect(() => {
    const element = scroller.current
    if (element === null) return
    // Opening a conversation with unread replies starts at the first of them, once.
    const jump = `${kind}:${id}:${newSince}`
    if (divider.current !== null && jumped.current !== jump && !voice) {
      jumped.current = jump
      // Measured against the scroller itself: offsetTop counts from the thread, not from it.
      element.scrollTop += divider.current.getBoundingClientRect().top - element.getBoundingClientRect().top - 12
      pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
      return
    }
    // While talking nobody is scrolling by hand, so the newest words always stay in view.
    if (pinned.current || voice) element.scrollTop = element.scrollHeight
  }, [thread.items, thread.streaming, thread.running, approvals.length, suggestions.length, offersOpen, voice, newSince])

  useEffect(() => { pinned.current = true; setOffersOpen(false) }, [kind, id])

  const lastSteps = thread.items[thread.items.length - 1]
  const activeStep = lastSteps?.kind === 'steps' ? lastSteps.steps.find(s => s.status === 'running') : undefined
  const empty = thread.items.length === 0 && thread.status !== 'connecting'

  // One row per task that changed something, at the time of its latest change,
  // so it moves down the conversation as the task keeps working.
  const changed = tasks
    .filter(t => t.changes.length > 0 && t.changedAt !== undefined)
    .sort((a, b) => (a.changedAt ?? 0) - (b.changedAt ?? 0))
  let nextChange = 0
  const changesUntil = (time: number) => {
    const due: Task[] = []
    while (nextChange < changed.length && (changed[nextChange].changedAt ?? 0) <= time) due.push(changed[nextChange++])
    return due.map(task => <TaskChange key={`change-${task.id}`} task={task} onOpen={onOpenTask} />)
  }

  // "N new messages" sits above the first reply that was unread on opening,
  // until the person answers here: by then they have read it.
  const firstNew = thread.items.findIndex(item => item.kind === 'assistant' && item.time > newSince)
  // Only a message after the first new reply is an answer to it; the question that prompted it is not.
  const answered = firstNew !== -1 && thread.items.slice(firstNew + 1).some(item => item.kind === 'user')
  const newCount = firstNew === -1 || answered ? 0 : thread.items.filter(item => item.kind === 'assistant' && item.time > newSince).length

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

          {thread.items.map((item, index) => {
            const day = 'time' in item ? dayKey(item.time) : previousDay
            const showDay = 'time' in item && day !== previousDay
            previousDay = day
            return (
              <Fragment key={item.key}>
                {'time' in item && changesUntil(item.time)}
                {showDay && <div className="day">{dayFormat.format('time' in item ? item.time : 0)}</div>}
                {index === firstNew && newCount > 0 && (
                  <div className="new-divider" ref={divider} role="separator">
                    <span>{newCount} new {newCount === 1 ? 'message' : 'messages'}</span>
                  </div>
                )}
                <Row item={item} />
                {'time' in item && endsRun(thread.items, index) && !(index === thread.items.length - 1 && item.kind === 'assistant' && thread.running) && (
                  <time className={`stamp ${item.kind}`} dateTime={new Date(item.time).toISOString()} data-tip={fullFormat.format(item.time)}>
                    {stampFormat.format(item.time)}
                  </time>
                )}
              </Fragment>
            )
          })}
          {changesUntil(Infinity)}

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
          seed={seed}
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

const ago = (time: number) => {
  const minutes = Math.round((Date.now() - time) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  return hours < 24 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`
}

/** A task from this conversation changed something elsewhere: what, and a way in. */
function TaskChange({ task, onOpen }: { task: Task; onOpen?: (id: string) => void }) {
  const shown = [...task.changes].reverse()
  const what = shown.slice(0, 2).join(' · ') + (shown.length > 2 ? ` · +${shown.length - 2}` : '')
  return (
    <button className="task-change" onClick={() => onOpen?.(task.id)} disabled={onOpen === undefined} data-tip={`A task from here changed things elsewhere: ${shown.join(', ')}. Open the task`}>
      <ListChecks size={15} strokeWidth={1.9} />
      <span className="task-change-title">{task.title}</span>
      <span className="task-change-what">{what}</span>
      <span className="task-change-time">{ago(task.changedAt ?? task.updatedAt)}</span>
      <ChevronRight size={14} />
    </button>
  )
}

function Row({ item }: { item: Item }) {
  if (item.kind === 'steps') return <Steps steps={item.steps} />
  if (item.kind === 'routine') return <RoutineRun item={item} />
  if (item.kind === 'user' && item.from !== undefined) {
    return (
      <div className="handoff" data-tip={`${item.from} asked this channel for this; the reply below is this channel's answer`}>
        <span className="handoff-from"><Hash size={12} strokeWidth={2.4} />From {item.from.replace(/^#/, '')}</span>
        <Prose text={item.text} />
      </div>
    )
  }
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

/** Where a routine's reply starts: which routine ran, when it runs, and a way to run it again. */
function RoutineRun({ item }: { item: Extract<Item, { kind: 'routine' }> }) {
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'failed'>('idle')
  async function again() {
    if (item.routineId === undefined) return
    setState('busy')
    try {
      await api.routineAction(item.routineId, 'run')
      setState('sent')
    } catch {
      setState('failed')
    }
  }
  return (
    <div className={`routine-run${item.failed !== undefined ? ' failed' : ''}`} role="note">
      <span className="routine-run-icon"><CalendarClock size={16} strokeWidth={2} /></span>
      <span className="routine-run-text">
        <b>{item.title}</b>
        <span>
          Routine · ran {stampFormat.format(item.time)}
          {new Date(item.time).toDateString() !== new Date().toDateString() && ` ${new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(item.time)}`}
          {item.when !== undefined && <> · {item.when}</>}
        </span>
        {item.failed !== undefined && <span className="routine-run-failed">Didn't finish. {item.failed}</span>}
      </span>
      {item.routineId !== undefined && (
        <button className="mini quiet" disabled={state === 'busy' || state === 'sent'} onClick={() => void again()} data-tip="Run this routine again now; the answer comes here">
          {state === 'sent' ? 'Running' : state === 'failed' ? 'Try again' : 'Run again'}
        </button>
      )}
    </div>
  )
}

/** "Slack · Search public: axis" → source "Slack", action "Search public: axis". */
function splitLabel(label: string) {
  const at = label.indexOf(' · ')
  return at === -1 ? { source: undefined, action: label } : { source: label.slice(0, at), action: label.slice(at + 3) }
}

const SCRIPT = 'Code · Run a script'

function Steps({ steps: all }: { steps: Step[] }) {
  const [open, setOpen] = useState(false)
  // A script's own calls say what it did; the script step itself then says nothing more.
  const steps = all.some(s => s.callId.startsWith('ptc:')) ? all.filter(s => s.label !== SCRIPT || s.status === 'running') : all
  const running = steps.some(s => s.status === 'running')
  const failed = steps.filter(s => s.status === 'failed').length
  // Where the work went, in the order first used: "Slack, Calendar, Files".
  const sources = [...new Set(steps.map(s => splitLabel(s.label).source).filter((s): s is string => s !== undefined))]
  const shownSources = sources.slice(0, 3).join(', ') + (sources.length > 3 ? ` +${sources.length - 3}` : '')
  const count = `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`
  return (
    <div className={`steps${open ? ' open' : ''}`}>
      <button className="steps-toggle" aria-expanded={open} onClick={() => setOpen(v => !v)} data-tip={open ? 'Hide the steps' : 'What Duet did to get this answer'}>
        <span className="steps-icon">{running ? <Dots /> : failed > 0 ? <X size={12} strokeWidth={2.6} /> : <Check size={12} strokeWidth={2.6} />}</span>
        <span className="steps-sources">{running ? `Working · step ${steps.length}` : shownSources.length > 0 ? shownSources : count}</span>
        {!running && shownSources.length > 0 && <span className="steps-count">{count}{failed > 0 ? ` · ${failed} failed` : ''}</span>}
        <ChevronRight size={14} className="chevron" />
      </button>
      {open && (
        <ol className="steps-list">
          {steps.map(step => {
            const { source, action } = splitLabel(step.label)
            return (
              <li key={step.callId} data-status={step.status}>
                <span className="step-dot">{step.status === 'running' ? <Dots /> : step.status === 'failed' ? <X size={11} strokeWidth={3} /> : <Check size={11} strokeWidth={3} />}</span>
                <span className="step-text">
                  {source !== undefined && <span className="step-source">{source}</span>}
                  <span className={`step-action${source === 'Terminal' ? ' code' : ''}`}>{action}</span>
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
