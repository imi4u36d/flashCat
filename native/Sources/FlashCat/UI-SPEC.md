---
id: flashcat-ui
type: submodule-design
status: draft
title: 原生界面 — 七个页面与控制台壳
parent: flashcat-app
---

# 原生界面 — 七个页面与控制台壳

## 职责

整个可见界面。七个页面、首次启动页、下载中心、模型广场、引擎配置与对话参数全部是
SwiftUI / AppKit 视图，直接读取 `AppState` 的 `@Published` 状态，用户动作直接调用
`AppState` 的方法。没有 `WKWebView`、没有 HTML/CSS/JS、没有序列化桥、没有打包产物。

页面：概览、对话、模型、引擎、日志、设置、画廊，以及首次启动的硬件推荐 / 引擎安装页。

## 目录

| 文件 | 职责 |
| --- | --- |
| `UI/Shell/ConsoleShell.swift` | 窗口根视图、原生 `NavigationSplitView` 边栏、页路由与全局确认弹窗 |
| `UI/Shell/StatusPill.swift` | 窗口左下角的阻塞通知浮层（仅错误/警告）与引擎图标 `EngineMark` |
| `UI/Shell/PageToolbar.swift` | 原生 toolbar 的页名、页面动作行与全局状态簇（引擎电源 / 下载进度 / 通知）及其弹层 |
| `App/State/IslandNotice.swift` | 通知的数据模型与信息 / 成功 / 警告 / 错误分类 |
| `UI/Components/ModelFamily.swift` | 模型家族识别与家族徽标 |
| `UI/Features/Models/ModelCardText.swift` | Hugging Face 模型卡的 Markdown 清洗 |
| `UI/Features/Overview/OverviewPage.swift` | 当前模型条、三项实时指标、60 秒解码曲线、接口与运行状态卡、最近请求 |
| `UI/Features/Chat/ChatPage.swift` | 对话页编排：转录、新会话空态、输入卡、生成参数与顶栏标题 |
| `UI/Features/Chat/ChatWelcomeView.swift` | 新会话空态：品牌呼吸、按时段问候、3.8s 轮换示例与按模型能力过滤的文字入口 |
| `UI/Features/Chat/ChatTranscriptView.swift` | 轮次时间线：懒加载、贴底跟随、按会话的记忆、左侧轮次导航与「回到最新」 |
| `UI/Features/Chat/Conversation/ConversationTurn.swift` | `ChatMessage[]` → 轮 / 工作历史 / 工作状态的纯投影与单测入口 |
| `UI/Features/Chat/Conversation/ConversationTurnView.swift` | 单轮：用户气泡、工作历史、最终正文、附件 / 图片 / 视频与操作行 |
| `UI/Features/Chat/Conversation/ConversationWorkHistoryView.swift` | 工作历史折叠、「已工作 N 秒 / 已停止」与思考 / 工具行 |
| `UI/Features/Chat/Conversation/ConversationReasoningRow.swift` | 思考块：收起摘要、流式尾巴、240pt 正文与渐隐 |
| `UI/Features/Chat/Conversation/ConversationToolCallRow.swift` | 工具调用摘要与展开内容；技能调用单独走一张卡 |
| `UI/Features/Chat/Conversation/ConversationToolBatchRow.swift` | 连续只读调用的「查阅 N 项」聚合与展开 |
| `UI/Features/Chat/Conversation/ConversationWorkingIndicator.swift` | Orbit 图标 + 扫光「工作中」+ 连续计时 |
| `UI/Features/Chat/Conversation/ConversationStatusStrip.swift` | 输入卡上方的「N 个文件变更」状态胶囊 |
| `UI/Features/Chat/Conversation/ConversationTurnRail.swift` | 左侧轮次条：悬停起峰、点击跳转 |
| `UI/Features/Chat/Conversation/ChatMessageBits.swift` | 消息操作行的小按钮 |
| `Core/Chat/ChatThreadSections.swift` | 侧栏「工作区」的搜索、置顶与按日期分组 |
| `UI/Features/Chat/ChatRecents.swift` | 对话页顶栏的历史入口、新建对话按钮与会话弹层 |
| `UI/Components/MarkdownView.swift` | 对话正文的块级 Markdown 渲染（标题/列表/表格/代码/引用）；代码块是等宽纯文本 + 行号栏，不做语法高亮（高亮把长代码切成一堆属性片段，首帧排版会慢数倍） |
| `Core/Gateway/GatewaySnippets.swift` | 接口卡的 curl / Python 调用片段 |
| `Core/Gateway/GatewayClientSummary.swift` | 最近客户端按 `User-Agent` 聚合 |
| `UI/Features/Overview/GatewayTestButton.swift` | 接口测试请求与结果弹层 |
| `Core/Support/AppUpdateChecker.swift` | flashCat 自身的 releases.atom 更新检查 |
| `UI/Features/Models/ModelsPage.swift` | 顶部引擎切换按钮、模型目录入口、已安装 / 推荐双分区、下载/使用/删除 |
| `UI/Features/Models/ModelsPage.swift` 内的 `LibraryRow` | 单个模型行的动作与进度 |
| `UI/Features/Models/HubSheet.swift` | 模型广场：搜索、排序、格式筛选、翻页、模型卡、下载 |
| `UI/Features/Engines/DownloadCenterSheet.swift` | 下载任务：进度、暂停、继续、清理半成品 |
| `UI/Features/Engines/EnginesPage.swift` | 五台引擎的安装、启停、切换、上游版本与运行时删除 |
| `UI/Features/Engines/EngineConfigSheet.swift` | 单台引擎的调优开关 |
| `UI/Features/Logs/LogsPage.swift` | 日志：合并全部引擎、来源 / 级别 / 搜索同一行、暂停、复制、清空 |
| `Core/Logs/LogFeed.swift` | 多引擎日志尾巴合并、来源标签与按引擎指纹的增量裁剪 |
| `UI/Features/Settings/SettingsPage.swift` | 分区设置：通用 / 模型来源 / 接口 / 对话 / 插件 / 关于 |
| `UI/Features/Lab/LabPage.swift` | 画廊：图片 / 视频网格、时长角标、多选导出、缩略图预取与详情入口 |
| `UI/Features/Lab/GalleryDetailSheet.swift` | 生成结果详情：大图、视频播放、参数与提示词复用 |
| `UI/Features/Chat/ChatColumn.swift` | 对话列宽换算：拖动上下限、落盘夹取与气泡 / 输入卡派生 |
| `UI/Components/VideoPlayback.swift` | 用 QuickTime 打开生成视频，失败退回默认应用 |
| `UI/Features/Launch/LaunchPage.swift` | 首次启动的硬件推荐与引擎安装 |
| `UI/Shell/ProjectSidebar.swift` | 插件接管后的任务树：工作目录行、普通对话行、任务行、显示更多、项目移动与时间读数 |
| `UI/Features/Plugins/PluginCenterSection.swift` | 设置 → 插件：两个插件卡、启停与详情入口 |
| `UI/Features/Plugins/PluginDetailPage.swift` | 插件详情：工作目录或工具清单、启停、删除/恢复 |
| `UI/Features/Plugins/ToolEditorSheet.swift` | 工具编辑器：参数、步骤、权限、保存 |
| `UI/Features/Chat/ToolApprovalSheet.swift` | Agent 审批：写盘 diff，或工具箱创建/修改/删除预览 |
| `Orchestration/Plugins/WorkspaceCoordinator.swift` | 插件侧视图状态：启用、工作目录、当前项目、排序与快照 |
| `Orchestration/Plugins/WorkspaceToolRunner.swift` | 文件原语：list/read/search/write/copy/move/mkdir/delete/stat、路径围栏与写盘审批 |
| `Orchestration/Plugins/ToolboxRuntime.swift` | 工具注册、配方执行、tool.* 元工具与工具改动审批 |
| `Orchestration/Plugins/ToolCallTextParser.swift` | 文本工具协议解析：`tool` 代码块 / `<tool_call>` JSON / Qwen3 XML / Inkling 2 原生帧 / Mistral `[TOOL_CALLS]` / Llama `<\|python_tag\|>`、可见正文剥离 |
| `Orchestration/Chat/ChatRunner+Agent.swift` | 有工作目录的对话循环：工具注册、原生 / 文本协议、执行、结果回填、收尾 |
| `FlashCatCore/Plugins/` | PluginKit 描述符、PluginSettings、SidebarSnapshot、ToolboxStore 与工具定义 |
| `FlashCatCore/Workspaces/` | Workspace 模型、工作目录列表与 `workspaces.json` 持久化（含旧根目录迁移） |
| `UI/DesignSystem/DesignSystem.swift` / `DesignSystem+Shared.swift` / `Theme.swift` | 唯一设计源 `DS`、共享基础原语与三档原生外观（`跟随系统` / `日间` / `夜间`） |

