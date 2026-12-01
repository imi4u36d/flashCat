// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useMemo, useRef, useState } from "react";

import { clock } from "../lib/format";
import type { RateSample } from "../lib/types";

/**
 * 60 秒总解码曲线，版式对齐原生 OverviewPage+Chart：
 * 左侧四档 y 轴与虚线网格、2.1pt 曲线 + 渐隐面积、单点画圆点、
 * 悬停竖线 + 浮动读数；空样本时只留网格和「等待样本」。
 */
export function ThroughputChart({
  samples,
  accent = "var(--accent)",
  emptyText = "等待样本",
  className,
}: {
  samples: RateSample[];
  accent?: string;
  emptyText?: string;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [hoverX, setHoverX] = useState<number | null>(null);

  useEffect(() => {
    const node = hostRef.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setBox({ width: rect.width, height: rect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(() => {
    const gutter = 38;
    const top = 8;
    const bottom = Math.max(top + 1, box.height - 4);
    const left = Math.min(gutter, Math.max(0, box.width - 4));
    const right = Math.max(left + 1, box.width - 2);
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  }, [box.width, box.height]);

  const model = useMemo(() => {
    const now = Date.now() / 1000;
    const start = now - 60;
    const points = samples
      .filter((sample) => sample.at >= start - 2 && sample.at <= now + 2)
      .map((sample) => ({
        at: sample.at,
        ratio: Math.max(0, Math.min(1, (sample.at - start) / 60)),
        value: Math.max(0, sample.tps),
      }))
      .sort((left, right) => left.at - right.at);
    const peak = points.reduce((max, point) => Math.max(max, point.value), 0);
    return { now, points, peak, yMax: Math.max(1, peak * 1.2) };
  }, [samples]);

  const project = (ratio: number, value: number) => ({
    x: layout.left + ratio * layout.width,
    y: layout.bottom - (value / model.yMax) * layout.height,
  });

  const shapes = useMemo(() => {
    const coords = model.points.map((point) => project(point.ratio, point.value));
    if (!coords.length) return { line: "", area: "", lastCoord: null as { x: number; y: number } | null };
    let line = "";
    if (coords.length === 1) {
      line = `M${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)} L${layout.right} ${coords[0].y.toFixed(1)}`;
    } else {
      coords.forEach((point, index) => {
        if (index === 0) {
          line = `M${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
          return;
        }
        const previous = coords[index - 1];
        const middle = (previous.x + point.x) / 2;
        line += ` C${middle.toFixed(1)} ${previous.y.toFixed(1)}, ${middle.toFixed(1)} ${point.y.toFixed(1)}, ${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
      });
      const last = coords[coords.length - 1];
      line += ` L${layout.right} ${last.y.toFixed(1)}`;
    }
    const first = coords[0];
    const lastCoord = coords[coords.length - 1];
    const area = `${line} L${layout.right} ${layout.bottom} L${layout.left} ${layout.bottom} L${first.x.toFixed(1)} ${first.y.toFixed(1)} Z`;
    return { line, area, lastCoord };
    // project/layout/model all derive from the values above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, layout]);

  const hovered = useMemo(() => {
    if (hoverX === null || !model.points.length) return null;
    const ratio = (hoverX - layout.left) / layout.width;
    if (ratio < -0.03 || ratio > 1.03) return null;
    const target = model.now - 60 + ratio * 60;
    let best: (typeof model.points)[number] | null = null;
    let bestDelta = 3;
    for (const point of model.points) {
      const delta = Math.abs(point.at - target);
      if (delta <= bestDelta) {
        bestDelta = delta;
        best = point;
      }
    }
    return best;
  }, [hoverX, model, layout]);

  const ticks = [0, 1 / 3, 2 / 3, 1].map((ratio) => ratio * model.yMax);
  const tickText = (value: number) =>
    value >= 10 ? String(Math.round(value)) : value.toFixed(1);

  const empty = model.points.length === 0 || model.peak <= 0;
  // 空态画的是整张方格（原生 chartGrid），不是坐标轴网格。
  const emptyCols = Math.max(4, Math.round(box.width / 88));
  const emptyRows = Math.max(3, Math.round(box.height / 44));

  return (
    <div
      ref={hostRef}
      className={className ? `relative min-h-0 w-full ${className}` : "relative min-h-0 w-full"}
      onMouseMove={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setHoverX(event.clientX - rect.left);
      }}
      onMouseLeave={() => setHoverX(null)}
    >
      {box.width > 0 && box.height > 0 ? (
        <svg width={box.width} height={box.height} className="block overflow-visible">
          <defs>
            <linearGradient id="throughput-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accent} stopOpacity="0.24" />
              <stop offset="100%" stopColor={accent} stopOpacity="0" />
            </linearGradient>
          </defs>

          {empty
            ? Array.from({ length: emptyCols + 1 }, (_, index) => (
                <line
                  key={`c${index}`}
                  x1={(box.width * index) / emptyCols}
                  x2={(box.width * index) / emptyCols}
                  y1={0}
                  y2={box.height}
                  stroke="var(--line)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ))
            : null}
          {empty
            ? Array.from({ length: emptyRows + 1 }, (_, index) => (
                <line
                  key={`r${index}`}
                  x1={0}
                  x2={box.width}
                  y1={(box.height * index) / emptyRows}
                  y2={(box.height * index) / emptyRows}
                  stroke="var(--line)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ))
            : null}

          {!empty
            ? ticks.map((tick, index) => {
                const y = project(0, tick).y;
                return (
                  <g key={index}>
                    <line
                      x1={layout.left}
                      x2={layout.right}
                      y1={y}
                      y2={y}
                      stroke="var(--line)"
                      strokeWidth={1}
                      strokeDasharray="3 4"
                      vectorEffect="non-scaling-stroke"
                    />
                    <text
                      x={layout.left - 6}
                      y={y}
                      textAnchor="end"
                      dominantBaseline="middle"
                      className="num fill-[var(--ink3)] text-[10.5px]"
                    >
                      {tickText(tick)}
                    </text>
                  </g>
                );
              })
            : null}

          {!empty ? <path d={shapes.area} fill="url(#throughput-fill)" /> : null}
          {!empty ? (
            <path
              d={shapes.line}
              fill="none"
              stroke={accent}
              strokeWidth={2.1}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
          {!empty && shapes.lastCoord ? (
            <g>
              <circle
                cx={shapes.lastCoord.x}
                cy={shapes.lastCoord.y}
                r={4.5}
                fill={accent}
                className="animate-pulse-ring"
                style={{ transformBox: "fill-box", transformOrigin: "center" }}
              />
              <circle
                cx={shapes.lastCoord.x}
                cy={shapes.lastCoord.y}
                r={3}
                fill={accent}
              />
            </g>
          ) : null}

          {hovered ? (
            <g>
              <line
                x1={project(hovered.ratio, 0).x}
                x2={project(hovered.ratio, 0).x}
                y1={layout.top}
                y2={layout.bottom}
                stroke="var(--line-strong)"
                strokeWidth={1}
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx={project(hovered.ratio, hovered.value).x}
                cy={project(hovered.ratio, hovered.value).y}
                r={3.6}
                fill={accent}
              />
            </g>
          ) : null}
        </svg>
      ) : null}

      {empty ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-[7px]">
          <span className="breathing-dot inline-flex">
            <IconWaveform />
          </span>
          <span className="text-[12.5px] text-ink3">{emptyText}</span>
        </div>
      ) : null}

      {hovered ? (
        <div
          className="glass-panel pointer-events-none absolute z-10 w-max -translate-x-1/2 rounded-[10px] px-2.5 py-1.5 transition-[left,top] duration-100 ease-out animate-fade-in"
          style={{
            left: Math.min(
              Math.max(project(hovered.ratio, hovered.value).x, 76),
              Math.max(76, box.width - 76),
            ),
            top: Math.max(
              6,
              Math.min(
                project(hovered.ratio, hovered.value).y - 46,
                Math.max(6, box.height - 52),
              ),
            ),
          }}
        >
          <div className="font-mono text-[9.5px] text-ink3">
            {clock(hovered.at)}
            <span className="ml-1">
              {model.now - hovered.at < 1
                ? "刚刚"
                : `-${Math.round(model.now - hovered.at)}s`}
            </span>
          </div>
          <div className="mt-0.5 flex items-baseline gap-1">
            <span className="h-1 w-1 self-center rounded-full" style={{ background: accent }} />
            <span className="num text-[12px] font-bold text-ink">{hovered.value.toFixed(1)}</span>
            <span className="text-[9.5px] text-ink3">tok/s</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function IconWaveform() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M1.5 8h2.2l1.6-4.2L8 12l1.9-5.4 1.2 1.4h3.4"
        stroke="var(--ink3)"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
