# dsh-duet

A messaging-style app for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh).
You message an agent that works on your own computer, from the desktop or from
your phone: channels, tasks that run on their own, finished work, routines,
dictation and a voice mode.

Duet is a dsh plugin. It serves a web app at `/duet` on the dsh web host you
already run, and reuses dsh for everything dsh already does: sessions,
approvals, scheduling, background jobs, connectors and speech. The plugin only
adds what dsh has no concept of: channels, a task list and the screens.

This is an independent project. It is not affiliated with or endorsed by
DeepSeek or any other company. It is early (`0.1.0`) and built against one dsh
version, `0.2.3-alpha.4`.

<p>
  <img src="docs/screenshots/f1-chat.png" width="190" alt="The #f1 channel: a spoken back-and-forth about the next season's first race" />
  <img src="docs/screenshots/channel-list.png" width="190" alt="The channel list: Everything, f1, hip-hop, kanye and ai" />
  <img src="docs/screenshots/voice-mode.png" width="190" alt="Voice mode in #f1: the circle floats above a shorter message box, with mute and end beside it" />
  <img src="docs/screenshots/voice-settings.png" width="190" alt="The account menu's voice settings: speech to text, voice, speaking speed, thinking, pause and fill the silence" />
  <img src="docs/screenshots/task-list.png" width="190" alt="The Tasks tab with one task ready for review" />
  <img src="docs/screenshots/made-file.png" width="190" alt="The Make tab showing a finished table of 2026 race winners" />
</p>

## What it does

- **Chat and channels.** A main thread ("Everything") plus channels. Each
  channel is one long-lived dsh session; all of them share one workspace and
  one memory file. The agent can create a channel when you ask. A channel can
  carry standing rules.
- **Tasks.** Hand off work that runs in its own thread, from the Tasks tab or
  by asking in chat. Each task shows as working, needing you, or ready for
  review, and reports back into the channel it came from.
- **Steer or queue.** A message sent while the agent is working either steers
  the current turn (the default) or waits for it to finish. Choose which in
  the account menu.
- **Approvals.** When the agent needs permission, a card appears in the thread
  with Approve once and Decline.
- **Routines.** Schedules the agent sets up through dsh's scheduler, such as a
  weekday morning brief. Pause, resume, run now or delete them from the Tasks
  tab.
- **Make.** Files the agent finishes into the workspace's `made/` folder, with
  a viewer.
- **Computer.** The machine, what is running now, background jobs with their
  output and a stop button, workspace files, connectors and phone access.
- **Attachments.** Send files and photos; the agent opens them from the
  workspace.
- **Dictation.** Speak into the message box; the words land in your draft.
- **Voice mode.** A hands-free conversation: it listens, answers out loud while
  it is still writing, and listens again. Voice replies are plain talk, with
  no lists or tables, so the whole answer is spoken.
- **Phone.** Installable to the home screen, with touch gestures,
  notifications and a QR code for signing in over Tailscale.
- **Feels like an app.** Sections slide in the direction you move and
  channels fade in (view transitions), taps give a haptic tick on iOS 18+,
  the Home Screen icon shows a count of unread channels and waiting tasks,
  the screen stays on during voice mode, and tapping a notification opens the
  channel or task it is about.
- **Offline-friendly.** The app and your recent conversations are kept on the
  device, so it opens at once and still opens when the computer is unreachable.
- **A way in from dsh.** The stock dsh app gets a Duet link at the foot of its
  sidebar; Duet's account menu links back.
- **Live.** Every open page follows changes as they happen; nothing needs a
  refresh.

## Requirements

- dsh `0.2.3-alpha.4` with the web host (`dsh web`), and Node 22 or later.
- A model configured in your dsh profile. Attachments with pictures need a
  model that accepts images.
- Optional, for dictation and voice mode: the
  `@deepseek-ai/dsh-experimental-voice-input-bundle` in the profile.
