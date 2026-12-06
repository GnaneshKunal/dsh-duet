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
(dsh's scheduler), Computer (machine facts, live work, background jobs from
dsh's job registry with output and stop, workspace files), persona and shared
memory. Every open page follows changes live.

Notifications: the page is installable (manifest and service worker). With
permission, an open but hidden page shows a notification for a finished reply,
a finished task or an approval request. With no page connected the host sends
a Web Push. The push carries no payload; the service worker fetches the text
from this host with the login cookie. Push needs HTTPS or localhost, and on an
iPhone the page must first be added to the Home Screen. Delivery to a real
device has not been tested yet. `pushContact` in the plugin config sets the
VAPID contact (default `mailto:duet@example.com`).

Scope: inside a channel, Tasks, routines and Make show only that channel's
work; the main thread shows everything. Conversations are separate per channel
and per task, but all of them share one workspace folder and one memory file.
A file in `made/` is filed under the channel whose turn wrote it.

Phone access (Computer tab): detects Tailscale, turns `tailscale serve` on and
off for this host (tailnet only; it never enables Funnel itself, but shows and
can switch off a Funnel address set up by hand), and shows a QR code. The code
opens `/duet/enter#<sign-in code>`, the one page served without a login, which
trades the code for a cookie. The dsh host must be started with
`--trusted-host <machine>.<tailnet>.ts.net`, or it refuses the phone; the card
says so when that is missing.

Attachments: the `+` button uploads files or photos (25 MB each) into the
workspace's `inbox/` folder; the message names them on its last line, the agent
opens them with `read` or `read_image`, and the bubble shows them as thumbnails
or chips.

Channel rules: tap the channel chip to rename a channel or give it standing
rules. dsh has no per-session instructions, so the rules travel in front of the
person's next message (once, again after a change or a compaction) inside a
marked block that the page cuts out of the thread. Tasks started from a channel
begin with its rules.

Touch: the page frame is fixed and only lists scroll; the channel list follows
the finger from the left edge; on a sub-page the same swipe goes back; the tab
bar steps aside while the keyboard is open.

Connectors (Computer tab): lists dsh's MCP servers with their live state and a
reconnect button. Adding and signing in stays in the dsh app's settings.

Dictation: the mic records in the page, resamples to the 16 kHz mono WAV that
dsh's `speech.transcribe` Remote expects, and puts the recognised words into
the draft. It needs `@deepseek-ai/dsh-experimental-voice-input-bundle` in the
profile; the recogniser is whichever one the profile selects (the dev profile
uses the local SenseVoice model, so no audio leaves the machine). Without the
bundle the mic stays disabled.

Voice mode: the round voice button opens a bar above the message box; the
conversation stays on screen. The page keeps one microphone stream open,
detects the end of a sentence by silence, transcribes it through the same
speech service and sends it with a hidden note asking for a short spoken
answer. The reply is spoken while it streams: each finished sentence is
synthesized at once and the pieces play back to back. Talking over the reply,
or tapping the circle, stops it. Only the opening sentences are read out:
from the first list item, table or code block on, the reply is for reading.
Voice mode belongs to the app, so it keeps running on other tabs and
conversations, shown as a pill at the top with mute and end buttons. Speech comes from dsh's `textToSpeech`
service when the profile has a working provider; otherwise a Mac host speaks
with a system voice (`say`, plugin config `voice`, default Samantha), and as a
last resort the device's own voice is used.

Known: schedules live in the shared dsh home, so a routine created on the
`duet-dev` host is also visible to the main `web` host. The task and channel
rules live in the workspace `AGENTS.md`, which is seeded once and never
overwritten; an existing workspace needs those sections added by hand.
