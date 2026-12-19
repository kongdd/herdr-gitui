#!/bin/sh
set -eu
umask 077
export PATH="$PATH:$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin"

case $2 in ''|*[!a-z0-9]*) exit 2;; esac
dir="$HOME/.cache/herdr-pi/play-$2"
case $1 in
  start) mkdir -p "$dir"; exit ;;
  stop) rm -rf "$dir"; exit ;;
esac
case $3 in ''|*[!0-9a-f]*) exit 2;; esac
file="$dir/$3.mp3"

if [ "$1" = get ]; then
  # Only acknowledge a complete download. A late ack fails if Pi already fell back.
  host=$4
  key=$3
  fetch() { hc exec --on "$host" -- sh -c '
    file="$HOME/.cache/herdr-pi/friday/$1.mp3"
    [ -f "$file" ] && [ ! -L "$file" ] && [ "$(wc -c < "$file")" -le 8388608 ] &&
      "$2" "$file"
  ' friday "$key" "$1"; }
  fetch cat > "$file" && [ -s "$file" ] && fetch rm ||
    { rm -f "$file"; exit 1; }
  exit
fi

[ "$1" = play ] && [ -f "$file" ] || exit 1
player=audio-player
if ! command -v "$player" >/dev/null; then
  player="$HOME/.pi/agent/npm/node_modules/pi-friday-mac/audio-play"
  [ -x "$player" ] || player=afplay
fi

# Mute only this child, never an independent local Friday player.
trap 'rm -f "$file"' EXIT
"$player" "$file" &
pid=$!
while kill -0 "$pid" 2>/dev/null; do
  if [ ! -d "$dir" ]; then kill "$pid" 2>/dev/null || :; break; fi
  sleep 0.15
done
wait "$pid"
