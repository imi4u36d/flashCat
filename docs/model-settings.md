# 模型设置

状态：四个引擎都已实现 · 2026-12-09

## 前提：flashCat 只按单模型使用

四个引擎里只有 oMLX 与 MLX-Serve 的 manifest 标了 `multiModel`，但 flashCat 一直
是**一次只服务一个模型**：

- Splash 与 MTPLX 标的是 `singleModel` + `modelSwitch: restart`，换模型即重启进程。
- MLX-Serve 的启动参数写死 `--max-resident-models 1`。
- oMLX 虽然能多模型驻留，但 `prepare_model_locked` 在热切换时先 unload 旧模型再
  load 新的（`runtime.rs`），所以实际也只有一个。
- 界面只在 `loadedModels` 里查「这个模型是否已加载」，从不做多模型并存的判断。

这个前提让设计简单很多：**「引擎设置」和「模型设置」在用户心智里是同一件事**，
不必解释进程模型。oMLX 的多模型能力（多份权重同时驻留、`is_pinned` 常驻、
`is_default` 默认模型）因此**不进入 flashCat 的界面**——用户看不到也用不上。

## 目标

让「模型」不只有权重和路径，还能有它自己的设置。试点先做 oMLX 与 Splash，
但两者走的是**两条不同的路**——这不是取舍失误，而是上游能力的真实差异：

| 引擎 | 每模型设置的载体 | flashCat 怎么接 |
| --- | --- | --- |
| oMLX | HTTP admin API，持久化在 `~/.omlx/model_settings.json` | **直接读写上游**（方案 A） |
| Splash | `splash serve` 的启动参数 | 构建期 dump 进 pack 的 `manifest.json`，应用按模型拼 argv |

oMLX 先做，因为它**不需要改 pack、不需要重新发版**就能上线；Splash 要等下一次
pack 发布。

## 什么属于模型，什么属于进程

单模型不代表所有设置都该按模型存。分界是**这个设置属于进程还是属于权重**：

| 属于进程（引擎页） | 属于权重（模型页） |
| --- | --- |
| 端口、host、API key | 上下文窗口 |
| 队列长度、并发数 | 思考开关 / 预算 |
| SSD 缓存目录与配额 | 投机解码（DFlash / MTP） |
| 内存上限、ANE 开关 | 允许模型自带代码 |
| 日志级别 | 别名、隐藏 |

Splash 的 43 个 `serve` 选项里只有 6 个跟模型有关
（`--max-context`、`--max-memory`、`--idle-release`、`--language-only`、
`--loop-adapter`、`--weights`），其余 37 个全是进程级：一个进程只有一份端口、
一个队列长度、一份 SSD 缓存目录。这些**不能**按模型存。

重排前的引擎设置面板把两者混在一个列表里——「落盘前缀缓存」是进程级的 SSD 配额，
但它和模型的 PLE 表预算并排显示。现在引擎页只留进程级旋钮，模型级设置收进模型页
行内展开的「模型设置」弹窗，这条线在界面上是可见的。

## 采样参数不在这里（重要）

**每模型的采样默认值在 flashCat 里是死字段**，四个引擎都是。上游的解析顺序是
「请求 > 模型设置 > 全局默认」（oMLX `server.py` 的 `get_sampling_params`），
而 flashCat 的两条路径都**每次都发采样参数**：

- `chat.rs` 无条件发 `temperature` / `top_p` / `top_k` / `min_p` /
  `presence_penalty` / `repetition_penalty`
- `gateway.rs` 用 `unwrap_or(0.7)` 兜底，同样每次都发

所以请求里的值永远赢，模型上的值永远不生效。Splash 的 `--sampling-default`、
MTPLX 的 `--default-temperature` 是同一个「请求没设时才用」的语义，一样被盖掉。

唯一的例外路径是 oMLX 的 `force_sampling`（模型级或全局），它让模型设置反过来
压过请求——但 flashCat 从不发这个字段。

第一版抽屉里放了温度、Top P、Top K、重复惩罚、最大 Token 数五个字段，其中四个
是死的（`max_tokens` 只在用户设了全局上限时才死）。已全部移除，并在此记录原因。