## 窗口 chrome

- **标题栏与红绿灯适配。** 使用 macOS 原生统一标题栏（`.windowStyle(.titleBar)` + `.windowToolbarStyle(.unified)`）与 `NavigationSplitView`，红绿灯完全由 AppKit 原生管理，不再手动计算坐标偏移；侧栏折叠按钮沿用系统 toolbar item 的位置与收起动画，只把 item 的内容换成设计系统的图标按钮。
- **顶栏底色与页面同值。** 标题栏由 AppKit 设成透明（`titlebarAppearsTransparent = true`，写在 `AppDelegate.configure`）：左栏由侧栏自己的底色一路铺到窗口顶，红绿灯直接落在侧栏色上；右栏在详情列顶部垫一条 `DS.pageFill` 实底（高度取运行时安全区，不写死 44/48），对话页这类自定义布局的正文不会再画进标题栏。不要用 SwiftUI 的 `toolbarBackgroundVisibility` 做这件事——它会把窗口标题重新显示出来，还会让导航位的会话名左右漂移。窗口 `backgroundColor`、详情页底色与启动页底色共用同一对原色（`DS.windowBaseHex`：夜间 `#1E1E1E`、日间 `#FFFFFF`），所以右侧顶栏与下方页面永远同一档颜色，切页、滚动、浅色 / 夜间切换都不变。对话页顶栏的会话名是纯文本（无下拉、无按钮底），宽度固定成占位宽（宽版 `360pt` / 窄版 `220pt`），不随名字长短变化——弹性宽度在长名切短名时会保留旧宽度、把文字居中，看起来就是不靠左。
- **侧栏与窗口 chrome。** 使用 macOS 原生统一标题栏（`.windowStyle(.titleBar)` + `.windowToolbarStyle(.unified)`）与 `NavigationSplitView`，红绿灯由 AppKit 原生管理，侧栏折叠（状态落盘到 `sidebarVisible`）仍是原生 toolbar item，内容换成和顶栏其余动作同一档的 `28pt` 幽灵图标按钮：`DS.text2` 图标、悬停才给 `DS.hover` 浅底、提示写「隐藏 / 显示边栏  ⌃⌘S」。macOS 26 默认那圈玻璃胶囊与设计系统不是一套语言，而 `.toolbar(removing: .sidebarToggle)` 在这个系统版本上是空操作，所以保留 item、只替换视图；点击走 `NSSplitViewController.toggleSidebar(_:)`，沿用系统那一段折叠动画，SwiftUI 的 `columnVisibility` 绑定随后同步回 `showsSidebar` 并落盘；SwiftUI 内部标识匹配不到时原样退回系统按钮（`UI/Shell/SidebarToggleChrome.swift`）。侧栏是「固定头 + 可滚动会话 + 固定底栏」：头部按菜单顺序平铺 6 个导航页（对话 / 画廊 / 概览 / 模型 / 引擎 / 日志），下面是「工作区」标题（新对话 ⌘N 与搜索 ⌘F 两颗 `22pt` 图标按钮）与一条 `DS.line` 分隔线；会话列表按置顶 / 今天 / 昨天 / 最近 7 天 / 最近 30 天 / 更早分组，分组名直接画出来（`10.5pt` semibold `DS.text3`），不再用裸细线暗示分组。导航行 `32pt`、会话行 `30pt`；行尾是 `10.5pt` 紧凑时间（今天 `12m` / `3h`，昨天 `14:20`，更早 `11-18`），悬停时时间淡出、同一位置淡入「…」菜单，宽度不变。选中分两层：导航用 `accentSoft` + 强调色图标（页面级），会话用 `DS.rowSelected` 中性底 + 左侧 `2.5 × 14pt` 强调竖条（条目级）。搜索在「工作区」这一行原地展开（`28pt`，不向列表插行），Esc 或失焦还原。左缘统一 `18pt`（导航图标 / 会话标题 / 分组名 / 工作区），右缘统一 `210pt`（行尾读数 / 标题栏按钮）。底部固定中性单色的「设置」（⌘, 悬停显形）。成功 / 信息回执不弹浮层：动作控件用自己的图标短暂变成对勾或感叹号（`ActionFlash`，约 1.4 秒后还原），复制类动作用 `ActionFlashIcon` 原地替换 `doc.on.doc`；后台生成完成在会话行尾点一颗未读圆点。只有错误与「现在不能做」的阻塞警告仍由窗口左下角的 `FloatingNoticeToast` 承担。
- **顶栏与版面语法。** 七个控制台页面的页头都收进 macOS 原生 unified toolbar：页名 + `24pt` 玻璃状态胶囊作为 principal 槽（原生在 detail 列居中），页面动作与全局状态簇在 trailing；状态簇没有胶囊外壳：引擎电源、下载进度圈与铃铛静止时只留状态图形，悬停才浮出操作或摆动。概览/模型/引擎/日志/设置/画廊共用顶部留白 `16pt`、左右留白 `20pt`（窄窗口 `< 900pt` 收紧至 `16pt`）、底部留白 `20pt`、区块垂直间距 `14pt`、卡片圆角 `16pt`（`DS.Radius.card`），宽屏内容统一收在 `1180pt`（`dsPageColumn()`）内。模型、引擎、日志、画廊这类右端动作多的页面把低频动作收进「…」，保证 toolbar 在窄窗口仍只有一条。
- **动效与外观。** 外观统一收敛为「跟随系统 / 日间 / 夜间」三档原生实色分层表面与 1px 描边，不再使用材质模糊或双套皮肤分支；侧栏展开/收起交由系统 `NSSplitViewController` 原生驱动，`accessibilityReduceMotion` 下关闭位移动画。顶栏里的连续动效（引擎呼吸点、启动转圈、下载环游、未读铃铛）一律按时间取相位重画，不用 `repeatForever`：无限 SwiftUI 动画会把 AppKit 的 toolbar item 布局一起带上同一条曲线，整组状态图形会沿对角线持续漂移。
- **边框预算。** 每个屏幕只有页面级卡片带容器描边（1px `DS.line`），并且每张卡最多一处强调描边（选中 / 错误）。卡片内部的分组用底色（`dsWell`）、留白和 `DSDivider` 表达，不再使用带描边的子卡；状态 chip、Tag、图标砖、缩略图不加描边，只有输入框、分段控件与页面级按钮等「可操作边界」保留 1px。嵌套表面遵循同心圆角：内层 = 外层 − 内缩（例如 16 的卡内缩 7 后取 9）。

