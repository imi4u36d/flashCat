// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { memo, useEffect, useMemo, useRef, useState } from "react";

import { Icon } from "../components/Icon";
import { Card, Input, Modal, Popover, PulseDot, Segmented, cx, useClickOutside, usePresence } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { clock } from "../lib/format";
import type { LogLine } from "../lib/types";
import { useApp } from "../store";

const sources = [
  { value: "all", label: "全部日志" },
  { value: "splash", label: "Splash" },
  { value: "omlx", label: "oMLX" },
  { value: "mtplx", label: "MTPLX" },
  { value: "mlx-serve", label: "MLX-Serve" },
  { value: "gateway", label: "网关" },
  { value: "control", label: "控制接口" },
  { value: "app", label: "应用" },
];

const sourceColors: Record<string, string> = {
  splash: "#D26A20",
  omlx: "#177F86",
  mtplx: "#5B57C9",
  "mlx-serve": "#0A84FF",
  gateway: "#8B5CF6",
  control: "#64748B",
  app: "#C2410C",
};

export function LogsPage() {
  const logs = useApp((state) => state.logs);
  const toast = useApp((state) => state.toast);
  const paused = useApp((state) => state.logsPaused);
  const [source, setSource] = useState("all");
  const [level, setLevel] = useState<"all" | "info" | "warning" | "error">("all");
  const [query, setQuery] = useState("");
  const [frozenSeq, setFrozenSeq] = useState<number | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sourceRef = useClickOutside<HTMLDivElement>(() => setSourceOpen(false));

  useEffect(() => {
    if (paused) {
      setFrozenSeq((value) => value ?? logs[logs.length - 1]?.seq ?? 0);
    } else {
      setFrozenSeq(null);
    }
  }, [paused, logs]);

  const scoped = useMemo(
    () =>
      logs
        .filter((line) => frozenSeq === null || line.seq <= frozenSeq)
        .filter((line) => source === "all" || line.source === source),
    [logs, source, frozenSeq],
  );

  const counts = useMemo(() => {
    const result = { all: scoped.length, info: 0, warning: 0, error: 0 };
    for (const line of scoped) {
      if (line.level === "error") result.error += 1;
      else if (line.level === "warning") result.warning += 1;
      else result.info += 1;
    }
    return result;
  }, [scoped]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return scoped
      .filter((line) => level === "all" || line.level === level)
      .filter((line) => !needle || line.text.toLowerCase().includes(needle))
      .slice(-1200);
  }, [scoped, level, query]);

  // 先把页面外壳画出来，再提交上千行日志，切页不再被首屏列表阻塞。
  const [rowsReady, setRowsReady] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setRowsReady(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const open = () => setClearOpen(true);
    window.addEventListener("flashcat:clear-logs", open);
    return () => window.removeEventListener("flashcat:clear-logs", open);
  }, []);

  useEffect(() => {
    if (!autoScroll || paused) return;
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
  }, [filtered.length, rowsReady, autoScroll, paused]);

  const clear = async () => {
    try {
      await api.clearLogs(source === "all" ? null : source);
      setClearOpen(false);
      toast("success", "日志已清空");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const sourceLabel = sources.find((item) => item.value === source)?.label ?? "全部日志";
  const jumpBottom = usePresence(!autoScroll && !paused && filtered.length > 0, 150);

  return (
    <div className="flex h-full min-h-0 flex-col px-6 pb-5 pt-3">
      <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2">
        <Segmented
          value={level}
          onChange={setLevel}
          options={[
            { value: "all", label: `全部 (${counts.all})` },
            { value: "info", label: `提示 (${counts.info})` },
            { value: "warning", label: `警告 (${counts.warning})` },
            { value: "error", label: `错误 (${counts.error})` },
          ]}
        />
        <div className="relative" ref={sourceRef}>
          <button
            type="button"
            onClick={() => setSourceOpen((value) => !value)}
            className="inline-flex h-[28px] items-center gap-1.5 rounded-[8px] border border-line bg-surface px-2.5 text-[11.5px] text-ink2 transition-colors hover:border-line-strong hover:text-ink tactile"
          >
            <Icon name="logs" size={12} />
            {sourceLabel}
            <Icon
              name="chevronDown"
              size={10}
              className={cx(
                "text-ink3 transition-transform duration-200 ease-[var(--ease-spring)]",
                sourceOpen && "rotate-180",
              )}
            />
          </button>
          <Popover
            open={sourceOpen}
            className="absolute left-0 top-[32px] z-30 w-[168px] py-1 !origin-top-left"
          >
            {sources.map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() => {
                  setSource(item.value);
                  setSourceOpen(false);
                }}
                className="flex h-[27px] w-full items-center gap-2 px-2.5 text-left text-[11.5px] text-ink2 hover:bg-well"
              >
                <span className="w-3">
                  {source === item.value ? <Icon name="check" size={10} className="text-accent" /> : null}
                </span>
                {item.label}
              </button>
            ))}
          </Popover>
        </div>
        <div className="relative w-[240px]">
          <Icon
            name="search"
            size={12}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink3"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索"
            className="h-[28px] rounded-[8px] pl-7 text-[11.5px]"
          />
        </div>
      </div>

      <Card className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-[34px] shrink-0 items-center justify-between border-b border-line px-3">
          <div className="flex items-center gap-1.5">
            <PulseDot
              color={paused ? "var(--ink3)" : "var(--good)"}
              size={6}
              active={!paused}
            />
            <span className="font-mono text-[9.5px] font-semibold tracking-[0.1em] text-ink2">
              {paused ? "PAUSED" : "LIVE"}
            </span>
            {source !== "all" ? (
              <span className="ml-1 text-[9.5px] text-ink3">{sourceLabel}</span>
            ) : null}
          </div>
          <span className="font-mono text-[9.5px] text-ink3">{filtered.length} 行</span>
        </div>
        <div
          ref={scrollRef}
          onScroll={(event) => {
            const element = event.currentTarget;
            const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
            if (distance > 80 && autoScroll) setAutoScroll(false);
            if (distance < 40 && !autoScroll) setAutoScroll(true);
          }}
          className="min-h-0 flex-1 overflow-auto px-2 py-1.5"
        >
          {filtered.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <span className="flex h-9 w-9 items-center justify-center rounded-[9px] border border-line text-ink3">
                <Icon name="terminal" size={16} />
              </span>
              <span className="mt-2 text-[11px] text-ink3">
                {logs.length ? "没有匹配的日志行" : "启动引擎后，日志会实时出现在这里"}
              </span>
            </div>
          ) : (
            <div className="min-w-full font-mono text-[10.5px] leading-[1.7]">
              {rowsReady
                ? filtered.map((line) => (
                    <LogRow key={line.seq} line={line} query={query} />
                  ))
                : null}
            </div>
          )}
        </div>
        {jumpBottom.mounted ? (
          <button
            type="button"
            onClick={() => {
              setAutoScroll(true);
              const element = scrollRef.current;
              if (element) {
                element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
              }
            }}
            className={cx(
              "glass-panel absolute bottom-3 left-1/2 z-20 inline-flex h-[28px] -translate-x-1/2 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-ink transition-colors hover:text-accent tactile",
              jumpBottom.state === "closing"
                ? "animate-popover-out pointer-events-none"
                : "animate-pop-in",
            )}
          >
            <Icon name="arrowDown" size={12} />
            回到底部 · LIVE
          </button>
        ) : null}
      </Card>

      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空日志"
        width={400}
        footer={
          <>
            <button
              type="button"
              onClick={() => setClearOpen(false)}
              className="h-[30px] rounded-[8px] px-3 text-[12px] text-ink2 hover:bg-well"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void clear()}
              className="h-[30px] rounded-[8px] bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] px-3 text-[12px] font-medium text-bad"
            >
              清空
            </button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          会清空{source === "all" ? "全部来源" : ` ${sourceLabel} `}的内存缓冲和对应的日志文件，无法恢复。
        </p>
      </Modal>
    </div>
  );
}

