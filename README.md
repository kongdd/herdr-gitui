# Herdr GitUI

## 一键安装 / 更新

在 macOS 上安装 Git、Node.js 22.18+、Herdr App、hc 和 GitUI。启动 Herdr 后，在终端执行：

```sh
/bin/sh -c "$(curl -fsSL https://raw.githubusercontent.com/kongdd/herdr-gitui/main/install.sh)"
```

首次安装到 `~/.config/herdr/herdr-gitui`，请保留该目录。再次运行同一命令即可更新。遇到本地改动或未推送的提交会停止，不会覆盖。[查看安装脚本](install.sh)

Pi 消息摘要和远端同步均可选，直接回车跳过。只安装本机 Herdr、不询问可选项，在命令末尾追加 ` -- herdr`。

## 本地安装

已有仓库可双击 `install.command`，或在仓库根目录执行：

```sh
./setup.sh              # 交互式安装
./setup.sh herdr        # 仅安装本机 Herdr，不询问
./setup.sh --pi         # 仅安装本机 Pi 摘要
./setup.sh --remote mac # 仅同步到指定机器，复用 hc 连接
./setup.sh --remote all # 同步到所有已连接且检测到 Pi 的机器
```

本地更新时 `git pull` 后再运行同一命令。首次安装或版本变化时，安装器仅向处于 Idle 且输入框确认为空的 Pi 发送 `/reload`。Done 等其他会话请在空闲时手动执行 `/reload`。

运行测试：在仓库根目录执行 `npm test`。测试按职责位于 `tests/{core,agents,ui,legion}`，渲染夹具在 `tests/support`。

## 集中配置

| 仓库路径 | 内容 |
| --- | --- |
| `layouts/main-gitui.json` | 唯一布局 `main-gitui` |
| `mods/gitui/` | Agents / Tab / Pane 右键复制地址 |
| `mods/gitui/views/tabs.js` | 标签栏及 Explorer、GitUI、VS Code、Zed 入口 |
| `mods/pi-clipboard/` | 远端 Pi 贴图 |
| `{keys,settings}.json` | Herdr 快捷键和偏好 |

直接修改仓库根目录下的配置文件。安装器将布局和插件软链接到 `~/.config/herdr-app/`（可用 `HERDR_APP_HOME` 指定）。GitUI 自行管理偏好设置。已有不同的偏好设置会保留；不同的快捷键仅合并剪贴板和应用启动绑定，遇到自定义绑定冲突则停止。原文件备份在 Herdr 配置目录的 `backups/herdr-gitui-*/`。不改写 Pi 的 settings.json。

安装时只启用 `main-gitui`，不改写其他布局。Herdr 保存后自动重载插件；若仍见旧界面，先用 `herdr-app status` 检查错误，必要时切到 `main` 再切回，无需重启。

在 `main-gitui` 布局中，按 **⌘⇧**（Windows/Linux 为 **Ctrl+Shift**）加 **G / C / Z / E**，分别等同于点击右上角的 **GitUI / VS Code / Zed / Explorer**。

Windows/Linux 的启动按钮需要 `git`、`gitui-launcher`、`code`、`zed` 在 PATH 中。该布局的 **Ctrl+Shift+C** 改为打开 VS Code，不再复制。

Explorer 打开当前目录（macOS 未安装时改用 Finder，Windows 用文件资源管理器，Linux 用 `xdg-open`）。macOS 上的新版 Explorer 可通过 SSH 打开远端当前目录。Finder 和其他平台的文件管理器不接收远端路径。

## Git 暂存与提交

**Changes** 和 **Staged** 分别显示未暂存和已暂存的改动。同一文件可以同时出现在两栏，点击查看对应差异。用 `+` 暂存全部改动，`−` 取消全部暂存。**Commit** 只提交暂存区。

## Agents 任务摘要

点击机器行右侧或 Space 色块左侧的眼睛，可隐藏或恢复对应的 Agents 和计数。睁眼仅悬停时显示，闭眼常显。机器和 Space 的设置互不覆盖。

点击 Space 右侧的 `↑N`，将该分支的 N 个领先提交推送到已配置的上游分支。支持本机和远端 Space，不切换焦点，不强推。`↓N` 仅显示落后数量。

侧栏隐藏重复的 `pi` 和终端地址。同一 Space 的同名任务按窗格顺序编号，不随状态排序变化。鼠标悬停在有独立终端的 Agent 或子 Agent 上按 **⌘V** 复制完整地址（如 `mac/t2j`），不切换焦点。移开后仍为粘贴。

