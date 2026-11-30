// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useState } from "react";

import { ThroughputChart } from "../components/ThroughputChart";
import { Icon } from "../components/Icon";
import { ModelPicker } from "../components/ModelPicker";
import {
  Button,
  Card,
  CopyButton,
  EngineMark,
  Empty,
  IconButton,
  Metric,
  Modal,
  Pill,
  Row,
  SectionHeader,
  Segmented,
  Tag,
  engineColor,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import {
  bytes,
  copyText,
  cx,
  gb,
  number,
  percent,
  shortModel,
  stateLabel,
  todayKey,
  uptime,
} from "../lib/format";
import type {
  EngineView,
  MetricsSnapshot,
  ModelRow,
  RequestRecord,
} from "../lib/types";
import { useApp } from "../store";
import { UsageOverview } from "./UsageOverview";

export function OverviewPage() {
  const snapshot = useApp((state) => state.snapshot);
  const selectedEngineId = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const selectEngine = useApp((state) => state.selectEngine);
  const selectModel = useApp((state) => state.selectModel);
  const setPage = useApp((state) => state.setPage);
  const toast = useApp((state) => state.toast);

  const [metrics, setMetrics] = useState<MetricsSnapshot | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [switchTarget, setSwitchTarget] = useState<ModelRow | null>(null);
  const [stopOpen, setStopOpen] = useState(false);
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "chat" | "openai" | "anthropic">("all");

  const engine =
    snapshot?.engines.find((row) => row.id === selectedEngineId) ??
    snapshot?.engines.find((row) => row.active) ??
    snapshot?.engines.find((row) => row.installed) ??
    null;
  const runtime = engine?.runtime;
  const running = runtime ? runtime.state !== "stopped" && runtime.state !== "failed" : false;
  const ready = runtime?.state === "ready";
  const accent = engineColor(engine?.id ?? "", engine?.accent);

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
    const timer = window.setInterval(tick, 1000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const live = metrics ?? snapshot?.metrics ?? null;
  const recent = live?.recent ?? [];
  const filteredRecent = useMemo(
    () =>
      recent
        .filter((row) => filter === "all" || row.protocol === filter)
        .slice(0, 6),
    [recent, filter],
  );
  const active = live?.active ?? [];
  const averageDecode = useMemo(() => {
    const rows = recent.filter((row) => row.decodeTps).slice(0, 12);
    if (!rows.length) return null;
    return rows.reduce((sum, row) => sum + (row.decodeTps ?? 0), 0) / rows.length;
  }, [recent]);
  const averageTtft = useMemo(() => {
    const rows = recent.filter((row) => row.firstTokenMs).slice(0, 12);
    if (!rows.length) return null;
    return rows.reduce((sum, row) => sum + (row.firstTokenMs ?? 0), 0) / rows.length;
  }, [recent]);
  const selectedRow = engine?.models.find((row) => row.id === (selectedModel ?? runtime?.model));
  const model = selectedModel ?? runtime?.model ?? engine?.lastModel ?? null;
  const installedEngines = snapshot?.engines.filter((row) => row.installed) ?? [];
  const totalModels =
    snapshot?.engines.reduce((sum, row) => sum + row.models.length, 0) ?? 0;
  const hasHistory =
    (snapshot?.chat.threads.length ?? 0) > 0 || recent.length > 0;
  const showChecklist = Boolean(
    snapshot && !hasHistory && (installedEngines.length === 0 || totalModels === 0),
  );
  const usageDays = useMemo(() => {
    const days = live?.usage.days ?? {};
    const list = Object.entries(days).sort(([left], [right]) => left.localeCompare(right));
    return list.slice(-7);
  }, [live]);
  const usageTotal = usageDays.reduce(
    (total, [, day]) => ({
      requests: total.requests + day.requests,
      completion: total.completion + day.completionTokens,
    }),
    { requests: 0, completion: 0 },
  );

  const start = async () => {
    if (!engine) return;
    setBusy("start");
    try {
      await api.startEngine(engine.id, model);
      selectEngine(engine.id, model);
      toast("info", `${engine.name} 正在启动`);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const stop = async () => {
    if (!engine) return;
    setBusy("stop");
    try {
      await api.stopEngine(engine.id);
      toast("success", `${engine.name} 已停止`);
      setStopOpen(false);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const pickModel = async (pickedEngine: EngineView, row: ModelRow) => {
    setPickerOpen(false);
    selectEngine(pickedEngine.id, row.id);
    if (pickedEngine.runtime.state === "ready" || pickedEngine.runtime.state === "loading") {
      setSwitchTarget(row);
      return;
    }
    try {
      await api.updateEngineConfig({
        engine: pickedEngine.id,
        lastModel: row.id,
      });
      selectModel(row.id);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const confirmSwitch = async () => {
    if (!engine || !switchTarget) return;
    setBusy("switch");
    try {
      await api.switchModel(engine.id, switchTarget.id);
      selectModel(switchTarget.id);
      toast("success", `已切换到 ${shortModel(switchTarget.id)}`);
      setSwitchTarget(null);
    } catch (error) {
      toast("error", errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const gatewayBase =
    snapshot?.gateway.baseUrl || `http://127.0.0.1:${snapshot?.settings.gatewayPort ?? 9000}/v1`;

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

  if (!snapshot) return null;
  if (!engine || runtime?.state === "stopped" || runtime?.state === "failed") {
    return <UsageOverview />;
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-3.5 px-5 pb-6 pt-4">
        {showChecklist ? (
          <FirstRunChecklist
            hasEngine={installedEngines.length > 0}
            hasModel={totalModels > 0}
            onEngines={() => setPage("engines")}
            onModels={() => setPage("models")}
            onStart={() => void start()}
          />
        ) : null}

        {runtime?.error ? (
          <div className="flex items-start gap-2.5 rounded-[12px] border border-[color-mix(in_oklab,var(--bad)_28%,transparent)] bg-[color-mix(in_oklab,var(--bad)_7%,transparent)] px-3.5 py-2.5 text-[12px] text-bad">
            <Icon name="warning" size={14} className="mt-px shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">引擎没有就绪</div>
              <div className="mt-0.5 selectable break-words text-ink2">{runtime.error}</div>
            </div>
            <button
              type="button"
              onClick={() => setPage("logs")}
              className="shrink-0 text-[11px] font-medium underline underline-offset-2"
            >
              看日志
            </button>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[minmax(0,1fr)_356px]">
          <div className="flex min-w-0 flex-col gap-3.5">
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-start gap-4 p-4">
                <EngineMark engine={engine.id} accent={engine.accent} size={48} className="rounded-[12px]" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-[17px] font-semibold tracking-[-0.02em] text-ink">
                      {shortModel(model)}
                    </h2>
                    <Pill tone={ready ? "good" : running ? "warn" : "neutral"} dot>
                      {stateLabel(runtime?.state ?? "stopped")}
                    </Pill>
                    {selectedRow?.quantization ? (
                      <Tag>{selectedRow.quantization}</Tag>
                    ) : null}
                    {selectedRow?.family ? <Tag>{selectedRow.family}</Tag> : null}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-ink3">
                    <span className="max-w-full truncate font-mono">{model ?? "未选择模型"}</span>
                    <span className="h-0.5 w-0.5 rounded-full bg-ink3" />
                    <span>{engine.name}</span>
                    {runtime?.port ? (
                      <>
                        <span className="h-0.5 w-0.5 rounded-full bg-ink3" />
                        <span className="font-mono">:{runtime.port}</span>
                      </>
                    ) : null}
                    {runtime?.startedAt ? (
                      <>
                        <span className="h-0.5 w-0.5 rounded-full bg-ink3" />
                        <span>已运行 {uptime(runtime.startedAt)}</span>
                      </>
                    ) : null}
                    {selectedRow ? (
                      <>
                        <span className="h-0.5 w-0.5 rounded-full bg-ink3" />
                        <span className="font-mono">{bytes(selectedRow.bytes)}</span>
                      </>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button size="sm" variant="secondary" icon="models" onClick={() => setPickerOpen(true)}>
                    切换模型
                  </Button>
                  {running ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon="stop"
                      onClick={() => setStopOpen(true)}
                      loading={busy === "stop"}
                    >
                      停止
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      icon="play"
                      onClick={() => void start()}
                      loading={busy === "start"}
                    >
                      启动引擎
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 divide-x divide-line border-t border-line">
                <Metric
                  label="平均解码"
                  value={averageDecode ? number(averageDecode, 1) : "—"}
                  unit="tok/s"
                  detail={
                    averageDecode
                      ? `最近 ${Math.min(recent.length, 12)} 次请求`
                      : "还没有样本"
                  }
                  accent={averageDecode ? accent : undefined}
                />
                <Metric
                  label="首字延迟"
                  value={averageTtft ? number(averageTtft, 0) : "—"}
                  unit="ms"
                  detail={averageTtft ? "网关按请求打点" : "还没有样本"}
                />
                <Metric
                  label="预填充"
                  value={runtime?.avgPrefillTps ? number(runtime.avgPrefillTps, 0) : "—"}
                  unit="tok/s"
                  detail={runtime?.avgPrefillTps ? "引擎最近一次" : "引擎未上报"}
                />
              </div>
            </Card>

            <Card className="p-4">
              <SectionHeader
                title="解码速度"
                detail="最近 60 秒 · 所有活动请求的合计"
                actions={
                  <div className="flex items-center gap-2">
                    <Pill tone={active.length ? "accent" : "neutral"} dot={active.length > 0}>
                      {active.length ? `${active.length} 个请求` : "空闲"}
                    </Pill>
                    <span className="font-mono text-[10px] text-ink3">
                      峰值 {number(Math.max(0, ...(live?.samples.map((sample) => sample.tps) ?? [0])), 1)}
                    </span>
                  </div>
                }
              />
              <ThroughputChart samples={live?.samples ?? []} accent={accent} height={142} />
              <div className="mt-2 grid grid-cols-3 gap-3 border-t border-line pt-3">
                <SmallStat label="当前" value={number(live?.liveTps, 1)} unit="tok/s" />
                <SmallStat
                  label="生成中"
                  value={String(active.reduce((sum, row) => sum + row.tokens, 0))}
                  unit="tokens"
                />
                <SmallStat
                  label="引擎自报"
                  value={runtime?.avgDecodeTps ? number(runtime.avgDecodeTps, 1) : "—"}
                  unit="tok/s"
                />
              </div>
            </Card>

            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-1 pt-3.5">
                <SectionHeader
                  title="最近请求"
                  detail="统一记录应用对话与两种 API 方言"
                  className="mb-0"
                />
                <Segmented
                  size="sm"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "all", label: "全部" },
                    { value: "chat", label: "应用" },
                    { value: "openai", label: "OpenAI" },
                    { value: "anthropic", label: "Anthropic" },
                  ]}
                />
              </div>
              {filteredRecent.length === 0 ? (
                <Empty
                  icon="logs"
                  title="还没有请求"
                  detail="从对话页发一条消息，或用网关发一次 API 请求；这里会按请求列出解码速度与首字延迟。"
                  className="py-10"
                />
              ) : (
                <div className="mt-1">
                  <div className="grid grid-cols-[64px_minmax(0,1fr)_90px_66px_70px_70px_28px] items-center gap-2 border-y border-line bg-well/60 px-4 py-1.5 text-[9.5px] font-semibold tracking-[0.06em] text-ink3 uppercase">
                    <span>时间</span>
                    <span>模型</span>
                    <span>来源</span>
                    <span className="text-right">Tokens</span>
                    <span className="text-right">解码</span>
                    <span className="text-right">首字</span>
                    <span />
                  </div>
                  {filteredRecent.map((row) => (
                    <RequestRow key={row.id} row={row} />
                  ))}
                </div>
              )}
            </Card>
          </div>

          <div className="flex min-w-0 flex-col gap-3.5">
            <GatewayCard
              gatewayBase={gatewayBase}
              running={snapshot.gateway.running}
              onTest={() => void testGateway()}
              onSnippets={() => setSnippetsOpen(true)}
              model={model}
            />

            <Card className="p-4">
              <SectionHeader
                title="引擎读数"
                detail={`${engine.name} ${runtime?.version ?? ""}`}
                actions={
                  <button
                    type="button"
                    onClick={() => setPage("engines")}
                    className="text-[10.5px] font-medium text-accent hover:underline"
                  >
                    管理
                  </button>
                }
              />
              <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                <SmallStat
                  label="内存"
                  value={runtime?.memoryBytes ? bytes(runtime.memoryBytes) : "—"}
                  detail={
                    runtime?.peakMemoryBytes
                      ? `峰值 ${bytes(runtime.peakMemoryBytes)}`
                      : undefined
                  }
                />
                <SmallStat
                  label="上下文"
                  value={runtime?.contextWindow ? `${Math.round(runtime.contextWindow / 1024)}K` : "—"}
                  detail={runtime?.contextWindow ? "tokens" : "引擎未上报"}
                />
                <SmallStat
                  label="活动请求"
                  value={String(runtime?.activeRequests ?? active.length)}
                  detail={
                    runtime?.waitingRequests
                      ? `${runtime.waitingRequests} 个排队`
                      : "无排队"
                  }
                />
                <SmallStat
                  label="投机接受率"
                  value={runtime?.draftAcceptance ? percent(runtime.draftAcceptance, 1) : "—"}
                  detail={
                    engine.capabilities.includes("draft")
                      ? "DFlash2"
                      : engine.capabilities.includes("mtp")
                        ? "MTP"
                        : "无投机头"
                  }
                />
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-[10.5px] text-ink3">
                <span className="flex items-center gap-1.5">
                  <span
                    className={cx(
                      "h-1.5 w-1.5 rounded-full",
                      ready ? "bg-good" : running ? "bg-warn" : "bg-ink3",
                    )}
                  />
                  {runtime?.pid ? `pid ${runtime.pid}` : "未运行"}
                </span>
                <span className="font-mono">{runtime?.port ? `:${runtime.port}` : engine.switchMode}</span>
              </div>
            </Card>

            <Card className="p-4">
              <SectionHeader title="运行环境" detail={snapshot.hardware.platform} />
              <div className="space-y-2">
                <Row title="芯片" detail="统一内存架构">
                  <span className="font-mono text-[11px] text-ink2">{snapshot.hardware.chip}</span>
                </Row>
                <Row title="统一内存" detail={`${snapshot.hardware.cpuCores} 个 CPU 核心`}>
                  <span className="font-mono text-[11px] text-ink2">
                    {gb(snapshot.hardware.memoryBytes)}
                  </span>
                </Row>
                <Row title="可用磁盘" detail="支持目录所在卷">
                  <span className="font-mono text-[11px] text-ink2">
                    {bytes(snapshot.hardware.diskFreeBytes)}
                  </span>
                </Row>
                <Row title="支持目录">
                  <button
                    type="button"
                    onClick={() => void api.revealPath(snapshot.supportDir)}
                    className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
                  >
                    <Icon name="folder" size={12} />
                    显示
                  </button>
                </Row>
              </div>
            </Card>

            <Card className="p-4">
              <SectionHeader
                title="用量"
                detail="本机全部会话"
                actions={
                  <span className="font-mono text-[10px] text-ink3">
                    {usageTotal.requests} 次
                  </span>
                }
              />
              {usageDays.length === 0 ? (
                <div className="py-5 text-center text-[11px] text-ink3">
                  还没有完成过请求
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex h-[78px] items-end gap-1.5">
                    {usageDays.map(([day, entry]) => {
                      const max = Math.max(
                        1,
                        ...usageDays.map(([, row]) => row.completionTokens),
                      );
                      const today = day === todayKey();
                      return (
                        <div key={day} className="group flex flex-1 flex-col items-center gap-1">
                          <div
                            className={cx(
                              "w-full rounded-[3px] transition-colors",
                              today ? "bg-accent-fill" : "bg-[color-mix(in_oklab,var(--accent-fill)_38%,var(--well))] group-hover:bg-accent-fill/70",
                            )}
                            style={{
                              height: `${Math.max(4, (entry.completionTokens / max) * 66)}px`,
                            }}
                            title={`${day} · ${entry.requests} 次 · ${entry.completionTokens} tokens`}
                          />
                          <span className={cx("text-[8.5px]", today ? "text-accent" : "text-ink3")}>
                            {day.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between border-t border-line pt-2 text-[10.5px] text-ink3">
                    <span>输出 tokens</span>
                    <span className="font-mono text-ink2">
                      {new Intl.NumberFormat().format(usageTotal.completion)}
                    </span>
                  </div>
                </div>
              )}
            </Card>
          </div>
        </div>
      </div>

      <ModelPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        engines={snapshot.engines}
        engineId={engine.id}
        value={model}
        onPick={(pickedEngine, row) => void pickModel(pickedEngine, row)}
        title="切换模型"
        footerHint="切换会卸下当前常驻权重，引擎会短暂不可用。"
        onGoModels={() => setPage("models")}
      />

      <Modal
        open={Boolean(switchTarget)}
        onClose={() => setSwitchTarget(null)}
        title="切换模型"
        width={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSwitchTarget(null)}>
              取消
            </Button>
            <Button variant="primary" loading={busy === "switch"} onClick={() => void confirmSwitch()}>
              切换
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          切换模型会先卸下当前常驻权重，{engine.name} 会短暂不可用，然后加载：
        </p>
        <div className="mt-2 rounded-lg bg-well px-2.5 py-2 font-mono text-[11px] text-ink">
          {switchTarget?.id}
        </div>
      </Modal>

      <Modal
        open={stopOpen}
        onClose={() => setStopOpen(false)}
        title="停止引擎"
        width={400}
        footer={
          <>
            <Button variant="ghost" onClick={() => setStopOpen(false)}>
              取消
            </Button>
            <Button variant="danger" loading={busy === "stop"} onClick={() => void stop()}>
              停止
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          停止后网关的请求会失败，直到再次启动引擎。当前模型不会被删除。
        </p>
      </Modal>

      <SnippetModal
        open={snippetsOpen}
        onClose={() => setSnippetsOpen(false)}
        base={gatewayBase}
        model={model ?? "model"}
      />
    </div>
  );
}

function RequestRow({ row }: { row: RequestRecord }) {
  const summary = `${row.protocol} ${row.model} ${row.completionTokens} tokens ${row.decodeTps?.toFixed(1) ?? "—"} tok/s`;
  return (
    <div className="grid grid-cols-[64px_minmax(0,1fr)_90px_66px_70px_70px_28px] items-center gap-2 border-b border-line px-4 py-2 text-[11px] last:border-b-0 hover:bg-well/40">
      <span className="font-mono text-[10px] text-ink3">
        {new Date(row.at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
      </span>
      <span className="min-w-0 truncate text-ink2" title={row.model}>
        {shortModel(row.model)}
      </span>
      <span>
        <Pill
          tone={row.protocol === "anthropic" ? "warn" : row.protocol === "openai" ? "info" : "accent"}
          className="h-[18px] px-1.5 text-[9.5px]"
        >
          {row.protocol === "chat" ? "应用" : row.protocol}
        </Pill>
      </span>
      <span className="text-right font-mono text-[10.5px] text-ink2">
        {row.completionTokens}
      </span>
      <span className="text-right font-mono text-[10.5px] text-ink">
        {row.decodeTps ? row.decodeTps.toFixed(1) : "—"}
      </span>
      <span className="text-right font-mono text-[10.5px] text-ink2">
        {row.firstTokenMs ? `${(row.firstTokenMs / 1000).toFixed(1)}s` : "—"}
      </span>
      <span className="flex justify-end">
        <CopyButton text={summary} label="复制请求摘要" />
      </span>
    </div>
  );
}

function SmallStat({
  label,
  value,
  unit,
  detail,
}: {
  label: string;
  value: string;
  unit?: string;
  detail?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="text-[9.5px] font-medium tracking-[0.07em] text-ink3 uppercase">
        {label}
      </div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="truncate font-mono text-[13px] text-ink">{value}</span>
        {unit ? <span className="text-[9px] text-ink3">{unit}</span> : null}
      </div>
      {detail ? <div className="mt-0.5 truncate text-[9.5px] text-ink3">{detail}</div> : null}
    </div>
  );
}

function GatewayCard({
  gatewayBase,
  running,
  onTest,
  onSnippets,
  model,
}: {
  gatewayBase: string;
  running: boolean;
  onTest: () => void;
  onSnippets: () => void;
  model: string | null;
}) {
  const toast = useApp((state) => state.toast);
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between px-4 pb-2 pt-3.5">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-accent-soft text-accent">
            <Icon name="globe" size={14} />
          </span>
          <div>
            <div className="text-[12.5px] font-semibold text-ink">API 网关</div>
            <div className="text-[10px] text-ink3">OpenAI + Anthropic 双方言</div>
          </div>
        </div>
        <Pill tone={running ? "good" : "bad"} dot>
          {running ? "在线" : "离线"}
        </Pill>
      </div>
      <div className="px-4 pb-3">
        <div className="rounded-[9px] border border-line bg-well/60 px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-mono text-[11px] text-ink">{gatewayBase}</span>
            <CopyButton text={gatewayBase} label="复制 Base URL" />
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 border-t border-line pt-1">
            <span className="truncate font-mono text-[10px] text-ink3">
              {gatewayBase}/models
            </span>
            <CopyButton text={`${gatewayBase}/models`} label="复制模型列表地址" />
          </div>
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          <Button size="sm" variant="secondary" icon="terminal" className="flex-1" onClick={onSnippets}>
            调用片段
          </Button>
          <Button size="sm" variant="ghost" icon="bolt" className="flex-1" onClick={onTest}>
            测试
          </Button>
          <IconButton
            icon="link"
            label="打开网关根地址"
            onClick={() => {
              void copyText(gatewayBase);
              toast("success", "网关地址已复制");
            }}
          />
        </div>
        <p className="mt-2 text-[10px] leading-4 text-ink3">
          请求里的 model 决定真实权重。客户端钉一次 Base URL，换引擎不用改配置。
        </p>
        <div className="mt-1.5 truncate font-mono text-[9.5px] text-ink3">
          demo · {shortModel(model)}
        </div>
      </div>
    </Card>
  );
}

function FirstRunChecklist({
  hasEngine,
  hasModel,
  onEngines,
  onModels,
  onStart,
}: {
  hasEngine: boolean;
  hasModel: boolean;
  onEngines: () => void;
  onModels: () => void;
  onStart: () => void;
}) {
  const steps = [
    {
      title: "装一个引擎运行时",
      detail: hasEngine ? "运行时 pack 已就绪" : "把 pack 下载到支持目录的 engines 下",
      done: hasEngine,
      action: "去引擎页",
      onClick: onEngines,
    },
    {
      title: "下载一个模型",
      detail: hasModel ? "本机已有权重" : "按芯片内存推荐，下载到引擎自己的目录",
      done: hasModel,
      action: "去模型页",
      onClick: onModels,
    },
    {
      title: "启动并开始对话",
      detail: "引擎就绪后，概览、对话与网关会同时可用",
      done: false,
      action: "启动引擎",
      onClick: onStart,
    },
  ];
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[13px] font-semibold text-ink">三步开始</div>
          <div className="mt-0.5 text-[11px] text-ink3">
            引擎不随应用打包；权重也只放在你自己的目录里。
          </div>
        </div>
        <Pill tone="accent">首次使用</Pill>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {steps.map((step, index) => (
          <button
            key={step.title}
            type="button"
            onClick={step.onClick}
            disabled={step.title.includes("启动") && !hasModel}
            className={cx(
              "group flex items-start gap-2.5 rounded-[11px] border p-3 text-left transition-colors",
              step.done
                ? "border-[color-mix(in_oklab,var(--good)_24%,transparent)] bg-[color-mix(in_oklab,var(--good)_6%,transparent)]"
                : "border-line bg-well/40 hover:border-line-strong",
              step.title.includes("启动") && !hasModel && "opacity-45",
            )}
          >
            <span
              className={cx(
                "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px]",
                step.done ? "bg-good text-white" : "bg-surface text-ink3 ring-1 ring-line",
              )}
            >
              {step.done ? <Icon name="check" size={11} strokeWidth={2.5} /> : index + 1}
            </span>
            <span className="min-w-0">
              <span className="block text-[11.5px] font-medium text-ink">{step.title}</span>
              <span className="mt-0.5 block text-[10px] leading-4 text-ink3">{step.detail}</span>
              <span className="mt-1 block text-[10px] font-medium text-accent">{step.action} →</span>
            </span>
          </button>
        ))}
      </div>
    </Card>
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