要真正支持每模型采样，得让网关在请求没指定时**不发**该字段——那是改网关的发值
语义，波及所有走网关的客户端，属于独立的一个决定，不在本试点范围内。

## 为什么是方案 A（上游为唯一事实来源）

oMLX 的 `ModelSettingsManager` 把设置写在 `~/.omlx/model_settings.json`，并且
自带一个 Web 管理界面读写同一个文件。flashCat 如果另存一份，用户在上游界面改
了设置、flashCat 显示的却是旧值——这种分叉一旦出现就很难解释，而且用户无法判
断哪一份是对的。

方案 A 的三条依据，都在上游代码里核对过：

1. **接口本来就支持部分更新。** `PUT /admin/api/models/{id}/settings` 的请求体
   是 `ModelSettingsRequest`，用 `model_fields_set` 区分「没发这个字段」和
   「发的是 null」（后者表示恢复默认）。flashCat 只发用户改过的那几个字段即可。
2. **flashCat 已经在用这个接口。** `runtime.rs` 的 `apply_omlx_trust_remote_code`
   就是 `PUT /admin/api/models/{id}/settings`，只发 `trust_remote_code` 一个字段。
   通道、鉴权、错误处理都是现成的。
3. **读接口返回完整设置。** `GET /admin/api/models` 的每行都有 `settings`
   （`asdict(settings)`，全部 89 个字段）以及一组兼容性标记。

代价是要容忍字段缺失与版本差异：上游加字段时 flashCat 不认识就不显示，
上游删字段时读到的旧值忽略即可。这比维护一份会分叉的副本便宜。

## 上游已经把这件事做过了

两个上游各自实现了一遍，字段形状几乎一致——照它们做，不自己发明。

### oMLX：`jundot/omlx`

Web 界面的模型设置弹窗把 63 个可写字段分成 7 个区，每区有独立可见性条件：

| 区 | 标签 | 可见条件 |
| --- | --- | --- |
| `ms-profiles` | 配置档 | 非 diffusion |
| `ms-basic` | 基本设置 | **总是** |
| `ms-generation` | 生成默认值 | LLM / VLM |
| `ms-acceleration` | 加速 | LLM / VLM 且非 diffusion |
| `ms-memory` | 内存节省 | 同上 |
| `ms-advanced` | 高级设置 | LLM，或支持音频，或有外部引擎 |
| `ms-experimental` | 实验性功能 | 非 diffusion |

两条设计值得照抄：

- **每个字段有「默认」占位符**，而不是空输入框。用户能看出哪些是自己改过的。
  恢复默认的小链接只在当前值与默认不同时出现。
- **互斥用禁用而不是隐藏。** `vlm_mtp_enabled` 打开时，`repetition_penalty` 与
  `presence_penalty` 变灰、不可点，下面跟一句说明为什么。用户看得到功能存在，
  也知道为什么不能碰。

### Splash：`incoai/splash`

macOS 应用里 `LaunchOption` 就是一张声明式表，43 个选项分 6 区
（main 6 / memory 7 / cache 5 / network 6 / api 7 / requests 11）：

```swift
struct LaunchOption {
    enum Section { case main, memory, cache, network, api, requests }
    enum Kind { toggle / choice / text / folder / secret }
    let flag: String
    let title: String
    let help: String
    var requires: [Requirement] = []        // 缺什么才生效
    var warning: (ServeSettings) -> String? // 危险组合提醒
}
```

三条设计值得照抄：

- **`requires` 让选项灰掉而不是消失。** `--cache-dir` 标了 `requires: [ssdCache]`，
  SSD 缓存关着时它显示为暗色、开关拨到 off、**不传给服务器**——但用户看得到它
  在哪、缺什么。这比「启动前报错」体验好。
- **`warning` 是动态的。** `--host` 的警告函数检查 `apiKey == nil`，只在绑到
  `0.0.0.0` 而没设 API key 时出现。
