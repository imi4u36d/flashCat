ROOT := $(shell pwd)
# `VERSION` at the repo root is the single source of truth; scripts/version.sh
# validates it and check-version verifies the manifests agree.
VERSION ?= $(shell $(ROOT)/scripts/version.sh)
SPLASH_VERSION ?= 1.7.5

INSTALLED_APP := /Applications/MIMI.app
APP_BUNDLE := src-tauri/target/release/bundle/macos/MIMI.app
# 改名前的旧安装（legacy）；卸载时一并删除。
LEGACY_INSTALLED_APP := /Applications/flashCat.app

# `cargo` is installed through rustup but is not on PATH in non-login shells.
RUST_BIN ?= $(shell ls -d $(HOME)/.rustup/toolchains/stable-* 2>/dev/null | head -1)/bin
CARGO_ENV := PATH="$(RUST_BIN):$$PATH"

.PHONY: all app install dev web test version-check package dmg run uninstall \
	cli install-cli \
	splash-pack pack-index pack-plan release-packs pack-site pack-site-local \
	pack-site-check clean

all: app

## Build the release .app bundle.
app: version-check
	$(CARGO_ENV) npm run tauri build -- --bundles app

## Build the release .app and install it into /Applications.
install: app
	VERSION=$(VERSION) ./scripts/install-app.sh "$(APP_BUNDLE)"

## Build the terminal client: `cli/target/release/mimi`.
cli:
	cd cli && $(CARGO_ENV) cargo build --release

## Install the terminal client; PREFIX defaults to /usr/local.
PREFIX ?= /usr/local
install-cli: cli
	install -d "$(PREFIX)/bin"
	install -m 0755 cli/target/release/mimi "$(PREFIX)/bin/mimi"

## Tauri dev server + window.
dev:
	$(CARGO_ENV) npm run tauri dev

## Frontend typecheck and production assets only.
web:
	npm run build

## Frontend typecheck + Rust unit tests.
test: version-check
	npm run build
	cd src-tauri && $(CARGO_ENV) cargo test

## Verify VERSION, package.json, Cargo.toml and tauri.conf.json agree.
version-check:
	./scripts/check-version.sh

## Release .dmg (and .app) under src-tauri/target/release/bundle.
package dmg:
	$(CARGO_ENV) npm run tauri build -- --bundles app,dmg

run:
	open "$(INSTALLED_APP)"

## Remove the installed app and any inference server it left holding the port.
uninstall:
	@for pid in $$(pgrep -f "$(INSTALLED_APP)/Contents/MacOS/" || true); do kill "$$pid"; done
	@if [ -e "$(INSTALLED_APP)" ]; then rm -rf "$(INSTALLED_APP)"; echo "removed $(INSTALLED_APP)"; else echo "nothing installed"; fi
	@if [ -e "$(LEGACY_INSTALLED_APP)" ]; then rm -rf "$(LEGACY_INSTALLED_APP)"; echo "removed legacy $(LEGACY_INSTALLED_APP)"; fi
	@rm -rf /Applications/.mimi-previous-*.app

## Unpack the vendored splash release into an installable runtime pack.
splash-pack:
	./scripts/engines/build-splash-pack.sh --version $(SPLASH_VERSION)

## Rebuild pack-index.json from vendor/packs/*.release.json.
## Entries are the archives' own file names; pass BASE_URL when the archives
## live somewhere else than beside the index (`make pack-index BASE_URL=…`).
pack-index:
	./scripts/engines/make-pack-index.sh $(if $(BASE_URL),--base-url $(BASE_URL),)

## The online index the app reads first. Uploading one JSON file refreshes it —
## no app build, no GitHub release. Archives default to the GitHub `packs`
## release; `make pack-site-local` points at archives beside the index instead.
SITE_DIR ?= vendor/site/packs
SITE_INDEX_URL ?= https://flashxlab.com/flashcat/packs/pack-index.json
SITE_ARCHIVE_BASE ?= https://github.com/imi4u36d/mimi/releases/download/packs
pack-site:
	./scripts/engines/make-pack-index.sh --out $(SITE_DIR)/pack-index.json \
		$(if $(SITE_ARCHIVE_BASE),--base-url $(SITE_ARCHIVE_BASE),)
	@if [ -z "$(SKIP_CHECK)" ]; then \
		./scripts/engines/check-pack-site.sh $(SITE_DIR)/pack-index.json; \
	fi

## Same index, but relative archive URLs and every archive staged (hardlinked)
## into SITE_DIR — upload the whole folder to serve archives from the site too.
pack-site-local:
	./scripts/engines/make-pack-index.sh --out $(SITE_DIR)/pack-index.json --stage $(SITE_DIR)
	@if [ -z "$(SKIP_CHECK)" ]; then \
		./scripts/engines/check-pack-site.sh $(SITE_DIR)/pack-index.json; \
	fi

## Fetch the published index and check every archive URL it lists.
pack-site-check:
	./scripts/engines/check-pack-site.sh $(SITE_INDEX_URL)

## Print the upstream versions GitHub Actions would build next (no build).
pack-plan:
	./scripts/engines/plan-pack-builds.py

## Publish the current index and archives to the GitHub `packs` release. This is
## the index the app reads and the automatic CI publisher maintains; it is not
## an app release and does not bump VERSION. Archives already on the release
## with the same size are skipped, so only new/missing runtimes upload.
PACK_REPO ?= imi4u36d/mimi
release-packs:
	PACK_REPO=$(PACK_REPO) ./scripts/engines/release-packs.sh

## Remove build output and local caches (installed app is kept).
clean:
	rm -rf dist src-tauri/target src-tauri/gen src-tauri/binaries node_modules
	@find . -name .DS_Store -not -path './.git/*' -delete
	@echo "Removed build output and local caches."
