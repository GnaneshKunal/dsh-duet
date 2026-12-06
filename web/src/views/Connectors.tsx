import { useCallback, useEffect, useState } from 'react'
import { Plug, RotateCw } from 'lucide-react'
import { api, type Connector } from '../api'

const STATE: Record<string, { text: string; tone: 'done' | 'working' | 'needs' | 'review' }> = {
  connected: { text: 'Connected', tone: 'review' },
  connecting: { text: 'Connecting', tone: 'working' },
  reconnecting: { text: 'Reconnecting', tone: 'working' },
  'waiting-credentials': { text: 'Needs a credential', tone: 'needs' },
  'waiting-authorization': { text: 'Needs sign-in', tone: 'needs' },
  disabled: { text: 'Turned off', tone: 'done' },
  closed: { text: 'Stopped', tone: 'done' },
  failed: { text: 'Not working', tone: 'needs' },
}

/** The outside services dsh can reach (its MCP servers), with their live state. */
export function Connectors({ rev }: { rev: number }) {
  const [data, setData] = useState<{ available: boolean; connectors: Connector[] }>()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()

  const load = useCallback(() => api.connectors().then(setData).catch(() => {}), [])
  useEffect(() => { void load() }, [load, rev])

  async function restart(name: string) {
    setBusy(name)
    setError(undefined)
    try {
      await api.restartConnector(name)
      await load()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(undefined)
    }
  }

  if (data === undefined) return null

  return (
    <section className="block">
      <h2>Connectors</h2>
      {data.connectors.length === 0 ? (
        <p className="page-note">
          {data.available ? 'No connectors are set up. ' : 'This dsh host has no connector support loaded. '}
          Add services such as mail, calendar or Slack in the <a href="/">dsh app</a> settings; Duet can use them from every channel.
        </p>
      ) : (
        <>
          <ul className="jobs">
            {data.connectors.map(connector => {
              const state = STATE[connector.state] ?? { text: connector.state, tone: 'done' as const }
              return (
                <li key={connector.name} className="connector">
                  <span className="machine-icon small"><Plug size={18} strokeWidth={1.7} /></span>
                  <span className="job-text">
                    <span className="connector-name">{connector.name}</span>
                    <span className="task-sub">
                      <b data-status={state.tone}>{state.text}</b>
                      {connector.tools !== undefined && connector.tools > 0 && <> · {connector.tools} tools</>}
                      {connector.error !== undefined && <> · {connector.error}</>}
                    </span>
                  </span>
                  {connector.state !== 'disabled' && (
                    <button className="icon-button" disabled={busy === connector.name} aria-label={`Reconnect ${connector.name}`} title="Reconnect" onClick={() => void restart(connector.name)}>
                      <RotateCw size={16} />
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          <p className="page-note">Add, remove or sign in to connectors in the <a href="/">dsh app</a> settings.</p>
        </>
      )}
      {error !== undefined && <p className="notice" role="alert">{error}</p>}
    </section>
  )
}
