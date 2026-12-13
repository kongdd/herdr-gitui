#!/bin/sh
set -eu
export PATH="$PATH:$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin"
cd "$(dirname "$0")"
case ${1:-} in
  ''|herdr) [ "$#" -le 1 ] || exit 2 ;;
  *) exec node pi/install.mjs "$@" ;;
esac
[ "$(uname)" = Darwin ] || { echo 'Herdr 发送端需要 macOS' >&2; exit 1; }
command -v clipboard-image >/dev/null || echo '远端贴图需要在本机安装 clipboard-image（system-utils.rs）' >&2
node install.mjs
if [ "$#" -eq 0 ] && [ -t 0 ]; then exec node pi/install.mjs; fi
