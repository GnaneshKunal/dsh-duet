import { Laptop } from 'lucide-react'
import type { Machine } from '../api'

const PLATFORMS: Record<string, string> = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }

export function Computer({ machine }: { machine: Machine }) {
  return (
    <div className="scroll">
      <div className="page">
        <div className="page-head"><h1>Computer</h1></div>
        <div className="card machine">
          <span className="machine-icon"><Laptop size={26} strokeWidth={1.7} /></span>
          <div>
            <div className="machine-name">{machine.hostname}</div>
            <div className="machine-sub">{PLATFORMS[machine.platform] ?? machine.platform} · signed in as {machine.user}</div>
          </div>
          <span className="live">Connected</span>
        </div>
        <p className="page-note">Duet works on this machine through dsh. Running jobs and terminals will be listed here; that part is not built yet.</p>
      </div>
    </div>
  )
}
