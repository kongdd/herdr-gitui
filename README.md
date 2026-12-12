# Herdr 贴图

本机启动 Herdr，双击 `install.command`，或执行：

```sh
~/.config/herdr/gitui/install.command
```

只安装当前 Herdr 布局，不修改 Pi 配置，不向远端安装文件。需要 macOS、Node.js 22.18+、Herdr 和 hc。Apple Silicon 自带抓图工具，Intel 首次安装需要 Cargo。

在远端 Pi 中按 **Ctrl+V**，本机截图会进入待发送区，不自动发送。远端需启用带 `herdr-inbox.ts` 的 `pi-kongdd`，旧会话执行一次 `/reload`。本地 Pi 和其他终端沿用原生粘贴。

- `herdr/main.js`：快捷键和目标选择。
- `herdr/pi-shot.sh`：调用 `bin/clipboard-image` 抓图，用 SSH 传输（空闲复用 10 分钟），非直连使用 `hc put`。
- `clipboard-image/`：Rust 源码。图片接收、预览和附件管理由 `pi-kongdd` 提供。

验证：`npm test`、`cargo test --locked --manifest-path clipboard-image/Cargo.toml`。
