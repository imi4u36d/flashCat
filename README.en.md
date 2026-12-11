<img src="src-tauri/icons/128x128.png" width="88" align="right" alt="Mimi" />

# Mimi

**A local LLM console for Mac.** Install inference engines, download models, chat, and turn the machine into an endpoint any AI client can connect to. Models and data stay on the machine.

[简体中文](README.md) | English

[![Release](https://img.shields.io/github/v/release/imi4u36d/mimi?display_name=tag&style=flat-square)](https://github.com/imi4u36d/mimi/releases/latest)
[![macOS 12+](https://img.shields.io/badge/macOS-12.0%2B-black?style=flat-square)](https://github.com/imi4u36d/mimi/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

![Mimi overview](https://flashxlab.com/assets/overview.webp?v=3.0.0)

## Features

### Engines

- Splash, oMLX, MTPLX and MLX-Serve run side by side, installed and updated in-app, with ports assigned automatically.
- Packs come from an online index (the GitHub `packs` release), verified with sha256 before unpacking; runtime updates never trigger an app release.
- Upstream GitHub versions are compared directly; prereleases are flagged.

### Models

- Model hub: search Hugging Face, HF-Mirror or ModelScope; GGUF quantization selectable.
- Download center: pause, resume, cancel and resumable transfers.
- Weight sharing: one copy of weights authorized to several engines; DFlash2 draft heads chosen per model.

### Chat

- Streaming, thinking blocks, Markdown and code blocks; image input and a video generation mode.
- Conversation history lives in the chat page: search, pin, rename, delete.

### Generation and gallery

- Generated images and videos collect in a gallery by type; files stay in local folders.

### Overview and logs

- Overview: active sessions and per-request progress, prefill and decode readouts with a 60-second curve, context and memory usage, an activity calendar and the local endpoint.
- Logs: filter by source and level, search, pause follow; engine stdout streams in live.

### Interaction

- Command palette ⌘K; `⌘1` chat, `⌘2` overview, `⌘N` new chat, `⌘,` settings.
- Gallery, models, engines and logs are sections inside Settings.
- Appearance follows system / light / dark; six accent colors plus the system picker.

## Requirements

| | |
| --- | --- |
| Chip | Apple Silicon (M series) |
| OS | macOS 12.0 or newer |
| Disk | App about 28 MB; engine runtimes about 50–600 MB; models 2–250 GB by tier |

## Install

Download the newest `.dmg` from [Releases](https://github.com/imi4u36d/mimi/releases/latest) and drag Mimi into Applications.

The app is ad-hoc signed and not notarized. If Gatekeeper blocks it, right-click Mimi in Finder → Open, or use System Settings → Privacy & Security → Open Anyway.

## Quick start

1. Pick an engine on the Engines page and install its runtime.
2. Search a repository in the model hub and download weights.
3. Start the engine, verify in Chat; other clients connect to `http://127.0.0.1:9000/v1`.

Engine runtimes download on demand and are not bundled with the app. Installed engines can be updated, inspected or removed at any time; deleting the app does not delete engines, models or conversations.

## Local API

The endpoint is available once the app runs. OpenAI and Claude formats share one port; API keys are not checked, any string works.

| | |
| --- | --- |
| Address | `http://127.0.0.1:9000/v1` (port configurable) |
| OpenAI | `POST /v1/chat/completions` (streaming) |
| Claude | `POST /v1/messages`, `POST /v1/messages/count_tokens` (streaming) |
| Models | `GET /v1/models` |

```bash
curl http://127.0.0.1:9000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "<model-id>",
    "messages": [{"role": "user", "content": "Hi"}],
    "stream": true
  }'
```

Point the Claude SDK at Base URL `http://127.0.0.1:9000`. Model names come from `/v1/models`; the gateway makes sure the weights are loaded and starts the engine if needed. The endpoint only listens on loopback.

## Terminal and MCP

The `mimi` command in `cli/` leaves the app alone and reads the control API it publishes on this machine.

```bash
make cli                       # build cli/target/release/mimi
make install-cli               # install into /usr/local/bin (PREFIX overrides)

mimi top                   # live overview: prefill/decode, context, memory, KV, active and recent requests
mimi top --once            # print one frame
mimi status --json         # /v1/status for scripts
```

One pane in rex, beside the editor:

```bash
rex window new MIMI -- mimi top
rex split -b "$REX_BLOCK" --split=right --ratio 35 -- mimi top
```

`mimi mcp` is a stdio MCP server that exposes the same control API to agents such as Claude Code and Codex: status, metrics, engine start/stop, model switching, logs, doctor, gateway and settings.

```bash
claude mcp add mimi -- mimi mcp
```

Credentials come from `.../MIMI/control.json`; `MIMI_CONTROL_URL` and `MIMI_CONTROL_TOKEN` override them (the legacy `FLASHCAT_CONTROL_URL` / `FLASHCAT_CONTROL_TOKEN` are still read). The control API still listens on `127.0.0.1` only.

## Data and logs

| Content | Location |
| --- | --- |
| Settings, conversations, workspaces, grants | `~/Library/Application Support/MIMI` |
| Engine runtimes | `.../MIMI/engines/<engine>/<version>` |
| Model weights | `.../MIMI/models/<engine>` |
| Shared models | `.../MIMI/shared-models` |
| Engine pack archives | `.../MIMI/packs` |
| Control credentials | `.../MIMI/control.json` (0600) |
| Logs | `~/Library/Logs/MIMI` |

Upgrading from flashCat? On first launch the `flashCat` folders are renamed in place to `MIMI`; models, conversations and installed engines are kept — nothing needs re-downloading.

## FAQ

**Engine won't start or spins forever?** Check the last lines in Logs; usually the model exceeds memory or files are incomplete. Try a smaller quantization or reinstall the runtime.

**Missing models for an engine?** Switch engines at the top; an engine without a runtime has no weights directory to read.

**Port in use?** Engine ports shift automatically; the gateway port is configurable and restarts the gateway on change.

**Expose it to other machines?** The app only listens on `127.0.0.1`. Add a reverse proxy yourself; do not expose the port publicly.

## Development

```bash
npm install
make dev      # Tauri dev window: hot frontend + incremental Rust
make app      # build the release .app
make install  # build and install into /Applications
make test     # frontend typecheck + Rust unit tests
```

The app layer is Tauri 2: `src/` is the React + TypeScript + Tailwind UI, `src-tauri/` is the Rust core (engines, models, chat, gateway, control API). The website lives in `site/`; see [docs/architecture.md](docs/architecture.md) for layout and security boundaries, [docs/release.md](docs/release.md) for the release flow and [CONTRIBUTING.md](CONTRIBUTING.md) for conventions.

## License

[MIT](LICENSE) © 2026 wangzhuo

Inference engines belong to their upstream projects; this project handles downloading, installing and scheduling their runtimes:
[Splash](https://github.com/incoai/splash),
[oMLX](https://github.com/jundot/omlx),
[MTPLX](https://github.com/youssofal/mtplx),
[MLX-Serve](https://github.com/ddalcu/mlx-serve).
Model weights belong to their publishers.