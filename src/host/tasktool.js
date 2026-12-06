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

export async function registerTaskTool(ctx, { isChannelSession, startTask }) {
  const [{ defineTool }, { AgentToolRegistry }] = await Promise.all([
    hostImport('@deepseek-ai/dsh-tools'),
    hostImport('@deepseek-ai/dsh-tools/pipeline'),
  ])

  const registry = new AgentToolRegistry()

  /** Show the tool to an agent exactly when its session backs a Duet channel. */
  const sync = agent => {
    const sessionId = agent?.session?.id
    if (typeof sessionId !== 'string') return
    registry.set(agent, isChannelSession(sessionId) ? [TOOL_NAME] : [])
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
