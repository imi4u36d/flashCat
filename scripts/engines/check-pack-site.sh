#!/usr/bin/env bash
# Verify the online pack index is served as JSON and every archive it lists is
# reachable with the advertised size. Catches the common deployment mistakes:
# the site's SPA rewrite answering with index.html, archives left out of the
# upload, and stale content-length values.
#
#   scripts/engines/check-pack-site.sh
#   scripts/engines/check-pack-site.sh https://flashxlab.com/flashcat/packs/pack-index.json
#   scripts/engines/check-pack-site.sh vendor/site/packs/pack-index.json
#   scripts/engines/check-pack-site.sh --deep   # download + sha256 (GBs)
set -euo pipefail

URL="https://flashxlab.com/flashcat/packs/pack-index.json"
DEEP=0

usage() {
  cat <<'EOF'
usage: check-pack-site.sh [--deep] [INDEX_URL_OR_FILE]

  INDEX_URL_OR_FILE  published index URL, or a local index created by
                     `make pack-site` (relative paths are checked on disk)
  --deep             download every archive and compare its sha256 (slow, many GB)
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --deep) DEEP=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --*) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
    *) URL="$1"; shift ;;
  esac
done

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "==> $URL"
if [ -f "$URL" ]; then
  # Local candidate index: relative URLs resolve to files next to it, absolute
  # URLs still go over HTTP. Used by `make pack-site` before uploading.
  cp "$URL" "$WORK/pack-index.json"
  INDEX_URL="file://$(cd "$(dirname "$URL")" && pwd)/$(basename "$URL")"
else
  cp /dev/null "$WORK/pack-index.json"
  INDEX_URL="$URL"
  if ! curl -fsSL --max-time 30 -o "$WORK/pack-index.json" "$URL"; then
    echo "error: could not fetch the index" >&2
    exit 1
  fi
fi

DEEP="$DEEP" /usr/bin/python3 - "$WORK/pack-index.json" "$INDEX_URL" <<'PY'
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
from urllib.parse import urljoin, urlparse
from urllib.request import url2pathname

path, index_url = sys.argv[1], sys.argv[2]
deep = os.environ.get("DEEP") == "1"
raw = open(path, encoding="utf-8").read()
if raw.lstrip().startswith("<"):
    print(
        "error: the index URL returned HTML — upload the JSON as a static file; "
        "the SPA fallback is answering instead",
        file=sys.stderr,
    )
    sys.exit(1)
try:
    index = json.loads(raw)
except json.JSONDecodeError as error:
    print(f"error: the index is not valid JSON: {error}", file=sys.stderr)
    sys.exit(1)

generated = index.get("generatedAt")
if generated:
    stamp = datetime.datetime.fromtimestamp(generated).isoformat(timespec="seconds")
    print(f"    generated {stamp}")

rows = [
    (engine, row)
    for engine, entries in index.get("engines", {}).items()
    for row in entries
]
if not rows:
    print("error: the index lists no releases", file=sys.stderr)
    sys.exit(1)


def head(url):
    proc = subprocess.run(
        ["curl", "-sIL", "--max-time", "30", url],
        capture_output=True,
        text=True,
    )
    blocks = [block for block in proc.stdout.replace("\r\n", "\n").split("\n\n") if block.strip()]
    if not blocks:
        return 0, None, ""
    last = blocks[-1]
    status = re.search(r"^HTTP/[\d.]+ (\d+)", last)
    length = re.search(r"(?im)^content-length:\s*(\d+)", last)
    kind = re.search(r"(?im)^content-type:\s*([^\n;]+)", last)
    return (
        int(status.group(1)) if status else 0,
        int(length.group(1)) if length else None,
        kind.group(1).strip().lower() if kind else "",
    )


def first_byte(url):
    proc = subprocess.run(
        [
            "curl", "-sL", "--max-time", "30", "-r", "0-0",
            "-o", "/dev/null", "-w", "%{http_code}", url,
        ],
        capture_output=True,
        text=True,
    )
    return proc.stdout.strip()


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


failures = 0
for engine, row in rows:
    raw = row.get("url", "")
    label = f"{engine} {row.get('version', '?')}"
    if not raw:
        print(f"  fail {label}: entry has no url", file=sys.stderr)
        failures += 1
        continue
    url = urljoin(index_url, raw)
    parsed = urlparse(url)

    if parsed.scheme == "file":
        local = url2pathname(parsed.path)
        if not os.path.isfile(local):
            print(f"  fail {label}: missing file {local}", file=sys.stderr)
            failures += 1
            continue
        size = os.path.getsize(local)
        if row.get("bytes") and size != row["bytes"]:
            print(
                f"  fail {label}: size {size} != index {row['bytes']} ({local})",
                file=sys.stderr,
            )
            failures += 1
            continue
        print(f"  ok   {label} -> {local}")
        if deep:
            digest = sha256_file(local)
            if digest != row.get("sha256"):
                print(
                    f"  fail {label}: sha256 {digest} != {row.get('sha256')}",
                    file=sys.stderr,
                )
                failures += 1
            else:
                print(f"  ok   {label} sha256")
        continue

    status, length, kind = head(url)
    if status not in (200, 206):
        code = first_byte(url)
        if code not in ("200", "206"):
            print(f"  fail {label}: HTTP {code or status or '?'} ({url})", file=sys.stderr)
            failures += 1
            continue
    elif "text/html" in kind:
        print(f"  fail {label}: got HTML instead of an archive ({url})", file=sys.stderr)
        failures += 1
        continue
    elif length is not None and row.get("bytes") and length != row["bytes"]:
        print(
            f"  fail {label}: size {length} != index {row['bytes']} ({url})",
            file=sys.stderr,
        )
        failures += 1
        continue
    print(f"  ok   {label} -> {url}")

    if deep:
        digest = hashlib.sha256()
        download = subprocess.Popen(
            ["curl", "-fsSL", "--max-time", "600", url],
            stdout=subprocess.PIPE,
        )
        for chunk in iter(lambda: download.stdout.read(1 << 20), b""):
            digest.update(chunk)
        if download.wait() != 0:
            print(f"  fail {label}: download failed", file=sys.stderr)
            failures += 1
        elif digest.hexdigest() != row.get("sha256"):
            print(
                f"  fail {label}: sha256 {digest.hexdigest()} != {row.get('sha256')}",
                file=sys.stderr,
            )
            failures += 1
        else:
            print(f"  ok   {label} sha256")

print(f"checked {len(rows)} release(s), {failures} failure(s)")
sys.exit(1 if failures else 0)
PY
