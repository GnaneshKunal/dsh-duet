# dsh-duet

A messaging-style web app for DeepSeek Harness, served by the dsh web host at `/duet`.

- **Channels**: each channel is one long-lived dsh session. All channels share one workspace (`~/.dsh/duet`, or `DSH_DUET_WORKSPACE`), seeded with `AGENTS.md` (persona), `MEMORY.md` (shared memory) and `made/` (finished work). Plugin state lives in `~/.dsh/state/duet/state.json`.
- **Host plugin** (`index.js`, `src/host`): a small JSON + SSE API at `/duet/api/*` over dsh's own session Remotes. Every route uses the web server's default `required` auth.
- **Web app** (`web/`): Vite + React, built to `web/dist` and served by the plugin.

## Develop

A separate profile keeps restarts away from the main `web` profile:

    dsh duet-dev --no-open        # host on http://127.0.0.1:3083, prints a login URL
    cd web && npm run dev         # rebuilds web/dist on change

Open the printed login URL once, then go to `http://127.0.0.1:3083/duet/`.
Host files hot-reload (the profile's `hmr.root` points at this checkout).

## Install into the main profile

    cd web && npm run build
    dsh plugin --profile web add /Users/gnanesh/self/dsh-duet

Then restart `dsh web`.

## Reuse map

Duet is a face on dsh. The plugin owns only what dsh has no concept of
(channels, the task list, the screens); everything else comes from dsh.

| Feature | dsh piece |
|---|---|
| Chat, channels | Session Remotes (`session.create`, `prompt`, `follow`) |
| Approvals | `approval/request` waterfall; later Auto authorization review as the filter |
| Routines, morning brief | Schedule plugin and its agent tool |
| Dictation | Voice input (`speech.transcribe`) |
| Spoken replies | Read aloud |
| Task progress | Timeline task tree and reports |
| Computer tab | Persistent terminals, jobs, Computer use |
| Connectors | Connectors and the MCP manager |
| Survives restarts | Session auto-resume |
| Memory, channel rules | Instructions files in the shared workspace |
| Make tab | `deliverables/presented` events and workspace files |
| Notifications | `dsh-notify-me` forwarding |

## Status

Working: main thread, channels, streaming chat, stop, approval cards, tasks
(own thread per task, live status, started from the Tasks tab or by the agent
with `start_task`, reported back into the channel when finished), channels
created by the agent with `create_channel`, Make (files in `made/`), routines
(dsh's scheduler), persona and shared memory. Every open page follows changes
live: channels, working and unread markers, tasks, files and routines.

Not built yet: dictation and voice, computer view, notifications, connectors
view, attachments, per-channel rules.

Known: schedules live in the shared dsh home, so a routine created on the
`duet-dev` host is also visible to the main `web` host. The task and channel
rules live in the workspace `AGENTS.md`, which is seeded once and never
overwritten; an existing workspace needs those sections added by hand.
