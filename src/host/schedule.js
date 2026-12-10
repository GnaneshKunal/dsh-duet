/**
 * Today's and tomorrow's meetings, as the agent last read them from the
 * calendar. The page works out "now" and "next" from this list on its own;
 * the agent only refreshes it a few times a day.
 */

import { createHash } from 'node:crypto'
import { TrackError } from './track.js'

const HOUR = 3600_000
const MAX_EVENTS = 40

/** Milliseconds for a wall-clock "2026-12-10T16:00" in `timeZone`. */
function zonedTime(text, timeZone) {
  const [date, clock = '00:00'] = text.split('T')
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = clock.split(':').map(Number)
  const wanted = Date.UTC(y, m - 1, d, hh, mm)
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
  // How far the zone's clock is from UTC at a moment, from how it writes that moment.
  const offset = time => {
    const parts = Object.fromEntries(format.formatToParts(new Date(time)).map(p => [p.type, p.value]))
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - time
  }
  // Twice: the first guess can sit on the other side of a daylight-saving change.
  const first = wanted - offset(wanted)
  return wanted - offset(first)
}

/** An event time as milliseconds: an ISO time with an offset, or a wall-clock time in the person's zone. */
export function eventTime(value, timeZone) {
  const text = String(value ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(text)) return zonedTime(text, timeZone)
  const time = Date.parse(text)
  if (Number.isNaN(time)) throw new TrackError(`"${text}" is not a time; use 2026-12-10T16:00 or an ISO time with an offset`)
  return time
}

const clean = (value, max) => {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  return text.length === 0 ? undefined : text.slice(0, max)
}

function joinLink(value) {
  const text = clean(value, 500)
  if (text === undefined) return undefined
  try {
    const url = new URL(text)
    return url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}

export function createSchedule({ store, timeZone, channelByName, onChange }) {
  const state = () => store.state.schedule ?? { events: [], updatedAt: 0 }

  const visible = () => {
    const now = Date.now()
    // Yesterday's meetings are of no use; keep what is still to come or just ended.
    return state().events.filter(e => e.end > now - 2 * HOUR)
  }

  /** What the page gets. */
  const view = () => ({ events: visible(), updatedAt: state().updatedAt })

  /**
   * Replace the schedule with what the agent read. The list is the whole of
   * the window it looked at, so anything not in it was cancelled or moved.
   */
  async function set(events) {
    if (!Array.isArray(events)) throw new TrackError('events must be a list')
    const zone = timeZone()
    const out = []
    for (const raw of events.slice(0, MAX_EVENTS * 2)) {
      const title = clean(raw?.title, 120)
      if (title === undefined) continue
      const allDay = raw.allDay === true || /^\d{4}-\d{2}-\d{2}$/.test(String(raw.start ?? '').trim())
      const start = eventTime(raw.start, zone)
      let end = raw.end === undefined || raw.end === '' ? undefined : eventTime(raw.end, zone)
      if (end === undefined || end <= start) end = start + (allDay ? 24 * HOUR : HOUR / 2)
      const channel = raw.channel === undefined ? undefined : channelByName(String(raw.channel).replace(/^#/, ''))
      const id = createHash('sha256').update(`${title}\n${start}`).digest('base64url').slice(0, 12)
      out.push({
        id, title, start, end, allDay,
        location: clean(raw.location, 160),
        link: joinLink(raw.link),
        attendees: clean(raw.attendees, 300),
        response: ['accepted', 'tentative', 'needsAction'].includes(raw.response) ? raw.response : undefined,
        channelId: channel?.id,
      })
    }
    const unique = [...new Map(out.map(e => [e.id, e])).values()].sort((a, b) => a.start - b.start).slice(0, MAX_EVENTS)
    store.state.schedule = { events: unique, updatedAt: Date.now() }
    await store.save()
    onChange(view())
    return unique
  }

  return { view, set, updatedAt: () => state().updatedAt }
}
