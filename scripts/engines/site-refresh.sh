#!/usr/bin/env bash
# Site-side refresher for the pack mirror. Run from cron/systemd every 20
# minutes on the host that serves flashxlab.com:
#
#   SITE_PACKS_DIR=/var/www/flashxlab/flashcat/packs \
#     scripts/engines/site-refresh.sh
#
# It reads the index already in SITE_PACKS_DIR (so a manually uploaded copy,
# including versions not yet published upstream, survives), fetches the
# published index, downloads every archive that is not mirrored yet, verifies
# sha256/size, and then atomically rewrites SITE_PACKS_DIR/pack-index.json with
# local relative URLs. A failed download never breaks the current index: the
# entry keeps its upstream URL as a fallback.
#
# Environment:
#   SITE_PACKS_DIR      required; the directory nginx serves
#   UPSTREAM_INDEX_URL  default: the GitHub packs index
#   INDEX_NAME          default: pack-index.json
#   LOCK_FILE           default: $SITE_PACKS_DIR/.refresh.lock
#   CURL_MAX_TIME       per-archive download limit, default 900 seconds
#
# `flock` prevents overlapping runs; if it is unavailable the script still runs
# (cron every 20 minutes is unlikely to overlap a 15-minute download).
set -euo pipefail

SITE_PACKS_DIR="${SITE_PACKS_DIR:-}"
UPSTREAM_INDEX_URL="${UPSTREAM_INDEX_URL:-https://github.com/imi4u36d/flashCat/releases/download/packs/pack-index.json}"
INDEX_NAME="${INDEX_NAME:-pack-index.json}"
LOCK_FILE="${LOCK_FILE:-${TMPDIR:-/tmp}/flashcat-site-refresh.lock}"
CURL_MAX_TIME="${CURL_MAX_TIME:-900}"

usage() {
  cat <<'EOF'
usage: SITE_PACKS_DIR=/path/to/packs site-refresh.sh [--dry-run]

  --dry-run   report what would be downloaded/rewritten; write nothing
EOF
}

DRY_RUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ -z "$SITE_PACKS_DIR" ]; then
  echo "error: SITE_PACKS_DIR is required" >&2
  exit 2
fi
if [ ! -d "$SITE_PACKS_DIR" ]; then
  echo "error: SITE_PACKS_DIR does not exist: $SITE_PACKS_DIR" >&2
  exit 2
fi
SITE_PACKS_DIR="$(cd "$SITE_PACKS_DIR" && pwd)"

run() {
  DRY_RUN="$DRY_RUN" \
  SITE_PACKS_DIR="$SITE_PACKS_DIR" \
  UPSTREAM_INDEX_URL="$UPSTREAM_INDEX_URL" \
  INDEX_NAME="$INDEX_NAME" \
  CURL_MAX_TIME="$CURL_MAX_TIME" \
  /usr/bin/env python3 - <<'PY'
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from urllib.parse import urljoin, urlparse

site_dir = os.environ["SITE_PACKS_DIR"]
upstream_url = os.environ["UPSTREAM_INDEX_URL"]
index_name = os.environ["INDEX_NAME"]
curl_max_time = os.environ["CURL_MAX_TIME"]
dry_run = os.environ.get("DRY_RUN") == "1"

index_path = os.path.join(site_dir, index_name)
lock_path = os.path.join(site_dir, ".refresh.lock")


def log(message):
    stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{stamp}] {message}", flush=True)


def load_json(path):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except FileNotFoundError:
        return None
    except (OSError, json.JSONDecodeError) as error:
        log(f"warning: ignoring unreadable {path}: {error}")
        return None


def fetch_json(url):
    fd, path = tempfile.mkstemp(prefix="flashcat-index.", suffix=".json")
    os.close(fd)
    try:
        subprocess.run(
            ["curl", "-fsSL", "--retry", "2", "--max-time", "60", "-o", path, url],
            check=True,
        )
        with open(path, "r", encoding="utf-8") as handle:
            text = handle.read()
    finally:
        os.unlink(path)
    if text.lstrip().startswith("<"):
        raise ValueError("upstream returned HTML instead of JSON")
    return json.loads(text)


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def valid_sha(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-fA-F]{64}", value or "")


def local_name(url):
    name = os.path.basename(urlparse(url).path)
    return name if name and name not in (".", "..") else ""


def absolute_url(base, raw):
    return urljoin(base, raw or "")


def normalize(index, base=None):
    """Return {engine: [rows]} with remote URLs resolved; local ones stay relative."""
    engines = {}
    for engine, rows in (index or {}).get("engines", {}).items():
        cleaned = []
        for row in rows:
            version = str(row.get("version") or "").strip()
            raw = str(row.get("url") or "").strip()
            if not version or not raw:
                continue
            url = absolute_url(base, raw) if base else raw
            if not url.startswith(("http://", "https://")):
                if not base:
                    # A relative URL in the local index already means "beside
                    # the index"; leave it alone so a missing file is reported
                    # instead of downloading from a made-up host.
                    pass
                else:
                    log(f"warning: {engine} {version} has a non-http url: {raw}")
            cleaned.append({**row, "version": version, "url": url})
        if cleaned:
            engines[engine] = cleaned
    return engines


