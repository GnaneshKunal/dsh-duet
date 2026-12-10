import { useEffect, useState } from 'react'

const DELAY = 300

/** What a control says it does: its own explanation, else its native title or its label. */
function tipOf(element: HTMLElement) {
  const tip = element.dataset.tip || element.dataset.title
  if (tip !== undefined && tip.length > 0) return tip
  // An icon-only control or a small badge needs its label shown; one with words in it does not.
  const words = (element.textContent ?? '').trim()
  const label = element.getAttribute('aria-label')
  if (label === null || label.length === 0) return undefined
  return words.length <= 3 ? label : undefined
}

/**
 * One tooltip for the whole app. Hovering with a mouse over an icon button,
 * link or badge shows what it does, from `data-tip`, `title` or `aria-label`.
 * Native titles are taken over so the slow browser tooltip does not double it.
 */
export function Tooltip() {
  const [shown, setShown] = useState<{ text: string; x: number; y: number; below: boolean }>()

  useEffect(() => {
    let timer: number | undefined
    let current: HTMLElement | undefined
    const hide = () => { window.clearTimeout(timer); current = undefined; setShown(undefined) }

    const over = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      const element = (event.target as Element | null)?.closest<HTMLElement>('[data-tip], button, a, [role="img"], .channel-unread, .channel-busy, .needs, .side-count, .tab-count')
      if (element === null || element === undefined || element === current) return
      hide()
      // A native title would show its own slow tooltip on top; keep its text for ours.
      const title = element.getAttribute('title')
      if (title !== null) { element.dataset.title = title; element.removeAttribute('title') }
      const text = tipOf(element)
      if (text === undefined) return
      current = element
      timer = window.setTimeout(() => {
        if (current !== element || !element.isConnected) return
        const box = element.getBoundingClientRect()
        const below = box.top < 44
        setShown({ text, x: box.left + box.width / 2, y: below ? box.bottom + 6 : box.top - 6, below })
      }, DELAY)
    }
    const out = (event: PointerEvent) => {
      if (current !== undefined && !current.contains(event.relatedTarget as Node | null)) hide()
    }

    document.addEventListener('pointerover', over)
    document.addEventListener('pointerout', out)
    document.addEventListener('pointerdown', hide, true)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('blur', hide)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerout', out)
      document.removeEventListener('pointerdown', hide, true)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('blur', hide)
    }
  }, [])

  if (shown === undefined) return null
  // Kept inside the window: the box is centred on the control unless that would cut it off.
  const left = Math.min(Math.max(shown.x, 130), window.innerWidth - 130)
  return (
    <div className={`tooltip${shown.below ? ' below' : ''}`} role="tooltip" style={{ left, top: shown.y }}>
      {shown.text}
    </div>
  )
}
