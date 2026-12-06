import { SquarePen } from 'lucide-react'

export function Make() {
  return (
    <div className="scroll">
      <div className="page">
        <div className="page-head"><h1>Make</h1></div>
        <div className="empty">
          <SquarePen size={28} strokeWidth={1.6} />
          <h2>Nothing made yet</h2>
          <p>Finished files, such as briefs, sheets, decks and pages, will collect here. This tab is not wired up yet.</p>
        </div>
      </div>
    </div>
  )
}