Pi 收到输入时立即更新侧栏摘要，排队消息也不必等待处理。显示最新一条用户文字消息的首行（最多 48 个字符），没有文字时显示会话名。安装器将 `pi/herdr-task.ts` 软链接到本机 Pi 的 `extensions/`，或复制到选定远端的同名目录（默认 `~/.pi/agent/extensions/`）。远端通过 `hc exec` 传输并校验 SHA-256，不依赖远端仓库。不覆盖其他来源的同名扩展或被手动修改的远端文件。

扩展只在 Herdr 内的交互式 Pi 生效。摘要写入 `gitui.task` 终端标签，连接该核心的客户端均可见，正常退出时清除。

Agents 侧栏显示 Pi 子 Agent 的任务编号和上下文用量，点击箭头展开进度。单击原生子 Agent，在独立标签页查看终端；再次点击切回已有窗格。关闭标签页只断开查看，本地 Agent 右键仅显示 **Copy Address Local**，远程 Agent 同时显示 **Copy Address** 和去掉机器前缀的 **Copy Address Local**；选择 **Close Agent** 才结束进程。右键父 Agent 选择 **Close Subagents**，只关闭其下属：结束原生子终端，取消运行中和排队的 SDK 任务，并从侧栏移除已结束的 SDK 记录。保留父 Agent、Pi 历史和续接检查点。没有可关闭的子任务时，该菜单项显示为灰色。宽侧栏还会显示任务摘要。只有虚拟 ID 的旧版成员仅支持查看进度。

超过 15 分钟没有活动的子任务显示 **☠ Dead**，恢复活动后自动清除。排队中或未上报活动时间的任务不标记。右键父 Agent → **Close Subagents Dead**，仅清理仍无活动的子任务。Pi 核心在取消前再次核实 SDK 任务的失活时间和保护状态，避免连带取消活跃下属或讨论席位。已结束的记录只从侧栏隐藏；原生终端不参与批量失活清理。远程任务从本机首次观察到活动状态时计时。

**AI 军团**：点击右上角 GitHub 左侧的群组图标。点击面板左上角的布局名称，在三种视图间切换。下次打开时沿用上次选择。

- **指挥所**：司令（Master）置顶，组长（Leader）下方按实际派工关系排列组员。点组数收放所有组，点完成数收放本组。收起后仍可看见受阻人数，悬停查看明细。
- **矩阵**：左侧连线标明司令与各级组长的关系，右侧分支连接直属组员，窄屏自动换行。矩阵与指挥所共用连线动画，紫色表示下达，绿色表示汇报，橙色表示横向联络。
- **组织树**：逐级展开汇报关系，查看任务摘要和状态。

悬停司令可查看最近五次可见交互的方向和双方身份，不代表消息已送达。点成员查看任务详情或进入独立终端。SDK 编组用 `team` 指定成员，以 `name` 区分，用 `parent` 指定直属负责人。

**派工开关**：默认开启。主 Pi 执行 `/subagents off` 后，军团面板暂停编组，保留未提交草稿和现有任务；执行 `/subagents on` 恢复。旧版 Pi 未发布开关状态时沿用原界面。

**完成列表**：侧栏和军团按司令会话同步展开状态。归档后收起历史交付，保留最近完成的任务及仍在执行、待命或需要处理的成员。点击「已完成」可重新展开。收起不等于归档，不会删除历史。

**开发计划（P0–P2 自动化联调已通过）**：[成员复用与动态组队](pi-subagents-lite/PLAN.md) · [两端开工清单](TODO.md)。直属派工默认同步；`subagent({agent: "甲", task: "…", background: true})` 返回 `{taskId}`，再用 `subagent({wait: taskId})` 阻塞取回，未取回不能正常结案。同会话续接保留稳定成员身份，每次派工另有编号和 ID；旧任务只读，不能控制新任务。SQLite 保存终态摘要及最新可续接检查点，并非所有对话的全量快照；热重载保留运行期，不等同进程重启。

