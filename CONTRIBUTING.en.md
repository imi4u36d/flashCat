# Contributing

**English** | [简体中文](CONTRIBUTING.md)

flashCat folds "install an engine, download models, chat, expose a local endpoint"
into a single window. Its value is not the number of features but **collapsing the
differences between four inference engines into one layer** — so the rules that
matter most here are all about not leaking those differences back into the
business layer.

## Requirements

| Need | Version |
| --- | --- |
| macOS | 12.0+ |
| Xcode Command Line Tools | `swiftc` compiles the video muxer sidecar |
| Node.js | 24 (ships with `npm`) |
| Rust | stable via `rustup`; `cargo` must be on PATH |

After the first checkout:

```bash
npm install
```

## Local checks (all must pass before committing)

```bash
npm run build                                   # tsc --noEmit + vite build
cd src-tauri && cargo test                      # Rust unit tests
make app                                        # release .app
make install                                    # install into /Applications (ad-hoc signed)
./scripts/check-version.sh                      # all four manifests agree
bash scripts/engines/lib-pack-selftest.sh       # pack scripts, no engine toolchain needed
```

`make dev` opens the Tauri window; frontend edits hot-reload and Rust edits rebuild
incrementally.

## Architecture rules (review will send these back)

1. **The Rust core does not depend on the UI.** Engines, models, chat, gateway, and
   packs must be testable under `cargo test` with no window. Window-specific work
   stays in `lib.rs` / `commands.rs`.
2. **The frontend talks only through the Tauri bridge.** Pages read and write state
   through `src/lib/api.ts` (`invoke` and events). They do not touch the filesystem
   directly, issue arbitrary HTTP requests, or mutate shared state behind the store.
3. **Engine differences live only in descriptors and manifests.** Do not write
   `if engine == "splash"` in `engine/store.rs`, a downloader, or a page. If you
   need an engine-specific branch, first ask whether it can become a manifest field.
4. **The manifest contract is the only interface.** Apart from fields declared in
   `manifest.json`, the app does not interpret any file inside a pack.
   `pack-index.json`, `control.json`, `engines.json`, and the other on-disk formats
   are stable contracts; an upgrade must not require users to migrate them.
5. **Unknown enum values degrade, never fail.** A newer pack with an unknown
   capability or modelArgument must still install and start in an older app.
6. **There is one source for paths.** Support, log, model, and plugin directories all
   come from `paths.rs`; do not assemble `~/Library/...` anywhere else.
7. **Writes and deletions require approval.** The path fence for file tools lives in
   `workspaces.rs`. Destructive actions show a diff or ask first; deletion is a
   high-risk control.
8. **Gateway and control listen on loopback only.** Never bind `0.0.0.0`. Tokens and
   `0600` permissions are security boundaries, not optional features.
9. **Engines are independent process groups.** Start/stop, port reclamation, and the
   launcher pid handoff live in `engine/runtime.rs`; pages never spawn processes.

## Style

- **Rust**: `cargo fmt` and `cargo clippy --all-targets` must be clean. Return errors
  with `Result`; do not `unwrap()` runtime input on a request path, and surface
  user-visible failures in the log.
- **TypeScript / React**: strict `tsc`; components read the snapshot from the store
  and subscribe to the fields they need. Reuse the design tokens in `src/index.css`
  and the components in `components/ui.tsx`; do not introduce a second palette,
  radius scale, or motion curve.
- **Comments: design notes are written in Chinese; interface docs aimed at outside
  contributors are written in English.** Do not mix within a file. Comments explain
  "why", not "what".
- New pages follow the existing shape: `pages/` + `components/`, state in
  `store.ts`, Tauri calls in `lib/api.ts`.

## Tests

- Pure logic belongs in Rust with unit tests. Test: if it can be asserted without a
  window or an engine process, it should not live only in a React component.
- Bug fixes come with a test that reproduces the bug; parsers especially so.
- Installation flows that need real archives use the existing skip mechanism; CI
  never downloads GB-scale files.
- At minimum keep `npm run build` green; walk through interaction changes in
  `make dev`.

## Commits

Conventional Commits, with the module as scope:

```
feat(engines): add the MLX-Serve multi-engine architecture
fix(gateway): release the upstream connection when a stream aborts
docs(architecture): record the pack index contract
```

Types: `feat` / `fix` / `refactor` / `perf` / `test` / `docs` / `chore` / `build`.

One commit does one thing. Large mechanical diffs such as formatting or renames go
in their own commit so `git blame --ignore-rev` can skip them.

## Version

`VERSION` is the only source of truth. Do not hardcode a version in any script —
`scripts/version.sh` reads the file, and `scripts/check-version.sh` verifies that
`package.json`, `Cargo.toml`, and `tauri.conf.json` agree. On release, `VERSION`
must match the tag; CI enforces it.

## License

By submitting, you agree to license your contribution under [MIT](LICENSE).
