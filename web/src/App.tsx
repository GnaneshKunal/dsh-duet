import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Laptop, ListChecks, MessageCircle, PanelLeftOpen, PanelRight, SlidersHorizontal, SquarePen, X } from 'lucide-react'
import { ApiError, api, type Approval, type Bootstrap, type Channel, type MadeFile, type Note, type Schedule, type ScheduleEvent, type Suggestion, type Task, type TrackedItem } from './api'
import { showNote, useNotifications, type NotifyState } from './notify'
import { Mark, MenuGlyph } from './components/Glyphs'
import { ChannelList } from './components/ChannelList'
import { Drawer } from './components/Drawer'
import { ChannelSheet } from './components/ChannelSheet'
import { ChannelPanel } from './components/ChannelPanel'
import { Chat } from './views/Chat'
import { Voice } from './views/Voice'
import { forgetAll, keepStorage, recall, remember } from './cache'
import { VoiceMode, type VoiceTarget } from './voicemode'
import { SEND_MODES, sendMode, setSendMode } from './sendmode'
import { EFFORTS, LISTENERS, PAUSES, SPEEDS, VOICES, setVoicePrefs, voicePrefs, type VoiceEffort, type VoicePrefs } from './voiceprefs'
import { claimIntent, haptic, setBadge, transition } from './native'
import { Tasks, dueLabel, isDue } from './views/Tasks'
import { NowBar } from './components/NowBar'
import { Tooltip } from './components/Tooltip'
import { Make, Viewer, fileFromPath } from './views/Make'
import { FileLinks } from './components/Prose'
import { Computer } from './views/Computer'

type Tab = 'chat' | 'tasks' | 'make' | 'computer'

const TABS = [
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'tasks', label: 'Tasks', icon: ListChecks },
  { id: 'make', label: 'Make', icon: SquarePen },
  { id: 'computer', label: 'Computer', icon: Laptop },
] as const

const PANEL = 'duet:panel'
const SIDEBAR = 'duet:sidebar'