function LogRowView({ line, query }: { line: LogLine; query: string }) {
  const color = sourceColors[line.source] ?? "var(--ink3)";
  return (
    <div className="group flex items-start gap-2 rounded-[4px] px-2 hover:bg-well/70">
      <span className="w-[58px] shrink-0 select-text pt-px text-right text-ink3">{clock(line.at)}</span>
      <span className="w-[60px] shrink-0 truncate pt-px" style={{ color }} title={line.source}>
        {line.source}
      </span>
      <span
        className={cx(
          "w-[36px] shrink-0 pt-px text-[9px] uppercase",
          line.level === "error" ? "text-bad" : line.level === "warning" ? "text-warn" : "text-ink3",
        )}
      >
        {line.level}
      </span>
      <span
        className={cx(
          "min-w-0 flex-1 select-text whitespace-pre-wrap break-all",
          line.level === "error" ? "text-bad" : "text-ink2",
        )}
      >
        {highlight(line.text, query)}
      </span>
    </div>
  );
}

// 日志按批刷新时只有末尾新增，历史行不需要跟着重建。
const LogRow = memo(LogRowView);

function highlight(text: string, query: string) {
  const needle = query.trim();
  if (!needle) return text;
  const lower = text.toLowerCase();
  const target = needle.toLowerCase();
  const parts: Array<string | { hit: string }> = [];
  let index = 0;
  while (index < text.length) {
    const found = lower.indexOf(target, index);
    if (found < 0) {
      parts.push(text.slice(index));
      break;
    }
    if (found > index) parts.push(text.slice(index, found));
    parts.push({ hit: text.slice(found, found + needle.length) });
    index = found + needle.length;
  }
  return parts.map((part, position) =>
    typeof part === "string" ? (
      part
    ) : (
      <mark key={position} className="rounded-[2px] bg-accent-soft px-0.5 text-accent">
        {part.hit}
      </mark>
    ),
  );
}
