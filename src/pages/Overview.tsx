// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { FamilyMark } from "../components/FamilyMark";
import { isImageModel, isSpeechModel } from "../lib/capabilities";
import { Icon } from "../components/Icon";
import { Sparkline, type SparkPoint } from "../components/Sparkline";
import {
  Button,
  CopyButton,
  EngineMark,
  IconButton,
  Modal,
  PulseDot,
  Segmented,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import {
  bytes,
  copyText,
  cx,
  dateKey,
  displayModel,
  duration,
  gb,
  memory,
  modelQuant,
  rate,
  relativeTime,
  stateLabel,
  tokens,
  tokensShort,
  uptime,
} from "../lib/format";
import {
  appendSeriesPoint,
  buildSevenDayActivity,
  useAnimatedNumber,
  useNowTick,
  useStabilizedLiveRate,
  type DayActivityPoint,
} from "../lib/overviewMetrics";
import type {
  ActiveProgress,
  ChatThread,
  MetricsSnapshot,
  RequestRecord,
} from "../lib/types";
import { useApp } from "../store";

type RequestFilter = "all" | "chat" | "api";

// 概览的实时轮询统一为一秒一拍：解码读数由 store 的共享管线驱动，
// 米器与曲线采样跟同一节奏。
const METRICS_POLL_MS = 1000;
const LIVE_TICK_MS = 1000;

function tokenPair(done: number, total: number): string {
  if (total >= 100000) {
    return `${done > 0 ? tokensShort(done) : "0"} / ${tokensShort(total)} tok`;
  }
  return `${tokens(done)} / ${tokens(total)} tok`;
}

export function OverviewPage() {
  const { t } = useTranslation();
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const settings = useApp((state) => state.snapshot?.settings);
  const gateway = useApp((state) => state.snapshot?.gateway);
  const hardware = useApp((state) => state.snapshot?.hardware);
  const chat = useApp((state) => state.snapshot?.chat);
  const snapshotMetrics = useApp((state) => state.snapshot?.metrics);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const engineThroughput = useApp((state) => state.engineThroughput);
  // 解码速率读 store 的共享稳定管线（每秒一拍，EMA + 断流保持）：
  // 顶栏渲染的是同一份，两处数字与节奏始终同步。
  const decodeLive = useApp((state) => state.liveDecodeRate);
  const setPage = useApp((state) => state.setPage);
  const openSettingsSection = useApp((state) => state.openSettingsSection);
  const switchModel = useApp((state) => state.switchModel);
  const switchingModel = useApp((state) => state.switchingModel);
  const toast = useApp((state) => state.toast);

  const [metrics, setMetrics] = useState<MetricsSnapshot | null>(null);
  const [metricsAtMs, setMetricsAtMs] = useState<number>(() => Date.now());
  const [prefillSeries, setPrefillSeries] = useState<SparkPoint[]>([]);
  const [decodeSeries, setDecodeSeries] = useState<SparkPoint[]>([]);
  const [filter, setFilter] = useState<RequestFilter>("all");
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [modelMenuAnchor, setModelMenuAnchor] = useState<{
    top: number;
    right: number;
  } | null>(null);
  const [powerBusy, setPowerBusy] = useState(false);
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [gatewayLatencyMs, setGatewayLatencyMs] = useState<number | null>(null);
  const [testingGateway, setTestingGateway] = useState(false);
  const modelButtonRef = useRef<HTMLDivElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);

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
  // The switcher spans every engine, not just the selected one: each engine is
  // a group, and picking a model from another group hands the switch to that
  // engine the same way the chat page's picker does.
  const modelGroups = useMemo(
    () =>
      engines
        .map((row) => ({
          engine: row,
          models: row.models.filter(
            (model) => !isImageModel(model) && !isSpeechModel(model),
          ),
        }))
        .filter((group) => group.models.length > 0),
    [engines],
  );

  useEffect(() => {
    if (!modelMenuOpen) return;
    const close = () => setModelMenuOpen(false);
    // Capture-phase scroll follows the whole document so the menu closes when
    // its anchor moves. The menu's own list scrolls too, though, and its scroll
    // events land in the same capture phase — only outside scrolls should
    // dismiss it.
    const closeOnScroll = (event: Event) => {
      if (modelMenuRef.current?.contains(event.target as Node)) return;
      close();
    };
    window.addEventListener("resize", close);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [modelMenuOpen]);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const next = await api.metrics();
        if (alive) {
          setMetrics(next);
          setMetricsAtMs(Date.now());
        }
      } catch {
        // First paint can race the meter; next tick recovers.
      }
    };
    void tick();
    if (!running) {
      return () => {
        alive = false;
      };
    }
    const timer = window.setInterval(tick, METRICS_POLL_MS);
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

  const activeCount = running
    ? Math.max(runtime?.activeRequests ?? 0, live.active.length)
    : 0;
  const waitingCount = running
    ? Math.max(
        engineThroughput?.waitingRequests ?? 0,
        runtime?.throughput?.waitingRequests ?? 0,
        runtime?.waitingRequests ?? 0,
      )
    : 0;
  const busy = running && (activeCount > 0 || waitingCount > 0);

  const effectiveThroughput = busy ? (engineThroughput ?? runtime?.throughput ?? null) : null;

  // Prefill keeps its last measurement after the request moves on to decode:
  // the engine's `current_prefill_batch` still holds it, so the card shows the
  // number without the LIVE badge instead of falling back to "—".
  const lastPrefillTps =
    runtime?.state === "ready"
      ? ((engineThroughput ?? runtime?.throughput)?.lastPrefillTps ?? null)
      : null;

  const rawPrefillLive = effectiveThroughput?.livePrefillTps ?? null;

  const resetKey = `${engine?.id ?? ""}::${model ?? ""}::${running ? "1" : "0"}`;
  const prefillLive = useStabilizedLiveRate(rawPrefillLive, busy, resetKey, 1200);

  // Reset series cleanly when switching engine or model.
  useEffect(() => {
    setPrefillSeries([]);
    setDecodeSeries([]);
  }, [engine?.id, model]);

  // Seed decode waveform once from backend 60s meter samples when opening mid-stream.
  const seededRef = useRef(false);
  useEffect(() => {
    seededRef.current = false;
  }, [engine?.id, model]);

  useEffect(() => {
    if (seededRef.current || decodeSeries.length > 0) return;
    const activeSamples = live.samples.filter((point) => point.tps > 0.05);
    if (activeSamples.length >= 2) {
      seededRef.current = true;
      setDecodeSeries(activeSamples);
    }
  }, [live.samples, decodeSeries.length]);

  // Keep both waveforms progressing steadily without hot-swapping sources.
  useEffect(() => {
    const prefillVal = prefillLive.value;
    const decodeVal = decodeLive.value;
    const sampleAt =
      effectiveThroughput?.takenAt && effectiveThroughput.takenAt > 0
        ? effectiveThroughput.takenAt
        : Date.now() / 1000;

    if (prefillLive.isLive && prefillVal !== null && prefillVal > 0.05) {
      setPrefillSeries((prev) => appendSeriesPoint(prev, sampleAt, prefillVal));
    }
    if (decodeLive.isLive && decodeVal !== null && decodeVal > 0.05) {
      setDecodeSeries((prev) => appendSeriesPoint(prev, sampleAt, decodeVal));
    }
  }, [
    effectiveThroughput?.takenAt,
    prefillLive.isLive,
    prefillLive.value,
    decodeLive.isLive,
    decodeLive.value,
  ]);

  useEffect(() => {
    if (!prefillLive.isLive && !decodeLive.isLive) return;
    const timer = window.setInterval(() => {
      const nowSec = Date.now() / 1000;
      if (prefillLive.isLive && prefillLive.value !== null && prefillLive.value > 0.05) {
        setPrefillSeries((prev) => appendSeriesPoint(prev, nowSec, prefillLive.value!));
      }
      if (decodeLive.isLive && decodeLive.value !== null && decodeLive.value > 0.05) {
        setDecodeSeries((prev) => appendSeriesPoint(prev, nowSec, decodeLive.value!));
      }
    }, LIVE_TICK_MS);
    return () => window.clearInterval(timer);
  }, [prefillLive.isLive, prefillLive.value, decodeLive.isLive, decodeLive.value]);

  const nowMs = useNowTick(
    running || activeCount > 0,
    live.active.length > 0 ? 500 : 1000,
  );

  const earliestCreatedAt = useMemo(() => {
    let earliest: number | null = null;
    for (const thread of chat?.threads ?? []) {
      for (const message of thread.messages) {
        if (
          typeof message.createdAt === "number" &&
          message.createdAt > 0 &&
          (earliest === null || message.createdAt < earliest)
        ) {
          earliest = message.createdAt;
        }
      }
    }
    return earliest;
  }, [chat?.threads]);

  const recent = live.recent;
  const active = live.active;

  const prefill = useMemo(() => {
    const val = prefillLive.isLive ? prefillLive.value : null;
    const isLive = val !== null && val > 0.05;
    return {
      value: isLive ? val : null,
      isLive,
      pendingTokens: effectiveThroughput?.pendingPrefillTokens ?? 0,
    };
  }, [
    prefillLive.isLive,
    prefillLive.value,
    effectiveThroughput?.pendingPrefillTokens,
  ]);

  const decode = useMemo(() => {
    const val = decodeLive.isLive ? decodeLive.value : null;
    const isLive = val !== null && val > 0.05;
    return {
      value: isLive ? val : null,
      isLive,
    };
  }, [decodeLive.isLive, decodeLive.value]);

  const prefillDisplay =
    prefill.value ??
    (lastPrefillTps !== null && lastPrefillTps > 0.05 ? lastPrefillTps : null);

  const cacheHitInfo = useMemo<{
    rate: number | null;
    source: "engine" | "recent" | null;
  }>(() => {
    if (
      running &&
      runtime?.cacheHitRate !== null &&
      runtime?.cacheHitRate !== undefined
    ) {
      return {
        rate: Math.max(0, Math.min(1, runtime.cacheHitRate)),
        source: "engine",
      };
    }
    let cached = 0;
    let prompt = 0;
    for (const row of recent.slice(0, 20)) {
      cached += row.cachedTokens;
      prompt += row.promptTokens;
    }
    if (prompt <= 0) return { rate: null, source: null };
    return { rate: Math.min(1, cached / prompt), source: "recent" };
  }, [running, runtime?.cacheHitRate, recent]);

  const activeExactContext = useMemo(() => {
    const engineId = engine?.id;
    const activeExact = active.reduce((best, row) => {
      if (engineId && row.engine !== engineId) return best;
      if (
        model &&
        row.model !== model &&
        displayModel(row.model) !== displayModel(model)
      ) {
        return best;
      }
      if (row.promptEstimated || (row.promptTokens ?? 0) <= 0) return best;
      return Math.max(best, (row.promptTokens ?? 0) + row.tokens);
    }, 0);
    const engineCtx =
      running && (runtime?.contextTokens ?? 0) > 0
        ? (runtime?.contextTokens ?? 0)
        : 0;
    return Math.max(activeExact, engineCtx);
  }, [active, engine?.id, model, running, runtime?.contextTokens]);

  const activeEstimatedContext = useMemo(() => {
    const engineId = engine?.id;
    return active.reduce((best, row) => {
      if (engineId && row.engine !== engineId) return best;
      if ((row.promptTokens ?? 0) <= 0) return best;
      return Math.max(best, (row.promptTokens ?? 0) + row.tokens);
    }, 0);
  }, [active, engine?.id]);

  const contextUsed = useMemo(() => {
    // Context occupancy is live state: what the engine reports holding plus
    // what in-flight requests carry. A stopped or freshly started engine with
    // no requests holds nothing, no matter what previous sessions or the chat
    // log used to send.
    if (!running) return 0;
    return Math.max(activeExactContext, activeEstimatedContext);
  }, [running, activeExactContext, activeEstimatedContext]);

  const elapsedDriftSeconds = metrics ? Math.max(0, (nowMs - metricsAtMs) / 1000) : 0;
  const activeRows = useMemo(
    () =>
      buildActiveRows(
        active,
        chat?.threads ?? [],
        prefill.value,
        decode.value,
        elapsedDriftSeconds,
      ),
    [active, chat?.threads, prefill.value, decode.value, elapsedDriftSeconds],
  );
  const doneRows = useMemo(() => buildDoneRows(recent), [recent]);
  const filteredDone = useMemo(() => {
    const list =
      filter === "chat"
        ? doneRows.filter((row) => row.dialect === "chat")
        : filter === "api"
          ? doneRows.filter((row) => row.dialect !== "chat")
          : doneRows;
    return list;
  }, [doneRows, filter]);

  const sevenDays = useMemo(
    () => buildSevenDayActivity(live.usage.days, nowMs),
    [live.usage.days, nowMs],
  );
  const todayUsage = sevenDays[sevenDays.length - 1];

  const animatedPrefill = useAnimatedNumber(prefillDisplay, 280);
  const animatedDecode = useAnimatedNumber(decode.value, 280);
  const ceiling = runtime?.contextWindow ?? null;
  const ctxShare =
    ceiling && ceiling > 0 ? Math.min(1, contextUsed / ceiling) : 0;
  const animatedCtxPct = useAnimatedNumber(
    ceiling ? ctxShare * 100 : null,
    320,
  );

  if (!settings || !gateway || !hardware) return null;

  const gatewayPort = settings.gatewayPort ?? 9000;
  const gatewayBase =
    gateway.baseUrl || `http://127.0.0.1:${gatewayPort}/v1`;
  const gatewayClaude = gatewayBase.replace(/\/v1\/?$/, "");

  // 数据视觉与英雄区环境光统一跟随主题色；家族色只出现在家族徽标/标记（FamilyMark）。
  const accent = "var(--accent)";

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
      ? t("overview.uptime", { uptime: runUptime })
      : earliestCreatedAt
        ? t("overview.since", { date: dateKey(earliestCreatedAt) })
        : null,
  ].filter(Boolean) as string[];

  const isReady = runtime?.state === "ready";
  const isStarting =
    runtime?.state === "starting" || runtime?.state === "loading";
  const isFailed =
    runtime?.state === "failed" || runtime?.state === "unreachable";

  const phaseLive: "prefill" | "decode" | "active" | "idle" = prefill.isLive
    ? "prefill"
    : decode.isLive
      ? "decode"
      : activeCount > 0
        ? "active"
        : "idle";

  const statusColor =
    phaseLive === "prefill"
      ? "var(--info)"
      : phaseLive === "decode"
        ? "var(--good)"
        : isStarting
          ? "var(--warn)"
          : isFailed
            ? "var(--bad)"
            : isReady
              ? "var(--good)"
              : "var(--ink3)";

  const handleStart = async () => {
    if (!engine) {
      openSettingsSection("engines");
      return;
    }
    setPowerBusy(true);
    try {
      await api.startEngine(engine.id, model);
      toast("info", t("overview.engineStarting", { name: engine.name }));
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setPowerBusy(false);
    }
  };

  const testGateway = async () => {
    setTestingGateway(true);
    const started = performance.now();
    try {
      const base = gatewayBase.replace(/\/v1\/?$/, "");
      const response = await fetch(`${base}/v1/models`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as { data?: unknown[] };
      const elapsed = Math.max(1, Math.round(performance.now() - started));
      setGatewayLatencyMs(elapsed);
      toast("success", t("overview.gatewayOk", { count: payload.data?.length ?? 0, ms: elapsed }));
    } catch (error) {
      setGatewayLatencyMs(null);
      toast("error", t("overview.gatewayFail", { error: errorMessage(error) }));
    } finally {
      setTestingGateway(false);
    }
  };

  const statusText =
    phaseLive === "prefill"
      ? t("overview.statusPrefill")
      : phaseLive === "decode"
        ? t("overview.statusDecode")
        : isReady
          ? t("overview.statusRunning")
          : isStarting && runtime
            ? stateLabel(runtime.state)
            : isFailed && runtime
              ? stateLabel(runtime.state)
              : t("overview.statusStopped");

  const memoryBytes = running ? (runtime?.memoryBytes ?? null) : null;
  const totalMem = runtime?.unifiedMemoryBytes || hardware.memoryBytes;
  const memoryFraction =
    memoryBytes && totalMem > 0 ? Math.min(1, memoryBytes / totalMem) : 0;
  const peakFraction =
    running && runtime?.peakMemoryBytes && totalMem > 0
      ? Math.min(1, runtime.peakMemoryBytes / totalMem)
      : null;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[1360px] flex-col gap-3 px-5 pb-4 pt-4">
        {/* 1. 顶部动态 Hero 舞台 */}
        <section
          className="overview-card relative shrink-0 overflow-hidden rounded-[18px] px-5 py-3.5"
        >
          {/* 相位响应式环境光晕 */}
          <div
            aria-hidden="true"
            className={cx(
              "pointer-events-none absolute -top-24 -left-16 h-[240px] w-[420px] rounded-full blur-3xl transition-all duration-700",
              phaseLive !== "idle" || isReady ? "overview-aura-live" : "opacity-35",
            )}
            style={{
              background: `radial-gradient(closest-side, color-mix(in oklab, ${accent} ${
                phaseLive !== "idle" ? "18%" : isReady ? "12%" : "6%"
              }, transparent), transparent 72%)`,
            }}
          />

          <div className="relative flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div
                className="relative flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[12px] transition-shadow duration-500"
                style={{
                  boxShadow:
                    running || phaseLive !== "idle"
                      ? `0 0 0 1px color-mix(in oklab, ${accent} 32%, transparent), 0 8px 22px -10px color-mix(in oklab, ${accent} 55%, transparent)`
                      : "0 0 0 1px var(--line)",
                  background: "var(--canvas)",
                }}
              >
                {model ? (
                  <FamilyMark id={model} hint={selectedRow?.family} size={38} bare />
                ) : engine ? (
                  <EngineMark
                    engine={engine.id}
                    accent={engine.accent}
                    size={38}
                    className="rounded-[10px]"
                  />
                ) : (
                  <Icon name="chip" size={22} className="text-ink3" />
                )}
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1
                    className={cx(
                      "truncate text-[19px] leading-tight font-semibold tracking-[-0.025em] sm:text-[21px]",
                      model ? "text-ink" : "text-ink3",
                    )}
                  >
                    {model ? displayModel(model) : engine ? t("overview.noModelSelected") : t("overview.noEngineInstalled")}
                  </h1>
                  <span
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium leading-none transition-colors duration-300"
                    style={{
                      color: statusColor,
                      borderColor: `color-mix(in oklab, ${statusColor} 26%, transparent)`,
                      background: `color-mix(in oklab, ${statusColor} 10%, transparent)`,
                    }}
                  >
                    {phaseLive !== "idle" || isReady || isStarting ? (
                      <PulseDot color={statusColor} size={5.5} active />
                    ) : (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          backgroundColor: isFailed ? "var(--bad)" : "var(--ink3)",
                          opacity: isFailed ? 1 : 0.45,
                        }}
                      />
                    )}
                    <span>{statusText}</span>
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
                      {engine || index > 0 ? (
                        <span className="text-ink3/45">·</span>
                      ) : null}
                      <span className="num">{item}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {running ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon="chat"
                  onClick={() => setPage("chat")}
                >
                  {t("overview.goChat")}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  icon="play"
                  loading={powerBusy}
                  onClick={() => void handleStart()}
                >
                  {engine ? t("overview.startEngine") : t("overview.configureEngine")}
                </Button>
              )}
              {engine ? (
                <div ref={modelButtonRef}>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="models"
                    onClick={() => {
                      if (!modelMenuOpen) {
                        const rect = modelButtonRef.current?.getBoundingClientRect();
                        if (rect) {
                          setModelMenuAnchor({
                            top: rect.bottom + 6,
                            right: Math.max(8, window.innerWidth - rect.right),
                          });
                        }
                      }
                      setModelMenuOpen((value) => !value);
                    }}
                  >
                    {t("overview.switchModel")}
                  </Button>
                </div>
              ) : null}
              {engine && modelMenuOpen && modelMenuAnchor
                ? createPortal(
                    <>
                      <div
                        className="fixed inset-0 z-[70]"
                        onMouseDown={() => setModelMenuOpen(false)}
                      />
                      <div
                        ref={modelMenuRef}
                        className="glass-panel animate-popover-in fixed z-[71] w-[300px] overflow-hidden rounded-[12px] p-1"
                        style={{
                          top: modelMenuAnchor.top,
                          right: modelMenuAnchor.right,
                        }}
                      >
                        <div className="px-2 pb-1 pt-0.5 text-[10.5px] font-medium tracking-[0.04em] text-ink3">
                          {t("overview.switchTo")}
                        </div>
                        <div className="max-h-[320px] overflow-y-auto">
                          {modelGroups.length === 0 ? (
                            <div className="px-2 py-2 text-[11.5px] text-ink3">
                              {t("overview.noChatModels")}
                            </div>
                          ) : (
                            modelGroups.map((group, index) => {
                              const isCurrentEngine =
                                group.engine.id === engine?.id;
                              return (
                                <div
                                  key={group.engine.id}
                                  className={cx(
                                    "pb-0.5",
                                    index > 0 &&
                                      "mt-0.5 border-t border-line/70 pt-0.5",
                                  )}
                                >
                                  <div className="flex items-center gap-1.5 px-2 pb-1 pt-1.5 text-[10.5px] font-medium text-ink3">
                                    <EngineMark
                                      engine={group.engine.id}
                                      accent={group.engine.accent}
                                      size={12}
                                    />
                                    <span className="truncate">
                                      {group.engine.name}
                                    </span>
                                    {isCurrentEngine ? (
                                      <span className="ml-auto shrink-0 rounded-[5px] bg-well px-1.5 py-px text-[9.5px]">
                                        {t("overview.current")}
                                      </span>
                                    ) : null}
                                  </div>
                                  {group.models.map((row) => {
                                    const active =
                                      isCurrentEngine && row.id === model;
                                    const switching =
                                      switchingModel?.engineId ===
                                        group.engine.id &&
                                      switchingModel.model === row.id;
                                    return (
                                      <button
                                        key={`${group.engine.id}:${row.id}`}
                                        type="button"
                                        disabled={Boolean(switchingModel)}
                                        onClick={() => {
                                          setModelMenuOpen(false);
                                          void switchModel(
                                            group.engine.id,
                                            row.id,
                                          );
                                        }}
                                        className={cx(
                                          "flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12px] transition-colors duration-150",
                                          active
                                            ? "bg-accent-soft text-accent"
                                            : "text-ink2 hover:bg-well/70 hover:text-ink",
                                        )}
                                      >
                                        <span className="min-w-0 flex-1 truncate">
                                          {displayModel(row.id)}
                                        </span>
                                        {row.quantization ? (
                                          <span className="num shrink-0 text-[10px] text-ink3">
                                            {row.quantization}
                                          </span>
                                        ) : null}
                                        {switching ? (
                                          <span className="shrink-0 text-[10px] text-ink3">
                                            {t("overview.switching")}
                                          </span>
                                        ) : active ? (
                                          <Icon
                                            name="check"
                                            size={11}
                                            className="shrink-0"
                                          />
                                        ) : null}
                                      </button>
                                    );
                                  })}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </>,
                    document.body,
                  )
                : null}
            </div>
          </div>

        </section>

        {/* 2. 双主遥测大卡：预填充 & 解码 */}
        <div className="grid shrink-0 grid-cols-5 gap-3">
          {/* 预填充速率 */}
          <section
            className="overview-card flex min-h-0 flex-col rounded-[14px] px-4 py-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
                  style={{
                    color: "var(--accent)",
                    background: "color-mix(in oklab, var(--accent) 12%, transparent)",
                  }}
                >
                  <Icon name="bolt" size={13} />
                </span>
                <span className="text-[12.5px] font-medium text-ink2">{t("overview.prefillRate")}</span>
                {prefill.isLive ? <LiveBadge color="var(--accent)" /> : null}
              </div>
            </div>

            <div className="mt-2 flex items-baseline gap-2">
              <span
                className={cx(
                  "num shrink-0 text-[28px] leading-none font-semibold tracking-[-0.035em]",
                  animatedPrefill ? "text-ink" : "text-ink3",
                )}
              >
                {animatedPrefill ? rate(animatedPrefill) : "—"}
              </span>
              {animatedPrefill ? (
                <span className="shrink-0 text-[12.5px] font-medium text-ink3">tok/s</span>
              ) : null}
              {prefill.pendingTokens > 0 ? (
                // Pending tokens belong beside the value, not in the header:
                // squeezing the header forced the title and this chip to wrap,
                // and their width changed every poll, so the card flickered.
                <span className="num ml-auto min-w-0 truncate text-[10.5px] font-medium text-ink3">
                  {t("overview.pendingTokens", { count: tokens(prefill.pendingTokens) })}
                </span>
              ) : null}
            </div>

            <div className="mt-2">
              <Sparkline
                points={prefillSeries}
                color="var(--accent)"
                height={36}
                live={prefill.isLive}
                formatValue={rate}
              />
            </div>

          </section>

          {/* 解码速率 */}
          <section
            className="overview-card flex min-h-0 flex-col rounded-[14px] px-4 py-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px]"
                  style={{
                    color: "var(--accent)",
                    background: "color-mix(in oklab, var(--accent) 12%, transparent)",
                  }}
                >
                  <Icon name="pulse" size={13} />
                </span>
                <span className="text-[12.5px] font-medium text-ink2">{t("overview.decodeRate")}</span>
                {decode.isLive ? <LiveBadge color="var(--accent)" /> : null}
              </div>
            </div>

            <div className="mt-2 flex items-baseline gap-2">
              <span
                className={cx(
                  "num text-[28px] leading-none font-semibold tracking-[-0.035em]",
                  animatedDecode ? "text-ink" : "text-ink3",
                )}
              >
                {animatedDecode ? rate(animatedDecode) : "—"}
              </span>
              {animatedDecode ? (
                <span className="text-[12.5px] font-medium text-ink3">tok/s</span>
              ) : null}
            </div>

            <div className="mt-2">
              <Sparkline
                points={decodeSeries}
                color="var(--accent)"
                height={36}
                live={decode.isLive}
                formatValue={rate}
              />
            </div>

          </section>
          {/* 上下文占用 */}
          <section
            className="overview-card flex min-h-0 flex-col justify-between rounded-[14px] px-4 py-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-ink3">{t("overview.contextUsage")}</div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span
                    className={cx(
                      "num text-[24px] leading-none font-semibold tracking-[-0.03em]",
                      ceiling || contextUsed > 0 ? "text-ink" : "text-ink3",
                    )}
                  >
                    {ceiling
                      ? `${Math.round(animatedCtxPct ?? ctxShare * 100)}%`
                      : contextUsed > 0
                        ? tokens(contextUsed)
                        : "—"}
                  </span>
                  <span className="truncate text-[11.5px] font-medium text-ink3">
                    {ceiling
                      ? `${tokens(contextUsed)} / ${tokensShort(ceiling)}`
                      : contextUsed > 0
                        ? "tokens"
                        : t("overview.unoccupied")}
                  </span>
                </div>
              </div>
              <ShareRing
                share={ceiling ? ctxShare : 0}
                color={accent}
                size={46}
                label={ceiling ? `${Math.round(ctxShare * 100)}` : "—"}
              />
            </div>

          </section>

          {/* 内存占用 */}
          <section
            className="overview-card flex min-h-0 flex-col justify-between rounded-[14px] px-4 py-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-ink3">{t("overview.memoryUsage")}</div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span
                    className={cx(
                      "num text-[24px] leading-none font-semibold tracking-[-0.03em]",
                      memoryBytes ? "text-ink" : "text-ink3",
                    )}
                  >
                    {memoryBytes ? memory(memoryBytes) : "—"}
                  </span>
                  {totalMem > 0 ? (
                    <span className="num text-[11.5px] font-medium text-ink3">
                      / {gb(totalMem)}
                    </span>
                  ) : null}
                </div>
                {running && runtime?.peakMemoryBytes ? (
                  <div className="num mt-1 text-[10.5px] text-ink3">
                    {t("overview.peakMemory", { value: memory(runtime.peakMemoryBytes) })}
                  </div>
                ) : null}
              </div>
              <ShareRing
                share={memoryFraction}
                color={accent}
                size={46}
                label={
                  memoryBytes && totalMem > 0
                    ? `${Math.round(memoryFraction * 100)}`
                    : "—"
                }
                marker={
                  peakFraction !== null && peakFraction > memoryFraction
                    ? peakFraction
                    : undefined
                }
              />
            </div>
          </section>

          {/* KV 缓存 */}
          <section
            className="overview-card flex min-h-0 flex-col justify-between rounded-[14px] px-4 py-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-ink3">{t("overview.kvCache")}</div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span
                    className={cx(
                      "num text-[24px] leading-none font-semibold tracking-[-0.03em]",
                      cacheHitInfo.rate !== null ? "text-ink" : "text-ink3",
                    )}
                  >
                    {cacheHitInfo.rate !== null
                      ? `${Math.round(cacheHitInfo.rate * 100)}%`
                      : "—"}
                  </span>
                </div>
              </div>
              <ShareRing
                share={cacheHitInfo.rate ?? 0}
                color={accent}
                size={46}
                label={
                  cacheHitInfo.rate !== null
                    ? `${Math.round(cacheHitInfo.rate * 100)}`
                    : "—"
                }
              />
            </div>
          </section>
        </div>

        {/* 4. 下半区工作台分栏 */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:grid-rows-[260px_minmax(0,1fr)]">
          {/* 左列：活跃会话 + 最近请求 */}
          <div className="flex min-h-0 min-w-0 flex-col gap-3 lg:contents">
            {/* 活跃会话 */}
            <section
              className="overview-card flex min-h-0 flex-col overflow-hidden rounded-[14px] px-4 py-3 lg:col-start-1 lg:row-start-1"
            >
              <SectionTitle
                title={t("overview.activeSessions")}
                meta={
                  activeRows.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5 text-good">
                      <PulseDot color="var(--good)" size={5} active />
                      <span className="num">{t("overview.inProgress", { count: activeRows.length })}</span>
                    </span>
                  ) : (
                    <span>{running ? t("overview.standingBy") : t("overview.idle")}</span>
                  )
                }
              />

              {activeRows.length === 0 ? (
                <div className="mt-2 flex min-h-[64px] flex-1 flex-col items-center justify-center gap-1 rounded-[10px] border border-dashed border-line py-5 text-center">
                  <span className="text-[12px] text-ink3">
                    {running ? t("overview.noActiveRequests") : t("overview.engineNotRunning")}
                  </span>
                  <span className="num text-[10.5px] text-ink3/70">
                    {t("overview.todaySummary", {
                      requests: todayUsage?.requests ?? 0,
                      tokens: tokens(todayUsage?.totalTokens ?? 0),
                      port: gatewayPort,
                    })}
                  </span>
                </div>
              ) : (
                <div className="mt-2 flex max-h-[110px] min-h-0 flex-1 flex-col divide-y divide-line/60 overflow-y-auto overflow-x-hidden lg:max-h-none">
                  {activeRows.map((row) => (
                    <ActiveRequestRow key={row.id} row={row} />
                  ))}
                </div>
              )}
            </section>

            {/* 最近请求 */}
            <section
              className="overview-card flex min-h-0 flex-1 flex-col rounded-[14px] px-4 py-3 lg:col-start-1 lg:row-start-2"
            >
              <SectionTitle
                title={t("overview.recentRequests")}
                meta={
                  doneRows.length > 0 ? (
                    <span className="num">{t("overview.recordCount", { count: doneRows.length })}</span>
                  ) : undefined
                }
                actions={
                  <Segmented
                    size="sm"
                    value={filter}
                    onChange={setFilter}
                    options={[
                      { value: "all", label: t("overview.filterAll") },
                      { value: "chat", label: t("overview.filterChat") },
                      { value: "api", label: t("overview.filterApi") },
                    ]}
                  />
                }
              />

              {filteredDone.length === 0 ? (
                <div className="mt-2 flex flex-1 items-center justify-center rounded-[10px] border border-dashed border-line py-6 text-center text-[12px] text-ink3">
                  {t("overview.noRequests")}
                </div>
              ) : (
                <RecentRequestsList rows={filteredDone} />
              )}
            </section>
          </div>

          {/* 右列：近 7 日活跃与运行环境 + 本机接口 */}
          <aside className="flex min-h-0 min-w-0 flex-col gap-3 lg:contents">
            <section
              className="overview-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] px-4 py-3 lg:col-start-2 lg:row-start-1"
            >
              <ActivityAndEnvCard
                days={sevenDays}
                engineName={engine?.name ?? null}
                engineVersion={runtime?.version ?? null}
                port={running ? (runtime?.port ?? null) : null}
                cpuCores={hardware.cpuCores}
                totalMemory={hardware.memoryBytes}
                accent={accent}
              />
            </section>

            <section
              className="overview-card flex min-h-0 flex-col overflow-hidden rounded-[14px] px-4 py-3 lg:col-start-2 lg:row-start-2"
            >
              <EndpointSection
                base={gatewayBase}
                claude={gatewayClaude}
                running={gateway.running}
                latencyMs={gatewayLatencyMs}
                testing={testingGateway}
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
        claude={gatewayClaude}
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
    <div className={cx("flex items-center justify-between gap-3", className)}>
      <div className="flex min-w-0 items-baseline gap-2.5">
        <h2 className="truncate text-[13.5px] font-semibold tracking-[-0.01em] text-ink">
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

function LiveBadge({ color }: { color: string }) {
  const { t } = useTranslation();
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full px-[6px] py-[2px] text-[10px] font-medium leading-none"
      style={{
        color,
        background: `color-mix(in oklab, ${color} 12%, transparent)`,
      }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full breathing-dot"
        style={{ background: color }}
      />
      {t("overview.live")}
    </span>
  );
}

function ShareRing({
  share,
  color,
  size = 46,
  label,
  marker,
}: {
  share: number;
  color: string;
  size?: number;
  label: string;
  marker?: number;
}) {
  const clamped = Math.max(0, Math.min(1, share));
  const strokeWidth = 4;
  const radius = (size - strokeWidth) / 2 - 1;
  const circumference = 2 * Math.PI * radius;
  const center = size / 2;
  const markerAngle =
    marker === undefined ? null : Math.max(0, Math.min(1, marker)) * 2 * Math.PI;
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="absolute inset-0 -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="var(--well)"
          strokeWidth={strokeWidth}
        />
        {clamped > 0 ? (
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${clamped * circumference} ${circumference}`}
            className="transition-[stroke-dasharray] duration-500 ease-[var(--ease-spring)]"
          />
        ) : null}
        {markerAngle !== null ? (
          <circle
            cx={center + radius * Math.cos(markerAngle)}
            cy={center + radius * Math.sin(markerAngle)}
            r={2.2}
            fill="var(--ink3)"
            opacity={0.6}
          />
        ) : null}
      </svg>
      <span className="num relative text-[11px] font-semibold text-ink">
        {label}
      </span>
    </span>
  );
}

/* ——— 活跃会话与最近请求 ——— */

type ActiveRow = {
  id: string;
  phase: "prefill" | "decode";
  protocol: string;
  model: string;
  threadTitle: string | null;
  elapsed: number;
  firstTokenSeconds: number | null;
  prefillShare: number | null;
  promptEstimated: boolean;
  promptTokens: number | null;
  promptProcessed: number | null;
  decodeTps: number | null;
  prefillTps: number | null;
  /// 预填充剩余秒数：剩余 token ÷ 预填速率，减去距上次上报的漂移时间。
  prefillRemaining: number | null;
  tokens: number;
};

function buildActiveRows(
  active: ActiveProgress[],
  threads: ChatThread[],
  livePrefillTps: number | null,
  liveDecodeTps: number | null,
  elapsedDriftSeconds: number,
): ActiveRow[] {
  const decodeRows = active.filter(
    (row) => row.firstTokenSeconds !== null || row.enginePhase === "decode",
  ).length;

  return active.map((row) => {
    const thread = row.threadId
      ? threads.find((item) => item.id === row.threadId)
      : null;
    const phase: "prefill" | "decode" =
      row.firstTokenSeconds !== null || row.enginePhase === "decode"
        ? "decode"
        : "prefill";
    const total = row.promptTokens ?? 0;
    const processed = row.promptProcessed ?? null;
    const prefillShare =
      phase === "prefill" &&
      !row.promptEstimated &&
      total > 0 &&
      processed !== null
        ? Math.min(1, processed / total)
        : null;
    let prefillRemaining: number | null = null;
    if (
      phase === "prefill" &&
      total > 0 &&
      processed !== null &&
      processed > 0 &&
      row.elapsed > 0
    ) {
      const rate =
        livePrefillTps !== null && livePrefillTps > 0
          ? livePrefillTps
          : processed / row.elapsed;
      prefillRemaining = Math.max(
        0,
        (total - processed) / rate - elapsedDriftSeconds,
      );
    }
    const decodeTps =
      phase === "decode"
        ? decodeRows === 1 && liveDecodeTps !== null && liveDecodeTps > 0
          ? liveDecodeTps
          : row.tps
        : null;

    return {
      id: row.id,
      phase,
      protocol: row.protocol,
      model: row.model,
      threadTitle: thread?.title?.trim() || null,
      elapsed: Math.max(0, row.elapsed + elapsedDriftSeconds),
      firstTokenSeconds: row.firstTokenSeconds,
      prefillShare,
      promptEstimated: row.promptEstimated,
      promptTokens: row.promptTokens,
      promptProcessed: processed,
      decodeTps,
      prefillTps:
        phase === "prefill" && livePrefillTps !== null && livePrefillTps > 0
          ? livePrefillTps
          : null,
      prefillRemaining,
      tokens: row.tokens,
    };
  });
}

type DoneRow = {
  id: string;
  at: number;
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
    at: row.at,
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
  { labelKey: string; color: string }
> = {
  prefill: { labelKey: "overview.phasePrefill", color: "var(--info)" },
  decode: { labelKey: "overview.phaseDecode", color: "var(--good)" },
};

function dialectTint(dialect: string): string {
  if (dialect === "openai") return "var(--accent)";
  if (dialect === "anthropic" || dialect === "claude") return "var(--warn)";
  return "var(--ink2)";
}

function ActiveRequestRow({ row }: { row: ActiveRow }) {
  const { t } = useTranslation();
  const meta = phaseMeta[row.phase];
  const tint = dialectTint(row.protocol);
  const rawSpeed = row.phase === "prefill" ? row.prefillTps : row.decodeTps;
  const animatedSpeed = useAnimatedNumber(rawSpeed, 220);
  const speedText = animatedSpeed ? `${rate(animatedSpeed)} tok/s` : "—";
  const elapsedText = duration(row.elapsed);
  const countdownText =
    row.phase === "prefill" && row.prefillRemaining !== null
      ? t("overview.remaining", { time: duration(row.prefillRemaining) })
      : null;

  const progress =
    row.phase === "prefill"
      ? row.prefillShare !== null &&
        row.promptProcessed !== null &&
        row.promptTokens !== null
        ? {
            left: t("overview.prefillProgress", {
              pair: tokenPair(row.promptProcessed, row.promptTokens),
            }),
            right: `${Math.round(row.prefillShare * 100)}%`,
            share: row.prefillShare,
            color: "var(--info)",
            drifting: false,
          }
        : {
            left:
              row.promptTokens !== null && row.promptTokens > 0
                ? row.promptEstimated
                  ? t("overview.prefillingApprox", { tokens: tokens(row.promptTokens) })
                  : t("overview.prefillingTokens", { tokens: tokens(row.promptTokens) })
                : t("overview.prefilling"),
            right: t("overview.waitingFirstToken"),
            share: null,
            color: "var(--info)",
            drifting: true,
          }
      : {
          left:
            !row.promptEstimated &&
            row.promptTokens !== null &&
            row.promptTokens > 0
              ? t("overview.decodeProgress", {
                  input: tokens(row.promptTokens),
                  output: tokens(row.tokens),
                })
              : t("overview.generated", { tokens: tokens(row.tokens) }),
          right:
            row.firstTokenSeconds !== null
              ? t("overview.firstToken", { time: duration(row.firstTokenSeconds) })
              : t("overview.generating"),
          share: null,
          color: "var(--good)",
          drifting: true,
        };

  return (
    // 与「最近请求」同一套行样式：纯行 + 分隔线，不再给每条请求套彩色卡片；
    // 进度压成行底一条 2px 细线，细节挪进 title。
    <div
      className="group relative -mx-2 grid h-[34px] shrink-0 items-center gap-2.5 rounded-[8px] px-2 transition-colors hover:bg-well/65"
      style={{
        gridTemplateColumns: "12px 40px 44px minmax(0,1fr) 84px 64px",
      }}
      title={`${progress.left} · ${progress.right} · ${countdownText ?? t("overview.elapsed", { time: elapsedText })}`}
    >
      <span className="flex items-center justify-center">
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full breathing-dot"
          style={{ background: meta.color }}
        />
      </span>
      <span>
        <span
          className="inline-flex h-[18px] items-center rounded-[5px] px-[5px] text-[9.5px] font-medium"
          style={{
            color: meta.color,
            background: `color-mix(in oklab, ${meta.color} 10%, transparent)`,
          }}
        >
          {t(meta.labelKey)}
        </span>
      </span>
      <span>
        <span
          className="inline-flex h-[18px] items-center rounded-[5px] px-[5px] font-mono text-[9.5px] font-medium"
          style={{
            color: tint,
            background: `color-mix(in oklab, ${tint} 10%, transparent)`,
          }}
        >
          {row.protocol || "API"}
        </span>
      </span>
      <span className="truncate text-[12px] text-ink2 group-hover:text-ink">
        {row.threadTitle ?? displayModel(row.model)}
      </span>
      <span
        className={cx(
          "num truncate text-right text-[10.5px]",
          animatedSpeed ? "text-ink2" : "text-ink3/60",
        )}
      >
        {speedText}
      </span>
      <span className="num truncate text-right text-[10.5px] text-ink3/75">
        {countdownText ?? elapsedText}
      </span>
      <span className="absolute inset-x-2 bottom-0 h-[2px] overflow-hidden rounded-full bg-well">
        {progress.drifting ? (
          <span
            className="progress-drift absolute inset-y-0 left-0 w-[28%] rounded-full"
            style={{
              background: `color-mix(in oklab, ${progress.color} 52%, transparent)`,
            }}
          />
        ) : (
          <span
            className="block h-full rounded-full transition-[width] duration-300"
            style={{
              width: `${progress.share !== null ? Math.max(2, progress.share * 100) : 0}%`,
              background: progress.color,
            }}
          />
        )}
      </span>
    </div>
  );
}

// 最近请求的行高与动画时长：CSS 的 request-row-in/out 关键帧用同样的
// 34px / 260ms，改这里时记得同步 index.css。
const REQUEST_ROW_HEIGHT = 34;
const REQUEST_ROW_ANIM_MS = 260;

// 最近请求不再滚动：卡片高度跟着窗口走，量出可用高度后按整行裁剪。
// 新请求从顶部渐入并撑开高度、把列表平滑下推；高度不够时被挤出的行
// 会再挂载一会儿做渐出动画，然后卸载。
function RecentRequestsList({ rows }: { rows: DoneRow[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState<number | null>(null);
  const [exiting, setExiting] = useState<DoneRow[]>([]);
  const exitTimers = useRef(new Map<string, number>());
  const prevVisibleIds = useRef<string[]>([]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () =>
      setCapacity(Math.max(0, Math.floor(el.clientHeight / REQUEST_ROW_HEIGHT)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      for (const timer of exitTimers.current.values()) {
        window.clearTimeout(timer);
      }
      exitTimers.current.clear();
    };
  }, []);

  const visible = useMemo(
    () => (capacity === null ? rows : rows.slice(0, capacity)),
    [rows, capacity],
  );

  // 曾在屏幕内、又被更新请求挤出去的行：保留挂载做渐出，超时后移除。
  // 首次量高前跳过，避免初始裁剪触发一批虚假的渐出。
  useLayoutEffect(() => {
    if (capacity === null) return;
    const visibleIds = visible.map((row) => row.id);
    const inRows = new Set(rows.map((row) => row.id));
    const squeezed = prevVisibleIds.current.filter(
      (id) => inRows.has(id) && !visibleIds.includes(id),
    );
    prevVisibleIds.current = visibleIds;
    if (squeezed.length === 0) return;
    const byId = new Map(rows.map((row) => [row.id, row]));
    const fresh = squeezed
      .map((id) => byId.get(id))
      .filter((row): row is DoneRow => row !== undefined);
    if (fresh.length === 0) return;
    setExiting((prev) => {
      const known = new Set(prev.map((row) => row.id));
      return [...prev, ...fresh.filter((row) => !known.has(row.id))];
    });
    for (const row of fresh) {
      if (exitTimers.current.has(row.id)) continue;
      const timer = window.setTimeout(() => {
        exitTimers.current.delete(row.id);
        setExiting((prev) => prev.filter((item) => item.id !== row.id));
      }, REQUEST_ROW_ANIM_MS);
      exitTimers.current.set(row.id, timer);
    }
  }, [rows, visible, capacity]);

  const visibleIds = new Set(visible.map((row) => row.id));
  return (
    <div
      ref={containerRef}
      className="mt-2 flex min-h-0 flex-1 flex-col divide-y divide-line/60 overflow-hidden"
    >
      {visible.map((row) => (
        <DoneRequestRow key={row.id} row={row} />
      ))}
      {exiting
        .filter((row) => !visibleIds.has(row.id))
        .map((row) => (
          <DoneRequestRow key={row.id} row={row} exiting />
        ))}
    </div>
  );
}

function DoneRequestRow({
  row,
  exiting = false,
}: {
  row: DoneRow;
  exiting?: boolean;
}) {
  const { t } = useTranslation();
  const toast = useApp((state) => state.toast);
  const [copied, setCopied] = useState(false);
  const tint = dialectTint(row.dialect);
  const ttftText = row.ttftMs ? `${Math.round(row.ttftMs)} ms` : "—";
  const tpsText = row.decodeTps ? `${rate(row.decodeTps)} t/s` : "—";
  const summary = `${row.dialect} · ${row.model} · ${
    row.failed
      ? t("overview.failed")
      : t("overview.requestSummary", {
          ttft: ttftText,
          tps: tpsText,
          ctx: tokens(row.ctxTokens),
        })
  }`;

  return (
    <button
      type="button"
      onClick={() => {
        void copyText(summary).then((ok) => {
          if (ok) {
            setCopied(true);
            toast("success", t("overview.summaryCopied"));
            window.setTimeout(() => setCopied(false), 1400);
          }
        });
      }}
      className={cx(
        "group -mx-2 grid h-[34px] shrink-0 items-center gap-2.5 rounded-[8px] px-2 text-left transition-colors hover:bg-well/65 tactile",
        exiting ? "request-row-out" : "request-row-in",
      )}
      style={{
        gridTemplateColumns: "12px 58px minmax(0,1fr) 54px 56px 52px 44px",
      }}
      title={t("overview.copySummaryHint")}
    >
      <span className="flex items-center justify-center">
        {copied ? (
          <Icon name="check" size={11} className="text-good" />
        ) : (
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ background: row.failed ? "var(--bad)" : "var(--ink3)" }}
          />
        )}
      </span>
      <span>
        <span
          className="inline-flex h-[18px] items-center rounded-[5px] px-[5px] font-mono text-[9.5px] font-medium"
          style={{
            color: tint,
            background: `color-mix(in oklab, ${tint} 10%, transparent)`,
          }}
        >
          {row.dialect || "API"}
        </span>
      </span>
      <span className="truncate text-[12px] text-ink2 group-hover:text-ink">
        {displayModel(row.model)}
      </span>
      <span className="num truncate text-right text-[10.5px] text-ink3">
        {ttftText}
      </span>
      <span className="num truncate text-right text-[10.5px] text-ink2">
        {row.failed ? t("overview.failed") : tpsText}
      </span>
      <span className="num truncate text-right text-[10.5px] text-ink3">
        {row.failed ? "—" : tokens(row.ctxTokens)}
      </span>
      <span className="num truncate text-right text-[10.5px] text-ink3/75">
        {relativeTime(row.at)}
      </span>
    </button>
  );
}

/* ——— 本机接口 ——— */

function EndpointSection({
  base,
  claude,
  running,
  latencyMs,
  testing,
  onTest,
  onSnippets,
}: {
  base: string;
  claude: string;
  running: boolean;
  latencyMs: number | null;
  testing: boolean;
  onTest?: () => void;
  onSnippets: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <SectionTitle
        title={t("overview.localApi")}
        meta={
          <span className="inline-flex items-center gap-1.5">
            {running ? (
              <PulseDot color="var(--good)" size={5} active />
            ) : (
              <span className="h-1.5 w-1.5 rounded-full bg-ink3/45" />
            )}
            <span>{running ? t("overview.statusRunning") : t("overview.statusStopped")}</span>
            {latencyMs !== null ? (
              <span className="num rounded-full bg-[color-mix(in_oklab,var(--good)_12%,transparent)] px-1.5 py-0.5 text-[10px] font-medium text-good">
                {latencyMs} ms
              </span>
            ) : null}
          </span>
        }
        actions={
          <>
            <IconButton icon="terminal" label={t("overview.snippets")} onClick={onSnippets} />
            {onTest ? (
              <IconButton
                icon="pulse"
                label={t("overview.testRequest")}
                loading={testing}
                onClick={onTest}
              />
            ) : null}
          </>
        }
      />
      <div className="mt-2 flex flex-col divide-y divide-line/65">
        <EndpointRow name="OpenAI" url={base} />
        <EndpointRow name="Claude" url={claude} />
      </div>
      <p className="overview-compact-hide mt-auto pt-2 text-[11px] leading-relaxed text-ink3">
        {t("overview.endpointNote")}
      </p>
    </div>
  );
}

function EndpointRow({ name, url }: { name: string; url: string }) {
  const { t } = useTranslation();
  const toast = useApp((state) => state.toast);
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(url).then((ok) => {
          if (ok) {
            setCopied(true);
            toast("success", t("overview.endpointCopied"));
            window.setTimeout(() => setCopied(false), 1400);
          }
        });
      }}
      className="group -mx-2 flex h-8 w-[calc(100%+16px)] items-center gap-2 rounded-[8px] px-2 text-left transition-colors hover:bg-well/70 tactile"
      title={t("overview.copyEndpointHint")}
    >
      <span className="w-14 shrink-0 text-[12px] font-medium text-ink">{name}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink2">
        {url}
      </span>
      <Icon
        name={copied ? "check" : "copy"}
        size={11.5}
        className={cx(
          "shrink-0 transition-opacity",
          copied
            ? "text-good opacity-100"
            : "text-ink3 opacity-50 group-hover:opacity-100",
        )}
      />
    </button>
  );
}

/* ——— 近 7 日活跃与运行环境 ——— */

function ActivityAndEnvCard({
  days,
  engineName,
  engineVersion,
  port,
  cpuCores,
  totalMemory,
  accent,
}: {
  days: DayActivityPoint[];
  engineName: string | null;
  engineVersion: string | null;
  port: number | null;
  cpuCores: number;
  totalMemory: number;
  accent: string;
}) {
  const { t } = useTranslation();
  const toast = useApp((state) => state.toast);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [copiedPort, setCopiedPort] = useState(false);

  const maxTokens = useMemo(() => {
    let peak = 0;
    for (const day of days) {
      if (day.totalTokens > peak) peak = day.totalTokens;
    }
    return peak;
  }, [days]);

  const total7dRequests = useMemo(
    () => days.reduce((sum, day) => sum + day.requests, 0),
    [days],
  );
  const total7dTokens = useMemo(
    () => days.reduce((sum, day) => sum + day.totalTokens, 0),
    [days],
  );

  const activeDay = hoverIndex !== null ? days[hoverIndex] ?? null : null;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex min-h-0 flex-1 flex-col">
        <SectionTitle
          title={t("overview.weeklyActivity")}
          meta={
            activeDay ? (
              <span className="num text-ink2">
                {t("overview.dayStats", {
                  label: activeDay.fullLabel,
                  requests: activeDay.requests,
                  tokens: tokens(activeDay.totalTokens),
                })}
              </span>
            ) : (
              <span className="num">
                {t("overview.weekTotal", {
                  requests: total7dRequests,
                  tokens: tokens(total7dTokens),
                })}
              </span>
            )
          }
        />

        <div
          className="mt-2 grid min-h-[52px] flex-1 grid-cols-7 items-end gap-2"
          onMouseLeave={() => setHoverIndex(null)}
        >
          {days.map((day, index) => {
            const share =
              maxTokens > 0 ? Math.max(0.08, day.totalTokens / maxTokens) : 0;
            const active = hoverIndex === index;
            const hasActivity = day.totalTokens > 0 || day.requests > 0;
            const barHeight = hasActivity
              ? Math.round(8 + share * 42)
              : 4;
            return (
              <div
                key={day.key}
                onMouseEnter={() => setHoverIndex(index)}
                className="group flex h-full cursor-default flex-col items-center justify-end gap-1.5"
              >
                <div className="flex w-full flex-1 items-end justify-center">
                  <div
                    className="w-full max-w-[22px] rounded-t-[5px] rounded-b-[2px] transition-[height,background-color,opacity,transform] duration-300 ease-[var(--ease-spring)]"
                    style={{
                      height: barHeight,
                      background: hasActivity
                        ? day.isToday || active
                          ? accent
                          : `color-mix(in oklab, ${accent} 45%, var(--well))`
                        : "var(--well)",
                      opacity: hoverIndex !== null && !active ? 0.55 : 1,
                      transform: active ? "scaleY(1.06)" : "none",
                      transformOrigin: "bottom",
                    }}
                  />
                </div>
                <span
                  className={cx(
                    "num text-[10px] leading-none transition-colors",
                    day.isToday || active
                      ? "font-semibold text-ink2"
                      : "text-ink3",
                  )}
                >
                  {day.shortLabel}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="overview-compact-hide shrink-0 border-t border-line/70 pt-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="text-ink3">{t("overview.runtimeEnv")}</span>
          <span className="num font-medium text-ink2">
            {engineName
              ? engineVersion
                ? `${engineName} v${engineVersion}`
                : engineName
              : t("overview.noEngineConfigured")}
          </span>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="text-ink3">{t("overview.hardware")}</span>
          <span className="num text-ink2">
            {t("overview.cpuMemory", { cores: cpuCores, memory: gb(totalMemory) })}
          </span>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px]">
          <span className="text-ink3">{t("overview.enginePort")}</span>
          {port ? (
            <button
              type="button"
              onClick={() => {
                void copyText(`127.0.0.1:${port}`).then((ok) => {
                  if (ok) {
                    setCopiedPort(true);
                    toast("success", t("overview.portCopied"));
                    window.setTimeout(() => setCopiedPort(false), 1400);
                  }
                });
              }}
              className="group inline-flex items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 font-mono text-[11.5px] font-medium text-ink transition-colors hover:bg-well tactile"
              title={t("overview.copyPortHint")}
            >
              <span className="num">127.0.0.1:{port}</span>
              <Icon
                name={copiedPort ? "check" : "copy"}
                size={10.5}
                className={cx(
                  copiedPort
                    ? "text-good opacity-100"
                    : "text-ink3 opacity-50 group-hover:opacity-100",
                )}
              />
            </button>
          ) : (
            <span className="text-ink3/60">—</span>
          )}
        </div>
      </div>
    </div>
  );
}

function SnippetModal({
  open,
  onClose,
  base,
  claude,
  model,
}: {
  open: boolean;
  onClose: () => void;
  base: string;
  claude: string;
  model: string;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"curl" | "python" | "claude">("curl");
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
  const claudeCode = `export ANTHROPIC_BASE_URL="${claude}"
export ANTHROPIC_API_KEY="local"
claude --model "${model}"`;
  const code = tab === "curl" ? curl : tab === "python" ? python : claudeCode;
  return (
    <Modal open={open} onClose={onClose} title={t("overview.snippetTitle")} width={640}>
      <div className="space-y-3">
        <Segmented
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: "curl", label: "curl" },
            { value: "python", label: "Python · OpenAI SDK" },
            { value: "claude", label: "Claude Code" },
          ]}
        />
        <div className="relative overflow-hidden rounded-[11px] border border-line bg-well">
          <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
            <span className="font-mono text-[10px] text-ink3">
              {tab === "python" ? "python" : "shell"}
            </span>
            <CopyButton text={code} label={t("overview.copy")} size="sm" />
          </div>
          <pre className="selectable max-h-[320px] overflow-auto p-3 font-mono text-[11px] leading-5 text-ink">
            {code}
          </pre>
        </div>
        <p className="text-[10.5px] leading-4 text-ink3">
          {t("overview.anthropicNote", { base: claude })}
        </p>
      </div>
    </Modal>
  );
}
