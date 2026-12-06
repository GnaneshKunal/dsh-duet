/** Touch behaviour that makes the page feel like an app: gestures, the keyboard, a locked frame. */

import { useEffect, useRef } from 'react'

const BACKABLE = 'duet:backable'
const BACK = 'duet:back'

/**
 * Register a "go back" action for the screen that is showing. While one is
 * registered, a swipe in from the left edge goes back instead of opening the
 * channel list.
 */
export function useBack(onBack: () => void) {
  const handler = useRef(onBack)
  handler.current = onBack
  useEffect(() => {
    const claim = (event: Event) => event.preventDefault()
    const back = () => handler.current()
    window.addEventListener(BACKABLE, claim)
    window.addEventListener(BACK, back)
    return () => { window.removeEventListener(BACKABLE, claim); window.removeEventListener(BACK, back) }
  }, [])
}

/** True when some screen has registered a back action. */
export const canGoBack = () => !window.dispatchEvent(new CustomEvent(BACKABLE, { cancelable: true }))
export const goBack = () => { window.dispatchEvent(new CustomEvent(BACK)) }

/**
 * Keep the app inside the visible area when the on-screen keyboard opens.
 * iOS does not resize the page for the keyboard; it scrolls the whole page
 * up instead, which pushes the top bar off screen.
 */
export function watchKeyboard() {
  const viewport = window.visualViewport
  if (viewport == null) return
  const root = document.documentElement
  const update = () => {
    root.style.setProperty('--app-height', `${Math.round(viewport.height)}px`)
    // The tab bar gives its room to the conversation while typing.
    root.classList.toggle('keyboard', window.innerHeight - viewport.height > 140)
    if (window.scrollY !== 0 || viewport.offsetTop !== 0) window.scrollTo(0, 0)
  }
  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
  update()
}
