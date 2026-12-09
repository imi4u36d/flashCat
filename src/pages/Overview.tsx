// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState, type ReactNode } from "react";

import { FamilyMark } from "../components/FamilyMark";
import { Icon } from "../components/Icon";
import {
  Button,
  CopyButton,
  EngineMark,
  IconButton,
  MenuDivider,
  MenuItem,
  Modal,
  Popover,
  PulseDot,
  Segmented,
  useClickOutside,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import {
  bytes,
  compact,
  copyText,
  cx,
  dateKey,
  displayModel,
  duration,
  gb,
  memory,
  modelQuant,
  stateLabel,
  tokens,
  tokensShort,
  uptime,
} from "../lib/format";
import { resolveFamily } from "../lib/modelFamily";
import type {
  ActiveProgress,
  ChatMessage,
  ChatThread,
  EngineThroughput,
  MetricsSnapshot,
  RequestRecord,
  RuntimeView,
} from "../lib/types";
import { threadHasContent, useApp } from "../store";

type Range = "7" | "30" | "all";
type RequestFilter = "all" | "chat" | "api";

/// How often the overview re-probes the engine for its instant-by-instant
/// reading while a request is in flight. The poller reports every second; this
/// keeps the numbers moving between its ticks without hammering the engine.
const LIVE_TICK_MS = 800;

export function OverviewPage() {
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const settings = useApp((state) => state.snapshot?.settings);
  const gateway = useApp((state) => state.snapshot?.gateway);
  const hardware = useApp((state) => state.snapshot?.hardware);
  const chat = useApp((state) => state.snapshot?.chat);
  const snapshotMetrics = useApp((state) => state.snapshot?.metrics);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const setPage = useApp((state) => state.setPage);
  const toast = useApp((state) => state.toast);

  const [metrics, setMetrics] = useState<MetricsSnapshot | null>(null);
  const [throughput, setThroughput] = useState<EngineThroughput | null>(null);
  const [range, setRange] = useState<Range>("all");
  const [filter, setFilter] = useState<RequestFilter>("all");
  const [menuOpen, setMenuOpen] = useState(false);
  const [powerBusy, setPowerBusy] = useState(false);
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const menuRef = useClickOutside<HTMLDivElement>(() => setMenuOpen(false));

  const engine =
    engines.find((row) => row.id === selectedEngineId) ??
    engines.find((row) => row.active) ??
    engines.find((row) => row.installed) ??
    null;
  const runtime = engine?.runtime;
  const running = runtime
    ? runtime.state !== "stopped" && runtime.state !== "failed"
    : false;
  const model =
    (selectedEngineId === engine?.id ? selectedModel : null) ??
    runtime?.model ??
    engine?.lastModel ??
    selectedModel ??
    null;
  const selectedRow = engine?.models.find((row) => row.id === model) ?? null;

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const next = await api.metrics();
        if (alive) setMetrics(next);
      } catch {
        // The first paint can race the meter; next tick recovers.
      }
    };
    void tick();
    if (!running) {
      return () => {
        alive = false;
      };
    }
    const timer = window.setInterval(tick, 1000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [running]);

  // The engine's own status is polled once a second, which is too slow for a
  // number the user watches move. Probe it directly while something is in
  // flight, and fall back to the polled snapshot the moment it goes quiet.
  const activeRequests = runtime?.activeRequests ?? 0;
  const busy = running && (activeRequests > 0 || (throughput?.waitingRequests ?? 0) > 0);
  useEffect(() => {
    if (!engine || !running) {
      setThroughput(null);
      return;
    }
    if (!busy) return;
    let alive = true;
    const tick = async () => {
      try {
        const next = await api.engineThroughput(engine.id);
        if (alive && next) setThroughput(next);
      } catch {
        // A probe that loses the race with a relaunch is not an error worth
        // showing; the next tick asks again.
      }
    };
    void tick();
    const timer = window.setInterval(tick, LIVE_TICK_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [engine?.id, running, busy]);

  const live: MetricsSnapshot = metrics ??
    snapshotMetrics ?? {
      samples: [],
      recent: [],
      active: [],
      usage: { days: {} },
      liveTps: 0,
    };

  /// What the masthead still quotes: how long this machine has been talking to
  /// the model, and the average decode rate over its replies. The per-model
  /// breakdown is gone from the page, so the token totals that fed it are not
  /// computed.
  const usage = useMemo(() => {
    const threads = (chat?.threads ?? []).filter(threadHasContent);
    const messages: ChatMessage[] = [];
    for (const thread of threads) messages.push(...thread.messages);
    const scoped = messages.filter((message) => {
      const createdAt = message.createdAt ?? 0;
      return (
        range === "all" ||
        createdAt >= Date.now() / 1000 - (range === "7" ? 7 : 30) * 86400
      );
    });
    const replies = scoped.filter((message) => message.role === "assistant");
    const rates = replies
      .map((message) => message.tokensPerSecond)
      .filter((value): value is number => typeof value === "number" && value > 0);
    const earliest = messages
      .map((message) => message.createdAt)
      .filter((value): value is number => Boolean(value))
      .sort((left, right) => left - right)[0];
    return {
      sessions: threads.length,
      messageCount: messages.length,
      replies: replies.length,
      averageDecode: rates.length
        ? rates.reduce((sum, value) => sum + value, 0) / rates.length
        : null,
      earliest,
    };
  }, [chat?.threads, range]);

  const recent = live.recent;
  const active = live.active;
  const conversation = chat?.conversation ?? [];

  const latestDecodeTps = useMemo(() => {
    const row = recent.find((item) => (item.decodeTps ?? 0) > 0);
    return row?.decodeTps ?? null;
  }, [recent]);

  const liveCurrentRate = useMemo(() => {
    if (!running || !live.samples.length) return 0;
    const rows = [...live.samples].sort((left, right) => left.at - right.at);
    return rows[rows.length - 1]?.tps ?? 0;
  }, [running, live.samples]);

  const latestTtft = useMemo(() => {
    const row = recent.find((item) => (item.firstTokenMs ?? 0) > 0);
    return row?.firstTokenMs ?? null;
  }, [recent]);

  /// Prefill, read three ways: what the engine is doing this instant, what it
  /// has been doing on average, and what it still owes. The last is the one a
  /// user waits on — the two rates only explain how long that will take.
  const prefill = useMemo(() => {
    const liveTps = throughput?.livePrefillTps ?? 0;
    const avgTps = running ? (runtime?.avgPrefillTps ?? 0) : 0;
    const pendingTokens = throughput?.pendingPrefillTokens ?? 0;
    const queued = throughput?.waitingRequests ?? runtime?.waitingRequests ?? 0;
    const row = recent.find(
      (item) =>
        !item.error && (item.firstTokenMs ?? 0) > 0 && item.promptTokens > 0,
    );
    const fromRequest =
      row && row.firstTokenMs
        ? row.promptTokens / (row.firstTokenMs / 1000)
        : null;
    const rate = liveTps > 0 ? liveTps : avgTps > 0 ? avgTps : fromRequest;
    const source =
      liveTps > 0 ? "live" : avgTps > 0 ? "engine" : fromRequest ? "last" : null;
    // Only the instant rate can answer "how long until the first token", and
    // only when there is work actually queued to be done at it.
    const eta =
      liveTps > 0 && pendingTokens > 0 ? pendingTokens / liveTps : null;
    return { rate, source, pendingTokens, queued, eta };
  }, [running, runtime?.avgPrefillTps, throughput, recent]);

  /// Decode: the rate right now beside the average over recent requests. Both
  /// matter — the live one moves, the average says whether this run is
  /// typical — and neither alone tells the whole story. The average is the one
  /// number the range selector reaches, so it carries its window.
  const decode = useMemo(() => {
    const liveTps = throughput?.liveDecodeTps ?? 0;
    const metered = liveCurrentRate;
    const engineAvg = running ? (runtime?.avgDecodeTps ?? 0) : 0;
    const current = liveTps > 0 ? liveTps : metered;
    const local = usage.averageDecode;
    const average = engineAvg > 0 ? engineAvg : (local ?? latestDecodeTps);
    return {
      current,
      average,
      // Only the local average is scoped by the window; the engine's own
      // average covers its whole lifetime and must not be labelled as a range.
      scoped: engineAvg <= 0 && local !== null,
      isLive: liveTps > 0 || metered > 0,
    };
  }, [
    running,
    runtime?.avgDecodeTps,
    liveCurrentRate,
    usage.averageDecode,
    latestDecodeTps,
    throughput?.liveDecodeTps,
  ]);

  const cacheHit = useMemo(() => {
    let cached = 0;
    let prompt = 0;
    for (const row of recent.slice(0, 20)) {
      cached += row.cachedTokens;
      prompt += row.promptTokens;
    }
    if (prompt <= 0) return null;
    // A hit rate can never exceed 100%; records written before the per-round
    // usage fix can still report cached > prompt until they age out.
    return Math.min(1, cached / prompt);
  }, [recent]);

  /// Context, in tokens, against the ceiling the engine serves. The engine's
  /// own count wins when it has one: it is what the KV cache is actually
  /// holding, including the part a client's history does not know about.
  const contextUsed = useMemo(() => {
    const held = runtime?.contextTokens;
    if (held !== null && held !== undefined) return held;
    const gw = recent.find((row) => row.promptTokens > 0 && !row.error);
    if (gw) return gw.promptTokens + gw.completionTokens;
    const last = [...conversation]
      .reverse()
      .find((message) => message.role === "assistant" && (message.promptTokens ?? 0) > 0);
    return last ? (last.promptTokens ?? 0) + (last.completionTokens ?? 0) : 0;
  }, [runtime?.contextTokens, recent, conversation]);

  const activeRows = useMemo(
    () => buildActiveRows(active, chat?.threads ?? [], throughput?.livePrefillTps ?? 0),
    [active, chat?.threads, throughput?.livePrefillTps],
  );
  const doneRows = useMemo(() => buildDoneRows(recent), [recent]);
  const filteredDone = useMemo(() => {
    const list =
      filter === "chat"
        ? doneRows.filter((row) => row.dialect === "chat")
        : filter === "api"
          ? doneRows.filter((row) => row.dialect !== "chat")
          : doneRows;
    return list.slice(0, 5);
  }, [doneRows, filter]);

  if (!settings || !gateway || !hardware) return null;

  const gatewayPort = settings.gatewayPort ?? 9000;
  const gatewayBase =
    gateway.baseUrl || `http://127.0.0.1:${gatewayPort}/v1`;
  const gatewayClaude = gatewayBase.replace(/\/v1\/?$/, "");

  const family = model ? resolveFamily(model, selectedRow?.family) : null;
  const accent =
    family && family.id !== "other"
      ? `var(${family.colorVar})`
      : engine?.accent || "var(--accent)";

  const quant = selectedRow?.quantization ?? modelQuant(model);
  const modelSize =
    selectedRow && selectedRow.bytes > 0 ? bytes(selectedRow.bytes) : null;
  const runUptime = running ? uptime(runtime?.startedAt) : "";
  const chipLabel = runtime?.chip || hardware.chip;
  const metaItems = [
    quant,
    modelSize,
    chipLabel,
    running && runUptime
      ? `已运行 ${runUptime}`
      : usage.earliest
        ? `自 ${dateKey(usage.earliest)} 起`
        : null,
  ].filter(Boolean) as string[];

  const isReady = runtime?.state === "ready";
  const isStarting =
    runtime?.state === "starting" || runtime?.state === "loading";
  const isFailed =
    runtime?.state === "failed" || runtime?.state === "unreachable";

  const ceiling = runtime?.contextWindow ?? null;
  const ctxShare =
    ceiling && ceiling > 0 ? Math.min(1, contextUsed / ceiling) : 0;

  const rangeLabel = range === "all" ? "全部" : `${range} 天`;

  const handleStart = async () => {
    if (!engine) {
      setPage("engines");
      return;
    }
    setPowerBusy(true);
    try {
      await api.startEngine(engine.id, model);
      toast("info", `${engine.name} 正在启动`);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setPowerBusy(false);
    }
  };

  const handleStop = async () => {
    if (!engine) return;
    setPowerBusy(true);
    try {
      await api.stopEngine(engine.id);
      toast("success", `${engine.name} 已停止`);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setPowerBusy(false);
    }
  };

  const testGateway = async () => {
    try {
      const base = gatewayBase.replace(/\/v1\/?$/, "");
      const response = await fetch(`${base}/v1/models`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as { data?: unknown[] };
      toast("success", `网关可用 · ${payload.data?.length ?? 0} 个模型`);
    } catch (error) {
      toast("error", `网关测试失败：${errorMessage(error)}`);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1120px] px-6 pb-4 pt-4">
        {/* 1. 顶部 Masthead */}
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
          <div className="flex min-w-0 items-center gap-3.5">
            {model ? (
              <FamilyMark id={model} hint={selectedRow?.family} size={44} />
            ) : engine ? (
              <EngineMark
                engine={engine.id}
                accent={engine.accent}
                size={44}
                className="rounded-[11px]"
              />
            ) : (
              <span className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[11px] border border-line text-ink3">
                <Icon name="chip" size={20} />
              </span>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1
                  className={cx(
                    "truncate text-[22px] leading-tight font-semibold tracking-[-0.025em] sm:text-[24px]",
                    model ? "text-ink" : "text-ink3",
                  )}
                >
                  {model ? displayModel(model) : engine ? "未选择模型" : "未安装引擎"}
                </h1>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-ink2">
                  {isReady ? (
                    <>
                      <PulseDot color="var(--good)" size={5} active />
                      <span>运行中</span>
                    </>
                  ) : isStarting && runtime ? (
                    <>
                      <PulseDot color="var(--warn)" size={5} active />
                      <span>{stateLabel(runtime.state)}</span>
                    </>
                  ) : isFailed && runtime ? (
                    <>
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: "var(--bad)" }}
                      />
                      <span>{stateLabel(runtime.state)}</span>
                    </>
                  ) : (
                    <>
                      <span className="h-1.5 w-1.5 rounded-full bg-ink3/45" />
                      <span>未启动</span>
                    </>
                  )}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink3">
                {engine ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-ink2">
                    <EngineMark
                      engine={engine.id}
                      accent={engine.accent}
                      size={14}
                      className="rounded-[3px]"
                    />
                    <span>{engine.name}</span>
                  </span>
                ) : null}
                {metaItems.map((item, index) => (
                  <span key={`${item}-${index}`} className="inline-flex items-center gap-2">
                    {engine || index > 0 ? <span className="text-ink3/50">·</span> : null}
                    <span className="num">{item}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 pt-0.5">
            <Segmented
              size="sm"
              variant="surface"
              value={range}
              onChange={setRange}
              options={[
                { value: "7", label: "7 天" },
                { value: "30", label: "30 天" },
                { value: "all", label: "全部" },
              ]}
            />
            {running ? (
              <Button
                size="sm"
                variant="secondary"
                icon="chat"
                onClick={() => setPage("chat")}
              >
                去对话
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                icon="play"
                loading={powerBusy}
                onClick={() => void handleStart()}
              >
                {engine ? "启动" : "配置引擎"}
              </Button>
            )}
            <div className="relative" ref={menuRef}>
              <IconButton
                size="iconSm"
                icon="more"
                label="更多"
                onClick={() => setMenuOpen((value) => !value)}
              />
              <Popover
                open={menuOpen}
                className="absolute right-0 top-[32px] z-30 w-[168px]"
              >
                <MenuItem
                  icon="models"
                  label="切换模型"
                  onClick={() => {
                    setMenuOpen(false);
                    setPage("models");
                  }}
                />
                <MenuItem
                  icon="engines"
                  label="引擎管理"
                  onClick={() => {
                    setMenuOpen(false);
                    setPage("engines");
                  }}
                />
                <MenuItem
                  icon="copy"
                  label="复制运行摘要"
                  onClick={() => {
                    setMenuOpen(false);
                    void copyText(
                      `${engine?.name ?? "引擎"} · ${displayModel(model)} · 解码 ${
                        decode.current ? `${compact(decode.current)} tok/s` : "—"
                      }${
                        decode.average
                          ? `（均值 ${compact(decode.average)}）`
                          : ""
                      } · 预填充 ${
                        prefill.rate ? `${compact(prefill.rate)} tok/s` : "—"
                      }${
                        prefill.pendingTokens > 0
                          ? ` · 待处理 ${tokens(prefill.pendingTokens)} tok`
                          : ""
                      } · 上下文 ${tokens(contextUsed)}/${
                        ceiling ? tokensShort(ceiling) : "—"
                      } · ${rangeLabel}`,
                    ).then((ok) => ok && toast("success", "运行摘要已复制"));
                  }}
                />
                {running && engine ? (
                  <>
                    <MenuDivider />
                    <MenuItem
                      icon="stop"
                      danger
                      label={`停止 ${engine.name}`}
                      onClick={() => {
                        setMenuOpen(false);
                        void handleStop();
                      }}
                    />
                  </>
                ) : null}
              </Popover>
            </div>
          </div>
        </header>

        {/* 2. 四格横向 KPI 条 */}
        <div className="grid grid-cols-2 gap-y-4 border-b border-line py-3.5 lg:grid-cols-4 lg:gap-y-0 lg:divide-x lg:divide-line">
          <KpiCell
            label="预填充速度"
            value={prefill.rate ? compact(prefill.rate) : "—"}
            unit={prefill.rate ? "tok/s" : undefined}
            live={prefill.source === "live"}
            sub={
              prefill.pendingTokens > 0 || prefill.queued > 0 ? (
                <span className="flex flex-wrap items-center gap-x-1.5">
                  <span className="num">
                    待处理 {tokens(prefill.pendingTokens)} tok
                  </span>
                  {prefill.queued > 0 ? (
                    <span className="text-ink3/50">·</span>
                  ) : null}
                  {prefill.queued > 0 ? (
                    <span className="num">{prefill.queued} 个排队</span>
                  ) : null}
                  {prefill.eta !== null ? (
                    <>
                      <span className="text-ink3/50">·</span>
                      <span className="num text-accent">
                        预计等待 {duration(prefill.eta)}
                      </span>
                    </>
                  ) : null}
                </span>
              ) : (
                prefill.rate
                  ? prefill.source === "live"
                    ? "引擎实时上报"
                    : prefill.source === "engine"
                      ? "引擎累计均值"
                      : "最近一次请求"
                  : running
                    ? "暂无预填充记录"
                    : "引擎未启动"
              )
            }
          />
          <KpiCell
            label="解码速度"
            value={decode.current ? compact(decode.current) : "—"}
            unit={decode.current ? "tok/s" : undefined}
            live={decode.isLive}
            sub={
              decode.average ? (
                <span className="flex items-center gap-1.5">
                  <span className="num">
                    均值 {compact(decode.average)} tok/s
                    {decode.scoped ? ` · ${rangeLabel}` : ""}
                  </span>
                  <span className="text-ink3/50">·</span>
                  <span>{decode.isLive ? "正在解码" : "空闲"}</span>
                </span>
              ) : decode.current ? (
                "最近一次请求"
              ) : running ? (
                "暂无解码记录"
              ) : (
                "引擎未启动"
              )
            }
          />
          <KpiCell
            label="上下文占用"
            value={ceiling ? `${Math.round(ctxShare * 100)}%` : tokens(contextUsed)}
            unit={ceiling ? `· ${tokens(contextUsed)} / ${tokensShort(ceiling)}` : "tokens"}
            ring={ceiling ? ctxShare : null}
            ringColor={accent}
            sub={
              ceiling
                ? `上限 ${tokensShort(ceiling)} tokens`
                : "启动引擎后显示上限"
            }
          />
          <KpiCell
            label="请求队列"
            value={String(activeRequests)}
            unit="个进行中"
            live={activeRequests > 0}
            sub={
              <span className="flex items-center gap-1.5">
                <span className="num">{prefill.queued} 个排队</span>
                <span className="text-ink3/50">·</span>
                <span className="num">
                  {latestTtft ? `首字 ${Math.round(latestTtft)} ms` : "暂无首字记录"}
                </span>
              </span>
            }
          />
        </div>

        {/* 3. 下半部分双栏无卡片排布 */}
        <div className="mt-4 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.52fr)_minmax(0,1fr)] lg:gap-10">
          <div className="min-w-0 space-y-4">
            <section>
              <SectionTitle
                title="活跃会话"
                meta={activeRows.length > 0 ? `${activeRows.length} 个进行中` : undefined}
              />

              {activeRows.length === 0 ? (
                <div className="mt-3 flex items-center justify-between gap-3 border-t border-line py-5 text-[12px] text-ink3">
                  <span className="flex items-center gap-2">
                    <Icon name="transfer" size={13} className="text-ink3/70" />
                    <span>暂无进行中的请求</span>
                  </span>
                  <span className="font-mono text-[11px] text-ink3/75">
                    127.0.0.1:{gatewayPort}
                  </span>
                </div>
              ) : (
                <div className="mt-3 flex flex-col">
                  <div
                    className="grid items-center gap-2.5 border-b border-line pb-2 text-[11px] font-medium text-ink3"
                    style={{
                      gridTemplateColumns: "56px 64px minmax(0,1fr) 96px 76px 84px",
                    }}
                  >
                    <span>阶段</span>
                    <span>协议</span>
                    <span>会话</span>
                    <span>预填充</span>
                    <span className="text-right">解码</span>
                    <span className="text-right">剩余</span>
                  </div>
                  <div className="mt-1 flex flex-col">
                    {activeRows.map((row) => (
                      <ActiveRequestRow key={row.id} row={row} />
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="mt-4 border-t border-line pt-4">
              <SectionTitle
                title="最近请求"
                actions={
                  <Segmented
                    size="sm"
                    value={filter}
                    onChange={setFilter}
                    options={[
                      { value: "all", label: "全部" },
                      { value: "chat", label: "对话" },
                      { value: "api", label: "接口" },
                    ]}
                  />
                }
              />

              {filteredDone.length === 0 ? (
                <div className="mt-3 border-t border-line py-4 text-[12px] text-ink3">
                  暂无最近请求
                </div>
              ) : (
                <div className="mt-3 flex flex-col">
                  <div className="mt-1 flex flex-col">
                    {filteredDone.map((row) => (
                      <DoneRequestRow key={row.id} row={row} />
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>

          <aside className="min-w-0">
            <section>
              <SectionTitle
                title="运行状态"
                meta={
                  engine
                    ? runtime?.version
                      ? `${engine.name} v${runtime.version}`
                      : engine.name
                    : "未配置"
                }
              />
              <RuntimeSpecList
                runtime={runtime}
                running={running}
                latestTtft={latestTtft}
                cacheHit={cacheHit}
                totalMemory={hardware.memoryBytes}
                accent={accent}
              />
            </section>

            <section className="mt-4 border-t border-line pt-4">
              <EndpointSection
                base={gatewayBase}
                claude={gatewayClaude}
                running={gateway.running}
                onTest={gateway.running ? () => void testGateway() : undefined}
                onSnippets={() => setSnippetsOpen(true)}
              />
            </section>
          </aside>
        </div>
      </div>

      <SnippetModal
        open={snippetsOpen}
        onClose={() => setSnippetsOpen(false)}
        base={gatewayBase}
        model={model ?? "model"}
      />
    </div>
  );
}

/* ——— 共享排版单元 ——— */

function SectionTitle({
  title,
  meta,
  actions,
  className,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex items-baseline justify-between gap-3", className)}>
      <div className="flex min-w-0 items-baseline gap-2">
        <h2 className="truncate text-[13px] font-semibold tracking-[-0.01em] text-ink">
          {title}
        </h2>
        {meta ? (
          <span className="truncate text-[11.5px] text-ink3">{meta}</span>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
      ) : null}
    </div>
  );
}

function KpiCell({
  label,
  value,
  unit,
  sub,
  live,
  ring,
  ringColor,
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  sub?: ReactNode;
  /// Marks a number the engine is producing right now, so a rate that reads
  /// identically while idle is not mistaken for one that is moving.
  live?: boolean;
  /// A 0–1 share drawn as a ring beside the number rather than a bar under it:
  /// context is a fill level, and a ring reads as one at a glance.
  ring?: number | null;
  ringColor?: string;
}) {
  const empty = value === "—" || value === null || value === undefined;
  return (
    <div className="flex min-w-0 flex-col pr-4 lg:px-6 lg:first:pl-0 lg:last:pr-0">
      <div className="truncate text-[11.5px] font-medium text-ink3">{label}</div>
      <div className="mt-1.5 flex max-w-full items-center gap-2.5">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span
            className={cx(
              "num truncate text-[26px] leading-none font-semibold tracking-[-0.03em] sm:text-[28px]",
              empty ? "text-ink3" : "text-ink",
            )}
          >
            {value}
          </span>
          {unit ? (
            <span className="shrink-0 text-[12px] font-medium text-ink3">{unit}</span>
          ) : null}
        </div>
        {ring !== null && ring !== undefined ? (
          <ShareRing share={ring} color={ringColor ?? "var(--accent-fill)"} />
        ) : live ? (
          <PulseDot color="var(--good)" size={6} active />
        ) : null}
      </div>
      {sub ? (
        <div className="mt-auto truncate pt-1.5 text-[11px] text-ink3">{sub}</div>
      ) : null}
    </div>
  );
}

/// A share of a whole, drawn as an arc. The percentage sits in the middle
/// because that is the reading a fill level is actually for.
function ShareRing({ share, color }: { share: number; color: string }) {
  const clamped = Math.max(0, Math.min(1, share));
  const radius = 15;
  const circumference = 2 * Math.PI * radius;
  return (
    <span className="relative inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center">
      <svg
        width="34"
        height="34"
        viewBox="0 0 34 34"
        className="absolute inset-0 -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx="17"
          cy="17"
          r={radius}
          fill="none"
          stroke="var(--well)"
          strokeWidth="3.5"
        />
        <circle
          cx="17"
          cy="17"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={`${clamped * circumference} ${circumference}`}
          className="transition-[stroke-dasharray] duration-500 ease-[var(--ease-spring)]"
        />
      </svg>
      <span className="num relative text-[10px] font-semibold text-ink">
        {Math.round(clamped * 100)}
      </span>
    </span>
  );
}

/* ——— 活跃会话与最近请求 ——— */

/// One in-flight request as the panel shows it. Everything here is a reading
/// of work the engine is doing right now: phase, progress, rate, and the wait
/// each phase still owes. A request that has not reported a prompt total yet
/// simply has no bar — the panel says so rather than guessing.
type ActiveRow = {
  id: string;
  phase: "prefill" | "decode";
  protocol: string;
  model: string;
  threadTitle: string | null;
  /// Share of the prompt prefilled, 0–1; null until the engine or the meter
  /// knows the prompt total.
  prefillShare: number | null;
  prefillEstimated: boolean;
  promptTokens: number | null;
  decodeTps: number | null;
  tokens: number;
  /// Seconds until the first token, and until decoding ends when a cap exists.
  prefillEta: number | null;
  decodeEta: number | null;
};

function buildActiveRows(
  active: ActiveProgress[],
  threads: ChatThread[],
  livePrefillTps: number,
): ActiveRow[] {
  return active.map((row) => {
    const thread = row.threadId
      ? threads.find((item) => item.id === row.threadId)
      : null;
    const total = row.promptTokens ?? 0;
    const processed = row.promptProcessed ?? null;
    const prefillShare =
      total > 0 && processed !== null
        ? Math.min(1, processed / total)
        : row.firstTokenSeconds !== null && total > 0
          ? 1
          : null;
    // The prefill wait needs the engine's live rate: before the first token
    // the meter has no rate of its own, and the engine's status is the only
    // place the prompt processing speed is reported.
    const prefillRemaining =
      total > 0 && processed !== null ? total - processed : null;
    const prefillEta =
      row.firstTokenSeconds === null &&
      prefillRemaining !== null &&
      prefillRemaining > 0 &&
      livePrefillTps > 0
        ? prefillRemaining / livePrefillTps
        : null;
    return {
      id: row.id,
      phase: row.firstTokenSeconds === null ? "prefill" : "decode",
      protocol: row.protocol,
      model: row.model,
      threadTitle: thread?.title?.trim() || null,
      prefillShare,
      prefillEstimated: row.promptEstimated,
      promptTokens: row.promptTokens,
      decodeTps: row.tps,
      tokens: row.tokens,
      prefillEta,
      decodeEta: row.decodeEtaSeconds,
    };
  });
}

/// A finished request, collapsed to what a list is for: did it work, and what
/// did it cost. The per-request decode rate and context are gone — they were
/// the columns that read as missing data on non-streaming requests, and the
/// live panel above is where rate and progress belong.
type DoneRow = {
  id: string;
  failed: boolean;
  dialect: string;
  model: string;
  ttftMs: number | null;
  decodeTps: number | null;
  ctxTokens: number;
  completionTokens: number;
};

function buildDoneRows(recent: RequestRecord[]): DoneRow[] {
  return recent.map((row) => ({
    id: row.id,
    failed: Boolean(row.error),
    dialect: row.protocol,
    model: row.model,
    ttftMs: row.firstTokenMs,
    decodeTps: row.decodeTps,
    ctxTokens: row.promptTokens,
    completionTokens: row.completionTokens,
  }));
}

const phaseMeta: Record<
  ActiveRow["phase"],
  { label: string; color: string }
> = {
  prefill: { label: "预填", color: "var(--info)" },
  decode: { label: "解码", color: "var(--good)" },
};

function dialectTint(dialect: string): string {
  if (dialect === "openai") return "var(--accent)";
  if (dialect === "anthropic" || dialect === "claude") return "var(--warn)";
  return "var(--ink2)";
}

function ActiveRequestRow({ row }: { row: ActiveRow }) {
  const meta = phaseMeta[row.phase];
  const tint = dialectTint(row.protocol);
  const rateText = row.decodeTps ? `${compact(row.decodeTps)} tok/s` : "—";
  // The wait the user is actually in: prefill owes a first token, decode owes
  // the rest of a capped answer. Neither is invented when the data is absent.
  const waitText =
    row.phase === "prefill"
      ? row.prefillEta !== null
        ? `首字约 ${duration(row.prefillEta)}`
        : null
      : row.decodeEta !== null
        ? `剩余约 ${duration(row.decodeEta)}`
        : null;
  const progressText =
    row.prefillShare !== null
      ? `${Math.round(row.prefillShare * 100)}%${row.prefillEstimated ? "（估算）" : ""}`
      : row.promptTokens !== null
        ? "—"
        : "未知";

  return (
    <div className="-mx-2 grid items-center gap-2.5 rounded-[9px] px-2 py-1.5"
      style={{ gridTemplateColumns: "56px 64px minmax(0,1fr) 96px 76px 84px" }}
    >
      <span className="flex items-center gap-1.5">
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full breathing-dot"
          style={{ background: meta.color }}
        />
        <span className="truncate text-[12px] font-medium text-ink">{meta.label}</span>
      </span>
      <span>
        <span
          className="inline-flex h-[18px] items-center rounded-[5px] px-[5px] font-mono text-[9.5px] font-medium"
          style={{ color: tint, background: `color-mix(in oklab, ${tint} 10%, transparent)` }}
        >
          {row.protocol || "API"}
        </span>
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[12.5px] text-ink">
          {row.threadTitle ?? displayModel(row.model)}
        </span>
        {row.threadTitle ? (
          <span className="block truncate text-[10.5px] text-ink3">
            {displayModel(row.model)}
          </span>
        ) : null}
      </span>
      <span className="min-w-0">
        <span className="flex items-baseline justify-between gap-1.5">
          <span className="num text-[10.5px] text-ink3">
            {row.promptTokens ? `${tokensShort(row.promptTokens)} tok` : progressText}
          </span>
          <span className="num text-[10.5px] text-ink2">{progressText}</span>
        </span>
        <span className="mt-1 block h-[3px] w-full overflow-hidden rounded-full bg-well">
          <span
            className="block h-full rounded-full transition-[width] duration-300"
            style={{
              width: `${row.prefillShare !== null ? Math.max(2, row.prefillShare * 100) : 0}%`,
              background: row.phase === "prefill" ? "var(--info)" : "var(--good)",
            }}
          />
        </span>
      </span>
      <span className="num truncate text-right text-[11.5px] font-semibold text-ink">
        {rateText}
      </span>
      <span className="num truncate text-right text-[11px] text-ink3">
        {waitText ?? (row.phase === "decode" ? `${tokens(row.tokens)} tok` : "—")}
      </span>
    </div>
  );
}

function DoneRequestRow({ row }: { row: DoneRow }) {
  const toast = useApp((state) => state.toast);
  const tint = dialectTint(row.dialect);
  const ttftText = row.ttftMs ? `${Math.round(row.ttftMs)} ms` : "—";
  const summary = `${row.dialect} · ${row.model} · ${
    row.failed ? "失败" : `首字 ${ttftText} · 上下文 ${tokens(row.ctxTokens)}`
  }`;

  return (
    <button
      type="button"
      onClick={() => {
        void copyText(summary).then((ok) => {
          if (ok) toast("success", "请求摘要已复制");
        });
      }}
      className="group -mx-2 grid h-[28px] items-center gap-2.5 rounded-[9px] px-2 text-left transition-colors hover:bg-well/45 tactile"
      style={{ gridTemplateColumns: "14px 64px minmax(0,1fr) 62px 60px" }}
      title="点击复制请求摘要"
    >
      <span
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ background: row.failed ? "var(--bad)" : "var(--ink3)" }}
      />
      <span>
        <span
          className="inline-flex h-[18px] items-center rounded-[5px] px-[5px] font-mono text-[9.5px] font-medium"
          style={{ color: tint, background: `color-mix(in oklab, ${tint} 10%, transparent)` }}
        >
          {row.dialect || "API"}
        </span>
      </span>
      <span className="truncate text-[12px] text-ink2">{displayModel(row.model)}</span>
      <span className="num truncate text-right text-[11px] text-ink3">{ttftText}</span>
      <span className="num truncate text-right text-[11px] text-ink3">
        {row.failed ? "失败" : tokens(row.ctxTokens)}
      </span>
    </button>
  );
}

/* ——— 运行状态规格清单 ——— */

function RuntimeSpecList({
  runtime,
  running,
  latestTtft,
  cacheHit,
  totalMemory,
  accent,
}: {
  runtime: RuntimeView | undefined;
  running: boolean;
  latestTtft: number | null;
  cacheHit: number | null;
  totalMemory: number;
  accent: string;
}) {
  const toast = useApp((state) => state.toast);
  const port = running ? (runtime?.port ?? null) : null;
  const memoryBytes = running ? (runtime?.memoryBytes ?? null) : null;
  const totalMem = runtime?.unifiedMemoryBytes || totalMemory;
  const memoryFraction =
    memoryBytes && totalMem > 0 ? Math.min(1, memoryBytes / totalMem) : 0;
  const activeReqs = runtime?.activeRequests ?? 0;
  const waitingReqs = runtime?.waitingRequests ?? 0;
  const draftAcceptance = runtime?.draftAcceptance;

  return (
    <div className="mt-3 flex flex-col divide-y divide-line/70">
      <div className="py-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[12px] text-ink3">内存占用</span>
          <span
            className={cx(
              "num text-[12.5px] font-semibold",
              memoryBytes ? "text-ink" : "text-ink3/60",
            )}
          >
            {memoryBytes ? memory(memoryBytes) : "—"}
            {totalMem > 0 ? (
              <span className="ml-1 font-normal text-ink3">/ {gb(totalMem)}</span>
            ) : null}
          </span>
        </div>
        <div className="mt-2 h-[4px] w-full overflow-hidden rounded-full bg-well shadow-[var(--shadow-inset)]">
          <div
            className="h-full rounded-full transition-[width] duration-500 ease-[var(--ease-spring)]"
            style={{
              width: `${memoryFraction > 0 ? Math.max(2, memoryFraction * 100) : 0}%`,
              background: accent,
            }}
          />
        </div>
        {running && runtime?.peakMemoryBytes ? (
          <div className="mt-1.5 text-right text-[10.5px] text-ink3">
            峰值 {memory(runtime.peakMemoryBytes)}
          </div>
        ) : null}
      </div>

      <div className="py-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[12px] text-ink3">KV 缓存命中</span>
          <span
            className={cx(
              "num text-[12.5px] font-semibold",
              cacheHit === null ? "text-ink3/60" : "text-ink",
            )}
          >
            {cacheHit === null ? "—" : `${Math.round(cacheHit * 100)}%`}
          </span>
        </div>
        <div className="mt-2 h-[4px] w-full overflow-hidden rounded-full bg-well shadow-[var(--shadow-inset)]">
          <div
            className="h-full rounded-full bg-accent-fill transition-[width] duration-500 ease-[var(--ease-spring)]"
            style={{
              width: `${cacheHit && cacheHit > 0 ? Math.max(2, Math.min(1, cacheHit) * 100) : 0}%`,
            }}
          />
        </div>
      </div>

      <SpecRow label="首字延迟">
        <span
          className={cx(
            "num text-[12.5px] font-medium",
            latestTtft ? "text-ink" : "text-ink3/60",
          )}
        >
          {latestTtft ? `${Math.round(latestTtft)} ms` : "—"}
        </span>
      </SpecRow>

      <SpecRow label="引擎端口">
        {port ? (
          <button
            type="button"
            onClick={() => {
              void copyText(`127.0.0.1:${port}`).then((ok) => {
                if (ok) toast("success", "引擎端口已复制");
              });
            }}
            className="group inline-flex items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 font-mono text-[12px] font-medium text-ink transition-colors hover:bg-surface/80 tactile"
            title="点击复制引擎端口"
          >
            <span className="num">127.0.0.1:{port}</span>
            <Icon
              name="copy"
              size={10.5}
              className="text-ink3 opacity-50 transition-opacity group-hover:opacity-100"
            />
          </button>
        ) : (
          <span className="text-[12px] text-ink3/60">—</span>
        )}
      </SpecRow>

      <SpecRow label="请求队列">
        {running ? (
          <span className="num text-[12.5px] font-medium text-ink">
            {activeReqs} 活跃
            {waitingReqs > 0 ? (
              <span className="text-ink3"> · {waitingReqs} 排队</span>
            ) : null}
          </span>
        ) : (
          <span className="text-[12px] text-ink3/60">未启动</span>
        )}
      </SpecRow>

      {running && draftAcceptance !== null && draftAcceptance !== undefined ? (
        <SpecRow label="草稿接受率">
          <span className="num text-[12.5px] font-semibold text-ink">
            {Math.round(draftAcceptance * 100)}%
          </span>
        </SpecRow>
      ) : null}
    </div>
  );
}

function SpecRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-9 items-center justify-between gap-3">
      <span className="text-[12px] text-ink3">{label}</span>
      <div className="min-w-0 text-right">{children}</div>
    </div>
  );
}

/* ——— 本机接口 ——— */

function EndpointSection({
  base,
  claude,
  running,
  onTest,
  onSnippets,
}: {
  base: string;
  claude: string;
  running: boolean;
  onTest?: () => void;
  onSnippets: () => void;
}) {
  return (
    <div>
      <SectionTitle
        title="本机接口"
        meta={
          <span className="inline-flex items-center gap-1.5">
            {running ? (
              <PulseDot color="var(--good)" size={5} active />
            ) : (
              <span className="h-1.5 w-1.5 rounded-full bg-ink3/45" />
            )}
            <span>{running ? "运行中" : "未启动"}</span>
          </span>
        }
        actions={
          <>
            <IconButton icon="terminal" label="调用片段" onClick={onSnippets} />
            {onTest ? (
              <IconButton icon="pulse" label="发送测试请求" onClick={onTest} />
            ) : null}
          </>
        }
      />
      <div className="mt-3 flex flex-col divide-y divide-line">
        <EndpointRow name="OpenAI" url={base} />
        <EndpointRow name="Claude" url={claude} />
      </div>
      <p className="mt-2.5 text-[11px] leading-relaxed text-ink3">
        同一端口兼容 OpenAI 与 Anthropic 协议，无需 API Key
      </p>
    </div>
  );
}

function EndpointRow({ name, url }: { name: string; url: string }) {
  const toast = useApp((state) => state.toast);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(url).then((ok) => {
          if (ok) toast("success", "接口地址已复制");
        });
      }}
      className="group -mx-2 flex h-9 w-[calc(100%+16px)] items-center gap-2 rounded-[8px] px-2 text-left transition-colors hover:bg-well/60 tactile"
      title="点击复制接口地址"
    >
      <span className="w-14 shrink-0 text-[12px] font-medium text-ink">{name}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink2">{url}</span>
      <Icon
        name="copy"
        size={11}
        className="shrink-0 text-ink3 opacity-50 transition-opacity group-hover:opacity-100"
      />
    </button>
  );
}

function SnippetModal({
  open,
  onClose,
  base,
  model,
}: {
  open: boolean;
  onClose: () => void;
  base: string;
  model: string;
}) {
  const [tab, setTab] = useState<"curl" | "python">("curl");
  const curl = `curl ${base}/chat/completions \\
  -H 'Content-Type: application/json' \\
  -d '{
    "model": "${model}",
    "messages": [{"role": "user", "content": "你好"}],
    "stream": true
  }'`;
  const python = `from openai import OpenAI

client = OpenAI(base_url="${base}", api_key="local")
stream = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "你好"}],
    stream=True,
)
for chunk in stream:
    print(chunk.choices[0].delta.content or "", end="", flush=True)`;
  const code = tab === "curl" ? curl : python;
  return (
    <Modal open={open} onClose={onClose} title="网关调用片段" width={640}>
      <div className="space-y-3">
        <Segmented
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: "curl", label: "curl" },
            { value: "python", label: "Python · OpenAI SDK" },
          ]}
        />
        <div className="relative overflow-hidden rounded-[11px] border border-line bg-well">
          <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
            <span className="font-mono text-[10px] text-ink3">
              {tab === "curl" ? "shell" : "python"}
            </span>
            <CopyButton text={code} label="复制" size="sm" />
          </div>
          <pre className="selectable max-h-[320px] overflow-auto p-3 font-mono text-[11px] leading-5 text-ink">
            {code}
          </pre>
        </div>
        <p className="text-[10.5px] leading-4 text-ink3">
          Anthropic 客户端把 Base URL 指向同一地址，请求 `/v1/messages`；不需要 API Key。
        </p>
      </div>
    </Modal>
  );
}

/* ——— 辅助函数 ——— */
