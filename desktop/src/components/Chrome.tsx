// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { api, errorMessage } from "../lib/api";
import { copyText, cx, shortModel, stateLabel } from "../lib/format";
import { useApp } from "../store";
import type { PageId } from "../lib/types";
import { applyAccent } from "../lib/accent";
import { Icon } from "./Icon";
import { Button, IconButton, Popover, PulseDot, Spinner, useClickOutside } from "./ui";

const pageMeta: Record<PageId, string> = {
  chat: "对话",
  gallery: "画廊",
  overview: "概览",
  models: "模型",
  engines: "引擎",
  logs: "日志",
  settings: "设置",
  plugins: "插件与技能",
};

export function Topbar() {
  // 只订阅真正参与顶栏状态的对象；日志和下载进度不再带动顶栏重渲染。
  const chat = useApp((state) => state.snapshot?.chat);
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const supportDir = useApp((state) => state.snapshot?.supportDir);
  const page = useApp((state) => state.page);
  const setPage = useApp((state) => state.setPage);
  const refresh = useApp((state) => state.refresh);
  const toast = useApp((state) => state.toast);
  const logsPaused = useApp((state) => state.logsPaused);
  const setLogsPaused = useApp((state) => state.setLogsPaused);
  const setModelSquareOpen = useApp((state) => state.setModelSquareOpen);
  const selectedEngine = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const switchingModel = useApp((state) => state.switchingModel);
  const liveDecodeTps = useApp((state) => state.liveDecodeTps);
  const sidebarCollapsed = useApp((state) => state.sidebarCollapsed);
  const fullscreenMode = useApp((state) => state.fullscreenMode);
  const fullscreen = fullscreenMode !== "none";
  const immersive = fullscreenMode === "immersive";
  const startNewChat = useApp((state) => state.startNewChat);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useClickOutside<HTMLDivElement>(() => setMoreOpen(false));

  const activeThread = chat?.threads.find(
    (thread) => thread.id === chat.activeThreadId,
  );
  const firstUser = chat?.conversation.find((message) => message.role === "user");
  const chatTitle =
    activeThread?.title ??
    firstUser?.content.trim().slice(0, 32) ??
    "新对话";
  const title = page === "chat" ? chatTitle : pageMeta[page];
  const hasChatMessages = (chat?.conversation ?? []).some(
    (message) => message.role !== "tool",
  );

  const running = engines.find((engine) => engine.runtime.state === "ready");
  const starting = engines.find(
    (engine) =>
      engine.runtime.state === "starting" || engine.runtime.state === "loading",
  );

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

  // 模型运行状态按钮：运行中显示「运行中」，悬浮变为「停止」；未运行时悬浮可快速启动。
  const powerTarget =
    running ??
    starting ??
    engines.find((engine) => engine.id === selectedEngine) ??
    engines.find((engine) => engine.active) ??
    engines.find((engine) => engine.installed) ??
    null;

  const statusPhase: "running" | "starting" | "failed" | "stopped" | "none" =
    switchingModel || starting
      ? "starting"
      : running
        ? "running"
        : powerTarget &&
            (powerTarget.runtime.state === "failed" ||
              powerTarget.runtime.state === "unreachable")
          ? "failed"
          : powerTarget
            ? "stopped"
            : "none";

  const togglePower = async () => {
    if (!powerTarget) {
      setPage("engines");
      return;
    }
    try {
      if (statusPhase === "stopped" || statusPhase === "failed") {
        const model =
          (selectedEngine === powerTarget.id ? selectedModel : null) ??
          powerTarget.lastModel ??
          powerTarget.runtime.model ??
          null;
        await api.startEngine(powerTarget.id, model);
        toast("info", `${powerTarget.name} 正在启动`);
      } else {
        const activeTarget = running ?? starting;
        if (!activeTarget) return;
        await api.stopEngine(activeTarget.id);
        toast("success", `${activeTarget.name} 已停止`);
      }
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  return (
    <header
      data-tauri-drag-region={fullscreen ? undefined : true}
      className={cx(
        "flex h-[52px] shrink-0 items-center gap-3 bg-canvas pr-3 transition-[padding-left] duration-[260ms] ease-[var(--ease-spring)]",
        // 收起时窗口级的侧栏开关落在 x=84..112，页名让开它；收起/展开过程中
        // 这段内边距和侧栏宽度用同一条 260ms 弹簧曲线，页名不会先跳一下再滑。
        sidebarCollapsed ? "pl-[124px]" : "pl-6",
      )}
    >
      <h1
        key={`${page}:${title}`}
        className={cx(
          "min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.2px] text-ink animate-fade-in",
          // 突破刘海全屏时顶栏落在刘海同高行，标题宽止步于屏幕正中刘海区前，避免被遮挡。
          immersive &&
            (sidebarCollapsed
              ? "max-w-[max(120px,calc(50vw-245px))]"
              : "max-w-[max(120px,calc(50vw-371px))]"),
        )}
        data-tauri-drag-region={fullscreen ? undefined : true}
      >
        {title}
      </h1>

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {page === "chat" && hasChatMessages ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            icon="compose"
            title="新对话  ⌘N"
            onClick={() => void startNewChat()}
            className="animate-fade-in"
          >
            新对话
          </Button>
        ) : null}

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
              if (supportDir) {
                void api.revealPath(supportDir).catch(() => undefined);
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
                  if (supportDir) void api.revealPath(supportDir);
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

        {liveDecodeTps != null && liveDecodeTps > 0 ? (
          <div
            className="inline-flex h-[26px] items-center gap-1 rounded-full border border-accent-line bg-accent-soft px-2.5 text-[11px] font-medium text-accent animate-fade-in"
            title="实时解码速度"
          >
            <Icon name="bolt" size={11} className="shrink-0" />
            <span className="num font-semibold">{liveDecodeTps.toFixed(1)}</span>
            <span className="text-[10px] opacity-80">tok/s</span>
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => void togglePower()}
          title={
            statusPhase === "running" && running
              ? `停止 ${running.name}${running.runtime.model ? ` · ${shortModel(running.runtime.model)}` : ""}`
              : statusPhase === "starting"
                ? `停止 ${starting?.name ?? powerTarget?.name ?? "模型"}`
                : statusPhase === "failed" && powerTarget
                  ? `重启 ${powerTarget.name}`
                  : statusPhase === "stopped" && powerTarget
                    ? `启动 ${powerTarget.name}`
                    : "前往引擎页安装运行时"
          }
          className={cx(
            "group inline-grid h-[26px] place-items-center rounded-full border px-2.5 text-[11px] font-medium transition-[background-color,border-color,color,transform] duration-150 tactile",
            statusPhase === "running" &&
              "border-[color-mix(in_oklab,var(--good)_28%,transparent)] bg-[color-mix(in_oklab,var(--good)_10%,transparent)] text-good hover:border-[color-mix(in_oklab,var(--bad)_34%,transparent)] hover:bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] hover:text-bad",
            statusPhase === "starting" &&
              "border-[color-mix(in_oklab,var(--warn)_28%,transparent)] bg-[color-mix(in_oklab,var(--warn)_10%,transparent)] text-warn hover:border-[color-mix(in_oklab,var(--bad)_34%,transparent)] hover:bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] hover:text-bad",
            statusPhase === "failed" &&
              "border-[color-mix(in_oklab,var(--bad)_28%,transparent)] bg-[color-mix(in_oklab,var(--bad)_10%,transparent)] text-bad hover:border-[color-mix(in_oklab,var(--bad)_40%,transparent)] hover:bg-[color-mix(in_oklab,var(--bad)_16%,transparent)]",
            (statusPhase === "stopped" || statusPhase === "none") &&
              "border-line bg-well/70 text-ink3 hover:border-accent-line hover:bg-accent-soft hover:text-accent",
          )}
        >
          <span className="col-start-1 row-start-1 inline-flex items-center gap-1.5 whitespace-nowrap transition-[opacity,transform] duration-150 group-hover:scale-90 group-hover:opacity-0">
            {statusPhase === "running" ? (
              <>
                <PulseDot color="var(--good)" size={6} />
                <span>运行中</span>
              </>
            ) : statusPhase === "starting" ? (
              <>
                <Spinner size={11} />
                <span>
                  {starting?.runtime.phase ??
                    (switchingModel
                      ? "切换中"
                      : stateLabel(starting?.runtime.state ?? "starting"))}
                </span>
              </>
            ) : statusPhase === "failed" ? (
              <>
                <Icon name="warning" size={11} />
                <span>异常</span>
              </>
            ) : statusPhase === "stopped" ? (
              <>
                <span className="h-[7px] w-[7px] rounded-full border-[1.5px] border-current" />
                <span>未运行</span>
              </>
            ) : (
              <>
                <span className="h-[7px] w-[7px] rounded-full border-[1.5px] border-current" />
                <span>未安装</span>
              </>
            )}
          </span>
          <span className="col-start-1 row-start-1 inline-flex scale-90 items-center gap-1 whitespace-nowrap opacity-0 transition-[opacity,transform] duration-150 group-hover:scale-100 group-hover:opacity-100">
            {statusPhase === "running" || statusPhase === "starting" ? (
              <>
                <Icon name="stop" size={10} />
                <span>停止</span>
              </>
            ) : statusPhase === "failed" ? (
              <>
                <Icon name="refresh" size={10} />
                <span>重启</span>
              </>
            ) : statusPhase === "stopped" ? (
              <>
                <Icon name="play" size={10} />
                <span>启动</span>
              </>
            ) : (
              <span>去安装</span>
            )}
          </span>
        </button>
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

/// 同步窗口全屏状态。系统原生全屏（绿灯、⌃⌘F）不经过 Rust 命令，后端不会
/// 推送 `window://fullscreen-mode`，只能靠窗口尺寸与焦点变化回查；突破刘海
/// 全屏由后端事件推送，这里只需补上迟到的那几拍。
export function FullscreenSync() {
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const setFullscreenMode = useApp((state) => state.setFullscreenMode);

  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    const timers: number[] = [];
    const appWindow = getCurrentWindow();

    const sync = async () => {
      try {
        const next = await api.fullscreenMode();
        if (!cancelled) setFullscreenMode(next);
      } catch {
        // Ignore transient query errors during window teardown.
      }
    };

    const scheduleSync = () => {
      if (cancelled) return;
      void sync();
      for (const timer of timers) window.clearTimeout(timer);
      timers.length = 0;
      timers.push(
        window.setTimeout(() => void sync(), 180),
        window.setTimeout(() => void sync(), 550),
      );
    };

    void sync();
    const unlistenResize = appWindow.onResized(scheduleSync);
    const unlistenFocus = appWindow.onFocusChanged(scheduleSync);
    window.addEventListener("resize", scheduleSync);

    return () => {
      cancelled = true;
      for (const timer of timers) window.clearTimeout(timer);
      window.removeEventListener("resize", scheduleSync);
      void unlistenResize.then((unlisten) => unlisten()).catch(() => undefined);
      void unlistenFocus.then((unlisten) => unlisten()).catch(() => undefined);
    };
  }, [isTauri, setFullscreenMode]);

  return null;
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
