#!/bin/sh
set -eu
export PATH="$PATH:$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin"
cd "$(dirname "$0")"
case ${1:-herdr} in
  herdr) ;;
  *) echo '仅安装本机 Herdr，Pi 端请使用 pi-kongdd' >&2; exit 2 ;;
esac
[ "$(uname)" = Darwin ] || { echo 'Herdr 发送端需要 macOS' >&2; exit 1; }
[ "$(pwd -P)" = "$(cd "$HOME" && pwd -P)/.config/herdr/gitui" ] || { echo '请先复制到 ~/.config/herdr/gitui' >&2; exit 1; }

helper="clipboard-image-darwin-$(uname -m)"
if [ ! -x "bin/$helper" ]; then
  cargo build --release --locked --manifest-path clipboard-image/Cargo.toml --target-dir .build
  cp .build/release/clipboard-image "bin/$helper"
fi
ln -sfn "$helper" bin/clipboard-image
bin/clipboard-image --invalid 2>&1 | grep -q 'usage: clipboard-image' || { echo 'clipboard-image 无法执行' >&2; exit 1; }
exec node install.mjs
