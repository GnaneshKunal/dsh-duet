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
const TRACKING = 'When you find something the person has to do by a date, call track_item for it. When you find something you could do for them (a review, a reply, an invite to answer, a summary), offer it with suggest.'
const CLOSING = 'For each open item from list_tracked, look at where it came from (open its link when it has one) and close it with update_tracked when it is finished; follow what the tool returns.'
const QUIET = `If there is nothing worth their attention, reply with exactly "${QUIET_REPLY}" and do not notify them.`
const TELL = 'Otherwise call notify_user with the one most important line, and put the rest in your reply here, as a short list, most urgent first.'

export const STARTERS = [
  {
    kind: 'morning', title: 'Morning brief', time: '08:30', days: 'weekdays',
    about: 'Today\'s meetings, what is due, and what came in overnight that needs you.',
    prompt: `Morning brief. ${SOURCES} Call list_tracked. Cover, in this order: what is due today or overdue; today's meetings with times, and any invite still unanswered; anything from mail or chat since yesterday evening that asks something of the person. ${CLOSING} ${TRACKING} Keep it to what fits on a phone screen. Always call notify_user with a one-line summary, even on a quiet day.`,
  },
  {
    kind: 'deadlines', title: 'Deadline check', time: '11:00', days: 'daily',
    about: 'Looks at what you are tracking and speaks up only when something is due soon or overdue.',
    prompt: `Deadline check. Call list_tracked. Pick out items that are overdue, due today or due tomorrow. For those, open the link when there is one and close with update_tracked what is already finished. For each one still open, say what it is and when, and offer with suggest to do it when you could. ${QUIET} ${TELL}`,
  },
  {
    kind: 'sweep', title: 'Afternoon sweep', time: '15:00', days: 'weekdays',
    about: 'Checks mail and chat for new asks and deadlines since the morning, and tracks them.',
    prompt: `Afternoon sweep. ${SOURCES} Call list_tracked. ${CLOSING} Then look at mail and chat from the last few hours for anything addressed to the person: a question, a request, a review, a deadline, a meeting change. ${TRACKING} Ignore newsletters, automated notices and threads they are only copied on. ${QUIET} ${TELL}`,
  },
  {
    kind: 'wrap', title: 'End-of-day wrap', time: '18:00', days: 'weekdays',
    about: 'What got done, what is still open, and what tomorrow starts with.',
    prompt: `End-of-day wrap. ${SOURCES} Call list_tracked. Say in a few lines: what was finished today (tasks, tracked items marked done), what is still open and due soon, and the first thing on tomorrow's calendar. ${CLOSING} Count what was closed today in one line (list_tracked shows the last day's closes). Call notify_user with the one line that matters most for tomorrow.`,
  },
  {
    kind: 'week', title: 'Weekly review', time: '16:30', days: 'fri',
    about: 'Friday look back and ahead: what slipped, what is due next week.',
    prompt: `Weekly review. ${SOURCES} Call list_tracked. ${CLOSING} Cover: what slipped this week and is still open; what is due next week; next week's heavy days on the calendar. Suggest one thing to drop or hand off if the list is long. Call notify_user with a one-line summary.`,
  },
]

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

const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** "Weekdays at 08:30", for a card or a list row. */
export function describeTiming({ time, days }) {
  const wanted = String(days ?? 'weekdays').trim().toLowerCase()
  const when = wanted === 'weekdays' ? 'Weekdays'
    : wanted === 'daily' || wanted.startsWith('every') ? 'Every day'
      : wanted.split(/[\s,]+/).filter(Boolean).map(day => DAY_NAMES[DAY_NUMBERS[day.slice(0, 3)]] ?? day).join(', ')
  return `${when} at ${time}`
}