**动态组队**：点击「编组」默认按需派工，不预设人数；需要固定编制时选择「手动指定人数」。授权名单不是定员；先查本队和共享池，没有合适人选可扩编。负责人通过 `subagent({action:'list',role?,task?})` 查询，`{action:'request',role}` 新建或 `{action:'request',memberId}` 领取，以 `{memberId,task,context:'resume'|'summary'|'fresh',background?}` 派工；后台用 `wait` 取回，`verify(memberId,taskId=latestTaskId,summary)` 核实，`release` 释放。主 Agent 用 `subagent_members({})` 查询或 `{memberId,expectedManagerId,managerId}` 比对转交；负责人使用任务 ID，共享池为 null。旧历史只读；跨队清除私有任务和检查点，核实摘要不是同队真实 checkpoint，不自动评分。`gitui.children.members` 补充实际池中没有可见任务的成员，最多发布 128 人，截断时显示提示；同一会话座位稳定，无任务成员不提供任务操作。显式 `summary` 必须与核实交付来源至少有一个共同文件，引用缺失或冲突时拒绝；独立复核使用 `fresh`。真实发布到军团的自动化覆盖转交、首次派工、释放和截断。自动化验收未覆盖 GUI 手测、真实模型或进程重启后恢复活动团队。

**扩展布局**：`mods/gitui/legion/` 统一处理会话、编组、归档和任务操作。新增布局需实现 `render(t, cx, model)`，返回面板子元素数组，并在 `legion/index.js` 的 `layouts` 中登记名称和视图类。从 `model.teams` 读取组织树，通过 `model.actions` 操作成员，折叠和滚动等界面状态由各布局独立维护。

**实时对话**：打开执行中的 SDK 成员，每 2.5 秒更新模型、公开对话和工具状态。工具记录显示名称、轮次和状态；Bash 可预览截断命令，不显示工具输出。连续 5 轮重复相同调用时会提示核查。输入补充指令后按 Enter，指令只发给当前成员，下一轮生效，不会打断当前工具。请以「已送达」为准，「已排队」不代表已经执行。旧版 Pi 主会话需要更新后新开会话。

**任务控制**：普通 SDK 叶子任务可「打断并发送」，等待旧操作退出后在原会话优先处理新指令；未送达的旧指令和消息会作废。「暂停」到安全边界才生效，仍占用名额；「继续」恢复原会话。负责人、讨论席位和额度等待中的任务不提供这三项操作。取消不撤销已完成的写入。

**成员通信**：主模型可用 `subagent_sendMessage` 按任务号发信。编队内获准成员可按名称或任务 ID 联系直属上下级及同一负责人的成员；后台成员可向 `@master` 求助。消息是资料，不是指令。