## 控件

- 控件优先使用原生 SwiftUI / AppKit 原语：分段控件（`NativeSegmented` / `AppearanceSegmentedControl`）直接转发至系统 `Picker(.segmented)`；卡片表面在「玻璃」外观下使用原生 `.regularMaterial` + 1px 描边，「纯净」外观下使用实色分层 + 1px 描边。
- 可点击 / 可悬停的卡片表面使用 `dsSurface(..., hoverable: true)`，悬停时轻微提亮并加深边框。
- **模型卡内的动作按钮**采用 ZCode 紧凑次级描边按钮（`Radius.sm` = 6pt）；正在使用的模型卡以
  「使用中」徽标和强调色边框标记，不再整块叠色。
- **行尾动作只在悬停时显形。** 常驻垃圾桶 / 常驻菜单会让每一行历史都顶一个动作标记，和行尾
  的时间读数抢注意力。侧栏会话行悬停时时间淡出、同一位置淡入「…」菜单（`Menu` 与右键
  菜单共用同一组动作）；对话页的「…」弹层继续用 `RowDeleteButton`，行宽不变。
  两者都与行按钮平级（`ZStack`），塞进行按钮的 label 里点击会被外层按钮吞掉。
- **下拉菜单触发器**通过 `DSMenu` 包装 `.menuStyle(.button)` + `.buttonStyle(.plain)`，
  保留图标与文字原色，外层由 `DS.rect` 填充与 1px 描边承载。

## 页面

