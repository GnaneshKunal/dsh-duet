import { useEffect, useState } from 'react'
import { CalendarClock, CircleCheck, Hash, ListPlus, Sparkles } from 'lucide-react'
import { api, type Suggestion } from '../api'
import { haptic } from '../native'

const dueFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

/**
 * Something the agent offers. Nothing happens until the person accepts; an
 * offer that acts in their name takes a second tap, so it is never an accident.
 */
const HEAD = { do: 'Duet can do this', track: 'Worth tracking?', channel: 'Give this its own channel?', routine: 'Make this a routine?', close: 'Looks finished. Close it?' }
const ACCEPT = { do: 'Do it', track: 'Track it', channel: 'Create channel', routine: 'Add routine', close: 'Close it' }
const ICON = { do: Sparkles, track: ListPlus, channel: Hash, routine: CalendarClock, close: CircleCheck }

export function SuggestionCard({ suggestion, where, onChannel }: {
  suggestion: Suggestion
  where?: string
  /** Called with the new channel once a channel offer is accepted. */
  onChannel?: (id: string) => void
}) {
  const [busy, setBusy] = useState<'accept' | 'dismiss'>()
  const [armed, setArmed] = useState(false)
  const [error, setError] = useState<string>()

  // The confirm step does not wait forever: an old armed card is one stray tap from acting.
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), 6000)
    return () => clearTimeout(timer)
  }, [armed])

  async function decide(decision: 'accept' | 'dismiss') {
    haptic()
    if (decision === 'accept' && suggestion.acts && !armed) return setArmed(true)
    setBusy(decision)
    setError(undefined)
    try {
      const result = await api.decideSuggestion(suggestion.id, decision)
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
  return (
    <div className="card approval suggestion" role="group" aria-label="Suggestion">
      <div className="approval-head">
        <Icon size={18} strokeWidth={1.9} />
        <span>{HEAD[suggestion.kind]}</span>
        {where !== undefined && <span className="suggestion-where">{where}</span>}
      </div>
      <p className="suggestion-title">{suggestion.kind === 'channel' ? `#${suggestion.name}` : suggestion.title}</p>
      {suggestion.kind === 'routine' && <p className="approval-reason">{suggestion.when}</p>}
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
      <div className="approval-buttons">
        <button className="button quiet" disabled={busy !== undefined} onClick={() => void decide('dismiss')}>
          {busy === 'dismiss' ? 'Dismissing…' : suggestion.kind === 'close' ? 'Not yet' : 'Not now'}
        </button>
        <button className={`button${armed ? ' confirm' : ''}`} disabled={busy !== undefined} onClick={() => void decide('accept')}>
          {busy === 'accept' ? 'Working…' : armed ? 'Confirm' : ACCEPT[suggestion.kind]}
        </button>
      </div>
      {error !== undefined && <p className="approval-error" role="alert">{error}</p>}
    </div>
  )
}
