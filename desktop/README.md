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
`model-shares.json`、`control.json` 都沿用原生版的格式：在同一个用户目录上切分支，已装引擎、
权重、共享授权与会话不用迁移。

## 运行

```bash
cd desktop
npm install
# 这台机器访问不到 crates.io，src-tauri/.cargo/config.toml 指向 rsproxy；
# 网络可用官方源时删掉该文件即可。
npm run tauri dev
```

构建时 `build.rs` 会用 `swiftc` 编译一个很小的 AVFoundation 视频封装 sidecar
（`binaries/video-mux-<target>`，随 app 放进 `Contents/MacOS/video-mux`），
所以运行时不依赖 ffmpeg；只需要 Xcode Command Line Tools 的 Swift 编译器。
环境里已有 `FLASHCAT_VIDEO_MUX` 可覆盖 sidecar 路径，缺失时才会退回 ffmpeg。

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
      downloads.rs 直接下载、共享下载与 Splash 安装器三种通道
      models.rs   盘上权重、resolved 装配、DFlash2 草稿选项
      sharing.rs  共享权重、model-shares.json 授权表与引擎软链
      upstream.rs GitHub 上游 release 比对、预发布过滤与缓存
      toolbox.rs 工具定义、插件种子合并、编辑持久化与校验
      logs.rs     内存环形缓冲 + 日志文件
      metrics.rs  按请求打点、60 秒曲线、日用量
      plugins.rs  plugin.json 扫描、启停、移除/恢复
      skills.rs   SKILL.md 技能扫描、启停、导入/新建与 skill.read 工具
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
| 共享模型目录（`shared-models`、`model-shares.json` 授权表、flat/nested 软链） | 已接；Splash 用 `--target` 直读 |
| DFlash2 草稿头绑定（按模型自动/关闭/指定，写入 `draftAssignments`） | 已接；Splash 启动传 `--draft`，关闭时不传；装配选择关闭/替换时改用 `target` 重新准备 |
| Splash 专用安装（调用 pack 自己的 `install/models.py prepare`） | 已接 |
| 流式对话、思考块、工具调用回放、历史/线程/标题/置顶 | 已接 |
| OpenAI `/v1/chat/completions` 透传与流式 | 已接 |
| Anthropic `/v1/messages`、流式事件、tool_use、count_tokens | 已接 |
| 网关按 `model` 选引擎并在必要时拉起 | 已接 |
| 控制接口 `/v1/status`、引擎动作、模型、配置、日志、下载 | 已接；`mode:"shared"`、`engines` 与 `source` 已支持 |
| 日志分源、分级、搜索、暂停、清空 | 已接 |
| 插件目录扫描、启停、移除/恢复 | 已接 |
| 技能（`SKILL.md`） | 已接：扫描用户、项目与 Claude 兼容目录；目录里只给模型看 name + description，需要时用 `skill.read` 读全文或参考文件；消息以 `/技能 id` 开头时把正文注入该轮 |
| 工具箱定义与 `tool.*` 元数据编辑 | 已接：插件清单作为种子，`plugin-data/toolbox/tools.json` 持久化；可改名称/描述/参数/启停、删除/恢复内置；`tool.create/update/delete/test/list/get` 在对话里可用并走审批 |
| 设置：外观、主题色、端口、对话参数、HF 端点/令牌、登录项 | 已接 |
| 主题色预设（图标橙/杏桃/玫瑰/青瓷/靛蓝/紫罗兰/自定义） | 已接，首次启动读原生偏好 |
| 引擎 pack 的应用内安装 / 更新 / 卸载 | 已接：内嵌 pack-index、SHA-256、tar.gz 解包、引擎页安装面板 |
| GitHub 上游 release 比对 | 已接：Atom 优先、REST `/tags` 兜底、6 小时缓存；引擎卡与 pack 面板显示上游版本，检查更新不再只看内嵌索引 |
| 模型广场搜索、仓库详情、文件清单、GGUF 量化选择 | 已接：Hugging Face / HF-Mirror / ModelScope；受限 HF 仓库需要令牌 |
| ModelScope 下载链路 | 已接：搜索与详情走 ModelScope OpenAPI，下载器直接按文件清单 + resolve 地址 Range 续传；支持单引擎与共享目录，Splash 单引擎安装器仍只走 HF/HF-Mirror |
| Agent 工具执行与审批 | 已接：fs.list/read/search/write/mkdir/copy/move/delete；写入与删除弹窗审批；原生与文本工具方言 |
| 图像生成 | 已接：引擎暴露 `/v1/images/generations` 时可直接出图，结果落盘并可进入画廊 |
| 视频生成 | 已接：`/v1/video/generations` 的 SSE 进度、rgb8 帧 + PCM 音轨封装成 MP4；聊天内播放、画廊视频页、直接 MP4 透传 |
| 菜单栏 | 已接基础托盘菜单：显示窗口、启停默认引擎、复制网关地址、退出 |
| 共享模型的删除、下载中心状态、重复下载拦截 | 已接 |