/** True on screens wide enough for the side panel as a column. */
function useWide() {
  const [wide, setWide] = useState(() => matchMedia('(min-width: 1100px)').matches)
  useEffect(() => {
    const query = matchMedia('(min-width: 1100px)')
    const update = () => setWide(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return wide
}

const LAST_CHANNEL = 'duet:last-channel'
const ORDER: Tab[] = ['chat', 'tasks', 'make', 'computer']
const SEEN = 'duet:seen'
const clockFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })

/** True while the host cannot be reached; the page then shows what it saved. */
function useOffline() {
  const [offline, setOffline] = useState(!navigator.onLine)
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  return [offline, setOffline] as const
}

export function App() {
  const [boot, setBoot] = useState<Bootstrap | undefined>(() => recall<Bootstrap>('boot'))
  const [offline, setOffline] = useOffline()
  /** The channel list came from the host in this visit, not from what the device saved. */
  const [synced, setSynced] = useState(false)
  const [failure, setFailure] = useState<{ status: number; message: string }>()
  const [tab, setTab] = useState<Tab>('chat')
  const [channelId, setChannelId] = useState<string | undefined>(() => (recall<Bootstrap>('boot') === undefined ? undefined : localStorage.getItem(LAST_CHANNEL) ?? undefined))
  const [drawer, setDrawer] = useState(false)
  const [account, setAccount] = useState(false)
  const [approvals, setApprovals] = useState<Approval[]>([])
  const [tasks, setTasks] = useState<Task[]>(() => recall<Task[]>('tasks') ?? [])
  const [items, setItems] = useState<TrackedItem[]>(() => recall<TrackedItem[]>('items') ?? [])
const [schedule, setSchedule] = useState<Schedule>({ events: [], updatedAt: 0, refreshing: false, autoRefresh: false })
  /** Text to start the open channel's message box with, from "Ask" on a meeting. */
  const [seed, setSeed] = useState<{ key: number; text: string }>()
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [taskId, setTaskId] = useState<string>()
  const [voice, setVoice] = useState<VoiceTarget>()
  const [voiceSlot, setVoiceSlot] = useState<HTMLElement | null>(null)
  const [voiceControls, setVoiceControls] = useState<HTMLElement | null>(null)
  const voiceMode = useMemo(() => ({
    active: voice,
    toggle: (target: VoiceTarget) => setVoice(now => (now?.kind === target.kind && now.id === target.id ? undefined : target)),
    setSlot: setVoiceSlot,
    setControls: setVoiceControls,
  }), [voice])
  const [sheet, setSheet] = useState(false)
  /** A file opened over the page: a workspace file linked from a reply, or a made file from the side panel. */
  const [linked, setLinked] = useState<{ file: MadeFile; made: boolean }>()
  const openLink = useCallback((path: string) => setLinked({ file: fileFromPath(path), made: false }), [])
  /** Wide screens: the panel beside the conversation. */
  const [panel, setPanel] = useState(() => localStorage.getItem(PANEL) !== 'off')
  /** Below the wide layout the panel opens as a sheet instead of a column. */
  const [panelSheet, setPanelSheet] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR) !== 'off')
  const wide = useWide()
  const [channels, setChannels] = useState<Channel[]>(() => recall<Bootstrap>('boot')?.channels ?? [])
  /** Bumped when files or routines may have changed on the host. */
  const [rev, setRev] = useState(0)
  /** The page is on screen; replies only count as read while it is. */
  const [onScreen, setOnScreen] = useState(!document.hidden)
  useEffect(() => {
    // Seen state moved to the host; this browser's own copy is no longer read.
    localStorage.removeItem(SEEN)
    const update = () => setOnScreen(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])

  const notifications = useNotifications()

  /** Open the thread a notification points at, clearing whatever covers it. */
  const openTarget = useCallback((target?: Note['target']) => {
    if (target === undefined) return
    transition(() => {
      setLinked(undefined)
      setDrawer(false)
      setSheet(false)
      setAccount(false)
      if (target.kind === 'task') { setTaskId(target.id); setTab('tasks'); return }
      setChannelId(target.id)
      localStorage.setItem(LAST_CHANNEL, target.id)
      setTab('chat')
    })
  }, [])

  // The service worker also saves a tapped notification's target, for when
  // its message reaches a page that iOS was still waking up.
  useEffect(() => {
    const check = () => { if (!document.hidden) void claimIntent().then(openTarget) }
    check()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => { document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check) }
  }, [openTarget])

  // A tapped notification: either this page was opened with a target, or the
  // service worker points an already open page at it.
  useEffect(() => {
    const match = /^#(task|channel)=(.+)$/.exec(location.hash)
    if (match !== null) {
      openTarget({ kind: match[1] as 'task' | 'channel', id: decodeURIComponent(match[2]) })
      history.replaceState(null, '', location.pathname)
    }
    if (!('serviceWorker' in navigator)) return
    const onMessage = (event: MessageEvent) => { if (event.data?.type === 'open') openTarget(event.data.target as Note['target']) }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [openTarget])

  // App-level updates: what is waiting on the person, across every channel.
  useEffect(() => {
    let source: EventSource | undefined
    // The host pushes to the phone while no page is on screen, so each page
    // says when it goes to the background and comes back.
    const page = crypto.randomUUID?.() ?? String(Math.random()).slice(2)
    // A phone freezes a hidden page without closing its connection. Hang up
    // there; a desktop tab stays connected and only reports that it is hidden.
    const phone = matchMedia('(pointer: coarse)').matches
    const connect = () => {
      source = new EventSource(api.streamUrl(page, !document.hidden))
      // A reconnect reuses the first URL, so say again whether the page is on screen.
      source.addEventListener('open', () => { if (!phone) void api.presence(page, !document.hidden).catch(() => {}) })
      listen(source)
      // Safari gives up on a stream that failed outright. A page that stays on
      // screen with no stream makes the host think nobody is looking.
      const mine = source
      mine.addEventListener('error', () => {
        if (mine.readyState !== EventSource.CLOSED) return
        setTimeout(() => { if (source === mine && !document.hidden) connect() }, 2000)
      })
    }
    const onVisibility = () => {
      if (phone) {
        if (document.hidden) { source?.close(); source = undefined } else if (source === undefined) connect()
        return
      }
      void api.presence(page, !document.hidden).catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisibility)
    connect()
    return () => { document.removeEventListener('visibilitychange', onVisibility); source?.close() }
  }, [])

  function listen(source: EventSource) {
    // The person is looking at Duet: the unread markers are enough.
    source.addEventListener('notify', event => { if (document.hidden) void showNote(JSON.parse((event as MessageEvent<string>).data) as Note) })
    source.addEventListener('approvals', event => setApprovals(JSON.parse((event as MessageEvent<string>).data) as Approval[]))
    source.addEventListener('tasks', event => setTasks(JSON.parse((event as MessageEvent<string>).data) as Task[]))
    source.addEventListener('suggestions', event => setSuggestions(JSON.parse((event as MessageEvent<string>).data) as Suggestion[]))
    source.addEventListener('items', event => setItems(JSON.parse((event as MessageEvent<string>).data) as TrackedItem[]))
    source.addEventListener('schedule', event => setSchedule(JSON.parse((event as MessageEvent<string>).data) as Schedule))
    source.addEventListener('channels', event => { setChannels(JSON.parse((event as MessageEvent<string>).data) as Channel[]); setSynced(true) })
    source.addEventListener('open', () => setOffline(false))
    source.addEventListener('error', () => { if (!document.hidden) setOffline(true) })
    source.addEventListener('rev', event => setRev(Number((event as MessageEvent<string>).data)))
  }

  useEffect(() => {
    keepStorage()
    api.bootstrap().then(value => {
      setBoot(value)
      setOffline(false)
      setChannels(value.channels)
      setSynced(true)
      const remembered = localStorage.getItem(LAST_CHANNEL)
      const initial = value.channels.find(c => c.id === remembered) ?? value.channels.find(c => c.main) ?? value.channels[0]
      setChannelId(current => (value.channels.some(c => c.id === current) ? current : initial?.id))
    }).catch((error: unknown) => {
      const status = error instanceof ApiError ? error.status : 0
      // Signed out: what was saved belongs behind the login, so it goes.
      if (status === 401 || status === 403) forgetAll()
      // The host cannot be reached, but this device has a saved copy to show.
      else if (recall<Bootstrap>('boot') !== undefined) { setOffline(true); return }
      setFailure({ status, message: error instanceof Error ? error.message : String(error) })
    })
  }, [])

  // Keep the lists for the next launch.
  useEffect(() => { if (boot !== undefined && channels.length > 0) remember('boot', { ...boot, channels }) }, [boot, channels])
  useEffect(() => { remember('tasks', tasks) }, [tasks])
  useEffect(() => { remember('items', items) }, [items])

  const channel = useMemo(() => channels.find(c => c.id === channelId), [channels, channelId])

  // The open channel was removed somewhere else: fall back to the main thread.
  useEffect(() => {
    if (synced && channels.length > 0 && channelId !== undefined && channel === undefined) setChannelId(channels.find(c => c.main)?.id)
  }, [synced, channels, channelId, channel])

  // A reply counts as read while its channel is the one on screen.
  const watching = tab === 'chat' ? channel : undefined
  useEffect(() => {
    // The list saved from last time has no seen state: wait for the host's.
    if (!synced || watching === undefined || !onScreen || watching.seenAt >= watching.lastAt) return
    const at = watching.lastAt
    setChannels(list => list.map(c => (c.id === watching.id ? { ...c, seenAt: at, unread: 0 } : c)))
    // The host tells every other device too; a failure only leaves the count up.
    void api.markSeen(watching.id, at).catch(() => {})
  }, [synced, watching?.id, watching?.lastAt, watching?.seenAt, onScreen])

  // Where "new" starts in the open channel: what was unread when it was opened.
  // It stays put while the channel stays open, as in other chat apps, and
  // replies that arrive while it is open are not new.
  const newSince = useRef<{ id?: string; at: number }>({ at: Infinity })
  if (synced && watching?.id !== newSince.current.id) {
    newSince.current = { id: watching?.id, at: watching !== undefined && watching.unread > 0 ? watching.seenAt : Infinity }
  }

  // The Home Screen icon counts unread channels and tasks waiting on the person.
  const unreadCount = channels.filter(c => c.id !== watching?.id && c.unread > 0).length
  const waitingCount = tasks.filter(t => t.status === 'review' || approvals.some(a => a.taskId === t.id)).length
    + approvals.filter(a => a.taskId === undefined).length
    + items.filter(isDue).length + suggestions.filter(s => s.later !== true).length
  useEffect(() => { setBadge(unreadCount + waitingCount) }, [unreadCount, waitingCount])

  const openChannel = useCallback((id: string) => {
    haptic()
    transition(() => {
      setChannelId(id)
      localStorage.setItem(LAST_CHANNEL, id)
      setTab('chat')
      setLinked(undefined)
      setDrawer(false)
    })
  }, [])

  /** "Ask" on a meeting: in its channel, with the box started for them; otherwise a prep task. */
  const askAbout = useCallback(async (event: ScheduleEvent) => {
    const time = event.allDay ? 'all day' : `${clockFormat.format(event.start)}–${clockFormat.format(event.end)}`
    if (event.channelId !== undefined && channels.some(c => c.id === event.channelId)) {
      openChannel(event.channelId)
      setSeed({ key: Date.now(), text: `About ${event.title} (${time}): ` })
      return
    }
    const details = [
      `Meeting: ${event.title}`,
      `When: ${new Date(event.start).toDateString()}, ${time}`,
      event.location === undefined ? '' : `Where: ${event.location}`,
      event.attendees === undefined ? '' : `With: ${event.attendees}`,
      event.link === undefined ? '' : `Call: ${event.link}`,
    ].filter(Boolean).join('\n')
    const { task } = await api.createTask(
      `Help the person get ready for this meeting.\n\n${details}\n\nOpen the calendar event and look for related mail, Slack and tickets. Reply with a short brief: what it is about, who is coming, anything they owe or should raise, and open questions. Then answer what they ask about it.`,
      channelId,
      `Prep: ${event.title}`,
    )
    setTaskId(task.id)
    setTab('tasks')
  }, [channels, channelId, openChannel])

  const createChannel = useCallback(async (name: string) => {
    const { channel: created } = await api.createChannel(name)
    setChannels(current => (current.some(c => c.id === created.id) ? current : [...current, created]))
    openChannel(created.id)
  }, [openChannel])

  const removeChannel = useCallback(async (target: Channel) => {
    await api.removeChannel(target.id)
    setChannels(current => current.filter(c => c.id !== target.id))
  }, [])

  if (failure !== undefined) return <SignedOut failure={failure} />
  if (boot === undefined) return <div className="splash"><Mark size={44} /></div>

  // Tasks that are waiting on the person: an approval, or finished work to review.
  // Inside a channel the Tasks and Make tabs show only that channel's work;
  // the main thread shows everything.
  const scopeId = channel !== undefined && !channel.main ? channel.id : undefined
  const scopedTasks = scopeId === undefined ? tasks : tasks.filter(t => t.channelId === scopeId)
  const scopedSuggestions = scopeId === undefined ? suggestions : suggestions.filter(s => s.channelId === scopeId)
  const scopedItems = scopeId === undefined ? items : items.filter(i => i.channelId === scopeId)
  // Also what is due: a tracked item counts from the day it is due until it is checked off.
  const attention = scopedTasks.filter(t => t.status === 'review' || approvals.some(a => a.taskId === t.id)).length
    + scopedItems.filter(isDue).length + scopedSuggestions.filter(s => s.later !== true).length
  const initial = boot.machine.user.slice(0, 1).toUpperCase()
  /** Channel id → replies not read yet, for every channel but the one on screen. */
  const unread = new Map(channels.filter(c => c.id !== watching?.id && c.unread > 0).map(c => [c.id, c.unread]))
  const go = (id: Tab) => {
    haptic()
    const from = ORDER.indexOf(tab)
    const to = ORDER.indexOf(id)
    transition(() => {
      if (id === 'tasks' && tab === 'tasks') setTaskId(undefined)
      setLinked(undefined)
      setTab(id)
    }, to > from ? 'forward' : to < from ? 'back' : 'fade')
  }
  const channelList = (sections?: ReactNode, onCollapse?: () => void) => (
    <ChannelList
      channels={channels}
      unread={unread}
      activeId={channelId}
      waiting={new Set(approvals.filter(a => a.taskId === undefined).map(a => a.channelId))}
      onOpen={openChannel}
      onCreate={createChannel}
      onRemove={removeChannel}
      sections={sections}
      onCollapse={onCollapse}
    />
  )
  // On a wide screen the sections sit in the sidebar and the bottom bar goes away.
  const sideTabs = (
    <nav className="side-tabs" aria-label="Sections">
      {TABS.map(({ id, label, icon: Icon }) => (
        <button key={id} className="channel" aria-current={tab === id && linked === undefined ? 'page' : undefined} onClick={() => go(id)}>
          <span className="channel-icon"><Icon size={18} strokeWidth={1.8} /></span>
          <span className="channel-name">{label}</span>
          {id === 'tasks' && attention > 0 && <span className="side-count" data-tip={`${attention} ${attention === 1 ? 'thing needs' : 'things need'} you in Tasks: finished tasks to look at, approvals, offers and due items`}>{attention}</span>}
        </button>
      ))}
    </nav>
  )

  return (
    <div className="app">
      <Tooltip />
      <aside className={`sidebar${sidebarOpen ? '' : ' collapsed'}`}>
        {channelList(sideTabs, () => { setSidebarOpen(false); localStorage.setItem(SIDEBAR, 'off') })}
      </aside>

      <Drawer open={drawer} onOpenChange={setDrawer}>{channelList()}</Drawer>

      {sheet && channel !== undefined && <ChannelSheet key={channel.id} channel={channel} onClose={() => setSheet(false)} />}

      <VoiceMode.Provider value={voiceMode}>
      <FileLinks.Provider value={openLink}>
      <main className="stage">
        {voice !== undefined && (
          <Voice
            key={`${voice.kind}:${voice.id}`}
            kind={voice.kind}
            id={voice.id}
            where={voice.kind === 'tasks'
              ? tasks.find(t => t.id === voice.id)?.title ?? 'Task'
              : channels.find(c => c.id === voice.id)?.main === false ? `#${channels.find(c => c.id === voice.id)?.name}` : 'Everything'}
            slot={voiceSlot}
            controls={voiceControls}
            onOpen={() => openTarget({ kind: voice.kind === 'tasks' ? 'task' : 'channel', id: voice.id })}
            onClose={() => setVoice(undefined)}
          />
        )}
        <header className="topbar">
          {!sidebarOpen && (
            <button className="bar-button sidebar-open" aria-label="Show the sidebar" data-tip="Show the sidebar: channels and sections" onClick={() => { setSidebarOpen(true); localStorage.setItem(SIDEBAR, 'on') }}>
              <PanelLeftOpen size={17} strokeWidth={1.8} />
            </button>
          )}
          <button className="bar-button menu-button" aria-label="Channels" data-tip="Your channels" onClick={() => setDrawer(true)}>
            <MenuGlyph />
            {(unread.size > 0 || approvals.some(a => a.taskId === undefined && a.channelId !== channelId)) && <span className="badge" aria-label="Something new" />}
          </button>
          <div className="topbar-center">
            <button className="bar-button home-button" aria-label="Main thread" data-tip="Go to Everything, the main thread" onClick={() => {
              const main = channels.find(c => c.main)
              if (main !== undefined) openChannel(main.id)
            }}>
              <Mark size={24} />
            </button>
            {tab !== 'computer' && channel !== undefined && (!channel.main || tab === 'chat') && (
              <button className="channel-chip" aria-label="Channel settings" data-tip="Channel settings: its name and standing rules" onClick={() => setSheet(true)}>
                {channel.main ? 'Everything' : <><span>#</span>{channel.name}</>}
                {channel.rules.length > 0 && <i title="This channel has rules" />}
                <SlidersHorizontal size={13} />
              </button>
            )}
            {tab === 'chat' && channel?.running === true && <span className="bar-status">Working</span>}
            {offline && <span className="offline-chip" role="status">Offline · showing saved</span>}
          </div>
          {tab === 'chat' && linked === undefined && channel !== undefined && (
            <button
              className="bar-button panel-toggle"
              aria-label="Side panel"
              data-tip={wide ? 'Show or hide the side panel: upcoming meetings, tasks and files' : 'Upcoming meetings, tasks and files for this channel'}
              aria-pressed={panel}
              onClick={() => {
                if (!wide) return setPanelSheet(true)
                setPanel(shown => { localStorage.setItem(PANEL, shown ? 'off' : 'on'); return !shown })
              }}
            >
              <PanelRight size={17} strokeWidth={1.8} />
            </button>
          )}
          <div className="account">
            <button className="avatar" aria-label="Account" data-tip="Settings: voice, dictation, phone access" aria-expanded={account} onClick={() => setAccount(v => !v)}>
              {initial}
            </button>
            {account && (
              <div className="popover" role="menu">
                <div className="popover-title">{boot.machine.user}</div>
                <div className="popover-sub">{boot.machine.hostname}</div>
                <NotifyRow notifications={notifications} />
                <SendModeRow />
                <CalendarRow autoRefresh={schedule.autoRefresh} />
                <VoiceRows />
                <a className="popover-link" href="/" role="menuitem">Open the dsh app</a>
              </div>
            )}
          </div>
        </header>

        {linked !== undefined && (
          <Viewer key={linked.file.path} file={linked.file} url={linked.made ? undefined : api.fileUrl} backLabel="Back" onBack={() => setLinked(undefined)} />
        )}
        {linked === undefined && tab === 'chat' && (
          <NowBar
            key={channel?.id}
            // A channel shows its own meetings, items and tasks; Everything shows all of them.
            schedule={channel === undefined || channel.main ? schedule : { ...schedule, events: schedule.events.filter(e => e.channelId === channel.id) }}
            scope={channel === undefined || channel.main ? undefined : channel.name}
            channels={channels}
            due={items.filter(i => i.status === 'open' && (channel === undefined || channel.main || i.channelId === channel.id) && ['late', 'today'].includes(dueLabel(i.due)?.tone ?? '')).length}
            waiting={tasks.filter(t => (channel === undefined || channel.main || t.channelId === channel.id) && (t.status === 'review' || approvals.some(a => a.taskId === t.id))).length
              + approvals.filter(a => a.taskId === undefined && (channel === undefined || channel.main || a.channelId === channel.id)).length}
            onTasks={() => go('tasks')}
            onAsk={event => { void askAbout(event).catch(() => {}) }}
          />
        )}
        {linked === undefined && tab === 'chat' && (
          <Chat
            kind="channels"
            id={channel?.id}
            placeholder={channel?.main === false ? `Message #${channel.name}` : 'Message Duet'}
            emptyTitle={channel?.main === false ? `#${channel.name}` : 'What needs doing?'}
            emptyText={channel?.main === false
              ? 'This channel is empty. Say what it is for, and what you want handled here.'
              : 'Message it like you would a person. It works on this machine and tells you when something is ready.'}
            approvals={approvals.filter(a => a.channelId === channel?.id && a.taskId === undefined)}
            suggestions={suggestions.filter(s => s.channelId === channel?.id && s.later !== true)}
            onChannel={openChannel}
            tasks={tasks.filter(t => t.channelId === channel?.id)}
            newSince={newSince.current.at}
            seed={seed}
            onOpenTask={id => { setTaskId(id); go('tasks') }}
          />
        )}
        {linked === undefined && tab === 'tasks' && (
          <Tasks
            tasks={scopedTasks}
            items={scopedItems}
            suggestions={scopedSuggestions}
            onChannel={openChannel}
            scopeId={scopeId}
            channels={channels}
            rev={rev}
            approvals={approvals}
            channelId={channelId}
            openId={taskId}
            onOpen={setTaskId}
          />
        )}
        {linked === undefined && tab === 'make' && (
          <Make
            refreshKey={rev}
            scopeId={scopeId}
            channelId={channelId}
            tasks={scopedTasks}
            onOpenTask={id => { setTaskId(id); go('tasks') }}
          />
        )}
        {linked === undefined && tab === 'computer' && (
          <Computer
            machine={boot.machine}
            rev={rev}
            onOpenThread={thread => {
              if (thread.kind === 'channel') return openChannel(thread.id)
              setTaskId(thread.id)
              setTab('tasks')
            }}
          />
        )}

        <nav className="tabbar" aria-label="Sections">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} className="tab" aria-label={label} aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>
              <Icon size={24} strokeWidth={1.8} />
              {id === 'tasks' && attention > 0 && <span className="tab-count" data-tip={`${attention} ${attention === 1 ? 'thing needs' : 'things need'} you in Tasks: finished tasks to look at, approvals, offers and due items`}>{attention}</span>}
            </button>
          ))}
        </nav>
      </main>
      {tab === 'chat' && linked === undefined && channel !== undefined && ((wide && panel) || (!wide && panelSheet)) && (() => {
        const body = (
          <ChannelPanel
            channel={channel}
            tasks={scopedTasks}
            approvals={approvals}
            events={channel.main ? schedule.events : schedule.events.filter(e => e.channelId === channel.id)}
            items={items.filter(i => i.status === 'open' && (channel.main || i.channelId === channel.id))}
            onOpenItem={item => { setPanelSheet(false); if (item.taskId !== undefined) setTaskId(item.taskId); go('tasks') }}
            rev={rev}
            onOpenTask={id => { setPanelSheet(false); setTaskId(id); go('tasks') }}
            onOpenFile={file => { setPanelSheet(false); setLinked({ file, made: true }) }}
            onAllTasks={() => { setPanelSheet(false); go('tasks') }}
            onAllFiles={() => { setPanelSheet(false); go('make') }}
            onAsk={event => { setPanelSheet(false); void askAbout(event).catch(() => {}) }}
          />
        )
        if (wide) return <aside className="panel" aria-label={channel.main ? 'Everything' : `About #${channel.name}`}>{body}</aside>
        return (
          <div className="scrim sheet-scrim" onClick={() => setPanelSheet(false)}>
            <div className="sheet panel-sheet" role="dialog" aria-label={channel.main ? 'Everything' : `About #${channel.name}`} onClick={event => event.stopPropagation()}>
              <div className="sheet-head">
                <h2>{channel.main ? 'Everything' : `#${channel.name}`}</h2>
                <button type="button" className="icon-button" aria-label="Close" onClick={() => setPanelSheet(false)}><X size={20} /></button>
              </div>
              {body}
            </div>
          </div>
        )
      })()}
      </FileLinks.Provider>
      </VoiceMode.Provider>
    </div>
  )
}

