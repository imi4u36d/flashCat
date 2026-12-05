# Security Policy

**English** | [简体中文](SECURITY.md)

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's
[Private vulnerability reporting](https://github.com/imi4u36d/flashCat/security/advisories/new),
or email the maintainer (see the repository commits).

Include the affected version, reproduction steps, and impact (can it read local
files, execute commands, or crash the app?).

You will get an initial reply within 48 hours. Please keep details private until a
fix is released.

## Security model

A few design decisions explain most "findings":

1. **The gateway is unauthenticated and loopback-only.** It binds
   `TcpListener::bind(("127.0.0.1", …))` (`src-tauri/src/gateway.rs:42`), and any
   API key is accepted. **This is intentional, not a vulnerability.** A process that
   can reach loopback can already run its own inference server. Add a reverse proxy
   if you need remote access.
2. **Engine runtimes are third-party binaries.** Packs are downloaded from the URL
   declared in `pack-index.json` and verified with sha256 before unpacking
   (`src-tauri/src/packs.rs`). The app starts them from `manifest.json` and does not
   interpret other files.
3. **The control API uses a token.** It listens on loopback only, regenerates the
   token on every launch (`src-tauri/src/control.rs:31`), accepts
   `Authorization: Bearer`, and writes `control.json` with mode 0600
   (`src-tauri/src/control.rs:124`).
4. **The UI and the built-in browser are separate webviews.** The UI loads only
   frontend assets bundled with the app. The right-hand browser dock is a second
   WKWebView in the main window; it loads http(s) remote pages only and gets no Tauri IPC, so a
   remote page cannot call app commands. App events are emitted to the main webview
   only, never broadcast into the page being browsed. Remote metadata such as model
   cards is rendered as Markdown text without executing inline HTML. Local images go
   through the asset protocol, scoped to the flashCat support and temporary
   directories. The frontend can call only the Tauri commands registered in
   `commands.rs`.
5. **File tools are fenced and approved.** Paths must stay inside the current
   workspace (`src-tauri/src/workspaces.rs`), and writes or deletions show a diff and
   wait for confirmation (`src/components/ToolApproval.tsx`). That confirmation is per
   action only in the default permission mode: in "autonomous" a conversation stops asking
   before writes but still asks before deletes, and in "full permission" it never asks
   (the user turns these on in the app; the control API cannot switch them). The fence is
   the same in every mode.
6. **Browser writes are approved too.** Clicks, typing, key presses, and
   `browser.eval` ask by default, and stop asking once the conversation is set to
   autonomous or full permission. Confirming trusts that site for the current thread
   for one hour; "Trust this site" is the persistent allowlist. Non-http(s) schemes
   such as `file:` and `javascript:` are never loaded by the browser.

## Known attack surface (reports welcome)

- **The built-in browser hosts remote content.** A remote page escaping the child
  webview, reaching Tauri IPC, forging `browser://*` events, bypassing site approval,
  or using the browser to read local files is a valid finding.
- **The control API is a command surface.** A token holder can change settings,
  start or stop engines, download models, and read logs. Token leakage, wrong
  permissions, a binding beyond loopback, or a 401 bypass are all valid findings.
- **Model cards, repository metadata, and file names are untrusted input.** They
  reach the UI and participate in path construction. Any path that executes remote
  markup, loads remote scripts, or escapes the workspace fence is a valid finding.
- **Downloaded packs and models are untrusted data.** sha256 proves transport
  integrity, not the intentions of the packager or model author. Memory-safety bugs
  in an engine parsing model files belong upstream; flashCat's filtering,
  installation, and launch logic belong to us.
- **Engine logs are untrusted input.** They come from engine stdout, appear in the
  log page, and feed status parsing. They must never be executed as commands or
  interpolated into a shell.
- **WebView and IPC boundary.** Anything that lets the frontend execute unbundled
  script, bypass command argument validation, or read outside the asset-protocol
  scope through it is a valid finding.
