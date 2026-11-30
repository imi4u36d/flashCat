ROOT := $(shell pwd)
# `VERSION` at the repo root is the single source of truth; scripts/version.sh
# validates its shape. Override on the command line only for a throwaway build.
VERSION ?= $(shell $(ROOT)/scripts/version.sh)
BUILD_NUMBER ?= $(shell $(ROOT)/scripts/version.sh --build)
INSTALL ?= 1
SPLASH_VERSION ?= 1.4.0

INSTALLED_APP := /Applications/flashCat.app

.PHONY: all app install pkg dmg verify run uninstall splash-pack pack-index clean test \
	desktop desktop-dev desktop-web desktop-test desktop-bundle

all: app

## Build the native SwiftUI macOS app, make the installers, and install into /Applications.
app:
	VERSION=$(VERSION) BUILD_NUMBER=$(BUILD_NUMBER) INSTALL=$(INSTALL) ./scripts/build-native-app.sh

## (Re)install an already built bundle into /Applications.
install:
	VERSION=$(VERSION) ./scripts/install-app.sh

## dist/flashCat-<version>.pkg (double-click installs) and .dmg (drag to Applications).
pkg: dmg

## 显式要 dmg 的时候不吞错：沙箱里造不出镜像就让目标失败，而不是「构建成功但没有镜像」。
dmg:
	VERSION=$(VERSION) BUILD_NUMBER=$(BUILD_NUMBER) FLASHCAT_REQUIRE_DMG=1 ./scripts/make-installer.sh

## One shot for "try the working tree": build, install into /Applications, launch,
## then prove the native process stays up and the bundled CLI runs.
## INSTALL=1 is forced here — `verify` without an install has nothing to verify.
verify:
	@$(MAKE) --no-print-directory app INSTALL=1
	@echo "==> Launch $(INSTALLED_APP)"
	@open "$(INSTALLED_APP)"
	@sleep 4
	@pgrep -f "$(INSTALLED_APP)/Contents/MacOS/flashCat" >/dev/null || { \
		echo "error: installed app did not stay running" >&2; exit 1; }
	@BUNDLED="$$("$(INSTALLED_APP)/Contents/Helpers/flashcat" --version)" || { \
		echo "error: bundled flashcat CLI did not run" >&2; exit 1; }; \
	echo "APP LAUNCH OK — $$BUNDLED"

run:
	open "$(INSTALLED_APP)"

## Remove the installed app and any inference server it left holding the port.
uninstall:
	@for pid in $$(pgrep -f "$(INSTALLED_APP)/Contents/MacOS/flashCat" || true); do kill "$$pid"; done
	@if [ -e "$(INSTALLED_APP)" ]; then rm -rf "$(INSTALLED_APP)"; echo "removed $(INSTALLED_APP)"; else echo "nothing installed"; fi
	@rm -rf /Applications/.flashCat-previous-*.app
	@rm -rf "$$HOME/Library/Application Support/flashCat/backups"
	@rm -f "$$HOME/Library/LaunchAgents/com.zhuo.flashCat.plist"
	@if [ -L /usr/local/bin/flashcat ] && [ "$$(readlink /usr/local/bin/flashcat)" = "$(INSTALLED_APP)/Contents/Helpers/flashcat" ]; then rm -f /usr/local/bin/flashcat; fi

## Unpack the vendored splash release into an installable runtime pack.
splash-pack:
	./scripts/engines/build-splash-pack.sh --version $(SPLASH_VERSION)

## Rebuild pack-index.json from dist/packs/*.release.json.
## Entries are the archives' own file names; pass BASE_URL when the archives
## live somewhere else than beside the index (`make pack-index BASE_URL=…`).
pack-index:
	./scripts/engines/make-pack-index.sh $(if $(BASE_URL),--base-url $(BASE_URL),)

## Swift unit tests (kit + app shell). Fast, no UI.
test:
	cd native && swift test

# ——— Tauri 2 rewrite ———
# `cargo` is installed through rustup but not on PATH for non-login shells.
RUST_BIN ?= $(shell ls -d $(HOME)/.rustup/toolchains/stable-* 2>/dev/null | head -1)/bin

## Release .app of the Tauri rewrite (desktop/src-tauri/target/release/bundle/macos).
desktop desktop-bundle:
	cd desktop && PATH="$(RUST_BIN):$$PATH" npm run tauri build -- --bundles app

## Tauri dev server + window.
desktop-dev:
	cd desktop && PATH="$(RUST_BIN):$$PATH" npm run tauri dev

## Frontend typecheck and production assets only.
desktop-web:
	cd desktop && npm run build

## Rust tests for the rewrite.
desktop-test:
	cd desktop/src-tauri && PATH="$(RUST_BIN):$$PATH" cargo test

## Remove build output (the installed app and the installers are kept).
clean:
	rm -rf native/.build native/.swiftpm .build dist/.build dist/AppIcon.iconset \
		scripts/__pycache__ runtime/__pycache__
	@find . -name .DS_Store -not -path './.git/*' -delete
	@echo "Removed build output and OS metadata."
