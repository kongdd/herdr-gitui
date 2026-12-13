#!/bin/sh
set -eu
export PATH="$PATH:$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin"
repo=https://github.com/kongdd/herdr-gitui.git
dir="$HOME/.config/herdr/herdr-gitui"

fail() { echo "$*" >&2; exit 1; }

main() {
  [ "$(uname)" = Darwin ] || fail 'Herdr 安装需要 macOS'
  for cmd in git node herdr-app hc; do
    command -v "$cmd" >/dev/null || fail "找不到 $cmd，请先安装并加入 PATH"
  done

  if [ -e "$dir" ] || [ -L "$dir" ]; then
    cd "$dir"
    [ -d .git ] && [ "$(git config --get remote.origin.url)" = "$repo" ] &&
      [ "$(git branch --show-current)" = main ] || fail "不是预期的 main 仓库，未更新：$dir"
    changes=$(git status --porcelain)
    [ -z "$changes" ] || fail "存在本地改动，请先处理：$dir"
    git fetch origin main
    git merge-base --is-ancestor HEAD FETCH_HEAD || fail "存在本地提交，请先处理：$dir"
    git merge --ff-only FETCH_HEAD
  else
    git clone --branch main --single-branch "$repo" "$dir"
  fi
  exec "$dir/setup.sh" "$@"
}

main "$@"
