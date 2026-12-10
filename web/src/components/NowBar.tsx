import { useEffect, useRef, useState } from 'react'
import { CalendarClock, ChevronDown, Flag, ListChecks, MapPin, MessageCircle, RefreshCw, Video } from 'lucide-react'
import { haptic } from '../native'
import { api, type Channel, type Schedule, type ScheduleEvent } from '../api'

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const MINUTE = 60_000
/** A join button shows from this long before a meeting starts. */
const JOIN_EARLY = 10 * MINUTE

const dayStart = (time: number) => { const d = new Date(time); d.setHours(0, 0, 0, 0); return d.getTime() }

/** "in 25m", "in 1h 10m", or "at 16:00" when it is further off. */
function until(start: number, now: number) {
  const minutes = Math.max(1, Math.round((start - now) / MINUTE))
  if (minutes < 60) return `in ${minutes}m`
  if (minutes < 180) return `in ${Math.floor(minutes / 60)}h${minutes % 60 === 0 ? '' : ` ${minutes % 60}m`}`
  return `at ${clock.format(start)}`
}

interface Props {
  /** Only the meetings to show here: a channel's own, or all of them in Everything. */
  schedule: Schedule
  /** The open channel's name; undefined in Everything. */
  scope?: string
  channels: Channel[]
  /** Tracked items due today or overdue. */
  due: number
  /** Tasks and approvals waiting on the person. */
  waiting: number
  onTasks: () => void
  /** Ask about a meeting: in its channel when it has one, else in a task of its own. */
  onAsk: (event: ScheduleEvent) => void
}

/**
 * What is on right now: the meeting in progress or the next one, with its
 * join link, and how much is due or waiting. Opens into today's agenda.
 */