- **概览。** 区分「运行中」与「待机（无引擎启动）」两套布局，并在宽屏 / 全屏下将多栏 bento
  内容列放宽至 `1480pt`、按视口高度弹性展开主区，避免全屏缩成居中孤岛。
  - **运行中（实时遥测）：** 按视口高度固定一屏（窗口过矮时退回滚动）。页头（页名 + 引擎 /
    端口 / 阶段胶囊 + 切换模型 / 停引擎）→ 5/12 当前模型卡（引擎官方图标、模型名、量化 /
    体积、引擎色上下文条）与 7/12 三格读数（平均解码 / 首字延迟 / 预填充，无样本时隐藏
    趋势角标与彩色假柱）→ 64% 主列上下五五分成：上半是 60 秒曲线，下半是定长 5 条
    （宽屏 6 条）的最近请求表（可按 chat / openai 筛选，行内一键复制摘要）；36% 右栏是
    接口卡（两行 endpoint 用发丝线分隔）与引擎 2×2 发丝分隔实时读数。垂直留白只随视口
    高度变化，侧栏显隐不改页面上下位置。
  - **无引擎启动（待机启动台）：** 页头保持轻量（页名 + 状态胶囊 + 模型 / 引擎快捷入口，
    不再与下方重复摆两颗启动键）→ 顶部待机主卡（引擎官方图标、待机状态、当前选中模型与
    量化 / 体积 / 上下文上限 / 推理特性 + 唯一主操作「启动引擎」与「切换模型」，异常时附
    错误条与查看日志）→ 60% / 40% 双栏 bento：左栏为独立紧凑的「上次运行」摘要卡与可直接
    点击切换的「本地模型」快选列表；右栏为始终在线的「接口」卡与全部展示真实硬件信息的
    「运行环境」卡（端口 / 芯片 / 统一内存 / 可用磁盘 + 已安装引擎一键切换）→ 紧凑最近请求条。
  - 窄版自动折成单列。接口每行保留一键复制地址，右键给出 curl / Python 片段（模型 ID 取
    当前模型），标题旁的闪电按钮发一条真实测试请求；「最近客户端」按会话表里的 `User-Agent`
    聚合，内置对话登记为 `flashCat`。首次使用（缺引擎或缺本地权重）时页头下出现三步清单：
    装引擎 → 下模型 → 启动，可关闭。曲线、上下文进度与引擎徽标统一取激活引擎的识别色，
    换引擎时数据色跟着换。皮肤切换在设置 → 通用里，不占页头。
- **模型。** 页头下面是横向排列的引擎切换按钮与当前引擎模型目录路径（可复制 / 在 Finder 中打开）；
  切换引擎只换下方列表内容，选中的引擎不随活动引擎变化。内容分「已安装」与「推荐」两段
  （无推荐时不展示推荐段），已安装行给「使用 / 使用中」，推荐行给「下载」，两者都带量化 · 体积 · 内存下限。
  超宽窗口内容列仍由 `dsPageColumn()` 收在 1180pt。
- **引擎。** 页头「引擎」+ 已安装 / 运行中计数与检查更新；卡片只留更新与主操作，
  配置与删除收进悬停时显形的「…」菜单。
- **日志。** 页头（来源 + LIVE / PAUSED + 复制 / 打开 / 暂停 / 清空），第二行是
  来源、级别与搜索；搜索命中在行内高亮，详情同样高亮；控制台头只留 LIVE 与行数。
- **设置。** 宽版左侧分区（通用 / 模型来源 / 接口 / 对话 / 关于），窄版折成分区下拉；
  右侧只显示当前分区。通用里给出三档色彩模式（「跟随系统」/「日间」/「夜间」）与「主题色」
  （默认图标橙，6 个预设 + 系统取色器；只换强调色家族，基底、状态色与引擎色不跟随）；
  接口分区写明两个本机接口始终启用；关于页可检查 flashCat 自身更新。
- **画廊。** 页头（图片 / 视频计数 + 选择、刷新、打开文件夹）+ 分段与搜索；视频封面标时长，
  选择模式可全选、批量导出到指定目录，或确认后批量删除（索引与落盘文件一起删）。

## 对话

对话页按 ZCode v4 的「轮」阅读语义重写；输入卡与壳层沿用原设计。

- **转录单位是轮，不是消息。** `ChatTranscriptView` 先用 `ConversationTurnBuilder` 把扁平的
  `ChatMessage[]` 折成 `ConversationTurn`：一问 + 它下面的 assistant 工作。`LazyVStack`
  只按轮懒加载，已结束的轮通过 `ConversationTurnCache` 按消息指纹缓存，流式 token 只重算
  最后一段。
- **工作历史。** assistant 的思考与工具调用按发生顺序排在工作历史里。运行中整轮展开、顶部
  不显示耗时；正常结束后默认折成「已工作 N 秒」，最终正文始终留在折叠区外；被停止 /
  没有最终正文时强制展开，状态显示「已停止」，不带耗时。历史里每段思考、每条工具调用各自
  可展开，展开状态只属于当前会话 UI，不落盘。
- **思考块。** 收起态一行：`思考 持续了 N 秒`；运行中显示扫光「正在思考」+ 最后一行非空
  文本（只排尾巴，不整段重排）。展开后左侧 2pt 竖线、正文最高 240pt 内部滚动，流式时
  自动贴底并带上下渐隐。
- **工具卡。** 收起是一行「图标 + 动作（读取 / 写入 / 搜索 / 技能…）+ 路径 / 参数 + 状态」；
  展开后参数与结果用等宽文本。技能调用单独一张卡：`技能 <name>` + 原文输出，卡内最高
  140pt 滚动。连续只读工具按 ZCode 的 Explore 聚合：收起是一行「查阅 N 项」，展开
  仍是逐条工具行；相邻只读批次会合并。
- **用户消息。** 右对齐实色气泡（`DS.surface` + 1px `DS.line`，圆角 14 / 右上 5），不再是
  强调色玻璃；正文 15pt / 行距 3。附件、图片、首尾帧与参考素材仍在气泡上方。
