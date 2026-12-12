# Herdr GitUI

启动 Herdr 后，双击 `install.command` 或在仓库根目录执行：

```sh
./install.command
```

需要 macOS、Herdr App、hc、GitUI 和 Node.js 22.18+。安装后请保留本目录。

## 集中配置

| 仓库路径 | 内容 |
| --- | --- |
| `layouts/main-gitui.json` | 唯一布局 `main-gitui` |
| `mods/gitui/` | Changes 打开 GitUI、Agents / Tab / Pane 右键复制地址 |
| `mods/gitui/tabs.js` | 标签栏及 Explorer、GitUI、VS Code、Zed 入口 |
| `mods/pi-clipboard/` | 远端 Pi 贴图 |
| `{keys,settings}.json` | Herdr 快捷键和偏好 |

直接修改仓库根目录下的配置文件。安装器将布局和插件软链接到 `~/.config/herdr-app/`（可用 `HERDR_APP_HOME` 指定）。GitUI 自行管理偏好设置。已有不同的偏好设置会保留；不同的快捷键仅合并剪贴板和应用启动绑定，遇到自定义绑定冲突则停止。原文件备份在 Herdr 配置目录的 `backups/herdr-gitui-*/`。不管理会话、窗口状态或 Pi 配置。

安装时只启用 `main-gitui`，不改写其他布局。若 Herdr 仍缓存旧插件，切到 `main` 再切回即可。

在 `main-gitui` 布局中，按 **⌘⇧**（Windows/Linux 为 **Ctrl+Shift**）加 **G / C / Z / E**，分别等同于点击右上角的 **GitUI / VS Code / Zed / Explorer**。

Windows/Linux 的启动按钮需要 `git`、`gitui-launcher`、`code`、`zed` 在 PATH 中。该布局的 **Ctrl+Shift+C** 改为打开 VS Code，不再复制。

Explorer 打开当前目录（macOS 未安装时改用 Finder，Windows 用文件资源管理器，Linux 用 `xdg-open`）。远端会话不传入远端路径。

## Agents 任务摘要

点击机器行右侧或 Space 色块左侧的眼睛，可隐藏或恢复对应的 Agents 和计数。睁眼仅悬停时显示，闭眼常显。机器和 Space 的设置互不覆盖。

侧栏隐藏重复的 `pi` 和终端地址。同一 Space 的同名任务按窗格顺序编号，不随状态排序变化。鼠标悬停在 Agent 或子 Agent 上按 **⌘V** 复制完整地址（如 `mac/t2j`），不切换焦点。移开后仍为粘贴。

Pi 收到输入时立即更新侧栏摘要，排队消息也不必等待处理。显示最新一条用户文字消息的首行（最多 48 个字符），没有文字时显示会话名。在运行 Pi 的机器上手动安装扩展，已有会话执行 `/reload`：

```sh
mkdir -p ~/.pi/agent/extensions
# 旧版 .js 入口可能在 /reload 后沿用缓存，仅移除本项目的旧链接。
old="$HOME/.pi/agent/extensions/herdr-task.js"
if [ "$(readlink "$old")" = "$PWD/pi/herdr-task.js" ]; then unlink "$old"; fi
ln -s "$PWD/pi/herdr-task.ts" ~/.pi/agent/extensions/herdr-task.ts
```

扩展只在 Herdr 内的交互式 Pi 生效。摘要写入 `gitui.task` 终端标签，连接该核心的客户端均可见，正常退出时清除。

## 远端 Pi 贴图

远端 Pi 按 **Ctrl+V** 优先贴图，无图才粘贴文本。图片进入待发送区，不自动发送。Herdr 在传输成功后显示抓图和传输总耗时（如 `saving used 0.23s`）。本地 Pi 和其他终端沿用原生粘贴。远端需启用含 `herdr-inbox.ts` 的 `pi-kongdd`，旧会话执行一次 `/reload`。

`pi-shot.sh` 与本机 `pi-kongdd` 共用 `PATH` 中的 `clipboard-image`（[system-utils.rs](https://github.com/kongdd/system-utils.rs)），无需在远端安装该命令。图片通过 SSH 传输（空闲复用 30 分钟），非直连使用 `hc put`。

验证：`npm test`。
