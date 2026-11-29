---
id: flashcat-architecture
type: architecture-design
status: draft
title: flashCat 架构
parent: flashcat-product
tags: [macos, swift, packaging]
---

# flashCat 架构

一个 SwiftPM 工作区 + 一组构建脚本。应用本体只有两层：可测试的无界面引擎核心（`FlashCatKit`）和包着它的 macOS 壳（`FlashCat`）。表现层是壳里的七个 SwiftUI 页面，没有网页层。

## 拓扑

```mermaid
graph TD
  App["FlashCat（可执行壳）<br/>SwiftUI/AppKit + 状态 + 七个页面"]
  Kit["FlashCatKit（库）<br/>引擎核心，无 UI"]
  Control["ControlServer<br/>本机控制接口"]
  CLI["flashcat（命令行）<br/>FlashCatCLICore"]
  GW["Gateway<br/>双方言本地 API"]
  Packs["scripts/engines<br/>pack 构建与发布"]
  Contract["manifest.json 契约<br/>schemaVersion 1"]
  Engine["引擎 pack（外部）<br/>Splash / oMLX / MTPLX / MLX-Serve"]

  App --> Kit
  App --> Control
  Kit --> GW
  CLI --> Kit
  CLI --> Control
  App --> Contract
  Packs --> Contract
  Contract --> Engine
  App --> Engine
```

| 模块 | 职责 | spec |
| --- | --- | --- |
| `FlashCat` | macOS 壳：入口、装配根、编排层、媒体适配、菜单栏与七个原生页面 | [flashcat-app](native/Sources/FlashCat/SPEC.md) |
| `UI` | 七个 SwiftUI 页面与控制台壳 | [flashcat-ui](native/Sources/FlashCat/UI-SPEC.md) |
| `FlashCatCore` | 应用核心：对话 DTO/持久化、引擎运行时、模型目录与安装、`AppLog`、指标、`Ports/` 协议；`Plugins/` 与 `Workspaces/` 提供插件清单、侧栏快照、ToolboxStore、工作目录列表与 `workspaces.json` | — |
| `FlashCatKit` | 引擎身份/端口/能力、清单解码、状态解析、路由、包安装、启动阶段判定 | [flashcat-kit](native/Sources/FlashCatKit/SPEC.md) |
| `FlashCatKit/Gateway` | 只监听本机的双方言 HTTP 网关 | [flashcat-gateway](native/Sources/FlashCatKit/Gateway/SPEC.md) |
| `FlashCatCLICore` / `FlashCatCLI` | `flashcat` 命令：解析、输出、控制客户端、离线读取与引擎安装 | [flashcat-cli](native/Sources/FlashCatCLICore/SPEC.md) |
| `ControlServer` | 应用侧的本机控制接口（状态、启停、模型、下载、设置、日志） | [flashcat-app](native/Sources/FlashCat/SPEC.md) |
| `scripts/engines` | 把上游产物打成自包含运行时 pack，并生成发布索引 | [flashcat-engine-packs](scripts/engines/SPEC.md) |
| `manifest.json` 契约 | pack 与应用之间唯一的接口 | [flashcat-manifest-contract](scripts/engines/manifest-template.md) |

壳内的源码按层归位，不再平铺在 `Sources/FlashCat` 根目录：

| 目录 | 内容 | 依赖规则 |
| --- | --- | --- |
| `Sources/FlashCatCore/` | 无 UI 的应用核心（独立 target） | 只 import Foundation / CoreGraphics / Combine / OSLog / `FlashCatKit`；不引用 `AppState` |
| `App/` | 入口、菜单栏、状态栏、登录项、控制接口与网关适配、UI 状态 | 可以 import AppKit / SwiftUI |
| `Composition/` | `AppState` 装配根与接线 | 只做对象构造与转发 |
| `Orchestration/` | 对话 / 引擎 / 模型 / 下载 / Hub 编排与 App 侧端口协议；`Plugins/` 持有 WorkspaceCoordinator、ToolboxRuntime 与文件原语 | 通过 `Ports` 协议与 Core 交互 |
| `Media/` | 依赖 AppKit / AVFoundation 的图像视频客户端、画廊与缩略图 | 只由 App 层装配 |
| `UI/` | `DesignSystem/`、`Shell/`、`Components/`、`Features/<页面>/` | 只读 `AppState`，不取数、不写盘 |

