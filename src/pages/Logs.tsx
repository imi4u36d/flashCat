// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { memo, useEffect, useMemo, useRef, useState } from "react";

import { Icon } from "../components/Icon";
import { Button, Empty, IconButton, Modal, PulseDot, SearchInput, Segmented, Select, cx, usePresence } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { clock, copyText } from "../lib/format";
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
  const setPaused = useApp((state) => state.setLogsPaused);
  const [source, setSource] = useState("all");
  const [level, setLevel] = useState<"all" | "info" | "warning" | "error">("all");
  const [query, setQuery] = useState("");
  const [frozenSeq, setFrozenSeq] = useState<number | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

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
    <div className="flex h-full min-h-0 flex-col px-6 pb-4 pt-4">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line pb-3">
        <Segmented
          size="sm"
          value={level}
          onChange={setLevel}
          options={[
            { value: "all", label: `全部 (${counts.all})` },
            { value: "info", label: `提示 (${counts.info})` },
            { value: "warning", label: `警告 (${counts.warning})` },
            { value: "error", label: `错误 (${counts.error})` },
          ]}
        />
        <Select
          size="sm"
          icon="logs"
          value={source}
          options={sources}
          onChange={setSource}
          menuWidth={172}
        />
        <SearchInput
          size="sm"
          value={query}
          onChange={setQuery}
          placeholder="搜索日志…"
          containerClassName="w-[240px]"
        />
        <div className="ml-auto flex items-center gap-1.5">
          <IconButton
            size="iconSm"
            variant="ghost"
            icon="copy"
            label="复制日志目录路径"
            onClick={() => {
              void copyText("~/Library/Logs/flashCat").then((ok) => {
                if (ok) toast("success", "日志目录已复制");
              });
            }}
          />
          <Button
            size="xs"
            variant={paused ? "soft" : "ghost"}
            icon={paused ? "play" : "pause"}
            onClick={() => setPaused(!paused)}
          >
            {paused ? "继续" : "暂停"}
          </Button>
          <Button size="xs" variant="ghost" icon="trash" onClick={() => setClearOpen(true)}>
            清空日志
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="flex h-[34px] shrink-0 items-center justify-between border-b border-line text-ink3">
          <div className="flex items-center gap-2">
            <PulseDot
              color={paused ? "var(--ink3)" : "var(--good)"}
              size={6}
              active={!paused}
            />
            <span className="font-mono text-[10.5px] font-semibold tracking-[0.08em] text-ink2">
              {paused ? "PAUSED" : "LIVE"}
            </span>
            {source !== "all" ? (
              <span className="text-[11px] text-ink3">· {sourceLabel}</span>
            ) : null}
          </div>
          <span className="font-mono text-[11px] text-ink3">{filtered.length} 行</span>
        </div>
        <div
          ref={scrollRef}
          onScroll={(event) => {
            const element = event.currentTarget;
            const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
            if (distance > 80 && autoScroll) setAutoScroll(false);
            if (distance < 40 && !autoScroll) setAutoScroll(true);
          }}
          className="min-h-0 flex-1 overflow-auto py-2"
        >
          {filtered.length === 0 ? (
            <Empty
              icon="terminal"
              title={logs.length ? "没有匹配的日志行" : "等待引擎日志"}
              detail={logs.length ? "调整筛选条件或清空搜索关键词。" : "启动引擎后，日志会实时出现在这里。"}
              className="h-full"
            />
          ) : (
            <div className="min-w-full font-mono text-[11.5px] leading-[1.72]">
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
              "glass-panel absolute bottom-3 left-1/2 z-20 inline-flex h-[30px] -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 text-[11.5px] font-medium text-ink transition-colors hover:text-accent tactile",
              jumpBottom.state === "closing"
                ? "animate-popover-out pointer-events-none"
                : "animate-pop-in",
            )}
          >
            <Icon name="arrowDown" size={12} />
            回到底部 · LIVE
          </button>
        ) : null}
      </div>

      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空日志"
        width={400}
        footer={
          <>
            <Button variant="ghost" onClick={() => setClearOpen(false)}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void clear()}>
              清空
            </Button>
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
    <div className="group flex items-start gap-2.5 rounded-[5px] px-2 py-px hover:bg-well/70">
      <span className="w-[62px] shrink-0 select-text pt-px text-right text-[11px] text-ink3">{clock(line.at)}</span>
      <span className="w-[64px] shrink-0 truncate pt-px font-medium" style={{ color }} title={line.source}>
        {line.source}
      </span>
      <span
        className={cx(
          "w-[42px] shrink-0 pt-px text-[10px] font-medium uppercase",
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
