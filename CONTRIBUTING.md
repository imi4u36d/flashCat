# 贡献指南

**简体中文** | [English](CONTRIBUTING.en.md)

flashCat 把「装引擎、下模型、聊天、对外提供本地接口」收进一个窗口。它的价值不在功能
数量，而在**把四个推理引擎的差异收敛成一层**——所以这里最重要的规矩都跟“别把差异
漏回业务层”有关。

## 环境

| 需要 | 版本 |
| --- | --- |
| macOS | 12.0+ |
| Xcode Command Line Tools | `swiftc` 用于编译视频封装 sidecar |
| Node.js | 24（`npm` 随附） |
| Rust | stable（`rustup` 安装；`cargo` 需要在 PATH 里） |

首次拉取后：

```bash
npm install
```

## 本地验证（提交前请全过）

```bash
npm run build                                   # tsc --noEmit + vite build
cd src-tauri && cargo test                      # Rust 单元测试
cd cli && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test  # 终端客户端
make app                                        # release .app
make install                                    # 装进 /Applications（ad-hoc 签名）
./scripts/check-version.sh                      # 五个清单的版本一致
bash scripts/engines/lib-pack-selftest.sh       # pack 脚本自测（无需引擎工具链）
```

`make dev` 打开 Tauri 开发窗口；前端改动热更新，Rust 改动增量编译。

## 架构规矩（评审会直接打回的那种）

1. **Rust 核心不依赖界面。** 引擎、模型、对话、网关、pack 的逻辑要能在
   `cargo test` 里无窗口运行。需要窗口的能力留在 `lib.rs` / `commands.rs`。
2. **前端只走 Tauri 桥。** 页面通过 `src/lib/api.ts` 的 `invoke` 与事件读写状态，
   不直接访问文件系统、不发任意 HTTP 请求、不绕过 store 改共享状态。
3. **引擎差异只许存在于 descriptor 与 manifest。** 不要在 `engine/store.rs`、
   下载器或页面里写 `if engine == "splash"`。真需要按引擎分支，先问“这能不能变成
   manifest 字段”。
4. **清单契约是唯一接口。** 除了 `manifest.json` 声明的字段，应用不解释 pack 里
   的任何文件。`pack-index.json`、`control.json`、`engines.json` 等磁盘格式是稳定
   契约，升级应用不能要求用户迁移。
5. **未知枚举值降级，不失败。** 新 pack 带来的未知 capability / modelArgument
   必须让旧版应用仍然装得上、起得来。
6. **路径只有一份。** 支持目录、日志目录、模型目录、插件目录都从 `paths.rs` 取，
   不要在别的模块里拼 `~/Library/...`。
7. **写盘与删除必须审批。** 文件工具的路径围栏在 `workspaces.rs`；写入、删除、
   改设置等不可逆动作先展示 diff 或确认，删除按高风险处理。
8. **网关与控制接口只监听回环。** 不要加 `0.0.0.0` 绑定；鉴权、令牌与 0600
   权限是安全边界，不是可选功能。
9. **引擎是独立进程组。** 启停、端口回收、launcher 换 pid 的清理逻辑集中在
   `engine/runtime.rs`，页面不要自己 spawn 进程。

## 代码风格

- **Rust**：`cargo fmt` 与 `cargo clippy --all-targets` 必须干净。错误用
  `Result` 往上传，不在请求路径上 `unwrap()` 运行期输入；用户能看到的失败要进日志。
- **TypeScript / React**：`tsc` 严格模式；组件从 store 读快照，只更新自己需要的
  字段。沿用 `src/index.css` 的设计 token 与 `components/ui.tsx` 的组件，不引入
  第二套色板、圆角或动画曲线。
- **注释：设计说明写中文，面向外部贡献者的接口文档写英文。** 同文件内不要混。
  注释解释“为什么”，不解释“做了什么”。
- 新增页面沿用现有页面结构：`pages/` + `components/`，状态进 `store.ts`，
  Tauri 调用进 `lib/api.ts`。

## 测试

- 纯逻辑进 Rust 并配单元测试。判据：能在没有窗口、没有引擎进程的情况下断言的
  行为，就不该只写在 React 组件里。
- 修 bug 请带一条能复现它的用例，解析类问题尤其如此。
- 涉及真实归档的安装流程用现有跳过机制，不要在 CI 里拉 GB 级文件。
- 前端至少保证 `npm run build` 通过；交互回归在 `make dev` 里实际点一遍。

## 提交

Conventional Commits，scope 用模块名：

```
feat(engines): 接入 MLX-Serve 多引擎架构
fix(gateway): 流式响应中断时回收上游连接
docs(architecture): 记录 pack 索引契约
```

类型：`feat` / `fix` / `refactor` / `perf` / `test` / `docs` / `chore` / `build`。

一个提交只做一件事。格式化、重命名这类大 diff 单独提交，方便 `git blame --ignore-rev`
跳过。

改动一律走分支 + PR，不直接提交到 `main`。AI 助手与自动化代理的额外约束见
[AGENTS.md](AGENTS.md)。

## 版本

`VERSION` 文件是唯一来源。不要在任何脚本里硬编码版本号——`scripts/version.sh`
会读它，`scripts/check-version.sh` 校验 `package.json`、`Cargo.toml`、
`tauri.conf.json` 与它一致。发版时 `VERSION` 与 tag 必须一致，CI 会校验。

完整发版流程、Release 固定格式与网站同步见 [docs/release.md](docs/release.md)；
界面截图用 `scripts/screenshots/render.mjs` 从真实代码渲染，不再手截窗口。

## 许可

提交即表示同意以 [MIT](LICENSE) 授权。
