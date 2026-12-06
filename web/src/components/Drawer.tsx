import { useEffect, useRef, type ReactNode } from 'react'
import { canGoBack, goBack } from '../touch'

/** How far from the left edge a swipe may start, in CSS pixels. */
const EDGE = 30
const EASE = 'transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1)'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}

/**
 * The channel list on a phone. It follows the finger: swipe in from the left
 * edge to open, swipe left (or tap outside) to close. On a screen with a back
 * action, the same edge swipe goes back instead.
 */
export function Drawer({ open, onOpenChange, children }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const scrim = useRef<HTMLDivElement>(null)
  const state = useRef({ open, onOpenChange })
  state.current = { open, onOpenChange }

  /** Place the panel at `amount` (0 closed, 1 open), animated or under the finger. */
  function place(amount: number, animate: boolean) {
    if (root.current === null || panel.current === null || scrim.current === null) return
    panel.current.style.transition = animate ? EASE : 'none'
    scrim.current.style.transition = animate ? 'opacity 0.24s ease' : 'none'
    panel.current.style.transform = `translateX(${(amount - 1) * 100}%)`
    scrim.current.style.opacity = String(amount)
    root.current.dataset.shown = amount > 0 ? 'true' : 'false'
    root.current.inert = amount === 0
  }

  useEffect(() => { place(open ? 1 : 0, true) }, [open])

  useEffect(() => {
    let gesture: undefined | {
      mode: 'drawer' | 'back'
      startX: number; startY: number
      lastX: number; lastTime: number; speed: number
      dragging: boolean; from: number; amount: number
    }

    const start = (event: TouchEvent) => {
      gesture = undefined
      if (event.touches.length !== 1 || window.innerWidth >= 900) return
      const { clientX, clientY } = event.touches[0]
      const isOpen = state.current.open
      if (!isOpen && clientX > EDGE) return
      gesture = {
        mode: !isOpen && canGoBack() ? 'back' : 'drawer',
        startX: clientX, startY: clientY,
        lastX: clientX, lastTime: event.timeStamp, speed: 0,
        dragging: false, from: isOpen ? 1 : 0, amount: isOpen ? 1 : 0,
      }
    }

    const move = (event: TouchEvent) => {
      if (gesture === undefined) return
      const { clientX, clientY } = event.touches[0]
      const dx = clientX - gesture.startX
      const dy = clientY - gesture.startY
      if (!gesture.dragging) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
        // A mostly vertical move is a scroll, not ours.
        if (Math.abs(dy) > Math.abs(dx)) { gesture = undefined; return }
        gesture.dragging = true
      }
      event.preventDefault()
      const elapsed = Math.max(1, event.timeStamp - gesture.lastTime)
      gesture.speed = (clientX - gesture.lastX) / elapsed
      gesture.lastX = clientX
      gesture.lastTime = event.timeStamp
      if (gesture.mode === 'back') return
      const width = panel.current?.offsetWidth ?? 300
      gesture.amount = Math.min(1, Math.max(0, gesture.from + dx / width))
      place(gesture.amount, false)
    }

    const end = () => {
      const done = gesture
      gesture = undefined
      if (done === undefined || !done.dragging) return
      if (done.mode === 'back') {
        if (done.lastX - done.startX > 70 || done.speed > 0.5) goBack()
        return
      }
      // A quick flick decides by direction; a slow drag by where it stopped.
      const target = done.speed > 0.4 ? true : done.speed < -0.4 ? false : done.amount > 0.5
      place(target ? 1 : 0, true)
      if (target !== state.current.open) state.current.onOpenChange(target)
    }

    document.addEventListener('touchstart', start, { passive: true })
    document.addEventListener('touchmove', move, { passive: false })
    document.addEventListener('touchend', end)
    document.addEventListener('touchcancel', end)
    return () => {
      document.removeEventListener('touchstart', start)
      document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', end)
      document.removeEventListener('touchcancel', end)
    }
  }, [])

  return (
    <div className="drawer-root" ref={root} data-shown="false">
      <div className="drawer-scrim" ref={scrim} onClick={() => onOpenChange(false)} />
      <aside className="drawer" ref={panel}>{children}</aside>
    </div>
  )
}
