---
id: flashcat-engine-packs
type: module-design
status: draft
title: 引擎运行时 pack 构建与发布
parent: flashcat-architecture
depends-on: [flashcat-manifest-contract]
---

# 引擎运行时 pack 构建与发布

## 职责

把形态各异的上游产物打成同一种自包含运行时 pack，并把它们汇总成应用消费的发布索引。应用本身只发脚本，不发引擎二进制。

pack 的统一形状是 `vendor/engines/<engine-id>/<version>/`。入口可以是自带的 CPython，也可以是原生二进制；应用只读入口路径、`manifest.json` 与 adapter 声明，不解释其余文件——那份契约见 [manifest 契约](manifest-template.md)。

## 多上游，多打法

差异是本质的，脚本没有强行统一：

| 引擎 | 默认来源 | 需要 | 关键点 |
| --- | --- | --- | --- |
| splash | 源码 tag（`make package`） | Xcode + Metal 4 + Python 3.13 | 默认从源码编译引擎并打包；`--from-tarball` 回退官方发行包 |
| mtplx | 源码 tag `v<version>` | CPython **3.13 / cp313** + Xcode | `setup.py` 编译 `_engine`；随后把 `_paged_ops` 编译进 `cache/`，由清单的 `warmup` 声明 |
| omlx | 源码 tag `v<version>` | CPython **3.11 / cp311** + Xcode + Metal Toolchain | 默认编译 `omlx.custom_kernels.*`；`--from-wheel` 回退上游 cp311 wheel |
| mlx-serve | 官方 `mlx-serve-bin-macos-arm64.tar.gz` | 无 Python | 上游 CI 已用 Zig + MLX 26.2/NAX 从源码构建；只有要改上游构建参数时才本地重编译 |

- **源码优先，按目标 macOS 编译。** `build-*-pack.sh` 默认从上游 tag 解析 commit、下载源码并编译；`--min-macos` 显式决定 deployment target（缺省取构建机主版本）。`--from-wheel` / `--from-tarball` 是机器没有 Xcode 时的回退。MLX 每个 macOS 世代发不同的 wheel，脚本按目标平台重新下载，而不是让 uv 按构建机挑最新。
- **`minMacOS` 必须描述二进制，而不是构建机。** 构建末尾用 `vtool` 检查 `mlx` wheel tag、自定义 kernel 和原生扩展的 `minos`；wheel tag 高于 `--min-macos` 说明下载到了错误平台代次的轮子，直接失败；二进制 `minos` 更高（上游把 26.0 的 tag 配 26.2 的二进制）则把声明的 `minMacOS` 抬到实际值，避免再次出现「manifest 写 15.0、实际只有 27.0 能加载」。
- **构建从上游拉源码，应用从我们的 release 拉 pack。** 两者不矛盾：上游不发布 flashCat 的 `manifest.json` 布局——omlx 只发 GUI DMG 和 wheel，mtplx 只发 PyPI 包，splash 的发行包需要再补 flashCat 的 serve 包装，mlx-serve 只发签名 CLI。把 CPython、依赖和引擎拼成可校验的 tar.gz 是发布链的工作；应用侧只认这个 pack 和它的 SHA-256。
- **mlx 版本钉死决定缓存指纹。** mtplx 的 `mlx` / `mlx-metal` / `mlx-lm` / `nanobind` 必须钉住版本——mlx 版本会改变原生扩展的缓存指纹，浮动的依赖会让「构建期编译好、运行期免编译」这一招失效。
- **omlx 的 wheel 回退仍校验上游 sha256。** `--from-wheel` 直接下载 release 资产，并对照 GitHub release API 给出的 assets digest 校验；也允许 `--sha256` 手工指定。
- **splash 需要一个自己的启动脚本。** `runtime/flashcat_serve.py` 随 splash pack 一起装：splash 的 `serve` 只接受 Hub 仓库 ID（它解析仓库，从不服务路径），而 flashCat 的模型在自己目录里，所以脚本用安装器文档化的 `install.local.prepare_local_model` 接口准备文件（全程不联网，不解析 ID、不下载），再 exec 运行时自己的 server。它同时拉一个 watchdog：exec 保住了主进程的 pid，应用退出或崩溃后靠它结束子进程，否则端口会一直被占着直到下次启动来回收。

## 发布链

`build-*-pack.sh` → `make-pack-release.sh`（出 `tar.gz` + `.release.json`）→ `make-pack-index.sh` → `gh release upload packs`。`.github/workflows/pack-refresh.yml` 每 20 分钟自动做同一件事：查上游最新稳定版 → 只构建索引里缺失的版本 → 上传归档和 `.release.json` → 重新发布 `pack-index.json`。它只动 **`packs` 这一个 release**，不改 `VERSION`、不打 tag，所以引擎更新不会触发应用发版。

应用默认读 `https://github.com/imi4u36d/flashCat/releases/download/packs/pack-index.json`；结果缓存 6 小时，面板「重新检查」与打开安装面板会强制刷新，在线索引不可达时才回退内置索引。flashxlab.com 镜像可选：部署 `scripts/engines/site-refresh.sh` 后，把 `packs.rs` 的 `REMOTE_INDEX_URLS` 里那一行取消注释，应用就会并行读两份并按引擎 + 版本合并（同版本取 `generatedAt` 更新的一份）。任一主机滞后、不可达或只发布了一部分 pack，都不会漏掉另一份已经可用的版本。

