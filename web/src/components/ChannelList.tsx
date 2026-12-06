import { useState, type FormEvent } from 'react'
import { Hash, Plus, Trash2 } from 'lucide-react'
import type { Channel } from '../api'
import { Mark } from './Glyphs'

interface Props {
  channels: Channel[]
  activeId?: string
  /** Channels with something waiting on the person. */
  waiting: Set<string | undefined>
  onOpen: (id: string) => void
  onCreate: (name: string) => Promise<void>
  onRemove: (channel: Channel) => Promise<void>
}

export function ChannelList({ channels, activeId, waiting, onOpen, onCreate, onRemove }: Props) {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const main = channels.find(c => c.main)
  const rest = channels.filter(c => !c.main)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const trimmed = name.trim().replace(/^#+/, '')
    if (trimmed.length === 0 || busy) return
    setBusy(true)
    setError(undefined)
    try {
      await onCreate(trimmed)
      setName('')
      setAdding(false)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  async function remove(channel: Channel) {
    if (!window.confirm(`Remove #${channel.name}? Its conversation stays available in the dsh app.`)) return
    try {
      await onRemove(channel)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  return (
    <div className="channels">
      <div className="channels-brand"><Mark size={26} /><span>Duet</span></div>

      {main !== undefined && (
        <button className="channel" aria-current={activeId === main.id ? 'page' : undefined} onClick={() => onOpen(main.id)}>
          <span className="channel-icon"><Mark size={18} /></span>
          <span className="channel-name">{main.name}</span>
          {waiting.has(main.id) && <span className="needs">Needs you</span>}
        </button>
      )}

      <div className="channels-heading">
        <span>Channels</span>
        <button className="icon-button" aria-label="New channel" onClick={() => setAdding(true)}><Plus size={18} /></button>
      </div>

      {rest.map(channel => (
        <div className="channel-row" key={channel.id}>
          <button className="channel" aria-current={activeId === channel.id ? 'page' : undefined} onClick={() => onOpen(channel.id)}>
            <span className="channel-icon"><Hash size={17} strokeWidth={1.8} /></span>
            <span className="channel-name">{channel.name}</span>
            {waiting.has(channel.id) && <span className="needs">Needs you</span>}
          </button>
          <button className="icon-button channel-remove" aria-label={`Remove ${channel.name}`} onClick={() => void remove(channel)}>
            <Trash2 size={15} />
          </button>
        </div>
      ))}

      {rest.length === 0 && !adding && (
        <p className="channels-hint">A channel is a place to talk about one topic. They all share the same memory.</p>
      )}

      {adding ? (
        <form className="channel-form" onSubmit={submit}>
          <Hash size={17} strokeWidth={1.8} />
          <input
            autoFocus
            value={name}
            maxLength={60}
            placeholder="channel name"
            aria-label="Channel name"
            disabled={busy}
            onChange={event => setName(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape') { setAdding(false); setName('') } }}
          />
          <button className="mini" type="submit" disabled={busy || name.trim().length === 0}>{busy ? 'Adding…' : 'Add'}</button>
        </form>
      ) : (
        <button className="channel add" onClick={() => setAdding(true)}>
          <span className="channel-icon"><Plus size={17} /></span>
          <span className="channel-name">New channel</span>
        </button>
      )}

      {error !== undefined && <p className="channels-error" role="alert">{error}</p>}
    </div>
  )
}
