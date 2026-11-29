#!/bin/bash
# Build the native macOS client (SwiftUI + AppKit) and assemble flashCat.app.
#
# No inference runtime ships inside the bundle by default: every supported
# engine is a runtime pack, installed by the launch page from the pack index
# (or from an existing vendor/engines checkout during development).
#
#   INSTALL=0 ./scripts/build-native-app.sh      keep the bundle in dist/ only
#   VERSION=1.1.0 ./scripts/build-native-app.sh  override the bundle version
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Never default to a hardcoded number: the root VERSION file is the only place
# the release version is edited (see scripts/version.sh for why).
VERSION="${VERSION:-$("$ROOT/scripts/version.sh")}"
BUILD_NUMBER="${BUILD_NUMBER:-$("$ROOT/scripts/version.sh" --build)}"
INSTALL="${INSTALL:-1}"
IDENTIFIER="${IDENTIFIER:-com.zhuo.flashCat}"
# The app floor is macOS 26.0: Liquid Glass, the visual language of the whole
# UI, ships with macOS 26. The macOS 27-only `.tabs` segmented style is used
# behind an availability check and falls back to `.segmented` on 26.
# splash's native engine still requires 26.4; that is an engine-level floor,
# not the app's.
MIN_MACOS="${MIN_MACOS:-26.0}"
# How the runtime packs reach the app.
#   none  (default) ship no packs: they come from pack-index.json, installed into
#         ~/Library/Application Support/flashCat/engines. Keeps the bundle ~15 MB,
#         and every version the engine page lists is one flashCat installed itself
#         (so it can be deleted there).
#   copy  embed the checkout's vendor/engines.
#   link  symlink the checkout, for the fast development loop only: it breaks as
#         soon as the checkout moves.
EMBED_PACKS="${EMBED_PACKS:-none}"
OUT_DIR="${OUT_DIR:-$ROOT/dist}"
APP="$OUT_DIR/flashCat.app"
NATIVE_DIR="$ROOT/native"

command -v swift >/dev/null 2>&1 || {
    echo "error: swift toolchain not found" >&2
    exit 1
}

echo "==> Swift release build"
( cd "$NATIVE_DIR" && swift build -c release --disable-sandbox )
BINARY="$NATIVE_DIR/.build/release/flashCat"
[ -x "$BINARY" ] || {
    echo "error: swift build did not produce $BINARY" >&2
    exit 1
}

echo "==> Assemble $APP"
mkdir -p "$OUT_DIR"
if [ -e "$APP" ]; then
    PREVIOUS="$OUT_DIR/.previous-flashCat-$(date +%s).app"
    mv "$APP" "$PREVIOUS"
    for old in "$OUT_DIR"/.previous-flashCat-*.app; do
        [ -e "$old" ] || continue
        [ "$old" = "$PREVIOUS" ] && continue
        rm -rf "$old"
    done
fi
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

cp "$BINARY" "$APP/Contents/MacOS/flashCat"
chmod +x "$APP/Contents/MacOS/flashCat"

# The chat page's VideoPlayer lives in _AVKit_SwiftUI, and the VideoPlayerView
# inside it subclasses AVKit's AVPlayerView. Swift autolink only pulls in the
# overlay, so a binary without an explicit AVKit link aborts the first time a
# video bubble renders ("failed to demangle superclass of VideoPlayerView from
# mangled name 'So12AVPlayerViewC'"). The linker setting in Package.swift is
# easy to lose in a manifest edit and the failure only shows up on a real
# video, so fail the build here instead of on the user's machine.
if ! otool -L "$APP/Contents/MacOS/flashCat" | grep -q "Frameworks/AVKit.framework"; then
    echo "error: flashCat does not link AVKit.framework; VideoPlayer will crash on first render" >&2
    exit 1
fi

# The command-line client ships inside the bundle. It talks to the app through
# the loopback control server, but works offline for status, engine installs
# and pure settings. Keeping it in Contents/Helpers keeps Contents/MacOS to the
# one executable LaunchServices expects.
CLI_BINARY="$NATIVE_DIR/.build/release/flashcat-cli"
[ -x "$CLI_BINARY" ] || {
    echo "error: swift build did not produce $CLI_BINARY" >&2
    exit 1
}
mkdir -p "$APP/Contents/Helpers"
cp "$CLI_BINARY" "$APP/Contents/Helpers/flashcat"
chmod +x "$APP/Contents/Helpers/flashcat"
echo "     Contents/Helpers/flashcat"

