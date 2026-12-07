import { createContext, useContext } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api } from '../api'

/** Opens a workspace file inside the app; set by the app shell. */
export const FileLinks = createContext<((path: string) => void) | undefined>(undefined)

/**
 * The workspace path a link points at, when it is not a web address. The agent
 * links its files as `made/report.md`, which the browser would otherwise
 * resolve against the page and miss.
 */
export function workspacePath(href: string | undefined) {
  if (href === undefined || href.length === 0) return undefined
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#|\/)/i.test(href)) return undefined
  let path = href.split(/[?#]/)[0].replace(/^(\.\/)+/, '')
  try { path = decodeURIComponent(path) } catch { /* keep it as written */ }
  return path.length === 0 || path.split('/').includes('..') ? undefined : path
}

/** Delivery tags a voice-mode reply carries for the voice ([laughing] and so on); the speaker keeps the same list. */
const VOICE_TAG = /[ \t]?\[(?:laughing|giggles|sighing|gasp|clears throat|excited|curious|empathetic|whispers|tired|sarcastic|mischievously|serious)\]/gi

/** The text without voice tags, leaving code blocks alone. */
export function withoutVoiceTags(text: string) {
  return text.split(/(```[\s\S]*?(?:```|$))/).map((part, index) => (index % 2 === 1 ? part : part.replace(VOICE_TAG, ''))).join('')
}

/** Rendered markdown. Web links open in a new tab; file links open in the app; raw HTML is not rendered. */
export function Prose({ text }: { text: string }) {
  const openFile = useContext(FileLinks)
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _node, href, ...props }) => {
            const path = workspacePath(href)
            if (path === undefined) return <a {...props} href={href} target="_blank" rel="noreferrer noopener" />
            return (
              <a
                {...props}
                href={api.fileUrl(path)}
                target="_blank"
                rel="noreferrer noopener"
                onClick={event => {
                  if (openFile === undefined) return
                  event.preventDefault()
                  openFile(path)
                }}
              />
            )
          },
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}
