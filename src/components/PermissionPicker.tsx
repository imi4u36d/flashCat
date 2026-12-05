// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useCallback, useLayoutEffect, useState, type RefObject } from "react";

import { cx } from "../lib/format";
import type { PermissionMode } from "../lib/types";
import { Icon, type IconName } from "./Icon";
import { Button, Modal, Popover, useClickOutside } from "./ui";

/// Width of the icon-only trigger (`w-7`).
const COMPACT_WIDTH = 28;
/// Everything in the trigger around the label: border, padding, icon, both
/// gaps and the chevron, i.e. its width with an empty label. Keep in step with
/// the trigger's class list.
const TRIGGER_CHROME_WIDTH = 56.5;
/// Space between the composer's two control clusters (`gap-2` on the row).
const ROW_GAP = 8;
/// Slack the label needs before it comes back, so it never flickers on and off.
const LABEL_MARGIN = 16;

/**
 * True while the composer's bottom row has no room for the picker's label.
 *
 * The row is one flex line: the capability cluster on the left and the model
 * and thinking tray on the right. `ml-auto` keeps at least the row gap between
 * them while there is slack; once they touch, the tray is being squeezed, and
 * with the browser dock open on a small window the send button is what falls
 * off. The label goes first, and only comes back once the row has room for it
 * without squeezing the tray again.
 */
export function useCompactPermission(row: RefObject<HTMLDivElement | null>): boolean {
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const picker = row.current?.querySelector<HTMLElement>("[data-permission-picker]");
    const tray = row.current?.lastElementChild;
    // The label keeps its layout while clipped, so it measures either way.
    const label = picker?.querySelector<HTMLElement>("[data-permission-label]");
    const cluster = picker?.parentElement;
    if (!row.current || !picker || !tray || !label || !cluster) return;
    const measure = () => {
      const room =
        tray.getBoundingClientRect().left - cluster.getBoundingClientRect().right - ROW_GAP;
      const needed = TRIGGER_CHROME_WIDTH + label.offsetWidth - COMPACT_WIDTH;
      setCompact((current) => (current ? room < needed + LABEL_MARGIN : room <= 0.5));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    // The clusters matter as much as the row: a model switch or a capability
    // pill changes them without resizing the window.
    for (const target of [row.current, cluster, tray]) observer.observe(target);
    return () => observer.disconnect();
  }, [row]);
  return compact;
}

interface PermissionModeInfo {
  id: PermissionMode;
  label: string;
  /// What the trigger shows while the mode is active. `null` keeps the plain
  /// control name, the way the persona picker shows 「人格」 until a persona
  /// is selected.
  short: string | null;
  detail: string;
  icon: IconName;
}

/// The conversation permission modes in picker order. Each `detail` has to say
/// the same thing as the prompt line in `tools.rs` and the policy in
/// `request_approval`: default asks for every change, autonomous still stops
/// before a delete, full never stops.
const PERMISSION_MODES: PermissionModeInfo[] = [
  {
    id: "default",
    label: "默认模式",
    short: null,
    detail: "写入、移动、删除文件和操作网页前都会询问",
    icon: "shield",
  },
  {
    id: "autonomous",
    label: "自主模式",
    short: "自主",
    detail: "读写文件、操作网页直接执行；删除前仍会询问",
    icon: "compose",
  },
  {
    id: "full",
    label: "完全权限模式",
    short: "完全权限",
    detail: "所有操作直接执行，包括删除，不再询问",
    icon: "warning",
  },
];

function permissionModeInfo(mode: PermissionMode): PermissionModeInfo {
  return PERMISSION_MODES.find((item) => item.id === mode) ?? PERMISSION_MODES[0];
}

