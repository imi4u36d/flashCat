// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import { Icon } from "../components/Icon";
import { ThroughputChart } from "../components/ThroughputChart";
import {
  Card,
  CopyButton,
  EngineMark,
  IconButton,
  Metric,
  Modal,
  Pill,
  Segmented,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import {
  bytes,
  compact,
  copyText,
  cx,
  memory,
  number,
  shortModel,
  tokens,
  tokensShort,
} from "../lib/format";
import type {
  ActiveProgress,
  ChatMessage,
  EngineView,
  MetricsSnapshot,
  ModelRow,
  RequestRecord,
  RuntimeView,
} from "../lib/types";
import { useApp } from "../store";
import { UsageOverview } from "./UsageOverview";

const MAX_WIDTH = 1480;
const COMPACT_WIDTH = 900;
const ROW_HEIGHT = 35;

/** 原生 OverviewPage.CanvasMetrics 的尺寸口径；高度只认可用高度。 */
function canvasMetrics(width: number, height: number) {
  const compact = width < COMPACT_WIDTH;
  const roomy = height >= 900;
  const horizontalPadding = compact ? 16 : width >= 1440 ? 28 : 20;
  const sectionGap = roomy ? 16 : 14;
  const columnGap = roomy ? 14 : 12;
  const cardPadding = roomy ? 16 : 14;
  const topInset = 16;
  const bottomInset = roomy ? 24 : 20;
  const topKpiHeight = roomy ? 148 : 140;
  const recentRequestLimit = roomy ? 6 : 5;
  const chartMinHeight = 220;
  const recentChromeHeight = cardPadding * 2 + 22 + 8 + 26;
  const recentCardHeight = recentChromeHeight + recentRequestLimit * ROW_HEIGHT;
  const reserved = topInset + bottomInset + topKpiHeight + sectionGap * 2;
  const fits =
    height >=
    reserved + Math.max(chartMinHeight, recentCardHeight) * 2 + columnGap;
  return {
    compact,
    roomy,
    horizontalPadding,
    sectionGap,
    columnGap,
    cardPadding,
    topInset,
    bottomInset,
    topKpiHeight,
    recentRequestLimit,
    chartMinHeight,
    fits,
  };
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

  const [metrics, setMetrics] = useState<MetricsSnapshot | null>(null);
  const [snippetsOpen, setSnippetsOpen] = useState(false);

  const engine =
    engines.find((row) => row.id === selectedEngineId) ??
    engines.find((row) => row.active) ??
    engines.find((row) => row.installed) ??
    null;
  const runtime = engine?.runtime;
  const running = runtime
    ? runtime.state !== "stopped" && runtime.state !== "failed"
    : false;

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

  if (!engine || !running) return <UsageOverview />;
  if (!settings || !gateway || !hardware || !chat || !snapshotMetrics) return null;

  const live = metrics ?? snapshotMetrics;
  const model = selectedModel ?? runtime?.model ?? engine.lastModel ?? null;
  const selectedRow = engine.models.find((row) => row.id === model);
  const gatewayBase =
    gateway.baseUrl || `http://127.0.0.1:${settings.gatewayPort ?? 9000}/v1`;
  const gatewayClaude = gatewayBase.replace(/\/v1\/?$/, "");

  return (
    <LiveOverview
      engine={engine}
      runtime={runtime}
      live={live}
      model={model}
      selectedRow={selectedRow ?? null}
      gatewayBase={gatewayBase}
      gatewayClaude={gatewayClaude}
      conversation={chat.conversation}
      gatewayPort={settings.gatewayPort ?? 9000}
      gatewayRunning={gateway.running}
      totalMemory={hardware.memoryBytes}
      snippetsOpen={snippetsOpen}
      onSnippets={(open) => setSnippetsOpen(open)}
    />
  );
}

function LiveOverview({
  engine,
  runtime,
  live,
  model,
  selectedRow,
  gatewayBase,
  gatewayClaude,
  conversation,
  gatewayPort,
  gatewayRunning,
  totalMemory,
  snippetsOpen,
  onSnippets,
}: {
  engine: EngineView;
  runtime: RuntimeView | undefined;
  live: MetricsSnapshot;
  model: string | null;
  selectedRow: ModelRow | null;
  gatewayBase: string;
  gatewayClaude: string;
  conversation: ChatMessage[];
  gatewayPort: number;
  gatewayRunning: boolean;
  totalMemory: number;
  snippetsOpen: boolean;
  onSnippets: (open: boolean) => void;
}) {
  const toast = useApp((state) => state.toast);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [filterIndex, setFilterIndex] = useState(0);

  useEffect(() => {
    const node = hostRef.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize({ width: rect.width, height: rect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const canvas = useMemo(
    () => canvasMetrics(size.width, size.height),
    [size.width, size.height],
  );

  const recent = live.recent;
  const active = live.active;

  const averageDecode = useMemo(() => {
    const rows = recent.filter((row) => (row.decodeTps ?? 0) > 0 && row.completionTokens > 0);
    if (!rows.length) return null;
    const seconds = rows.reduce(
      (sum, row) => sum + row.completionTokens / (row.decodeTps ?? 1),
      0,
    );
    if (seconds <= 0) return null;
    return rows.reduce((sum, row) => sum + row.completionTokens, 0) / seconds;
  }, [recent]);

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
    const gateway = recent.find((row) => row.promptTokens > 0 && !row.error);
    if (gateway) return gateway.promptTokens + gateway.completionTokens;
    const last = [...conversation]
      .reverse()
      .find((message) => message.role === "assistant" && (message.promptTokens ?? 0) > 0);
    return last ? (last.promptTokens ?? 0) + (last.completionTokens ?? 0) : 0;
  }, [recent, conversation]);

  const chartRate = useMemo(() => {
    const rows = [...live.samples].sort((left, right) => left.at - right.at);
    return rows[rows.length - 1]?.tps ?? 0;
  }, [live.samples]);

  const rows = useMemo(
    () => buildRecentRows(active, recent),
    [active, recent],
  );
  const filtered = useMemo(() => {
    const dialect = filterIndex === 1 ? "chat" : filterIndex === 2 ? "openai" : null;
    const list = dialect ? rows.filter((row) => row.dialect === dialect) : rows;
    return list.slice(0, canvas.recentRequestLimit).reverse();
  }, [rows, filterIndex, canvas.recentRequestLimit]);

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

  const hero = (
    <ModelHeroCard
      engine={engine}
      model={model}
      selectedRow={selectedRow}
      runtime={runtime}
      contextUsed={contextUsed}
      padding={canvas.cardPadding}
    />
  );
  const kpis = (
    <>
      <Card
        interactive
        className="stagger-item"
        style={{ padding: canvas.cardPadding, "--stagger": 1 } as CSSProperties}
      >
        <Metric
          label="平均解码"
          value={averageDecode ? compact(averageDecode) : "—"}
          unit={averageDecode ? "tok/s" : undefined}
        />
      </Card>
      <Card
        interactive
        className="stagger-item"
        style={{ padding: canvas.cardPadding, "--stagger": 2 } as CSSProperties}
      >
        <Metric
          label="首字延迟"
          value={latestTtft ? number(latestTtft, 0) : "—"}
          unit={latestTtft ? "ms" : undefined}
        />
      </Card>
      <Card
        interactive
        className="stagger-item"
        style={{ padding: canvas.cardPadding, "--stagger": 3 } as CSSProperties}
      >
        <Metric
          label="预填充"
          value={runtime?.avgPrefillTps ? compact(runtime.avgPrefillTps) : "—"}
          unit={runtime?.avgPrefillTps ? "tok/s" : undefined}
        />
      </Card>
    </>
  );
  const chart = (
    <DecodeCard
      samples={live.samples}
      rate={chartRate}
      accent={engine.accent}
      padding={canvas.cardPadding}
    />
  );
  const recentCard = (
    <RecentRequestsCard
      rows={filtered}
      padding={canvas.cardPadding}
      filterIndex={filterIndex}
      onCycleFilter={() => setFilterIndex((index) => (index + 1) % 3)}
      gatewayPort={gatewayPort}
      alwaysVisible={canvas.fits}
    />
  );
  const gateway = (
    <GatewayCard
      base={gatewayBase}
      claude={gatewayClaude}
      running={gatewayRunning}
      padding={canvas.cardPadding}
      onTest={() => void testGateway()}
      onSnippets={() => onSnippets(true)}
    />
  );
  const runtimeCard = (
    <RuntimeCard
      runtime={runtime}
      cacheHit={cacheHit}
      totalMemory={totalMemory}
      padding={canvas.cardPadding}
    />
  );

  const snip = (
    <SnippetModal
      open={snippetsOpen}
      onClose={() => onSnippets(false)}
      base={gatewayBase}
      model={model ?? "model"}
    />
  );

  if (size.width === 0) {
    return <div ref={hostRef} className="h-full w-full" />;
  }

  if (canvas.compact) {
    return (
      <div ref={hostRef} className="h-full w-full overflow-y-auto">
        <div
          className="mx-auto flex w-full flex-col"
          style={{
            maxWidth: MAX_WIDTH,
            padding: `${canvas.topInset}px ${canvas.horizontalPadding}px ${canvas.bottomInset}px`,
            gap: canvas.sectionGap,
          }}
        >
          {hero}
          <CompactMetrics
            average={averageDecode}
            ttft={latestTtft}
            prefill={runtime?.avgPrefillTps ?? null}
            padding={canvas.cardPadding}
          />
          <div style={{ minHeight: 280 }} className="flex">
            {chart}
          </div>
          {gateway}
          {runtimeCard}
          {recentCard}
        </div>
        {snip}
      </div>
    );
  }

  if (!canvas.fits) {
    return (
      <div ref={hostRef} className="h-full w-full overflow-y-auto">
        <div
          className="mx-auto flex w-full flex-col"
          style={{
            maxWidth: MAX_WIDTH,
            padding: `${canvas.topInset}px ${canvas.horizontalPadding}px ${canvas.bottomInset}px`,
            gap: canvas.sectionGap,
          }}
        >
          <div
            className="grid shrink-0"
            style={{
              height: canvas.topKpiHeight,
              gap: canvas.columnGap,
              gridTemplateColumns: "minmax(0, 5fr) minmax(0, 7fr)",
            }}
          >
            {hero}
            <div
              className="grid"
              style={{
                gap: canvas.columnGap,
                gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              }}
            >
              {kpis}
            </div>
          </div>
          <div
            className="grid"
            style={{
              gap: canvas.columnGap,
              gridTemplateColumns: "minmax(0, 64fr) minmax(0, 36fr)",
            }}
          >
            <div className="flex min-w-0 flex-col" style={{ gap: canvas.columnGap }}>
              <div style={{ minHeight: canvas.chartMinHeight }} className="flex">
                {chart}
              </div>
              {recentCard}
            </div>
            <div className="flex min-w-0 flex-col" style={{ gap: canvas.columnGap }}>
              {gateway}
              {runtimeCard}
            </div>
          </div>
        </div>
        {snip}
      </div>
    );
  }

  return (
    <div ref={hostRef} className="h-full w-full">
      <div
        className="flex h-full flex-col"
        style={{
          padding: `${canvas.topInset}px ${canvas.horizontalPadding}px ${canvas.bottomInset}px`,
        }}
      >
        <div
          className="mx-auto flex h-full w-full flex-col"
          style={{ maxWidth: MAX_WIDTH, gap: canvas.sectionGap }}
        >
          <div
            className="grid shrink-0"
            style={{
              height: canvas.topKpiHeight,
              gap: canvas.columnGap,
              gridTemplateColumns: "minmax(0, 5fr) minmax(0, 7fr)",
            }}
          >
            {hero}
            <div
              className="grid"
              style={{
                gap: canvas.columnGap,
                gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              }}
            >
              {kpis}
            </div>
          </div>
          <div
            className="grid min-h-0 flex-1"
            style={{
              gap: canvas.columnGap,
              gridTemplateColumns: "minmax(0, 64fr) minmax(0, 36fr)",
            }}
          >
            <div
              className="grid min-h-0"
              style={{ gap: canvas.columnGap, gridTemplateRows: "repeat(2, minmax(0, 1fr))" }}
            >
              {chart}
              {recentCard}
            </div>
            <div className="flex min-h-0 flex-col" style={{ gap: canvas.columnGap }}>
              {gateway}
              {runtimeCard}
            </div>
          </div>
        </div>
      </div>
      {snip}
    </div>
  );
}

/* ——— 顶部：模型卡与上下文 ——— */

function ModelHeroCard({
  engine,
  model,
  selectedRow,
  runtime,
  contextUsed,
  padding,
}: {
  engine: EngineView;
  model: string | null;
  selectedRow: ModelRow | null;
  runtime: RuntimeView | undefined;
  contextUsed: number;
  padding: number;
}) {
  const accent = engineColor(engine);
  const meta = [
    engine.name,
    selectedRow?.quantization ?? null,
    selectedRow && selectedRow.bytes > 0 ? bytes(selectedRow.bytes) : null,
    model ? null : "从模型页选择一个模型",
  ]
    .filter(Boolean)
    .join(" · ");
  const ceiling = runtime?.contextWindow ?? null;
  const progress = ceiling && ceiling > 0 ? Math.min(1, contextUsed / ceiling) : 0;

  return (
    <Card
      className="stagger-item flex min-h-0 flex-col overflow-hidden"
      style={{ padding, "--stagger": 0 } as CSSProperties}
    >
      <div className="flex items-start" style={{ gap: 11 }}>
        <EngineMark
          engine={engine.id}
          accent={engine.accent}
          size={40}
          className="rounded-[10px]"
        />
        <div className="min-w-0 flex-1">
          <div
            className={cx(
              "truncate text-[14.5px] font-bold tracking-[-0.2px]",
              model ? "text-ink" : "text-ink3",
            )}
          >
            {model ? shortModel(model) : "未选择模型"}
          </div>
          <div className="num mt-[3px] truncate text-[10.5px] text-ink3">{meta}</div>
        </div>
      </div>
      <div className="mt-auto flex flex-col gap-1.5 pt-2.5">
        <div className="flex items-baseline gap-1">
          <span className="text-[11px] font-medium text-ink3">上下文窗口</span>
          <span className="num ml-auto text-[11.5px] font-semibold text-ink">
            {tokens(contextUsed)}
          </span>
          <span className="text-[11px] text-ink3/70">/</span>
          <span className="num text-[11px] font-medium text-ink2">
            {ceiling ? tokensShort(ceiling) : "—"}
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-line">
          {progress > 0 ? (
            <div
              className="h-full rounded-full transition-[width] duration-500 ease-[var(--ease-spring)]"
              style={{
                width: `max(4px, ${progress * 100}%)`,
                background: `linear-gradient(90deg, color-mix(in oklab, ${accent} 82%, transparent), ${accent})`,
              }}
            />
          ) : null}
        </div>
      </div>
    </Card>
  );
}

function CompactMetrics({
  average,
  ttft,
  prefill,
  padding,
}: {
  average: number | null;
  ttft: number | null;
  prefill: number | null;
  padding: number;
}) {
  const rows = [
    {
      title: "平均解码",
      value: average ? compact(average) : "—",
      unit: average ? "tok/s" : null,
    },
    {
      title: "首字延迟",
      value: ttft ? number(ttft, 0) : "—",
      unit: ttft ? "ms" : null,
    },
    {
      title: "预填充",
      value: prefill ? compact(prefill) : "—",
      unit: prefill ? "tok/s" : null,
    },
  ];
  return (
    <Card className="overflow-hidden" style={{ padding: 0 }}>
      {rows.map((row, index) => (
        <div key={row.title}>
          {index > 0 ? <div className="h-px bg-line" /> : null}
          <div
            className="flex items-center gap-3"
            style={{ paddingLeft: padding, paddingRight: padding, height: 50 }}
          >
            <span className="text-[12px] font-medium text-ink3">{row.title}</span>
            <span className="ml-auto flex items-baseline gap-1">
              <span
                className={cx(
                  "num text-[22px] font-bold",
                  row.value === "—" ? "text-ink3/60" : "text-ink",
                )}
              >
                {row.value}
              </span>
              {row.unit ? <span className="text-[11px] text-ink3">{row.unit}</span> : null}
            </span>
          </div>
        </div>
      ))}
    </Card>
  );
}

/* ——— 60 秒曲线 ——— */

function DecodeCard({
  samples,
  rate,
  accent,
  padding,
}: {
  samples: MetricsSnapshot["samples"];
  rate: number;
  accent?: string;
  padding: number;
}) {
  return (
    <Card
      className="stagger-item flex min-h-0 flex-col overflow-hidden"
      style={{ padding, "--stagger": 2 } as CSSProperties}
    >
      <div className="flex items-baseline gap-2">
        <span className="truncate text-[13.5px] font-semibold text-ink">
          总解码 · 最近 60 秒
        </span>
        <span className="ml-auto flex shrink-0 items-baseline gap-[3px]">
          <span className="num text-[16px] font-bold tracking-[-0.3px] text-ink">
            {rate > 0 ? compact(rate) : "—"}
          </span>
          <span className="text-[11px] text-ink3">tok/s</span>
        </span>
      </div>
      <div className="mt-2 flex min-h-0 flex-1">
        <ThroughputChart samples={samples} accent={accent} />
      </div>
    </Card>
  );
}

/* ——— 最近请求 ——— */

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

function RecentRequestsCard({
  rows,
  padding,
  filterIndex,
  onCycleFilter,
  gatewayPort,
  alwaysVisible,
}: {
  rows: RecentRow[];
  padding: number;
  filterIndex: number;
  onCycleFilter: () => void;
  gatewayPort: number;
  alwaysVisible: boolean;
}) {
  if (!alwaysVisible && rows.length === 0) return null;
  const filterLabel = filterIndex === 1 ? "仅 chat" : filterIndex === 2 ? "仅 openai" : "按请求";
  return (
    <Card
      className="stagger-item flex min-h-0 flex-col overflow-hidden"
      style={{ padding, "--stagger": 3 } as CSSProperties}
    >
      <div className="flex items-center gap-2">
        <span className="text-[13.5px] font-semibold text-ink">最近请求</span>
        <button
          type="button"
          onClick={onCycleFilter}
          className="ml-auto h-[22px] rounded-full bg-well px-2 text-[11px] font-medium text-ink2 transition-colors hover:text-ink tactile"
          title="点击切换筛选条件"
        >
          {filterLabel}
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="mt-2 flex h-9 items-center gap-2">
          <Icon name="transfer" size={12} className="text-ink3/70" />
          <span className="text-[12.5px] text-ink2">暂无请求</span>
          <span className="font-mono text-[10.5px] text-ink3/70">127.0.0.1:{gatewayPort}</span>
        </div>
      ) : (
        <div className="mt-2 flex min-h-0 flex-col">
          <div
            className="grid items-center gap-2.5 px-2 text-[11px] font-medium text-ink3"
            style={{
              height: 26,
              gridTemplateColumns: "68px 72px minmax(0,1fr) 72px 92px 76px 12px",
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
          <div className="h-px bg-line" />
          {rows.map((row) => (
            <RequestRow key={row.id} row={row} />
          ))}
        </div>
      )}
    </Card>
  );
}

function RequestRow({ row }: { row: RecentRow }) {
  const toast = useApp((state) => state.toast);
  const meta = statusMeta[row.status];
  const tint = dialectTint(row.dialect);
  const ttftText = row.ttftMs ? `${Math.round(row.ttftMs)} ms` : "—";
  const decodeText = row.decodeTps ? `${compact(row.decodeTps)} tok/s` : "—";
  const summary = `${row.dialect} · ${row.model} · TTFT ${ttftText} · Decode ${decodeText} · Ctx ${tokens(row.ctxTokens)}`;

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          void copyText(summary).then((ok) => {
            if (ok) toast("success", "请求摘要已复制");
          });
        }}
        className="group grid h-[34px] w-full items-center gap-2.5 rounded-[8px] px-2 text-left transition-colors duration-150 hover:bg-well tactile"
        style={{ gridTemplateColumns: "68px 72px minmax(0,1fr) 72px 92px 76px 12px" }}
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
        <span className="truncate text-[12.5px] text-ink">{shortModel(row.model)}</span>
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
          <Icon name="copy" size={10} className="text-ink3" />
        </span>
      </button>
    </div>
  );
}

