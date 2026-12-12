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

直接修改仓库根目录下的配置文件。安装器将布局和插件软链接到 `~/.config/herdr-app/`（可用 `HERDR_APP_HOME` 指定）。GitUI 自行管理偏好设置。已有不同的偏好设置会保留；不同的快捷键仅合并剪贴板绑定，遇到 Ctrl+V 或 Cmd+V 冲突则停止。原文件备份在 Herdr 配置目录的 `backups/herdr-gitui-*/`。不管理会话、窗口状态或 Pi 配置。

安装时只启用 `main-gitui`，不改写其他布局。若 Herdr 仍缓存旧插件，切到 `main` 再切回即可。

右上角的 Explorer 按钮打开当前目录，未安装时改用 Finder。远端会话仅启动应用，不传入远端路径。

鼠标悬停在 Agent 或子 Agent 上按 **⌘V** 复制完整地址（如 `mac/t2j`），不切换焦点。移开后仍为粘贴。

## 远端 Pi 贴图

远端 Pi 按 **Ctrl+V** 优先贴图，无图才粘贴文本。图片进入待发送区，不自动发送。Herdr 在传输成功后显示抓图和传输总耗时（如 `saving used 0.23s`）。本地 Pi 和其他终端沿用原生粘贴。远端需启用含 `herdr-inbox.ts` 的 `pi-kongdd`，旧会话执行一次 `/reload`。

`pi-shot.sh` 与本机 `pi-kongdd` 共用 `PATH` 中的 `clipboard-image`（[system-utils.rs](https://github.com/kongdd/system-utils.rs)），无需在远端安装该命令。图片通过 SSH 传输（空闲复用 30 分钟），非直连使用 `hc put`。

验证：`npm test`。
