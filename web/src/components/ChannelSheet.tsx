import { useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { api, type Channel } from '../api'

const MAX_RULES = 4000

/** Name and standing rules of one channel. */
export function ChannelSheet({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  const [name, setName] = useState(channel.name)
  const [rules, setRules] = useState(channel.rules)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const changed = rules.trim() !== channel.rules || (!channel.main && name.trim() !== channel.name)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!changed || busy) return
    setBusy(true)
    setError(undefined)
    try {
      await api.updateChannel(channel.id, {
        ...(!channel.main && name.trim() !== channel.name ? { name: name.trim() } : {}),
        ...(rules.trim() !== channel.rules ? { rules: rules.trim() } : {}),
      })
      onClose()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setBusy(false)
    }
  }

  return (
    <div className="scrim sheet-scrim" onClick={onClose}>
      <form className="sheet" role="dialog" aria-label="Channel settings" onClick={event => event.stopPropagation()} onSubmit={save}>
        <div className="sheet-head">
          <h2>{channel.main ? 'Everything' : `#${channel.name}`}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={20} /></button>
        </div>

        {!channel.main && (
          <label className="field">
            <span>Name</span>
            <input value={name} maxLength={60} onChange={event => setName(event.target.value)} />
          </label>
        )}

        <label className="field">
          <span>Rules</span>
          <textarea
            value={rules}
            rows={7}
            maxLength={MAX_RULES}
            placeholder={channel.main
              ? 'How Duet should behave in the main thread. For example: keep replies under five lines.'
              : 'How Duet should behave in this channel. For example: answer as a strict code reviewer, or always reply in Hindi.'}
            onChange={event => setRules(event.target.value)}
          />
        </label>
        <p className="page-note">
          Rules apply only here, and to tasks started from here. Duet reads them with your next message.
          Memory and files are still shared with every channel.
        </p>

        {error !== undefined && <p className="notice" role="alert">{error}</p>}
        <div className="sheet-actions">
          <button type="button" className="button quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="button" disabled={!changed || busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </div>
  )
}
