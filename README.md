# agy-recent-chats

[中文说明](#中文说明) | [English](#english)

---

## 中文说明

一款独立的 Antigravity 2.0 侧边栏增强插件：在保留原生按项目文件夹分组的前提下，额外增加一个类似 Codex 风格的**可折叠「最近（Recent）」跨项目时间倒序会话区块**，零第三方依赖，不修改 `app.asar`。

![Recent Chats Sidebar 演示截图](docs/preview.png)

### 核心特性
- **显示位置可自由切换**：
  - **底部模式（默认）**：直接接在原生项目与会话列表的最末尾，**完全不挤压原列表，共用单个滚动条**（与 Codex 体验一致）；
  - **顶部模式**：放在项目文件夹上方，默认占侧栏约 40% 高度（同时看到约 6 条最近 + 7 个项目，列表内可流畅滚动 10/50 条），支持拖动分隔线调高或折叠。
- **跨项目时间倒序聚合**：合并全部项目的未归档对话；默认隐藏定时任务会话（可在设置中按需开启）；子智能体更新自动汇总至主会话，不单独刷屏；自动过滤内部自动提交轨迹。
- **紧凑行样式 + 全套原生能力自动跟随**：
  - 默认展示 **10 条**，支持折叠/展开区块；点击「展开更多」一次展开至上限（默认 **50 条**）；
  - 保留紧凑单行布局与**所属项目小标签**，同步原生选中态与悬浮样式，点击无刷新路由跳转；
  - **分组标题、会话状态动效、悬浮信息卡片、右键会话菜单全部动态复用 Antigravity 官方原生组件**（无硬编码混淆名，随官方版本升级自动同步进行中动效、后台任务、等待审批工具图标、未读蓝点、原生悬浮卡、原地重命名/置顶/分支/拆分视图/归档/删除等全部能力），并具备无感降级兜底。
- **精简设置与 13 语言支持**：
  - **侧栏 `⚙` 快捷设置（4 项）**：区块显示位置、默认展示条数、展开更多上限、包含定时任务会话；
  - **右侧栏 Sidecar 完整设置（9 项）**：额外包含总开关、默认折叠、冷启动自动带参重启、自动检查新版本、13 种界面语言；
  - **固定默认开启**：所属项目小标签、原生悬浮信息卡片、包含已置顶会话与相对时间均默认开启，不再占用设置开关。
- **轻量更新提醒与内嵌更新说明摘要**：默认开启（可随时关闭），启动 **30 秒后**及每 **12 小时**只读检查一次 GitHub `releases/latest`（启动命中冷却期按剩余时间补查，也支持手动点「检查更新」）；发现新版本时，在侧栏 `最近 ∨` 标题栏（含纯 DOM 降级模式）显示 `↑ vX.Y.Z` 徽标，在设置页更新卡片内嵌前 600 字纯文本更新说明摘要（可滚动阅读，`textContent` 安全渲染，零额外请求），并提供「查看更新 / 忽略」按钮。

### 安装、分享与卸载
**环境要求**：Antigravity 2.0 · Node.js `>= 22.13`

- **方式一：直接下载** — 从 [GitHub Releases](https://github.com/Zer0liang/agy-recent-chats/releases/latest) 下载 `agy-recent-chats-v1.2.2.zip`，解压后运行对应安装脚本。
- **方式二：源码安装**
  ```bash
  git clone https://github.com/Zer0liang/agy-recent-chats.git && cd agy-recent-chats
  bash install.sh                                                     # macOS / Linux
  powershell -ExecutionPolicy Bypass -File install.ps1                # Windows
  ```
- **常用维护命令**
  ```bash
  agy plugin validate --strict ~/.gemini/config/plugins/agy-recent-chats  # 校验已安装清单
  npm run pack                                                            # 打包 dist/ zip
  bash uninstall.sh                                                       # 卸载（加 --purge-data 清配置）
  ```
- **启用与打开设置**
  1. 在左侧栏 **插件（Plugins）** 中启用 **Recent Chats Sidebar**（首次安装重启一次 Antigravity 生效，此后每次启动自动加载）。
  2. 悬停左侧栏 `最近 ∨` 点击 `⚙` 可切换 **4 项快捷设置**；如需 **9 项完整设置与更新卡片**，先回到**任意对话页面**，再从右侧辅助面板打开 **Recent Chats**。
  3. 若冷启动未带本地调试端口，插件内置防循环保护会自动带 `--remote-debugging-port=0` 重启一次（可在设置中关闭）。

### 运行时范围与安全透明声明
- **最小化、可关闭的外网范围**：日常核心运行仅连接本机 `127.0.0.1` 的 Antigravity 本地调试端口（`DevToolsActivePort`）与插件自身带随机 Token 鉴权的本地环回设置服务；可选的「自动检查新版本」开关（默认开启，可随时关闭）仅在启动 30 秒后及每 12 小时只读请求一次公开的 GitHub `releases/latest` 接口以提示新版本并提取摘要，**不上传任何数据、不携带凭据、不做自动下载或覆盖**。
- **数据隔离**：仅读写本插件私有目录 `~/.gemini/antigravity/plugin_data/agy-recent-chats/`，不修改 `app.asar` 或其他插件目录，不触碰 OAuth/系统钥匙串凭据。
- **安全渲染**：主路径通过 `React.createElement` / `ReactDOM.createRoot` 安全挂载原生组件，降级路径使用标准 DOM API 与 `textContent` 构建，不使用 `innerHTML` / `outerHTML` / `eval`。

---

## English

A standalone Antigravity 2.0 sidebar plugin that adds a collapsible, Codex-style **Recent** cross-project conversation section to the left sidebar—with configurable **bottom** (default) or **top** placement, zero external dependencies, and without modifying `app.asar`.

![Recent Chats Sidebar Preview](docs/preview.png)

### Features
- **Flexible placement**:
  - **Bottom mode (default)**: Mounted seamlessly at the end of the native scrollable list—zero squeezing of projects/conversations, single unified scrollbar (Codex style).
  - **Top mode**: Placed above project folders using ~40% of the sidebar height by default (~6 recent chats + ~7 project folders visible together), with drag-to-resize and collapse controls.
- **Cross-project chronological view**: Aggregates active conversations across all projects sorted by latest activity, hides scheduled automation runs by default (configurable), rolls subagent updates up to the root conversation, and excludes archived and internal auto-commit trajectories.
- **Compact single-line rows + auto-following native components**: Default 10 items with one-click expand up to 50, compact project badges, SPA click navigation, and **zero-hardcoded-symbol reuse of Antigravity’s native SectionHeader, live Status indicator, HoverCard, and right-click Conversation Menu**—so running/waiting/background/unread visuals, hover cards, Rename, Pin, Mark unread, Copy, Fork, Split view, Archive, Delete, and future official updates stay in sync automatically.
- **Streamlined settings & 13 languages**:
  - **Inline quick settings (4 items)**: sidebar placement, default limit, expanded limit, and include scheduled tasks;
  - **Sidecar settings panel (9 items)**: adds enable toggle, start collapsed, cold-start auto-relaunch, automatic update checks, and 13-language selector;
  - **Always-on defaults**: project badges, native hover cards, pinned items, and relative timestamps are locked to `true` to keep the UI uncluttered.
- **Lightweight update checker with inline release notes**: Enabled by default (toggleable), checks GitHub `releases/latest` **30s after startup** and every **12 hours** (rescheduling for remaining cooldown on startup skip, plus manual Check now). When a newer version is found, displays a compact `↑ vX.Y.Z` badge in both React `SectionHeader` and pure-DOM fallback, and shows a scrollable plaintext summary (up to 600 chars from `data.body`, safely rendered via `textContent`, zero extra requests) with View / Dismiss actions in the settings panel.

### Install, Share & Uninstall
**Requirements**: Antigravity 2.0 · Node.js `>= 22.13`

- **Download release**: grab `agy-recent-chats-v1.2.2.zip` from [GitHub Releases](https://github.com/Zer0liang/agy-recent-chats/releases/latest), extract, and run the installer below.
- **Install from source**:
  ```bash
  git clone https://github.com/Zer0liang/agy-recent-chats.git && cd agy-recent-chats
  bash install.sh                                                     # macOS / Linux
  powershell -ExecutionPolicy Bypass -File install.ps1                # Windows
  ```
- **Maintenance**:
  ```bash
  agy plugin validate --strict ~/.gemini/config/plugins/agy-recent-chats  # Verify install
  npm run pack                                                            # Build dist/ zip
  bash uninstall.sh                                                       # Uninstall (--purge-data removes config)
  ```
- **Enable & configure**:
  1. Enable **Recent Chats Sidebar** under **Plugins** (restart Antigravity once after first install).
  2. Hover `最近 / Recent` and click `⚙` for **4 quick settings**. For the **9-item panel and update card**, switch to **any conversation view** (not the plugin details page) and open **Recent Chats** in the right auxiliary pane.

### Runtime & Security Scope
- **Minimal, toggleable network scope**: Core runtime communicates only over `127.0.0.1` with Antigravity's local `DevToolsActivePort` and its own token-authenticated loopback API. An optional, toggleable update checker (default ON, can be disabled in settings) polls the public GitHub `releases/latest` endpoint 30s after startup and every 12 hours to show a release badge and inline plaintext summary—no telemetry, no credentials, and no automatic download/overwrite.
- **Strict isolation**: Writes only to `~/.gemini/antigravity/plugin_data/agy-recent-chats/`. Never touches `app.asar`, other plugins, or OS keyrings / OAuth tokens.
- **Safe DOM**: Primary rendering uses `React.createElement` / `ReactDOM.createRoot` to mount native components safely, with a standard `createElement` / `createElementNS` / `textContent` fallback (no `innerHTML`, `outerHTML`, or `eval`).
