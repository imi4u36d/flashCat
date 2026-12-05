# 架构

flashCat 是一个 Tauri 2 应用：Rust 负责全部系统能力，React 只负责界面。两层通过
Tauri 命令与事件通信，没有本地 HTTP 回环以外的进程间协议。

## 层次

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 界面 | `src/` | 设计系统、侧栏、九个页面、右侧浏览器侧栏、主题与本地交互状态 |
| 外壳 | `src-tauri/src/lib.rs`、`main.rs` | 窗口、菜单栏、登录项、命令注册、事件总线 |
| 状态 | `src-tauri/src/state.rs` | 进程内共享状态与快照 |
| 核心 | `src-tauri/src/*.rs`、`engine/` | 引擎、pack、模型、对话、网关、控制接口、插件、技能 |
| 契约 | `pack-index.json`、`plugins/*/plugin.json`、`runtime/flashcat_serve.py` | 与引擎 pack 共用的声明式清单 |

依赖方向是单向的：界面 → Tauri 命令 → 核心模块。核心模块不依赖界面，可以在
`cargo test` 里无窗口运行。

## 目录

```
src/
  components/   Icon、按钮/卡片/抽屉、标题栏、侧栏、浏览器侧栏、Markdown、模型选择、曲线
  pages/        对话、画廊、概览、模型、引擎、日志、插件、技能、设置
  lib/          Tauri 桥、类型、格式化、主题色推导
  store.ts      zustand：快照、事件、流式增量与提示
src-tauri/
  src/
    engine/     descriptor / manifest / store / runtime
    paths.rs    支持目录、日志目录、模型目录、pack 发现
    settings.rs 设置持久化与兼容旧版的偏好迁移
    chat.rs     线程、SSE 解析、思考/工具增量、落盘
    browser.rs  内置浏览器子 webview、页面代理脚本与 browser.* 工具
    gateway.rs  OpenAI + Anthropic 双方言网关
    control.rs  本机控制接口
    downloads.rs 直接下载、共享下载与 Splash 安装器三种通道
    models.rs   盘上权重、resolved 装配、DFlash2 草稿选项
    sharing.rs  共享权重、授权表与引擎软链
    packs.rs    pack 索引、校验、安装、更新与卸载
    plugins.rs  插件扫描、启停、移除/恢复
    skills.rs   SKILL.md 技能扫描、启停与 skill.read 工具
    toolbox.rs  工具定义、种子合并、编辑持久化与校验
    workspaces.rs 工作目录围栏
  swift/        AVFoundation 视频封装 sidecar
plugins/        随应用编译进二进制的第一方插件
runtime/        Splash pack 的启动包装脚本
scripts/        pack 构建、版本与安装脚本
```

## 数据流

1. 启动时 `AppState` 读取支持目录、设置、引擎安装记录与模型目录，注册 Tauri
   命令，安装菜单栏，启动网关与控制接口。
2. 界面通过 `invoke` 读取快照、触发动作；核心在不断变化的状态上发 Tauri 事件，
   前端 store 只更新对应字段（字段级订阅，避免整页重渲染）。
3. 对话请求走本机网关：网关按请求里的模型名选择或拉起引擎，把 SSE 增量转发给
   前端；思考、工具调用与用量在同一流里解析。
4. 引擎是独立进程组。停止时先 SIGTERM，超时再 SIGKILL，并清理 launcher 换 pid
   后残留的监听进程。
5. 内置浏览器是右侧浏览器侧栏里的第二个 WKWebView（Tauri child webview），由
   `BrowserDock` 把 DOM 占位框换算成逻辑坐标后定位。页面代理脚本给可交互元素打
   `ref`，模型通过 `browser.*` 读取和操作；写操作复用工具审批队列，读操作直接执行。
6. 生图是跨引擎的能力：`generate_images` 对任何对话模型开放，调用时在
   `mlx-serve#image` 辅助槽位按需启动独立的 mlx-serve 进程，使用自己的端口与
   前缀缓存。该进程常驻，前台文本引擎换模型或换引擎时不会被停掉。

## 磁盘布局

| 内容 | 位置 |
| --- | --- |
| 设置、对话、工作目录、授权表 | `~/Library/Application Support/flashCat` |
| 引擎运行时 | `.../flashCat/engines/<engine>/<version>` |
| 模型权重 | `.../flashCat/models/<engine>` |
| 公共模型目录 | `.../flashCat/shared-models` |
| 引擎 pack 归档（应用内安装的本地源） | `.../flashCat/packs` |
| 插件与技能 | `.../flashCat/plugins`、`.../flashCat/skills` |
| 控制凭据 | `.../flashCat/control.json`（0600） |
| 日志 | `~/Library/Logs/flashCat` |

引擎页的应用内安装读 GitHub `packs` release 的在线索引（可叠加 flashxlab.com 镜像，
按版本合并），归档跟着索引里的 http(s) 地址走。支持目录的 `packs` 是离线与自测用的
本地源：索引里相对地址的归档必须在那里；归档不在仓库里，清理构建产物时不要删除这个目录。

引擎 pack 的磁盘格式、`engines.json`、`chat-history.json`、`workspaces.json`、
`model-shares.json`、`control.json` 都是稳定契约；升级应用不能要求用户迁移这些文件。

## 安全边界

- 网关与控制接口只监听 `127.0.0.1`；控制令牌每次启动重新生成，`control.json`
  以 `0600` 写入。
- 引擎、模型与下载的 pack 都视为不可信数据：pack 解包前校验 sha256，模型文件
  只交给引擎解析，日志内容不会被当作命令执行。
- 文件工具只接受工作目录围栏内的路径；写入与删除必须经界面审批。审批按会话的权限模式
  放行（`src-tauri/src/permissions.rs`）：默认模式逐次确认，自主模式只对删除确认，完全权限
  模式全部放行；围栏与只读工具不随模式变化。
- 前端按 Tauri 的 asset 协议读取本地图片，作用域限定在 flashCat 支持目录与临时
  目录；远程模型卡等文本经 Markdown 渲染，不执行内联 HTML。
- 浏览器侧栏只加载 http(s) 远程页面，使用独立子 webview，不注入 Tauri IPC，因此
  远程页面拿不到任何应用命令；应用事件只发给主 webview（`emit_to`），聊天内容不会
  被广播进正在浏览的网页。点击、输入、按键与脚本执行复用 `tool://approval` 审批；
  站点信任表存在设置里，控制接口 `/v1/browser/tool` 使用同一套审批。会话处于自主或
  完全权限模式时，这些写操作不再进入审批队列。

## 构建与验证

```bash
npm run build                 # tsc --noEmit + vite build
cargo test --manifest-path src-tauri/Cargo.toml
make app                      # release .app
make install                  # 安装到 /Applications（ad-hoc 签名）
```

`VERSION` 是版本唯一来源；`scripts/check-version.sh` 校验 `package.json`、
`Cargo.toml`、`tauri.conf.json` 与它一致，CI 在打 tag 时还会比对 tag。
