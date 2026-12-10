// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";

import { cx } from "../lib/format";
import {
  THINKING_LEVELS,
  THINKING_MAX_INDEX,
  sampleThinkingVisual,
  thinkingLevelFromIndex,
  thinkingLevelFromSettings,
  thinkingLevelIndex,
  thinkingLevelToSettings,
} from "../lib/thinking";
import type { Settings } from "../lib/types";
import { Icon } from "./Icon";
import { MenuDivider, Popover, useClickOutside } from "./ui";

const EDGE_PAD = 8;

function useIsDark(): boolean {
  const [isDark, setIsDark] = useState(() =>
    typeof document !== "undefined"
      ? document.documentElement.classList.contains("dark")
      : false,
  );

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setIsDark(root.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  return isDark;
}

export function ThinkingSlider({
  mode,
  effort,
  onChange,
  onOpenParams,
}: {
  mode: Settings["thinkingMode"];
  effort: Settings["reasoningEffort"];
  onChange: (
    mode: Settings["thinkingMode"],
    effort?: Settings["reasoningEffort"],
  ) => void;
  onOpenParams: () => void;
}) {
  const { t } = useTranslation();
  const isDark = useIsDark();
  const [open, setOpen] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const [dragPos, setDragPos] = useState<number | null>(null);

  const closePopover = useCallback(() => setOpen(false), []);
  const containerRef = useClickOutside<HTMLDivElement>(closePopover);

  useEffect(() => {
    if (!open) {
      activePointerIdRef.current = null;
      setDragPos(null);
      return;
    }
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [open]);

  const committedLevel = thinkingLevelFromSettings(mode, effort);
  const committedIndex = thinkingLevelIndex(committedLevel);
  const committedMeta = THINKING_LEVELS[committedIndex];

  const dragging = dragPos !== null;
  const visualPos = dragPos ?? committedIndex;
  const displayIndex = Math.max(
    0,
    Math.min(THINKING_MAX_INDEX, Math.round(visualPos)),
  );
  const displayMeta = THINKING_LEVELS[displayIndex];
  const pct = (visualPos / THINKING_MAX_INDEX) * 100;
  const visual = sampleThinkingVisual(visualPos, isDark);

  const posFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return committedIndex;
    const rect = el.getBoundingClientRect();
    const usable = Math.max(1, rect.width - EDGE_PAD * 2);
    const ratio = (clientX - (rect.left + EDGE_PAD)) / usable;
    return Math.max(0, Math.min(1, ratio)) * THINKING_MAX_INDEX;
  };

  const commitIndex = (nextIndex: number) => {
    const clamped = Math.max(0, Math.min(THINKING_MAX_INDEX, nextIndex));
    if (clamped === committedIndex) return;
    const next = thinkingLevelToSettings(thinkingLevelFromIndex(clamped));
    onChange(next.mode, next.effort);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    activePointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragPos(posFromClientX(event.clientX));
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    setDragPos(posFromClientX(event.clientX));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    const finalPos = posFromClientX(event.clientX);
    setDragPos(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    commitIndex(Math.round(finalPos));
  };

  const clearDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    setDragPos(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      commitIndex(committedIndex - 1);
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      commitIndex(committedIndex + 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      commitIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      commitIndex(THINKING_MAX_INDEX);
    }
  };

  const triggerLabel =
    committedMeta.id === "off" ? t("chat.thinkingOff") : committedMeta.label;

  return (
    <div ref={containerRef} className="relative inline-flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t("chat.thinkingLevelTitle", { label: committedMeta.label, detail: committedMeta.detail })}
        className={cx(
          "inline-flex h-[26px] items-center gap-1 rounded-full px-2 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-150 tactile",
          open
            ? "bg-raised shadow-[var(--shadow-control)] dark:bg-[color-mix(in_oklab,var(--ink)_11%,transparent)] dark:shadow-none"
            : "composer-tray-btn",
          committedMeta.id === "off"
            ? "text-ink3 hover:text-ink2"
            : "text-ink2 hover:text-ink",
        )}
      >
        <Icon
          name="spark"
          size={11.5}
          className={committedMeta.id === "off" ? "opacity-55" : undefined}
        />
        <span>{triggerLabel}</span>
      </button>

      <Popover
        open={open}
        direction="up"
        className="absolute bottom-[calc(100%+12px)] right-0 z-40 w-[276px] rounded-[14px] p-3.5"
      >
        {/* 顶部标题与实时档位提示 */}
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink2">
            <span
              className={cx(
                "h-2 w-2 shrink-0 rounded-full",
                dragging ? "transition-none" : "transition-colors duration-150",
              )}
              style={{
                backgroundColor: visual.dotColor,
                boxShadow: visual.isActive ? `0 0 8px ${visual.dotColor}` : undefined,
              }}
            />
            {t("chat.thinkingLevel")}
          </span>
          <span className="flex items-baseline gap-1.5 truncate">
            <span
              className="text-[12px] font-semibold"
              style={{ color: visual.inkColor }}
            >
              {displayMeta.label}
            </span>
            <span className="text-[11px] text-ink3">{displayMeta.detail}</span>
          </span>
        </div>

        {/* 横向可拖动彩色进度框 */}
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label={t("chat.thinkingLevel")}
          aria-valuemin={0}
          aria-valuemax={THINKING_MAX_INDEX}
          aria-valuenow={displayIndex}
          aria-valuetext={displayMeta.label}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={clearDrag}
          onLostPointerCapture={clearDrag}
          onKeyDown={onKeyDown}
          className={cx(
            "relative flex h-[34px] w-full cursor-ew-resize select-none items-center overflow-hidden rounded-[10px] border bg-well/85 outline-none touch-none",
            dragging
              ? "transition-none"
              : "transition-[border-color,box-shadow] duration-200 ease-[var(--ease-spring)]",
            "focus-visible:ring-1 focus-visible:ring-accent/35",
          )}
          style={{
            borderColor: visual.borderColor,
            boxShadow: visual.glowShadow,
          }}
        >
          {/* 连续光谱渐变填充 */}
          <div
            aria-hidden="true"
            className={cx(
              "pointer-events-none absolute inset-y-0 left-0 overflow-hidden",
              dragging
                ? "transition-none"
                : "transition-[width] duration-200 ease-[var(--ease-spring)]",
            )}
            style={{
              width: `${pct}%`,
              background: visual.fillGradient,
              boxShadow: visual.isActive
                ? `inset 0 1px 0 rgba(255, 255, 255, ${isDark ? "0.18" : "0.68"})`
                : undefined,
            }}
          >
            {displayIndex >= 3 ? (
              <span className="animate-progress-sheen pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/25 to-transparent" />
            ) : null}
          </div>

          {/* 档位微点刻度 */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            {[25, 50, 75].map((mark) => (
              <span
                key={mark}
                className="absolute top-1/2 h-[3px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink3/25"
                style={{ left: `${mark}%` }}
              />
            ))}
          </div>

          {/* 前沿亮条滑块 */}
          {visualPos > 0.02 || dragging ? (
            <span
              aria-hidden="true"
              className={cx(
                "pointer-events-none absolute top-1/2 h-[16px] w-[3.5px] -translate-y-1/2 rounded-full",
                dragging
                  ? "transition-none"
                  : "transition-[left] duration-200 ease-[var(--ease-spring)]",
              )}
              style={{
                left: `clamp(3px, calc(${pct}% - 2px), calc(100% - 7px))`,
                backgroundColor: visual.handleColor,
                boxShadow: "0 1px 4px rgba(0, 0, 0, 0.22)",
              }}
            />
          ) : null}
        </div>

        {/* 5档刻度文字，可点击直达 */}
        <div className="mt-2 grid grid-cols-5 gap-0.5">
          {THINKING_LEVELS.map((item, idx) => {
            const active = item.index === displayIndex;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => commitIndex(item.index)}
                className={cx(
                  "rounded-[5px] py-0.5 text-[11px] transition-colors",
                  idx === 0
                    ? "text-left"
                    : idx === THINKING_LEVELS.length - 1
                      ? "text-right"
                      : "text-center",
                  active ? "font-semibold" : "text-ink3 hover:text-ink",
                )}
                style={active ? { color: visual.inkColor } : undefined}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* 生成参数入口 */}
        <div className="mt-2">
          <MenuDivider />
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenParams();
            }}
            className="mt-1 flex h-[28px] w-full items-center justify-between rounded-[7px] px-2 text-[11.5px] text-ink2 transition-colors hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink"
          >
            <span className="flex items-center gap-1.5">
              <Icon name="sliders" size={12} className="text-ink3" />
              {t("chat.generationParamsEllipsis")}
            </span>
            <Icon name="chevronRight" size={11} className="text-ink3" />
          </button>
        </div>
      </Popover>
    </div>
  );
}
