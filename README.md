<img src="src-tauri/icons/128x128.png" width="88" align="right" alt="咪咪" />

# 咪咪

**Mac 上的本地大模型控制台。** 安装推理引擎、下载模型、对话，并把本机变成任何 AI 客户端都能接入的接口。模型与数据留在本机。

简体中文 | [English](README.en.md)

[![Release](https://img.shields.io/github/v/release/imi4u36d/mimi?display_name=tag&style=flat-square)](https://github.com/imi4u36d/mimi/releases/latest)
[![macOS 12+](https://img.shields.io/badge/macOS-12.0%2B-black?style=flat-square)](https://github.com/imi4u36d/mimi/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

![咪咪 概览](https://flashxlab.com/assets/overview.webp?v=2.2.0)

## 能力

### 引擎

- Splash、oMLX、MTPLX、MLX-Serve 四个运行时平级共存，应用内安装与更新，端口自动分配。
- pack 走在线索引（GitHub `packs` release），下载后校验 sha256 再解包；运行时更新不触发应用发版。
- 与 GitHub 上游版本对照，预发布版本会被识别。

### 模型

- 模型广场：从 Hugging Face、HF-Mirror 或 ModelScope 搜索仓库，GGUF 按量化选择。
- 下载中心：暂停、继续、取消与断点续传。
- 权重共享：一份权重授权给多个引擎；DFlash2 草稿头按模型选择。

### 对话

- 流式输出、思考块、Markdown 与代码块；支持图片输入与视频生成模式。
- 会话历史收在对话页：搜索、置顶、重命名、删除。

### 生成与画廊

- 图片与视频作品自动进画廊，按类型分栏浏览；文件留在本机目录。

### 概览与日志

- 概览：活跃会话与逐请求进度、预填充与解码读数及 60 秒曲线、上下文与内存占用、活跃日历与本机接口片段。
- 日志：按来源与级别筛选、搜索、暂停跟随；引擎 stdout 实时进入日志页。

### 操作

- 命令面板 ⌘K；`⌘1` 对话、`⌘2` 概览、`⌘N` 新对话、`⌘,` 设置。
- 画廊、模型、引擎与日志都是设置页里的分区。
- 外观跟随系统 / 日间 / 夜间三档；六种主题色加系统取色器。

## 系统要求

| | |
| --- | --- |
| 芯片 | Apple Silicon（M 系列） |
| 系统 | macOS 12.0 或更高 |
| 磁盘 | 应用约 28 MB；引擎运行时约 50–600 MB；模型按档位 2–250 GB |

## 安装

从 [Releases](https://github.com/imi4u36d/mimi/releases/latest) 下载最新的 `.dmg`，打开后把咪咪拖进「应用程序」。

应用使用 ad-hoc 签名，未经过 Apple 公证。首次打开若被 Gatekeeper 拦截，在 Finder 中右键咪咪 →「打开」，或到「系统设置 → 隐私与安全性」点「仍要打开」。

## 快速开始

1. 在「引擎」页选择一个引擎，下载并安装运行时。
2. 在「模型广场」搜索仓库并下载权重。
3. 启动引擎后在「对话」验证；其他客户端接 `http://127.0.0.1:9000/v1`。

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

## 终端与 MCP

`cli/` 里的 `mimi` 不动桌面应用，只读它写在本机的控制接口。

```bash
make cli                       # 构建 cli/target/release/mimi
make install-cli               # 安装到 /usr/local/bin（PREFIX 可改）

mimi top                   # 实时概览：预填充/解码、上下文、内存、KV、进行中与最近请求
mimi top --once            # 打印一帧
mimi status --json         # 脚本读取 /v1/status
```

在 rex 里开一屏，和编辑器并排：

```bash
rex window new MIMI -- mimi top
rex split -b "$REX_BLOCK" --split=right --ratio 35 -- mimi top
```

`mimi mcp` 是 stdio MCP 服务器，把同一套控制接口交给 Claude Code、Codex 这类
agent：状态、指标、引擎启停、模型切换、日志、自检、网关与设置。

```bash
claude mcp add mimi -- mimi mcp
```

凭据从 `.../MIMI/control.json` 读取，也可用 `MIMI_CONTROL_URL` /
`MIMI_CONTROL_TOKEN` 覆盖（新名优先，旧名 `FLASHCAT_CONTROL_URL` / `FLASHCAT_CONTROL_TOKEN` 兼容）；控制接口仍然只监听 `127.0.0.1`。

## 数据与日志

| 内容 | 位置 |
| --- | --- |
| 设置、对话、工作目录、授权表 | `~/Library/Application Support/MIMI` |
| 引擎运行时 | `.../MIMI/engines/<引擎>/<版本>` |
| 模型权重 | `.../MIMI/models/<引擎>` |
| 公共模型目录 | `.../MIMI/shared-models` |
| 引擎 pack 归档 | `.../MIMI/packs` |
| 控制接口凭据 | `.../MIMI/control.json`（权限 0600） |
| 日志 | `~/Library/Logs/MIMI` |

从旧版 flashCat 升级：首次启动时数据目录自动从 `flashCat` 重命名为 `MIMI`，模型、对话与已装引擎全部保留，无需重下。

## 常见问题

**引擎起不来或一直转圈？** 查看「日志」页最后几行，通常是模型超出内存或文件不完整。换更小的量化，或在「引擎」页重新安装运行时。

**模型页看不到某个引擎的模型？** 顶部可切换引擎；未安装运行时的引擎没有权重目录可读。

**端口被占用？** 引擎端口会自动顺延；网关端口可在设置里修改，修改后应用会重启网关。

**想让其他机器访问？** 应用只监听 `127.0.0.1`。需要对外提供时请自行加反向代理，不要把端口直接暴露到公网。

## 开发

```bash
npm install
make dev      # Tauri 开发窗口：前端热更新 + Rust 增量编译
make app      # 构建 release .app
make install  # 构建并安装到 /Applications
make test     # 前端类型检查 + Rust 单元测试
```

应用层是 Tauri 2：`src/` 是 React + TypeScript + Tailwind 界面，`src-tauri/` 是 Rust 核心（引擎、模型、对话、网关与控制接口）。官网在 `site/`；目录、数据流与安全边界见 [docs/architecture.md](docs/architecture.md)，发版流程见 [docs/release.md](docs/release.md)，开发约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可

[MIT](LICENSE) © 2026 wangzhuo

推理引擎是各自上游项目的成果，本项目负责运行时的下载、安装与调度：
[Splash](https://github.com/incoai/splash)、
[oMLX](https://github.com/jundot/omlx)、
[MTPLX](https://github.com/youssofal/mtplx)、
[MLX-Serve](https://github.com/ddalcu/mlx-serve)。
模型版权归各自发布者所有。