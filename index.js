/**
 * dsh-duet — host plugin entry.
 *
 * Serves a standalone web app at `/duet` and a small JSON/SSE API at
 * `/duet/api/*`. Each channel is one long-lived dsh session inside a single
 * shared workspace; the page talks only to this API, never to dsh internals.
 *
 * Every route keeps the web server's default `required` auth: a request only
 * reaches a handler with a valid login cookie from an admitted host/origin.
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { hostname, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSpeaker, untagged } from './src/host/speak.js'
import { createParakeet } from './src/host/parakeet.js'
import { createCloudListener, parseTerms } from './src/host/listen.js'
import { ENTER_PAGE, createRemote } from './src/host/remote.js'
import { createPush } from './src/host/push.js'
import { createComputer } from './src/host/computer.js'
import { createApprovals } from './src/host/approvals.js'
import { createHostApi } from './src/host/hostapi.js'
import { createHub } from './src/host/hub.js'
import { createMade } from './src/host/made.js'
import { openSse, readBytes, readJson, sendJson, serveStatic } from './src/host/http.js'
import { seedWorkspace } from './src/host/seed.js'
import { Store, dshHome } from './src/host/store.js'
import { registerTaskTool } from './src/host/tasktool.js'
import { createTracker } from './src/host/track.js'
import { createSuggestions } from './src/host/suggest.js'
import { createSchedule } from './src/host/schedule.js'
import { CHANNEL_STARTER, STARTERS, describeEntryTiming, isQuietReply, starterOf, timing } from './src/host/routines.js'
import { HANDOFF, RULES_END, RULES_START, TASK_UPDATE, changeOf, clip, compactFrame, textOf, toolLabel } from './src/host/wire.js'

export const name = 'duet'
export const inject = ['webServer', 'typertGateway', 'connection', 'tools', 'agents']

const HERE = dirname(fileURLToPath(import.meta.url))
const MAIN_CHANNEL = 'Everything'

export async function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console
  const base = typeof config.path === 'string' && config.path.startsWith('/') ? config.path.replace(/\/+$/, '') : '/duet'
  const workspacePath = typeof config.workspacePath === 'string' && config.workspacePath.length > 0
    ? config.workspacePath
    : join(dshHome(), 'duet')
  const webRoot = join(HERE, 'web', 'dist')

  // Kept outside the workspace so the agent cannot edit it.
  const statePath = typeof config.statePath === 'string' && config.statePath.length > 0
    ? config.statePath
    : join(dshHome(), 'state', 'duet')
  const store = await new Store(join(statePath, 'state.json')).load()
  const sections = await seedWorkspace(workspacePath, store.state.agentsSections)
  if (sections.length !== (store.state.agentsSections ?? []).length) {
    store.state.agentsSections = sections
    await store.save()
  }
  const host = createHostApi({
    gateway: ctx.get('typertGateway'),
    connection: ctx.get('connection'),
    workspacePath,
    logger,
  })

  // The expressive cloud voice: an OpenRouter key from the environment, or
  // saved as a file in the state folder (kept out of the workspace, so the
  // agent cannot read it).
  const speechKeyFile = typeof config.speechKeyFile === 'string' ? config.speechKeyFile : join(statePath, 'openrouter.key')
  const openRouterKey = async () => {
    const fromEnv = process.env.DUET_OPENROUTER_API_KEY?.trim()
    if (fromEnv) return fromEnv
    const saved = (await readFile(speechKeyFile, 'utf8').catch(() => '')).trim()
    return saved.length > 0 ? saved : undefined
  }
  const speaker = createSpeaker({
    textToSpeech: () => ctx.get('textToSpeech'),
    voice: config.voice,
    logger,
    cloud: {
      key: openRouterKey,
      voices: Array.isArray(config.cloudVoices) && config.cloudVoices.length > 0 ? config.cloudVoices : undefined,
    },
  })
  // Local speech-to-text with Parakeet on Apple Silicon; dsh's speech service
  // (SenseVoice in most profiles) when it cannot run. `dictation: 'dsh'` turns it off.
  const parakeet = config.dictation === 'dsh'
    ? undefined
    : createParakeet({ model: typeof config.parakeetModel === 'string' ? config.parakeetModel : undefined, logger })
  if (parakeet?.supported) {
    parakeet.warm()
    ctx.effect(() => () => parakeet.stop(), 'duet: parakeet speech-to-text')
  }
  // Speech-to-text through OpenRouter, with the same key: the person's choice
  // when Parakeet struggles (noise, names). `cloudListener` picks the model.
  const cloudListener = createCloudListener({
    key: openRouterKey,
    model: typeof config.cloudListener === 'string' ? config.cloudListener : undefined,
    logger,
  })
  const MAX_UPLOAD = 25 * 1024 * 1024
  /** Routes whose body is raw bytes rather than JSON. */
  const RAW_ROUTES = new Set(['uploads', 'dictation'])
  const hub = createHub()
  const remote = createRemote({ port: () => ctx.webServer.port, mountPath: base, logger })
  const push = await createPush({
    file: join(statePath, 'push.json'),
    contact: typeof config?.pushContact === 'string' ? config.pushContact : 'mailto:duet@example.com',
    logger,
  })

  /** Recent notifications a woken service worker has not collected yet. */
  let pendingNotes = []
  /**
   * Tell the person something needs them or is ready. Open pages decide for
   * themselves whether to show it. When no page is on screen (none open, or
   * only tabs in the background), also wake the phone.
   */
  function notify({ title, body, tag, target }) {
    const note = { id: randomUUID(), title, body: clip(untagged(plain(body ?? '')), 180), tag, target, time: Date.now() }
    if (hub.size > 0) hub.broadcast('notify', note)
    logger.info(`duet: notify "${title}" — ${hub.watched ? 'a page is on screen, no push' : `nobody watching, ${push.count} device(s) to wake`} (${hub.describe()})`)
    if (hub.watched) return 'shown in the open Duet page'
    pendingNotes = [...pendingNotes.filter(n => n.tag !== tag), note].slice(-5)
    if (push.count > 0) { void push.wake(); return 'pushed to the person\'s devices' }
    return hub.size > 0 ? 'shown by the open Duet page' : 'no device is set up for notifications; it will show in the chat only'
  }

  /** Channels whose agent already notified the person during the current turn. */
  const alerted = new Set()
  /** The agent's `notify_user` tool. */
  function alert({ sessionId, title, message }) {
    const channel = store.channels.find(c => c.sessionId === sessionId)
    if (channel === undefined) return 'not a Duet channel'
    alerted.add(channel.id)
    return notify({
      title: title ?? (channel.main ? 'Duet' : `#${channel.name}`),
      body: message,
      tag: `alert:${randomUUID()}`,
      target: { kind: 'channel', id: channel.id },
    })
  }
  const made = createMade(join(workspacePath, 'made'))
  const files = createMade(workspacePath)

  /** Which Duet thing owns a session, if any. */
  const ownerOf = sessionId => {
    const channel = store.channels.find(c => c.sessionId === sessionId)
    if (channel !== undefined) return { channelId: channel.id }
    const task = store.taskBySession(sessionId)
    return task === undefined ? undefined : { taskId: task.id, channelId: task.channelId }
  }

  /** Markdown reduced to plain words, for one-line status notes. */
  const plain = text => text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]+/g, '')
    .replace(/[ \t]+/g, ' ')

  const publicTask = t => ({
    id: t.id, title: t.title, channelId: t.channelId, status: t.status, note: t.note, createdAt: t.createdAt, updatedAt: t.updatedAt,
    changes: t.changes ?? [], changedAt: t.changedAt,
  })
  const taskList = () => store.tasks.map(publicTask)
  const patchTask = (id, patch) => {
    if (store.patchTask(id, patch) !== undefined) hub.broadcast('tasks', taskList())
  }

  const tracker = createTracker({
    store,
    onChange: () => {
      hub.broadcast('items', tracker.list())
      // A card asking to close an item goes away with the item.
      if (store.suggestions.some(s => s.kind === 'close' && s.status === 'open')) hub.broadcast('suggestions', suggestions.list())
    },
  })

  /** Latest reply per channel in the turn that is running. */
  const channelReply = new Map()
  /** Channels whose agent is in a turn right now; not worth persisting. */
  const runningChannels = new Set()
  // Seen state lives here, not in one browser, so reading on one device clears the others.
  // Channels from before it start with everything read.
  for (const c of store.channels) if (c.seenAt === undefined) c.seenAt = c.lastAt ?? 0
  const unreadOf = c => (c.replyTimes ?? []).filter(time => time > (c.seenAt ?? 0)).length
  const publicChannel = c => ({
    id: c.id, name: c.name, main: c.main === true, createdAt: c.createdAt,
    running: runningChannels.has(c.id), lastAt: c.lastAt ?? 0, rules: c.rules ?? '',
    seenAt: c.seenAt ?? 0, unread: unreadOf(c),
  })
  const channelList = () => store.channels.map(publicChannel)
  const pushChannels = () => hub.broadcast('channels', channelList())
  /** Tell open pages that files or routines may have changed; they refetch what they show. */
  const pushRev = () => hub.broadcast('rev', Date.now())

  /** Session id → what its agent is doing right now, while a turn runs. */
  const activeSteps = new Map()
  ctx.on('session/event', (session, event) => {
    if (ownerOf(session?.id) === undefined) return
    switch (event?.type) {
      case 'turn/start':
        return void activeSteps.set(session.id, { label: 'Thinking', since: Date.now() })
      case 'tool/call': {
        const current = activeSteps.get(session.id)
        return void activeSteps.set(session.id, { label: toolLabel(event.data.name, event.data.arguments), since: current?.since ?? Date.now() })
      }
      case 'turn/end': {
        const since = activeSteps.get(session.id)?.since
        activeSteps.delete(session.id)
        if (since !== undefined) void claimMade(ownerOf(session.id), since)
      }
    }
  })

  /**
   * Files in made/ carry no author, so a file written or changed while a
   * thread's turn ran is filed under that thread's channel.
   */
  async function claimMade({ channelId, taskId }, since) {
    const owners = store.state.madeOwners ??= {}
    // Also the task, so a file can lead back to the thread that made it.
    const tasks = store.state.madeTasks ??= {}
    let changed = false
    for (const file of await made.list()) {
      if (file.modifiedAt < since - 1000) continue
      if (owners[file.path] !== channelId) { owners[file.path] = channelId; changed = true }
      if (taskId !== undefined && tasks[file.path] !== taskId) { tasks[file.path] = taskId; changed = true }
    }
    if (!changed) return
    await store.save()
    pushRev()
  }

  /** Name the Duet thread behind a session, for the Computer tab. */
  const describeOwner = sessionId => {
    const owner = ownerOf(sessionId)
    if (owner === undefined) return undefined
    const channel = store.channel(owner.channelId)
    if (owner.taskId !== undefined) return { kind: 'task', id: owner.taskId, title: store.task(owner.taskId)?.title ?? 'Task' }
    return { kind: 'channel', id: owner.channelId, title: channel?.main ? MAIN_CHANNEL : `#${channel?.name ?? ''}` }
  }
  const computer = createComputer({
    jobs: ctx.get('jobs'),
    workspacePath,
    describeOwner,
    sessionIds: () => [...store.channels, ...store.tasks].map(thread => thread.sessionId),
  })

  // Every open page follows channel activity, so the list shows what is
  // working and what has a new reply without a reload.
  ctx.on('session/event', (session, event) => {
    const channel = store.channels.find(c => c.sessionId === session?.id)
    if (channel === undefined) return
    switch (event?.type) {
      case 'turn/start':
        runningChannels.add(channel.id)
        alerted.delete(channel.id)
        return pushChannels()
      case 'assistant/message': {
        const text = textOf(event.data?.message?.content)
        if (text.length === 0) return
        channelReply.set(channel.id, text)
        channel.lastAt = Date.now()
        // One entry per reply bubble the page shows, for the unread count.
        if (text.trim().length > 0) channel.replyTimes = [...(channel.replyTimes ?? []), channel.lastAt].slice(-99)
        void store.save()
        return pushChannels()
      }
      case 'turn/end': {
        runningChannels.delete(channel.id)
        pushChannels()
        pushRev()
        const reply = channelReply.get(channel.id)
        channelReply.delete(channel.id)
        // The agent already sent its own notification this turn: one is enough.
        const notified = alerted.delete(channel.id)
        // A routine that found nothing says so in the chat and does not wake the phone.
        if (reply !== undefined && !notified && !isQuietReply(reply) && event.data?.reason?.kind === 'completed') {
          notify({
            title: channel.main ? 'Duet' : `#${channel.name}`,
            body: reply,
            tag: `channel:${channel.id}`,
            target: { kind: 'channel', id: channel.id },
          })
        }
      }
    }
  })

  // A task's status follows its session, whether or not a page is open.
  // Only the person moves a task to `done`.
  ctx.on('session/event', (session, event) => {
    const task = store.taskBySession(session?.id)
    if (task === undefined) return
    switch (event?.type) {
      case 'turn/start':
        return patchTask(task.id, { status: 'working' })
      case 'tool/call': {
        const change = changeOf(event.data.name, event.data.arguments)
        if (change !== undefined) pendingChanges.set(event.data.callId, change)
        return patchTask(task.id, { note: toolLabel(event.data.name, event.data.arguments) })
      }
      case 'tool/result': {
        const callId = event.data?.message?.toolCallId
        const change = pendingChanges.get(callId)
        if (change === undefined) return
        pendingChanges.delete(callId)
        // Only what went through: a failed post changed nothing.
        if (event.data.message.isError !== true) recordChange(task, change)
        return
      }
      // A tool a `run_code` program called: logged once it is done, never as its own tool/call.
      case 'tool/ptc-dispatch': {
        if (event.data?.isError === true) return
        const change = changeOf(event.data?.name, event.data?.arguments)
        if (change !== undefined) recordChange(task, change)
        return
      }
      case 'assistant/message': {
        const text = textOf(event.data?.message?.content)
        if (text.length === 0) return
        lastReply.set(task.id, text)
        return patchTask(task.id, { note: clip(plain(text), 160) })
      }
      case 'turn/end':
        patchTask(task.id, { status: task.status === 'done' ? 'done' : 'review' })
        pushRev()
        // The first finish is announced by the channel's own message; later
        // turns in the task thread are announced here.
        if (task.reported === true && event.data?.reason?.kind === 'completed') {
          notify({ title: task.title, body: task.note, tag: `task:${task.id}`, target: { kind: 'task', id: task.id } })
        }
        // Later work in the task thread: the channel hears what it changed, quietly.
        if (task.reported === true) tellUnsaid(task)
        if (event.data?.reason?.kind === 'completed') void reportBack(task)
    }
  })

  /** Latest reply text per running task, kept only until it is reported. */
  const lastReply = new Map()
  /** What a tool call in flight would change, by call id, until its result says it went through. */
  const pendingChanges = new Map()

  /**
   * Note something a task changed outside itself (a post, an MR, a file).
   * `changes` is what the channel's chip shows; `unsaid` is what the
   * channel's agent has not been told yet.
   */
  function recordChange(task, change) {
    const add = (list = []) => [...list.filter(c => c !== change), change].slice(-6)
    patchTask(task.id, { changes: add(task.changes), changedAt: Date.now(), unsaid: add(task.unsaid) })
  }

  /** Pass on what a follow-up turn changed; it rides in front of the person's next message in the channel. */
  function tellUnsaid(task) {
    if (!(task.unsaid?.length > 0) || task.channelId === undefined) return
    tellChannel(task.channelId, `In the task "${task.title}", the person carried on the work and it ${task.unsaid.join(', ')}. Treat that as done; do not repeat it.`)
    patchTask(task.id, { unsaid: [] })
  }

  /**
   * Tell the channel a task finished, once per task. The note is hidden from
   * the page; the channel agent turns it into its own short message.
   */
  async function reportBack(task) {
    if (task.reported === true) return
    const channel = store.channel(task.channelId)
    const result = lastReply.get(task.id)
    lastReply.delete(task.id)
    store.patchTask(task.id, { reported: true })
    if (channel === undefined) return
    const changed = task.unsaid ?? []
    if (changed.length > 0) store.patchTask(task.id, { unsaid: [] })
    const note = [
      TASK_UPDATE,
      `The task "${task.title}" has finished and is waiting for review in the Tasks tab.`,
      changed.length === 0 ? '' : `Outside the task, it ${changed.join(', ')}.`,
      result === undefined ? '' : `Its final message was:\n\n${result.slice(0, 3000)}`,
      'Tell the person in one or two short lines what is ready and where. Do not repeat the whole result and do not start more work.',
    ].filter(Boolean).join('\n\n')
    await host.prompt(channel.sessionId, note).catch(error => {
      logger.warn(`duet: could not report task ${task.id} to its channel (${host.failure(error).message})`)
    })
  }

  const announcedApprovals = new Set()

  const MAX_RULES = 4000
  const VOICE_NOTE = `This is a live voice conversation: the person said this out loud, and a voice speaks your reply to them as you write it (the chat shows it too). Write exactly what a friend would say to them on a phone call, not what they would write in a message. How talk sounds: one idea per sentence, joined the way people join them ("and", "so", "but"). People ease in and think out loud: most replies have a "hmm", "uhh", "ooh", "oh", "okay so", "honestly" or "yeah" (spelled like that: never "mm", which the voice reads as letters), a "..." for a beat, or a small restart ("it's, well, it's mostly fine"); one or two per reply, not one per sentence. No dashes, semicolons, parentheses or strings of quotes: those are for reading. Say numbers the way people say them ("about a minute twenty-four", "two ninety-two points", "half four"), never "1:24.870". Give the one or two facts that answer the question, not everything you found; they will ask for more. The same answer written, then said. Written: "Don't think it's been made public — the reports just said he passed away earlier that week. His name was Johan Geenen, Jos's half-brother. Nothing on cause, and I wouldn't guess." Said: "Hmm, honestly I don't think they've said. The reports just mention he passed away earlier that week... his name was Johan Geenen, he was Jos's half-brother. But nothing on what actually happened, and yeah, I wouldn't wanna guess." Written: "Thursday: standup 10:00, design review 14:00; Priya moved to 16:30." Said: "Okay so Thursday's pretty full. Standup at ten, the design review at two, and I've pushed Priya to half four, so you're free over lunch." The voice also performs these tags, written in square brackets right where the sound goes: [laughing], [giggles], [sighing], [gasp], [clears throat], and for a change of tone [excited], [curious], [empathetic], [whispers], [tired], [sarcastic], [mischievously] or [serious]. Use a tag only when the moment calls for it (a laugh at something funny, a sigh at something annoying), never in lists or written detail; the chat hides them. For a simple question, one to three spoken sentences is the whole reply. Write only plain talk: no lists, bullets, numbered steps, headings, tables, bold or code blocks. When they ask for options, a plan or steps, say them the way a person would out loud ("first..., then..., and last..."; "you've got three options really: ..."), keep it to the few that matter, and offer to go deeper on one. Standing rules for this place about format (bullet points, terse replies, tables) are for typed replies: here, cover what they ask you to cover, and say it as talk. Never say something is on screen, and do not put the answer in a file unless they ask for a file. No links or file paths in the spoken part. Before you use a tool, say in a few casual words what you are about to do ("okay, looking that up", "lemme pull up your calendar") and then call it: those words are spoken while the tool runs, so they are never left in silence. Every extra step is a pause they sit through, so do not load writing-style skills (concise-output, asd-ste100 or similar) for a voice reply: this note already sets the style. Go straight to the one tool you need, or answer.`
  /** The voice note for one turn, given which speed-ups the page has on. */
  function voiceNote({ ack, turbo, cutIn, steer }) {
    return [
      VOICE_NOTE,
      cutIn !== undefined
        ? (cutIn.length > 0
          ? `They talked over your last reply and it stopped there. What they heard of it was: "${cutIn}". Do not repeat that part. Answer what they just said, the way a person does after being interrupted ("oh, right", "yeah, so"), picking up the earlier point only if it still matters.`
          : 'They talked over you before your last reply started playing, so they heard none of it. Answer what they just said; bring in the earlier point only if it still matters.')
        : '',
      steer ? 'They said this while you were still working on their previous request. Keep going, fold this in, and answer both together in one spoken reply.' : '',
      ack ? 'A short "lemme think", "one sec" or "okay, lemme check" was already played the moment they stopped talking, so do not say another one of those: go straight into the answer, still said as talk ("oh, so...", "hmm, yeah..."), or into what you are checking.' : '',
      turbo ? 'When you search the web in this conversation, call web_search with mode "turbo": it answers in a fraction of a second. Use "fast" only when a turbo search found nothing useful or the query is not in English.' : '',
    ].filter(Boolean).join(' ')
  }

  const EFFORTS = new Set(['off', 'low', 'medium', 'high', 'max'])
  /** For each session whose effort Duet lowered for a voice turn: the effort it had before. */
  const effortBefore = new Map()
  /**
   * Think less on voice turns. dsh records a model choice per session, so a
   * voice turn records the lower effort and the next typed turn puts back what
   * was there. Its own selection API would also overwrite the profile default,
   * which this avoids by talking to the live agent directly.
   */
  function chooseEffort(sessionId, effort) {
    const model = ctx.agents.get(sessionId)?.model
    if (typeof model?.current !== 'function' || typeof model.select !== 'function') return false
    const now = model.current()
    if (now === undefined) return false
    let want
    if (effort !== undefined) {
      if (!effortBefore.has(sessionId)) effortBefore.set(sessionId, now.reasoningEffort)
      want = effort
    } else {
      if (!effortBefore.has(sessionId)) return true
      want = effortBefore.get(sessionId)
      effortBefore.delete(sessionId)
    }
    if (now.reasoningEffort === want) return true
    try {
      model.select({ provider: now.provider, model: now.model, ...(want === undefined ? {} : { reasoningEffort: want }) })
    } catch (error) {
      logger.warn(`duet: could not set reasoning effort ${want} (${error instanceof Error ? error.message : error})`)
    }
    return true
  }

  /**
   * Put a channel's rules in front of a message when the agent has not seen
   * their current text. Returns the text to send and a function to call once
   * it was accepted. dsh has no per-session instructions, so the rules live
   * in the conversation: sent once, and again after a change or a compaction.
   */
  function withRules(channel, text, { always = false, note } = {}) {
    const rules = (channel?.rules ?? '').trim()
    const wrap = body => `${RULES_START}\n${body}\n${RULES_END}\n\n${text}`
    if (channel === undefined || (!always && rules === (channel.rulesSent ?? '')) || (always && rules.length === 0)) {
      return { text: note === undefined ? text : wrap(note), delivered() {} }
    }
    const where = channel.main ? 'the main thread' : `the channel #${channel.name}`
    const body = rules.length > 0
      ? `Standing rules for ${where}, set by the person. Follow them in every reply here until they change. They replace any earlier rules for this place.\n\n${rules}`
      : `The earlier standing rules for ${where} no longer apply.`
    return {
      text: wrap(note === undefined ? body : `${body}\n\n${note}`),
      delivered() {
        if (always) return
        channel.rulesSent = rules
        void store.save()
      },
    }
  }

  // A compaction may drop the message that carried the rules; send them again.
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'compact/end') return
    const channel = store.channels.find(c => c.sessionId === session?.id)
    if (channel?.rulesSent === undefined) return
    channel.rulesSent = undefined
    void store.save()
  })

  /** Create a task with its own session and hand it the work. */
  async function startTask({ title, text, channelId, fromSessionId, clientTimeZone }) {
    const channel = store.channel(channelId)
      ?? store.channels.find(c => c.sessionId === fromSessionId)
      ?? await ensureMain()
    const sessionId = await host.createSession(`Duet task · ${title}`)
    const task = await store.addTask({ title, sessionId, channelId: channel.id })
    hub.broadcast('tasks', taskList())
    // A task works on its channel's behalf, so it starts with that channel's rules.
    await host.prompt(sessionId, withRules(channel, text, { always: true }).text, { clientTimeZone })
    return publicTask(task)
  }

  const isChannelSession = sessionId => store.channels.some(c => c.sessionId === sessionId)

  /**
   * One channel's agent hands an instruction to another channel. It starts a
   * turn there, and that channel's page shows it as a message from the first.
   */
  async function messageChannel({ fromSessionId, to, message }) {
    const from = store.channels.find(c => c.sessionId === fromSessionId)
    const wanted = String(to ?? '').trim().replace(/^#+/, '').toLowerCase()
    const target = ['everything', 'main'].includes(wanted)
      ? await ensureMain()
      : store.channels.find(c => !c.main && c.name.toLowerCase() === wanted)
    if (target === undefined) {
      const names = store.channels.filter(c => !c.main).map(c => `#${c.name}`).join(', ')
      throw new Error(`there is no channel #${wanted}. The channels are: Everything, ${names}`)
    }
    if (target.sessionId === fromSessionId) throw new Error('that is this channel; just do it here')
    const label = from === undefined || from.main ? 'Everything' : `#${from.name}`
    const ruled = withRules(target, `${HANDOFF}${label}]\n\n${message}`)
    await host.prompt(target.sessionId, ruled.text)
    ruled.delivered()
    return target.main ? 'Everything' : `#${target.name}`
  }
  /** Create a channel, from the page or from the agent. Names are unique, ignoring case. */
  async function createChannel({ name: rawName, firstMessage, rules }) {
    const channelName = String(rawName ?? '').trim().replace(/^#+/, '').slice(0, 60)
    if (channelName.length === 0) throw new Error('name is required')
    const existing = store.channels.find(c => c.name.toLowerCase() === channelName.toLowerCase())
    if (existing !== undefined) return { channel: publicChannel(existing), existing: true }
    const sessionId = await host.createSession(`Duet · ${channelName}`)
    const channel = await store.addChannel({ name: channelName, sessionId })
    if (typeof rules === 'string' && rules.trim().length > 0) await store.updateChannel(channel.id, { rules: rules.trim().slice(0, MAX_RULES) })
    taskTool.refresh(sessionId)
    pushChannels()
    if (firstMessage !== undefined) {
      const ruled = withRules(channel, firstMessage)
      await host.prompt(sessionId, ruled.text)
      ruled.delivered()
    }
    return { channel: publicChannel(channel), existing: false }
  }

  /**
   * Something the channel's agent should know at its next turn, such as the
   * person's answer to a card. It rides in front of their next message; it
   * does not start a turn by itself.
   */
  function tellChannel(channelId, line) {
    const channel = store.channel(channelId)
    if (channel === undefined) return
    channel.notes = [...(channel.notes ?? []), line].slice(-8)
    void store.save()
  }
  /** The person's time zone as their page last reported it; the host's own until then. */
  const timeZone = () => store.state.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  function noteTimeZone(value) {
    if (typeof value !== 'string' || value.length === 0 || value === store.state.timeZone) return
    store.state.timeZone = value
    void store.save()
  }

  /** Schedule an instruction that arrives in a channel on its own. */
  async function addRoutine({ title, prompt, time, days, channelId, clientTimeZone }) {
    noteTimeZone(clientTimeZone)
    const channel = store.channel(channelId) ?? await ensureMain()
    const entry = await host.invoke('schedule', 'create', {
      request: {
        title: String(title).trim().slice(0, 120),
        prompt,
        timing: timing({ time, days, timeZone: timeZone() }),
        target: { kind: 'session', sessionId: channel.sessionId },
      },
    })
    pushRev()
    return entry
  }

  const suggestions = createSuggestions({
    store, tracker, startTask, createChannel, addRoutine, timeZone, tellChannel,
    onChange: () => hub.broadcast('suggestions', suggestions.list()),
  })

  const isTaskSession = sessionId => store.taskBySession(sessionId) !== undefined

  // The "Now" bar. The agent reads the calendar in a session of its own, so
  // the refreshes never show in a conversation; the page does the counting.
  let scheduleRun // { sessionId, since } while a refresh turn runs
  const schedule = createSchedule({
    store,
    timeZone,
    channelByName: name => store.channels.find(c => c.name.toLowerCase() === name.toLowerCase()),
    onChange: () => pushSchedule(),
  })
  const scheduleView = () => ({ ...schedule.view(), refreshing: scheduleRun !== undefined, autoRefresh: store.state.scheduleAutoRefresh === true })
  const pushSchedule = () => hub.broadcast('schedule', scheduleView())
  const isScheduleSession = sessionId => sessionId !== undefined && store.state.scheduleSession?.id === sessionId
  const localDay = time => new Intl.DateTimeFormat('en-CA', { timeZone: timeZone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(time)
  const localHour = time => Number(new Intl.DateTimeFormat('en-US', { timeZone: timeZone(), hour: 'numeric', hourCycle: 'h23' }).format(time))

  async function refreshSchedule() {
    if (scheduleRun !== undefined && Date.now() - scheduleRun.since < 10 * 60_000) return false
    const today = localDay(Date.now())
    // A fresh session each day keeps the calendar reads from piling up in one context.
    let session = store.state.scheduleSession
    if (session?.day !== today) {
      session = { id: await host.createSession('Duet · schedule'), day: today }
      store.state.scheduleSession = session
      await store.save()
      taskTool.refresh(session.id)
    }
    const channels = store.channels.filter(c => !c.main)
      .map(c => `- ${c.name}${c.rules ? `: ${c.rules.replace(/\s+/g, " ").slice(0, 4000)}` : ''}`).join('\n')
    scheduleRun = { sessionId: session.id, since: Date.now() }
    pushSchedule()
    const tomorrow = localDay(Date.now() + 24 * 3600_000)
    await host.prompt(session.id, [
      `Read the person's calendar for ${today} and ${tomorrow} (time zone ${timeZone()}), then call set_schedule once with every event in those two days that they attend.`,
      'If a calendar read fails with a DLP or policy error, read the day in smaller windows (a few hours, then one hour) and skip only the window that still fails.',
      'Leave out declined events, focus time, working-location and out-of-office blocks. Give the join link and location when the event has them.',
      channels.length > 0 ? `Their Duet channels, to fill in "channel" when a meeting clearly belongs to one:\n${channels}` : '',
      'Do nothing else. Do not write files or message anyone. When set_schedule has saved, reply with one word: Done.',
    ].filter(Boolean).join('\n\n'), { clientTimeZone: timeZone() }).catch(error => {
      scheduleRun = undefined
      pushSchedule()
      throw error
    })
    return true
  }

  ctx.on('session/event', (session, event) => {
    if (scheduleRun === undefined || session?.id !== scheduleRun.sessionId || event?.type !== 'turn/end') return
    scheduleRun = undefined
    pushSchedule()
  })

  // Refresh when the saved schedule is from another day or over three hours
  // old, during waking hours only. Behind the person's settings flag
  // (off unless they turn it on): a read runs an agent session over their
  // calendar, so it should not happen on its own by default.
  let lastAttempt = 0
  ctx.effect(() => {
    const check = () => {
      if (store.state.scheduleAutoRefresh !== true) return
      const now = Date.now()
      const hour = localHour(now)
      const saved = schedule.updatedAt()
      const stale = saved === 0 || localDay(saved) !== localDay(now) || now - saved > 3 * 3600_000
      if (!stale || hour < 7 || hour >= 21 || now - lastAttempt < 30 * 60_000) return
      lastAttempt = now
      refreshSchedule().catch(error => logger.warn(`duet: schedule refresh failed (${host.failure(error).message})`))
    }
    const first = setTimeout(check, 60_000)
    const timer = setInterval(check, 5 * 60_000)
    return () => { clearTimeout(first); clearInterval(timer) }
  }, 'duet: schedule refresh')

  const taskTool = await registerTaskTool(ctx, { isChannelSession, isTaskSession, isScheduleSession, startTask, createChannel, messageChannel, alert, tracker, suggestions, ownerOf, schedule }).catch(error => {
    // Chat still works without it; tasks can be added from the Tasks tab.
    logger.warn(`duet: start_task tool unavailable (${error instanceof Error ? error.message : String(error)})`)
    return { refresh() {} }
  })

  /** dsh's schedule catalog, narrowed to live schedules that deliver into a Duet thread. */
  async function routineList() {
    const entries = await host.invoke('schedule', 'catalog', {})
    return (Array.isArray(entries) ? entries : [])
      .map(entry => ({ entry, owner: ownerOf(entry?.target?.sessionId) }))
      .filter(({ entry, owner }) => owner !== undefined && entry.status !== 'ended')
      .map(({ entry, owner }) => ({
        id: entry.id,
        title: entry.title,
        prompt: entry.prompt,
        status: entry.status,
        when: describeEntryTiming(entry),
        nextAt: entry.status === 'active' ? entry.scheduledAt : undefined,
        lastAt: entry.lastDelivery?.deliveredAt,
        ...owner,
      }))
  }

  /**
   * Starter routines added before their wording changed keep the old
   * instruction, so bring them up to date once per start. One whose
   * instruction no longer begins the way a starter does was rewritten by the
   * person and is left alone.
   */
  let startersFresh = false
  /** Kind prefix of a routine idea that came from a chat card. */
  const IDEA = 'idea:'
  async function refreshStarters() {
    if (startersFresh) return
    startersFresh = true
    const added = store.state.starters ?? {}
    const entries = await host.invoke('schedule', 'catalog', {})
    for (const [key, id] of Object.entries(added)) {
      const starter = starterOf(key)
      if (starter === undefined) continue
      const entry = (Array.isArray(entries) ? entries : []).find(e => e?.id === id && e.status !== 'ended')
      const lead = starter.prompt.slice(0, starter.prompt.indexOf('.') + 1)
      if (entry === undefined || entry.prompt === starter.prompt || !String(entry.prompt).startsWith(lead)) continue
      await host.invoke('schedule', 'edit', { request: { id: entry.id, action: 'update', patch: { prompt: starter.prompt } } })
    }
  }

  /** After a host restart a task may still say `working` with no turn running. */
  let reconciled = false
  async function reconcileTasks() {
    if (reconciled) return
    reconciled = true
    await Promise.all(store.tasks.filter(t => t.status === 'working').map(async task => {
      const state = await host.state(task.sessionId).catch(() => undefined)
      if (state?.running !== true) patchTask(task.id, { status: 'review' })
    }))
  }

  // Tool calls seen on Duet sessions, so an approval card can show the action
  // being decided. Bounded: only the most recent calls matter.
  const recentCalls = new Map()
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'tool/call' || ownerOf(session?.id) === undefined) return
    recentCalls.set(`${session.id}:${event.data.callId}`, toolLabel(event.data.name, event.data.arguments))
    if (recentCalls.size > 200) recentCalls.delete(recentCalls.keys().next().value)
  })

  const approvals = createApprovals({
    ownerOf,
    labelFor: (sessionId, callId) => recentCalls.get(`${sessionId}:${callId}`),
    onChange: () => {
      const list = approvals.list()
      hub.broadcast('approvals', list)
      for (const approval of list) {
        if (announcedApprovals.has(approval.id)) continue
        announcedApprovals.add(approval.id)
        notify({
          title: 'Needs your OK',
          body: approval.action,
          tag: `approval:${approval.id}`,
          target: approval.taskId !== undefined ? { kind: 'task', id: approval.taskId } : { kind: 'channel', id: approval.channelId },
        })
      }
    },
  })
  ctx.on('approval/request', approvals.answer, { prepend: true })
  ctx.effect(() => () => approvals.dispose(), 'duet: pending approvals')

  /** The main thread exists from the first visit; channels are added by the user. */
  let mainPromise
  function ensureMain() {
    const existing = store.channels.find(c => c.main)
    if (existing !== undefined) return Promise.resolve(existing)
    mainPromise ??= (async () => {
      const sessionId = await host.createSession('Duet')
      const channel = await store.addChannel({ name: MAIN_CHANNEL, sessionId, main: true })
      taskTool.refresh(sessionId)
      pushChannels()
      return channel
    })().finally(() => { mainPromise = undefined })
    return mainPromise
  }


  /** Message, stream, cancel and state routes for anything backed by a session. */
  function threadRoutes(kind, find) {
    const withThread = handler => async (req, res, [id]) => {
      const thread = find(id)
      if (thread === undefined) return sendJson(res, 404, { error: 'not found' })
      await handler(req, res, thread)
    }
    return {
      [`GET ${kind}/:id/events`]: withThread(async (req, res, thread) => {
        const sse = openSse(req, res)
        try {
          // `?raw=1` passes dsh's frames through untouched, for development.
          const raw = new URL(req.url, 'http://duet.invalid').searchParams.get('raw') === '1'
          // Which routine a scheduled instruction came from, by its prompt; looked up again when one is new.
          let routines = kind === 'channels' ? await routineList().catch(() => []) : []
          const routineOf = ({ id, prompt }) => {
            const found = routines.find(r => r.id === id)
              ?? routines.find(r => typeof r.prompt === 'string' && r.prompt.length > 0 && (prompt === r.prompt || prompt.includes(r.prompt.slice(0, 160))))
            if (found === undefined && kind === 'channels') void routineList().then(list => { routines = list }).catch(() => {})
            return found === undefined ? undefined : { id: found.id, title: found.title, when: found.when }
          }
          await host.follow(thread.sessionId, sse.signal, frame => {
            const compact = raw ? frame : compactFrame(frame, routineOf)
            if (compact !== undefined) sse.send('frame', compact)
          }, { maxMessages: 60 })
        } catch (error) {
          if (!sse.signal.aborted) sse.send('failure', host.failure(error))
        } finally {
          sse.end()
        }
      }),
      [`POST ${kind}/:id/messages`]: withThread(async (req, res, thread) => {
        const body = await readJson(req)
        const text = typeof body.text === 'string' ? body.text.trim() : ''
        if (text.length === 0) return sendJson(res, 400, { error: 'text is required' })
        const voice = body.voice === true
        noteTimeZone(body.timeZone)
        // What happened in the app since the agent's last turn here, such as answered cards.
        const news = kind === 'channels' && thread.notes?.length > 0 ? thread.notes : undefined
        const ruled = withRules(kind === 'channels' ? thread : undefined, text, {
          note: [voice ? voiceNote({
            ack: body.ack === true,
            turbo: body.turbo === true,
            // What of the interrupted reply they heard, kept short and on one line.
            cutIn: typeof body.cutIn === 'string' ? body.cutIn.replace(/\s+/g, ' ').replace(/"/g, "'").slice(-600) : undefined,
            steer: body.mode === 'steer',
          }) : '', news === undefined ? '' : `Since your last reply here: ${news.join(' ')}`].filter(Boolean).join('\n\n') || undefined,
        })
        // A voice turn may think less; any other turn gets its usual effort back.
        const effort = voice && EFFORTS.has(body.effort) ? body.effort : undefined
        const chosen = chooseEffort(thread.sessionId, effort)
        const receipt = await host.prompt(thread.sessionId, ruled.text, {
          requestId: typeof body.requestId === 'string' && /^[\w-]{8,64}$/.test(body.requestId) ? body.requestId : undefined,
          mode: body.mode,
          clientTimeZone: typeof body.timeZone === 'string' ? body.timeZone : undefined,
        })
        ruled.delivered()
        if (news !== undefined) {
          thread.notes = (thread.notes ?? []).filter(line => !news.includes(line))
          void store.save()
        }
        // A session with no live agent yet gets one from the prompt; choose its effort now.
        if (!chosen) chooseEffort(thread.sessionId, effort)
        sendJson(res, 202, receipt)
      }),
      [`POST ${kind}/:id/cancel`]: withThread(async (_req, res, thread) => {
        await host.cancel(thread.sessionId)
        sendJson(res, 202, { ok: true })
      }),
      [`GET ${kind}/:id/state`]: withThread(async (_req, res, thread) => {
        sendJson(res, 200, await host.state(thread.sessionId))
      }),
    }
  }

  /** @type {Record<string, (req: any, res: any, params: string[]) => Promise<void>>} */
  const routes = {
    'GET bootstrap': async (_req, res) => {
      await ensureMain()
      sendJson(res, 200, {
        channels: channelList(),
        machine: { hostname: hostname(), platform: process.platform, user: userInfo().username },
      })
    },

    'POST channels': async (req, res) => {
      const body = await readJson(req)
      if (typeof body.name !== 'string' || body.name.trim().length === 0) return sendJson(res, 400, { error: 'name is required' })
      const result = await createChannel({ name: body.name })
      if (result.existing) return sendJson(res, 409, { error: `#${result.channel.name} already exists` })
      sendJson(res, 201, { channel: result.channel })
    },

    // The person has read this channel up to `at` (a reply's lastAt), on any device.
    'POST channels/:id/seen': async (req, res, [id]) => {
      const body = await readJson(req)
      const channel = store.channel(id)
      if (channel === undefined) return sendJson(res, 404, { error: 'no such channel' })
      if (typeof body.at !== 'number' || !Number.isFinite(body.at)) return sendJson(res, 400, { error: 'at must be a time in milliseconds' })
      const at = Math.min(body.at, Date.now())
      if (at > (channel.seenAt ?? 0)) {
        channel.seenAt = at
        void store.save()
        pushChannels()
      }
      sendJson(res, 200, { channel: publicChannel(channel) })
    },
    'GET schedule': async (_req, res) => sendJson(res, 200, scheduleView()),
    // The person asked for a fresh read now.
    'POST schedule/refresh': async (_req, res) => {
      lastAttempt = Date.now()
      const started = await refreshSchedule()
      sendJson(res, 202, { started })
    },
    // The settings flag for the automatic calendar read.
    'POST schedule/auto-refresh': async (req, res) => {
      const body = await readJson(req)
      if (typeof body.on !== 'boolean') return sendJson(res, 400, { error: 'on must be true or false' })
      store.state.scheduleAutoRefresh = body.on
      await store.save()
      pushSchedule()
      if (body.on) {
        lastAttempt = Date.now()
        void refreshSchedule().catch(error => logger.warn(`duet: schedule refresh failed (${host.failure(error).message})`))
      }
      sendJson(res, 200, { autoRefresh: body.on })
    },
    'PATCH channels/:id': async (req, res, [id]) => {
      const body = await readJson(req)
      const current = store.channel(id)
      if (current === undefined) return sendJson(res, 404, { error: 'no such channel' })
      const patch = {}
      if (body.name !== undefined) {
        const channelName = typeof body.name === 'string' ? body.name.trim().replace(/^#+/, '').slice(0, 60) : ''
        if (channelName.length === 0) return sendJson(res, 400, { error: 'name must not be empty' })
        if (current.main) return sendJson(res, 400, { error: 'the main thread cannot be renamed' })
        if (store.channels.some(c => c.id !== id && c.name.toLowerCase() === channelName.toLowerCase())) {
          return sendJson(res, 409, { error: `#${channelName} already exists` })
        }
        patch.name = channelName
      }
      if (body.rules !== undefined) {
        if (typeof body.rules !== 'string' || body.rules.length > MAX_RULES) return sendJson(res, 400, { error: `rules must be text of at most ${MAX_RULES} characters` })
        patch.rules = body.rules.trim()
      }
      const channel = await store.updateChannel(id, patch)
      pushChannels()
      sendJson(res, 200, { channel: publicChannel(channel) })
    },

    'DELETE channels/:id': async (_req, res, [id]) => {
      const channel = store.channel(id)
      if (channel === undefined) return sendJson(res, 404, { error: 'no such channel' })
      if (channel.main) return sendJson(res, 400, { error: 'the main thread cannot be removed' })
      // The session itself is kept; it stays reachable from the stock UI.
      await store.removeChannel(id)
      runningChannels.delete(id)
      pushChannels()
      sendJson(res, 200, { ok: true })
    },

    ...threadRoutes('channels', id => store.channel(id)),
    ...threadRoutes('tasks', id => store.task(id)),

    'GET tasks': async (_req, res) => {
      await reconcileTasks()
      sendJson(res, 200, { tasks: taskList() })
    },

    'POST tasks': async (req, res) => {
      const body = await readJson(req)
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text.length === 0) return sendJson(res, 400, { error: 'text is required' })
      const task = await startTask({
        title: clip(typeof body.title === 'string' && body.title.trim().length > 0 ? body.title : text, 90),
        text,
        channelId: body.channelId,
        clientTimeZone: typeof body.timeZone === 'string' ? body.timeZone : undefined,
      })
      sendJson(res, 201, { task })
    },

    'POST tasks/:id/status': async (req, res, [id]) => {
      const body = await readJson(req)
      if (body.status !== 'done' && body.status !== 'review') return sendJson(res, 400, { error: 'status must be done or review' })
      if (store.task(id) === undefined) return sendJson(res, 404, { error: 'no such task' })
      patchTask(id, { status: body.status })
      sendJson(res, 200, { task: publicTask(store.task(id)) })
    },

    'DELETE tasks/:id': async (_req, res, [id]) => {
      // The session itself is kept; it stays reachable from the stock UI.
      if (!await store.removeTask(id)) return sendJson(res, 404, { error: 'no such task' })
      hub.broadcast('tasks', taskList())
      sendJson(res, 200, { ok: true })
    },

    // Tracked items: lines to keep in view. The list itself travels on the stream.
    'PATCH items/:id': async (req, res, [id]) => {
      const body = await readJson(req)
      // An empty due from the page clears the date; a missing one leaves it alone.
      const item = await tracker.update(id, { title: body.title, due: body.due === null ? '' : body.due, note: body.note, done: body.done, critical: body.critical })
      if (item === undefined) return sendJson(res, 404, { error: 'no such item' })
      sendJson(res, 200, { item })
    },

    'DELETE items/:id': async (_req, res, [id]) => {
      if (!await tracker.remove(id)) return sendJson(res, 404, { error: 'no such item' })
      sendJson(res, 200, { ok: true })
    },

    // Hand a tracked item to the agent: it becomes a task, and stays tracked until checked off.
    'POST items/:id/task': async (req, res, [id]) => {
      const body = await readJson(req)
      const item = tracker.get(id)
      if (item === undefined) return sendJson(res, 404, { error: 'no such item' })
      const text = [
        item.title,
        item.due === undefined ? '' : `It is due ${item.due}.`,
        item.source.length > 0 ? `It came from ${item.source}.` : '',
        item.note,
        'Do as much of this as you can yourself. Put any finished file in made/. End with what is done and what is still left for the person.',
      ].filter(Boolean).join('\n\n')
      const task = await startTask({
        title: clip(item.title, 90),
        text,
        channelId: item.channelId,
        clientTimeZone: typeof body.timeZone === 'string' ? body.timeZone : undefined,
      })
      await tracker.update(item.id, { taskId: task.id })
      sendJson(res, 201, { task })
    },

    // The person's answer to a card. Accepting a "do" card starts its task.
    'POST suggestions/:id': async (req, res, [id]) => {
      const body = await readJson(req)
      if (!['accept', 'dismiss', 'later'].includes(body.decision)) return sendJson(res, 400, { error: 'decision must be accept, dismiss or later' })
      const result = await suggestions.decide(id, body.decision, {
        clientTimeZone: typeof body.timeZone === 'string' ? body.timeZone : undefined,
        time: typeof body.time === 'string' ? body.time : undefined,
      })
      if (result === undefined) return sendJson(res, 404, { error: 'this suggestion is no longer waiting' })
      sendJson(res, 200, result)
    },

    'GET routines': async (_req, res) => {
      await refreshStarters().catch(error => {
        startersFresh = false
        logger.warn(`duet: starter routines not refreshed (${error instanceof Error ? error.message : String(error)})`)
      })
      sendJson(res, 200, { routines: await routineList() })
    },

    // Routines offered for one tap. One that is already scheduled is marked, not offered twice.
    // A channel other than the main one also gets its own digest, offered first.
    'GET routines/starters': async (req, res) => {
      const live = new Set((await routineList()).map(r => r.id))
      const added = store.state.starters ?? {}
      const channel = store.channel(new URL(req.url, 'http://duet.invalid').searchParams.get('channel') ?? '')
      const own = channel !== undefined && !channel.main
        ? [{ ...CHANNEL_STARTER, kind: `${CHANNEL_STARTER.kind}:${channel.id}`, title: `#${channel.name} digest` }]
        : []
      // Routines the agent offered in chat and the person kept for later come first: they were made for them.
      const fromChat = suggestions.routineIdeas(own.length > 0 ? channel.id : undefined).map(s => ({
        kind: `${IDEA}${s.id}`, title: s.title, about: s.why.length > 0 ? s.why : s.detail ?? '', time: s.time, days: s.days, added: false, fromChat: true,
        channelId: s.channelId,
      }))
      sendJson(res, 200, {
        starters: [...fromChat, ...[...own, ...STARTERS].map(({ kind, title, about, time, days }) => ({ kind, title, about, time, days, added: live.has(added[kind]) }))],
      })
    },

    'POST routines/starters': async (req, res) => {
      const body = await readJson(req)
      // An idea kept from a chat card: adding it is accepting that card, in its own channel.
      if (typeof body.kind === 'string' && body.kind.startsWith(IDEA)) {
        const result = await suggestions.decide(body.kind.slice(IDEA.length), 'accept', {
          clientTimeZone: typeof body.timeZone === 'string' ? body.timeZone : undefined,
          time: typeof body.time === 'string' ? body.time : undefined,
        })
        if (result === undefined) return sendJson(res, 404, { error: 'that idea is no longer there' })
        return sendJson(res, 201, { routines: await routineList() })
      }
      const starter = starterOf(body.kind ?? '')
      if (starter === undefined) return sendJson(res, 404, { error: 'no such routine' })
      // A channel digest belongs to the channel its key names, wherever it was added from.
      const digestOf = starter === CHANNEL_STARTER ? store.channel(String(body.kind).slice(CHANNEL_STARTER.kind.length + 1)) : undefined
      if (starter === CHANNEL_STARTER && (digestOf === undefined || digestOf.main)) return sendJson(res, 404, { error: 'no such channel' })
      const entry = await addRoutine({
        title: digestOf !== undefined ? `#${digestOf.name} digest` : starter.title,
        prompt: starter.prompt,
        time: typeof body.time === 'string' && body.time.length > 0 ? body.time : starter.time,
        days: starter.days,
        channelId: digestOf?.id ?? body.channelId,
        clientTimeZone: typeof body.timeZone === 'string' ? body.timeZone : undefined,
      })
      store.state.starters = { ...(store.state.starters ?? {}), [body.kind]: entry?.id }
      await store.save()
      sendJson(res, 201, { routines: await routineList() })
    },

    'POST routines/:id': async (req, res, [id]) => {
      const body = await readJson(req)
      // Only schedules that deliver into a Duet thread can be changed from here.
      if (!(await routineList()).some(r => r.id === id)) return sendJson(res, 404, { error: 'no such routine' })
      switch (body.action) {
        case 'pause':
        case 'resume':
          await host.invoke('schedule', 'edit', { request: { id, action: 'update', patch: { active: body.action === 'resume' } } })
          break
        case 'run':
          await host.invoke('schedule', 'run', { request: { id } })
          break
        case 'delete':
          await host.invoke('schedule', 'edit', { request: { id, action: 'delete' } })
          break
        default:
          return sendJson(res, 400, { error: 'action must be pause, resume, run or delete' })
      }
      pushRev()
      sendJson(res, 200, { routines: await routineList() })
    },

    // A file the person attaches to a message. It lands in the workspace's
    // inbox/ folder, where the agent can read it like any other file.
    'POST uploads': async (req, res) => {
      const given = new URL(req.url, 'http://duet.invalid').searchParams.get('name') ?? 'file'
      // Keep the name recognisable but inert: no path parts, no leading dot.
      const safe = given.normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '-').replace(/^\.+/, '').slice(-80) || 'file'
      const bytes = await readBytes(req, MAX_UPLOAD)
      if (bytes.length === 0) return sendJson(res, 400, { error: 'the file is empty' })
      const name = `${Date.now().toString(36)}-${safe}`
      await mkdir(join(workspacePath, 'inbox'), { recursive: true })
      await writeFile(join(workspacePath, 'inbox', name), bytes, { flag: 'wx', mode: 0o600 })
      sendJson(res, 201, { path: `inbox/${name}`, name: given, size: bytes.length })
    },

    // Dictation uses Parakeet on this Mac when it can, otherwise dsh's speech
    // service with whatever recogniser the profile selected. The recording is
    // not stored anywhere by Duet.
    'GET dictation': async (_req, res) => {
      // The speech plugins are optional; without them and Parakeet the mic stays off.
      const catalog = await host.invoke('speech', 'catalog', {}).catch(() => undefined)
      const provider = (catalog?.providers ?? []).find(p => p.id === catalog.defaultProvider) ?? (catalog?.providers ?? [])[0]
      const cloud = await cloudListener.available()
      const listeners = [...(parakeet?.supported ? ['parakeet'] : []), ...(cloud ? ['cloud'] : []), ...(provider !== undefined ? ['dsh'] : [])]
      sendJson(res, 200, {
        available: listeners.length > 0,
        listeners,
        provider: parakeet?.supported ? 'parakeet' : provider?.id,
        maxSeconds: parakeet?.supported || cloud ? 120 : catalog?.maxDurationSeconds,
        maxBytes: parakeet?.supported || cloud ? 16 * 1024 * 1024 : catalog?.maxAudioBytes,
      })
    },

    'POST dictation': async (req, res) => {
      const wav = await readBytes(req, 16 * 1024 * 1024)
      if (wav.length < 44) return sendJson(res, 400, { error: 'the recording is empty' })
      // The page says which recogniser the person chose; Parakeet unless they
      // picked the cloud or dsh's. When the cloud fails, Parakeet stands in.
      const params = new URL(req.url ?? '/', 'http://duet.invalid').searchParams
      const listener = params.get('listener')
      if (listener === 'cloud') {
        const text = await cloudListener.transcribe(wav, { terms: parseTerms(params.get('terms')) })
        if (text !== undefined) return sendJson(res, 200, { text })
      }
      const local = listener === 'dsh' ? undefined : await parakeet?.transcribe(wav)
      if (local !== undefined) return sendJson(res, 200, { text: local.trim() })
      const result = await host.invoke('speech', 'transcribe', { request: { audioBase64: wav.toString('base64') } })
      sendJson(res, 200, { text: typeof result?.text === 'string' ? result.text.trim() : '' })
    },

    // Voice mode: speak a reply. Raw 16-bit mono PCM; the header gives the rate.
    'POST speech': async (req, res) => {
      const body = await readJson(req)
      if (typeof body.text !== 'string' || body.text.trim().length === 0) return sendJson(res, 400, { error: 'text is required' })
      const abort = new AbortController()
      res.on('close', () => { if (!res.writableEnded) abort.abort() })
      const speed = typeof body.speed === 'number' && body.speed >= 0.5 && body.speed <= 2 ? body.speed : undefined
      const voice = typeof body.voice === 'string' && /^[A-Za-z]{2,20}_v3\.1$/.test(body.voice) ? body.voice : undefined
      const audio = await speaker.speak(body.text, abort.signal, { voice, speed })
      if (audio === 'nothing') { res.statusCode = 204; return void res.end() }
      // No voice on this machine; the page uses the device's own.
      if (audio === undefined) return sendJson(res, 501, { error: 'this computer has no voice' })
      res.statusCode = 200
      res.setHeader('content-type', 'application/octet-stream')
      res.setHeader('x-sample-rate', String(audio.rate))
      // Which voice answered: a cloud model, 'provider' or 'system'. For checking fallbacks.
      res.setHeader('x-voice-source', audio.source)
      res.setHeader('cache-control', 'no-store')
      if (audio.pcm !== undefined) {
        res.setHeader('content-length', String(audio.pcm.length))
        return void res.end(audio.pcm)
      }
      // Pass the cloud voice on as it arrives: the page starts playing at the first bytes.
      res.setHeader('x-accel-buffering', 'no')
      res.flushHeaders()
      try {
        for await (const chunk of audio.stream) {
          if (abort.signal.aborted) break
          res.write(chunk)
        }
      } catch (error) {
        if (!abort.signal.aborted) logger.warn(`duet: cloud voice stopped mid-sentence (${error instanceof Error ? error.message : error})`)
      }
      res.end()
    },

    'GET push': async (_req, res) => {
      sendJson(res, 200, { publicKey: push.publicKey, devices: push.count })
    },

    'POST push/subscribe': async (req, res) => {
      const body = await readJson(req)
      if (!await push.subscribe(body.endpoint)) {
        let where = 'unreadable'
        try { where = new URL(body.endpoint).hostname } catch {}
        logger.warn(`duet: refused a push subscription at ${where}`)
        return sendJson(res, 400, { error: `this browser's push service (${where}) is not supported yet` })
      }
      sendJson(res, 200, { devices: push.count })
    },

    'POST push/unsubscribe': async (req, res) => {
      const body = await readJson(req)
      if (typeof body.endpoint === 'string') await push.unsubscribe(body.endpoint)
      sendJson(res, 200, { devices: push.count })
    },

    // An open page went to the background or came back.
    'POST presence': async (req, res) => {
      const body = await readJson(req)
      if (typeof body.page !== 'string') return sendJson(res, 400, { error: 'page is required' })
      sendJson(res, 200, { known: hub.setVisible(body.page, body.visible !== false) })
    },

    'POST push/test': async (_req, res) => {
      pendingNotes = [...pendingNotes, { id: randomUUID(), title: 'Duet', body: 'Notifications are working on this device.', tag: 'duet-test', time: Date.now() }].slice(-5)
      const devices = push.count
      sendJson(res, 200, { sent: await push.wake(), devices })
    },

    // Collected by the service worker after a push woke it.
    'GET notifications/pending': async (_req, res) => {
      const notifications = pendingNotes
      pendingNotes = []
      sendJson(res, 200, { notifications })
    },

    'GET remote': async (_req, res) => {
      const { base: _base, ...status } = await remote.status()
      sendJson(res, 200, status)
    },

    'POST remote': async (req, res) => {
      const body = await readJson(req)
      if (typeof body.on !== 'boolean') return sendJson(res, 400, { error: 'on must be true or false' })
      await (body.on ? remote.enable() : remote.disable())
      const { base: _base, ...status } = await remote.status()
      sendJson(res, 200, status)
    },

    // The address a phone scans. It carries a sign-in code, so it is only
    // produced when the person asks to see it.
    'GET remote/link': async (_req, res) => {
      const status = await remote.status()
      if (status.state !== 'on') return sendJson(res, 409, { error: 'phone access is off' })
      const entries = []
      ctx.emit(ctx.webServer, 'webserver/entry-url', `${status.base}/`, entries)
      const code = entries.length === 0 ? '' : new URL(entries[0].url).search.slice(1)
      sendJson(res, 200, { url: status.url, signInUrl: code.length === 0 ? undefined : `${status.base}${base}/enter#${code}` })
    },

    // Connectors are dsh's MCP servers. Duet shows their state and can
    // reconnect one; adding and signing in stays in the dsh app's settings.
    'GET connectors': async (_req, res) => {
      const manager = ctx.get('mcpManager')
      if (manager === undefined) return sendJson(res, 200, { available: false, connectors: [] })
      sendJson(res, 200, {
        available: true,
        connectors: manager.list().map(server => ({
          name: server.name,
          state: server.status?.state ?? 'unknown',
          error: typeof server.status?.lastError === 'string' ? clip(server.status.lastError, 200) : undefined,
          tools: Array.isArray(server.status?.tools) ? server.status.tools.length : server.status?.toolCount,
          needsSignIn: server.authorization !== undefined,
        })),
      })
    },

    'POST connectors/:name/restart': async (_req, res, [name]) => {
      const manager = ctx.get('mcpManager')
      if (manager === undefined || !manager.list().some(server => server.name === name)) return sendJson(res, 404, { error: 'no such connector' })
      await manager.restart(name)
      sendJson(res, 200, { ok: true })
    },

    'GET computer': async (_req, res) => {
      sendJson(res, 200, {
        machine: await computer.machine(),
        active: [...activeSteps].map(([sessionId, step]) => ({ ...step, owner: describeOwner(sessionId) })).filter(a => a.owner !== undefined),
        jobs: computer.jobList(),
        files: (await files.list()).filter(file => !file.path.startsWith('made/')).slice(0, 40),
      })
    },

    'GET jobs/:id/output': async (_req, res, [id]) => {
      const result = computer.output(id)
      if (result === undefined) return sendJson(res, 404, { error: 'no such job' })
      sendJson(res, 200, result)
    },

    'POST jobs/:id/stop': async (_req, res, [id]) => {
      const result = computer.stop(id)
      if (result === undefined) return sendJson(res, 404, { error: 'no such job' })
      sendJson(res, 200, { result })
    },

    'GET files/file': async (req, res) => {
      const params = new URL(req.url, 'http://x').searchParams
      if (!await files.send(res, params.get('path'), { download: params.get('download') === '1' })) {
        sendJson(res, 404, { error: 'no such file' })
      }
    },

    'GET made': async (_req, res) => {
      const owners = store.state.madeOwners ?? {}
      const makers = store.state.madeTasks ?? {}
      sendJson(res, 200, {
        files: (await made.list()).map(file => ({
          ...file,
          channelId: owners[file.path],
          // Only while that task is still in the list: a removed one has no thread to open.
          taskId: store.task(makers[file.path]) === undefined ? undefined : makers[file.path],
        })),
      })
    },

    'GET made/file': async (req, res) => {
      const params = new URL(req.url, 'http://duet.invalid').searchParams
      if (!await made.send(res, params.get('path'), { download: params.get('download') === '1' })) {
        sendJson(res, 404, { error: 'no such file' })
      }
    },

    'GET stream': async (req, res) => {
      const sse = openSse(req, res)
      const params = new URL(req.url, 'http://duet.invalid').searchParams
      const page = { id: params.get('page') ?? undefined, visible: params.get('visible') !== '0' }
      // Sent again on every reconnect, so a page that slept catches up by itself.
      hub.add(sse, [['channels', channelList()], ['approvals', approvals.list()], ['tasks', taskList()], ['items', tracker.list()], ['suggestions', suggestions.list()], ['schedule', scheduleView()], ['rev', Date.now()]], page)
      await new Promise(resolve => sse.signal.addEventListener('abort', resolve, { once: true }))
    },

    'POST approvals/:id': async (req, res, [id]) => {
      const body = await readJson(req)
      if (body.decision !== 'allow' && body.decision !== 'reject') return sendJson(res, 400, { error: 'decision must be allow or reject' })
      if (!approvals.decide(id, body.decision === 'allow')) return sendJson(res, 404, { error: 'this request is no longer waiting' })
      sendJson(res, 200, { ok: true })
    },

  }

  const compiled = Object.entries(routes).map(([key, handler]) => {
    const [method, pattern] = key.split(' ')
    const regex = new RegExp(`^${pattern.replace(/:[a-z]+/g, '([^/]+)')}$`)
    return { method, regex, handler }
  })

  async function handleApi(req, res, path) {
    const candidates = compiled.filter(route => route.regex.test(path))
    if (candidates.length === 0) return sendJson(res, 404, { error: 'not found' })
    const route = candidates.find(r => r.method === req.method)
    if (route === undefined) return sendJson(res, 405, { error: 'method not allowed' })
    // A state-changing request must come from this app's own page: a JSON
    // content type cannot be sent cross-site without a CORS preflight.
    // An upload is raw bytes; that content type needs a preflight as well.
    const wanted = RAW_ROUTES.has(path) ? 'application/octet-stream' : 'application/json'
    if (req.method !== 'GET' && !String(req.headers['content-type'] ?? '').startsWith(wanted)) {
      return sendJson(res, 415, { error: `${wanted} required` })
    }
    try {
      await route.handler(req, res, route.regex.exec(path).slice(1).map(decodeURIComponent))
    } catch (error) {
      const failure = host.failure(error)
      logger.warn(`duet: ${req.method} ${path} failed (${failure.code}: ${failure.message})`)
      if (!res.headersSent) sendJson(res, error?.status ?? 500, { error: failure.message, code: failure.code })
      else res.end()
    }
  }

  // The one page reachable without a login: it holds no data and only trades
  // the code from a scanned link for a login cookie.
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: `${base}/enter`,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return void res.end() }
        res.statusCode = 200
        res.setHeader('content-type', 'text/html; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.setHeader('referrer-policy', 'no-referrer')
        res.setHeader('x-frame-options', 'DENY')
        res.end(req.method === 'HEAD' ? undefined : ENTER_PAGE)
      },
    }),
    'duet: sign-in landing page',
  )

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'prefix',
      path: base,
      handler: async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://duet.invalid')
        const rest = url.pathname.slice(base.length)
        if (rest !== '' && !rest.startsWith('/')) {
          // `/duetfoo` shares the prefix but is not ours.
          res.statusCode = 404
          res.end('not found')
          return
        }
        if (rest === '/api' || rest.startsWith('/api/')) {
          await handleApi(req, res, rest.slice('/api/'.length))
          return
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.statusCode = 405
          res.end()
          return
        }
        if (rest === '') {
          // Relative asset URLs need the trailing slash.
          res.statusCode = 302
          res.setHeader('location', `${base}/`)
          res.end()
          return
        }
        await serveStatic(res, webRoot, rest.slice(1))
      },
    }),
    'duet: web app and api',
  )

  logger.info(`duet: serving ${base}/ (workspace ${workspacePath})`)
}
