# flashXLab site

flashxlab.com 的官网，住在 flashCat 仓库的 `site/` 目录里，承载
[flashCat](https://github.com/imi4u36d/flashCat) 的产品页：
一个跑在 Mac 上、把四个本地推理引擎收进同一个窗口和同一个网关端口的控制台。

线上地址：<https://flashxlab.com>（www 同样解析到该站点）；随应用发版的流程见仓库根 `../docs/release.md`。

## 技术栈

- Vite + React 19 + TypeScript
- 无 UI 组件库，手写 CSS 变量、深浅色主题与响应式布局
- 三语（简体中文 / English / 日本語），路径分别是 `/`、`/en/`、`/ja/`
- 构建时为 `/en/`、`/ja/` 各生成一份带本地化 `<head>` 的 HTML；站内切换语言用 `history.pushState`，不刷新页面
- 版本号运行时从 GitHub Releases 读取（10 分钟缓存，失败时回退到 `2.0.0`）
- 没有 UI 库、没有视频、没有后端：首屏只有一张 webp（预加载）+ ~80 KB gzip 的 JS，动画只用 `transform` / `opacity`

## 本地开发

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # 产物在 dist/
npm run preview
```

`npm run build` 会输出 `dist/index.html`、`dist/en/index.html`、`dist/ja/index.html`，
三份 HTML 共用同一套 hash 资源。

## 目录

```
index.html              # 中文首页的 meta / OG / hreflang
public/assets/          # 产品截图（webp）、应用图标、OG 卡片
src/copy.ts             # 三语文案（页面内容 + meta）
src/data.ts             # 引擎、截图、外链与固定常量
src/i18n.tsx            # 语言判断、切换与 document meta 同步
src/release.ts          # GitHub Releases 最新版本（缓存 + 回退）
src/components/         # Nav / Hero / Highlights / Engines / Screens / Api / Download / Footer
src/styles.css          # 全部页面样式
scripts/prepare-assets.mjs  # 原始截图 → webp + 图标 + og.jpg
scripts/qa.mjs          # Playwright 全页截图与交互走查
shots/                  # 走查截图（本地，不进仓库）
deploy/README.md        # 阿里云 ECS + nginx 发布说明
```

改版时先渲染截图（见「素材」），再跑 `npm run assets`，最后 `npm run build`。

## 版本号

页面上展示的版本、发布日期和 `.dmg` 下载地址都来自
`https://api.github.com/repos/imi4u36d/flashCat/releases/latest`。
请求结果缓存在 `localStorage` 的 `flashxlab:release:v1`，10 分钟内不重复请求；
接口不可用时退回 `VERSION_FALLBACK` / `DATE_FALLBACK`（`src/data.ts`），下载按钮指向 Releases 页面。
api.github.com 对单个 IP 只有 60 次/小时，国内访问也常被拖慢，所以这两个回退值要跟着版本发；
每次发新版本时同步改一次，否则拿不到接口的访客会继续看到旧版本号。

## 素材

页面上的界面图由真实前端代码渲染，不是设计稿，也不再手截窗口：

```bash
# 1. 在 flashCat 仓库根渲染（见 ../scripts/screenshots/README.md）
node scripts/screenshots/render.mjs
mkdir -p site/shots/app && cp shots/app/overview-dark.png site/shots/app/overview.png && cp shots/app/chat-dark.png site/shots/app/chat.png && cp shots/app/settings-dark.png site/shots/app/settings.png

# 2. 裁掉透明边、转 webp，顺带生成图标与 OG 卡片
npm run assets
```

`scripts/prepare-assets.mjs` 用 sharp 做 trim → resize → webp（overview 2200 宽，其余 1800 宽），
并从 `../src-tauri/icons/icon.png` 导出 512 的网页图标和 180 的 apple-touch-icon；
`public/assets/og.jpg` 是 1200×630 的 SVG 合成卡片（品牌 + 截图），给社交平台的链接预览用。
原始渲染图放在 `shots/app/`，已在 `.gitignore` 里。
渲染器当前出 overview / overview-dark / chat / settings 四张；
发版时把 `src/data.ts` 的 `SHOTS` 与输出对齐（旧的 models 图已没有对应顶层页面）。

## 视觉走查

```bash
npm run dev                    # 或 npx vite preview --port 4317 看构建产物
npm run qa                     # 全页截图 + 语言/主题/复制/图库切换检查
BASE_URL=http://localhost:4317/ npm run qa   # 同上，检查 dist/
```

截图写到 `shots/`，不参与构建。

## 发布

见 [`deploy/README.md`](./deploy/README.md)：构建产物经 `workbench` 传到阿里云 ECS，覆盖 nginx 的静态根目录。
与应用发版同步的完整流程见仓库根 `../docs/release.md`。

## 品牌

flashXLab 是出品方，flashCat 是产品名。导航与页脚标注 flashXLab，
其余文案统一用 flashCat。
