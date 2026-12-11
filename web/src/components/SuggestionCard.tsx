import { useEffect, useState } from 'react'
import { CalendarClock, CircleCheck, Hash, ListPlus, Sparkles, X } from 'lucide-react'
import { api, type Suggestion } from '../api'
import { haptic } from '../native'
import { daysLabel } from '../timing'

const dueFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

/**
 * Something the agent offers. Nothing happens until the person accepts; an
 * offer that acts in their name takes a second tap, so it is never an accident.
 * Later sets it aside in Tasks; the cross turns it down for good.
 */
const HEAD = { do: 'Duet can do this', track: 'Worth tracking?', channel: 'Give this its own channel?', routine: 'Make this a routine?', close: 'Looks finished. Close it?' }
const ACCEPT = { do: 'Do it', track: 'Track it', channel: 'Create channel', routine: 'Add routine', close: 'Close it' }
const ICON = { do: Sparkles, track: ListPlus, channel: Hash, routine: CalendarClock, close: CircleCheck }

export function SuggestionCard({ suggestion, where, onChannel, compact = false }: {
  suggestion: Suggestion
  where?: string
  /** One row instead of a card: in a conversation, and for what was set aside. */
  compact?: boolean
  /** Called with the new channel once a channel offer is accepted. */
  onChannel?: (id: string) => void
}) {
  const [busy, setBusy] = useState<'accept' | 'dismiss' | 'later'>()
  const [armed, setArmed] = useState(false)
  const [error, setError] = useState<string>()
  /** A routine's time as the person set it on the card; the agent's until they change it. */
  const [time, setTime] = useState(suggestion.time ?? '')
  // The agent may move the time in place when asked in chat.
  useEffect(() => { if (suggestion.time !== undefined) setTime(suggestion.time) }, [suggestion.time])

  // The confirm step does not wait forever: an old armed card is one stray tap from acting.
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), 6000)
    return () => clearTimeout(timer)
  }, [armed])

  async function decide(decision: 'accept' | 'dismiss' | 'later') {
    haptic()
    if (decision === 'accept' && suggestion.acts && !armed) return setArmed(true)
    setBusy(decision)
    setError(undefined)
    try {
      const result = await api.decideSuggestion(suggestion.id, decision, suggestion.kind === 'routine' && time.length > 0 ? time : undefined)
      if (result.channelId !== undefined) onChannel?.(result.channelId)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setBusy(undefined)
      setArmed(false)
    }
  }

  const doing = suggestion.kind === 'do'
  const tracking = suggestion.kind === 'track'
  const Icon = ICON[suggestion.kind]
  const due = suggestion.due === undefined ? undefined : new Date(suggestion.due.length > 10 ? suggestion.due : `${suggestion.due}T12:00`)
  const title = suggestion.kind === 'channel' ? `#${suggestion.name}` : suggestion.title
  const buttons = (
    <div className="approval-buttons">
      {suggestion.kind === 'close' ? (
        <button className="button quiet" disabled={busy !== undefined} onClick={() => void decide('dismiss')}>
          {busy === 'dismiss' ? 'Dismissing…' : 'Not yet'}
        </button>
      ) : (
        <>
          <button className="icon-button" disabled={busy !== undefined} title="Dismiss: Duet will not offer this again" aria-label={`Dismiss ${title}`} onClick={() => void decide('dismiss')}>
            <X size={17} />
          </button>
          {suggestion.later !== true && (
            <button
              className="button quiet"
              disabled={busy !== undefined}
              data-tip={suggestion.kind === 'routine' ? 'Keep it in Routines, under Ideas to add, to add another day' : 'Keep it in Tasks for later'}
              onClick={() => void decide('later')}
            >
              {busy === 'later' ? 'Saving…' : suggestion.kind === 'routine' ? 'Not now' : 'Later'}
            </button>
          )}
        </>
      )}
      <button className={`button${armed ? ' confirm' : ''}`} disabled={busy !== undefined} onClick={() => void decide('accept')}>
        {busy === 'accept' ? 'Working…' : armed ? 'Confirm' : ACCEPT[suggestion.kind]}
      </button>
    </div>
  )

  // A routine's days, and a time the person can change before adding it.
  const when = suggestion.kind === 'routine' && suggestion.time !== undefined ? (
    <span className="offer-when">
      {daysLabel(suggestion.days)} at{' '}
      <input
        className="starter-time"
        type="time"
        value={time}
        aria-label={`Time for ${title}`}
        data-tip="Pick another time here, or ask in the chat"
        onChange={event => setTime(event.target.value)}
      />
    </span>
  ) : undefined

  if (compact) {
    // What may be cut off at the end of the line is the reason, not the warning.
    const line = [doing && suggestion.acts ? 'Acts in your name' : undefined, suggestion.kind === 'routine' && when === undefined ? suggestion.when : undefined, suggestion.why]
      .filter(part => part !== undefined && part.length > 0).join(' · ')
    return (
      <div className="card offer" role="group" aria-label={HEAD[suggestion.kind]}>
        <span className="offer-icon" title={HEAD[suggestion.kind]}><Icon size={17} strokeWidth={1.9} /></span>
        <div className="offer-text">
          <p className="offer-title">{title}{where !== undefined && <span className="suggestion-where"> {where}</span>}</p>
          {armed
            ? <p className="offer-why acts">This acts in your name. Tap again to go ahead.</p>
            : line.length > 0 && <p className="offer-why" title={line}>{line}</p>}
          {!armed && when !== undefined && <p className="offer-why offer-time">{when}</p>}
        </div>
        {buttons}
        {error !== undefined && <p className="approval-error" role="alert">{error}</p>}
      </div>
    )
  }

  return (
    <div className="card approval suggestion" role="group" aria-label="Suggestion">
      <div className="approval-head">
        <Icon size={18} strokeWidth={1.9} />
        <span>{HEAD[suggestion.kind]}</span>
        {where !== undefined && <span className="suggestion-where">{where}</span>}
      </div>
      <p className="suggestion-title">{title}</p>
      {suggestion.kind === 'routine' && <p className="approval-reason">{when ?? suggestion.when}</p>}
      {suggestion.why.length > 0 && <p className="approval-reason">{suggestion.why}</p>}
      {suggestion.kind === 'channel' && suggestion.detail.length > 0 && <p className="approval-reason">Only for: {suggestion.detail}</p>}
      {tracking && (due !== undefined || suggestion.source.length > 0) && (
        <p className="approval-reason">
          {due !== undefined && <>Due {dueFormat.format(due)}{suggestion.due!.length > 10 && ` ${suggestion.due!.slice(11)}`}</>}
          {due !== undefined && suggestion.source.length > 0 && ' · '}
          {suggestion.source}
        </p>
      )}
      {doing && suggestion.acts && (
        <p className="suggestion-acts">{armed ? 'This acts in your name. Tap again to go ahead.' : 'Acts in your name, so it asks you to confirm.'}</p>
      )}
      {buttons}
      {error !== undefined && <p className="approval-error" role="alert">{error}</p>}
    </div>
  )
}
