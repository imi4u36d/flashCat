// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { compact, cx } from "../lib/format";

/// One reading on the overview's 60-second curve. Seconds since the epoch,
/// matching `RateSample.at` and `EngineThroughput.takenAt`.
export type SparkPoint = { at: number; tps: number };

const PAD_Y = 6;
const EDGE_X = 5;

export function Sparkline({
  points,
  color,
  average,
  windowSeconds = 60,
  height = 52,
  live = false,
  interactive = true,
  unit = "tok/s",
  formatValue = compact,
  className,
}: {
  points: SparkPoint[];
  color: string;
  average?: number | null;
  windowSeconds?: number;
  height?: number;
  live?: boolean;
  interactive?: boolean;
  unit?: string;
  formatValue?: (value: number) => string;
  className?: string;
}) {
  const { t } = useTranslation();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const gradientId = useId().replace(/:/g, "");
  const [width, setWidth] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [stablePeak, setStablePeak] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const update = () => setWidth(host.clientWidth);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const now = Date.now() / 1000;
  const start = now - windowSeconds;
  const visible = useMemo(
    () =>
      points
        .filter((point) => point.at >= start && point.at <= now + 0.5)
        .sort((left, right) => left.at - right.at),
    [points, start, now],
  );

  let rawPeak = average && average > 0 ? average : 0;
  for (const point of visible) {
    if (point.tps > rawPeak) rawPeak = point.tps;
  }

  useEffect(() => {
    if (visible.length === 0) {
      setStablePeak(0);
      return;
    }
    setStablePeak((prev) =>
      rawPeak >= prev ? rawPeak : Math.max(rawPeak, prev * 0.9),
    );
  }, [rawPeak, visible.length]);

  const effectivePeak = Math.max(rawPeak, stablePeak);
  const max = Math.max(effectivePeak * 1.15, 1);

  const usableWidth = Math.max(1, width - EDGE_X * 2);
  const x = (at: number) =>
    EDGE_X + Math.max(0, Math.min(1, (at - start) / windowSeconds)) * usableWidth;
  const y = (value: number) =>
    height -
    PAD_Y -
    Math.max(0, Math.min(1, value / max)) * Math.max(1, height - PAD_Y * 2);

  // Break the stroke across genuine gaps in evidence rather than drawing across
  // unmeasured idle spans.
  const segments: SparkPoint[][] = [];
  let segment: SparkPoint[] = [];
  for (const point of visible) {
    const previous = segment[segment.length - 1];
    if (previous && point.at - previous.at > 2.5) {
      segments.push(segment);
      segment = [];
    }
    segment.push(point);
  }
  if (segment.length) segments.push(segment);

  const averageY =
    visible.length > 0 && average && average > 0 ? y(average) : null;
  const last = visible[visible.length - 1] ?? null;
  const activeHover =
    interactive &&
    hoverIndex !== null &&
    hoverIndex >= 0 &&
    hoverIndex < visible.length
      ? visible[hoverIndex]
      : null;

  const handlePointerMove = (clientX: number) => {
    if (!interactive || visible.length === 0 || !hostRef.current || width < 8) {
      return;
    }
    const rect = hostRef.current.getBoundingClientRect();
    const localX = clientX - rect.left;
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < visible.length; index += 1) {
      const distance = Math.abs(x(visible[index].at) - localX);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    setHoverIndex(bestIndex);
  };

  const hoverX = activeHover ? x(activeHover.at) : 0;
  const hoverY = activeHover ? y(activeHover.tps) : 0;
  const hoverAge = activeHover
    ? Math.max(0, Math.round(now - activeHover.at))
    : 0;
  const hoverLeftPct =
    width > 0 ? Math.max(14, Math.min(86, (hoverX / width) * 100)) : 50;

  return (
    <div
      ref={hostRef}
      style={{ height }}
      onMouseMove={(event) => handlePointerMove(event.clientX)}
      onMouseLeave={() => setHoverIndex(null)}
      className={cx(
        "relative w-full select-none",
        interactive && visible.length > 0 ? "cursor-crosshair" : "",
        className,
      )}
    >
      {activeHover ? (
        <div
          className="glass-pill pointer-events-none absolute -top-6 z-20 -translate-x-1/2 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium text-ink shadow-sm"
          style={{ left: `${hoverLeftPct}%` }}
        >
          <span className="num font-semibold">{formatValue(activeHover.tps)}</span>
          <span className="ml-0.5 text-ink3">{unit}</span>
          <span className="mx-1 text-ink3/50">·</span>
          <span className="num text-ink3">
            {hoverAge === 0 ? t("overview.sparkJustNow") : t("overview.sparkAgo", { seconds: hoverAge })}
          </span>
        </div>
      ) : null}

      {width >= 8 ? (
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="block"
          style={{ color, overflow: "visible" }}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity={0.22} />
              <stop offset="100%" stopColor="currentColor" stopOpacity={0.0} />
            </linearGradient>
          </defs>

          {/* Baseline: solid when carrying samples, subtle dotted horizon when empty */}
          <line
            x1={0}
            y1={height - 0.5}
            x2={width}
            y2={height - 0.5}
            stroke="var(--line)"
            strokeWidth={1}
            strokeDasharray={visible.length === 0 ? "2 4" : undefined}
            shapeRendering="crispEdges"
          />

          {/* Reference average hairline */}
          {averageY !== null ? (
            <line
              x1={0}
              y1={averageY}
              x2={width}
              y2={averageY}
              stroke="var(--ink3)"
              strokeOpacity={0.38}
              strokeWidth={1}
              strokeDasharray="3 3"
              shapeRendering="crispEdges"
            />
          ) : null}

          <g style={{ opacity: live ? 1 : 0.45, transition: "opacity 240ms ease" }}>
            {segments.map((part, index) => {
              const line = smoothPath(
                part.map((point) => [x(point.at), y(point.tps)]),
              );
              if (!line) return null;
              const first = part[0];
              const end = part[part.length - 1];
              const area = `${line} L ${x(end.at).toFixed(2)} ${height} L ${x(first.at).toFixed(2)} ${height} Z`;
              return (
                <g key={index}>
                  <path d={area} fill={`url(#${gradientId})`} />
                  <path
                    d={line}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              );
            })}
          </g>

          {/* Scrub hairline and highlighted marker */}
          {activeHover ? (
            <g>
              <line
                x1={hoverX}
                y1={2}
                x2={hoverX}
                y2={height}
                stroke="var(--ink3)"
                strokeOpacity={0.4}
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <circle
                cx={hoverX}
                cy={hoverY}
                r={4.2}
                fill="currentColor"
                stroke="var(--canvas)"
                strokeWidth={2}
              />
            </g>
          ) : null}

          {/* Live breathing endpoint */}
          {live && last ? (
            <g>
              <circle
                cx={x(last.at)}
                cy={y(last.tps)}
                r={7}
                fill="currentColor"
                fillOpacity={0.18}
                className="breathing-dot"
                style={{ transformOrigin: `${x(last.at)}px ${y(last.tps)}px` }}
              />
              <circle
                cx={x(last.at)}
                cy={y(last.tps)}
                r={3.8}
                fill="currentColor"
                stroke="var(--canvas)"
                strokeWidth={1.8}
              />
            </g>
          ) : null}
        </svg>
      ) : null}
    </div>
  );
}

/// Round the corners without overshooting the data: each quadratic runs
/// through the midpoint between two readings, so the curve stays inside the
/// band the values actually span.
function smoothPath(points: Array<[number, number]>): string {
  if (!points.length) return "";
  if (points.length === 1) {
    const [px, py] = points[0];
    return `M ${px.toFixed(2)} ${py.toFixed(2)} L ${(px + 0.01).toFixed(2)} ${py.toFixed(2)}`;
  }
  let path = `M ${points[0][0].toFixed(2)} ${points[0][1].toFixed(2)}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const [px, py] = points[index];
    const [nx, ny] = points[index + 1];
    const mx = (px + nx) / 2;
    const my = (py + ny) / 2;
    path += ` Q ${px.toFixed(2)} ${py.toFixed(2)}, ${mx.toFixed(2)} ${my.toFixed(2)}`;
  }
  const [lx, ly] = points[points.length - 1];
  path += ` L ${lx.toFixed(2)} ${ly.toFixed(2)}`;
  return path;
}