- Optional, for phone access: [Tailscale](https://tailscale.com) on the
  computer and the phone.

## Install

Add the plugin to a dsh profile (`web` here) from npm:

    dsh plugin --profile web add @gnanesh/dsh-duet

Then list it in the profile's bundles, in `~/.dsh/profiles/web/package.json`:

    "dsh": { "profile": { "bundles": ["...", "@gnanesh/dsh-duet"] } }

Or from a checkout, which needs the web app built first:

    git clone https://github.com/GnaneshKunal/dsh-duet
    cd dsh-duet/web && npm install && npm run build && cd ..
    dsh plugin --profile web add "$(pwd)"

Restart the dsh web host, sign in as usual, and open `/duet/` on the same
address, for example `http://127.0.0.1:3080/duet/`.

On first start the plugin creates the workspace and seeds it with `AGENTS.md`
(how the agent should behave), `MEMORY.md` (shared memory) and `made/`.
Existing files are never overwritten.

## Settings

Set these on the plugin's entry in the profile's `cordis.patch.yml`:

| Setting | Default | Purpose |
|---|---|---|
| `path` | `/duet` | Where the app is mounted. |
| `workspacePath` | `~/.dsh/duet` (or `DSH_DUET_WORKSPACE`) | The folder all channels and tasks work in. |
| `statePath` | `~/.dsh/state/duet` (or `DSH_DUET_STATE`) | Where channels, tasks and push subscriptions are kept. |
| `voice` | `Samantha` | The macOS system voice used for spoken replies. |
| `dictation` | `parakeet` | `parakeet` transcribes on this Mac with NVIDIA Parakeet; `dsh` always uses dsh's speech service. |
| `parakeetModel` | `mlx-community/parakeet-tdt-0.6b-v2` | The Parakeet model to load. |
| `speechKeyFile` | `<statePath>/openrouter.key` | An OpenRouter key for the expressive cloud voice. `DUET_OPENROUTER_API_KEY` in the environment wins over it. |
| `cloudVoices` | Qwen 3.1 Flash, then Kokoro | The cloud voices to try in order: a list of `{ model, voice, tags, instructions }`. `tags: true` means the model performs `[laughing]` and the like. |
| `pushContact` | `mailto:duet@example.com` | Contact address sent to push services (VAPID). |

Two hosts must not share one `statePath`: each keeps the state in memory and
the last one to write wins.

## Using it from a phone

The Computer tab has a Phone card. It detects Tailscale and can turn
`tailscale serve` on and off for the dsh host, which makes Duet reachable from
your own devices on your tailnet over HTTPS. It then shows a QR code that
signs the phone in.

- Start the dsh host with `--trusted-host <machine>.<tailnet>.ts.net`, or dsh
  refuses requests that arrive under that name. The card says so when it is
  missing.
- The card never makes Duet public. If you set up Tailscale Funnel by hand, the
  card shows that and can switch it off.
- The QR code opens `/duet/enter`, the only page served without a login. It
  trades a sign-in code for a cookie. The code stays valid until the host
  restarts, so treat the QR code like a password.
- On an iPhone, use Share → Add to Home Screen. Notifications only work from
  the installed app.

## Dictation and voice

On a Mac with Apple Silicon, speech is transcribed locally with NVIDIA
Parakeet (TDT 0.6B v2) through `parakeet-mlx`: about a third fewer errors than
SenseVoice in English, and a sentence takes around a tenth of a second. The
host starts it with `uv` (which must be installed) and keeps it loaded; the
first start downloads the model, about 600 MB. No audio leaves the computer.

Elsewhere, or when Parakeet cannot start, dictation uses dsh's voice input
bundle. The recogniser is whichever one the profile selects; with the local
SenseVoice provider no audio leaves the
computer. Without the bundle the microphone buttons stay disabled.

With an OpenRouter key set (the same one the cloud voice uses), voice settings
offer **Cloud** speech-to-text, which is what listens unless you pick another: Microsoft MAI-Transcribe 2.5, about $0.10
an hour of talking and a second slower than Parakeet, but it keeps to your
words with people talking nearby, where Parakeet loses some. Its "Words to
expect" field takes names and terms it should spell your way. The recording
goes to OpenRouter only while Cloud is chosen; if it fails, or there is no
key, Parakeet answers instead. `cloudListener` in the bundle config picks another OpenRouter model.

**Dictation.** The page records the microphone, converts the recording to the
16 kHz mono WAV that dsh's `speech.transcribe` expects, and puts the recognised
words into the draft. Recordings are limited by the profile's speech settings
(two minutes by default).

**Settings.** The account menu has the voice choices, kept on each device:
which recogniser listens (Parakeet or dsh's), which voice answers (Luna by
default) and how fast it talks (0.9× to 1.5×). Four more settings trade
care for speed:

| Setting | Default | What it does |
|---|---|---|
| Thinking in voice mode | Low | Reasoning effort for spoken turns: Off, Low, Medium, or Typed (the same as typed turns). A typed turn puts the session's own effort back. |
| Pause that ends your turn | 0.6 s | How long a quiet moment must last before what you said is sent. |
| Fill the silence | On | Says "lemme think", "one sec" or similar as soon as you stop, and "still on it" when the agent has been quiet for six seconds (at most twice per answer). The phrases are rendered once and cached. |
| Turbo web search | On | Asks the agent to call Parallel's `web_search` in turbo mode (about 0.2 s). This needs `x-parallel-mcp-config: {"web_search":{"model_choice":["mode"]}}` on the Parallel MCP server in the profile. |

**Voice mode.** The round button opens a bar above the message box; the
conversation stays on screen.

- It detects the end of a sentence by silence and sends what you said.
- The reply is spoken while it streams: each finished sentence is synthesized
  at once and streamed: each piece starts playing with its first bytes
  (about 0.6 s), and the pieces play back to back. The very first piece is cut at
  the first comma or dash, so a short clip starts the voice sooner.
- Voice replies are plain talk. A list that slips in is read out without its
  markers; tables and code blocks are for reading.
- Talk over the reply or tap the circle to stop it. Mute stops it hearing you.
- It keeps running when you switch tabs or channels, shown as a pill at the
  top, until you end it.

Spoken replies try, in order:

1. An expressive cloud voice through OpenRouter, when a key is set (see
   `speechKeyFile`). The default is Qwen-Audio 3.1 TTS Flash, about $0.0003 a
   reply, which performs delivery tags. In voice mode the agent is asked to talk
   like a person: the odd "uhm" or "..." pause, and tags such as `[laughing]` or
   `[sighing]` where the moment calls for one. The chat and notifications hide
   the tags. When Qwen is refused (for example a 402 while the account is low)
   Kokoro stands in, and a refused model is not asked again for ten minutes.
   Only the reply's text is sent; your voice is transcribed on the computer.
2. dsh's `textToSpeech` service, when the profile has a working provider (add
   `@deepseek-ai/dsh-read-aloud-bundle`).