- **助手正文。** 不套气泡、不再逐条显示模型身份行；模型名 / tok/s / tokens / 首字收进
  正文下方操作行的读数里。正文用 `StreamingMarkdownView`，图片、视频、图注与 seed 复制
  沿用原逻辑。复制 / 分支 / 重新生成仍是悬停或最后一轮常显。
- **运行反馈。** 运行中的轮底部显示 Orbit 圆点 + 扫光「工作中」+ 连续计时（`3 分 51 秒`），
  350ms 后才出现，避免快速回答闪一下。
- **轮次导航。** 转录左侧有一条 22pt 宽的轮次条：每一问一根小横条，悬停起峰并给出首行
  预览，点击滚到那一轮；轮次少于 2 条时不显示。滚动时按视口内第一轮高亮，回到底部
  时高亮最后一轮。
- **文件变更胶囊。** 输入卡上方居中显示「N 个文件变更」，点开列出本会话成功写入 / 复制 /
  移动 / 新建 / 删除的文件；没有变更时不占高度。
- **滚动。** 保留按会话记忆与贴底跟随；内容长高时只有本来就贴底的人才跟随，历史收起导致
  内容变矮时补一次定位。滚离底部浮出 32pt 的「回到最新」圆钮。消息层不再加渐隐 mask，
  交给滚动视口原生裁剪。
- **布局。** 内容列仍由 `ChatColumn` 控制（默认 744pt，可拖宽），每轮间距 28pt，列内左右
  32pt，底部 44pt 让最后一行不贴输入卡。输入卡、文件变更胶囊和转录共用同一条列。
- **新会话。** 空态是品牌呼吸 + 时段问候 + 一句 3.8s 轮换的示例 + 三个按模型能力过滤的
  文字入口（点击只填草稿，不发送）。空态内容与输入卡作为一组在页面居中；首条消息发出后
  欢迎块淡出、输入卡移到页脚。轮换与光晕只动 opacity / transform，reduceMotion 下静止。
- **输入卡正文。** 固定使用 `DS.text`，不随思考等级换色；思考等级只染自己的图标与文字，
  插入点保持主题强调色。

## 插件侧栏与 Agent

- **侧栏接管。** 内置 Workspace Organizer 启用时，标题区是「任务列表」+ 搜索 + 筛选；
  新建会话放在项目行上。项目行不再有折叠箭头，点击项目行或普通对话行折叠 / 展开任务区；
  悬停项目行出现「新建会话」与「更多」，更多里提供置顶 / Finder / 从侧栏删除
  （只移除视图归属，不删任务与磁盘目录）。
  项目行 28pt、任务行 28pt，每个项目先铺 4 条再给「显示更多」；置顶项目排在最前。
  折叠项目与「显示更多 / 收起」都走 0.28s 的高度动画：外框高度插值、内容按上沿裁切，
  行随高度逐行露出 / 收回，下面的分组同步滑动；不用条件插行，避免整块行瞬间出现。
  动画期间内容保持挂载、结束后释放；`accessibilityReduceMotion` 下直接切到终态。
  最后是固定语义的「普通对话」，它也能从行内新建会话。任务行右键除置顶 / 改名 / 删除外
  多一个「移动到项目」。停用插件或 provider 故障时立即回退到 `ChatThreadSections` 的时间
  分组，工作目录与归属仍保留在 Host。
- **两条根。** `ChatThread.workspaceID` 是用户打开的工作目录路径，nil 表示 APP 托管的
  对话根，侧栏显示为「普通对话」。它随 `chat-history.json` 落盘；`ChatHistory.save`
  重建线程时显式继承旧值，旧历史缺键解码为 nil。`workspaces.json` 只存用户主动打开过的
  工作目录列表；插件开关与排序在 UserDefaults（`plugins.workspaceOrganizer.*`）。
  没有工作区根、没有子目录扫描、没有重新扫描。新任务从标题栏铅笔菜单明确选择作用域：
  当前工作目录、普通对话，或打开一个工作目录并直接建任务；项目行的 + 也走同一个
  `NSOpenPanel`。旧 `workspaces.json` 的 `rootPath` 会迁移成一个工作目录，扫出来的子项目
  不再自动成为项目；失去归属的任务留在「普通对话」，消息不丢。
- **插件中心（设置 → 插件）。** 两张卡：任务列表、工具箱。每张卡只做启停与「详情」；
  设置内全页详情，不带根目录 / 重扫 / 项目清单。任务列表负责工作目录与普通对话；
  工具箱负责工具、权限与工具管理。
- **工具箱。** 内置文件原语（list/read/search/write/copy/move/mkdir/delete）与六个
  `tool.*` 元工具。详情页按自定义 / 内置 / 工具管理列出全部工具，支持启停、编辑、复制、
  删除与恢复内置；参数、步骤、权限都是可编辑数据。工具配方只允许原语与
  `filter.extensions` / `template`，不能引用元工具。
- **Agent 对话。** 当前会话有 `workspaceID` 且工具箱启用时，`ChatRunner+Agent` 从
  ToolboxRuntime 取当前工具表，多轮执行。读取自动，写入/移动/删除弹 `ToolApprovalSheet`；
  自定义配方的批量写入按本次执行审批。路径相对工作目录，规范化 + 符号链接检查后拒绝越界。
  工具卡展示调用名、路径与结果摘要；输入卡不重复项目名或引擎能力。
  引擎能力只在内部选择线格式：`.toolUse` 取自已安装 pack 的 manifest（内置描述符只做兜底；
  Splash 1.6 起按版本补上，1.6 解析 Qwen/GLM，1.7.2 起解析 Inkling），支持时走原生
  `tool_calls`，否则走文本协议。原生路径把工具 schema 作为 `tools` 下发，引擎负责把模型
  标签翻译成 OpenAI 结构；只有引擎不解析时，文本协议才从正文里辨认这些方言。
  文本协议按标记认方言，不跟引擎绑定：`tool` 代码块 / `<tool_call>` JSON（本应用与 Hermes）、
  Qwen3 的 `<function=…><parameter=…>` XML、Inkling 2 的
  `<|message_model|>…<|content_invoke_tool_json|>` 帧、Mistral 的 `[TOOL_CALLS]`、
  Llama 3.x 的 `<|python_tag|>`。引擎没把原生标签翻译成 `tool_calls` 时，这些内容会
  原样落进正文，解析后按同一个工具流程执行并从可见正文里摘掉。