`FlashCatCore/Ports/` 里的 `EngineHost` / `ChatHost` / `ModelHost` / `DownloadHost` 是编排层与外层的唯一接口：四个编排对象只持有弱引用协议，不认识 `AppState`。Core 用 `package` 访问级别向同一 package 内的 App 暴露 API，编译器会拦住越过 target 的引用；`scripts/check-architecture.sh` 再守住 import 框架、`AppState` 引用、`AppState` 行数预算、UI 直接 I/O 与 Core 直接 `NSLog`（日志统一走 `AppLog`）。

依赖边只有四条是真的：应用依赖 Core 与 Kit；Core 依赖 Kit；命令行依赖 Kit 与控制协议；Kit 依赖系统框架，从不反向引用应用符号。界面与状态在同一进程里，不再有跨语言桥；命令行与应用之间只有本机回环 HTTP。

## 不变量

代码已经在执行的规则，不是愿望。

1. **`FlashCatKit` 不许引 UI。** 它只 `import` `Foundation` / `Network` / `CryptoKit`。这决定它能在无窗口的测试进程里跑——`FlashCatKitTests` 有 318 个测试、`FlashCatCoreTests` 50 个（持久化、模型目录、迁移、设置与共享目录）、`FlashCatTests` 290 个（壳层纯函数、编排协议与「不得再出现快捷键」的源码守卫）、`FlashCatCLICoreTests` 98 个（命令行解析、SSE 解码与控制协议）。
2. **依赖单向。** `FlashCat` 与 `FlashCatCLICore` → `FlashCatKit`；CLI 不 import 应用目标，Kit 里出现任何应用侧符号都是破坏。
3. **默认端口各占一段，冲突时自动让路。** 默认端口由引擎 descriptor/manifest 声明：`splash 8000` / `omlx 8100` / `mtplx 8200` / `mlx-serve 8300`，优先范围是 `defaultPort...defaultPort+19`；分配器先跳过段内被占端口，整段都满时继续在回环端口里找空闲的一个，不把「换端口」推给用户。
4. **切换方式是能力，不是选项。** `omlx` 与 `mlx-serve` 是 `hot`，其余当前为 `restart`。应用只按 descriptor 声明的能力执行，不按引擎 id 猜测。
5. **未知枚举值降级而非失败。** 新版本 pack 带来的未知 `capability` 解成 `.chat`，未知 `modelArgument` 解成 `.name`——一个旧版应用不会因为清单多了个词就装不上。
6. **路径与控制协议只有一份。** 应用与 `flashcat` 都从 `FlashCatKit` 取 `FlashCatPaths`、`EngineInstallations` 和 `Control/*` 文档；CLI 不复制支持目录、模型目录或端口规则。控制接口与网关是两个服务器，都随应用启动、没有开关：网关负责推理，控制接口负责驱动应用。
7. **pack 不可移动。** 安装路径必须含版本号且装完不许挪（原生扩展带绝对 rpath）。`fix-pack-rpaths.sh` 在上游 wheel 把构建机路径烧进 `LC_RPATH` 时把它改写成 `@loader_path/...` 并重签名。
8. **只有用户自己的 pack 可删。** pack 有四个发现位置（环境变量覆盖、用户安装目录、应用 bundle、仓库 `vendor/engines`），但只有前两个属于用户；bundle 内的删了会破坏签名，checkout 里的是构建产物——两者都列出、只读。
9. **网关与控制接口只监听回环。** 见 [flashcat-gateway](native/Sources/FlashCatKit/Gateway/SPEC.md)。
10. **清单契约是唯一接口。** 应用除了 `manifest.json` 里的字段之外不解释 pack 里的任何文件。

## 决策

**表现层回到原生。** 1.3.0 曾把六页界面换成 `WKWebView` + HTML/CSS/JS，用一条 JSON 快照桥把 Swift 状态推给网页。代价是三套语言（Swift / JS / CSS）、一份必须与源码同步的打包产物、以及 snapshot 与流式增量两套文本管线。原生重写把这层删掉：页面直接订阅 `AppState`，动作直接调用方法，视觉统一在 `UI/DesignSystem/Design.swift` 的 token 与组件上。视觉方向是「仪器化」的 macOS 原生语言——纯色画布、描边分层、等宽读数——而不是网页玻璃拟态。详见 [flashcat-ui](native/Sources/FlashCat/UI-SPEC.md)。

**引擎运行时永不随应用打包。** 三个原因共同决定：pack 是 GB 级（oMLX 一个就 590 MB，全塞进来应用会从 15 MB 变成数 GB，签名与分发一起变复杂）；引擎有自己的上游发布节奏，做成 pack 才能让引擎页比对上游、单独更新而不发新版应用；引擎是上游项目的成果，重分发二进制存在许可与合规顾虑，所以仓库只发构建脚本、让用户机器自己装。

