# flashCat desktop — Tauri 2 重构

这是 `refactor/tauri2` 分支上的新实现：**Tauri 2 + Rust + React + TypeScript + Tailwind CSS 4 + Vite**。
`native/` 里的 SwiftUI 版本保留为对照与回退，不参与这条分支的新构建。

## 为什么另起一层

SwiftUI 版本的界面、状态与引擎编排在同一进程里，性能与原生手感好，但代价是 16 万行
Swift、无法在 macOS 之外运行、页面回归只能手工做。这一版把所有可测试的逻辑收进 Rust，
界面变成可热更新的 React，外壳只负责窗口与 IPC：

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 外壳 | `src-tauri/` | 窗口、菜单、登录项、Tauri 命令、事件总线 |
| 核心 | `src-tauri/src/` | 路径、设置、pack、进程、模型、对话、网关、控制接口、插件 |
| 界面 | `src/` | 设计系统、侧栏、七个页面、主题 |
| 契约 | 根目录 `pack-index.json`、各 pack 的 `manifest.json` | 与 Swift 版完全共用 |

磁盘布局、`engines.json`、`chat-history.json`、`conversation.json`、`workspaces.json`、
`control.json` 都沿用原生版的格式：在同一个用户目录上切分支，已装引擎、权重与会话不用迁移。

## 运行

```bash
cd desktop
npm install
# 这台机器访问不到 crates.io，src-tauri/.cargo/config.toml 指向 rsproxy；
# 网络可用官方源时删掉该文件即可。
npm run tauri dev
```

构建安装包：

```bash
make desktop          # release .app
make desktop-dev      # 开发模式
make desktop-web      # 只构建前端（tsc + vite）
make desktop-test     # Rust 单元测试
```

产物：`desktop/src-tauri/target/release/bundle/macos/flashCat.app`。

窗口默认 1320×860，最小 1080×620；macOS 12.0 起可运行，界面按 macOS 26 的
原生标题栏与红绿灯位置调过。

## 目录

```
desktop/
  src/
    components/   Icon、按钮/卡片/抽屉、标题栏、侧栏、Markdown、模型选择、曲线
    pages/        对话、画廊、概览、模型、引擎、日志、设置、插件
    lib/          Tauri 桥、类型、格式化、主题色推导
    store.ts      zustand：快照、事件、流式增量、提示
  src-tauri/
    src/
      engine/     descriptor / manifest / store / runtime
      paths.rs    支持目录、日志目录、模型目录、pack 发现
      settings.rs 设置持久化 + 原生偏好迁移
      chat.rs     线程、SSE 解析、思考/工具增量、落盘
      gateway.rs  OpenAI + Anthropic 双方言网关
      control.rs  与 flashcat CLI 兼容的本机控制接口
      downloads.rs 直接下载与 Splash 安装器两种通道
      models.rs   盘上权重、resolved 装配、推荐目录
      logs.rs     内存环形缓冲 + 日志文件
      metrics.rs  按请求打点、60 秒曲线、日用量
      plugins.rs  plugin.json 扫描、启停、移除/恢复
      workspaces.rs 工作目录围栏
  .cargo/config.toml  rsproxy 镜像（可删）
```

## 与原生版的行为对照

| 能力 | 状态 |
| --- | --- |
| 四个引擎的发现、pack 版本选择、启停、端口分配、健康检查 | 已接 |
| 单引擎互斥（启动新引擎先停旧引擎） | 已接 |
| 热切换 / 重启切换（按 manifest 的 `modelSwitch`） | 已接 |
| 模型扫描（flat / nested / Splash `.resolved` 装配） | 已接 |
| 推荐目录（Splash `suggested-models.tsv`、MTPLX `model_catalog.py`） | 已接 |
| 直接下载（HF siblings、Range 续传、暂停/继续/取消） | 已接 |
| Splash 专用安装（调用 pack 自己的 `install/models.py prepare`） | 已接 |
| 流式对话、思考块、工具调用回放、历史/线程/标题/置顶 | 已接 |
| OpenAI `/v1/chat/completions` 透传与流式 | 已接 |
| Anthropic `/v1/messages`、流式事件、tool_use、count_tokens | 已接 |
| 网关按 `model` 选引擎并在必要时拉起 | 已接 |
| 控制接口 `/v1/status`、引擎动作、模型、配置、日志、下载 | 已接（共享下载未接） |
| 日志分源、分级、搜索、暂停、清空 | 已接 |
| 插件目录扫描、启停、移除/恢复、工具清单 | 已接 |
| 设置：外观、主题色、端口、对话参数、HF 端点/令牌、登录项 | 已接 |
| 主题色预设（图标橙/杏桃/玫瑰/青瓷/靛蓝/紫罗兰/自定义） | 已接，首次启动读原生偏好 |
| 引擎 pack 的应用内下载/安装 | 未接：按钮说明目录与 CLI 安装方式 |
| 模型广场搜索、排序、翻页 | 未接：目前是「仓库 id + 量化」直接下载 |
| Agent 工具执行与审批 | 未接：原生 `tool_calls` 已解析并展示，但不执行 |
| 图像/视频生成、画廊导出 | 未接：画廊会列出历史消息里已有的生成结果 |
| 菜单栏面板、DFlash2 draft 绑定 UI、上游版本检查 | 未接 |
| 控制接口的共享模型目录 | 未接 |

已知边界的取舍：先保证「装好的引擎与模型能直接跑、对话与两种网关方言可用、界面与原版
同构」，再逐项补生成类与安装类能力。未接能力在界面上不伪装成可用。

## 安全与回环

- 网关与控制接口都只监听 `127.0.0.1`；控制令牌随机生成，`control.json` 以 `0600` 写入。
- 控制接口兼容原生版的 `Authorization: Bearer <token>` 握手。
- 引擎进程以独立进程组启动；停止时先发 SIGTERM，超时再 SIGKILL，并在记录端口上
  清理 launcher 交接后残留的监听进程（Splash 的 server 会换 pid）。
- 删除模型、停止/重启引擎、切换模型都先确认；删除入口明确标注不可恢复。
- 工作目录工具只接受围栏内路径；这一版尚未开放工具执行。

## 验证记录

本分支完成时实际跑过：

```bash
cd desktop && npm run build          # tsc --noEmit + vite build
cd desktop/src-tauri && cargo test   # 9 passed
cd desktop && npm run tauri build -- --debug --bundles app
```

并用隔离的 `FLASHCAT_SUPPORT_DIR` 启动 `.app`，逐页截图与原生 flashCat 并排对照
（对话、画廊、概览、模型、引擎、日志、设置）。网关用一个本地假引擎验证过：

- `GET /v1/models` 的 OpenAI 与 Anthropic 两种形状；
- `POST /v1/chat/completions` 非流式与 SSE 流式；
- `POST /v1/messages` 非流式与 Anthropic SSE 事件序列；
- `POST /v1/messages/count_tokens`；
- 控制接口的 status / engines / reload。

## 与主线的切换

主线仍以 `native/` 的 SwiftUI 版发布。要切到这一版，需要补齐上面的未接项、
把 `make app` 的默认目标改到 `desktop/`，并重新做签名/公证与 `flashcat` 命令行打包。
在那之前，两套实现共用同一个支持目录，但不要同时向同一个引擎端口发请求。
