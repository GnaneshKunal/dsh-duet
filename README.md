# dsh-duet

A messaging-style web app for DeepSeek Harness, served by the dsh web host at `/duet`.

- **Channels**: each channel is one long-lived dsh session. All channels share one workspace (`~/.dsh/duet/workspace`, or `DSH_DUET_WORKSPACE`).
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

## Status

Working: main thread, channels, streaming chat, stop.
Not built yet: tasks, Make, routines, approvals, dictation and voice, computer view, notifications.
