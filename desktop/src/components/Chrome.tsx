// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useState } from "react";

import { api, errorMessage } from "../lib/api";
import { copyText, cx } from "../lib/format";
import { useApp } from "../store";
import type { PageId } from "../lib/types";
import { applyAccent } from "../lib/accent";
import { Icon } from "./Icon";
import { Button, IconButton, Pill, Popover, PulseDot, Spinner, useClickOutside } from "./ui";

const pageMeta: Record<PageId, string> = {
  chat: "对话",
  gallery: "画廊",
  overview: "概览",
  models: "模型",
  engines: "引擎",
  logs: "日志",
  settings: "设置",
  plugins: "插件",
};

export function Topbar() {
  const snapshot = useApp((state) => state.snapshot);
  const page = useApp((state) => state.page);
  const setPage = useApp((state) => state.setPage);
  const refresh = useApp((state) => state.refresh);
  const toast = useApp((state) => state.toast);
  const logsPaused = useApp((state) => state.logsPaused);
  const setLogsPaused = useApp((state) => state.setLogsPaused);
  const setModelSquareOpen = useApp((state) => state.setModelSquareOpen);
  const setCommandPaletteOpen = useApp((state) => state.setCommandPaletteOpen);
  const sidebarCollapsed = useApp((state) => state.sidebarCollapsed);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useClickOutside<HTMLDivElement>(() => setMoreOpen(false));
  const bellRef = useClickOutside<HTMLDivElement>(() => setNotificationsOpen(false));

  const activeThread = snapshot?.chat.threads.find(
    (thread) => thread.id === snapshot.chat.activeThreadId,
  );
  const firstUser = snapshot?.chat.conversation.find((message) => message.role === "user");
  const chatTitle =
    activeThread?.title ??
    firstUser?.content.trim().slice(0, 32) ??
    "新对话";
  const title = page === "chat" ? chatTitle : pageMeta[page];

  const engines = snapshot?.engines ?? [];
  const running = engines.find((engine) => engine.runtime.state === "ready");
  const starting = engines.find(
    (engine) =>
      engine.runtime.state === "starting" || engine.runtime.state === "loading",
  );
  const powerEngine = running ?? starting;
  const notifications = buildNotifications(snapshot);

  const checkUpdates = async () => {
    const [indexResult, upstreamResult] = await Promise.allSettled([
      api.packIndex(),
      api.checkUpstream(true),
    ]);
    const index =
      indexResult.status === "fulfilled" ? indexResult.value : null;
    const upstream =
      upstreamResult.status === "fulfilled" ? upstreamResult.value : [];
    const updates: string[] = [];
    for (const engine of engines) {
      if (!engine.installed) continue;
      const packVersion = index?.available
        ? index.engines[engine.id]?.[0]?.version
        : undefined;
      const upstreamRow = upstream.find((row) => row.engine === engine.id);
      const upstreamVersion =
        upstreamRow?.status === "update" ? upstreamRow.latest?.version : undefined;
      const packNewer =
        packVersion && compareVersion(packVersion, engine.installed.version) > 0
          ? packVersion
          : undefined;
      const upstreamNewer =
        upstreamVersion &&
        compareVersion(upstreamVersion, engine.installed.version) > 0
          ? upstreamVersion
          : undefined;
      if (packNewer && (!upstreamNewer || compareVersion(packNewer, upstreamNewer) >= 0)) {
        updates.push(`${engine.name} v${packNewer}`);
      } else if (upstreamNewer) {
        updates.push(`${engine.name} v${upstreamNewer}（上游）`);
      }
    }
    if (updates.length) {
      toast("info", `可更新：${updates.join("、")}`);
      return;
    }

    const upstreamErrors = upstream
      .filter((row) => row.error)
      .map((row) => row.engine);
    const indexError =
      indexResult.status === "rejected"
        ? errorMessage(indexResult.reason)
        : index && !index.available
          ? index.error ?? "没有可用的 pack 索引"
          : null;
    if (upstreamResult.status === "rejected") {
      toast("error", `上游检查失败：${errorMessage(upstreamResult.reason)}`);
      return;
    }
    if (upstreamErrors.length) {
      toast(
        "warning",
        `已安装运行时没有 pack 更新；${upstreamErrors.join("、")} 的上游检查失败`,
      );
      return;
    }
    if (indexError) {
      toast("warning", `上游已是最新；pack 索引不可用：${indexError}`);
      return;
    }
    toast("success", "已安装的运行时与上游都是最新版本");
  };

  // 原生工具栏的电源键：点一下就是启停，不跳页；没有引擎时才落到引擎页。
  const powerTarget =
    running ??
    starting ??
    engines.find((engine) => engine.active) ??
    engines.find((engine) => engine.installed) ??
    null;

  const togglePower = async () => {
    if (!powerTarget) {
      setPage("engines");
      return;
    }
    try {
      if (
        powerTarget.runtime.state === "stopped" ||
        powerTarget.runtime.state === "failed"
      ) {
        await api.startEngine(
          powerTarget.id,
          powerTarget.lastModel ?? powerTarget.runtime.model ?? null,
        );
        toast("info", `${powerTarget.name} 正在启动`);
      } else {
        await api.stopEngine(powerTarget.id);
        toast("success", `${powerTarget.name} 已停止`);
      }
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  return (
    <header
      data-tauri-drag-region
      className={cx(
        "flex h-[52px] shrink-0 items-center gap-3 bg-canvas pr-3 transition-[padding-left] duration-[260ms] ease-[var(--ease-spring)]",
        // 收起时窗口级的侧栏开关落在 x=84..112，页名让开它；收起/展开过程中
        // 这段内边距和侧栏宽度用同一条 260ms 弹簧曲线，页名不会先跳一下再滑。
        sidebarCollapsed ? "pl-[124px]" : "pl-6",
      )}
    >
      <h1
        key={`${page}:${title}`}
        className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.2px] text-ink animate-fade-in"
        data-tauri-drag-region
      >
        {title}
      </h1>

      <div className="flex shrink-0 items-center gap-1">
        {page === "models" ? (
          <button
            type="button"
            onClick={() => setModelSquareOpen(true)}
            className="inline-flex h-[28px] items-center gap-1.5 rounded-full border border-accent-line bg-accent-soft px-3 text-[11.5px] font-medium text-accent transition-[filter,transform] duration-150 hover:brightness-[0.98] tactile"
          >
            <Icon name="search" size={12} />
            模型广场
          </button>
        ) : null}

        {page === "engines" || page === "settings" ? (
          <Button size="sm" variant="ghost" icon="refresh" onClick={() => void checkUpdates()}>
            检查更新
          </Button>
        ) : null}

        {page === "logs" ? (
          <Button
            size="sm"
            variant={logsPaused ? "soft" : "ghost"}
            icon={logsPaused ? "play" : "pause"}
            onClick={() => setLogsPaused(!logsPaused)}
          >
            {logsPaused ? "继续" : "暂停"}
          </Button>
        ) : null}

        {page === "gallery" ? (
          <IconButton
            icon="folder"
            label="打开生成目录"
            onClick={() => {
              if (snapshot?.supportDir) {
                void api.revealPath(snapshot.supportDir).catch(() => undefined);
              }
            }}
          />
        ) : null}

        {page === "models" || page === "gallery" || page === "logs" ? (
          <div className="relative" ref={moreRef}>
            <IconButton icon="more" label="更多" onClick={() => setMoreOpen((value) => !value)} />
            <Popover
              open={moreOpen}
              className="absolute right-0 top-[32px] z-40 w-[176px] py-1"
            >
              <TopbarMenuItem
                icon="refresh"
                label="刷新"
                onClick={() => {
                  setMoreOpen(false);
                  void refresh();
                }}
              />
              <TopbarMenuItem
                icon="folder"
                label="打开支持目录"
                onClick={() => {
                  setMoreOpen(false);
                  if (snapshot?.supportDir) void api.revealPath(snapshot.supportDir);
                }}
              />
              {page === "logs" ? (
                <>
                  <TopbarMenuItem
                    icon="copy"
                    label="复制日志目录路径"
                    onClick={() => {
                      setMoreOpen(false);
                      void copyText("~/Library/Logs/flashCat").then((ok) => {
                        if (ok) toast("success", "日志目录已复制");
                      });
                    }}
                  />
                  <TopbarMenuItem
                    icon="trash"
                    label="清空日志…"
                    onClick={() => {
                      setMoreOpen(false);
                      window.dispatchEvent(new Event("flashcat:clear-logs"));
                    }}
                  />
                </>
              ) : null}
            </Popover>
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          title="命令面板  ⌘K"
          className="inline-flex h-[26px] items-center gap-1 rounded-full border border-line bg-well/70 px-2 text-[10.5px] text-ink3 transition-[background-color,border-color,color,transform] duration-150 hover:border-line-strong hover:bg-surface hover:text-ink2 tactile"
        >
          <Icon name="search" size={11} />
          <kbd className="font-mono text-[9.5px]">⌘K</kbd>
        </button>

        <button
          type="button"
          onClick={() => void togglePower()}
          title={
            powerEngine
              ? running
                ? `停止 ${powerEngine.name}`
                : powerEngine.runtime.state === "ready"
                  ? `启动 ${powerEngine.name}`
                  : `${powerEngine.name} · ${powerEngine.runtime.state}`
              : "没有可用的引擎"
          }
          className="relative flex h-[28px] w-[28px] items-center justify-center rounded-full text-ink3 transition-colors duration-150 hover:bg-well hover:text-ink tactile"
        >
          {starting ? (
            <span className="working-orbit absolute inset-[4px] rounded-full border-[1.5px] border-warn border-r-transparent" />
          ) : null}
          <span
            className={cx(
              "flex h-[15px] w-[15px] items-center justify-center rounded-full border transition-colors duration-200",
              powerEngine
                ? "border-current"
                : "border-[color-mix(in_oklab,var(--ink3)_65%,transparent)]",
            )}
            style={{
              color: powerEngine
                ? running
                  ? "var(--good)"
                  : "var(--warn)"
                : "var(--ink3)",
            }}
          >
            <Icon name="power" size={9} strokeWidth={2} />
          </span>
          {running ? (
            <PulseDot
              color="var(--good)"
              size={5}
              className="absolute right-[3px] top-[3px]"
            />
          ) : null}
        </button>

        <div className="relative" ref={bellRef}>
          <button
            type="button"
            onClick={() => setNotificationsOpen((value) => !value)}
            title="通知"
            className="relative flex h-[28px] w-[28px] items-center justify-center rounded-full text-ink3 transition-colors duration-150 hover:bg-well hover:text-ink tactile"
          >
            <span className={cx("inline-flex", notifications.length > 0 && "animate-bell-ring")}>
              <Icon name="bell" size={15} />
            </span>
            {notifications.length ? (
              <PulseDot
                color="var(--accent)"
                size={5}
                className="absolute right-[5px] top-[5px]"
              />
            ) : null}
          </button>
          <Popover
            open={notificationsOpen}
            className="absolute right-0 top-[34px] z-40 w-[320px] rounded-[13px]"
          >
            <div className="flex items-center justify-between border-b border-line px-3 py-2">
              <span className="text-[11.5px] font-semibold text-ink">通知</span>
              <Pill tone={notifications.length ? "warn" : "neutral"}>
                {notifications.length}
              </Pill>
            </div>
            <div className="max-h-[300px] overflow-y-auto p-1.5">
              {notifications.length === 0 ? (
                <div className="px-3 py-6 text-center text-[11px] text-ink3">没有新通知</div>
              ) : (
                notifications.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setPage(item.page);
                      setNotificationsOpen(false);
                    }}
                    className="flex w-full items-start gap-2 rounded-[8px] px-2 py-2 text-left transition-colors duration-150 hover:bg-well/80 tactile"
                  >
                    <span
                      className={cx(
                        "mt-0.5 shrink-0",
                        item.kind === "error" ? "text-bad" : "text-warn",
                      )}
                    >
                      <Icon name="warning" size={12} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[11px] font-medium text-ink">{item.title}</span>
                      <span className="mt-0.5 block break-words text-[10px] leading-4 text-ink3">
                        {item.detail}
                      </span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </Popover>
        </div>
      </div>
    </header>
  );
}

/// 窗口级的侧栏开关：展开时贴在侧栏右上（x=190），收起时落到内容左上
/// （x=84，红绿灯之后）。始终是同一颗按钮，用 transform 在两处之间平移；
/// 平移和侧栏宽度、页名内边距共用同一条 200ms 曲线，不会出现接力式的
/// 消失/重新出现。
export function SidebarToggle() {
  const collapsed = useApp((state) => state.sidebarCollapsed);
  const setCollapsed = useApp((state) => state.setSidebarCollapsed);
  return (
    <div
      className="absolute left-[84px] top-[12px] z-40 transition-transform duration-[260ms] ease-[var(--ease-spring)]"
      style={{ transform: `translateX(${collapsed ? 0 : 106}px)` }}
    >
      <IconButton
        icon="sidebar"
        label={collapsed ? "显示边栏  ⌃⌘S" : "隐藏边栏  ⌃⌘S"}
        onClick={() => setCollapsed(!collapsed)}
      />
    </div>
  );
}

function TopbarMenuItem({
  icon,
  label,
  onClick,
}: {
  icon: "refresh" | "folder" | "copy" | "trash";
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-[28px] w-full items-center gap-2 px-2.5 text-left text-[11.5px] text-ink2 hover:bg-well"
    >
      <Icon name={icon} size={12} />
      {label}
    </button>
  );
}

function compareVersion(left: string, right: string): number {
  const parts = (value: string) =>
    value
      .split(/[^0-9A-Za-z]+/)
      .filter(Boolean)
      .map((part) => {
        const number = Number(part);
        return Number.isNaN(number) ? part.toLowerCase() : number;
      });
  const a = parts(left);
  const b = parts(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const one = a[index] ?? 0;
    const two = b[index] ?? 0;
    if (one === two) continue;
    if (typeof one === "number" && typeof two === "number") return one - two;
    return String(one).localeCompare(String(two));
  }
  return 0;
}

function buildNotifications(snapshot: ReturnType<typeof useApp.getState>["snapshot"]) {
  if (!snapshot) return [];
  const rows: Array<{ id: string; kind: "error" | "warning"; title: string; detail: string; page: PageId }> = [];
  for (const issue of snapshot.issues) {
    rows.push({
      id: `issue-${issue}`,
      kind: "warning",
      title: "运行时或插件有问题",
      detail: issue,
      page: "engines",
    });
  }
  for (const engine of snapshot.engines) {
    if (engine.runtime.error) {
      rows.push({
        id: `engine-${engine.id}`,
        kind: "error",
        title: `${engine.name} 没有就绪`,
        detail: engine.runtime.error,
        page: "engines",
      });
    }
  }
  if (snapshot.gateway.failure) {
    rows.push({
      id: "gateway",
      kind: "error",
      title: "网关没有启动",
      detail: snapshot.gateway.failure,
      page: "settings",
    });
  }
  for (const task of snapshot.downloads.filter((row) => row.state === "failed")) {
    rows.push({
      id: `download-${task.id}`,
      kind: "error",
      title: `${task.repo} 下载失败`,
      detail: task.error ?? "查看下载中心",
      page: "models",
    });
  }
  return rows;
}

export function ThemeSync() {
  const appearance = useApp((state) => state.snapshot?.settings.appearance ?? "system");
  const preset = useApp((state) => state.snapshot?.settings.accentPreset ?? "iconOrange");
  const seed = useApp((state) => state.snapshot?.settings.accentSeed ?? null);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark =
        appearance === "dark" || (appearance === "system" && media.matches);
      document.documentElement.classList.toggle("dark", dark);
      applyAccent(preset, seed, dark);
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [appearance, preset, seed]);
  return null;
}

export function BootScreen() {
  const fatal = useApp((state) => state.fatal);
  return (
    <div className="flex h-screen flex-col items-center justify-center gap-4 bg-canvas text-ink animate-fade-in">
      <div className="relative flex h-12 w-12 items-center justify-center">
        <span className="breathing-dot absolute inset-[-12px] rounded-full bg-accent-soft blur-lg" />
        <div className="animate-float-slow relative flex h-12 w-12 items-center justify-center rounded-[14px] bg-accent-fill text-on-accent shadow-[0_8px_24px_-4px_var(--accent-glow)]">
          <Icon name="bolt" size={24} />
        </div>
      </div>
      {fatal ? (
        <div className="max-w-[460px] text-center animate-fade-up">
          <div className="text-[13px] font-semibold">界面没有连上 Rust 后端</div>
          <p className="mt-1 text-[12px] leading-5 text-ink3">{fatal}</p>
          <button
            className="mt-4 rounded-lg border border-line px-3 py-1.5 text-[12px] hover:bg-well tactile"
            onClick={() => window.location.reload()}
          >
            重试
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-[12px] text-ink3 animate-fade-up">
          <Spinner size={13} />
          正在读取引擎、模型与会话…
        </div>
      )}
    </div>
  );
}

export function ToastHost() {
  const toasts = useApp((state) => state.toasts);
  const dismiss = useApp((state) => state.dismissToast);
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[80] flex w-[332px] flex-col gap-2">
      {toasts.map((toast) => {
        const toneColor =
          toast.kind === "error"
            ? "var(--bad)"
            : toast.kind === "success"
              ? "var(--good)"
              : toast.kind === "warning"
                ? "var(--warn)"
                : "var(--info)";
        return (
          <div
            key={toast.id}
            className={cx(
              "glass-panel pointer-events-auto relative flex items-center gap-2.5 overflow-hidden rounded-[13px] px-3 py-2.5 text-[12px] leading-4",
              toast.leaving ? "animate-toast-out pointer-events-none" : "animate-toast-in",
            )}
            style={{
              borderColor:
                toast.kind === "info"
                  ? undefined
                  : `color-mix(in oklab, ${toneColor} 34%, transparent)`,
            }}
          >
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
              style={{
                color: toneColor,
                background: `color-mix(in oklab, ${toneColor} 14%, transparent)`,
              }}
            >
              <Icon
                name={
                  toast.kind === "error"
                    ? "warning"
                    : toast.kind === "success"
                      ? "check"
                      : toast.kind === "warning"
                        ? "warning"
                        : "info"
                }
                size={13}
              />
            </span>
            <span className="selectable flex-1 text-ink">{toast.message}</span>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              className="shrink-0 rounded-full p-1 text-ink3 transition-colors hover:bg-well hover:text-ink tactile"
              aria-label="关闭提示"
            >
              <Icon name="close" size={12} />
            </button>
            <span
              aria-hidden="true"
              className="animate-toast-timer pointer-events-none absolute inset-x-0 bottom-0 h-[2px] opacity-65"
              style={{ background: toneColor }}
            />
          </div>
        );
      })}
    </div>
  );
}

export function useOpenPath() {
  return async (path: string) => {
    try {
      await api.openPath(path);
    } catch (error) {
      useApp.getState().toast("error", errorMessage(error));
    }
  };
}