3. On a Mac host, a system voice through `say`.
4. As a last resort, the phone's or browser's own voice.

## Installed app and offline use

Duet is a web app you can install: Add to Home Screen on a phone, or the
install button in a desktop browser's address bar.

- A service worker keeps the page, scripts, styles and fonts on the device.
  A page load asks the host first and falls back to the saved copy after 2.5
  seconds or when the host cannot be reached, so a new build shows up on the
  next load.
- The page keeps the channel list, the task list and the last 80 items of up
  to 24 recently opened threads in the browser's storage. It starts from
  those and replaces them when the host answers, which is what makes opening
  the app and switching channels immediate.
- While the host is unreachable a chip says "Offline · showing saved". You can
  read; sending needs the host, and a message that fails is marked "Not sent".
- The saved copy is removed when the host says you are signed out. It is not
  encrypted, so it is as private as the browser profile it lives in.
- The API and the sign-in page are never cached.

## Notifications

With permission, a hidden page shows a notification for a finished reply, a
finished task or an approval request. Each open page tells the host whether it
is on screen; when none is (no page open, or only tabs in the background), the
host also sends a Web Push, so a Duet tab left open on the desktop does not
keep the phone quiet.

The agent can also send a notification itself with its `notify_user` tool.
The seeded `AGENTS.md` tells it to do so when a reminder or scheduled
instruction fires, so a routine that runs in a channel reaches the phone with
the reminder text. When it does, the usual "reply finished" notification for
that turn is skipped. The push carries no content; the service worker fetches the
text from your own host with the login cookie. Push needs HTTPS or localhost.

## How it is built

- **Host plugin** (`index.js`, `src/host/`): a small JSON and server-sent-events
  API at `/duet/api/*` on top of dsh's own services. Every route requires the
  dsh login, except the sign-in page described above.
- **Web app** (`web/`): Vite, React and TypeScript, built to `web/dist` and
  served by the plugin.
- **dsh sidebar link** (`client.js`): the package's browser half for the stock
  dsh app, declared under `dsh.client` in `package.json`. It registers one link
  in the sidebar's `sidebar.footer.action` seat. It is written by hand in the
  module format dsh's client loader expects, so it has no build step.

| Feature | dsh piece it uses |
|---|---|
| Chat, channels, task threads | Session Remotes (`session.create`, `prompt`, `follow`, `cancel`) |
| Approvals | dsh approval requests |
| Routines | The schedule plugin and its agent tool |
| Background jobs | The job registry |
| Connectors | The MCP manager (status and reconnect) |
| Dictation, voice input | The `speech` Remote |
| Spoken replies | The `textToSpeech` service |
| Memory, persona | Instructions files in the shared workspace |
| Starting tasks and channels from chat, notifying you | Three agent tools the plugin registers: `start_task`, `create_channel` and `notify_user` |

Things dsh has no concept of, and how Duet handles them:

