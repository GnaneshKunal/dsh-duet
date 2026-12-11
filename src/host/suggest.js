/**
 * Suggestions: things the agent offers and the person answers with one tap.
 *
 * `do` is an offer to carry out a piece of work (review a merge request,
 * accept an invite, summarise a thread); accepting starts it as a task.
 * `track` is an offer to keep a deadline in view. Nothing happens until the
 * person accepts, so the card is also the confirmation for work that acts in
 * their name. The person can also set a card aside: it leaves the conversation
 * and waits in Tasks, and the agent is told nothing. `channel` offers a dedicated channel for a topic that has
 * outgrown the main thread, and `routine` a scheduled check.
 */

import { TrackError, parseDue } from './track.js'
import { describeTiming, timing } from './routines.js'
import { CHANNEL_BRIEF } from './wire.js'

const KINDS = new Set(['do', 'track', 'channel', 'routine'])
/** After the person says an item is not finished, how long before asking about it again. */
const ASK_AGAIN_MS = 3 * 24 * 60 * 60 * 1000
/** How long a dismissed idea stays refused when the agent raises it again. */
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000
/** How long a card set aside for later stays on the list before it lapses. */
const LATER_MS = 7 * 24 * 60 * 60 * 1000
/** Unanswered cards per channel; more than this is noise, not help. */
const MAX_OPEN = 6

