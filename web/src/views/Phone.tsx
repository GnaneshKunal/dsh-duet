import { useEffect, useState } from 'react'
import { Smartphone } from 'lucide-react'
import { renderSVG } from 'uqr'
import { api, type Remote } from '../api'

const STATE_TEXT: Record<Remote['state'], string> = {
  missing: 'Tailscale is not installed on this computer.',
  stopped: 'Tailscale is installed but not connected.',
  off: 'Off. Only this computer can open Duet.',
  on: 'On.',
}

/** Reach Duet from a phone over Tailscale: status, on/off, and a code to scan. */
export function Phone() {
  const [remote, setRemote] = useState<Remote>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [link, setLink] = useState<{ url: string; signInUrl?: string }>()

  useEffect(() => {
    let live = true
    api.remote().then(value => { if (live) setRemote(value) })
      .catch((failure: unknown) => { if (live) setError(failure instanceof Error ? failure.message : String(failure)) })
    return () => { live = false }
  }, [])

  async function toggle(on: boolean) {
    if (!on && remote?.public === true && !window.confirm('This address is open to the public internet through Tailscale Funnel. Turning it off closes it; the switch can only turn it back on for your own Tailscale devices. Continue?')) return
    setBusy(true)
    setError(undefined)
    setLink(undefined)
    try {
      setRemote(await api.setRemote(on))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  async function showCode() {
    setError(undefined)
    try {
      setLink(await api.remoteLink())
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  if (remote === undefined && error === undefined) return null
  const usable = remote?.state === 'on' || remote?.state === 'off'
  const code = link?.signInUrl ?? link?.url

  return (
    <section className="block">
      <h2>Phone access</h2>
      <div className="card phone">
        <div className="phone-head">
          <span className="machine-icon"><Smartphone size={24} strokeWidth={1.7} /></span>
          <div className="machine-text">
            <div className="machine-name">Tailscale</div>
            <div className="machine-sub">{remote === undefined ? 'Could not check.' : STATE_TEXT[remote.state]}</div>
          </div>
          {usable && (
            <button
              className="switch"
              role="switch"
              aria-checked={remote.state === 'on'}
              aria-label="Phone access"
              disabled={busy}
              onClick={() => void toggle(remote.state !== 'on')}
            ><span /></button>
          )}
        </div>

        {remote?.state === 'on' && remote.public === true && (
          <p className="notice">Open to the public internet through Tailscale Funnel, so the phone does not need Tailscale. Sign-in is still required.</p>
        )}
        {usable && remote.trusted === false && (
          <p className="notice">
            This dsh host was not started to answer at <b>{remote.name}</b>, so the phone would be refused.
            Restart it with <code>--trusted-host {remote.name}</code>.
          </p>
        )}

        {remote?.state === 'on' && remote.public !== true && (
          <p className="page-note phone-scope">Reachable only from your own Tailscale devices.</p>
        )}

        {remote?.state === 'on' && remote.trusted !== false && (
          <>
            <a className="phone-url" href={remote.url}>{remote.url}</a>
            {code === undefined ? (
              <button className="button quiet phone-show" onClick={() => void showCode()}>Show code to scan</button>
            ) : (
              <>
                <div className="qr" role="img" aria-label="Code to open Duet on a phone" dangerouslySetInnerHTML={{ __html: renderSVG(code, { border: 2, ecc: 'M' }) }} />
                <p className="page-note">
                  Scan with the phone's camera{remote.public === true ? '' : ' while Tailscale is on'}. {link?.signInUrl !== undefined && 'The code also signs the phone in, so treat it like a password. '}
                  <button className="link-button" onClick={() => setLink(undefined)}>Hide</button>
                </p>
              </>
            )}
          </>
        )}
        {error !== undefined && <p className="notice" role="alert">{error}</p>}
      </div>
    </section>
  )
}
