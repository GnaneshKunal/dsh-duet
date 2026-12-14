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

/** First line of a message one channel's agent sent into another: "[Duet message from #b2b]". */
export const HANDOFF = '[Duet message from '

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
/** Where a step happened, shown in front of it: "Slack · Search public: axis". */
const SOURCE_NAMES = {
  slack: 'Slack', atlassian: 'Jira', gitlab: 'GitLab', github: 'GitHub', gmail: 'Gmail', google_calendar: 'Calendar',
  google_drive: 'Drive', google_docs: 'Docs', google_sheets: 'Sheets', google_slides: 'Slides',
  'claude-in-chrome': 'Browser', 'chrome-devtools': 'Browser', 'parallel-search': 'Web', articrafts: 'Articrafts',
}
const FILE_TOOLS = { read: 'Read', write: 'Write', edit: 'Edit', glob: 'Find files', grep: 'Search files', ls: 'List' }
const sentence = words => {
  const text = words.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}
const labelled = (source, action, subject) => clip(`${source} · ${action}${subject === undefined ? '' : `: ${subject}`}`)

export function toolLabel(name, rawArgs) {
  const args = parseArgs(rawArgs)
  const pick = (...keys) => keys.map(k => args[k]).find(v => typeof v === 'string' && v.length > 0)
  const subject = () => pick('path', 'file_path', 'file', 'url', 'query', 'pattern', 'title', 'name', 'prompt', 'text')
  switch (name) {
    case 'bash':
    case 'shell':
      return labelled('Terminal', pick('command', 'cmd') ?? 'Run a command')
    case 'run_code':
      return labelled('Code', 'Run a script')
    case 'start_task':
      return labelled('Duet', 'Start task', pick('title'))
    case 'create_channel':
      return labelled('Duet', 'Create channel', `#${pick('name') ?? ''}`)
    case 'message_channel':
      return labelled('Duet', 'Message', `#${String(pick('channel') ?? '').replace(/^#/, '')}`)
    case 'suggest':
      return labelled('Duet', 'Suggest', pick('title'))
    case 'track_item':
      return labelled('Duet', 'Track', pick('title'))
    case 'list_tracked':
      return labelled('Duet', 'Check what is being tracked')
    case 'update_tracked':
      return labelled('Duet', args.done === true ? 'Mark a tracked item done' : 'Update a tracked item')
    case 'notify_user':
      return labelled('Duet', 'Notify', pick('message'))
    case 'set_schedule':
      return labelled('Duet', 'Update the Now bar')
    case 'skill':
      return labelled('Skill', pick('name') ?? 'Load')
    case 'web_search':
    case 'web_fetch':
      return labelled('Web', name === 'web_search' ? 'Search' : 'Read', subject())
    default: {
      if (FILE_TOOLS[name] !== undefined) {
        const path = pick('path', 'file_path', 'file')
        return labelled('Files', FILE_TOOLS[name], path === undefined ? pick('pattern') : baseName(path))
      }
      const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
      if (mcp !== null) {
        const server = mcp[1].replace(/^claude_ai_/, '')
        const key = server.toLowerCase().replace(/[\s-]+/g, '_')
        const source = SOURCE_NAMES[key] ?? SOURCE_NAMES[key.replace(/^google_(?=gmail$)/, '')] ?? SOURCE_NAMES[server.toLowerCase()] ?? sentence(server)
        // "slack_search_public" under Slack is "Search public".
        const tool = mcp[2].replace(new RegExp(`^${server.split(/[_-]/).pop()}_`, 'i'), '')
        return labelled(source, sentence(tool), subject())
      }
      return labelled(sentence(name), 'Run', subject())
    }
  }
}

const baseName = path => String(path).split('/').filter(Boolean).pop() ?? String(path)

/** MCP tool verbs that change something; anything else (read, search, list, get) does not. */
const WRITE_VERB = /(^|_)(send|post|reply|forward|create|update|edit|delete|remove|trash|transition|comment|merge|approve|respond|schedule|share|upload|publish|move|add|set|label|close|assign|accept|decline|write|execute(Write|Destructive))($|_|[A-Z])/i
const SERVICE = { slack: 'Slack', atlassian: 'Jira/Confluence', gitlab: 'GitLab', github: 'GitHub' }