export function NowBar({ schedule, scope, channels, due, waiting, onTasks, onAsk }: Props) {
  const [now, setNow] = useState(Date.now)
  const [open, setOpen] = useState(false)
  const [asked, setAsked] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  // The agenda floats over the chat: a tap outside it or Escape puts it away.
  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape) }
  }, [open])

  // Countdowns move by the minute; a hidden page needs no ticks.
  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(Date.now()) }
    const timer = setInterval(tick, 30_000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
  }, [])
  useEffect(() => { if (!schedule.refreshing) setAsked(false) }, [schedule.refreshing])

  const tomorrow = dayStart(now) + 24 * 60 * MINUTE
  const timed = schedule.events.filter(e => !e.allDay)
  const live = timed.filter(e => e.start <= now && now < e.end)
  const next = timed.find(e => e.start > now && e.start < tomorrow)
  const today = schedule.events.filter(e => e.start < tomorrow)
  const later = schedule.events.filter(e => e.start >= tomorrow && e.start < tomorrow + 24 * 60 * MINUTE)
  // Once today is over, the bar looks ahead to tomorrow's first meeting.
  const first = later.find(e => !e.allDay)
  const lead = live[0] ?? next ?? first
  const ahead = lead !== undefined && lead === first && next === undefined && live.length === 0

  // A channel with nothing of its own on keeps its chat clear; Everything always has the bar.
  if (lead === undefined && due === 0 && waiting === 0 && (scope !== undefined || schedule.updatedAt === 0)) return null

  const channelOf = (event: ScheduleEvent) => channels.find(c => c.id === event.channelId)
  const joinable = (event: ScheduleEvent) => event.link !== undefined && event.start - JOIN_EARLY <= now && now < event.end

  return (
    <div className={`now-bar${open ? ' open' : ''}`} ref={root}>
      <div className="now-row">
        <button
          className="now-main"
          aria-expanded={open}
          data-tip={open ? 'Close the agenda' : `${scope === undefined ? 'Your' : `#${scope}'s`} meetings today and tomorrow: join one, or ask about it`}
          onClick={() => { haptic(); setOpen(v => !v) }}
        >
          {lead === undefined ? (
            <>
              <CalendarClock size={16} strokeWidth={1.9} className="now-icon" />
              <span className="now-title quiet">{scope !== undefined ? `No #${scope} meetings coming up` : today.some(e => e.end > now) ? 'Nothing right now' : 'No more meetings today'}</span>
            </>
          ) : (
            <>
              <span className={`now-dot${live.includes(lead) ? ' live' : lead.start - now <= JOIN_EARLY ? ' soon' : ''}`} aria-hidden="true" />
              <span className="now-when">
                {live.includes(lead) ? 'Now' : ahead ? 'Tomorrow' : until(lead.start, now)}
              </span>
              <span className="now-title">{lead.title}</span>
              <span className="now-sub">
                {live.includes(lead) ? `until ${clock.format(lead.end)}` : clock.format(lead.start)}
                {live.length > 1 ? ` · +${live.length - 1} more` : ''}
              </span>
            </>
          )}
          <ChevronDown size={15} className="now-chevron" />
        </button>
        {lead !== undefined && joinable(lead) && (
          <a className="now-join" href={lead.link} target="_blank" rel="noreferrer" data-tip={`Join the call for ${lead.title}`} onClick={() => haptic()}>
            <Video size={15} strokeWidth={2} />Join
          </a>
        )}
        {(due > 0 || waiting > 0) && (
          <button
            className="now-counts"
            onClick={onTasks}
            aria-label={`${due} due, ${waiting} waiting on you`}
            data-tip={[
              due > 0 ? `${due} tracked ${due === 1 ? 'item is' : 'items are'} due today or overdue` : '',
              waiting > 0 ? `${waiting} ${waiting === 1 ? 'task is' : 'tasks are'} finished and waiting for you to look` : '',
            ].filter(Boolean).join(' · ') + ' — open Tasks'}
          >
            {due > 0 && <span className="now-count due"><Flag size={13} strokeWidth={2.1} />{due} due</span>}
            {waiting > 0 && <span className="now-count"><ListChecks size={13} strokeWidth={2.1} />{waiting} waiting</span>}
          </button>
        )}
      </div>

      {open && (
        <div className="now-agenda">
          {[['Today', today], ['Tomorrow', later]].map(([label, events]) => (events as ScheduleEvent[]).length > 0 && (
            <section key={label as string}>
              <h3>{label as string}</h3>
              <ul>
                {(events as ScheduleEvent[]).map(event => {
                  const past = event.end <= now
                  const channel = channelOf(event)
                  return (
                    <li key={event.id} className={`${past ? 'past' : ''}${event.start <= now && now < event.end && !event.allDay ? ' agenda-live' : ''}`}>
                      <span className="agenda-time">{event.allDay ? 'All day' : `${clock.format(event.start)}–${clock.format(event.end)}`}</span>
                      <span className="agenda-body">
                        <span className="agenda-title">{event.title}{event.response === 'needsAction' && <span className="agenda-rsvp">Not answered</span>}</span>
                        {(event.location !== undefined || event.attendees !== undefined || channel !== undefined) && (
                          <span className="agenda-meta">
                            {channel !== undefined && <span className="agenda-channel">#{channel.name}</span>}
                            {event.location !== undefined && <span><MapPin size={11} strokeWidth={2} />{event.location}</span>}
                            {event.attendees !== undefined && <span>{event.attendees}</span>}
                          </span>
                        )}
                      </span>
                      <span className="agenda-actions">
                        {!past && event.link !== undefined && (
                          <a className="icon-button" href={event.link} target="_blank" rel="noreferrer" aria-label={`Join ${event.title}`} data-tip="Join the call"><Video size={16} /></a>
                        )}
                        {!past && (
                          <button className="icon-button" aria-label={`Ask about ${event.title}`} data-tip={channel === undefined ? 'Ask about it: starts a prep task with a short brief' : `Ask about it in #${channel.name}`} onClick={() => { setOpen(false); onAsk(event) }}>
                            <MessageCircle size={16} />
                          </button>
                        )}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          {today.length === 0 && later.length === 0 && (
            <p className="agenda-empty">{schedule.updatedAt === 0 ? 'Duet has not read your calendar yet.' : scope !== undefined ? `No #${scope} meetings today or tomorrow. Everything shows all of them.` : 'Nothing on the calendar today or tomorrow.'}</p>
          )}
          <div className="agenda-foot">
            <span>{schedule.updatedAt === 0 ? 'Not read yet' : `Updated ${clock.format(schedule.updatedAt)}`}</span>
            <button
              data-tip="Read the calendar again now"
              className="agenda-refresh"
              disabled={schedule.refreshing || asked}
              onClick={() => { haptic(); setAsked(true); void api.refreshSchedule().catch(() => setAsked(false)) }}
            >
              <RefreshCw size={13} className={schedule.refreshing || asked ? 'spinning' : ''} />
              {schedule.refreshing || asked ? 'Reading calendar…' : 'Refresh'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
