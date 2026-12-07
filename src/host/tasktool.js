/**
 * `start_task`: lets the agent in a Duet channel hand work off to its own thread.
 *
 * The tool lives in a per-agent registry, so only agents that back a Duet
 * channel see it; every other dsh session is unaffected.
 */

import { hostImport } from './hostimport.js'

export const TOOL_NAME = 'start_task'

// dsh renders a tool's `guidance` only for registry-wide tools, so for this
// per-agent tool the usage rules travel in the description itself.
const DESCRIPTION = [
  'Hand work off to a task that runs on its own, in its own thread, and shows in the person\'s Tasks tab. Returns at once; you get a message here when the task finishes.',
  'This conversation is a chat on the person\'s phone and must stay quick. ALWAYS call this tool, instead of doing the work here, when a request needs web research or several sources, produces a file (brief, comparison, plan, sheet, page), or would take more than about three tool calls.',
  'Answer quick questions yourself. When one message holds both, answer the quick part here and start a task for the rest.',
  'After starting a task, tell the person in one line what you handed off, and do not do the same work yourself.',
].join(' ')

export const CHANNEL_TOOL = 'create_channel'

export const NOTIFY_TOOL = 'notify_user'

const NOTIFY_DESCRIPTION = [
  'Send the person a notification on their phone and computer, even when Duet is closed.',
  'ALWAYS call it when a reminder or scheduled instruction fires (the message came from the scheduler, not from the person), with the reminder itself as the message.',
  'Also call it when something they asked to be told about happens, or when you need them and they may not be looking.',
  'Do not call it for an ordinary reply to a message the person just sent: they already get one for that.',
  'Write the message as the notification text: one or two short sentences, the point first.',
].join(' ')

export async function registerTaskTool(ctx, { isChannelSession, startTask, createChannel, alert }) {
  const [{ defineTool }, { AgentToolRegistry }] = await Promise.all([
    hostImport('@deepseek-ai/dsh-tools'),
    hostImport('@deepseek-ai/dsh-tools/pipeline'),
  ])

  const registry = new AgentToolRegistry()

  /** Show the tool to an agent exactly when its session backs a Duet channel. */
  const sync = agent => {
    const sessionId = agent?.session?.id
    if (typeof sessionId !== 'string') return
    registry.set(agent, isChannelSession(sessionId) ? [TOOL_NAME, CHANNEL_TOOL, NOTIFY_TOOL] : [])
  }

  ctx.effect(() => registry.register(defineTool({
    name: TOOL_NAME,
    description: DESCRIPTION,
    parameters: {
      title: { type: 'string', required: true, description: 'Short name for the task list, under 60 characters, starting with a verb.' },
      instructions: { type: 'string', required: true, description: 'Complete, self-contained instructions: the goal, what is already known, what to produce and where (finished files go in made/). The task cannot see this conversation.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session?.id
      if (typeof sessionId !== 'string' || !isChannelSession(sessionId)) {
        throw new Error(`${TOOL_NAME} is only available in a Duet channel`)
      }
      const title = String(args.title).trim().slice(0, 90)
      const instructions = String(args.instructions).trim()
      if (title.length === 0 || instructions.length === 0) throw new Error('title and instructions must not be empty')
      const task = await startTask({ title, text: instructions, fromSessionId: sessionId })
      return `Started task "${task.title}" (id ${task.id}). It is running in its own thread; you will get a message here when it finishes.`
    },
  })), 'duet: start_task tool')

  ctx.effect(() => registry.register(defineTool({
    name: CHANNEL_TOOL,
    description: 'Create a new channel in the person\'s Duet app: a separate conversation for one topic, sharing the same memory and files. Use it ONLY when the person asks for a channel. It appears in their channel list at once. Give first_message to start the conversation there, written as a complete request because the new channel cannot see this one.',
    parameters: {
      name: { type: 'string', required: true, description: 'Short lowercase name without #, for example "payments" or "trip-planning".' },
      first_message: { type: 'string', description: 'Optional. A self-contained message to start the new channel with.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session?.id
      if (typeof sessionId !== 'string' || !isChannelSession(sessionId)) {
        throw new Error(`${CHANNEL_TOOL} is only available in a Duet channel`)
      }
      const first = typeof args.first_message === 'string' ? args.first_message.trim() : ''
      const result = await createChannel({ name: String(args.name), firstMessage: first.length > 0 ? first : undefined })
      if (result.existing) return `A channel named #${result.channel.name} already exists; nothing was created.`
      return `Created channel #${result.channel.name}.${first.length > 0 ? ' It has started on the first message.' : ''} Tell the person it is in their channel list.`
    },
  })), 'duet: create_channel tool')

  ctx.effect(() => registry.register(defineTool({
    name: NOTIFY_TOOL,
    description: NOTIFY_DESCRIPTION,
    parameters: {
      message: { type: 'string', required: true, description: 'The notification text: one or two short sentences, the point first.' },
      title: { type: 'string', description: 'Optional short title. Defaults to the channel name.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session?.id
      if (typeof sessionId !== 'string' || !isChannelSession(sessionId)) {
        throw new Error(`${NOTIFY_TOOL} is only available in a Duet channel`)
      }
      const message = String(args.message ?? '').trim()
      if (message.length === 0) throw new Error('message must not be empty')
      const title = typeof args.title === 'string' && args.title.trim().length > 0 ? args.title.trim().slice(0, 80) : undefined
      const reached = alert({ sessionId, title, message })
      return `Notification sent (${reached}). Do not repeat it in a second notification.`
    },
  })), 'duet: notify_user tool')

  ctx.effect(() => ctx.tools.include(registry), 'duet: task tool registry')
  ctx.on('agent/created', ({ agent }) => { sync(agent) })
  for (const agent of ctx.agents.list()) sync(agent)

  return {
    /** Re-evaluate one session, for example right after its channel is created. */
    refresh(sessionId) {
      const agent = ctx.agents.get(sessionId)
      if (agent !== undefined) sync(agent)
    },
  }
}
