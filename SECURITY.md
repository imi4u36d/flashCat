# 安全策略

**简体中文** | [English](SECURITY.en.md)

## 报告漏洞

请不要开公开 issue。用 GitHub 的 [Private vulnerability reporting](https://github.com/imi4u36d/flashCat/security/advisories/new)，或邮件联系维护者（见仓库 commits）。

请在报告里说明：受影响的版本、复现步骤、影响面（能否读到本机文件 / 能否执行命令 / 能否让应用崩溃）。

48 小时内会收到首次回复。修复发布前请勿公开细节。

## 安全模型

理解下面这几条能省掉很多误报：

1. **网关不鉴权，且只监听回环。** `127.0.0.1:9000` 绑定在 `TcpListener::bind(("127.0.0.1", …))`
   （`src-tauri/src/gateway.rs:42`），填任意 API Key 都能用。**这不是漏洞，是设计。**
   任何能连上本机回环的进程本来就能起自己的推理服务。要对外提供服务请自行加反向代理。
2. **引擎运行时是第三方二进制。** pack 从 `pack-index.json` 声明的地址下载，解包前做
   sha256 校验（`src-tauri/src/packs.rs`）。应用只按 `manifest.json` 启动它，不解释
   其余文件。
3. **控制接口带令牌。** 只监听回环，每次启动重新生成令牌（`src-tauri/src/control.rs:31`），
   接受 `Authorization: Bearer`；`control.json` 权限 0600（`src-tauri/src/control.rs:124`）。
4. **界面是 Tauri WebView，但不是浏览器。** 页面只加载打包进应用的前端资源，没有远程
   页面；模型卡等远程元数据只作为 Markdown 文本渲染，不执行内联 HTML。本地图片通过
   asset 协议读取，作用域限定在 flashCat 支持目录与临时目录。前端能调用的能力仅限
   `commands.rs` 注册的 Tauri 命令。
5. **文件工具受围栏与审批约束。** 路径必须落在当前工作目录内（`src-tauri/src/workspaces.rs`），
   写入与删除在界面上展示 diff 并等待确认（`src/components/ToolApproval.tsx`）。

## 已知的攻击面（欢迎针对这几条报告）

- **控制接口是一条命令面。** 拿到令牌就能改设置、起停引擎、下载模型、读日志。令牌泄漏、
  权限配置错误、监听范围超出回环、绕过 401，都是有效漏洞。
- **模型卡、仓库元数据与文件名是不可信输入。** 它们会进入界面并参与路径拼接；任何能
  执行远程标记、加载远程脚本、或跳出工作目录围栏的路径都是有效漏洞。
- **下载的 pack 与模型是不可信数据。** sha256 只证明传输完整性，不证明打包者与模型
  作者的意图；引擎解析模型文件时的内存安全问题归上游，flashCat 的过滤、安装与启动
  逻辑归我们。
- **引擎日志是不可信输入。** 日志来自引擎 stdout，会进日志页并参与状态解析，绝不能被
  当作命令执行，或被拼进 shell。
- **WebView 与 IPC 边界。** 任何能让前端执行未打包脚本、绕过命令参数校验、或借 asset
  协议读到作用域外文件的路径都是有效漏洞。
