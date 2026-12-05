// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { api, errorMessage } from "../lib/api";
import { copyText, cx, shortModel, stateLabel } from "../lib/format";
import { useApp } from "../store";
import type { PageId } from "../lib/types";
import { applyAccent } from "../lib/accent";
import { AutonomyButton } from "./AutonomyButton";
import { Icon } from "./Icon";
import { AppMark, Button, IconButton, MenuDivider, MenuItem, Popover, PulseDot, Spinner, useClickOutside } from "./ui";

const pageMeta: Record<PageId, string> = {
  chat: "对话",
  gallery: "画廊",
  memory: "记忆",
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
  const browserDockOpen = useApp((state) => state.browserDockOpen);
  const browserExists = useApp((state) => state.browser.exists);
  const setBrowserDockOpen = useApp((state) => state.setBrowserDockOpen);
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
        "flex h-[52px] shrink-0 items-center gap-3 border-b border-line bg-canvas pr-4 transition-[padding-left,background-color,border-color] duration-[260ms] ease-[var(--ease-spring)]",
        // 收起时窗口级的侧栏开关落在 x=84..112，页名让开它；收起/展开过程中
        // 这段内边距和侧栏宽度用同一条 260ms 弹簧曲线，页名不会先跳一下再滑。
        sidebarCollapsed ? "pl-[124px]" : "pl-6",
      )}
    >
      <h1
        key={`${page}:${title}`}
        className={cx(
          "min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.015em] text-ink animate-fade-in",
          // 突破刘海全屏时顶栏落在刘海同高行，标题宽止步于屏幕正中刘海区前，避免被遮挡。
          immersive &&
            (sidebarCollapsed
              ? "max-w-[max(120px,calc(50vw-245px))]"
              : "max-w-[max(120px,calc(50vw-385px))]"),
        )}
        data-tauri-drag-region={fullscreen ? undefined : true}
      >
        {title}
      </h1>

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {page === "chat" && hasChatMessages ? (
          <Button
            type="button"
            size="xs"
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
          <Button
            type="button"
            size="xs"
            variant="soft"
            icon="search"
            pill
            onClick={() => setModelSquareOpen(true)}
          >
            模型广场
          </Button>
        ) : null}

        {page === "engines" || page === "settings" ? (
          <Button size="xs" variant="ghost" icon="refresh" onClick={() => void checkUpdates()}>
            检查更新
          </Button>
        ) : null}

        {page === "logs" ? (
          <Button
            size="xs"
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
              className="absolute right-0 top-[34px] z-40 w-[184px]"
            >
              <MenuItem
                icon="refresh"
                label="刷新"
                onClick={() => {
                  setMoreOpen(false);
                  void refresh();
                }}
              />
              <MenuItem
                icon="folder"
                label="打开支持目录"
                onClick={() => {
                  setMoreOpen(false);
                  if (supportDir) void api.revealPath(supportDir);
                }}
              />
              {page === "logs" ? (
                <>
                  <MenuDivider />
                  <MenuItem
                    icon="copy"
                    label="复制日志目录路径"
                    onClick={() => {
                      setMoreOpen(false);
                      void copyText("~/Library/Logs/flashCat").then((ok) => {
                        if (ok) toast("success", "日志目录已复制");
                      });
                    }}
                  />
                  <MenuItem
                    icon="trash"
                    label="清空日志…"
                    danger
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
            className="inline-flex h-[28px] items-center gap-1 rounded-full border border-accent-line bg-accent-soft px-2.5 text-[11.5px] font-medium text-accent animate-fade-in"
            title="实时解码速度"
          >
            <Icon name="bolt" size={11.5} className="shrink-0" />
            <span className="num font-semibold">{liveDecodeTps.toFixed(1)}</span>
            <span className="text-[10.5px] opacity-80">tok/s</span>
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
            "group inline-grid h-[28px] place-items-center rounded-full px-3 text-[11.5px] font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 tactile",
            statusPhase === "running" &&
              "border border-[color-mix(in_oklab,var(--good)_30%,transparent)] bg-[color-mix(in_oklab,var(--good)_12%,transparent)] text-good hover:border-[color-mix(in_oklab,var(--bad)_34%,transparent)] hover:bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] hover:text-bad",
            statusPhase === "starting" &&
              "border border-[color-mix(in_oklab,var(--warn)_30%,transparent)] bg-[color-mix(in_oklab,var(--warn)_12%,transparent)] text-warn hover:border-[color-mix(in_oklab,var(--bad)_34%,transparent)] hover:bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] hover:text-bad",
            statusPhase === "failed" &&
              "border border-[color-mix(in_oklab,var(--bad)_30%,transparent)] bg-[color-mix(in_oklab,var(--bad)_12%,transparent)] text-bad hover:border-[color-mix(in_oklab,var(--bad)_40%,transparent)] hover:bg-[color-mix(in_oklab,var(--bad)_16%,transparent)]",
            (statusPhase === "stopped" || statusPhase === "none") &&
              "border border-line bg-canvas text-ink hover:border-accent-line hover:bg-accent-soft hover:text-accent",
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

        {page === "chat" ? <AutonomyButton /> : null}

        <div className="relative">
          <IconButton
            icon="globe"
            label={browserDockOpen ? "收起浏览器侧栏  ⌘8" : "打开浏览器侧栏  ⌘8"}
            variant={browserDockOpen ? "soft" : "ghost"}
            onClick={() => setBrowserDockOpen(!browserDockOpen)}
          />
          {!browserDockOpen && browserExists ? (
            <span className="pointer-events-none absolute right-[5px] top-[5px] h-[5px] w-[5px] rounded-full bg-accent" />
          ) : null}
        </div>
      </div>
    </header>
  );
}

/// 窗口级的侧栏开关：展开时贴在侧栏右上（x=202），收起时落到内容左上
/// （x=84，红绿灯之后）。始终是同一颗按钮，用 transform 在两处之间平移；
/// 平移和侧栏宽度、页名内边距共用同一条 260ms 曲线，不会出现接力式的
/// 消失/重新出现。
export function SidebarToggle() {
  const collapsed = useApp((state) => state.sidebarCollapsed);
  const setCollapsed = useApp((state) => state.setSidebarCollapsed);
  return (
    <div
      className="absolute left-[84px] top-[12px] z-40 transition-transform duration-[260ms] ease-[var(--ease-spring)]"
      style={{ transform: `translateX(${collapsed ? 0 : 118}px)` }}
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

/// WKWebView 会把 backdrop-filter 的结果缓成瓦片：切换 Space / 显示器后回到
/// 窗口，第一帧可能拼出旧瓦片（中间撕裂），等下一次重绘才恢复。回到前台时
/// 把遮罩模糊半径微调一次，强制重建 backdrop 图层，省掉那段修复期。只在有
/// 全屏遮罩时动作，平时切窗口没有额外开销。
export function GlassRepaintSync() {
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  useEffect(() => {
    let cancelled = false;
    let followup = 0;
    let last = Number.NEGATIVE_INFINITY;

    const repaint = () => {
      if (cancelled) return;
      if (!document.querySelector(".glass-scrim, .glass-scrim-soft")) return;
      const root = document.documentElement;
      root.classList.add("glass-repaint");
      // 逼一次样式计算，确保新半径进入本帧提交。
      void root.offsetWidth;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => root.classList.remove("glass-repaint"));
      });
    };

    const schedule = () => {
      if (cancelled) return;
      // 回焦 / 结束遮挡 / scale 变化经常同时到达，合并成一次。
      if (performance.now() - last < 120) return;
      last = performance.now();
      repaint();
      // 第一帧仍可能拿到窗口服务器缓存的旧画面，补一次。
      window.clearTimeout(followup);
      followup = window.setTimeout(repaint, 240);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") schedule();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", schedule);

    const unlisten: Array<Promise<() => void>> = [];
    if (isTauri) {
      const appWindow = getCurrentWindow();
      unlisten.push(
        appWindow.onFocusChanged(({ payload }) => {
          if (payload) schedule();
        }),
      );
      unlisten.push(appWindow.onResized(schedule));
      unlisten.push(appWindow.onMoved(schedule));
      unlisten.push(appWindow.onScaleChanged(schedule));
    }

    return () => {
      cancelled = true;
      window.clearTimeout(followup);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", schedule);
      for (const pending of unlisten) {
        void pending.then((off) => off()).catch(() => undefined);
      }
    };
  }, [isTauri]);

  return null;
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
      <div className="relative flex h-14 w-14 items-center justify-center">
        <AppMark size={54} className="animate-float-slow relative" />
      </div>
      {fatal ? (
        <div className="max-w-[460px] text-center animate-fade-up">
          <div className="text-[14px] font-semibold">界面没有连上 Rust 后端</div>
          <p className="mt-1.5 text-[12.5px] leading-5 text-ink3">{fatal}</p>
          <Button
            size="sm"
            variant="secondary"
            className="mt-4"
            onClick={() => window.location.reload()}
          >
            重试
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-[12.5px] text-ink3 animate-fade-up">
          <Spinner size={13} />
          正在读取引擎、模型与会话…
        </div>
      )}
    </div>
  );
}

export { ToastHost } from "./ToastHost";

export function useOpenPath() {
  return async (path: string) => {
    try {
      await api.openPath(path);
    } catch (error) {
      useApp.getState().toast("error", errorMessage(error));
    }
  };
}