能力表里的已知项都已接；pack 安装、三家模型来源、Agent 工具箱、图像与视频链路
都有实际运行记录。界面不会把没有后端支持的入口伪装成可用。

## 技能

技能是一个带 `SKILL.md` 的目录，格式与 Claude / ZCode 的 Agent Skills 一致：

```markdown
---
name: code-review
description: 审查 diff，列出问题与修改建议
---

# Code Review
步骤与判断标准写在这里。
```

发现位置（同名时项目技能覆盖全局技能）：

| 位置 | 作用域 |
| --- | --- |
| `~/Library/Application Support/flashCat/skills` | 用户技能；插件页「技能」里可新建、导入、移除 |
| `<工作目录>/.flashcat/skills` | 项目技能，只在该工作目录的对话里生效 |
| `<工作目录>/.claude/skills` | 兼容已有 Claude 项目技能 |
| `~/.claude/skills` | 兼容已有 Claude 用户技能（只读） |
| `$FLASHCAT_SKILLS_DIR` | 开发时覆盖/追加用户技能目录（只读） |

扫描只读文件，不执行技能里的脚本。对话系统提示里只放启用技能的 id 与一句描述；
模型需要正文时调用 `skill.read`（也可以用 `path` 读取技能目录内的参考文件，包括
`.skills/` 下由 meta 技能指向共享库的子技能；子技能也可以直接按名字读取）。
在输入框输入 `/` 会列出可用技能，选中后发送即可强制加载该技能。

## 安全与回环

- 网关与控制接口都只监听 `127.0.0.1`；控制令牌随机生成，`control.json` 以 `0600` 写入。
- 控制接口兼容原生版的 `Authorization: Bearer <token>` 握手。
- 引擎进程以独立进程组启动；停止时先发 SIGTERM，超时再 SIGKILL，并在记录端口上
  清理 launcher 交接后残留的监听进程（Splash 的 server 会换 pid）。
- 删除模型、停止/重启引擎、切换模型都先确认；删除入口明确标注不可恢复。
- 工作目录工具只接受围栏内路径，写入与删除必须审批。
- 共享目录只清理指向 `shared-models` 的软链；用户自己放进去的权重或外部软链不会被覆盖或删除。
- 工具箱只接受声明式配方（fs.*、filter.extensions、template）；`tool.create/update/delete`
  需要审批，删除按高风险按钮处理；配方步骤不能包含 `tool.*`，避免工具递归自造。

## 验证记录

本分支完成时实际跑过：

```bash
cd desktop && npm run build          # tsc --noEmit + vite build
cd desktop/src-tauri && cargo test   # 57 passed
cd desktop && npm run tauri build -- --debug --bundles app
```

