<img src="src-tauri/icons/128x128.png" width="88" align="right" alt="flashCat" />

# flashCat

**Mac 上的本地大模型控制台。** 在一个窗口里安装推理引擎、下载和管理模型、对话、生成图片与视频，并把整台机器变成一个任何 AI 客户端都能接入的本机接口。

**优雅 · 流畅 · 高能**

简体中文 | [English](README.en.md)

[![Release](https://img.shields.io/github/v/release/imi4u36d/flashCat?display_name=tag&style=flat-square)](https://github.com/imi4u36d/flashCat/releases/latest)
[![macOS 12+](https://img.shields.io/badge/macOS-12.0%2B-black?style=flat-square)](https://github.com/imi4u36d/flashCat/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

![flashCat 概览](https://flashxlab.com/assets/overview.webp)

## 能力

### 引擎

- **四个引擎，一套操作。** Splash、oMLX、MTPLX、MLX-Serve 平级共存，各有运行时、模型目录与日志。端口自动分配，冲突时顺延；按引擎能力热切换模型或重启切换。
- **应用内安装与更新。** 引擎 pack 走在线索引（GitHub `packs` release；可选 flashxlab.com 镜像，按版本合并），下载后校验 sha256 再解包；引擎页可安装、切换版本、查看日志与卸载。运行时更新只动 `packs` release，不触发应用发版。
- **上游版本对照。** 直接比对 GitHub 上游 release，预发布会被识别；pack 归档与上游新版本分开显示。

### 模型

- **模型广场。** 从 Hugging Face、HF-Mirror 或 ModelScope 搜索仓库、查看文件清单；GGUF 可按量化选择。
- **下载中心。** 支持暂停、继续、取消与断点续传，任务状态集中展示。
- **权重共享。** 一份权重放进 `shared-models`，授权给多个引擎；Splash 用 `--target` 直接读取，其他引擎走软链。
- **推荐档位与草稿头。** 已安装引擎自带推荐目录；DFlash2 草稿头可按模型选择自动、关闭或指定，并写入启动参数。
- **模型管理。** 按引擎查看本机权重、隐藏不需要的模型、删除权重或共享副本；删除前明确不可恢复。

### 对话

- **流式对话。** 思考块与可调思考档位、Markdown、代码块、工具调用过程折叠，随时停止生成。
- **图片输入。** 添加图片或用 ⌘V 直接粘贴截图，随消息一起发送。
- **视频生成模式。** 输入框一键切到视频模式，生成进度在对话里更新，结果可直接播放。
- **工作目录。** 侧栏以「项目」组织工作目录，没有目录的会话归入应用托管的普通对话；不扫描子目录。
- **技能。** 识别 `SKILL.md`，支持全局、项目与 Claude 兼容目录；输入 `/` 选择技能，正文按需通过 `skill.read` 加载。
- **工具与审批。** 文件与工具箱工具在对话中执行；写入、删除先展示计划并等待确认，路径限制在工作目录围栏内。权限模式按会话选择：默认逐次确认，自主模式只在删除前确认，完全权限不再询问。
- **会话管理。** 搜索、置顶、重命名、移动到项目；流式输出不会抢走你的滚动位置。

### 内置浏览器

- **右侧浏览器侧栏。** ⌘8 或顶栏地球按钮展开，可拖拽调宽、可收起；里面是一个原生 WKWebView，不是 iframe，绝大多数网站都能正常打开、登录与播放，Cookie 与登录状态随应用保留。对话留在左边，页面在右边同时可见。
- **AI 自己上网。** 对话里的模型可以使用 `browser.open / read / click / type / press / scroll / history / wait / eval`：每一步都会拿回带 `ref` 的页面摘要，点击和输入会在页面上高亮；AI 操作时侧栏会自动展开，你能一边聊天一边看它做什么。
- **看得见、管得住。** 点击、输入、按键和脚本执行默认逐次审批，首次确认后本对话对该站点放行一小时；「信任此站点」可永久放行。导航、读取和滚动只读，不打扰你。会话切到自主或完全权限模式后，这些操作不再逐次审批。
- **控制接口。** 本机其它 AI 客户端也能通过 `POST /v1/browser/tool` 驱动同一浏览器，审批仍走 `/v1/tools/approve`。

### 生成与画廊

- **图片与视频作品。** 装好 mlx-serve 图像模型后，任何对话模型都能调用画图能力；图像引擎按需启动并常驻，不会打断正在服务的文本模型。作品自动进入画廊，按图片 / 视频分栏浏览、前后切换、在 Finder 中打开。
- **媒体本地留存。** 生成结果落在支持目录，界面通过 asset 协议直接读盘，不经过 IPC 搬运大文件。

### 运行数据与日志

- **概览。** 累计用量、平均解码、活跃会话、上下文占用、模型用量排行、最近请求、运行状态、活跃日历与本机接口片段；首字、预填充、KV 缓存命中、请求队列与草稿接受率逐项展示。
- **实时读数。** 生成时标题栏显示实时解码速度；无法测量的指标明确标 `—`。
- **日志。** 按来源与级别筛选、搜索、暂停跟随、清空；引擎 stdout 实时进入日志页。

### 插件与技能

- **声明式插件。** 一个带 `plugin.json` 的目录即可安装；支持启停、移除到可恢复区、恢复与详情查看。随应用内置工具箱、工作目录与联网搜索插件。
- **工具箱。** `fs.*`、`web.*` 与 `tool.*` 配方可编辑、启停、删除与恢复，写盘前审批；参数与步骤全部来自声明式清单。
- **联网搜索。** 内置 Bing CN 搜索与网页正文读取，无需 API key；只读、无需工作目录，读取网页时拒绝本机与内网地址。
- **技能目录。** 新建、导入、启停、移除与恢复；项目技能优先于同名全局技能。

### 操作体验

- **命令面板 ⌘K。** 跳转页面、新建对话、打开模型广场、显示 / 隐藏边栏、突破刘海全屏、复制网关地址、启停引擎、切换外观与本机模型。
- **快捷键。** `⌘1`–`⌘7` 切页、`⌘8` 浏览器侧栏、`⌘N` 新对话、`⌘,` 设置、`⌃⌘S` 收侧栏、`⌃⌥⌘F` 突破刘海全屏。
- **无边框标题栏。** 标题栏与页面同色，侧栏可折叠，页名与控件随窗口平滑移动。
- **菜单栏。** 显示主窗口、启停默认引擎、复制网关地址、退出。红色红绿灯只把主窗口收进托盘，引擎与网关继续运行；⌘Q 或菜单「退出」才真正退出并停引擎。
- **外观。** 跟随系统 / 日间 / 夜间三档；六种主题色加系统取色器。
- **设置。** 登录项、网关端口、模型来源与访问令牌、对话默认参数与系统提示、恢复默认设置。

## 系统要求

| | |
| --- | --- |
| 芯片 | Apple Silicon（M 系列） |
| 系统 | macOS 12.0 或更高 |
| 磁盘 | 应用约 28 MB；每个引擎运行时约 50–600 MB；模型按档位 2–250 GB |

## 安装

从 [Releases](https://github.com/imi4u36d/flashCat/releases/latest) 下载最新的 `.dmg`，打开后把 flashCat 拖进「应用程序」。

应用使用 ad-hoc 签名，未经过 Apple 公证。首次打开若被 Gatekeeper 拦截，在 Finder 中右键 flashCat →「打开」，或到「系统设置 → 隐私与安全性」点「仍要打开」。

## 快速开始

1. 在「引擎」页选择一个引擎，下载并安装运行时。
2. 在「模型」页下载推荐权重，或在「模型广场」搜索任意 Hugging Face / ModelScope 仓库。
3. 回到「概览」启动引擎，进入「对话」验证；其他客户端接 `http://127.0.0.1:9000/v1`。

引擎运行时按需下载，不随应用打包。已安装引擎可随时更新、查看日志或卸载；删除应用不会删除引擎、模型或会话。

## 本机接口

应用启动后接口自动可用。OpenAI 与 Claude 两种格式共用同一个端口，API Key 不校验，填任意字符串即可。

| | |
| --- | --- |
| 地址 | `http://127.0.0.1:9000/v1`（端口可在设置中修改） |
| OpenAI | `POST /v1/chat/completions`（流式） |
| Claude | `POST /v1/messages`、`POST /v1/messages/count_tokens`（流式） |
| 模型列表 | `GET /v1/models` |

```bash
curl http://127.0.0.1:9000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "你的模型名",
    "messages": [{"role": "user", "content": "你好"}],
    "stream": true
  }'
```

Claude SDK 把 Base URL 填 `http://127.0.0.1:9000` 即可。模型名取自 `/v1/models`；网关会确保对应权重已加载，必要时自动拉起引擎。接口只监听本机回环地址，不对外暴露。

## 数据与日志

| 内容 | 位置 |
| --- | --- |
| 设置、对话、工作目录、授权表 | `~/Library/Application Support/flashCat` |
| 引擎运行时 | `.../flashCat/engines/<引擎>/<版本>` |
| 模型权重 | `.../flashCat/models/<引擎>` |
| 公共模型目录 | `.../flashCat/shared-models` |
| 引擎 pack 归档 | `.../flashCat/packs` |
| 插件与技能 | `.../flashCat/plugins`、`.../flashCat/skills` |
| 控制接口凭据 | `.../flashCat/control.json`（权限 0600） |
| 日志 | `~/Library/Logs/flashCat` |

推荐档位来自已安装引擎自带的目录；Splash 与 MTPLX 提供推荐，oMLX 与 MLX-Serve 不提供。自己从模型广场下载的权重标记为「个人下载」。

## 常见问题

**引擎起不来或一直转圈？** 查看「日志」页最后几行，通常是模型超出内存或文件不完整。换更小的量化，或在「引擎」页重新安装运行时。

**模型页看不到某个引擎的模型？** 顶部可切换引擎；推荐档位依赖引擎 pack，未安装的引擎没有目录可读。

**端口被占用？** 引擎端口会自动顺延；网关端口可在设置里修改。修改后应用会重启网关。

**想让其他机器访问？** 应用只监听 `127.0.0.1`。需要对外提供时请自行加反向代理，不要把端口直接暴露到公网。

## 开发

```bash
npm install
make dev      # Tauri 开发窗口：前端热更新 + Rust 增量编译
make app      # 构建 release .app
make install  # 构建并安装到 /Applications
make test     # 前端类型检查 + Rust 单元测试
```

应用层是 Tauri 2：`src/` 是 React + TypeScript + Tailwind 界面，`src-tauri/` 是 Rust 核心（引擎、模型、对话、网关、控制接口、插件与技能）。目录、数据流与安全边界见 [docs/architecture.md](docs/architecture.md)；开发约定与提交流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可

[MIT](LICENSE) © 2026 wangzhuo

推理引擎是各自上游项目的成果，本项目负责运行时的下载、安装与调度：
[Splash](https://github.com/incoai/splash)、
[oMLX](https://github.com/jundot/omlx)、
[MTPLX](https://github.com/youssofal/mtplx)、
[MLX-Serve](https://github.com/ddalcu/mlx-serve)。
模型版权归各自发布者所有。