function SignedOut({ failure }: { failure: { status: number; message: string } }) {
  const signedOut = failure.status === 401 || failure.status === 403
  return (
    <div className="splash">
      <Mark size={44} />
      <h1>{signedOut ? 'Sign in to dsh first' : 'Could not reach dsh'}</h1>
      <p>
        {signedOut
          ? 'Duet uses the same login as the dsh web app. Open dsh, sign in, then come back to this page.'
          : failure.message}
      </p>
      {signedOut
        ? <a className="button" href="/">Open dsh</a>
        : <button className="button" onClick={() => location.reload()}>Try again</button>}
    </div>
  )
}

const NOTIFY_TEXT: Record<NotifyState, string> = {
  unsupported: 'Not available in this browser. On an iPhone, add Duet to the Home Screen first.',
  off: 'Off',
  blocked: 'Blocked in this browser\'s site settings',
  page: 'On while Duet is open',
  push: 'On for this device',
}

function SendModeRow() {
  const [mode, setMode] = useState(sendMode)
  return (
    <div className="popover-block">
      <div className="popover-row">
        <span><b>Messages while it works</b><small>{SEND_MODES.find(m => m.id === mode)?.hint}</small></span>
      </div>
      <div className="segmented" role="radiogroup" aria-label="Messages while it works">
        {SEND_MODES.map(option => (
          <button key={option.id} role="radio" aria-checked={mode === option.id} onClick={() => { setSendMode(option.id); setMode(option.id) }}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Calendar auto-refresh: the settings flag for the Now bar's own calendar reads. */
function CalendarRow({ autoRefresh }: { autoRefresh: boolean }) {
  const change = (on: boolean) => { void api.setScheduleAutoRefresh(on).catch(() => {}) }
  return (
    <OnOffRow
      label="Calendar auto-refresh"
      hint="Re-reads your calendar every few hours for the Now bar, between 07:00 and 21:00. Off: press Refresh in the bar instead."
      on={autoRefresh}
      onChange={change}
    />
  )
}

/** Voice settings: who listens, which voice answers, how fast it talks. */
function VoiceRows() {
  const [prefs, setPrefs] = useState(voicePrefs)
  const [listeners, setListeners] = useState<string[]>()
  useEffect(() => { void api.dictation().then(d => setListeners(d.listeners)).catch(() => {}) }, [])
  const change = (update: Partial<VoicePrefs>) => { setVoicePrefs(update); setPrefs(voicePrefs()) }
  const choices = LISTENERS.filter(l => listeners?.includes(l.id))
  return (
    <>
      {choices.length > 1 && (
        <div className="popover-block">
          <div className="popover-row">
            <span><b>Speech to text</b><small>{LISTENERS.find(l => l.id === prefs.listener)?.hint}</small></span>
          </div>
          <div className="segmented" role="radiogroup" aria-label="Speech to text">
            {choices.map(option => (
              <button key={option.id} role="radio" aria-checked={prefs.listener === option.id} onClick={() => change({ listener: option.id })}>{option.label}</button>
            ))}
          </div>
          {prefs.listener === 'cloud' && (
            <label className="field">
              <span>Words to expect: names and terms it should spell your way, separated by commas.</span>
              <input
                value={prefs.terms}
                placeholder="Priya, Tailscale, dsh"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                onChange={event => change({ terms: event.target.value })}
              />
            </label>
          )}
        </div>
      )}
      <div className="popover-block">
        <div className="popover-row">
          <span><b>Voice</b><small>The voice that answers in voice mode.</small></span>
        </div>
        <div className="segmented wrap" role="radiogroup" aria-label="Voice">
          {VOICES.map(option => (
            <button key={option.id} role="radio" aria-checked={prefs.voice === option.id} onClick={() => change({ voice: option.id })}>{option.label}</button>
          ))}
        </div>
      </div>
      <div className="popover-block">
        <div className="popover-row">
          <span><b>Speaking speed</b><small>How fast replies are read out.</small></span>
        </div>
        <div className="segmented" role="radiogroup" aria-label="Speaking speed">
          {SPEEDS.map(option => (
            <button key={option.value} role="radio" aria-checked={prefs.speed === option.value} onClick={() => change({ speed: option.value })}>{option.label}</button>
          ))}
        </div>
      </div>
      <div className="popover-block">
        <div className="popover-row">
          <span><b>Thinking in voice mode</b><small>{EFFORT_HINT[prefs.effort]}</small></span>
        </div>
        <div className="segmented" role="radiogroup" aria-label="Thinking in voice mode">
          {EFFORTS.map(option => (
            <button key={option.value} role="radio" aria-checked={prefs.effort === option.value} onClick={() => change({ effort: option.value })}>{option.label}</button>
          ))}
        </div>
      </div>
      <div className="popover-block">
        <div className="popover-row">
          <span><b>Pause that ends your turn</b><small>Shorter answers sooner; longer lets you stop and think mid-sentence.</small></span>
        </div>
        <div className="segmented" role="radiogroup" aria-label="Pause that ends your turn">
          {PAUSES.map(option => (
            <button key={option.value} role="radio" aria-checked={prefs.pause === option.value} onClick={() => change({ pause: option.value })}>{option.label}</button>
          ))}
        </div>
      </div>
      <OnOffRow
        label="Fill the silence"
        hint="Says “lemme think” the moment you stop, and “still on it” during long searches."
        on={prefs.ack}
        onChange={ack => change({ ack })}
      />
      <OnOffRow
        label="Turbo web search"
        hint="Voice turns search in about 0.2 s instead of 0.7 s. English only, a little less thorough."
        on={prefs.turbo}
        onChange={turbo => change({ turbo })}
      />
    </>
  )
}

const EFFORT_HINT: Record<VoiceEffort, string> = {
  off: 'No reasoning: fastest replies, simplest answers.',
  low: 'A little reasoning: quick, and fine for most talk.',
  medium: 'More careful, a bit slower to start talking.',
  same: 'Same effort as typed messages: slowest to start talking.',
}

function OnOffRow({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="popover-block">
      <div className="popover-row">
        <span><b>{label}</b><small>{hint}</small></span>
      </div>
      <div className="segmented" role="radiogroup" aria-label={label}>
        <button role="radio" aria-checked={on} onClick={() => onChange(true)}>On</button>
        <button role="radio" aria-checked={!on} onClick={() => onChange(false)}>Off</button>
      </div>
    </div>
  )
}

function NotifyRow({ notifications }: { notifications: ReturnType<typeof useNotifications> }) {
  const { state, error, enable, disable } = notifications
  const [tested, setTested] = useState<string>()
  return (
    <div className="popover-block">
      <div className="popover-row">
        <span><b>Notifications</b><small>{NOTIFY_TEXT[state]}</small></span>
        {(state === 'off' || state === 'page') && <button className="mini" onClick={() => void enable()}>Turn on</button>}
        {state === 'push' && <button className="mini quiet" onClick={() => void disable()}>Turn off</button>}
      </div>
      {state === 'push' && (
        <button className="popover-link as-button" onClick={() => {
          setTested('Sending…')
          api.pushTest().then(r => setTested(r.sent > 0 ? 'Sent. It should arrive in a few seconds.' : r.devices === 0 ? 'This device is not registered with the host. Turn notifications off and on again.' : 'The push service did not accept it.'))
            .catch((failure: unknown) => setTested(failure instanceof Error ? failure.message : String(failure)))
        }}>Send a test</button>
      )}
      {tested !== undefined && <small className="popover-note">{tested}</small>}
      {error !== undefined && <small className="popover-note" role="alert">{error}</small>}
    </div>
  )
}
