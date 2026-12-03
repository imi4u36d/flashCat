// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useMemo, useState, type CSSProperties } from "react";

import { Icon } from "../components/Icon";
import { Card, Popover, PulseDot, Segmented, useClickOutside } from "../components/ui";
import { copyText, cx, dateKey } from "../lib/format";
import type { ChatMessage } from "../lib/types";
import { threadHasContent, useApp } from "../store";

type Range = "7" | "30" | "all";

interface ModelUsage {
  model: string;
  tokens: number;
  segments: number;
  tps: number | null;
  current: boolean;
}

export function UsageOverview() {
  const chat = useApp((state) => state.snapshot?.chat);
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const gateway = useApp((state) => state.snapshot?.gateway);
  const settings = useApp((state) => state.snapshot?.settings);
  const selectedModel = useApp((state) => state.selectedModel);
  const toast = useApp((state) => state.toast);
  const [range, setRange] = useState<Range>("all");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useClickOutside<HTMLDivElement>(() => setMenuOpen(false));

  const data = useMemo(() => {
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
    const scoped = all.filter(
      (row) => (row.message.createdAt ?? 0) >= cutoff,
    );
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
      { tokens: number; threads: Set<string>; rates: number[] }
    >();
    for (const row of assistants) {
      const name = usageModelName(row.message.model);
      const entry = byModel.get(name) ?? {
        tokens: 0,
        threads: new Set<string>(),
        rates: [],
      };
      entry.tokens += tokensOf(row);
      entry.threads.add(row.threadId);
      if (row.message.tokensPerSecond && row.message.tokensPerSecond > 0) {
        entry.rates.push(row.message.tokensPerSecond);
      }
      byModel.set(name, entry);
    }
    const currentName = usageModelName(
      selectedModel ??
        engines.find((engine) => engine.runtime.model)?.runtime.model ??
        engines.find((engine) => engine.lastModel)?.lastModel ??
        null,
    );
    const models: ModelUsage[] = [...byModel.entries()]
      .map(([model, entry]) => ({
        model,
        tokens: entry.tokens,
        segments: entry.threads.size,
        tps: entry.rates.length
          ? entry.rates.reduce((sum, value) => sum + value, 0) / entry.rates.length
          : null,
        current: currentName === model,
      }))
      .sort((left, right) => right.tokens - left.tokens);

    const daily = new Map<string, number>();
    for (const row of all) {
      if (row.message.role !== "assistant" || !row.message.createdAt) continue;
      const key = dateKey(row.message.createdAt);
      daily.set(key, (daily.get(key) ?? 0) + tokensOf(row as (typeof assistants)[number]));
    }

    return {
      scoped,
      assistants,
      totalTokens,
      sessions,
      messageCount,
      averageDecode,
      activeDays: days.size,
      earliest,
      models,
      daily,
    };
  }, [chat?.threads, engines, range, selectedModel]);

  if (!gateway || !settings) return null;

  const totalShare = data.models.reduce((sum, row) => sum + row.tokens, 0) || 1;
  const rows = summarizeModels(data.models);
  const rangeLabel = range === "all" ? "全部" : `${range} 天`;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1180px] px-6 pb-8 pt-5">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex items-baseline gap-2">
              <h2 className="text-[13px] font-semibold text-ink">本机用量</h2>
              <span className="text-[11px] text-ink3">
                {data.earliest ? `自 ${dateKey(data.earliest)} 起累计` : "还没有请求记录"}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Segmented
              size="sm"
              variant="accent"
              value={range}
              onChange={setRange}
              options={[
                { value: "7", label: "7 天" },
                { value: "30", label: "30 天" },
                { value: "all", label: "全部" },
              ]}
            />
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((value) => !value)}
                className="flex h-[26px] w-[26px] items-center justify-center rounded-full text-ink3 transition-colors hover:bg-well hover:text-ink tactile"
                aria-label="更多"
              >
                <Icon name="more" size={14} />
              </button>
              <Popover
                open={menuOpen}
                className="absolute right-0 top-[30px] z-30 w-[160px] py-1"
              >
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void copyText(
                      `会话 ${data.sessions} · 消息 ${data.messageCount} · ${data.totalTokens} tokens · ${rangeLabel}`,
                    ).then((ok) => ok && toast("success", "用量摘要已复制"));
                  }}
                  className="flex h-[27px] w-full items-center gap-2 px-2.5 text-left text-[11.5px] text-ink2 hover:bg-well"
                >
                  <Icon name="copy" size={12} />
                  复制用量摘要
                </button>
              </Popover>
            </div>
          </div>
        </div>

        <Card
          className="stagger-item overflow-hidden"
          style={{ "--stagger": 0 } as CSSProperties}
        >
          <div className="grid grid-cols-1 lg:grid-cols-[55%_45%]">
            <div className="flex flex-col justify-center px-6 py-6">
              <div className="flex items-baseline gap-2">
                <span className="num text-[46px] leading-none font-semibold tracking-[-1.4px] text-ink">
                  {compactTokens(data.totalTokens)}
                </span>
                <span className="text-[16px] font-semibold text-ink3">tokens</span>
              </div>
              <div className="mt-2 text-[10.5px] text-ink3">
                {rangeLabel} · {data.assistants.length} 次回答
              </div>
            </div>
            <div className="grid grid-cols-2 border-t border-line lg:border-l lg:border-t-0">
              <StatBox label="会话" value={String(data.sessions)} />
              <StatBox label="消息" value={String(data.messageCount)} borderLeft />
              <StatBox label="活跃天数" value={String(data.activeDays)} borderTop />
              <StatBox
                label="平均解码"
                value={data.averageDecode ? data.averageDecode.toFixed(1) : "—"}
                unit="tok/s"
                borderLeft
                borderTop
              />
            </div>
          </div>
        </Card>

        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.48fr)_minmax(0,1fr)]">
          <Card
            className="stagger-item flex flex-col p-4"
            style={{ "--stagger": 1 } as CSSProperties}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="text-[12.5px] font-semibold text-ink">模型用量</div>
              <div className="text-[10px] text-ink3">
                {rows.length} 个模型 · 按 Token 排序
              </div>
            </div>
            <div className="mt-3 flex-1">
              {rows.length === 0 ? (
                <div className="flex h-[236px] items-center justify-center text-[11px] text-ink3">
                  还没有请求记录；从对话页发一条消息。
                </div>
              ) : (
                rows.map((row) => {
                  const share = row.tokens / totalShare;
                  return (
                    <div
                      key={row.model}
                      className="-mx-2 rounded-[9px] px-2 py-2.5 transition-colors duration-150 hover:bg-well/60"
                    >
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[12px] font-medium text-ink">{row.model}</span>
                        {row.current ? (
                          <span className="shrink-0 rounded-[4px] bg-accent-soft px-1.5 py-px text-[9px] font-medium text-accent">
                            当前
                          </span>
                        ) : null}
                        <div className="ml-auto flex shrink-0 items-center gap-4 font-mono text-[10.5px] text-ink2">
                          <span className="w-[36px] text-right text-ink3">{row.segments} 段</span>
                          <span className="w-[58px] text-right">{compactTokens(row.tokens)}</span>
                          <span className="w-[42px] text-right text-ink3">
                            {(share * 100).toFixed(1)}%
                          </span>
                          <span className="w-[48px] text-right text-ink3">
                            {row.tps ? row.tps.toFixed(1) : "—"}
                          </span>
                        </div>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-well">
                          <div
                            className="h-full rounded-full bg-accent-fill transition-[width] duration-500 ease-[var(--ease-spring)]"
                            style={{ width: `${Math.max(1.5, share * 100)}%` }}
                          />
                        </div>
                        <span className="w-[48px] text-right font-mono text-[9px] text-ink3">
                          tok/s
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            <div className="mt-2 flex items-center gap-2 border-t border-line pt-2.5">
              <span className="text-[10.5px] font-medium text-ink2">合计</span>
              <span className="ml-auto font-mono text-[10.5px] text-ink2">
                {data.sessions} 段 · {compactTokens(data.totalTokens)}
              </span>
              <span className="w-[48px] text-right font-mono text-[10.5px] text-ink2">
                {data.averageDecode ? data.averageDecode.toFixed(1) : "—"}
              </span>
            </div>
          </Card>

          <div className="flex min-w-0 flex-col gap-3">
            <Card
              className="stagger-item min-h-[230px] p-4"
              style={{ "--stagger": 2 } as CSSProperties}
            >
              <Heatmap daily={data.daily} />
            </Card>

            <Card
              className="stagger-item p-4"
              style={{ "--stagger": 3 } as CSSProperties}
            >
              <div className="flex items-center justify-between">
                <div className="text-[12.5px] font-semibold text-ink">本机接口</div>
                <span
                  className={
                    gateway.running
                      ? "text-[9.5px] text-good"
                      : "text-[9.5px] text-ink3"
                  }
                >
                  {gateway.running ? "运行中" : "未启动"}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="selectable truncate font-mono text-[11px] text-ink2">
                  {gateway.baseUrl || `http://127.0.0.1:${settings.gatewayPort}/v1`}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const value =
                      gateway.baseUrl ||
                      `http://127.0.0.1:${settings.gatewayPort}/v1`;
                    if (await copyText(value)) toast("success", "网关地址已复制");
                  }}
                  className="ml-auto flex h-[22px] shrink-0 items-center gap-1 rounded-full border border-line px-2 text-[9.5px] text-ink3 transition-colors hover:border-line-strong hover:text-ink tactile"
                >
                  <Icon name="copy" size={10} />
                  复制
                </button>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <PulseDot color="var(--good)" size={6} active={gateway.running} />
                <span className="text-[9.5px] text-ink3">
                  OpenAI / Anthropic 同一端口；客户端钉一次 Base URL
                </span>
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function StatBox({
  label,
  value,
  unit,
  borderLeft,
  borderTop,
}: {
  label: string;
  value: string;
  unit?: string;
  borderLeft?: boolean;
  borderTop?: boolean;
}) {
  return (
    <div
      className={[
        "flex flex-col justify-center px-5 py-4",
        borderLeft ? "border-l border-line" : "",
        borderTop ? "border-t border-line" : "",
      ].join(" ")}
    >
      <div className="font-mono text-[9.5px] font-medium tracking-[0.9px] text-ink3">{label}</div>
      <div className="mt-1.5 flex items-baseline gap-1">
        <span
          className={cx(
            "num text-[21px] leading-none font-semibold tracking-[-0.4px]",
            value === "—" ? "text-ink3" : "text-ink",
          )}
        >
          {value}
        </span>
        {unit ? <span className="text-[11px] font-medium text-ink3">{unit}</span> : null}
      </div>
    </div>
  );
}

function summarizeModels(models: ModelUsage[]) {
  if (models.length <= 4) return models;
  const head = models.slice(0, 3);
  const rest = models.slice(3);
  const others: ModelUsage = {
    model: `其他 ${rest.length} 个模型`,
    tokens: rest.reduce((sum, row) => sum + row.tokens, 0),
    segments: rest.reduce((sum, row) => sum + row.segments, 0),
    tps: null,
    current: false,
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

function Heatmap({ daily }: { daily: Map<string, number> }) {
  const [hoveredCell, setHoveredCell] = useState<{ key: string; value: number } | null>(null);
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
  return (
    <div>
      <div className="flex min-h-[20px] items-center justify-between gap-2">
        <div className="text-[12.5px] font-semibold text-ink">活跃日历</div>
        {hoveredCell ? (
          <span className="glass-panel inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[9.5px] text-ink2 animate-fade-in">
            <span>{hoveredCell.key}</span>
            <span className="text-ink3">·</span>
            <span className="font-semibold text-accent">{compactTokens(hoveredCell.value)}</span>
            <span>tokens</span>
          </span>
        ) : null}
      </div>
      <div className="mt-3">
        <div className="relative ml-4 h-[13px]">
          {monthLabels.map((label) => (
            <span
              key={`${label.label}-${label.index}`}
              className="absolute top-0 font-mono text-[8.5px] text-ink3"
              style={{ left: 4 + label.index * 14 }}
            >
              {label.label}
            </span>
          ))}
        </div>
        <div className="flex gap-1.5">
          <div className="flex w-3 flex-col justify-between py-[1px] font-mono text-[8px] text-ink3">
            <span>一</span>
            <span>三</span>
            <span>五</span>
          </div>
          <div
            className="grid gap-[3px]"
            style={{
              gridTemplateColumns: `repeat(${weeks}, 11px)`,
              gridTemplateRows: "repeat(7, 11px)",
              gridAutoFlow: "column",
            }}
            onMouseLeave={() => setHoveredCell(null)}
          >
            {cells.map((cell) => {
              const l = level(cell.value);
              return (
                <span
                  key={cell.key}
                  onMouseEnter={() => setHoveredCell({ key: cell.key, value: cell.value })}
                  title={`${cell.key} · ${cell.value} tokens`}
                  className="relative cursor-default rounded-[2.5px] transition-transform duration-150 ease-[var(--ease-spring-snappy)] hover:z-10 hover:scale-[1.45]"
                  style={{
                    width: 11,
                    height: 11,
                    background:
                      l === 0
                        ? "color-mix(in oklab, var(--accent-fill) 7%, transparent)"
                        : `color-mix(in oklab, var(--accent-fill) ${[0, 22, 38, 62, 100][l]}%, transparent)`,
                  }}
                />
              );
            })}
          </div>
        </div>
        <div className="mt-2 flex items-center justify-end gap-1.5 font-mono text-[8.5px] text-ink3">
          少
          {[0, 1, 2, 3, 4].map((l) => (
            <span
              key={l}
              className="h-[7px] w-[7px] rounded-[2px]"
              style={{
                background:
                  l === 0
                    ? "color-mix(in oklab, var(--accent-fill) 7%, transparent)"
                    : `color-mix(in oklab, var(--accent-fill) ${[0, 22, 38, 62, 100][l]}%, transparent)`,
              }}
            />
          ))}
          多
        </div>
      </div>
    </div>
  );
}