const tidy = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export function createSuggestions({ store, tracker, startTask, createChannel, addRoutine, timeZone, tellChannel, onChange }) {
  const publicSuggestion = s => ({
    id: s.id, kind: s.kind, title: s.title, why: s.why, channelId: s.channelId, createdAt: s.createdAt,
    due: s.due, source: s.source ?? '', detail: s.detail ?? '', acts: s.acts === true, name: s.name, when: s.when, itemId: s.itemId,
    time: s.time, days: s.days,
    later: s.status === 'later',
  })
  // A routine set aside waits among the routine ideas, so it keeps longer than a card in Tasks.
  const waiting = s => s.status === 'open'
    || (s.status === 'later' && Date.now() - (s.answeredAt ?? 0) < (s.kind === 'routine' ? REMEMBER_MS : LATER_MS))
  // A close card for an item that was closed or deleted some other way has nothing left to ask.
  // A routine set aside is not a card any more: it shows under Routines, in the ideas.
  const list = () => store.suggestions
    .filter(s => waiting(s) && (s.kind !== 'close' || store.item(s.itemId)?.status === 'open') && !(s.kind === 'routine' && s.status === 'later'))
    .map(publicSuggestion)
  /** Routines the person set aside from a card, for the ideas list; one channel's, or all. */
  const routineIdeas = channelId => store.suggestions
    .filter(s => s.kind === 'routine' && s.status === 'later' && waiting(s) && (channelId === undefined || s.channelId === channelId))

  /** From the agent. Returns the line it reads back. */
  async function offer({ kind, title, why, instructions, acts, due, source, note, link, critical, name: channelName, focus, time, days, channelId }) {
    if (!KINDS.has(kind)) throw new TrackError('kind must be "do", "track", "channel" or "routine"')
    const name = tidy(title, 120)
    if (name.length === 0) throw new TrackError('title is required')
    const same = store.suggestions.find(s => s.kind === kind && s.title.toLowerCase() === name.toLowerCase()
      && (s.status === 'open' || Date.now() - (s.answeredAt ?? 0) < REMEMBER_MS))
    // A routine card not yet answered, or one waiting in the ideas, takes new times and wording in place.
    if (kind === 'routine' && (same?.status === 'open' || same?.status === 'later')) {
      const nextTime = time === undefined ? same.time : String(time).trim()
      const nextDays = days === undefined ? same.days : String(days).trim().toLowerCase()
      timing({ time: nextTime, days: nextDays, timeZone: timeZone() })
      same.time = nextTime
      same.days = nextDays
      same.when = describeTiming({ time: nextTime, days: nextDays })
      if (typeof instructions === 'string' && instructions.trim().length > 0) {
        same.instructions = instructions.trim().slice(0, 4000)
        same.detail = tidy(same.instructions, 300)
      }
      if (typeof why === 'string' && why.trim().length > 0) same.why = tidy(why, 240)
      await store.save()
      onChange()
      return same.status === 'open'
        ? `Updated the card "${same.title}" in place: ${same.when}. Say so in one short line; nothing is scheduled until they tap Add.`
        : `Updated "${same.title}" in the routine ideas: ${same.when}. Nothing is scheduled until they add it from Routines.`
    }
    if (same?.status === 'open') return `This is already shown to the person as a card ("${same.title}"). Do not suggest it again.`
    if (same?.status === 'later') return `The person set "${same.title}" aside for later; it is still on their list. Do not suggest it again and do not do it.`
    if (same?.status === 'dismissed') return `The person dismissed "${same.title}" earlier. Do not suggest it again and do not do it.`
    if (same?.status === 'accepted') return `The person already accepted "${same.title}"; it was started. Do not suggest it again.`
    if (store.suggestions.filter(s => s.status === 'open' && s.channelId === channelId).length >= MAX_OPEN) {
      return 'The person already has several unanswered suggestions. Do not add more now; mention this one in a line of your reply instead.'
    }
    const fields = { kind, title: name, why: tidy(why, 240), channelId }
    if (kind === 'do') {
      // Kept whole: the task that carries it out sees nothing else.
      fields.instructions = String(instructions ?? '').trim().slice(0, 6000)
      if (fields.instructions.length === 0) throw new TrackError('instructions are required for kind "do": the complete, self-contained work to carry out')
      fields.detail = tidy(fields.instructions, 300)
      fields.acts = acts === true
    } else if (kind === 'channel') {
      fields.name = tidy(channelName, 60).replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-')
      if (fields.name.length === 0) throw new TrackError('name is required for kind "channel": the channel name without #')
      if (store.channels.some(c => c.name.toLowerCase() === fields.name)) return `A channel named #${fields.name} already exists. Tell the person to continue this topic there; do not suggest another.`
      fields.focus = String(focus ?? '').trim().slice(0, 1500)
      // The new channel starts from this and sees nothing else of the conversation.
      fields.instructions = String(instructions ?? '').trim().slice(0, 6000)
      if (fields.instructions.length === 0) throw new TrackError('instructions are required for kind "channel": a brief of what has been said so far, for the new channel to start from')
      fields.detail = tidy(fields.focus, 300)
    } else if (kind === 'routine') {
      fields.instructions = String(instructions ?? '').trim().slice(0, 4000)
      if (fields.instructions.length === 0) throw new TrackError('instructions are required for kind "routine": what to check and what to report at each run')
      fields.time = String(time ?? '').trim()
      fields.days = String(days ?? 'weekdays').trim().toLowerCase()
      timing({ time: fields.time, days: fields.days, timeZone: timeZone() })
      fields.when = describeTiming(fields)
      fields.detail = tidy(fields.instructions, 300)
    } else {
      fields.due = parseDue(due)
      fields.source = tidy(source, 80)
      fields.detail = tidy(note, 300)
      fields.link = typeof link === 'string' && /^https?:\/\/\S+$/i.test(link.trim()) ? link.trim().slice(0, 600) : undefined
      fields.critical = critical === true
    }
    await store.addSuggestion(fields)
    onChange()
    return `Shown to the person as a card they can accept or dismiss: "${name}". The card appears below your reply, so call it "the card below" and mention it in one short line. Do not carry it out yourself and do not ask about it again; ${kind === 'do' ? 'it starts as a task when they accept.' : kind === 'track' ? 'it is tracked when they accept.' : kind === 'channel' ? 'the channel is created when they accept. Keep answering here until then.' : 'the routine is scheduled when they accept.'}`
  }

  /**
   * A critical item looks finished but the evidence is not plain: the person
   * decides. Returns false when they were asked recently or are being asked now.
   */
  async function askClose({ item, evidence, channelId }) {
    const same = store.suggestions.find(s => s.kind === 'close' && s.itemId === item.id
      && (s.status === 'open' || (s.status === 'dismissed' && Date.now() - (s.answeredAt ?? 0) < ASK_AGAIN_MS)))
    if (same !== undefined) return false
    await store.addSuggestion({ kind: 'close', title: item.title, why: tidy(evidence, 240), itemId: item.id, channelId })
    onChange()
    return true
  }

  /**
   * From the page: 'accept', 'dismiss' or 'later'. Accepting is the person's
   * go-ahead for exactly what the card said. Later keeps the card in Tasks and
   * says nothing to the agent; it can still be accepted or dismissed from there.
   */
  async function decide(id, decision, { clientTimeZone, time } = {}) {
    const suggestion = store.suggestion(id)
    if (suggestion === undefined || !waiting(suggestion)) return undefined
    if (decision === 'later') {
      if (suggestion.kind === 'close' || suggestion.status === 'later') return undefined
      if (suggestion.kind === 'routine' && typeof time === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(time.trim())) {
        suggestion.time = time.trim()
        suggestion.when = describeTiming(suggestion)
      }
      suggestion.status = 'later'
      suggestion.answeredAt = Date.now()
      await store.save()
      onChange()
      return { ok: true }
    }
    const accept = decision === 'accept'
    // Answered first, so a second tap cannot start the work twice.
    suggestion.status = accept ? 'accepted' : 'dismissed'
    suggestion.answeredAt = Date.now()
    await store.save()
    onChange()
    if (suggestion.kind === 'close') {
      if (accept) await tracker.update(suggestion.itemId, { done: true, by: 'you', evidence: suggestion.why })
      else tellChannel(suggestion.channelId, `The person says "${suggestion.title}" is not finished. Leave it open and do not ask about closing it again for now.`)
      return { ok: true }
    }
    if (!accept) {
      tellChannel(suggestion.channelId, `The person dismissed your suggestion "${suggestion.title}". Do not raise it again and do not do it.`)
      return { ok: true }
    }
    if (suggestion.kind === 'track') {
      const { item } = await tracker.add({ title: suggestion.title, due: suggestion.due, source: suggestion.source, note: suggestion.detail, link: suggestion.link, critical: suggestion.critical, channelId: suggestion.channelId })
      tellChannel(suggestion.channelId, `The person accepted your suggestion to track "${suggestion.title}"; it is on their list now.`)
      return { ok: true, itemId: item.id }
    }
    if (suggestion.kind === 'channel') {
      const brief = `${CHANNEL_BRIEF}\n\nThis channel was opened from the main thread to keep one topic in one place. What has been said so far:\n\n${suggestion.instructions}\n\nReply with two or three lines: what this channel is for and what you will pick up first.`
      const { channel, existing } = await createChannel({ name: suggestion.name, rules: suggestion.focus, firstMessage: brief })
      tellChannel(suggestion.channelId, existing
        ? `The person accepted the channel suggestion; #${channel.name} already existed. Point them there for this topic.`
        : `The person accepted your suggestion: the channel #${channel.name} now exists and has your brief. For this topic, tell them to continue there and keep this thread for everything else.`)
      return { ok: true, channelId: channel.id }
    }
    if (suggestion.kind === 'routine') {
      // The person may have picked another time on the card.
      if (typeof time === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(time.trim()) && time.trim() !== suggestion.time) {
        suggestion.time = time.trim()
        suggestion.when = describeTiming(suggestion)
        await store.save()
      }
      await addRoutine({ title: suggestion.title, prompt: suggestion.instructions, time: suggestion.time, days: suggestion.days, channelId: suggestion.channelId, clientTimeZone })
      tellChannel(suggestion.channelId, `The person accepted your suggestion: the routine "${suggestion.title}" is scheduled (${suggestion.when}).`)
      return { ok: true }
    }
    const text = [
      `The person confirmed this in the app just now: "${suggestion.title}".`,
      suggestion.instructions,
      suggestion.acts
        ? 'They have approved this action, so carry it out without asking again. Do exactly what is described and nothing beyond it: no extra messages, replies, approvals or changes. If it turns out to need something that was not described, stop and say what.'
        : 'Do exactly this. Put any finished file in made/.',
      'End with one or two lines saying what was done.',
    ].join('\n\n')
    const task = await startTask({ title: suggestion.title.slice(0, 90), text, channelId: suggestion.channelId, clientTimeZone })
    return { ok: true, taskId: task.id }
  }

  return { list, routineIdeas, offer, askClose, decide }
}
