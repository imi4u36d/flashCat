#!/bin/bash
# Install a flashCat.app bundle into /Applications and make it the only copy.
#
#   scripts/install-app.sh [APP_PATH]
#
# Environment:
#   PREFIX=/Applications     install destination
#   VERSION=1.0.0            recorded in the backup name (defaults to VERSION file)
#   LAUNCH=1                 open the installed app after installing
#   STOP_SERVER=1            also stop leftover inference servers (port 8000)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PREFIX="${PREFIX:-/Applications}"
TARGET="$PREFIX/flashCat.app"
VERSION="${VERSION:-$("$ROOT/scripts/version.sh")}"

EXE_NAME="flashCat"

# LaunchServices keeps an entry per bundle path, not per identifier. Two copies
# of com.zhuo.flashCat on disk (the installed app plus a backup or the staging
# bundle) let Spotlight, the Dock or `open -b` resolve to the older one — the
# exact way an outdated build reappears after an update. Every install therefore
# unregisters everything else and registers the copy in $PREFIX last.
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

# dist/flashCat.app is the staging bundle; after an install it is parked in
# dist/.build/ so nobody double-clicks a second copy of the app.
APP="${1:-}"
if [ -z "$APP" ]; then
    for candidate in "$ROOT/dist/flashCat.app" "$ROOT/dist/.build/flashCat.app"; do
        if [ -d "$candidate/Contents/MacOS" ]; then
            APP="$candidate"
            break
        fi
    done
fi
APP="${APP:-$ROOT/dist/flashCat.app}"

if [ ! -d "$APP/Contents/MacOS" ]; then
    echo "error: $APP is not an app bundle; run make app first" >&2
    exit 1
fi
# Absolute path: process command lines carry one, so the pgrep checks below
# only match when $APP is absolute too.
APP="$(cd "$APP" && pwd)"

if [ ! -w "$PREFIX" ]; then
    echo "error: $PREFIX is not writable; install with sudo or change PREFIX" >&2
    exit 1
fi

# 1. Stop the running copies so the new install launches cleanly.
#    Match the bundle's MacOS/ prefix rather than one hard-coded executable
#    name: the native build runs `flashCat`, the Tauri build `flashcat-desktop`,
#    and an install may be replacing either one.
echo "==> Stop running flashCat instances"
pids="$(pgrep -f "$APP/Contents/MacOS/" || true)"
pids="$pids $(pgrep -f "$TARGET/Contents/MacOS/" || true)"
if [ -n "${pids// /}" ]; then
    kill $pids 2>/dev/null || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        alive=""
        for pid in $pids; do
            kill -0 "$pid" 2>/dev/null && alive="$alive $pid"
        done
        [ -n "${alive// /}" ] || break
        sleep 1
    done
    kill -9 $pids 2>/dev/null || true
    echo "     stopped: ${pids// /}"
else
    echo "     none running"
fi

# 2. Optional: clear orphan inference servers left by an earlier run.
if [ "${STOP_SERVER:-0}" = "1" ]; then
    servers="$(pgrep -f "server.server" || true)"
    if [ -n "${servers// /}" ]; then
        echo "==> Stop inference servers: ${servers// /}"
        kill $servers 2>/dev/null || true
    fi
fi

# 3. Park the previous install aside for the length of the copy, so a failed
#    install can put it back. It is deleted once the new bundle verifies; no
#    rollback copy is kept after the fact.
#    Deleting it is deferred to the end: it is bookkeeping, and a failure there
#    (permissions, a locked bundle, an interrupted process) must not abort the
#    script *after* the old app was moved aside but *before* the new one landed —
#    that would leave the prefix with no flashCat.app at all.
BACKUP=""
if [ -e "$TARGET" ]; then
    BACKUP="$PREFIX/.flashCat-previous-$(date +%Y%m%d-%H%M%S).app"
    mv "$TARGET" "$BACKUP"
    echo "==> Previous install moved to $BACKUP"
fi

INSTALL_OK=0
restore_on_exit() {
    status=$?
    if [ "$INSTALL_OK" = "1" ] || [ -z "$BACKUP" ] || [ ! -e "$BACKUP" ]; then
        return $status
    fi
    rm -rf "$TARGET" 2>/dev/null || true
    if mv "$BACKUP" "$TARGET"; then
        echo "error: install failed; the previous bundle was put back" >&2
    else
        echo "error: install failed and the previous bundle is at $BACKUP" >&2
    fi
    return $status
}
trap restore_on_exit EXIT