echo "==> Embed engine packs ($EMBED_PACKS)"
# APFS clones make the copy free: `cp -Rc` shares extents with vendor/engines, so
# the bundle is independent but only costs disk once.
rm -rf "$APP/Contents/Resources/engines"
if [ "$EMBED_PACKS" = "none" ]; then
    echo "    (none — runtime packs come from the pack index)"
elif [ "$EMBED_PACKS" = "link" ]; then
    if [ -d "$ROOT/vendor/engines" ]; then
        ln -sfn "$ROOT/vendor/engines" "$APP/Contents/Resources/engines"
        echo "    symlinked (dev only): $ROOT/vendor/engines"
    else
        echo "    (vendor/engines missing — run scripts/engines/build-omlx-pack.sh)"
    fi
elif [ -d "$ROOT/vendor/engines" ] || [ -L "$ROOT/vendor/engines" ]; then
    # APFS clones make the copy cheap on disk: `cp -Rc` shares extents with
    # vendor/engines.
    mkdir -p "$APP/Contents/Resources/engines"
    for engine in "$ROOT"/vendor/engines/*/; do
        name="$(basename "$engine")"
        cp -Rc "$engine" "$APP/Contents/Resources/engines/$name" \
            || cp -R "$engine" "$APP/Contents/Resources/engines/$name"
    done
    echo "    copied: $(ls "$APP/Contents/Resources/engines" | tr '\n' ' ')"
else
    echo "    (vendor/engines missing — run scripts/engines/build-omlx-pack.sh)"
fi

echo "==> Embed pack index"
# The app resolves releases through FLASHCAT_PACK_INDEX_URL first, then this
# bundled index. It is generated by scripts/engines/make-pack-index.sh.
if [ -f "$ROOT/pack-index.json" ]; then
    cp "$ROOT/pack-index.json" "$APP/Contents/Resources/pack-index.json"
    echo "     pack-index.json"
else
    echo "    (no pack-index.json — the app will fall back to local packs only)"
fi

echo "==> Embed plugins"
# 每个子目录都是一个独立插件包（plugin.json + 资源）。App 启动时扫描这里，
# 用户可以再往 ~/Library/Application Support/flashCat/plugins 放/删插件，
# 不需要重新编译或修改二进制。
rm -rf "$APP/Contents/Resources/plugins"
if [ -d "$ROOT/plugins" ]; then
    cp -R "$ROOT/plugins" "$APP/Contents/Resources/plugins"
    echo "     $(ls "$APP/Contents/Resources/plugins" | tr '\n' ' ')"
else
    echo "     (no plugins/ — the app starts with no plugins loaded)"
fi

echo "==> App icon"
# Single master artwork: Sources/FlashCat/Resources/app-icon.png. The same PNG is
# embedded for the in-app brand mark and rasterised into AppIcon.icns, so the
# Dock, Finder and the window chrome can never drift apart.
MASTER_ICON="$NATIVE_DIR/Sources/FlashCat/Resources/app-icon.png"
ICONSET="$OUT_DIR/AppIcon.iconset"
ICNS="$APP/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET"
mkdir -p "$ICONSET"

iconset_from_png() {
    local master="$1" iconset="$2" base retina
    for base in 16 32 128 256 512; do
        retina=$((base * 2))
        sips -z "$base" "$base" "$master" --out "$iconset/icon_${base}x${base}.png" >/dev/null 2>&1 || return 1
        sips -z "$retina" "$retina" "$master" --out "$iconset/icon_${base}x${base}@2x.png" >/dev/null 2>&1 || return 1
    done
}

if [ -f "$MASTER_ICON" ] && iconset_from_png "$MASTER_ICON" "$ICONSET" \
    && iconutil -c icns "$ICONSET" -o "$ICNS"; then
    cp "$MASTER_ICON" "$APP/Contents/Resources/app-icon.png"
    cp "$MASTER_ICON" "$OUT_DIR/app-icon.png"
    echo "     AppIcon.icns  <-  Sources/FlashCat/Resources/app-icon.png"
else
    echo "warning: $MASTER_ICON missing; falling back to the rendered icon" >&2
    PYTHON=""
    for candidate in python3; do
        if command -v "$candidate" >/dev/null 2>&1 && "$candidate" -c 'import PIL, numpy' >/dev/null 2>&1; then
            PYTHON="$candidate"
            break
        fi
    done
    if [ -n "$PYTHON" ] && "$PYTHON" "$ROOT/scripts/make-icon.py" "$ICONSET" >/dev/null 2>&1 \
        && iconutil -c icns "$ICONSET" -o "$ICNS"; then
        echo "     AppIcon.icns  <-  scripts/make-icon.py"
    else
        echo "warning: icon generation failed; the app will use the default icon" >&2
    fi
fi

# SwiftPM parks the brand artwork in FlashCat_FlashCat.bundle next to the
# executable; BrandMark looks it up in Contents/Resources first.
# Two bundles: the app target carries the brand artwork, FlashCatCore carries
# the String Catalog. Both are copied next to the executable, and their .lproj
# folders are mirrored into Contents/Resources so SwiftUI Text() (which reads
# Bundle.main) follows the system language.
for RESOURCE_BUNDLE in \
    "$NATIVE_DIR/.build/release/FlashCat_FlashCat.bundle" \
    "$NATIVE_DIR/.build/release/FlashCat_FlashCatCore.bundle"; do
    if [ -d "$RESOURCE_BUNDLE" ]; then
        rm -rf "$APP/Contents/Resources/$(basename "$RESOURCE_BUNDLE")"
        cp -R "$RESOURCE_BUNDLE" "$APP/Contents/Resources/"
        for lproj in "$RESOURCE_BUNDLE"/Contents/Resources/*.lproj; do
            [ -d "$lproj" ] || continue
            rm -rf "$APP/Contents/Resources/$(basename "$lproj")"
            cp -R "$lproj" "$APP/Contents/Resources/"
        done
        echo "     $(basename "$RESOURCE_BUNDLE") ($(ls "$RESOURCE_BUNDLE"/Contents/Resources | tr '\n' ' '))"
    else
        echo "warning: $RESOURCE_BUNDLE missing" >&2
    fi
done

echo "==> Write Info.plist"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>zh-Hans</string>
    <key>CFBundleLocalizations</key>
    <array>
        <string>zh-Hans</string>
        <string>en</string>
    </array>
    <key>CFBundleDisplayName</key>
    <string>flashCat</string>
    <key>CFBundleExecutable</key>
    <string>flashCat</string>
    <key>CFBundleIdentifier</key>
    <string>$IDENTIFIER</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>flashCat</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>$VERSION</string>
    <key>CFBundleVersion</key>
    <string>$BUILD_NUMBER</string>
    <key>LSMinimumSystemVersion</key>
    <string>$MIN_MACOS</string>
    <key>NSHighResolutionCapable</key>
    <true/>
    <key>NSAppTransportSecurity</key>
    <dict>
        <key>NSAllowsLocalNetworking</key>
        <true/>
    </dict>
    <key>LSApplicationCategoryType</key>
    <string>public.app-category.developer-tools</string>
    <key>NSHumanReadableCopyright</key>
    <string>本地推理控制台</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
</dict>
</plist>
PLIST
plutil -lint "$APP/Contents/Info.plist" >/dev/null

echo "==> Ad-hoc sign"
if codesign --force --deep --sign - "$APP" >/dev/null 2>&1; then
    if codesign --verify --deep --strict "$APP" >/dev/null 2>&1; then
        echo "     signature verified"
    fi
else
    echo "warning: ad-hoc signing failed" >&2
fi

SIZE="$(du -sh "$APP" | cut -f1)"
echo "==> Built $APP ($SIZE)"

echo "==> Installers"
VERSION="$VERSION" BUILD_NUMBER="$BUILD_NUMBER" "$ROOT/scripts/make-installer.sh" "$APP"

if [ "$INSTALL" = "1" ]; then
    echo "==> Install to /Applications"
    "$ROOT/scripts/install-app.sh" "$APP"
    STAGED="$OUT_DIR/.build/flashCat.app"
    mkdir -p "$OUT_DIR/.build"
    rm -rf "$STAGED"
    mv "$APP" "$STAGED"
    echo "    Staging bundle moved to $STAGED (dev copy only)."
    echo "    Use the installed app:  open /Applications/flashCat.app"
    echo "    Do not run both copies at once; that is what leaves port 8000 taken."
else
    echo "    INSTALL=0: not installed. Open it with: open \"$APP\""
fi