/* ——— 接口 ——— */

function GatewayCard({
  base,
  claude,
  running,
  padding,
  onTest,
  onSnippets,
}: {
  base: string;
  claude: string;
  running: boolean;
  padding: number;
  onTest: () => void;
  onSnippets: () => void;
}) {
  return (
    <Card
      className="stagger-item shrink-0"
      style={{ padding, "--stagger": 3 } as CSSProperties}
    >
      <div className="flex items-center gap-1.5">
        <span className="text-[13.5px] font-semibold text-ink">接口</span>
        <div className="ml-auto flex items-center gap-1">
          <IconButton icon="terminal" label="调用片段" onClick={onSnippets} />
          <IconButton icon="pulse" label="发送测试请求" onClick={onTest} />
          {running ? null : (
            <Pill tone="warn" className="h-[22px] px-2 text-[11px]">
              离线
            </Pill>
          )}
        </div>
      </div>
      <div className="mt-2 flex flex-col">
        <EndpointRow name="OpenAI" url={base} />
        <div className="h-px bg-line" />
        <EndpointRow name="Claude" url={claude} />
      </div>
    </Card>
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
      className="group -mx-1.5 flex h-8 items-center gap-1.5 rounded-[8px] px-1.5 text-left transition-colors duration-150 hover:bg-well/70 tactile"
      title="点击复制接口地址"
    >
      <span className="w-12 shrink-0 text-[11.5px] font-semibold text-ink">{name}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink2">{url}</span>
      <Icon
        name="copy"
        size={10.5}
        className="shrink-0 text-ink3/60 transition-colors group-hover:text-ink2"
      />
    </button>
  );
}