# 4. Install.
echo "==> Install $APP -> $TARGET"
cp -R "$APP" "$TARGET"

# 5. Ad-hoc signatures and a fresh copy out of a build directory carry no
#    quarantine, but clear it anyway so Gatekeeper does not block the launch.
xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true

if codesign --verify --deep --strict "$TARGET" >/dev/null 2>&1; then
    echo "     signature verified"
else
    codesign --force --deep --sign - "$TARGET" >/dev/null 2>&1 \
        && echo "     re-signed (ad-hoc)" \
        || echo "warning: could not verify or re-sign the bundle" >&2
fi

# 6a. LaunchServices: the installed bundle is the only one allowed to answer
#     for com.zhuo.flashCat. Staging and backup copies are unregistered here.
"$LSREGISTER" -u "$APP" >/dev/null 2>&1 || true
[ -n "$BACKUP" ] && "$LSREGISTER" -u "$BACKUP" >/dev/null 2>&1 || true
"$LSREGISTER" -f "$TARGET" >/dev/null 2>&1 || true

# 6. Report what landed.
INSTALLED_VERSION="$(plutil -extract CFBundleShortVersionString raw "$TARGET/Contents/Info.plist" 2>/dev/null || echo unknown)"
SIZE="$(du -sh "$TARGET" | cut -f1)"
echo "==> Installed flashCat $INSTALLED_VERSION to $TARGET ($SIZE)"
INSTALL_OK=1

# The CLI lives inside the bundle; link it into a writable system bin folder
# when the user already has one. Otherwise `flashcat cli install` (or the pkg
# postinstall) is the documented path.
if [ -x "$TARGET/Contents/Helpers/flashcat" ]; then
    CLI_LINK="/usr/local/bin/flashcat"
    if [ -d /usr/local/bin ] && [ -w /usr/local/bin ]; then
        ln -sfn "$TARGET/Contents/Helpers/flashcat" "$CLI_LINK" 2>/dev/null             && echo "     linked $CLI_LINK -> $TARGET/Contents/Helpers/flashcat"
    else
        echo "     CLI: $TARGET/Contents/Helpers/flashcat (run 'flashcat cli install' to put it on PATH)"
    fi
fi

# 6b. Bookkeeping only, now that the new bundle is in place: no rollback copy is
#     kept. Each install used to park the old bundle in
#     ~/Library/Application Support/flashCat/backups and that directory grew by
#     ~30 MB per build; the previous version is reproducible from the checkout,
#     so the space is not worth it. The parked copy only exists to make the
#     install atomic, and it goes away here. Never fatal — a leftover backup
#     costs disk, a missing app costs the install.
if [ -n "$BACKUP" ] && [ -d "$BACKUP" ]; then
    rm -rf "$BACKUP" 2>/dev/null || echo "note: could not remove old backup $BACKUP"
fi
# Backups written by older versions of this script.
BACKUP_DIR="$HOME/Library/Application Support/flashCat/backups"
for old in "$BACKUP_DIR"/.flashCat-previous-*.app; do
    [ -e "$old" ] || continue
    "$LSREGISTER" -u "$old" >/dev/null 2>&1 || true
    rm -rf "$old" 2>/dev/null || echo "note: could not remove old backup $old"
done
rmdir "$BACKUP_DIR" 2>/dev/null || true
for old in "$PREFIX"/.flashCat-previous-*.app; do
    [ -e "$old" ] || continue
    "$LSREGISTER" -u "$old" >/dev/null 2>&1 || true
    rm -rf "$old" 2>/dev/null || echo "note: could not remove old backup $old"
done

if [ "${LAUNCH:-0}" = "1" ]; then
    open "$TARGET"
    sleep 4
    # The bundle's own executable name: `flashCat` in the native build,
    # `flashcat-desktop` in the Tauri rewrite.
    INSTALLED_EXE="$(plutil -extract CFBundleExecutable raw "$TARGET/Contents/Info.plist" 2>/dev/null || echo "$EXE_NAME")"
    if pgrep -f "$TARGET/Contents/MacOS/$INSTALLED_EXE" >/dev/null; then
        echo "     launched"
    else
        echo "warning: the installed app did not stay running" >&2
        exit 1
    fi
fi

# 7. Warn about inference servers left behind by an earlier run, which is the
#    usual reason the app later reports the port as occupied.
PORT="${PORT:-8000}"
holder="$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null || true)"
if [ -n "${holder// /}" ]; then
    echo "note: port $PORT is still held by an older inference server (PID ${holder// /})"
    echo "      kill $holder, or choose another port in flashCat Settings."
fi
