// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import i18n from "../i18n";
import type { Settings } from "./types";

export type ThinkingLevel = "off" | "low" | "medium" | "high" | "xhigh";

export interface ThinkingLevelMeta {
  id: ThinkingLevel;
  index: number;
  label: string;
  detail: string;
}

export const THINKING_LEVELS: readonly ThinkingLevelMeta[] = [
  { id: "off", index: 0, get label() { return i18n.t("app.thinkOff"); }, get detail() { return i18n.t("app.thinkOffDetail"); } },
  { id: "low", index: 1, get label() { return i18n.t("app.thinkLow"); }, get detail() { return i18n.t("app.thinkLowDetail"); } },
  { id: "medium", index: 2, get label() { return i18n.t("app.thinkMedium"); }, get detail() { return i18n.t("app.thinkMediumDetail"); } },
  { id: "high", index: 3, get label() { return i18n.t("app.thinkHigh"); }, get detail() { return i18n.t("app.thinkHighDetail"); } },
  { id: "xhigh", index: 4, get label() { return i18n.t("app.thinkXhigh"); }, get detail() { return i18n.t("app.thinkXhighDetail"); } },
];

export const THINKING_MAX_INDEX = 4;

export function thinkingLevelFromSettings(
  mode: Settings["thinkingMode"] | string,
  effort: Settings["reasoningEffort"] | string,
): ThinkingLevel {
  if (mode === "off") return "off";
  if (
    effort === "low" ||
    effort === "medium" ||
    effort === "high" ||
    effort === "xhigh"
  ) {
    return effort;
  }
  return "medium";
}

export function thinkingLevelToSettings(level: ThinkingLevel): {
  mode: Settings["thinkingMode"];
  effort?: Settings["reasoningEffort"];
} {
  if (level === "off") return { mode: "off" };
  return { mode: "on", effort: level };
}

export function thinkingLevelIndex(level: ThinkingLevel): number {
  const found = THINKING_LEVELS.find((item) => item.id === level);
  return found ? found.index : 2;
}

