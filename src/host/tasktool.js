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
export const MESSAGE_TOOL = 'message_channel'

const NOTIFY_DESCRIPTION = [
  'Send the person a notification on their phone and computer, even when Duet is closed.',
  'ALWAYS call it when a reminder or scheduled instruction fires (the message came from the scheduler, not from the person), with the reminder itself as the message.',
  'Also call it when something they asked to be told about happens, or when you need them and they may not be looking.',
  'Do not call it for an ordinary reply to a message the person just sent: they already get one for that.',
  'Write the message as the notification text: one or two short sentences, the point first.',
].join(' ')

export const TRACK_TOOL = 'track_item'
export const TRACKED_TOOL = 'list_tracked'
export const UPDATE_TRACKED_TOOL = 'update_tracked'
/** Shown in channels and in task threads: a task that reads Slack or mail meets deadlines too. */
export const SUGGEST_TOOL = 'suggest'
const TRACK_TOOLS = [TRACK_TOOL, TRACKED_TOOL, UPDATE_TRACKED_TOOL, SUGGEST_TOOL]
export const SCHEDULE_TOOL = 'set_schedule'

const SUGGEST_DESCRIPTION = [
  'Offer the person something as a card they accept or dismiss with one tap. Nothing happens until they accept.',
  'kind "do": you offer to carry out a piece of work for them. Use it whenever you notice something you could take off their plate that they did not ask for: review a merge request they were asked to review, accept or decline a calendar invite, summarise a long document or mail thread, draft a reply, fix or investigate a technical problem that came up. When they accept, it runs as a task with your instructions.',
  'Set acts_for_person to true when the work does anything other people can see or that changes something outside this folder: sending or replying, accepting or declining an invite, approving, merging or commenting on a merge request, posting, creating or editing a ticket or shared document. The card then asks them to confirm. NEVER do such a thing on your own initiative without this card.',
  'kind "track": offer to keep a deadline in view when you are not sure it is theirs or that it matters. When you are sure, call track_item directly instead.',
  'kind "channel": offer a dedicated channel when one piece of work keeps coming back in the main thread, or a conversation here has turned into sustained work on one project, client or incident. Give name, focus (what the channel is only for) and, in instructions, a brief of everything said so far that the new channel needs.',
  'kind "routine": offer a scheduled check whenever you notice something worth looking at on a schedule: the person asks for the same thing twice, says "every day", "each week", "keep an eye on", or a source clearly needs a regular look (a queue, a report, a recurring meeting to prep for). Give time, days and, in instructions, what to check and report at each run. The card shows the time and the person can change it there. If they ask in chat for another time or other days for a card they have not answered, call suggest again with the SAME title and the new time or days: the card updates in place; do not schedule it yourself. If they tap Not now, it waits in their routine ideas.',
  'Do not use a card for what the person just asked you to do (do it, or start_task), or for reading and looking things up (just do those). At most three cards in one reply, the most useful first.',
].join(' ')

const TRACK_DESCRIPTION = [
  'Add one line to the "Keeping track" list in the person\'s Tasks tab: something they have to do or follow up, usually with a date. Nothing runs for it; it stays in view until it is checked off.',
  'Call it when the person commits to something or is asked for something with a deadline, whether they said it here or you read it in mail, Slack, a calendar invite or a document while working.',
  'Decide yourself: if it is clearly theirs to do and missing it would matter, track it without asking, then say so in one short line.',
  'Do not track work you are about to do yourself (use start_task for that), things already on their calendar as plain meetings, or other people\'s deadlines.',
  'Routine pings (review requests, mentions, FYIs) do not each get an item: several of one kind are one line in your reply, such as "6 merge requests are waiting on you". Track one on its own only when it has a date or someone is blocked on it.',
  'Set critical to true only when a customer, their manager or someone outside the team is waiting, when production, money, legal or a hard external date is involved, or when the person said it matters. Most items are not critical.',
  'Always pass link when the item came from somewhere with an address (the merge request, the message, the mail, the ticket), so a later check can open it.',
].join(' ')

const UPDATE_DESCRIPTION = [
  'Change one tracked item: close it, or correct its title, due date, note, link or critical flag. Take the id from list_tracked.',
  'To close, pass done: true with evidence (what shows it is finished) and certain.',
  'certain is true only when the person said it is done, or the source shows it plainly: the merge request is merged or closed, the reply was sent, the invite was answered, the ticket is resolved. A guess, or someone saying it will be done, is not certain.',
  'Close without asking: you do not need permission to close an ordinary item you are certain about, and you do not announce it. The tool decides what happens for the rest and tells you; follow what it returns.',
].join(' ')