- **对话里更新工具。** `tool.create / update / delete` 也走同一个审批弹层：创建/修改展示
  定义预览，删除展示影响；批准后写入 ToolStore 并热注册，下一轮即可调用。工具定义不执行
  任意脚本；Shell 与网络关闭。
- **边界。** 插件只提供结构化侧栏 / 工具描述，不加载任意 SwiftUI 或 WebView；写盘只有
  「允许本次 / 拒绝」（不记忆「始终允许」）。

## 画廊

- **第七页。** 侧栏「对话」之后是「画廊」（`flask`；英文界面叫 Gallery），页头下面是实色
  分段在「图片 / 视频」之间切换。两个库都只认 assistant 消息里落盘的结果，
  用户拖进输入卡的底图与首帧图不会混进来。
- **连续滚动。** 网格按可用宽度排布（`DSAnimatedGrid`），全部作品由滚动承载；
  封面按目标像素异步解码后进 `ImageThumbnailCache`，主线程不碰原图。
- **详情。** 点开进 `GalleryDetailSheet`：图片看大图，视频用 `VideoPlayer` 原位播放；
  旁边列出模型、尺寸、步数、seed 与提示词，提示词可复制，也可以带着 seed 回填到输入卡再画一次。
- **两条生成链路。** 图像走 `ImageClient`（SSE 进度 + 最终图），视频走 `VideoClient`
  （SSE 进度 + 帧数据，mp4 在后台线程编码；发出前先按 RGB 体积预检载荷）。两者与
  对话里的画图共用同一套阶段文案和占位位置。

## 键盘策略

应用采用**声明式 SwiftUI 快捷键 + 命令行互补**的策略，保留安全、无侵入的系统菜单与焦点内键盘操作：
- **允许的声明式快捷键**：系统菜单栏命令（`⌘K` 命令面板、`⌘1`–`⌘6` 切换对话/画廊/概览/模型/引擎/日志、`⌘,` 设置、`⌘N` 新建对话、`⌃⌘S` 折叠边栏）、命令面板的方向键/回车/Esc、以及搜索框和弹窗的 Esc/回车提交。
- **仍然禁止的做法**：不允许在 `Sources/FlashCat` 注册全局或局部 `NSEvent` 键盘监听（`addGlobalMonitorForEvents` / `addLocalMonitorForEvents`），避免干扰系统输入法或全局快捷键管理器；`override func keyDown(with:)` 依然只允许出现在 `UI/Features/Chat/ChatComposerField.swift`（负责回车发送、⇧回车换行、Escape 停止生成，并在 `hasMarkedText()` 组字期间交回 AppKit）。
- 这两项边界由 `LocalizationTests.testNoInAppKeyboardShortcutsRemain` 与 `testReturnKeyIsOnlyHandledByComposer` 持续守卫；批量自动化与脚本效率继续由 `flashcat` 命令行承担。

## 状态与数据流

- **单一状态源。** `AppState`（`@MainActor`，`ObservableObject`）持有全部可变状态：
  引擎、模型、会话、下载、设置、外观、侧栏。视图只读，不缓存副本。
- **没有快照协议。** 页面直接订阅 `@Published`；引擎指标统一按 1 秒轮询，预填充
  不再提速到 0.4 秒——概览里的解码曲线、预填充格、hero 平均都只每秒变一次。
  只是普通状态变化，不经过 JSON 序列化，也不存在「快照与实时流谁领先」的问题。
  空闲时**不**降频：隔秒轮询会把累计计数器的差分窗口从 1 秒拉成 2 秒。
- **每个指标格只有一个 owner（1.5.4 起）。** 取数口径全部收在 `AppState` 的
  owner 表（`decodeReading` / `averageDecodeReading` / `menuBarDecodeReading` /
  `prefillReading` / `ttftReading` + `MetricOrigin` / `TTFTReading`），hero、
  60 秒曲线、「最近请求」逐行、菜单栏从同一组
  函数取数，数值与角标同源；以前 hero 走网关、预填充格走引擎、菜单栏引擎优先，
  同一页两处数字天然对不上。分工是：
  - **曲线 / 当前速度**（`decodeReading`）owner = 网关按请求打点，只认 LIVE；
    应用内对话也注册在网关里。引擎的 `LAST` / `AVG` 不参与当前速度，只有网关
    没有在跑会话（客户端直连引擎端口）时才用引擎的 `.live` 计数兜底，且要求
    `activeRequests > 0`；网关读数超过两拍未刷新同样降级到引擎兜底。
    收尾后**不**再挂上一请求的终值：曲线冻结在最后一个采样点，角标说「已冻结」。
  - **hero 大数字**（`averageDecodeReading`）owner = 网关按会话累计的
    「模型启动以来平均」：分子是生成 token，分母是首 token 到末 token 的解码
    时长，不含 TTFT / 排队 / 空闲。换引擎、换模型或引擎重启时累计量清零。
    角标写 `AVG`；没有网关样本时才退回引擎自己的 `.lifetimeMean`。
  - **采样节拍固定 1 秒**：曲线的点、当前速度、预填充格、hero 平均都在同一拍
    发布，不因 SSE 分片或预填充 chunk 而「立即变化」。