并用隔离的 `FLASHCAT_SUPPORT_DIR` 启动 `.app`，逐页截图与原生 flashCat 并排对照
（对话、画廊、概览、模型、引擎、日志、设置、折叠侧栏、深色概览、图像结果）。
运行时 pack 完整安装/校验/卸载、模型广场搜索与仓库文件枚举、Agent 工具执行与审批、
图像与视频生成都用本地假引擎实际跑过：

- pack：`mlx-serve 26.11.3` 从 `dist/packs` 安装 → manifest 校验 → 卸载；
- 模型广场：HF-Mirror 搜索 GGUF、读取 `unsloth/Inkling-2-Mini-GGUF` 的 13 个量化；
- ModelScope：本地假服务验证搜索、仓库详情与 4 文件清单；控制接口用 `source:"modelScope"`
  下载 `acme/ms-demo:Q4_K_M` 到 oMLX 的 `acme--ms-demo`，以及共享下载到
  `shared-models/acme--ms-shared` 并给 MLX-Serve 建链；Splash 单引擎请求返回 400 并提示改用共享；
- Agent：`fs.list` 自动执行、`fs.write` 弹审批、拒绝后文件未改；
- 图像：图像引擎返回 b64 后落盘，聊天与画廊都能渲染；
- 视频：假引擎返回 5 帧 64×64 rgb8 + SSE progress，内置 AVFoundation sidecar 封装成 H.264 MP4（ffprobe: h264/64×64/5 帧），聊天内 `<video>` 与画廊视频页都能播放；
- 共享模型：控制接口 `mode:"shared"` 下载到 `shared-models/acme--share-demo`，授权 `omlx` /
  `mlx-serve` / `splash`；flat 与 nested 软链、`model-shares.json`、`/v1/models` 的
  `source:"shared"` 都核对过，重复下载返回 409，删除后软链与授权一起收回；
- Splash 共享路径：用本地 pack 启动，日志确认 `profile=local`、`--model acme/share-demo`
  和 `--target <shared-models>/acme--share-demo/model-Q4_K_M.gguf`，没有重新下载；
- DFlash2 绑定：共享模型自动时传模型自带 `--draft`，关闭时不传，指定草稿头时传
  `acme--DFlash2-alt`；装配自动仍走 `--assembly`，关闭/替换时改用装配的 `target`
  重新准备并分别不传/传入 `--draft`；模型页的草稿头列表会隐藏独立的 DFlash2 权重行；
- 工具箱：隔离支持目录启动后生成 `plugin-data/toolbox/tools.json`，包含 14 个种子
  （8 个 fs.* + 6 个 tool.*）；单测覆盖编辑后重载、删除内置跨重启不回填、恢复内置、
  插件版本升级重放定义但保留启停、卸载插件隐藏内置但保留自定义；
- 上游版本：用本地假 GitHub 服务跑 `/v1/engines/upstream?force=true`：Atom 稳定版
  `v1.7.5` 胜过更新的 `rc`，REST 的 `0.8.0rc1` 被识别为预发布，当前版本判为
  `current`，500 时回落 `/tags` 失败并保留错误；第二次不带 force 只重新请求失败项；
- 控制接口的 `/v1/chat`、`/v1/tools/approvals` 也已用于上述自动化。

网关用一个本地假引擎验证过：

- `GET /v1/models` 的 OpenAI 与 Anthropic 两种形状；
- `POST /v1/chat/completions` 非流式与 SSE 流式；
- `POST /v1/messages` 非流式与 Anthropic SSE 事件序列；
- `POST /v1/messages/count_tokens`；
- 控制接口的 status / engines / reload。

## 与主线的切换

主线仍以 `native/` 的 SwiftUI 版发布。要切到这一版，需要把 `make app` 的默认目标
改到 `desktop/`，并重新做签名/公证与 `flashcat` 命令行打包。
在那之前，两套实现共用同一个支持目录，但不要同时向同一个引擎端口发请求。