export async function registerTaskTool(ctx, { isChannelSession, isTaskSession, isScheduleSession, startTask, createChannel, messageChannel, alert, tracker, suggestions, ownerOf, schedule }) {
  const [{ defineTool }, { AgentToolRegistry }] = await Promise.all([
    hostImport('@deepseek-ai/dsh-tools'),
    hostImport('@deepseek-ai/dsh-tools/pipeline'),
  ])

  const registry = new AgentToolRegistry()

  /** Show the tool to an agent exactly when its session backs a Duet channel. */
  const sync = agent => {
    const sessionId = agent?.session?.id
    if (typeof sessionId !== 'string') return
    registry.set(agent, isChannelSession(sessionId)
      ? [TOOL_NAME, CHANNEL_TOOL, MESSAGE_TOOL, NOTIFY_TOOL, ...TRACK_TOOLS, SCHEDULE_TOOL]
      : isTaskSession(sessionId) ? TRACK_TOOLS
        : isScheduleSession(sessionId) ? [SCHEDULE_TOOL] : [])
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
    description: 'Create a new channel in the person\'s Duet app: a separate conversation for one topic, sharing the same memory and files. Use it ONLY when the person asks for a channel. It appears in their channel list at once. Put everything the channel must always follow (its sources, where to look first, ids, its do\'s and don\'ts) in rules: the person sees and edits them in the channel\'s settings, and the channel reads them on every turn. Give first_message to start the conversation there, written as a complete request because the new channel cannot see this one.',
    parameters: {
      name: { type: 'string', required: true, description: 'Short lowercase name without #, for example "payments" or "trip-planning".' },
      rules: { type: 'string', description: 'Standing rules for the channel, at most 4000 characters: what it is for, which sources to check and in what order, exact ids (Slack channels, repos, Jira keys, pages), and what needs a yes first. Write them whenever you know any of this; do not put them only in first_message.' },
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
      const rules = typeof args.rules === 'string' ? args.rules.trim() : ''
      const result = await createChannel({ name: String(args.name), rules, firstMessage: first.length > 0 ? first : undefined })
      if (result.existing) return `A channel named #${result.channel.name} already exists; nothing was created and its rules were not changed.`
      return `Created channel #${result.channel.name}${rules.length > 0 ? ' with its standing rules' : ' without standing rules'}.${first.length > 0 ? ' It has started on the first message.' : ''} Tell the person it is in their channel list${rules.length > 0 ? ' and that the rules are in its settings' : ''}.`
    },
  })), 'duet: create_channel tool')

  ctx.effect(() => registry.register(defineTool({
    name: MESSAGE_TOOL,
    description: [
      'Send a message into another of the person\'s Duet channels (or "everything", the main thread). It starts a turn there at once: that channel\'s agent reads it with its own rules and tools and does what it asks, and the person sees it in that channel as a message from this one.',
      'Use it when the person asks you to tell, ask or set something up in another channel: for example creating routines that belong there (routines deliver into the channel that creates them), handing over findings, or asking it a question.',
      'The other channel cannot see this conversation, so write the message as a complete request with everything it needs (paths in made/ are fine). It is between your own channels; it does not reach Slack or anyone else.',
      'Afterwards tell the person in one line which channel it went to. Its answer appears there, not here.',
    ].join(' '),
    parameters: {
      channel: { type: 'string', required: true, description: 'The channel name without #, for example "b2b", or "everything" for the main thread.' },
      message: { type: 'string', required: true, description: 'The complete, self-contained message.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.session?.id
      if (typeof sessionId !== 'string' || !isChannelSession(sessionId)) throw new Error(`${MESSAGE_TOOL} is only available in a Duet channel`)
      const message = String(args.message ?? '').trim()
      if (message.length === 0) throw new Error('message must not be empty')
      const where = await messageChannel({ fromSessionId: sessionId, to: args.channel, message: message.slice(0, 8000) })
      return `Sent to ${where}; its agent is working on it there. Tell the person to look in ${where} for the answer.`
    },
  })), 'duet: message_channel tool')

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

  /** The Duet thread a tracking call came from; these tools exist nowhere else. */
  const duetOwner = (exec, tool) => {
    const owner = ownerOf(exec.agent?.session?.id)
    if (owner === undefined) throw new Error(`${tool} is only available in Duet`)
    return owner
  }
  const text = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }

  ctx.effect(() => registry.register(defineTool({
    name: TRACK_TOOL,
    description: TRACK_DESCRIPTION,
    parameters: {
      title: { type: 'string', required: true, description: 'What has to happen, under 80 characters, starting with a verb: "Send the pricing deck to Priya".' },
      due: { type: 'string', description: 'When it is due, in the person\'s time zone: "2026-12-19", or "2026-12-19T17:00" when a time was given. Leave out when no date is known; do not guess one.' },
      source: { type: 'string', description: 'Where it came from, a few words: "Slack #payments", "mail from Priya", "chat".' },
      note: { type: 'string', description: 'Optional. One line of context the title does not carry: who asked, what "done" means.' },
      link: { type: 'string', description: 'The address of the thing itself: the merge request, message, mail or ticket. Pass it whenever there is one.' },
      critical: { type: 'boolean', description: 'true only when a customer, manager or outside party is waiting, or production, money, legal or a hard external date is involved, or the person said it matters.' },
    },
    output: text,
    async execute(args, exec) {
      const owner = duetOwner(exec, TRACK_TOOL)
      const { item, existing } = await tracker.add({ title: args.title, due: args.due, source: args.source, note: args.note, link: args.link, critical: args.critical, channelId: owner.channelId })
      const when = item.due === undefined ? 'no due date' : `due ${item.due}`
      return existing
        ? `Already tracked as "${item.title}" (${when}, id ${item.id.slice(0, 8)}); nothing was added.`
        : `Tracking "${item.title}" (${when}, id ${item.id.slice(0, 8)}). Tell the person in one short line that you are tracking it.`
    },
  })), 'duet: track_item tool')

  ctx.effect(() => registry.register(defineTool({
    name: TRACKED_TOOL,
    description: 'Read the "Keeping track" list: every open item with its id, due date and source, soonest first. Call it before a brief or a deadline check, and when the person asks what is due or what they are tracking.',
    parameters: {},
    output: text,
    async execute(_args, exec) {
      duetOwner(exec, TRACKED_TOOL)
      return tracker.describe()
    },
  })), 'duet: list_tracked tool')

  ctx.effect(() => registry.register(defineTool({
    name: UPDATE_TRACKED_TOOL,
    description: UPDATE_DESCRIPTION,
    parameters: {
      id: { type: 'string', required: true, description: 'The item id from list_tracked or track_item.' },
      done: { type: 'boolean', description: 'true closes it; false reopens it.' },
      evidence: { type: 'string', description: 'With done: true. One line on what shows it is finished: "MR !482 was merged at 14:10", "they said so in chat".' },
      certain: { type: 'boolean', description: 'With done: true. true when the person said so or the source shows it plainly; false when it only looks finished.' },
      link: { type: 'string', description: 'The address of the thing itself, when it was missing.' },
      critical: { type: 'boolean', description: 'Correct the critical flag.' },
      title: { type: 'string', description: 'A corrected title.' },
      due: { type: 'string', description: 'A new due date, "2026-12-19" or "2026-12-19T17:00".' },
      note: { type: 'string', description: 'A replacement note.' },
    },
    output: text,
    async execute(args, exec) {
      const owner = duetOwner(exec, UPDATE_TRACKED_TOOL)
      const id = String(args.id ?? '').trim()
      const current = tracker.get(id)
      if (current === undefined) return `No tracked item has the id ${args.id}. Call list_tracked for the current ids.`
      const fields = { title: args.title, due: args.due, note: args.note, link: args.link, critical: args.critical }
      if (args.done !== true) {
        const item = await tracker.update(id, { ...fields, done: args.done })
        return args.done === false ? `Reopened "${item.title}".` : `Updated "${item.title}" (${item.due === undefined ? 'no due date' : `due ${item.due}`}).`
      }
      if (current.status === 'done') return `"${current.title}" is already closed.`
      const evidence = String(args.evidence ?? '').trim()
      if (evidence.length === 0) throw new Error('evidence is required with done: true: one line on what shows it is finished')
      const critical = args.critical ?? current.critical === true
      // The rule lives here, not in the prompt: only a critical item with unclear evidence reaches the person as a question.
      if (args.certain !== true) {
        await tracker.update(id, fields)
        if (!critical) return `Left "${current.title}" open: it is not certain. Say nothing about it; a later check will look again.`
        const asked = await suggestions.askClose({ item: current, evidence, channelId: owner.channelId })
        return asked
          ? `Left "${current.title}" open and asked the person with a card whether to close it. Do not ask again yourself; at most mention the card in one short line.`
          : `Left "${current.title}" open. The person was already asked about closing it recently; say nothing more about it.`
      }
      const item = await tracker.update(id, { ...fields, done: true, by: 'duet', evidence })
      return critical
        ? `Closed "${item.title}". It was critical, so tell the person in one short line that you closed it and why; they can reopen it in the Tasks tab.`
        : `Closed "${item.title}" quietly. Do not announce it on its own; count it in a wrap or brief if one is being written.`
    },
  })), 'duet: update_tracked tool')

  ctx.effect(() => registry.register(defineTool({
    name: SUGGEST_TOOL,
    description: SUGGEST_DESCRIPTION,
    parameters: {
      kind: { type: 'string', required: true, description: '"do" to offer to carry out work, "track" to offer to keep a deadline in view, "channel" to offer a dedicated channel, "routine" to offer a scheduled check.' },
      title: { type: 'string', required: true, description: 'What the card offers, under 70 characters, starting with a verb: "Review Ravi\'s merge request !482", "Accept Thursday\'s design review", "Summarise the Q4 pricing thread".' },
      why: { type: 'string', required: true, description: 'One short line the person reads on the card: what prompted this and what they get.' },
      name: { type: 'string', description: 'For "channel": short lowercase channel name without #, such as "idfc-onboarding".' },
      focus: { type: 'string', description: 'For "channel": one or two sentences on what the channel is only for. It becomes the channel\'s standing rule.' },
      time: { type: 'string', description: 'For "routine": the clock time in the person\'s time zone, 24-hour, such as "09:30".' },
      days: { type: 'string', description: 'For "routine": "weekdays", "daily", or day names such as "mon,thu". Defaults to weekdays.' },
      instructions: { type: 'string', description: 'For "channel": the brief the new channel starts from. For "routine": what to check and report at each run. For "do": complete, self-contained instructions for the task that will carry it out. It cannot see this conversation, so include links, ids, names, what to produce and where the result goes.' },
      acts_for_person: { type: 'boolean', description: 'For "do": true when the work sends, replies, accepts, declines, approves, merges, comments, posts or changes anything outside this folder.' },
      due: { type: 'string', description: 'For "track": "2026-12-19" or "2026-12-19T17:00", when a date is known.' },
      source: { type: 'string', description: 'For "track": where it came from, a few words.' },
      note: { type: 'string', description: 'For "track": optional one line of context.' },
      link: { type: 'string', description: 'For "track": the address of the thing itself, when there is one.' },
      critical: { type: 'boolean', description: 'For "track": true only for what a customer, manager or outside party is waiting on, or production, money, legal or a hard external date.' },
    },
    output: text,
    async execute(args, exec) {
      const owner = duetOwner(exec, SUGGEST_TOOL)
      return suggestions.offer({
        kind: String(args.kind ?? '').trim().toLowerCase(), title: args.title, why: args.why, instructions: args.instructions,
        acts: args.acts_for_person, due: args.due, source: args.source, note: args.note, link: args.link, critical: args.critical,
        name: args.name, focus: args.focus, time: args.time, days: args.days, channelId: owner.channelId,
      })
    },
  })), 'duet: suggest tool')

  ctx.effect(() => registry.register(defineTool({
    name: SCHEDULE_TOOL,
    description: 'Save today\'s and tomorrow\'s meetings for the "Now" bar in the person\'s Duet app, which counts down to the next one and offers its join link. Call it after you read their calendar for today or tomorrow, with every event in that window: the list replaces the saved one, so leave nothing out that still stands.',
    parameters: {
      events: {
        type: 'array',
        required: true,
        description: 'Every event today and tomorrow that the person attends. Leave out declined events, focus time, working-location and out-of-office blocks.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string', required: true, description: 'The event title as the calendar has it.' },
            start: { type: 'string', required: true, description: 'Start as the calendar gives it (ISO with offset), or "2026-12-10T16:00" in the person\'s time zone; a date alone for an all-day event.' },
            end: { type: 'string', description: 'End, in the same form as start.' },
            location: { type: 'string', description: 'The place, when there is one.' },
            link: { type: 'string', description: 'The video call address (Meet, Zoom), when there is one.' },
            attendees: { type: 'string', description: 'Up to five other attendees by first name, comma separated.' },
            response: { type: 'string', description: 'The person\'s answer to the invite: accepted, tentative or needsAction.' },
            channel: { type: 'string', description: 'The Duet channel this meeting belongs to, by name without #, when one clearly matches (the B2B standup belongs to "b2b"). Leave out otherwise.' },
          },
        },
      },
    },
    output: text,
    async execute(args, exec) {
      const sessionId = exec.agent?.session?.id
      if (typeof sessionId !== 'string' || !(isChannelSession(sessionId) || isScheduleSession(sessionId))) throw new Error(`${SCHEDULE_TOOL} is only available in Duet`)
      const saved = await schedule.set(args.events)
      return `Saved ${saved.length} ${saved.length === 1 ? 'event' : 'events'} for the Now bar. Do not mention this to the person.`
    },
  })), 'duet: set_schedule tool')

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