- **生命体征仍由引擎上报，并自证粒度。** 上下文上限 与 `SESSIONS`
  （`activeRequests`）读引擎 status，卡片说明标明「引擎」。预填充
  按请求实测，优先级写死在 owner 表里：**引擎 `timings`** →
  **网关 TTFT 口径** → 引擎的 `LAST` / `AVG`。`timings` 是 llama.cpp 口径的
  一块（`prompt_n` / `cached_n` / `prompt_ms`），mlx-serve 在**流式末片与
  非流式正文里都带**，所以分子分母都是引擎量的，不依赖传输方式；网关口径只在
  流式响应上成立（非流式回来时预填充早就结束，唯一的「首字时刻」是整段回答的
  收尾）。两种口径都只算**真正前向**的量：`promptTokens − cached_tokens`，
  前向不足 128 token 的样本一律不报——命中缓存后剩几十个 token 时耗时由缓存
  恢复的固定开销主导，报出来的三位数既不是算力也不是缓存速度。概览按
  `LIVE` / `LAST` / `AVG` 显示：`LIVE` = 此刻真的在预填充（只有引擎量得到）；
  `LAST` = 最近一次完成的预填充（「网关 · 最近一次预填充实测」），客户端绕过
  网关直连引擎端口时才回落成引擎的上一请求值；`AVG` = 引擎真的累计过的开机
  以来均值（mlx-serve 的 `prefill_tokens_total / prefill_time_seconds.sum`）。
  三档都没有时才画「—」。
  `LIVE` 的预填充值是最近约 1.2 秒（1~2 个 chunk）的窗口速度，不是整轮请求的累计平均。
- **首字延迟格（`ttftReading`）优先引擎、网关兜底。** 引擎 status 有正样本时
  用它（splash 是 `ttft_ms.p50`，mlx-serve 是直方图均值，MTPLX 是上一请求值）；
  引擎没有这个字段（oMLX）或首个请求之前还没样本（splash 报 0）时，
  退回网关逐请求量到的最近一次首字（`firstTokenAt − startedAt`，只对流式成立）。
  概览与菜单栏同读这一格：没有正样本时画「—」，0 不算「首字很快」；概览在
  网关来源时标 `LAST`，不冒充 p50。引擎停止时整格归零，不留下停掉前的读数。
- **缓存命中率格**（`CACHE`）owner = 网关按代累计：分子是 usage 里的
  `cached_tokens`，分母是同一批请求的 `prompt_tokens`，**按 token 加权**而不是
  各请求命中率的算术平均——一段 100K 的上下文命中 95%，比十次 1K 的冷请求更能
  代表缓存效率。只统计真的收到 usage 的请求（客户端没开
  `stream_options.include_usage` 时没有这个字段），窗口是会话表最近 ≤32 条；
  换引擎 / 换模型 / 重启时 `epoch` 翻代，读数从「—」重新等样本。网关一个带
  usage 的请求都没有时（客户端绕过网关直连引擎端口），退回引擎自己报的开机
  以来比值：mlx-serve 的 `prefix_cache_tokens_total / prompt_tokens_total`、
  MTPLX 的 `lifetime.cached_tokens_total / lifetime.prompt_tokens_total`、oMLX
  的 `total_cached_tokens / total_prompt_tokens`（它的 `cache_efficiency` 是
  百分数，统一走原始计数器，少一套单位）。两个口径都是累计平均，角标只有
  `AVG`；0% 是合法读数（有样本、一次都没命中），「没样本」才画「—」。
- **菜单栏读数条只留三格：解码 / 首字 / 预填充。** 面板没有概览的说明文案，
  所以角标直接标在格子里，取数仍走 owner 表：解码有实时读数时用
  `decodeReading`（`LIVE`），空闲时退回 `menuBarDecodeReading` 里的模型启动
  以来平均（`AVG`）——面板只有一格，不能像概览那样把实时曲线和大数字分两处
  摆，但也不把平均冒充成当前速度；首字走 `ttftReading`；预填充走
  `prefillReading`（`LIVE` / `LAST` / `AVG`）。内存占用不再占这一条：它是
  一次性快照，不是速度类读数，和「这台模型多快」不在一个问题上。
- **「最近请求」每行的速度同样是按请求的实测值。** 已结束的行读引擎 `timings`
  的 `predicted_n / predicted_ms`；没有 `timings` 的引擎退回网关按分片到达时刻
  估的窗口，且必须真的观测到解码跨度（首片到末片 ≥ 0.2 秒）。两样都没有就画
  「—」：非流式响应的正文一口气回来，网关手里只有一个到达点，拿窗口下限
  （0.35 秒）去除会把 14 155 token 的回答读成 40 443 tok/s——那正是「几万
  tok/s」的来历。单点会话同样不进 hero 的累计均值。
- **动作即方法调用。** 导航 `state.section = .models`，启停 `state.toggleService()`，
  换模型 `state.applyModelFromAnyEngine(id, engine:)`，下载 `state.downloadModel` /
  `state.downloadShared`。确认类交互由 `AppState` 持有（`confirmingModelSwitch`、
  `pendingLibraryUse`、`pendingEngineInstall`），壳层只负责画对应弹窗。
- **流式输出就是消息增量。** `Chat.send` 在回调里直接改最后一条消息的 `content`
  与 `reasoning`；SwiftUI 按需重绘该行。没有 token 级 IPC，也没有第二个文本通道。
- **引擎差异只来自 descriptor。** 名称、强调色、端口、切换方式、能力位都读
  `id.descriptor`；页面不按引擎 id 分支。新增引擎不需要改界面。

## 视觉语言

