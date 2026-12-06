/** The app's own mark: two overlapping discs, one outlined and one filled. */
export function Mark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="29" cy="24" r="12" fill="var(--accent)" />
      <circle cx="19" cy="24" r="12" fill="none" stroke="var(--ink)" strokeWidth="3" />
    </svg>
  )
}

/** Three lines of decreasing length. */
export function MenuGlyph() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h16M4 12h13M4 17h8" />
    </svg>
  )
}

/** Three pulsing dots for "working". */
export function Dots() {
  return <span className="dots" aria-hidden="true"><i /><i /><i /></span>
}