- **CI 只构建缺失版本。** `plan-pack-builds.py` 先读已发布的索引，再问每个上游 `/releases/latest`；只有索引里没有的稳定版才进入 macOS 构建矩阵。Splash 优先用官方 tarball 重打包（几秒），oMLX/MTPLX 从源码编译，MLX-Serve 用上游签名 CLI。
- **`packs` release 与应用 release 分离。** 它用固定 tag `packs`、`--latest=false`，应用更新器不会把它当成新版本；pack 上传只改资产，不产生新 release。`make release-packs` 仍是手动补传/离线发布的入口。
- **站点镜像只上传 JSON 就能发版。** `make pack-site` 默认把归档地址写成 GitHub `packs` release 的绝对地址（`SITE_ARCHIVE_BASE`），所以站点侧只需要上传一个几 KB 的 `pack-index.json` 到 `/flashcat/packs/`。要把归档也放到站点，用 `make pack-site-local`：它写相对地址并把索引引用的归档 hardlink 到 `vendor/site/packs/`，整个目录一次上传。发布后用 `make pack-site-check` 校验索引确实是 JSON、每个归档都可达且大小一致（`--deep` 再下载验 sha256）。
- **站点可以让脚本每 20 分钟自动拉新 pack。** `scripts/engines/site-refresh.sh` 读站点现有索引 + GitHub 索引，合并没有的版本，下载并校验新归档，然后原子替换索引；`deploy/systemd` 里有配套 timer。它只镜像已发布的 pack，不负责编译——编译在 GitHub Actions 或本机。
- **站点不能让 SPA 回退接住索引路径。** flashxlab.com 对未知路径会返回 `index.html`；`/flashcat/packs/pack-index.json` 必须是真实静态文件，否则应用会把它识别为「网页而不是 JSON」并只用 GitHub 索引（面板会显示原因）。
- **`generatedAt` 决定同版本谁生效。** 索引生成器写入 Unix 秒；两个主机都有同一版本时，新生成的覆盖旧的（修 sha256 / 换归档地址后重新生成即可），没有这个字段的旧索引视为最旧。面板里的时间就是参与合并的最新一份索引的生成时间。

- **索引里的 `url` 相对索引自身解析。** `make-pack-index.sh` 不带 `--base-url` 时写的是相对文件名（`mtplx-2.13.3-arm64-macos27.0.tar.gz`），只有显式传了 `--base-url` 才换成发布域前缀。**本机绝对路径一律不写**：那样索引只在这台机器上能用，别人首次启动永远装不上引擎，而索引恰恰是要被分发出去的那一份。`http(s)://` 绝对地址是例外，原样保留——它明确指向一个上游托管、已经可用的归档。相对地址与本地绝对路径仍统一取 basename，脏的 release 文件不会把 `/Users/...` 带进发出的索引。
- **归档默认放 `vendor/packs`，不要放 `dist/packs`。** `dist/` 是 Vite 的产物目录，`npm run build` 会清空它；把 GB 级归档放进去会在构建时被一起删掉。`make-pack-release.sh` 与 `make-pack-index.sh` 的默认输出/输入都是 `vendor/packs`（已 gitignore）。
- **索引必须与归档同一个可达目录，或写绝对地址。** 相对地址意味着索引指到哪一层，归档就得在那层的旁边；`--base-url` 是唯一例外（归档上 CDN、索引留在别处）。GitHub release `packs` 里索引与归档并列，所以相对地址可直接用；flashxlab.com 的在线索引默认用 `SITE_ARCHIVE_BASE` 指向 GitHub 归档，用 `pack-site-local` 时才要求把归档一起上传到索引旁边。本机自测就用 `FLASHCAT_PACK_INDEX_URL=file://$PWD/vendor/packs/pack-index.json`。
- **pack 不可移动。** 原生扩展会把绝对 rpath 烧进去，安装路径必须含版本号且装完不许挪。`fix-pack-rpaths.sh` 负责把指向 pack 内部的 rpath 改写成 `@loader_path/...` 等价形式并重新签名。
- **清单版本、目录名、引擎自己的 `--version` 三者必须一致**，构建脚本会挡。
- 校验方式是用产物里的 python 起服务、打一次 `/health`，然后用 `lsof` 按端口杀进程释放（mtplx 的 argv 是 `python3.13`，`pkill -f` 杀不到）。

## 边界

- **只通过 [manifest 契约](manifest-template.md) 与应用对话。** 契约改字段才改 `schemaVersion`；加字段是向后兼容的。
- **不下载模型权重。** pack 只含运行时，模型归应用侧的模型页。
- **`vendor/engines/` 不入库。** 它是 GB 级构建产物。
- **应用里的构建入口必须调用同一批脚本。** `EnginePackBuilder` 生成的就是这些脚本的命令行——两侧各有一套命令是不可接受的重复。

## 已知限制

- 构建脚本本身不做完整自动化测试；清单解码与版本比对在 `FlashCatKitTests` 里有覆盖。真实发布前仍需运行对应脚本，并用 `PackInstallIntegrationTests` 指向产物做安装/入口验证。