- 基底是原生实色分层：浅色 `window #F6F8FC` / `canvas #F2F4F8` / `surface #FFFFFF` /
  `sidebar #F2F4F8`，夜间 `#111420` / `#0E111B` / `#1A1F30` / `#0E1220`，1px 发丝描边；
  窗口 chrome 全部归 macOS，不自绘圆角 / 投影。
- 强调色默认取应用图标：文字 / 图标 `#C23608`（夜间 `#FFB067`），填充 `#FF862F`
  （夜间 `#FF8A3D`），软强调 12% / 20%，橙底前景 `#2A1A12` / `#1B130E`；图表兜底
  `#F26B1D` / `#FF8A3D`，次级数据 `#FFB861` / `#FFC98F`。状态色只用于状态；主动作仍是
  高对比墨块（`DS.ink`），概览的启停按钮例外：运行中是红色玻璃，停止时是绿色玻璃。
- 主题色可自定义：设置 → 通用 → 主题色，6 个预设 + 系统取色器，默认图标橙；只换 accent
  家族，基底、状态色、引擎识别色、模型家族色不变。自定义种子保留色相，浅色压深到
  ≥4.5:1，夜间提亮；软强调 = 填充色 12% / 20%，橙底前景按对比度自动选可可 / 黑 / 白，
  次级数据同色相提亮。
- 字体沿用系统 SF Pro / PingFang；标题 20pt bold、KPI 28pt bold、正文 13pt、
  卡片标题 13.5pt；数字用 tabular，地址 / 代码用等宽。
- 圆角层级：胶囊（状态 / 分段）/ 16（卡片）/ 22（窗口底）/ 10（控件）/ 8（小格）。
- 外观由 `ThemeController` 驱动：跟随系统时将 `window.appearance` 交还 macOS（`nil`），
  固定日间/夜间时直接设到主窗口上，让原生工具栏、侧栏、`sheet` 与 `alert` 自动继承。
  主题色由同一控制器持有 `ThemePalette`，`DS` 的 accent token 从 `ThemeRuntime` 取；
  换色时 bump `paletteRevision`，`AppState` 桥回 `objectWillChange`，页面、工具栏与
  菜单栏面板一起重绘。
- 侧边栏是 `NavigationSplitView` 的原生侧栏材质 + 自绘行：头部、会话行与底栏
  都不画自己的背景；底部「设置」按钮保持中性单色。
- `BackgroundSurface` 只负责窗口兜底边角色；窗口保持不透明，避免整窗离屏混合。
- 跟随系统时 `ThemeController.systemIsDark` 是 `@Published`，系统换肤通知
  （`AppleInterfaceThemeChangedNotification`）一到就重解并立即重绘。
- 超宽窗口下七个控制台页面仍收在 `DS.Layout.pageMaxWidth`（1180pt）内居中，不在大屏上
  横向拉满。
- 引擎识别色仍是页面上唯一的数据色：概览曲线、上下文进度与「引擎实测」角标取激活
  引擎的颜色；引擎图标保留官方的原始配色。
- 窗口 chrome 归 macOS：红绿灯、阴影、菜单栏都是系统画的；侧栏顶部 44pt 给红绿灯，
  内容从窗口最顶端开始排版。唯一的例外是侧栏折叠按钮的图标内容——位置与收起动画
  仍由系统 toolbar item 承担，只把里面的玻璃胶囊换成设计系统的幽灵按钮。

## 交互约定

- **一次只做一件事。** 换引擎、换模型、安装引擎、下载模型都有单一进行中的状态，
  按钮在冲突期间禁用而不是排队；失败原因走左下角浮出的通知。
- **不可逆动作先确认。** 删除模型、删除运行时、删除对话、切换模型（会卸载权重）都先弹确认。
  删除对话的确认由壳层统一弹出（`AppState.pendingThreadDelete`），侧栏与对话页两个入口
  只是把要删的那条挂上去，确认后才真正落盘。
- **等待必须可解释。** 启停、换模型、安装、下载都显示阶段文案与进度，
  不靠一个转圈。
- **鼠标可达。** 页面跳转、启停引擎、新对话、下载中心、模型广场与外观切换都收在
  命令面板或标题栏按钮里；删除/确认弹窗的按钮都靠点击。键盘效率由 `flashcat`
  提供，界面本身不再注册快捷键。

## 边界

- **视图不取数、不写盘。** 网络请求、进程、文件与持久化都在 `AppState` /
  `FlashCatKit`；视图只调用方法。
- **视图不假设 Swift 内部实现。** 页面之间不共享视图状态；跨页面的东西
  （当前引擎、当前模型、下载任务）都从 `AppState` 读。
- **不绕过 `AppState` 直接改 `EngineStore` / `ChatHistory`。** 例外只有配置面板
  保存调优参数这类 `AppState` 没有包一层的动作。

## 已知限制

- **没有界面自动化测试。** 七个页面的渲染与弹窗开合靠手工回归；`FlashCatTests`
  只覆盖壳层的纯函数（日志切片、进程树、快照数值清洗），外加一条禁止快捷键
  回流的源码守卫。
- **Markdown 渲染是保守实现。** 支持标题、段落、围栏代码、引用、有序/无序列表、
  表格与行内语法；嵌套列表、脚注与 HTML 原样显示。
- **超长对话仍是一次性重排。** `LazyVStack` 只实例化可见行，但流式期间最后一条
  消息每帧重解析 Markdown；八千字回答的尾段成本仍是 O(n)。
- **工具首期只做配方。** 没有外部工具脚本、脚本沙箱、工具市场或「始终允许此项目」的写盘记忆；
  工具定义可编辑、可删除、可恢复内置。Agent 工具不依赖引擎声明：支持 `.toolUse` 时走原生
  `tool_calls`，否则走文本协议兜底。
