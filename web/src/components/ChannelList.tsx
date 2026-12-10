import { useState, type FormEvent, type ReactNode } from 'react'
import { Hash, PanelLeftClose, Plus, Trash2 } from 'lucide-react'
import type { Channel } from '../api'
import { Dots, Mark } from './Glyphs'

interface Props {
  channels: Channel[]
  activeId?: string
  /** Channels with something waiting on the person. */
  waiting: Set<string | undefined>
  /** Channels with a reply the person has not seen. */
  /** Channel id → replies not read yet. */
  unread: Map<string, number>
  onOpen: (id: string) => void
  onCreate: (name: string) => Promise<void>
  onRemove: (channel: Channel) => Promise<void>
  /** Shown under the name: the section buttons in the desktop sidebar. */
  sections?: ReactNode
  /** The desktop sidebar can be folded away; the phone drawer cannot. */
  onCollapse?: () => void
}

export function ChannelList({ channels, activeId, waiting, unread, onOpen, onCreate, onRemove, sections, onCollapse }: Props) {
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
      <div className="channels-brand">
        <Mark size={26} /><span>Duet</span>
        {onCollapse !== undefined && (
          <button className="icon-button small sidebar-fold" aria-label="Hide the sidebar" data-tip="Hide the sidebar; the button at the top left brings it back" onClick={onCollapse}>
            <PanelLeftClose size={16} />
          </button>
        )}
      </div>
      {sections}

      {main !== undefined && (
        <button className="channel" aria-current={activeId === main.id ? 'page' : undefined} onClick={() => onOpen(main.id)}>
          <span className="channel-icon"><Mark size={18} /></span>
          <span className="channel-name">{main.name}</span>
          <Status channel={main} waiting={waiting} unread={unread} />
        </button>
      )}

      <div className="channels-heading">
        <span>Channels</span>
        <button className="icon-button" aria-label="New channel" data-tip="Make a new channel" onClick={() => setAdding(true)}><Plus size={18} /></button>
      </div>

      {rest.map(channel => (
        <div className="channel-row" key={channel.id}>
          <button className="channel" aria-current={activeId === channel.id ? 'page' : undefined} onClick={() => onOpen(channel.id)}>
            <span className="channel-icon"><Hash size={17} strokeWidth={1.8} /></span>
            <span className="channel-name">{channel.name}</span>
            <Status channel={channel} waiting={waiting} unread={unread} />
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

/** What is going on in a channel: waiting on the person, working, or a new reply. */
function Status({ channel, waiting, unread }: { channel: Channel; waiting: Set<string | undefined>; unread: Map<string, number> }) {
  if (waiting.has(channel.id)) return <span className="needs" data-tip="Something here is waiting for your approval">Needs you</span>
  if (channel.running) return <span className="channel-busy" aria-label="Working" data-tip="Working on a reply"><Dots /></span>
  const count = unread.get(channel.id) ?? 0
  if (count > 0) return <span className="channel-unread" aria-label={`${count} new ${count === 1 ? 'reply' : 'replies'}`} data-tip={`${count} new ${count === 1 ? 'reply' : 'replies'} since you last read this channel`}>{count > 99 ? '99+' : count}</span>
  return null
}
