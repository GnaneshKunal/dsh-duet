import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** Rendered markdown. Links open in a new tab; raw HTML is not rendered. */
export function Prose({ text }: { text: string }) {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{ a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" /> }}
      >
        {text}
      </Markdown>
    </div>
  )
}
