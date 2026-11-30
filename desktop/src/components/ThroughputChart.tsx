// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useMemo } from "react";

import type { RateSample } from "../lib/types";

export function ThroughputChart({
  samples,
  accent = "#f97316",
  height = 132,
}: {
  samples: RateSample[];
  accent?: string;
  height?: number;
}) {
  const { path, area, max, current, peak, idle } = useMemo(() => {
    const now = Date.now() / 1000;
    const window = 60;
    const points = samples
      .filter((sample) => now - sample.at <= window)
      .map((sample) => ({
        x: Math.max(0, Math.min(1, (sample.at - (now - window)) / window)),
        y: Math.max(0, sample.tps),
      }));
    const peak = points.length ? Math.max(...points.map((point) => point.y)) : 0;
    const idle = peak <= 0.001;
    const max = Math.max(1, Math.ceil(peak * 1.18));
    const coords = points.map((point) => [
      point.x * 600,
      132 - (point.y / max) * 120 - 4,
    ]);
    let line = "";
    if (!idle) {
      if (coords.length === 1) {
        line = `M0 ${coords[0][1]} L600 ${coords[0][1]}`;
      } else {
        for (const [index, [x, y]] of coords.entries()) {
          if (index === 0) {
            line += `M${x.toFixed(1)} ${y.toFixed(1)}`;
          } else {
            const [px, py] = coords[index - 1];
            const mid = (px + x) / 2;
            line += ` C${mid.toFixed(1)} ${py.toFixed(1)}, ${mid.toFixed(1)} ${y.toFixed(1)}, ${x.toFixed(1)} ${y.toFixed(1)}`;
          }
        }
        const last = coords[coords.length - 1];
        line += ` L600 ${last[1].toFixed(1)}`;
      }
    }
    const first = coords[0] ?? [0, 124];
    const fill =
      !idle && coords.length
        ? `${line} L600 132 L0 132 L${first[0].toFixed(1)} ${first[1].toFixed(1)} Z`
        : "";
    const current = points.length ? points[points.length - 1].y : 0;
    return { path: line, area: fill, max, current, peak, idle };
  }, [samples]);

  return (
    <div>
      <div className="relative w-full" style={{ height }}>
        <svg
          viewBox="0 0 600 132"
          preserveAspectRatio="none"
          className="h-full w-full overflow-visible"
        >
          <defs>
            <linearGradient id="throughput-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accent} stopOpacity="0.28" />
              <stop offset="100%" stopColor={accent} stopOpacity="0.01" />
            </linearGradient>
          </defs>
          {!idle
            ? [0.25, 0.5, 0.75].map((ratio) => (
                <line
                  key={ratio}
                  x1="0"
                  x2="600"
                  y1={132 * ratio}
                  y2={132 * ratio}
                  stroke="var(--line)"
                  strokeDasharray="3 5"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
              ))
            : null}
          {area ? <path d={area} fill="url(#throughput-fill)" /> : null}
          {path ? (
            <path
              d={path}
              fill="none"
              stroke={accent}
              strokeWidth="1.7"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : (
            <line
              x1="0"
              x2="600"
              y1="128"
              y2="128"
              stroke="var(--line-strong)"
              strokeDasharray="4 6"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <div className="pointer-events-none absolute left-0 top-0 font-mono text-[9px] text-ink3">
          {max.toFixed(0)}
        </div>
        {idle ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="rounded-full border border-line bg-surface/80 px-2.5 py-1 text-[10px] text-ink3">
              空闲 · 还没有解码样本
            </span>
          </div>
        ) : null}
        <div className="pointer-events-none absolute right-0 top-0 text-right">
          <div
            className="font-mono text-[17px] leading-none text-ink"
            style={{ color: idle ? "var(--ink3)" : accent }}
          >
            {current.toFixed(1)}
            <span className="ml-0.5 text-[9px] text-ink3">tok/s</span>
          </div>
          <div className="mt-0.5 font-mono text-[9px] text-ink3">
            峰值 {peak.toFixed(1)}
          </div>
        </div>
      </div>
      <div className="mt-1 flex justify-between font-mono text-[9px] text-ink3">
        <span>-60s</span>
        <span>-30s</span>
        <span>现在</span>
      </div>
    </div>
  );
}
