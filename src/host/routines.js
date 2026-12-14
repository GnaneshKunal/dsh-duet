/**
 * Routines the person can add with one tap, and the timing rules shared with
 * routines the agent suggests. A routine is a dsh schedule that delivers its
 * instruction into a Duet channel.
 */

import { TrackError } from './track.js'

/** What a routine replies when a run found nothing; the host does not notify for it. */
export const QUIET_REPLY = 'Nothing new.'
export const isQuietReply = text => /^nothing new\.?$/i.test(String(text ?? '').trim())

const SOURCES = 'Use whichever of the calendar, mail, Slack, GitLab and Jira tools are connected here, and skip the ones that are not without mentioning them.'
const LINKED = 'Follow references: when something you read links or names another Slack channel (such as #infosec-jira), a thread, a ticket or a merge request, open it and read the recent part that matters. Also search the person\'s Slack @mentions since the last run and keep the ones that relate to this channel\'s topic, wherever they were posted.'
const LINKS = 'Link every item you mention to its source with a short markdown link, using URLs the tools returned: the Slack thread, the Jira issue ([SEC-412](url)), the merge request ([!285](url)), the mail thread, the meeting. Never make a link up; name the source when there is none.'
const TRACKING = 'When you find something the person has to do by a date, call track_item for it. When you find something you could do for them (a review, a reply, an invite to answer, a summary), offer it with suggest.'
const CLOSING = 'For each open item from list_tracked, look at where it came from (open its link when it has one) and close it with update_tracked when it is finished; follow what the tool returns.'
const QUIET = `If there is nothing worth their attention, reply with exactly "${QUIET_REPLY}" and do not notify them.`
const TELL = 'Otherwise call notify_user with the one most important line, and put the rest in your reply here, as a short list, most urgent first.'

export const STARTERS = [
  {
    kind: 'morning', title: 'Morning brief', time: '08:30', days: 'weekdays',
    about: 'Today\'s meetings, what is due, and what came in overnight that needs you.',
    prompt: `Morning brief. ${LINKS} ${SOURCES} ${LINKED} Call list_tracked. Cover, in this order: what is due today or overdue; today's meetings with times, and any invite still unanswered; anything from mail or chat since yesterday evening that asks something of the person. ${CLOSING} ${TRACKING} Keep it to what fits on a phone screen. Always call notify_user with a one-line summary, even on a quiet day.`,
  },
  {
    kind: 'deadlines', title: 'Deadline check', time: '11:00', days: 'daily',
    about: 'Looks at what you are tracking and speaks up only when something is due soon or overdue.',
    prompt: `Deadline check. ${LINKS} Call list_tracked. Pick out items that are overdue, due today or due tomorrow. For those, open the link when there is one and close with update_tracked what is already finished. For each one still open, say what it is and when, and offer with suggest to do it when you could. ${QUIET} ${TELL}`,
  },
  {
    kind: 'sweep', title: 'Afternoon sweep', time: '15:00', days: 'weekdays',
    about: 'Checks mail and chat for new asks and deadlines since the morning, and tracks them.',
    prompt: `Afternoon sweep. ${LINKS} ${SOURCES} ${LINKED} Call list_tracked. ${CLOSING} Then look at mail and chat from the last few hours for anything addressed to the person: a question, a request, a review, a deadline, a meeting change. ${TRACKING} Ignore newsletters, automated notices and threads they are only copied on. ${QUIET} ${TELL}`,
  },
  {
    kind: 'wrap', title: 'End-of-day wrap', time: '18:00', days: 'weekdays',
    about: 'What got done, what is still open, and what tomorrow starts with.',
    prompt: `End-of-day wrap. ${LINKS} ${SOURCES} ${LINKED} Call list_tracked. Say in a few lines: what was finished today (tasks, tracked items marked done), what is still open and due soon, and the first thing on tomorrow's calendar. ${CLOSING} Count what was closed today in one line (list_tracked shows the last day's closes). Call notify_user with the one line that matters most for tomorrow.`,
  },
  {
    kind: 'week', title: 'Weekly review', time: '16:30', days: 'fri',
    about: 'Friday look back and ahead: what slipped, what is due next week.',
    prompt: `Weekly review. ${LINKS} ${SOURCES} Call list_tracked. ${CLOSING} Cover: what slipped this week and is still open; what is due next week; next week's heavy days on the calendar. Suggest one thing to drop or hand off if the list is long. Call notify_user with a one-line summary.`,
  },
  {
    kind: 'reviews', title: 'Review queue', time: '10:30', days: 'weekdays',
    about: 'Merge requests and tickets waiting on you, oldest first, so nobody is blocked on your review.',
    prompt: `Review queue. ${LINKS} ${SOURCES} Find merge requests or pull requests where the person is a reviewer or assignee and has not approved or commented since the last push, and tickets assigned to them that have not moved in three days or more. List them oldest first with how long each has waited. Offer with suggest to summarise any large one. Do not approve, comment or change anything. ${QUIET} ${TELL}`,
  },
  {
    kind: 'followups', title: 'Waiting on others', time: '12:30', days: 'weekdays',
    about: 'Things you asked of people that got no answer in two days, with a nudge drafted for each.',
    prompt: `Waiting on others. ${LINKS} ${SOURCES} Look at mail and chat the person sent in the last week that asked someone else for something (an answer, a file, a review, a date) and got no reply for two working days or more. For each, say who, what and since when, and offer with suggest to draft a short nudge. Never send anything. ${QUIET} ${TELL}`,
  },
  {
    kind: 'prep', title: 'Prep for tomorrow', time: '17:30', days: 'weekdays',
    about: 'For tomorrow\'s meetings that matter, the threads, docs and open questions to read first.',
    prompt: `Prep for tomorrow. ${LINKS} ${SOURCES} Read tomorrow's calendar. Skip focus time, declined events and routine standups. For each remaining meeting, find the mail threads, chat, docs and tickets it is about, and give two or three lines: what it is for, what is open, what the person should have ready. ${TRACKING} ${QUIET} ${TELL}`,
  },
  {
    kind: 'monday', title: 'Monday plan', time: '09:00', days: 'mon',
    about: 'The week ahead: busy days, what is due, and the three things worth doing first.',
    prompt: `Monday plan. ${LINKS} ${SOURCES} Call list_tracked. ${CLOSING} Cover: this week's calendar, naming the heavy days; what is due this week; then pick the three things most worth doing first, and say why in a few words. Call notify_user with the three.`,
  },
]

