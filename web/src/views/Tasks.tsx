import { useState } from 'react'
import { ListChecks, Search } from 'lucide-react'

export function Tasks() {
  const [scope, setScope] = useState<'today' | 'all'>('today')
  return (
    <div className="scroll">
      <div className="page">
        <div className="page-head">
          <div className="scopes" role="tablist">
            <button role="tab" aria-selected={scope === 'today'} onClick={() => setScope('today')}>Today</button>
            <button role="tab" aria-selected={scope === 'all'} onClick={() => setScope('all')}>All</button>
          </div>
          <button className="icon-button" disabled aria-label="Search tasks"><Search size={22} strokeWidth={1.8} /></button>
        </div>
        <div className="empty">
          <ListChecks size={28} strokeWidth={1.6} />
          <h2>No tasks yet</h2>
          <p>Work you hand off will show here with its status: working, needs you, or ready for review. Tasks are the next part to be built.</p>
        </div>
      </div>
    </div>
  )
}