- **Channel rules.** dsh has no per-session instructions, so a channel's rules
  travel in front of your next message inside a marked block that the page cuts
  out of the thread. They are sent once, and again after a change or a
  compaction.
- **Scope.** Inside a channel, Tasks, routines and Make show only that
  channel's work; the main thread shows everything. A file in `made/` is filed
  under the channel whose turn wrote it.
- **Attachments.** Uploads (25 MB each) go to the workspace's `inbox/` folder
  and the message names them on its last line.

## Develop

A separate dsh profile keeps restarts away from the profile you use every day.
Create one (called `duet-dev` here) that lists `@gnanesh/dsh-duet` in its bundles, links this checkout as a
dependency, uses its own port, and points `hmr.root` at the checkout so host
files hot-reload. Then:

    export DSH_DUET_WORKSPACE=~/.dsh/duet-dev DSH_DUET_STATE=~/.dsh/state/duet-dev
    dsh duet-dev --no-open        # prints a login URL
    cd web && npm run dev         # rebuilds web/dist on change

Open the printed login URL once, then go to `/duet/` on that host.

Both variables matter. Without them the dev host uses the live workspace and
state file: its tasks show up in your real channels, its channel agents answer
in your real conversations, and the two hosts overwrite each other's state.

## Releasing

Every push and pull request is built by `.github/workflows/ci.yml`. To publish
a version, set it in `package.json`, write its notes in
`docs/releases/v<version>.md`, commit, then push a matching tag:

    git tag v0.1.0 && git push origin v0.1.0

`.github/workflows/release.yml` checks the tag against `package.json`, builds
the web app, publishes `@gnanesh/dsh-duet` to npm with provenance and creates
the GitHub release, with the notes file as its text (or GitHub's generated list
when there is none). It needs a repository secret named `NPM_TOKEN` holding an
npm automation token that may publish to the `@gnanesh` scope.
A version already published by hand (`npm publish --access public`) is skipped,
and the tag then only creates the GitHub release.

## Known limits

- Built and tested against one dsh version; dsh's plugin interfaces are still
  changing.
- Push delivery to a real device and several phone behaviours (keyboard,
  microphone echo in voice mode) have had little real-device testing.
- Voice mode's wait before the first spoken word is mostly the model's own
  time to its first word.
- Schedules live in the shared dsh home, so a routine created on one profile's
  host is visible to the others.
- The rules for tasks, channels and attachments live in the workspace
  `AGENTS.md`, which is seeded once. An older workspace needs new sections
  added by hand (see `src/host/seed.js`).
- The dsh sidebar link always points at `duet/` next to the dsh page; it does
  not follow a changed `path` setting.
- dsh allows one writer per session across all dsh processes on the machine. A
  channel whose session is open in another dsh host or app cannot be written
  to from Duet until it is closed there; Duet says so when a send fails.
- Nothing is queued while offline: a message written then has to be sent again.
- Servers loaded directly with `dsh-mcp-client`, rather than through the MCP
  manager, work for the agent but are not listed under Connectors.
- The service worker shows nothing for a push that arrives while a Duet window
  is on screen. Chrome accepts that; Safari (the iPhone app) may revoke push
  permission after repeated pushes that show nothing. It should be rare, since
  the host does not push while it knows a page is watching. If the iPhone stops
  getting notifications, look here first: the safe form is a quiet notification
  with the same `tag` instead of none.
- A task's change row and the note its channel gets come from the tools it
  called: Slack, Jira, Confluence, mail and calendar writes, file write and edit,
  `git commit`/`push` and MR or PR creation, including calls made from
  `run_code` programs. Changes made any other way, such as a shell command or
  program that writes a file itself, are not seen.
- The Now bar shows the calendar as the agent last read it. It reads today and
  tomorrow in a hidden "Duet · schedule" session (a new one each day) when the
  saved copy is over three hours old or from another day, between 07:00 and
  21:00, and whenever a channel reads the calendar for today. A meeting added
  in between shows after the next read, or at once with Refresh in the bar.
- Unread counts and the "new messages" line start from the version that added
  them: replies before it count as read. Read state is kept per host, so two
  dsh hosts serving Duet count separately.

## iPhone app

`ios/` holds a small native app around the same page. In it, voice mode keeps listening and answering while another app is on screen or the phone is locked, and it shows on the Lock Screen and in the Dynamic Island. It connects by scanning the code under **Phone access**. See [ios/README.md](ios/README.md) to build it; a free Apple ID is enough. It does not show notifications yet (those need a paid Apple developer account), so keep the Home Screen web app installed for them; the same page lists what else is missing.

## License

MIT. See [LICENSE](LICENSE).