/**
 * One starter per channel: a digest of what belongs there. The channel's own
 * rules say what that is, and its session already carries them.
 */
export const CHANNEL_STARTER = {
  kind: 'digest', time: '10:00', days: 'weekdays',
  about: 'What came in since yesterday that belongs in this channel: mail, chat, merge requests and tickets, by this channel\'s rules.',
  prompt: `Channel digest. ${LINKS} ${SOURCES} ${LINKED} Call list_tracked. Go through mail, chat, merge requests and tickets from the last working day and keep only what belongs in this channel by its rules. ${CLOSING} ${TRACKING} ${QUIET} ${TELL}`,
}

/** The starter a stored key names: "morning", or "digest:<channel id>". */
export function starterOf(key) {
  const kind = String(key).split(':')[0]
  return kind === CHANNEL_STARTER.kind ? CHANNEL_STARTER : STARTERS.find(s => s.kind === kind)
}

const DAY_NUMBERS = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 }

/** "08:30" with "weekdays", "daily" or "mon,thu" as a dsh schedule timing. */
export function timing({ time, days, timeZone }) {
  const clock = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(time ?? '').trim())
  if (clock === null) throw new TrackError('time must be a clock time like 08:30')
  const at = `${clock[1].padStart(2, '0')}:${clock[2]}:00`
  const zone = typeof timeZone === 'string' && timeZone.length > 0 ? timeZone : Intl.DateTimeFormat().resolvedOptions().timeZone
  const wanted = String(days ?? 'weekdays').trim().toLowerCase()
  if (wanted === 'daily' || wanted === 'every day' || wanted === 'everyday') return { kind: 'daily', daily: { time: at, time_zone: zone } }
  const weekdays = wanted === 'weekdays'
    ? [1, 2, 3, 4, 5]
    : [...new Set(wanted.split(/[\s,]+/).filter(Boolean).map(day => DAY_NUMBERS[day.slice(0, 3)]))].sort()
  if (weekdays.length === 0 || weekdays.some(day => day === undefined)) throw new TrackError('days must be "weekdays", "daily", or day names like "mon,thu"')
  return weekdays.length === 7 ? { kind: 'daily', daily: { time: at, time_zone: zone } } : { kind: 'weekly', weekly: { time: at, time_zone: zone, weekdays } }
}

/**
 * A dsh schedule entry's timing as a row says it: "Weekdays at 08:30".
 * Takes the entry (flat: kind, time, weekdays) or a nested timing.
 */
export function describeEntryTiming(entry) {
  const value = entry?.timing ?? entry
  const inner = value?.daily ?? value?.weekly ?? value
  // "DTSTART;TZID=Asia/Calcutta:20261211T083000\nRRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"
  if (value?.kind === 'rrule' && typeof value.rrule === 'string') {
    const at = /T(\d{2})(\d{2})\d{2}/.exec(value.rrule)
    const clock = at === null ? '' : ` at ${at[1]}:${at[2]}`
    if (/FREQ=DAILY/.test(value.rrule) && !/BYDAY/.test(value.rrule)) return `Every day${clock}`
    const byDay = /BYDAY=([A-Z,]+)/.exec(value.rrule)?.[1]?.split(',') ?? []
    if (byDay.length === 5 && ['MO', 'TU', 'WE', 'TH', 'FR'].every(d => byDay.includes(d))) return `Weekdays${clock}`
    if (byDay.length === 7) return `Every day${clock}`
    const NAMES = { MO: 'Mon', TU: 'Tue', WE: 'Wed', TH: 'Thu', FR: 'Fri', SA: 'Sat', SU: 'Sun' }
    if (byDay.length > 0) return `${byDay.map(d => NAMES[d] ?? d).join(', ')}${clock}`
    return clock.length > 0 ? `Repeats${clock}` : undefined
  }
  const time = typeof inner?.time === 'string' ? inner.time.slice(0, 5) : undefined
  if (time === undefined) return undefined
  if (value.kind === 'daily') return `Every day at ${time}`
  if (value.kind !== 'weekly') return undefined
  const days = Array.isArray(inner.weekdays) ? inner.weekdays : []
  if (days.length === 5 && [1, 2, 3, 4, 5].every(d => days.includes(d))) return `Weekdays at ${time}`
  return `${days.map(d => DAY_NAMES[d] ?? d).join(', ')} at ${time}`
}

const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** "Weekdays at 08:30", for a card or a list row. */
export function describeTiming({ time, days }) {
  const wanted = String(days ?? 'weekdays').trim().toLowerCase()
  const when = wanted === 'weekdays' ? 'Weekdays'
    : wanted === 'daily' || wanted.startsWith('every') ? 'Every day'
      : wanted.split(/[\s,]+/).filter(Boolean).map(day => DAY_NAMES[DAY_NUMBERS[day.slice(0, 3)]] ?? day).join(', ')
  return `${when} at ${time}`
}