- **按模型家族过滤。** `install/families.py` 的 `option_report()` 按每个家族的事实
  算出哪些选项对它无效（没视觉塔 → `--language-only` 无效；`quantizable != true`
  → `--weights` 无效），应用直接不渲染。上游文档原话：桌面应用只对「有这种权重
  的已安装模型」显示 `--weights`。

## 试点范围

### 第一步：oMLX（已实现）

**后端**，`src-tauri/src/engine/omlx_admin.rs`，三个 Tauri 命令
（`omlx_model_settings` / `update_omlx_model_settings` /
`reset_omlx_model_settings`）：

- `models(port)` → `GET /admin/api/models`，只取 flashCat 关心的字段：`id` /
  `display_name` / `model_type` / `loaded` / `thinking_default` /
  `preserve_thinking_default` / `reasoning_efforts` / `model_context_length` /
  `dflash_compatible`(+reason) / `mtp_compatible`(+reason) / `settings`。
  `is_pinned` / `is_hidden` / `is_favorite` 不取——多模型专属，见上文前提。
- `update(port, model, patch)` → `PUT .../settings`，**只发用户改过的字段**。
  返回里的 `requires_reload` / `auto_unloaded` / `auto_reloaded` /
  `reload_deferred` 全部透出：改了 `trust_remote_code`、`dflash_*`、
  `index_cache_freq` 或模型类型时，oMLX 会自动卸载并重载已加载的模型；界面忙时会
  **推迟**卸载（`reload_deferred`），此时设置已存盘但运行中的模型仍用旧参数。
- `reset(port, model)` → `POST .../settings/reset`。上游这条路由走的是同一套
  PUT 机制（`_apply_settings_snapshot` 展开 `**result`），所以响应形状一致，
  且 `scope` 覆盖全部可写字段——一次重置界面上显示的所有项。

**鉴权**沿用现有 `omlx_api_key()`（读 `~/.omlx/settings.json`）。注意
`skip_api_key_verification` 默认是 `false`，所以**默认是要鉴权的**；flashCat 的
manifest 没有传 `--api-key`，读到 key 时带上即可，没有 key 时靠回环免验证。

**界面**（`Models.tsx` 的 `ModelSettingsModal`），从模型行展开区的「模型设置」按钮
打开一个弹窗。两区：**基本设置**（别名、上下文窗口、允许模型自带代码）、**思考**
（思考开关、思考预算、预算开关）。保存与恢复默认在弹窗页脚；有未保存改动时页脚
左侧标出「未保存」。

上游有七区，这里只开三区。理由：63 个可写字段里 `qwen35_ane_prefill_*` 有 12 个、
`dflash_*` 有 8 个，全是模型家族专属，全摊给用户等于把上游的实验旋钮变成默认体验。
多模型专属的 `is_pinned` / `is_default` / `external_engine` / `prefill_helper_*`
也不显示——flashCat 一次只服务一个模型。

字段留空即「跟随默认」，输入框的占位符写「跟随模型」而不是空白，所以用户分得清
哪些是自己改过的。**只发用户改过的字段**：整份回传会把界面上没有的字段悄悄重置。

**`trust_remote_code` 已收到模型页一处。** 它原先同时在引擎级 `Tuning`
（`defaults_for("omlx")`，默认 `true`）和 oMLX 的每模型设置（默认 `false`），
而 `runtime.rs` 每次启动都推引擎级的值，用户改了模型设置会被覆盖回去。

引擎级那份已删掉，`sync_omlx_trust_remote_code` / `apply_omlx_trust_remote_code` /
`omlx_api_key` 三个函数一并移除（鉴权读取挪到 `omlx_admin.rs`）。理由不只是避免
互相覆盖：oMLX 上游本来就把 `trust_remote_code` 当每模型的安全开关
（`model_settings.py` 注释写着 "Security: opt-in per model"，issue #926）。

这是本次改动里唯一动到已有行为的地方：在引擎页关掉过这个开关的用户，升级后那个
开关会消失，要改去模型页。旧的 `engines.json` 里残留的键照常解码并忽略。

### 第二步：另外三个引擎（已实现）

