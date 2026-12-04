<img src="src-tauri/icons/128x128.png" width="88" align="right" alt="flashCat" />

# flashCat

**A local LLM console for the Mac.** Install inference engines, download and manage models, chat, generate images and video, and turn the whole machine into a local endpoint any AI client can use — all in one window.

**Elegant · Fluid · Powerful**

English | [简体中文](README.md)

[![Release](https://img.shields.io/github/v/release/imi4u36d/flashCat?display_name=tag&style=flat-square)](https://github.com/imi4u36d/flashCat/releases/latest)
[![macOS 12+](https://img.shields.io/badge/macOS-12.0%2B-black?style=flat-square)](https://github.com/imi4u36d/flashCat/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

![flashCat overview](https://flashxlab.com/assets/overview.webp)

## Capabilities

### Engines

- **Four engines, one console.** Splash, oMLX, MTPLX, and MLX-Serve coexist as peers, each with its own runtime, model directory, and logs. Ports are assigned automatically and shift on conflict; models switch hot or with a restart depending on the engine.
- **Install and update in-app.** Engine packs come from the online index (the GitHub `packs` release, with an optional flashxlab.com mirror merged per version); archives are checked against their sha256 before unpacking. Install, switch versions, inspect logs, or remove an engine from the Engines page. Runtime updates only touch the `packs` release, never an app release.
- **Upstream comparison.** Release checks compare directly against GitHub upstreams, recognize prereleases, and show the pack archive version separately from newer upstream versions.

### Models

- **Model hub.** Search Hugging Face, HF-Mirror, or ModelScope repositories, read file lists, and pick a GGUF quantization.
- **Download center.** Pause, resume, cancel, and continue from partial files; task state is shown in one place.
- **Shared weights.** Put one copy of the weights in `shared-models`, authorize several engines, and let Splash read them directly with `--target` while other engines use symlinks.
- **Recommended tiers and draft heads.** Installed engines bring their own catalogs. DFlash2 draft heads can be set per model to automatic, off, or a specific head, and are passed at launch.
- **Model management.** Browse local weights per engine, hide models you do not need, and delete weights or shared copies with an explicit irreversible warning.

### Chat

- **Streaming chat.** Thinking blocks with an adjustable thinking level, Markdown, code blocks, collapsible tool activity, and stop at any time.
- **Image input.** Attach images or paste a screenshot with ⌘V and send it with the message.
- **Video mode.** Switch the composer to video generation, watch progress in the conversation, and play the result inline.
- **Workspaces.** The sidebar organizes working directories as projects; conversations without one live under app-managed chats. Subdirectories are never scanned.
- **Skills.** `SKILL.md` skills from global, project, and Claude-compatible directories; type `/` to pick one, and load the full body on demand through `skill.read`.
- **Tools and approvals.** File and toolbox tools run in the conversation; writes and deletions show their plan and wait for confirmation, fenced to the workspace.
- **Conversation management.** Search, pin, rename, and move threads between projects; streaming never steals your scroll position.

### Generation and gallery

- **Images and video.** Generate directly in chat when the engine supports it; results land in the gallery with image/video tabs, prev/next navigation, and a Finder reveal.
- **Local media.** Generated files stay in the support directory and are read through the asset protocol, so large media does not travel over IPC.

### Runtime data and logs

- **Overview.** Total usage, average decode speed, active sessions, context usage, per-model usage ranking, recent requests, runtime state, an activity calendar, and a local API snippet. Time to first token, prefill, KV cache hit rate, request queue, and draft acceptance are shown per engine.
- **Live readout.** The title bar shows live decode speed while generating; anything that cannot be measured is shown as `—`.
- **Logs.** Filter by source and level, search, pause following, and clear; engine stdout streams into the log page.

### Plugins and skills

- **Declarative plugins.** A directory with `plugin.json` is a plugin. Enable, disable, move to a restorable area, restore, and inspect details. The Toolbox and Workspace Organizer ship with the app.
- **Toolbox.** `fs.*` and `tool.*` recipes can be edited, enabled, removed, and restored; writes are approved first, and every parameter and step comes from the declarative manifest.
- **Skill library.** Create, import, enable, remove, and restore skills; a project skill wins over a global skill with the same name.

### Working with the app

- **Command palette ⌘K.** Jump to pages, start a new chat, open the model hub, show or hide the sidebar, enter notch fullscreen, copy the gateway URL, start or stop an engine, and switch appearance or local models.
- **Shortcuts.** `⌘1`–`⌘6` for pages, `⌘N` for a new chat, `⌘,` for settings, `⌃⌘S` for the sidebar, `⌃⌥⌘F` for notch fullscreen.
- **Overlay title bar.** The title bar shares the page color, the sidebar collapses, and the page title and controls move with the window.
- **Menu bar.** Show the main window, start or stop the default engine, copy the gateway URL, or quit.
- **Appearance.** System, light, and dark; six accent presets plus a system color picker.
- **Settings.** Launch at login, gateway port, model sources and access tokens, chat defaults and system prompt, and a settings reset.

## Requirements

| | |
| --- | --- |
| Chip | Apple Silicon (M series) |
| System | macOS 12.0 or later |
| Disk | About 28 MB for the app; 50–600 MB per engine runtime; 2–250 GB per model |

## Install

Download the latest `.dmg` from [Releases](https://github.com/imi4u36d/flashCat/releases/latest) and drag flashCat into Applications.

The app is ad-hoc signed and not notarized by Apple. On first launch, if Gatekeeper blocks it, right-click flashCat in Finder and choose Open, or allow it under System Settings → Privacy & Security.

## Quick start

1. Pick an engine on the Engines page, download and install its runtime.
2. Download a recommended model on the Models page, or search any Hugging Face / ModelScope repository in the Model Hub.
3. Start the engine from Overview, then verify in Chat. Point other clients at `http://127.0.0.1:9000/v1`.

Engine runtimes are downloaded on demand and are not bundled with the app. Installed engines can be updated, inspected, or removed at any time; removing the app does not delete engines, models, or conversations.

## Local API

The API is available as soon as the app starts. OpenAI and Claude formats share one port; the API key is not checked, so any string works.

| | |
| --- | --- |
| Base URL | `http://127.0.0.1:9000/v1` (port configurable in Settings) |
| OpenAI | `POST /v1/chat/completions` (streaming) |
| Claude | `POST /v1/messages`, `POST /v1/messages/count_tokens` (streaming) |
| Models | `GET /v1/models` |

```bash
curl http://127.0.0.1:9000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "your-model-name",
    "messages": [{"role": "user", "content": "Hello"}],
    "stream": true
  }'
```

For the Claude SDK, use `http://127.0.0.1:9000` as the Base URL. Model names come from `/v1/models`; the gateway makes sure the matching weights are loaded and starts the engine when needed. The server listens on the loopback interface only and is never exposed publicly.

## Data and logs

| Content | Location |
| --- | --- |
| Settings, chats, workspaces, sharing grants | `~/Library/Application Support/flashCat` |
| Engine runtimes | `.../flashCat/engines/<engine>/<version>` |
| Model weights | `.../flashCat/models/<engine>` |
| Shared model folder | `.../flashCat/shared-models` |
| Engine pack archives | `.../flashCat/packs` |
| Plugins and skills | `.../flashCat/plugins`, `.../flashCat/skills` |
| Control API credentials | `.../flashCat/control.json` (mode 0600) |
| Logs | `~/Library/Logs/flashCat` |

Recommended tiers come from each installed engine's own catalog: Splash and MTPLX provide them; oMLX and MLX-Serve do not. Weights downloaded from the hub are marked as personal downloads.

## FAQ

**An engine will not start, or keeps spinning.** Check the last lines on the Logs page; usually the model does not fit in memory or a file is incomplete. Try a smaller quantization or reinstall the runtime from Engines.

**A model is missing from the library.** Switch engines at the top of the page. Recommended tiers depend on the engine pack, which only exists after that engine is installed.

**A port is taken.** Engine ports shift automatically; the gateway port is configurable in Settings, and the gateway restarts after a change.

**Can other machines connect?** The app listens on `127.0.0.1` only. Put your own reverse proxy in front if you need remote access, and never expose the port directly to the internet.

## Development

```bash
npm install
make dev      # Tauri window: frontend hot reload + incremental Rust builds
make app      # build the release .app
make install  # build and install into /Applications
make test     # frontend typecheck + Rust unit tests
```

The app layer is Tauri 2: `src/` is the React + TypeScript + Tailwind interface, and `src-tauri/` is the Rust core (engines, models, chat, gateway, control API, plugins, and skills). See [docs/architecture.md](docs/architecture.md) for the layout, data flow, and security boundaries, and [CONTRIBUTING.en.md](CONTRIBUTING.en.md) for the workflow.

## License

[MIT](LICENSE) © 2026 wangzhuo

The inference engines are the work of their upstream projects; this project handles downloading, installing, and scheduling their runtimes:
[Splash](https://github.com/incoai/splash),
[oMLX](https://github.com/jundot/omlx),
[MTPLX](https://github.com/youssofal/mtplx),
[MLX-Serve](https://github.com/ddalcu/mlx-serve).
Model copyrights remain with their publishers.
