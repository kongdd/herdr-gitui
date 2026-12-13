#!/bin/sh
# Run locally or via hc exec. $1: SHA-256, $2: local link source (remote: read stdin).
set -eu
umask 077

expected=${1:?missing SHA-256}
source=${2:-}
agent=${PI_CODING_AGENT_DIR:-"$HOME/.pi/agent"}
dir="$agent/extensions"
file="$dir/herdr-task.ts"
old="$dir/herdr-task.js"
stamp="$dir/.herdr-task.sha256"

exists() { [ -e "$1" ] || [ -L "$1" ]; }
refuse() { echo "未覆盖：$1" >&2; exit 1; }
finish() { echo "$1"; exit 0; }
check_file() { [ -f "$1" ] && [ ! -L "$1" ] || refuse "$1"; }

check_link() {
  [ -L "$1" ] && [ "$(readlink "$1")" = "$2" ] || refuse "$1"
}

digest() {
  if command -v sha256sum >/dev/null; then
    sum=$(sha256sum < "$1") || exit 1
  else
    sum=$(shasum -a 256 < "$1") || exit 1
  fi
  printf '%s\n' "${sum%% *}"
}

install_link() {
  if exists "$old"; then check_link "$old" "${source%.ts}.js"; fi
  if exists "$file"; then
    check_link "$file" "$source"
    if [ ! -L "$old" ] && [ "$previous" = "$expected" ]; then finish unchanged; fi
  else
    ln -s "$source" "$file"
  fi
  if [ -L "$old" ]; then unlink "$old"; fi
}

install_copy() {
  if exists "$old"; then refuse "$old"; fi
  cat > "$tmp/copy"
  if [ "$(digest "$tmp/copy")" != "$expected" ]; then
    echo '摘要扩展校验失败' >&2
    exit 1
  fi
  if exists "$file"; then
    # Only replace a copy we installed and nobody has edited since.
    check_file "$file"
    current=$(digest "$file")
    [ "$current" = "$previous" ] || refuse "$file"
    if [ "$current" = "$expected" ]; then finish unchanged; fi
    mv "$tmp/copy" "$file"
  else
    ln "$tmp/copy" "$file"
  fi
}

if [ ! -d "$agent" ] && ! command -v pi >/dev/null && [ ! -x "$HOME/.bun/bin/pi" ]; then
  finish skipped
fi

mkdir -p "$dir"
previous=''
if exists "$stamp"; then
  check_file "$stamp"
  IFS= read -r previous < "$stamp" || refuse "$stamp"
fi

tmp=$(mktemp -d "$dir/.herdr-task.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
if [ -n "$source" ]; then
  install_link
else
  install_copy
fi
printf '%s\n' "$expected" > "$tmp/stamp"
mv "$tmp/stamp" "$stamp"
finish installed