export function thinkingLevelFromIndex(index: number): ThinkingLevel {
  const clamped = Math.max(0, Math.min(THINKING_MAX_INDEX, Math.round(index)));
  return THINKING_LEVELS[clamped].id;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface ThinkingColorStop {
  start: RGB;
  mid: RGB;
  end: RGB;
  ink: RGB;
  border: RGB;
  glow: RGB;
  fillAlpha: number;
  borderAlpha: number;
  glowAlpha: number;
}

export interface ThinkingVisual {
  fillGradient: string;
  handleColor: string;
  inkColor: string;
  borderColor: string;
  glowShadow: string;
  dotColor: string;
  isActive: boolean;
}

function rgb(hex: number): RGB {
  return {
    r: (hex >> 16) & 0xff,
    g: (hex >> 8) & 0xff,
    b: hex & 0xff,
  };
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(a: RGB, b: RGB, t: number): RGB {
  return {
    r: Math.round(lerpNum(a.r, b.r, t)),
    g: Math.round(lerpNum(a.g, b.g, t)),
    b: Math.round(lerpNum(a.b, b.b, t)),
  };
}

function rgba(c: RGB, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${clamped.toFixed(3)})`;
}

const LIGHT_STOPS: readonly ThinkingColorStop[] = [
  {
    start: rgb(0x38bdf8),
    mid: rgb(0x2dd4bf),
    end: rgb(0x0ea5e9),
    ink: rgb(0x7c8698),
    border: rgb(0x111827),
    glow: rgb(0x0ea5e9),
    fillAlpha: 0,
    borderAlpha: 0.085,
    glowAlpha: 0,
  },
  {
    start: rgb(0x38bdf8),
    mid: rgb(0x2dd4bf),
    end: rgb(0x0ea5e9),
    ink: rgb(0x0369a1),
    border: rgb(0x0ea5e9),
    glow: rgb(0x0ea5e9),
    fillAlpha: 0.72,
    borderAlpha: 0.42,
    glowAlpha: 0.18,
  },
  {
    start: rgb(0x38bdf8),
    mid: rgb(0x6366f1),
    end: rgb(0x4f46e5),
    ink: rgb(0x4338ca),
    border: rgb(0x4f46e5),
    glow: rgb(0x4f46e5),
    fillAlpha: 0.78,
    borderAlpha: 0.46,
    glowAlpha: 0.22,
  },
  {
    start: rgb(0x6366f1),
    mid: rgb(0xa855f7),
    end: rgb(0xec4899),
    ink: rgb(0xa21caf),
    border: rgb(0xec4899),
    glow: rgb(0xec4899),
    fillAlpha: 0.82,
    borderAlpha: 0.5,
    glowAlpha: 0.26,
  },
  {
    start: rgb(0x8b5cf6),
    mid: rgb(0xf43f5e),
    end: rgb(0xf97316),
    ink: rgb(0xc2410c),
    border: rgb(0xf97316),
    glow: rgb(0xf97316),
    fillAlpha: 0.88,
    borderAlpha: 0.55,
    glowAlpha: 0.3,
  },
];

const DARK_STOPS: readonly ThinkingColorStop[] = [
  {
    start: rgb(0x38bdf8),
    mid: rgb(0x2dd4bf),
    end: rgb(0x5eead4),
    ink: rgb(0x979797),
    border: rgb(0xffffff),
    glow: rgb(0x38bdf8),
    fillAlpha: 0,
    borderAlpha: 0.09,
    glowAlpha: 0,
  },
  {
    start: rgb(0x38bdf8),
    mid: rgb(0x2dd4bf),
    end: rgb(0x5eead4),
    ink: rgb(0x7dd3fc),
    border: rgb(0x5eead4),
    glow: rgb(0x5eead4),
    fillAlpha: 0.68,
    borderAlpha: 0.44,
    glowAlpha: 0.2,
  },
  {
    start: rgb(0x38bdf8),
    mid: rgb(0x818cf8),
    end: rgb(0xa5b4fc),
    ink: rgb(0xa5b4fc),
    border: rgb(0xa5b4fc),
    glow: rgb(0xa5b4fc),
    fillAlpha: 0.74,
    borderAlpha: 0.48,
    glowAlpha: 0.24,
  },
  {
    start: rgb(0x818cf8),
    mid: rgb(0xc084fc),
    end: rgb(0xf472b6),
    ink: rgb(0xf0abfc),
    border: rgb(0xf472b6),
    glow: rgb(0xf472b6),
    fillAlpha: 0.8,
    borderAlpha: 0.52,
    glowAlpha: 0.28,
  },
  {
    start: rgb(0xa78bfa),
    mid: rgb(0xfb7185),
    end: rgb(0xff9e44),
    ink: rgb(0xffb067),
    border: rgb(0xff9e44),
    glow: rgb(0xff9e44),
    fillAlpha: 0.86,
    borderAlpha: 0.58,
    glowAlpha: 0.34,
  },
];

export function sampleThinkingVisual(pos: number, isDark: boolean): ThinkingVisual {
  const clamped = Math.max(0, Math.min(THINKING_MAX_INDEX, pos));
  const i = Math.min(THINKING_MAX_INDEX, Math.floor(clamped));
  const j = Math.min(THINKING_MAX_INDEX, i + 1);
  const t = clamped - i;
  const table = isDark ? DARK_STOPS : LIGHT_STOPS;
  const a = table[i];
  const b = table[j];

  const start = lerpRgb(a.start, b.start, t);
  const mid = lerpRgb(a.mid, b.mid, t);
  const end = lerpRgb(a.end, b.end, t);
  const ink = lerpRgb(a.ink, b.ink, t);
  const border = lerpRgb(a.border, b.border, t);
  const glow = lerpRgb(a.glow, b.glow, t);

  const fillAlpha = lerpNum(a.fillAlpha, b.fillAlpha, t);
  const borderAlpha = lerpNum(a.borderAlpha, b.borderAlpha, t);
  const glowAlpha = lerpNum(a.glowAlpha, b.glowAlpha, t);
  const isActive = clamped > 0.05;

  return {
    fillGradient: `linear-gradient(90deg, ${rgba(start, fillAlpha * 0.88)} 0%, ${rgba(mid, fillAlpha * 0.96)} 52%, ${rgba(end, fillAlpha)} 100%)`,
    handleColor: "rgba(255, 255, 255, 0.92)",
    inkColor: rgba(ink, 1),
    borderColor: rgba(border, borderAlpha),
    glowShadow:
      glowAlpha > 0.005
        ? `0 2px 12px -4px ${rgba(glow, glowAlpha)}, inset 0 1px 0 rgba(255, 255, 255, ${isDark ? "0.10" : "0.55"})`
        : "none",
    dotColor: rgba(isActive ? end : ink, isActive ? 1 : 0.65),
    isActive,
  };
}