def merge(local, upstream):
    """Local entries win duplicates; upstream-only versions are added."""
    merged = {engine: list(rows) for engine, rows in local.items()}
    added = 0
    for engine, rows in upstream.items():
        target = merged.setdefault(engine, [])
        seen = {row["version"] for row in target}
        for row in rows:
            if row["version"] in seen:
                continue
            target.append(row)
            seen.add(row["version"])
            added += 1
    return merged, added


def download(url, destination, expected_sha, expected_bytes):
    fd, part = tempfile.mkstemp(
        prefix=f".{os.path.basename(destination)}.", suffix=".part", dir=site_dir
    )
    os.close(fd)
    try:
        log(f"    downloading {url}")
        subprocess.run(
            [
                "curl", "-fsSL", "--retry", "3", "--connect-timeout", "20",
                "--max-time", curl_max_time, "-o", part, url,
            ],
            check=True,
        )
        size = os.path.getsize(part)
        if expected_bytes and size != expected_bytes:
            raise ValueError(f"size {size} != index {expected_bytes}")
        if valid_sha(expected_sha):
            digest = sha256_file(part)
            if digest != expected_sha:
                raise ValueError(f"sha256 {digest} != {expected_sha}")
        elif expected_sha:
            raise ValueError(f"index has an invalid sha256: {expected_sha}")
        if dry_run:
            log(f"    would install {os.path.basename(destination)} ({size} bytes)")
            return
        # mkstemp is 0600; nginx (www-data) must be able to read the mirror.
        os.chmod(part, 0o644)
        os.replace(part, destination)
        log(f"    installed {os.path.basename(destination)} ({size} bytes)")
    finally:
        if os.path.exists(part):
            os.unlink(part)


local_index = load_json(index_path)
# Local relative URLs already mean "next to the index"; do not invent a host
# for them. Only upstream URLs are resolved against the upstream index.
local_engines = normalize(local_index)
upstream_raw = fetch_json(upstream_url)
upstream_engines = normalize(upstream_raw, upstream_url)
merged, added = merge(local_engines, upstream_engines)
log(
    f"index: {sum(len(rows) for rows in local_engines.values())} local, "
    f"{sum(len(rows) for rows in upstream_engines.values())} upstream, "
    f"{added} new version(s)"
)

downloaded = 0
failed = 0
changed = added > 0
final_engines = {}
for engine in sorted(merged):
    rows = []
    for row in merged[engine]:
        url = row["url"]
        remote = url.startswith(("http://", "https://"))
        name = local_name(url)
        target = os.path.join(site_dir, name) if name else ""
        if not name:
            log(f"  skip {engine} {row['version']}: no archive file name in {url}")
            rows.append(row)
            failed += 1
            continue
        if os.path.isfile(target) and (
            not row.get("bytes") or os.path.getsize(target) == row["bytes"]
        ):
            # Point the index at the local copy; a manual upload with a newer
            # timestamp should keep working without touching GitHub.
            local_url = name if remote else url
            if local_url != url:
                changed = True
            rows.append({**row, "url": local_url})
            continue
        if not remote:
            log(f"  skip {engine} {row['version']}: missing local archive {target}")
            rows.append(row)
            failed += 1
            continue
        try:
            download(url, target, row.get("sha256", ""), row.get("bytes") or 0)
            rows.append({**row, "url": name})
            downloaded += 1
            changed = True
        except (subprocess.CalledProcessError, OSError, ValueError) as error:
            log(f"  warning: could not mirror {engine} {row['version']}: {error}")
            rows.append(row)  # keep the upstream URL as a fallback
            failed += 1
    final_engines[engine] = rows

result = {
    "schemaVersion": 1,
    # The app uses this to prefer the newer of the site/GitHub copies.
    "generatedAt": int(time.time()),
    "engines": final_engines,
}
if dry_run:
    log(f"dry run: would write {index_path} ({downloaded} download(s), {failed} failure(s))")
    sys.exit(0)

if not changed:
    # Nothing to fetch or rewrite; do not bump generatedAt or touch the index.
    # A manual upload with a newer timestamp should keep winning until a real
    # change appears upstream.
    log("no changes; index left untouched")
    sys.exit(1 if failed else 0)

fd, temp_index = tempfile.mkstemp(
    prefix=f".{index_name}.", suffix=".tmp", dir=site_dir
)
os.close(fd)
try:
    with open(temp_index, "w", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(temp_index, 0o644)
    os.replace(temp_index, index_path)
finally:
    if os.path.exists(temp_index):
        os.unlink(temp_index)
log(f"wrote {index_path} ({downloaded} download(s), {failed} failure(s))")
sys.exit(1 if failed else 0)
PY
}

if command -v flock >/dev/null 2>&1; then
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    echo "another refresh is running; skipping" >&2
    exit 0
  fi
fi

run
