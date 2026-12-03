// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";

import { FamilyMark } from "../components/FamilyMark";
import { Icon, type IconName } from "../components/Icon";
import {
  Button,
  Card,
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
  MetricsSnapshot,
  RequestRecord,
  RuntimeView,
} from "../lib/types";
import { threadHasContent, useApp } from "../store";

type Range = "7" | "30" | "all";
type RequestFilter = "all" | "chat" | "api";

interface ModelUsage {
  model: string;
  rawModel: string;
  tokens: number;
  segments: number;
  tps: number | null;
  current: boolean;
  isOther?: boolean;
}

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

  const live: MetricsSnapshot = metrics ??
    snapshotMetrics ?? {
      samples: [],
      recent: [],
      active: [],
      usage: { days: {} },
      liveTps: 0,
    };

  const usage = useMemo(() => {
    const threads = (chat?.threads ?? []).filter(threadHasContent);
    const all: Array<{
      message: ChatMessage;
      threadId: string;
      contextTokens: number;
    }> = [];
    for (const thread of threads) {
      let contextChars = 0;
      for (const message of thread.messages) {
        contextChars += message.content.length;
        all.push({
          message,
          threadId: thread.id,
          contextTokens: Math.max(1, Math.ceil(contextChars / 3)),
        });
      }
    }
    const cutoff =
      range === "all"
        ? 0
        : Date.now() / 1000 - (range === "7" ? 7 : 30) * 86400;
    const scoped = all.filter((row) => (row.message.createdAt ?? 0) >= cutoff);
    const assistants = scoped.filter((row) => row.message.role === "assistant");
    const tokensOf = (row: (typeof assistants)[number]) =>
      (row.message.promptTokens ?? row.contextTokens) +
      (row.message.completionTokens && row.message.completionTokens > 0
        ? row.message.completionTokens
        : Math.ceil(row.message.content.length / 3));
    const totalTokens = assistants.reduce((sum, row) => sum + tokensOf(row), 0);
    const sessions = threads.length;
    const messageCount = threads.reduce(
      (sum, thread) => sum + thread.messages.length,
      0,
    );
    const rates = assistants
      .map((row) => row.message.tokensPerSecond)
      .filter((value): value is number => typeof value === "number" && value > 0);
    const averageDecode = rates.length
      ? rates.reduce((sum, value) => sum + value, 0) / rates.length
      : null;
    const days = new Set<string>();
    for (const row of scoped) {
      if (row.message.createdAt) days.add(dateKey(row.message.createdAt));
    }
    const earliest = all
      .map((row) => row.message.createdAt)
      .filter((value): value is number => Boolean(value))
      .sort((left, right) => left - right)[0];

    const byModel = new Map<
      string,
      { rawModel: string; tokens: number; threads: Set<string>; rates: number[] }
    >();
    for (const row of assistants) {
      const name = usageModelName(row.message.model);
      const entry = byModel.get(name) ?? {
        rawModel: row.message.model ?? name,
        tokens: 0,
        threads: new Set<string>(),
        rates: [],
      };
      if (!entry.rawModel && row.message.model) {
        entry.rawModel = row.message.model;
      }
      entry.tokens += tokensOf(row);
      entry.threads.add(row.threadId);
      if (row.message.tokensPerSecond && row.message.tokensPerSecond > 0) {
        entry.rates.push(row.message.tokensPerSecond);
      }
      byModel.set(name, entry);
    }
    const currentName = usageModelName(model);
    const models: ModelUsage[] = [...byModel.entries()]
      .map(([name, entry]) => ({
        model: name,
        rawModel: entry.rawModel,
        tokens: entry.tokens,
        segments: entry.threads.size,
        tps: entry.rates.length
          ? entry.rates.reduce((sum, value) => sum + value, 0) / entry.rates.length
          : null,
        current: currentName === name,
      }))
      .sort((left, right) => right.tokens - left.tokens);

    const daily = new Map<string, number>();
    for (const row of all) {
      if (row.message.role !== "assistant" || !row.message.createdAt) continue;
      const key = dateKey(row.message.createdAt);
      daily.set(
        key,
        (daily.get(key) ?? 0) + tokensOf(row as (typeof assistants)[number]),
      );
    }

    return {
      assistantsCount: assistants.length,
      totalTokens,
      sessions,
      messageCount,
      averageDecode,
      activeDays: days.size,
      earliest,
      models,
      daily,
    };
  }, [chat?.threads, range, model]);

  const recent = live.recent;
  const active = live.active;
  const conversation = chat?.conversation ?? [];

  const liveAvgDecode = useMemo(() => {
    const rows = recent.filter((row) => (row.decodeTps ?? 0) > 0 && row.completionTokens > 0);
    if (!rows.length) return null;
    const seconds = rows.reduce(
      (sum, row) => sum + row.completionTokens / (row.decodeTps ?? 1),
      0,
    );
    if (seconds <= 0) return null;
    return rows.reduce((sum, row) => sum + row.completionTokens, 0) / seconds;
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

  const cacheHit = useMemo(() => {
    let cached = 0;
    let prompt = 0;
    for (const row of recent.slice(0, 20)) {
      cached += row.cachedTokens;
      prompt += row.promptTokens;
    }
    return prompt > 0 ? cached / prompt : null;
  }, [recent]);

  const contextUsed = useMemo(() => {
    const gw = recent.find((row) => row.promptTokens > 0 && !row.error);
    if (gw) return gw.promptTokens + gw.completionTokens;
    const last = [...conversation]
      .reverse()
      .find((message) => message.role === "assistant" && (message.promptTokens ?? 0) > 0);
    return last ? (last.promptTokens ?? 0) + (last.completionTokens ?? 0) : 0;
  }, [recent, conversation]);

  const requestRows = useMemo(
    () => buildRecentRows(active, recent),
    [active, recent],
  );
  const filteredRequests = useMemo(() => {
    const list =
      filter === "chat"
        ? requestRows.filter((row) => row.dialect === "chat")
        : filter === "api"
          ? requestRows.filter((row) => row.dialect !== "chat")
          : requestRows;
    return list.slice(0, 8);
  }, [requestRows, filter]);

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
  const ctxProgress =
    ceiling && ceiling > 0 ? Math.min(1, contextUsed / ceiling) : 0;

  const rangeLabel = range === "all" ? "全部" : `${range} 天`;
  const decodeVal =
    running && liveAvgDecode ? liveAvgDecode : usage.averageDecode;
  const decodeSub =
    running && liveCurrentRate > 0
      ? `当前 ${compact(liveCurrentRate)} tok/s`
      : running && liveAvgDecode
        ? "本次会话均速"
        : `${rangeLabel} 历史均速`;

  const totalShare =
    usage.models.reduce((sum, row) => sum + row.tokens, 0) || 1;
  const modelRows = summarizeModels(usage.models);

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
      <div className="mx-auto w-full max-w-[1160px] px-5 pb-12 pt-5 sm:px-7 sm:pt-6">
        {/* 1. 顶部 Masthead Hero 立体卡片 */}
        <Card
          className="stagger-rise relative rounded-[18px] p-5 sm:p-6"
          style={
            {
              "--stagger": 0,
              backgroundImage: `radial-gradient(420px circle at 0% 0%, color-mix(in oklab, ${accent} 12%, transparent), transparent 68%), var(--surface-grad)`,
            } as CSSProperties
          }
        >
          <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            {model ? (
              <FamilyMark id={model} hint={selectedRow?.family} size={46} />
            ) : engine ? (
              <EngineMark
                engine={engine.id}
                accent={engine.accent}
                size={46}
                className="rounded-[12px]"
              />
            ) : (
              <span className="inline-flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[12px] border border-line bg-well text-ink3 shadow-[var(--shadow-inset)]">
                <Icon name="chip" size={20} />
              </span>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1
                  className={cx(
                    "truncate text-[22px] leading-tight font-semibold tracking-[-0.028em] sm:text-[24px]",
                    model ? "text-ink" : "text-ink3",
                  )}
                >
                  {model ? displayModel(model) : engine ? "未选择模型" : "未安装引擎"}
                </h1>
                <span className="tactile-pill-well inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium text-ink2">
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
                  label="复制用量摘要"
                  onClick={() => {
                    setMenuOpen(false);
                    void copyText(
                      `会话 ${usage.sessions} · 消息 ${usage.messageCount} · ${usage.totalTokens} tokens · ${rangeLabel}`,
                    ).then((ok) => ok && toast("success", "用量摘要已复制"));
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
        </Card>

        {/* 2. 四格立体 KPI 卡片 */}
        <div
          className="stagger-rise mt-4 grid grid-cols-2 gap-3.5 lg:grid-cols-4"
          style={{ "--stagger": 1 } as CSSProperties}
        >
          <KpiCell
            icon="bolt"
            label="累计用量"
            value={compactTokens(usage.totalTokens)}
            unit="tokens"
            sub={`${rangeLabel} · ${usage.assistantsCount} 次回答`}
          />
          <KpiCell
            icon="pulse"
            label="平均解码"
            value={decodeVal ? compact(decodeVal) : "—"}
            unit={decodeVal ? "tok/s" : undefined}
            sub={decodeSub}
          />
          <KpiCell
            icon="chat"
            label="活跃会话"
            value={String(usage.sessions)}
            unit="会话"
            sub={`${usage.messageCount} 条消息 · 活跃 ${usage.activeDays} 天`}
          />
          <KpiCell
            icon="memory"
            label="上下文占用"
            value={tokens(contextUsed)}
            unit={ceiling ? `/ ${tokensShort(ceiling)}` : "tokens"}
            progress={ctxProgress}
            barColor={accent}
            sub={ceiling ? `上下文上限 ${tokensShort(ceiling)}` : "启动引擎后显示上限"}
          />
        </div>

        {/* 3. 下半部分双栏立体模块卡片 */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.52fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4">
            <Card
              className="stagger-rise rounded-[16px] p-5"
              style={{ "--stagger": 2 } as CSSProperties}
            >
              <SectionTitle
                title="模型用量"
                meta={`${usage.models.length} 个模型 · 按 Token 排序`}
              />

              {modelRows.length === 0 ? (
                <div className="mt-3 flex items-center justify-between gap-3 rounded-[12px] border border-dashed border-line bg-well/40 px-4 py-4 text-[12px] text-ink3">
                  <span>还没有本机对话记录</span>
                  <Button
                    size="xs"
                    variant="secondary"
                    icon="chat"
                    onClick={() => setPage("chat")}
                  >
                    前往对话
                  </Button>
                </div>
              ) : (
                <>
                  <div className="mt-3 flex flex-col divide-y divide-line/60">
                    {modelRows.map((row) => {
                      const share = row.tokens / totalShare;
                      const rowFamily = row.isOther
                        ? null
                        : resolveFamily(row.rawModel);
                      const barColor = rowFamily
                        ? `var(${rowFamily.colorVar})`
                        : "var(--ink3)";
                      return (
                        <div
                          key={row.model}
                          className="-mx-2 rounded-[10px] px-2 py-3 transition-colors hover:bg-well/45"
                        >
                          <div className="flex items-center gap-2.5">
                            {row.isOther ? (
                              <span className="inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[8px] bg-well text-ink3">
                                <Icon name="dots" size={13} />
                              </span>
                            ) : (
                              <FamilyMark id={row.rawModel} size={26} />
                            )}
                            <span className="min-w-0 truncate text-[12.5px] font-medium text-ink">
                              {row.model}
                            </span>
                            {row.current ? (
                              <span className="shrink-0 rounded-full border border-accent-line/60 bg-accent-soft px-2 py-px text-[9.5px] font-medium text-accent">
                                当前
                              </span>
                            ) : null}
                            <div className="ml-auto flex shrink-0 items-center gap-3.5 font-mono text-[11px] text-ink2">
                              <span className="hidden w-[38px] text-right text-ink3 sm:inline">
                                {row.segments} 段
                              </span>
                              <span className="w-[56px] text-right font-medium text-ink">
                                {compactTokens(row.tokens)}
                              </span>
                              <span className="w-[42px] text-right text-ink3">
                                {(share * 100).toFixed(1)}%
                              </span>
                              <span className="hidden w-[58px] text-right text-ink3 sm:inline">
                                {row.tps ? `${row.tps.toFixed(1)} tok/s` : "—"}
                              </span>
                            </div>
                          </div>
                          <div className="mt-2 pl-[36px]">
                            <div className="h-[5px] w-full overflow-hidden rounded-full bg-well shadow-[var(--shadow-inset)]">
                              <div
                                className="h-full rounded-full transition-[width] duration-500 ease-[var(--ease-spring)]"
                                style={{
                                  width: `${Math.max(1.5, share * 100)}%`,
                                  background: barColor,
                                }}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-2 flex items-center gap-2 border-t border-line pt-3 text-[11px]">
                    <span className="font-medium text-ink2">合计</span>
                    <span className="ml-auto font-mono text-ink2">
                      {usage.sessions} 段 · {compactTokens(usage.totalTokens)}
                    </span>
                    <span className="hidden w-[58px] text-right font-mono text-ink2 sm:inline">
                      {usage.averageDecode ? `${usage.averageDecode.toFixed(1)} tok/s` : "—"}
                    </span>
                  </div>
                </>
              )}
            </Card>

            <Card
              className="stagger-rise rounded-[16px] p-5"
              style={{ "--stagger": 3 } as CSSProperties}
            >
              <SectionTitle
                title="最近请求"
                meta={active.length > 0 ? `${active.length} 个进行中` : undefined}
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

              {filteredRequests.length === 0 ? (
                <div className="mt-3 flex items-center justify-between gap-3 rounded-[12px] border border-dashed border-line bg-well/40 px-4 py-4 text-[12px] text-ink3">
                  <span className="flex items-center gap-2">
                    <Icon name="transfer" size={13} className="text-ink3/70" />
                    <span>暂无最近请求</span>
                  </span>
                  <span className="font-mono text-[11px] text-ink3/75">
                    127.0.0.1:{gatewayPort}
                  </span>
                </div>
              ) : (
                <div className="mt-3 flex flex-col">
                  <div
                    className="tactile-pill-well grid items-center gap-2.5 rounded-[9px] px-2.5 py-1.5 text-[11px] font-medium text-ink3"
                    style={{
                      gridTemplateColumns: "60px 64px minmax(0,1fr) 62px 84px 60px 14px",
                    }}
                  >
                    <span>状态</span>
                    <span>协议</span>
                    <span>模型</span>
                    <span className="text-right">首字</span>
                    <span className="text-right">解码</span>
                    <span className="text-right">上下文</span>
                    <span />
                  </div>
                  <div className="mt-1 flex flex-col">
                    {filteredRequests.map((row) => (
                      <RequestRow key={row.id} row={row} />
                    ))}
                  </div>
                </div>
              )}
            </Card>
          </div>

          <aside className="min-w-0 space-y-4">
            <Card
              className="stagger-rise rounded-[16px] p-5"
              style={{ "--stagger": 2 } as CSSProperties}
            >
              <Heatmap daily={usage.daily} />
            </Card>

            <Card
              className="stagger-rise rounded-[16px] p-5"
              style={{ "--stagger": 3 } as CSSProperties}
            >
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
            </Card>

            <Card
              className="stagger-rise rounded-[16px] p-5"
              style={{ "--stagger": 4 } as CSSProperties}
            >
              <EndpointSection
                base={gatewayBase}
                claude={gatewayClaude}
                running={gateway.running}
                onTest={gateway.running ? () => void testGateway() : undefined}
                onSnippets={() => setSnippetsOpen(true)}
              />
            </Card>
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
  icon,
  label,
  value,
  unit,
  sub,
  progress,
  barColor,
}: {
  icon: IconName;
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  sub?: ReactNode;
  progress?: number;
  barColor?: string;
}) {
  const empty = value === "—" || value === null || value === undefined;
  return (
    <Card
      className="flex min-w-0 flex-col rounded-[16px] p-4.5"
      style={{
        backgroundImage:
          "radial-gradient(180px circle at 100% 0%, color-mix(in oklab, var(--accent-fill) 7%, transparent), transparent 72%), var(--surface-grad)",
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11.5px] font-medium text-ink2">{label}</span>
        <span className="icon-tile flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] text-accent">
          <Icon name={icon} size={12} />
        </span>
      </div>
      <div className="mt-2.5 flex max-w-full items-baseline gap-1.5">
        <span
          className={cx(
            "num truncate text-[28px] leading-none font-semibold tracking-[-0.03em] sm:text-[30px]",
            empty ? "text-ink3" : "text-ink",
          )}
        >
          {value}
        </span>
        {unit ? (
          <span className="shrink-0 text-[12px] font-medium text-ink3">{unit}</span>
        ) : null}
      </div>
      {progress !== undefined ? (
        <div className="mt-2.5 h-[4px] w-full overflow-hidden rounded-full bg-well shadow-[var(--shadow-inset)]">
          <div
            className="h-full rounded-full transition-[width] duration-500 ease-[var(--ease-spring)]"
            style={{
              width: `${progress > 0 ? Math.max(2, Math.min(1, progress) * 100) : 0}%`,
              background: barColor ?? "var(--accent-fill)",
            }}
          />
        </div>
      ) : null}
      {sub ? (
        <div className="mt-auto pt-2 truncate text-[11px] text-ink3">{sub}</div>
      ) : null}
    </Card>
  );
}

/* ——— 最近请求行 ——— */

type RecentRow = {
  id: string;
  status: "decode" | "prefill" | "done" | "failed";
  dialect: string;
  model: string;
  ttftMs: number | null;
  decodeTps: number | null;
  ctxTokens: number | null;
};

function buildRecentRows(active: ActiveProgress[], recent: RequestRecord[]): RecentRow[] {
  const live: RecentRow[] = active.map((row) => ({
    id: `active-${row.id}`,
    status: row.firstTokenSeconds === null ? "prefill" : "decode",
    dialect: row.protocol,
    model: row.model,
    ttftMs: row.firstTokenSeconds === null ? null : row.firstTokenSeconds * 1000,
    decodeTps: row.tps,
    ctxTokens: null,
  }));
  const done: RecentRow[] = recent.map((row) => ({
    id: row.id,
    status: row.error ? "failed" : "done",
    dialect: row.protocol,
    model: row.model,
    ttftMs: row.firstTokenMs,
    decodeTps: row.decodeTps,
    ctxTokens: row.promptTokens,
  }));
  return [...live, ...done];
}

const statusMeta: Record<
  RecentRow["status"],
  { label: string; color: string; live: boolean }
> = {
  decode: { label: "解码", color: "var(--good)", live: true },
  prefill: { label: "预填", color: "var(--info)", live: true },
  failed: { label: "失败", color: "var(--bad)", live: false },
  done: { label: "完成", color: "var(--ink3)", live: false },
};

function dialectTint(dialect: string): string {
  if (dialect === "openai") return "var(--accent)";
  if (dialect === "anthropic" || dialect === "claude") return "var(--warn)";
  return "var(--ink2)";
}

function RequestRow({ row }: { row: RecentRow }) {
  const toast = useApp((state) => state.toast);
  const meta = statusMeta[row.status];
  const tint = dialectTint(row.dialect);
  const ttftText = row.ttftMs ? `${Math.round(row.ttftMs)} ms` : "—";
  const decodeText = row.decodeTps ? `${compact(row.decodeTps)} tok/s` : "—";
  const summary = `${row.dialect} · ${row.model} · TTFT ${ttftText} · Decode ${decodeText} · Ctx ${tokens(row.ctxTokens)}`;

  return (
    <button
      type="button"
      onClick={() => {
        void copyText(summary).then((ok) => {
          if (ok) toast("success", "请求摘要已复制");
        });
      }}
      className="group -mx-2 grid h-[38px] items-center gap-2.5 rounded-[9px] px-2 text-left transition-colors hover:bg-well/45 tactile"
      style={{ gridTemplateColumns: "60px 64px minmax(0,1fr) 62px 84px 60px 14px" }}
      title="点击复制请求摘要"
    >
      <span className="flex items-center gap-1.5">
        <span
          className={cx("h-1.5 w-1.5 shrink-0 rounded-full", meta.live && "breathing-dot")}
          style={{ background: meta.color }}
        />
        <span
          className={cx(
            "truncate text-[12px] font-medium",
            meta.live ? "text-ink" : "text-ink2",
          )}
        >
          {meta.label}
        </span>
      </span>
      <span>
        <span
          className="inline-flex h-[18px] items-center rounded-[5px] px-[5px] font-mono text-[9.5px] font-medium"
          style={{ color: tint, background: `color-mix(in oklab, ${tint} 10%, transparent)` }}
        >
          {row.dialect || "API"}
        </span>
      </span>
      <span className="truncate text-[12.5px] text-ink">{displayModel(row.model)}</span>
      <span className="num truncate text-right text-[11.5px] text-ink2">{ttftText}</span>
      <span
        className={cx(
          "num truncate text-right text-[11.5px] font-semibold",
          row.decodeTps ? "text-ink" : "text-ink3",
        )}
      >
        {decodeText}
      </span>
      <span className="num truncate text-right text-[11.5px] text-ink3">
        {tokens(row.ctxTokens)}
      </span>
      <span className="flex justify-end opacity-0 transition-opacity group-hover:opacity-100">
        <Icon name="copy" size={10.5} className="text-ink3" />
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
      <div className="py-2.5">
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

      <div className="py-2.5">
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

      <SpecRow label="首字 / 预填充">
        <span className="num text-[12.5px] font-medium text-ink2">
          <span className={latestTtft ? "text-ink" : "text-ink3/60"}>
            {latestTtft ? `${Math.round(latestTtft)} ms` : "—"}
          </span>
          <span className="mx-1.5 text-ink3/50">·</span>
          <span
            className={
              running && runtime?.avgPrefillTps ? "text-ink" : "text-ink3/60"
            }
          >
            {running && runtime?.avgPrefillTps
              ? `${compact(runtime.avgPrefillTps)} tok/s`
              : "—"}
          </span>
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
    <div className="flex h-10 items-center justify-between gap-3">
      <span className="text-[12px] text-ink3">{label}</span>
      <div className="min-w-0 text-right">{children}</div>
    </div>
  );
}

/* ——— 活跃日历 ——— */

function Heatmap({ daily }: { daily: Map<string, number> }) {
  const [hoveredCell, setHoveredCell] = useState<{
    key: string;
    value: number;
  } | null>(null);
  const weeks = 20;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekday = (today.getDay() + 6) % 7;
  const start = new Date(today);
  start.setDate(today.getDate() - weekday - (weeks - 1) * 7);
  const cells: Array<{ key: string; date: Date; value: number }> = [];
  for (let week = 0; week < weeks; week += 1) {
    for (let day = 0; day < 7; day += 1) {
      const date = new Date(start);
      date.setDate(start.getDate() + week * 7 + day);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      cells.push({ key, date, value: daily.get(key) ?? 0 });
    }
  }
  const max = Math.max(1, ...cells.map((cell) => cell.value));
  const level = (value: number) => {
    if (value <= 0) return 0;
    const ratio = value / max;
    if (ratio > 0.66) return 4;
    if (ratio > 0.38) return 3;
    if (ratio > 0.15) return 2;
    return 1;
  };
  const monthLabels: Array<{ index: number; label: string }> = [];
  let lastMonth = -1;
  for (let week = 0; week < weeks; week += 1) {
    const date = cells[week * 7].date;
    if (date.getMonth() !== lastMonth) {
      monthLabels.push({ index: week, label: `${date.getMonth() + 1}月` });
      lastMonth = date.getMonth();
    }
  }

  const levelBg = (l: number) =>
    l === 0
      ? "color-mix(in oklab, var(--ink3) 18%, transparent)"
      : `color-mix(in oklab, var(--accent-fill) ${[0, 28, 48, 72, 100][l]}%, transparent)`;

  return (
    <div>
      <SectionTitle
        title="活跃日历"
        meta={!hoveredCell ? "最近 20 周" : undefined}
        actions={
          hoveredCell ? (
            <span className="glass-panel inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[9.5px] text-ink2 animate-fade-in">
              <span>{hoveredCell.key}</span>
              <span className="text-ink3">·</span>
              <span className="font-semibold text-accent">
                {compactTokens(hoveredCell.value)}
              </span>
              <span>tokens</span>
            </span>
          ) : null
        }
      />
      <div className="mt-3">
        <div className="flex gap-1.5">
          <div className="w-4 shrink-0" />
          <div className="relative h-[14px] min-w-0 flex-1">
            {monthLabels.map((label) => (
              <span
                key={`${label.label}-${label.index}`}
                className="absolute top-0 font-mono text-[9px] text-ink3"
                style={{ left: `${(label.index / weeks) * 100}%` }}
              >
                {label.label}
              </span>
            ))}
          </div>
        </div>
        <div className="mt-1 flex gap-1.5">
          <div className="flex w-4 shrink-0 flex-col justify-between py-[2px] font-mono text-[8.5px] text-ink3">
            <span>一</span>
            <span>三</span>
            <span>五</span>
          </div>
          <div
            className="grid min-w-0 flex-1 gap-[3px]"
            style={{
              gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))`,
              gridTemplateRows: "repeat(7, minmax(0, 1fr))",
              gridAutoFlow: "column",
            }}
            onMouseLeave={() => setHoveredCell(null)}
          >
            {cells.map((cell) => {
              const l = level(cell.value);
              return (
                <span
                  key={cell.key}
                  onMouseEnter={() =>
                    setHoveredCell({ key: cell.key, value: cell.value })
                  }
                  title={`${cell.key} · ${cell.value} tokens`}
                  className="relative aspect-square w-full cursor-default rounded-[3px] border border-line/70 transition-transform duration-150 ease-[var(--ease-spring-snappy)] hover:z-10 hover:scale-[1.35]"
                  style={{ background: levelBg(l) }}
                />
              );
            })}
          </div>
        </div>
        <div className="mt-2.5 flex items-center justify-end gap-1.5 font-mono text-[9px] text-ink3">
          <span>少</span>
          {[0, 1, 2, 3, 4].map((l) => (
            <span
              key={l}
              className="h-[8px] w-[8px] rounded-[2px]"
              style={{ background: levelBg(l) }}
            />
          ))}
          <span>多</span>
        </div>
      </div>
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
      <div className="mt-3 flex flex-col gap-2">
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
      className="tactile-trough group flex h-10 w-full items-center gap-2 rounded-[11px] px-3 text-left transition-[border-color,background-color,transform] hover:border-accent-line/60 tactile"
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

function summarizeModels(models: ModelUsage[]) {
  if (models.length <= 5) return models;
  const head = models.slice(0, 5);
  const rest = models.slice(5);
  const others: ModelUsage = {
    model: `其他 ${rest.length} 个模型`,
    rawModel: "",
    tokens: rest.reduce((sum, row) => sum + row.tokens, 0),
    segments: rest.reduce((sum, row) => sum + row.segments, 0),
    tps: null,
    current: false,
    isOther: true,
  };
  return [...head, others];
}

function usageModelName(model: string | null): string {
  if (!model) return "未知模型";
  const base = model.split(":")[0];
  const variant = model.includes(":") ? model.split(":").slice(1).join(":") : "";
  const repo = base.includes("/")
    ? base.split("/").filter(Boolean).pop() ?? base
    : base.includes("--")
      ? base.split("--").slice(1).join("--")
      : base;
  return variant ? `${repo}:${variant}` : repo;
}

function compactTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`;
  return String(Math.round(value));
}
