#!/bin/sh
set -eu
export PATH="$PATH:$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin"
cd "$(dirname "$0")"
case ${1:-herdr} in
  herdr) ;;
  *) echo '仅安装本机 Herdr，Pi 端请使用 pi-kongdd' >&2; exit 2 ;;
esac
[ "$(uname)" = Darwin ] || { echo 'Herdr 发送端需要 macOS' >&2; exit 1; }
command -v clipboard-image >/dev/null || echo '远端贴图需要在本机安装 clipboard-image（system-utils.rs）' >&2
exec node install.mjs