新增 `src-tauri/src/engine/model_settings.rs`：一张四个引擎共用的设置表，每条
带它在该引擎上的 flag。**同一个概念在上游拼写不同**，这点最容易出错：

| 概念 | Splash | MTPLX | MLX-Serve | oMLX |
| --- | --- | --- | --- | --- |
| 上下文窗口 | `--max-context` | `--context-window` | `--ctx-size` | `max_context_window` |
| 最大输出 | `--max-tokens` | `--max-tokens` | `--max-tokens` | `max_tokens` |
| 默认推理强度 | `--default-reasoning-effort` | 无 | 无 | `enable_thinking` |
| 思考预算 | `--thinking-token-budget` | 无 | `--reasoning-budget` | `thinking_budget_tokens` |

flag 逐条抄自上游自己的 parser（Splash `serve_options.py`、MTPLX `cli.py` 的
`serve` 子命令、MLX-Serve 的 `--help`）。**拼错一个，引擎就在 argparse 阶段退出。**

某引擎没有的参数**不隐藏，而是灰掉并说明原因**——照 oMLX 自己界面的做法。用户看得到
这个能力存在、缺什么，而不是以为它不存在。

存储：`engines.json` 每个引擎一条 `modelSettings`（模型 id → 字段 → 值），与现有
`draft_assignments` 同一个文件、同一个模式。`build_launch_plan` 已经拿到选中模型
并读按模型的绑定，所以拼装点就在那里。值为 `null` 即删除该字段，回到跟随模型默认。

**生效时机不同，界面要如实说**：Splash 与 MTPLX 是 `restart` 引擎，换模型即重启，
所以值在下次启动生效；MLX-Serve 在加载模型时生效。oMLX 走它自己的 API，可能当场
重载，也可能因引擎忙而推迟。

原计划是让构建脚本把 Splash 的 40 个选项 dump 进 `manifest.json` 的 `options` 字段。
现在没走那条路：只有四项需要跨引擎统一，硬编码成一张四个引擎都认的表比引入新契约
字段更小，而且契约字段要等下一次 pack 发布才能用。等选项数量涨到需要元数据驱动时
再迁移。

## 不在本次范围内

- 每模型的采样默认值。四个引擎都做不到，原因是网关每次都发采样参数，见上文。
- oMLX 的加速与内存节省区（`dflash_*`、`mtp_*`、`turboquant_*`、ANE 调优）。它们
  确实能生效，但全是模型家族专属，且要等 `options` 元数据进来才适合逐个暴露。
- oMLX 的配置档（profiles）与 benchmark 最优设置（`GET /settings/optimal`）。
  两者都是上游已有的好功能，但属于「更多」而不是「补齐」，留到之后。
- oMLX 的多模型能力：`is_pinned`、`is_default`、多份权重同时驻留。flashCat 按
  单模型使用，这些不进入界面。
- 把 `hidden` 从前端 `useState` 挪到持久化。这是 oMLX 试点的一部分（上游有
  `is_hidden` 且持久化），但 Splash 侧需要单独决定存在哪。

## 已定的取舍

1. **默认显示「基本」与「生成」两区，其余折叠。** 63 个字段里 `qwen35_ane_prefill_*`
   有 12 个、`dflash_*` 有 8 个，全是模型家族专属；默认全摊开等于把上游的实验旋钮
   变成我们的默认体验。折叠的区在字段与默认值不同时显示一个标记，用户知道里面有
   改动。
2. **Splash 的每模型覆盖存 `engines.json`。** 与现有 `draft_assignments` 同一个
   文件、同一个模式（`models.rs` 的 `apply_draft_choice`），不引入新的存储位置。
   代价是这个引擎级文件会按模型变长；接受，因为它已经是按模型存东西的地方。
3. **引擎页同步重排，仍只放进程级设置。** 进程开关、启动参数、本地模型清单和运行时
   版本都收进引擎行内展开；模型级设置只出现在模型页行内展开的设置弹窗里。两页用同一条
   边界：权重相关的去模型页，端口、并发、缓存等留在引擎页。Splash 的 `options` 元数据仍未
   进 pack，所以这次没有把 43 个 `serve` 选项全部暴露出来。