/* ——— 引擎读数 ——— */

function RuntimeCard({
  runtime,
  cacheHit,
  totalMemory,
  padding,
}: {
  runtime: RuntimeView | undefined;
  cacheHit: number | null;
  totalMemory: number;
  padding: number;
}) {
  const toast = useApp((state) => state.toast);
  const port = runtime?.port ?? null;
  const memoryBytes = runtime?.memoryBytes ?? null;
  const memoryFraction = memoryBytes && totalMemory > 0 ? memoryBytes / totalMemory : 0;

  return (
    <Card
      className="stagger-item flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ padding, "--stagger": 4 } as CSSProperties}
    >
      <div className="text-[13.5px] font-semibold text-ink">引擎读数</div>
      <div className="my-2.5 h-px bg-line" />
      <div className="grid min-h-0 flex-1 grid-rows-2">
        <div className="grid min-h-0 grid-cols-2 divide-x divide-line">
          <RuntimeTile label="引擎端口" icon="copy">
            <button
              type="button"
              onClick={() => {
                if (!port) return;
                void copyText(`127.0.0.1:${port}`).then((ok) => {
                  if (ok) toast("success", "引擎端口已复制");
                });
              }}
              className="num truncate text-left font-mono text-[11.5px] font-semibold text-ink"
            >
              {port ? `127.0.0.1:${port}` : "—"}
            </button>
          </RuntimeTile>
          <RuntimeTile label="缓存命中率" icon="circleDashed">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={cx(
                  "num shrink-0 text-[12.5px] font-bold",
                  cacheHit === null ? "text-ink3/60" : "text-ink",
                )}
              >
                {cacheHit === null ? "—" : `${Math.round(cacheHit * 100)}%`}
              </span>
              <MiniBar value={cacheHit ?? 0} />
            </div>
          </RuntimeTile>
        </div>
        <div className="grid min-h-0 grid-cols-2 divide-x divide-line border-t border-line">
          <RuntimeTile label="内存">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={cx(
                  "num shrink-0 text-[12.5px] font-bold",
                  memoryBytes ? "text-ink" : "text-ink3/60",
                )}
              >
                {memory(memoryBytes)}
              </span>
              <MiniBar value={memoryFraction} />
            </div>
          </RuntimeTile>
          <RuntimeTile label="温度" icon="thermometer">
            <span className="text-[12px] font-semibold text-ink3">—</span>
          </RuntimeTile>
        </div>
      </div>
    </Card>
  );
}

function RuntimeTile({
  label,
  icon,
  children,
}: {
  label: string;
  icon?: "copy" | "thermometer" | "circleDashed";
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-[58px] min-w-0 flex-col px-1 py-2">
      <div className="flex items-center gap-1">
        <span className="truncate text-[10.5px] text-ink3">{label}</span>
        {icon ? <Icon name={icon} size={9.5} className="ml-auto shrink-0 text-ink3/70" /> : null}
      </div>
      <div className="mt-1.5 min-w-0">{children}</div>
    </div>
  );
}

function MiniBar({ value }: { value: number }) {
  const fraction = Math.min(1, Math.max(0, value));
  return (
    <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-line">
      {fraction > 0 ? (
        <span
          className="block h-full rounded-full transition-[width] duration-500 ease-[var(--ease-spring)]"
          style={{
            width: `max(2px, ${fraction * 100}%)`,
            background:
              "linear-gradient(90deg, color-mix(in oklab, var(--accent) 55%, transparent), var(--accent))",
          }}
        />
      ) : null}
    </span>
  );
}

function engineColor(engine: EngineView): string {
  return engine.accent || "var(--accent)";
}

/* ——— 调用片段 ——— */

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
