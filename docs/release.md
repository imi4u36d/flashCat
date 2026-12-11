# 发布流程

应用版本的唯一来源是仓库根的 `VERSION`。本文固定从「定版本号」到「网站更新」的
完整流程，以及 GitHub Release 的固定格式。日常发版只需要一条命令：

```bash
./scripts/release.sh 2.2.0 --summary "一句总结"
```

## 固定流程

### 0. 前置

- `main` 干净（发版准备提交只包含 VERSION / CHANGELOG / 五个清单，其余改动自行处理）。
- `make test` 全绿（前端类型检查 + 构建 + Rust 单元测试）。
- CHANGELOG 的 `[Unreleased]` 段按下面的约定写好——release 正文直接从它切分。

### 1. 一条命令发版

`scripts/release.sh <version> --summary "<总结>"` 依次执行：

1. **bump**：`scripts/bump-version.sh` 把 `VERSION`、`package.json`、
   `package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、
   `cli/Cargo.toml` 改到同一版本号（已是该版本则只校验）。
2. **CHANGELOG 收口**：`[Unreleased]` → `[<version>] - <日期>`，上面留一个空的
   `[Unreleased]`。
3. **校验**：`scripts/check-version.sh`。
4. **提交**：`chore(release): <version>`（只含上面七个文件）。
5. **构建**：`npm run build`、`cargo test`、Tauri 打包 `app,dmg`。构建会刷新
   `src-tauri/Cargo.lock` 与 `cli/Cargo.lock` 里的包版本，照旧在发版后补一个
   `chore(release): Cargo.lock 同步 <version>` 提交。
6. **发布**：产物按 `flashCat-<version>.dmg` 收进 `.build/release/`，
   计算 SHA-256，`scripts/release-notes.sh` 生成固定格式正文，打 tag
   `v<version>`，`gh release create` 上传产物并推送 tag 与分支。

选项：`--dry-run`（只打印步骤与正文预览，不写任何东西）、`--no-push`（不推远端）、
`--skip-build`（只发已构建的产物）。

### 2. CHANGELOG 约定

release 正文是 CHANGELOG 版本段的机器切分，所以写的时候遵守：

- 版本标题下先写一段 **intro**（进 release 正文开头）。
- 正文用 `###` 主题小节，条目用加粗领起：**要点。** 说明。
- 有修复时，末尾加一个 `### 修复` 小节——脚本按标题里的「修复」二字把它切进
  release 的「## 修复」段；没有就整段省略。

### 3. Release 固定格式

标题：`flashCat <version>：<一句总结>`（`--summary`）。正文由
`scripts/release-notes.sh` 生成，顺序固定：

```
<intro 段落>
## 重点        ← CHANGELOG 该版本段除「修复」外的全部 ### 小节，原样保留
## 修复        ← 「### 修复*」小节内容；没有就省略
## 安装        ← 固定文案：系统要求、dmg 用法、Gatekeeper 说明
## 校验        ← 产物 SHA-256 表（自动生成）
## 完整变更    ← 与上一个 tag 的 compare 链接（自动生成）
```

与 v2.1.0 起的线上 release 一致；引擎运行时的最低系统版本不写在这里，它随
`packs` release 走。

### 4. 网站同步（`site/` 目录）

站点代码在本仓库 `site/` 目录（原独立 flashXLab 仓库已于 2026-12-10 删除，完整历史
备份在 `~/zhuo/tmp/flashXLab-archive-20261210.bundle`），线上是 <https://flashxlab.com>。每次发版同步三件事：

1. **回退值跟版本**：`src/data.ts` 的 `VERSION_FALLBACK`、`DATE_FALLBACK`、
   `ASSET_VERSION` 改成新版本。页面版本运行时读 GitHub Releases API，这三个值
   只在 API 不可达（国内常限流）时生效，但不跟着改，拿不到接口的访客会一直看到旧版本。
2. **截图**：界面有改动就重渲染（见下节），夜间模式的渲染图
   （`overview-dark` / `chat-dark` / `settings-dark`）改名为 overview / chat / settings
   拷进 `site/shots/app/`，
   在 `site/` 里 `npm run assets` 裁边转 webp；`ASSET_VERSION` 变过之后 nginx 的 7 天资源缓存
   才会让新图生效。
3. **发布**：在 `site/` 里 `npm run build` + `npm run qa` 走查后，经 workbench 传到阿里云 ECS
   （实例、web root、命令与校验清单见 `site/deploy/README.md`）：

   ```bash
   cd site && COPYFILE_DISABLE=1 tar czf /tmp/flashxlab-site.tar.gz -C dist .
   workbench upload /tmp/flashxlab-site.tar.gz /tmp/ -i i-uf6246wjhfoc56ne2gls -f
   workbench exec -i i-uf6246wjhfoc56ne2gls -c '
     set -e
     rm -rf /var/www/jiandou-projects-site/*
     tar xzf /tmp/flashxlab-site.tar.gz -C /var/www/jiandou-projects-site
     chown -R www-data:www-data /var/www/jiandou-projects-site
     nginx -t && systemctl reload nginx
   '
   ```

   发版前先备份旧 dist（`deploy/README.md` 的「回滚」一节），回滚就是重传上一版。

网站要不要重做看改动大小：文案、截图、版本号跟着版本走即可；信息架构或卖点变化
时才改版——改版同样走上面 2、3 两步。

### 5. README 同步

`README.md` / `README.en.md` 头图引用 `https://flashxlab.com/assets/overview.webp`，
站点重发后自动更新，不用改仓库。功能描述有变化时，中英两份 README 在同一次发版里
一起改。

## 代码渲染截图

不再手动截窗口。前端就是真实代码：`scripts/screenshots/render.mjs` 把 `dist/`
原样起静态服务，注入 `mock-bridge.js` 替掉 Tauri 桥，Playwright 按真机窗口
（1320×860，@2x，zh-CN）渲染 overview / overview-dark / chat / settings 四张图，
写到 `shots/app/`。

```bash
npm run build
node scripts/screenshots/render.mjs                  # 全部四张
node scripts/screenshots/render.mjs --only chat,settings
node scripts/screenshots/render.mjs --out /tmp/shots --scale 1
```

- `fixtures.mjs` 是演示数据（引擎、人格、声音、会话、指标曲线），字段形状与
  `src/lib/types.ts` 一致，数值取自真实 descriptor 与内置预设。界面改版后页面
  读到新字段时补 fixtures。
- mock 桥只实现 `window.__TAURI_INTERNALS__`（invoke / transformCallback /
  convertFileSrc / metadata）。未登记的命令会被渲染脚本报出来，按需补路由。
- 左上角红绿灯是窗口装饰替身（真窗口里由系统绘制），不是应用 UI。
- 写类命令（`update_settings` 等）在 mock 里一律落空：截图不写盘、不改设置。
- 出图后把夜间模式图（`*-dark.png`）改名 overview / chat / settings 拷到
  `site/shots/app/`，在 `site/` 里 `npm run assets` 转 webp。

## 回滚

- **应用**：GitHub Release 可编辑或删除重建；旧 tag 重新构建即可。
- **站点**：重传上一版 dist（发版前的备份 tar）。