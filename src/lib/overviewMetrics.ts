// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useRef, useState } from "react";

import type { SparkPoint } from "../components/Sparkline";
import { dateKey } from "./format";
import i18n from "../i18n";
import type { UsageDay } from "./types";

export interface DayActivityPoint {
  key: string;
  shortLabel: string;
  fullLabel: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  isToday: boolean;
}

export interface StabilizedRate {
  value: number | null;
  isLive: boolean;
  isHolding: boolean;
}

function prefersReducedMotion(): boolean {
  if (typeof document === "undefined") return false;
  return (
    document.documentElement.classList.contains("reduce-motion") ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Exponential moving average step with fast regime-switch bypass when a rate
 * jumps or drops by more than 2.5×, avoiding sluggish lag between phases.
 */
export function emaStep(
  prev: number | null,
  next: number,
  alpha = 0.35,
): number {
  if (!Number.isFinite(next) || next <= 0) return 0;
  if (prev === null || !Number.isFinite(prev) || prev <= 0) return next;
  const ratio = next / prev;
  if (ratio > 2.5 || ratio < 0.4) return next;
  return prev * (1 - alpha) + next * alpha;
}

/**
 * Append a point onto a rolling time-window series, replacing the tail if the
 * timestamp matches the previous reading.
 */
export function appendSeriesPoint(
  points: SparkPoint[],
  at: number,
  tps: number,
  windowSeconds = 60,
): SparkPoint[] {
  if (!Number.isFinite(tps) || tps < 0) return points;
  const cutoff = at - (windowSeconds + 5);
  const last = points[points.length - 1];
  if (last && Math.abs(last.at - at) < 0.05) {
    return [
      ...points.slice(0, -1).filter((point) => point.at >= cutoff),
      { at, tps },
    ];
  }
  return [...points.filter((point) => point.at >= cutoff), { at, tps }];
}

/**
 * Build a 7-day local-date sequence ending today from `UsageSummary.days`.
 */
export function buildSevenDayActivity(
  days: Record<string, UsageDay> | undefined,
  nowMs = Date.now(),
): DayActivityPoint[] {
  const result: DayActivityPoint[] = [];
  const today = new Date(nowMs);
  today.setHours(12, 0, 0, 0);

  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - offset);
    const key = dateKey(date.getTime() / 1000);
    const entry = days?.[key];
    const requests = entry?.requests ?? 0;
    const promptTokens = entry?.promptTokens ?? 0;
    const completionTokens = entry?.completionTokens ?? 0;
    const month = date.getMonth() + 1;
    const day = date.getDate();
    result.push({
      key,
      shortLabel: offset === 0 ? i18n.t("app.today") : `${month}/${day}`,
      fullLabel:
        offset === 0
          ? i18n.t("app.fullToday", { month, day })
          : i18n.t("app.fullDate", { month, day }),
      requests,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      isToday: offset === 0,
    });
  }
  return result;
}

/**
 * Smooth noisy live throughput readings with EMA and hold the last reading for
 * `holdMs` across brief inter-chunk/tool pauses so badges and numbers don't flicker.
 */
export function useStabilizedLiveRate(
  raw: number | null,
  activeHint: boolean,
  resetKey: string,
  holdMs = 2000,
): StabilizedRate {
  const smoothedRef = useRef<number | null>(null);
  const lastLiveAtRef = useRef<number>(0);
  const prevResetKeyRef = useRef<string>(resetKey);
  const [state, setState] = useState<StabilizedRate>({
    value: null,
    isLive: false,
    isHolding: false,
  });

  useEffect(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      smoothedRef.current = null;
      lastLiveAtRef.current = 0;
    }

    if (!activeHint) {
      smoothedRef.current = null;
      lastLiveAtRef.current = 0;
      setState((prev) =>
        prev.value === null && !prev.isLive && !prev.isHolding
          ? prev
          : { value: null, isLive: false, isHolding: false },
      );
      return;
    }

    if (raw !== null && Number.isFinite(raw) && raw > 0.05) {
      const next = emaStep(smoothedRef.current, raw);
      smoothedRef.current = next;
      lastLiveAtRef.current = Date.now();
      setState({ value: next, isLive: true, isHolding: false });
      return;
    }

    const now = Date.now();
    const elapsed = now - lastLiveAtRef.current;
    const heldValue = smoothedRef.current;

    if (heldValue !== null && lastLiveAtRef.current > 0 && elapsed < holdMs) {
      setState({ value: heldValue, isLive: true, isHolding: true });
      const timer = window.setTimeout(() => {
        smoothedRef.current = null;
        lastLiveAtRef.current = 0;
        setState({ value: null, isLive: false, isHolding: false });
      }, holdMs - elapsed);
      return () => window.clearTimeout(timer);
    }

    smoothedRef.current = null;
    lastLiveAtRef.current = 0;
    setState((prev) =>
      prev.value === null && !prev.isLive && !prev.isHolding
        ? prev
        : { value: null, isLive: false, isHolding: false },
    );
  }, [raw, activeHint, resetKey, holdMs]);

  return state;
}

/**
 * Tween numeric readouts smoothly so speed and share transitions glide rather
 * than snap abruptly.
 */
export function useAnimatedNumber(
  target: number | null,
  durationMs = 280,
): number | null {
  const [display, setDisplay] = useState<number | null>(target);
  const currentRef = useRef<number | null>(target);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (
      target === null ||
      !Number.isFinite(target) ||
      currentRef.current === null ||
      !Number.isFinite(currentRef.current) ||
      prefersReducedMotion() ||
      durationMs <= 0
    ) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const from = currentRef.current;
    const diff = target - from;
    if (Math.abs(diff) < 1e-4) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = from + diff * eased;
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        rafRef.current = null;
        currentRef.current = target;
        setDisplay(target);
      }
    };

    rafRef.current = window.requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [target, durationMs]);

  return display;
}

/**
 * True while the window is on screen. Hidden windows keep streaming through
 * IPC, but every second-by-second poll can wait until the user looks again.
 */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const sync = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return visible;
}

/**
 * Lightweight wall-clock ticker for uptime and elapsed readouts while active.
 */
export function useNowTick(enabled: boolean, intervalMs = 1000): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const visible = useDocumentVisible();

  useEffect(() => {
    if (!enabled || !visible) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [enabled, intervalMs, visible]);

  return nowMs;
}