**引擎差异收敛在 descriptor + adapter 两层。** descriptor 描述显示、端口、能力、模型目录布局、控制端点和遥测源；通用 OpenAI 兼容引擎可以只靠一份 manifest 接入。splash 的本地装配、oMLX 的多模型热加载这类真实差异，放进各自的编译期 adapter。业务层不再为具体引擎增加散落分支。

**插件是目录里的声明式包，不是任意代码或 UI。** 启动时扫描两个位置：
`Contents/Resources/plugins`（随 App 分发）与 `~/Library/Application Support/flashCat/plugins`
（用户安装）。每个子目录只读一个 `plugin.json`：身份、能力、权限、侧栏展示参数与工具配方；
Host 侧实现 `SidebarProvider` 与 `ToolboxRuntime` 两类扩展点。扫描不执行任何插件代码，
单个包解析失败只产生一条 issue，其余插件照常加载。插件停用或目录被删除时，侧栏回退到
`ChatThreadSections` 的时间分组，对话不再注册该插件的工具；`ChatThread.workspaceID`、
`workspaces.json`、自定义工具与会话历史都仍归宿主，App 继续运行。安装 / 卸载就是增删目录，
不需要重新编译或改二进制；插件自己的可变状态放在 `plugin-data/`，与扫描目录分开。
MCP 桥仍不在本期范围。

**网关自己打点。** 引擎层没有 per-session 指标：splash 只报累计比值，oMLX 只给聚合吞吐，MTPLX 连排队数都并进在跑数。唯一知道「每个请求什么时候进来、首个 token 何时到、一共吐了多少字」的地方就是网关本身，所以会话级读数在网关侧统计。

## 发布形态

| 环节 | 脚本 | 契约 |
| --- | --- | --- |
| 编译并组装 `.app` | `scripts/build-native-app.sh` | `INSTALL=1` 装进 `/Applications`；`EMBED_PACKS` = `none`（默认，pack 由 pack-index 下载）/ `copy`（内嵌 `vendor/engines`）/ `link`（软链，仅供开发）；同时把 `flashcat` 放进 `Contents/Helpers` |
| 命令行入口 | `Contents/Helpers/flashcat` | `.pkg` postinstall 链接到 `/usr/local/bin/flashcat`；`flashcat cli install` 也可装到 `~/.local/bin` |
| 安装到 `/Applications` | `scripts/install-app.sh` | 只保留一份副本，旧的改名备份 |
| 分发件 | `scripts/make-installer.sh` | `dist/flashCat-<版本>.pkg` 与 `.dmg` |
| 启动即登录 | `Sources/FlashCat/LoginItem.swift` | LaunchAgent `com.zhuo.flashCat` |

**最低系统版本是 macOS 26.0。** 界面依赖的 Liquid Glass 来自 macOS 26；macOS 27 的 `.tabs` 分段控件只作增强，运行时不可用时回退到 `.segmented`，因此不抬高应用下限。MLX-Serve 原生引擎的 pack 按 26.4 构建，这是引擎级门槛，其他引擎在 26.0 上照常可用。三处必须一致：`scripts/build-native-app.sh` 的 `MIN_MACOS` 写进 `Info.plist` 的 `LSMinimumSystemVersion`（默认 `26.0`），`README.md` 的系统一栏，以及 `native/Package.swift` 的 `platforms: [.macOS("26.0")]`。三点同心才站得住：前两者是用户看得见的门槛，Package.swift 是编译器与 SwiftPM 认的槛；它若停在旧版本，产物里写的是 26.0 而构建系统仍以为能跑在旧系统上，两边说法不一。

## 已知限制

- **引擎生命周期仍有未覆盖分支。** 覆盖率门禁（`scripts/coverage.sh`）当前：FlashCatCore 60.6%、FlashCatKit 82.8%。`EngineController` 的进程/轮询/端口路径由 `EngineControllerPhaseTests` 用真进程覆盖，剩余分支需要真实 pack 与 HTTP；`ChatRunner` / `ModelOps` / `DownloadCenter` 已有假依赖用例，但还没有覆盖完整发送流。`AppState` 本身（状态机、页面的动作分发）没有单元测试，拆分它的原因之一就是让它可测，见 `CONTRIBUTING.md`。
- **界面没有自动化测试。** 七个页面与弹窗仍只能手工回归；`FlashCatTests` 覆盖的是壳层沉淀出来的纯函数，以及一条扫描源码、防止快捷键被加回来的守卫。真要自动化，需要补一个能在无头环境里驱动 SwiftUI 的宿主，这不在当前范围内。