export function PermissionPicker({
  mode,
  onChange,
  compact = false,
}: {
  mode: PermissionMode;
  onChange: (mode: PermissionMode) => void;
  /// Drop the label and keep the icon; see `useCompactPermission`.
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickOutside<HTMLDivElement>(close);
  const current = permissionModeInfo(mode);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        data-permission-picker=""
        onClick={() => setOpen((value) => !value)}
        aria-label={`权限模式：${current.label}`}
        aria-expanded={open}
        title={`权限：${current.label} · ${current.detail}`}
        className={cx(
          "inline-flex h-[28px] items-center gap-1.5 rounded-full border text-[12px] font-medium transition-colors duration-150 tactile",
          // The label stays in the DOM and is only clipped, so its width can
          // be measured before it is allowed back.
          compact ? "w-7 justify-start overflow-hidden px-[7px]" : "px-2.5",
          mode === "default" &&
            "border-transparent text-ink3 hover:bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] hover:text-ink2",
          mode === "autonomous" && "border-accent-line/55 bg-accent-soft/85 text-accent",
          mode === "full" &&
            "border-[color-mix(in_oklab,var(--warn)_38%,transparent)] bg-[color-mix(in_oklab,var(--warn)_13%,transparent)] text-warn",
        )}
      >
        <Icon name={current.icon} size={12.5} className="shrink-0" />
        <span data-permission-label="" className="shrink-0 whitespace-nowrap">
          {current.short ?? "权限"}
        </span>
        <Icon
          name="chevronDown"
          size={10}
          className={cx(
            "shrink-0 opacity-75 transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>

      <Popover
        open={open}
        direction="up"
        className="absolute bottom-[calc(100%+10px)] left-0 z-30 w-[320px] p-2"
      >
        <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-ink3">
          本对话的权限模式
        </div>
        <div className="space-y-0.5">
          {PERMISSION_MODES.map((item) => {
            const selected = item.id === mode;
            // Full permission is the one row that removes every later
            // confirmation, so it keeps its warning tint even when picked.
            const tinted = item.id === "full";
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setOpen(false);
                  if (!selected) onChange(item.id);
                }}
                className={cx(
                  "flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors",
                  selected
                    ? "bg-accent-soft/75"
                    : "hover:bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]",
                )}
              >
                <span
                  className={cx(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px]",
                    selected
                      ? tinted
                        ? "bg-surface text-warn"
                        : "bg-surface text-accent"
                      : tinted
                        ? "bg-well text-warn"
                        : "bg-well text-ink3",
                  )}
                >
                  <Icon name={item.icon} size={13.5} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-medium text-ink">
                    {item.label}
                  </span>
                  <span className="block text-[11px] leading-[1.45] text-ink3">
                    {item.detail}
                  </span>
                </span>
                {selected ? (
                  <Icon
                    name="check"
                    size={13}
                    className={cx("shrink-0", tinted ? "text-warn" : "text-accent")}
                  />
                ) : null}
              </button>
            );
          })}
        </div>
        <p className="px-2.5 pb-1 pt-2 text-[11px] leading-[1.5] text-ink3">
          只对本对话生效。文件工具始终限制在工作目录内，读文件和搜索不需要确认。
        </p>
      </Popover>
    </div>
  );
}

/// The one confirmation that guards 「完全权限」. Cancelling is the primary
/// button: the safest answer stays the easiest to hit, and Esc or closing the
/// dialog keeps the current mode.
export function FullPermissionModal({
  open,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title="开启完全权限模式？"
      width={520}
      footer={
        <>
          <Button variant="primary" onClick={onCancel}>
            取消
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            开启完全权限
          </Button>
        </>
      }
    >
      <div className="space-y-3.5">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[color-mix(in_oklab,var(--warn)_14%,transparent)] text-warn">
            <Icon name="warning" size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold text-ink">
              本对话不再弹出任何确认
            </div>
            <p className="mt-1 text-[12.5px] leading-5 text-ink2">
              AI 写入、移动、删除文件，以及点击、输入、执行网页脚本，都会直接执行。
              删除不可恢复。
            </p>
          </div>
        </div>
        <ul className="space-y-1.5 text-[11.5px] leading-5 text-ink3">
          <li>文件工具仍只能访问当前工作目录，也不能删除目录本身。</li>
          <li>只对这个对话生效，随时可以在输入框左下角切回其它模式。</li>
        </ul>
      </div>
    </Modal>
  );
}
