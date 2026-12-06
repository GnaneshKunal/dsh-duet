/**
 * Attached files travel inside the message text, as one last line naming where
 * each file was saved. The agent reads that line; the page turns it into chips.
 */

export const ATTACHED = 'Attached files, saved in the workspace: '

export function withAttachments(text: string, paths: string[]) {
  if (paths.length === 0) return text
  return `${text}${text.length > 0 ? '\n\n' : ''}${ATTACHED}${paths.join(', ')}`
}

export function splitAttachments(message: string): { text: string; paths: string[] } {
  const at = message.lastIndexOf(ATTACHED)
  if (at === -1 || message.slice(at).includes('\n')) return { text: message, paths: [] }
  const paths = message.slice(at + ATTACHED.length).split(', ').filter(path => /^inbox\/[\w.\- ]+$/.test(path))
  return { text: message.slice(0, at).trimEnd(), paths }
}

export const isImage = (path: string) => /\.(png|jpe?g|gif|webp)$/i.test(path)

/** The name the person gave the file, without the prefix that keeps saved names unique. */
export const shortName = (path: string) => path.replace(/^inbox\//, '').replace(/^[a-z0-9]+-/, '')
