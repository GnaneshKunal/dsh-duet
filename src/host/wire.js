/**
 * Reduce dsh `session/follow` frames to what the Duet page renders.
 *
 * A raw turn carries the system prompt, every tool schema and full tool
 * output; none of that belongs on a phone. This keeps messages, a one-line
 * label per tool step, turn boundaries and live text deltas.
 */

const MAX_LABEL = 140

/** First line of a note the plugin sends into a channel on the person's behalf; never shown as a message. */
export const TASK_UPDATE = '[Duet task update]'

/** First line of the brief a suggested channel starts from; the page shows the agent's answer, not the brief. */
export const CHANNEL_BRIEF = '[Duet channel brief]'

// A channel's standing rules ride in front of the person's next message,
// between these two lines. The agent reads them; the page cuts them out.
export const RULES_START = '[Duet channel rules]'
export const RULES_END = '[End of channel rules]'

/** The person's own words, without a rules block the plugin put in front. */
export function stripRules(text) {
  if (!text.startsWith(RULES_START)) return text
  const end = text.indexOf(RULES_END)
  return end === -1 ? text : text.slice(end + RULES_END.length).trimStart()
}

function parseArgs(raw) {
  if (raw !== null && typeof raw === 'object') return raw
  if (typeof raw !== 'string') return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export const clip = (text, max = MAX_LABEL) => {
  const line = String(text).split('\n').find(l => l.trim().length > 0)?.trim() ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** A short human label for one tool call. */
export function toolLabel(name, rawArgs) {
  const args = parseArgs(rawArgs)
  const pick = (...keys) => keys.map(k => args[k]).find(v => typeof v === 'string' && v.length > 0)
  switch (name) {
    case 'bash':
    case 'shell':
      return clip(pick('command', 'cmd') ?? name)
    case 'start_task':
      return `Start task: ${pick('title') ?? ''}`.trim()
    case 'create_channel':
      return `Create channel: #${pick('name') ?? ''}`
    case 'suggest':
      return `Suggest: ${pick('title') ?? ''}`.trim()
    case 'track_item':
      return `Track: ${pick('title') ?? ''}`.trim()
    case 'list_tracked':
      return 'Check what is being tracked'
    case 'update_tracked':
      return args.done === true ? 'Mark a tracked item done' : 'Update a tracked item'
    case 'skill':
      return `Skill: ${pick('name') ?? ''}`.trim()
    default: {
      const subject = pick('path', 'file_path', 'file', 'url', 'query', 'pattern', 'title', 'name', 'prompt')
      return subject === undefined ? name : `${name}: ${clip(subject, MAX_LABEL - name.length - 2)}`
    }
  }
}

export const textOf = content => (Array.isArray(content) ? content : [])
  .filter(part => part?.type === 'text' && typeof part.text === 'string')
  .map(part => part.text)
  .join('\n\n')

/** Compact one durable event, or return undefined to drop it. */
function compactEvent(event) {
  const { type, seq, time, data } = event
  const base = { type, seq, time }
  switch (type) {
    case 'user/message': {
      // Only what the person typed; injected context shares this event type.
      if (data?.source?.kind !== 'user') return undefined
      const text = stripRules(textOf(data.content))
      if (text.length === 0 || text.startsWith(TASK_UPDATE) || text.startsWith(CHANNEL_BRIEF)) return undefined
      return { ...base, id: data.id, rpcId: data.source.rpcId, text }
    }
    case 'assistant/message': {
      const text = textOf(data?.message?.content)
      // A step that only called tools often carries nothing but blank lines.
      if (text.trim().length === 0) return undefined
      return { ...base, turn: data.turn, step: data.step, text }
    }
    case 'tool/call':
      return { ...base, turn: data.turn, callId: data.callId, name: data.name, label: toolLabel(data.name, data.arguments) }
    case 'tool/result':
      return { ...base, turn: data.turn, callId: data.message?.toolCallId, failed: data.message?.isError === true }
    case 'turn/start':
      return { ...base, turn: data.turn }
    case 'turn/end':
      return { ...base, turn: data.turn, reason: data.reason?.kind ?? 'completed' }
    default:
      return undefined
  }
}

/** Compact one follow frame, or return undefined to drop it. */
export function compactFrame(frame) {
  if (frame === null || typeof frame !== 'object') return undefined
  switch (frame.type) {
    case 'snapshot': {
      const active = frame.assistantStream?.activeAttempt
      return {
        type: 'snapshot',
        sessionId: frame.header?.id,
        cursor: frame.cursor,
        hasMore: frame.hasMore === true,
        title: frame.projections?.values?.title,
        events: (frame.records ?? []).map(r => (r?.type === 'event' ? compactEvent(r.event) : undefined)).filter(Boolean),
        // Text already streamed by an attempt that is still running.
        live: active === undefined ? undefined : { attemptId: active.attemptId, text: streamedText(active.stream) },
      }
    }
    case 'event': {
      const event = compactEvent(frame.event)
      return event === undefined ? undefined : { type: 'event', event }
    }
    case 'assistant-stream': {
      const f = frame.frame
      if (f.type === 'start') return { type: 'stream', op: 'start', attemptId: f.attemptId }
      if (f.type === 'end') return { type: 'stream', op: 'end', attemptId: f.attemptId, committed: f.outcome?.kind === 'committed' }
      const chunk = f.chunk
      if (chunk?.type === 'text-delta') return { type: 'stream', op: 'text', attemptId: f.attemptId, text: chunk.text }
      if (chunk?.type === 'block-start' && chunk.blockType === 'reasoning') return { type: 'stream', op: 'thinking', attemptId: f.attemptId }
      return undefined
    }
    default:
      return undefined
  }
}

function streamedText(stream) {
  if (!Array.isArray(stream)) return ''
  return stream
    .filter(chunk => chunk?.type === 'text-delta' && typeof chunk.text === 'string')
    .map(chunk => chunk.text)
    .join('')
}