/**
 * What a tool call changed outside the conversation, in a few words, or
 * undefined when it only read or looked. Used to tell a channel what its
 * tasks did, so it is deliberately conservative: a miss is quieter than a
 * false alarm.
 */
export function changeOf(name, rawArgs) {
  const args = parseArgs(rawArgs)
  const pick = (...keys) => keys.map(k => args[k]).find(v => typeof v === 'string' && v.length > 0)
  if (name === 'write' || name === 'edit') {
    const path = pick('path', 'file_path', 'file')
    return path === undefined ? undefined : `edited ${baseName(path)}`
  }
  if (name === 'bash' || name === 'shell') {
    const command = pick('command', 'cmd') ?? ''
    if (/\b(glab\s+mr\s+create|gh\s+pr\s+create)\b/.test(command)) return 'opened a merge request'
    if (/\b(glab\s+mr\s+merge|gh\s+pr\s+merge)\b/.test(command)) return 'merged a merge request'
    if (/\bgit\s+push\b/.test(command)) return 'pushed code'
    if (/\bgit\s+commit\b/.test(command)) return 'committed code'
    return undefined
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  if (mcp === null) return undefined
  const [, server, tool] = mcp
  // Driving a browser clicks and types all the time; that is not a change to report.
  if (/chrome|safari|browser|playwright|computer/i.test(server) || !WRITE_VERB.test(tool)) return undefined
  const issue = pick('issueIdOrKey', 'issueKey', 'key')
  switch (tool) {
    case 'slack_send_message': return 'posted in Slack'
    case 'slack_schedule_message': return 'scheduled a Slack message'
    case 'createJiraIssue': return 'created a Jira ticket'
    case 'transitionJiraIssue': return `moved ${issue ?? 'a Jira ticket'}`
    case 'editJiraIssue': return `edited ${issue ?? 'a Jira ticket'}`
    case 'addOrEditJiraIssueComment': return `commented on ${issue ?? 'a Jira ticket'}`
    case 'createConfluenceContent': return 'created a Confluence page'
    case 'updateConfluenceContent': return 'updated a Confluence page'
    case 'send_message': case 'reply': case 'forward': return 'sent an email'
    case 'create_draft': case 'update_draft': return 'drafted an email'
    case 'respond_to_event': return 'answered an invite'
    case 'create_event': case 'update_event': return 'changed the calendar'
  }
  const service = SERVICE[server] ?? server.replace(/^claude_ai_/, '').replace(/_/g, ' ')
  if (/^execute(Write|Destructive)$/.test(tool)) return `changed ${service}${typeof args.name === 'string' ? ` (${args.name})` : ''}`
  // "slack_add_reaction" in server "slack" reads as "add reaction in Slack".
  const words = tool.replace(new RegExp(`^${server}_`, 'i'), '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase()
  return `${words} in ${service}`
}

export const textOf = content => (Array.isArray(content) ? content : [])
  .filter(part => part?.type === 'text' && typeof part.text === 'string')
  .map(part => part.text)
  .join('\n\n')

/**
 * The routines in a scheduled message. dsh wraps them as
 * "[SCHEDULE REMINDER BATCH] ... reminders_json: [{schedule_id, reminder_prompt}]";
 * anything else is one instruction on its own.
 */
export function scheduledRuns(text) {
  const json = /reminders_json:\s*(\[[\s\S]*\])\s*$/.exec(text)?.[1]
  if (json !== undefined) {
    try {
      const list = JSON.parse(json)
      if (Array.isArray(list) && list.length > 0) {
        return list.map(r => ({ id: typeof r?.schedule_id === 'string' ? r.schedule_id : undefined, prompt: String(r?.reminder_prompt ?? '') }))
      }
    } catch {}
  }
  // One routine: "schedule_id_json: \"…\"" and "reminder_prompt_json: \"…\"", each a JSON string on its line.
  const field = name => {
    const raw = new RegExp(`^${name}(?:_json)?:\\s*(.+)$`, 'm').exec(text)?.[1]?.trim()
    if (raw === undefined) return undefined
    try { return String(JSON.parse(raw)) } catch { return raw.replace(/^"|"$/g, '') }
  }
  const id = field('schedule_id')
  const prompt = field('reminder_prompt')
  return [{ id, prompt: prompt ?? text.replace(/^\[[^\]]*\]\s*/, '') }]
}

/** Why a turn failed, in words the person can act on. */
export function failureText(error) {
  const message = String(error?.message ?? '')
  const status = Number(error?.status ?? /^(\d{3}):/.exec(message)?.[1])
  if (status === 402 || /more credits|insufficient credit/i.test(message)) return 'The model provider is out of credits (OpenRouter 402). Top up or raise the key\'s limit, then run it again.'
  if (status === 429) return 'The model provider is rate-limiting (429). Wait a minute, then run it again.'
  if (status === 502 || status === 503 || /unreachable|fetch failed|ECONN|timed? ?out/i.test(message)) return 'Could not reach the model provider: a network or provider outage. Run it again.'
  if (status === 401 || status === 403) return 'The model provider refused the key. Check the API key in dsh.'
  return message.length > 0 ? `Stopped: ${clip(message.replace(/\s+/g, ' '), 160)}` : 'Stopped: error'
}

/** Compact one durable event, or return undefined to drop it. */
function compactEvent(event, routineOf) {
  const { type, seq, time, data } = event
  const base = { type, seq, time }
  switch (type) {
    case 'user/message': {
      // A routine's instruction: the page shows which routine ran, not the instruction.
      if (data?.source?.kind === 'schedule') {
        const runs = scheduledRuns(textOf(data.content)).map(run => {
          const routine = routineOf?.(run)
          const lead = /^([^.\n]{2,60})\./.exec(run.prompt.trim())?.[1]
          return { title: routine?.title ?? lead ?? 'Routine', when: routine?.when, routineId: routine?.id }
        })
        // Several routines due at once arrive as one batch: one row names them all.
        return {
          type: 'routine/run', seq, time, id: data.id,
          title: runs.map(r => r.title).join(' + ') || 'Routine',
          when: runs.length === 1 ? runs[0].when : undefined,
          routineId: runs.length === 1 ? runs[0].routineId : undefined,
        }
      }
      // Only what the person typed; injected context shares this event type.
      if (data?.source?.kind !== 'user') return undefined
      const text = stripRules(textOf(data.content))
      if (text.length === 0 || text.startsWith(TASK_UPDATE) || text.startsWith(CHANNEL_BRIEF)) return undefined
      if (text.startsWith(HANDOFF)) {
        const close = text.indexOf(']')
        return { ...base, id: data.id, rpcId: data.source.rpcId, from: text.slice(HANDOFF.length, close), text: text.slice(close + 1).trim() }
      }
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
    // A tool a `run_code` program called. It has no tool/call of its own and is
    // logged once done, so it goes out as a finished step.
    case 'tool/ptc-dispatch':
      if (typeof data?.name !== 'string') return undefined
      return { type: 'tool/call', seq, time, turn: data.turn, callId: `ptc:${seq}`, name: data.name, label: toolLabel(data.name, data.arguments), done: true, failed: data.isError === true }
    case 'turn/start':
      return { ...base, turn: data.turn }
    case 'turn/end':
      return { ...base, turn: data.turn, reason: data.reason?.kind ?? 'completed', message: data.reason?.kind === 'error' ? failureText(data.reason.error) : undefined }
    default:
      return undefined
  }
}

/** Compact one follow frame, or return undefined to drop it. */
/**
 * `routineOf(text)` names the routine whose instruction this is, when the
 * host knows it: { id, title, when }.
 */
export function compactFrame(frame, routineOf) {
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
        events: (frame.records ?? []).map(r => (r?.type === 'event' ? compactEvent(r.event, routineOf) : undefined)).filter(Boolean),
        // Text already streamed by an attempt that is still running.
        live: active === undefined ? undefined : { attemptId: active.attemptId, text: streamedText(active.stream) },
      }
    }
    case 'event': {
      const event = compactEvent(frame.event, routineOf)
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
