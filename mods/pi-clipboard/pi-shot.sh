#!/bin/sh
set -eu
umask 077

address=$1
host=$2
session=$3
terminal=${address#*/}
cache=$HOME/.cache/herdr-pi

# 普通 SSH 直接传 PNG；经由其他连接方式的机器走 hc put。
tmp=$(mktemp -d "${TMPDIR:-/tmp}/pi-shot.XXXXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
export PATH="$PATH:$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin"
clipboard-image --output "$tmp/image"
size=$(wc -c < "$tmp/image" | tr -d ' ')
name="pi-shot-${tmp##*.}-$size.png"

if [ -z "$host" ]; then
  mv "$tmp/image" "$tmp/$name"
  hc put "$address" "$tmp/$name" --json
  exit
fi

# 远端只在完整接收后发布文件，避免 Pi 读到半张图片。
receive='
set -eu
umask 077
route="$HOME/.cache/herdr-pi/inbox/$1"
name=$2
size=$3
offline() { echo "Pi inbox offline: /reload the remote Pi extension" >&2; exit 1; }
[ -r "$route" ] || offline
{ read -r pid && IFS= read -r dir; } < "$route" || offline
kill -0 "$pid" 2>/dev/null || offline
part=$(mktemp "$dir/.incoming.XXXXXXXXXX")
cleanup() { rm -f "$part"; }
trap cleanup EXIT
cat > "$part"
[ "$(wc -c < "$part")" -eq "$size" ]
ln "$part" "$dir/$name"
'

mkdir -p "$cache"
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=4 \
    -o ControlMaster=auto -o ControlPersist=30m -S "$cache/ssh-%C" \
    -- "$host" "sh -c '$receive' pi-shot $session/$terminal $name $size" < "$tmp/image"