**回报与干预**：后台成员完成或出错后立即通知主 Pi，不等待整组结束。普通 SDK 任务连续 5 分钟无进展时告警；仅在能安全重试且旧会话已退出时，新建会话接手一次。参见[子代理架构图](https://github.com/kongdd/pi-subagents-lite/blob/main/docs/subagents.svg)和[管理设计](https://github.com/kongdd/pi-subagents-lite/blob/main/docs/subagents.typ)。可复用的检查点可写入 SQLite。热重载及重启恢复已用离线 fauxProvider、真实 SDK、实际 GitUI 模块和 socket 验证，重启使用两个独立进程；不等同 GUI 手测或真实模型联调。续接后的前台任务保留有界交付摘要，失败或取消可重试，成功后不可重放；审批拒绝或异常不会消费检查点。

**模型选择**：新派工依次采用项目设置、全局设置、角色模板、主 Pi 模型。用 `/subagents` 配置项目角色模型，加 `global` 改全局默认值；不会按任务自动挑选模型。候选复用只继承旧对话，指定 `resume` 则沿用原模型。

**批量换模**：主 Pi 运行 `/taskmodel` 查看可切换任务；`/taskmodel 2 5 供应商/模型` 按编号切换，`/taskmodel all 供应商/模型` 切换全部普通 SDK 任务。主模型可用 `subagent_model` 查看任务，用 `subagent_changeModel` 按原模型、编号或全部切换。后台任务识别到额度耗尽后最多等待 120 秒，详情显示等待或待切换状态。更换供应商会将任务上下文交给新供应商，须确认其获准处理这些数据。

**SDK 子任务**与主 Pi 共享进程，没有独立终端。单击查看任务、当前动作和最近回答；右键 SDK 负责人可选择 **Task Details** 或 **Close Subagents**，悬停按 **⌘V** 复制 `/tasks N`。详情窗口按 Markdown 展示回复，「复制原文」复制 Pi 返回的预览文本。点击「取消任务」并确认取消该项及其下属，不影响上级和同级；讨论席位取消会结束整场讨论。查看和取消需要主 Pi 所在机器提供 Node.js、`sh` 和 `pi-subagents-lite`。从 Pi 的 `settings.json` 中读取本地包绝对路径，未配置时使用 `~/.pi/agent/apps/pi-subagents-lite`。

Pi 原生子 Agent 完成任务后保持空闲。在主 Pi 输入 `/tasks 2 继续检查边界条件`，可给空闲的 #2 派新任务，或补充正在执行的任务。

`gitui.children` 的 `terminal` 字段应为父终端所在机器上的裸终端 ID（如 `t2`）。侧栏补全远端前缀，核对真实终端仍在运行且其 `parent` 与父终端一致，再显示和定位；不按任务名或标签页名猜测。

## 打开文件链接

在 macOS 上，按住 **⌘** 点击终端或 Pi 回复中的文件链接，除图片外，默认用 VS Code 打开。本地和远端 PDF 均用 VS Code 打开，需安装 PDF 查看扩展；`#page=5` 等页码不会传给编辑器。普通路径也能定位行列，如 `paper/code/queries_48.jl#L15`、`./src/main.R:12:3`，无需 `vscode://`。本地图片沿用系统默认应用，远端图片用「预览」打开，远端 SVG 先生成静态 PNG 预览。目录不由插件接管；找不到 VS Code 时，本地文件交回 Herdr 打开。

本地和直连 SSH 均以点击链接所在终端的当前工作目录为 VS Code 项目目录，再跳到指定行列。非直连机器则用 VS Code 打开本地副本，同样保留行列定位。

推荐 Pi 使用 `[报告](file:///绝对路径/报告.pdf)`，也可点击 Herdr 识别的路径，如 `./docs/报告.md:12`。相对路径以被点击终端的工作目录为准，裸文件名请加 `./`。

手动验收：在直连 SSH 的 Space 中，从远端 Pi ⌘ 点击 `./docs/报告.md:12:3`，确认 VS Code 打开项目并定位到第 12 行第 3 列。切到另一个 VS Code 窗口后，再从同一 Space ⌘ 点击另一个 `.md` 或 `.typ` 链接，确认回到原项目窗口且不新增窗口。

需要本地副本时通过 `hc` 分块下载，单文件上限 64 MiB，传输限时 25 秒。远端需有 `sh`、`dd` 和 `sha256sum` 或 `shasum`，无需安装 Pi 扩展。

缓存位于 `~/Library/Caches/herdr-gitui/`，按机器、路径和内容校验值隔离。**缓存副本的修改不会回传远端**，需要编辑时请另存。

## 远端 Pi 剪贴板

远端安装 `pi/herdr-task.ts` 后，Pi 通过 OSC 52 将复制的文本写入本机剪贴板。已有会话执行一次 `/reload`。Herdr 需允许 `clipboard_write`（默认开启）。

远端 Pi 按 **Ctrl+V** 优先贴图，无图才粘贴文本。图片进入待发送区，不自动发送。Herdr 在传输成功后显示抓图和传输总耗时（如 `saving used 0.23s`）。本地 Pi 和其他终端沿用原生粘贴。远端需启用含 `herdr-inbox.ts` 的 `pi-kongdd`，旧会话执行一次 `/reload`。

`pi-shot.sh` 与本机 `pi-kongdd` 共用 `PATH` 中的 `clipboard-image`（[system-utils.rs](https://github.com/kongdd/system-utils.rs)），无需在远端安装该命令。图片通过 SSH 传输（空闲复用 30 分钟），非直连使用 `hc put`。

## 远端 Friday 语音

右上角喇叭默认静音，点击后在本机播放远端 Pi 新合成的语音。再次点击会停止转播、丢弃排队音频，远端恢复原播放方式。本机 Pi 不受影响。

远端需安装支持 Herdr 的 [pi-friday](https://github.com/kongdd/pi-friday.ts) 和 `edge-tts-rust`，更新后执行 `/reload`、`/friday on`、`/friday test`。本机优先使用 `audio-player`，也可使用 Friday 自带的 `audio-play` 或 macOS 的 `afplay`。

打开时每 60 秒续订远端 Pi 终端，150 秒无续订自动失效。`gitui.audio` 标签仅含临时标识，MP3 通过 `hc exec` 拉取，无需转发端口或改写 `Friday.json`。

验证：`npm test`。


**整编接口**：主 Agent 在阶段结束或用户要求时决定整编，不设固定评分、人数或闲置阈值；Leader 按需留队或释放，`end` 归池。先调用 `subagent_members({action:'preview'})`，再提交 `{action:'archive'|'recall',previewId,memberIds}`；令牌一次性使用，执行时逐人复查并报告保留、归档、跳过和召回。军团面板及司令、成员菜单使用同一核对框；截断或计数不一致禁止确认，旧快照仅支持本地隐藏，不等同 SDK 归档。旧会话若缺少整编接口，须在新版 Pi 运行时中使用该功能。
