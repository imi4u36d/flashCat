// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { api, errorMessage } from "../lib/api";
import { cx } from "../lib/format";
import { useApp } from "../store";
import type { EngineView, PageId } from "../lib/types";
import { applyAccent } from "../lib/accent";
import { Icon } from "./Icon";
import { AppMark, Button, Spinner } from "./ui";

export function Topbar() {
  // 只订阅真正参与顶栏状态的对象；日志和下载进度不再带动顶栏重渲染。
  const engines = useApp((state) => state.snapshot?.engines) ?? [];
  const page = useApp((state) => state.page);
  const setPage = useApp((state) => state.setPage);
  const toast = useApp((state) => state.toast);
  const selectedEngine = useApp((state) => state.selectedEngine);
  const selectedModel = useApp((state) => state.selectedModel);
  const switchingModel = useApp((state) => state.switchingModel);
  const liveDecodeTps = useApp((state) => state.liveDecodeTps);
  const openSettingsSection = useApp((state) => state.openSettingsSection);
  const fullscreenMode = useApp((state) => state.fullscreenMode);
  const fullscreen = fullscreenMode !== "none";

  const running = engines.find((engine) => engine.runtime.state === "ready");
  const starting = engines.find(
    (engine) =>
      engine.runtime.state === "starting" || engine.runtime.state === "loading",
  );

  // 顶栏读数优先用引擎按累计生成量差分出来的窗口速率；只有引擎真正按时间窗口
  // 测量过（liveDecodeMeasured）才采信，否则仍用网关的文本估算。Splash 的
  // `current_decode_batch` 是单步 batch 速率，投机解码一步出 1–16 个 token，
  // 读数会在几十和七百之间跳，已在后端换算成窗口速率；MTPLX 的 latest 则是
  // 上一请求的终值，不能当此刻的速度。
  const throughput = running?.runtime.throughput ?? null;
  const engineLive =
    throughput?.liveDecodeMeasured &&
    throughput.liveDecodeTps !== null &&
    throughput.liveDecodeTps > 0.05
      ? throughput.liveDecodeTps
      : null;
  const readoutTps = engineLive ?? liveDecodeTps;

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

  // 引擎属于设置页的「引擎」分区；没有可操作的引擎时直接把用户送到那里。
  const openEngines = () => openSettingsSection("engines");

  const togglePower = async () => {
    if (!powerTarget) {
      openEngines();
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
    <>
      <header
        data-tauri-drag-region={fullscreen ? undefined : true}
        className={cx(
          "flex h-[52px] shrink-0 items-center gap-3 border-b border-line bg-canvas pr-4",
          // 非全屏时给红绿灯留出左上角；页名由各页自己画，顶栏不再重复。
          fullscreen ? "pl-6" : "pl-[84px]",
        )}
      >
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <RateReadout tps={readoutTps} show={Boolean(running ?? starting)} />

          <StatusGlyph
            phase={statusPhase}
            running={running}
            starting={starting}
            target={powerTarget}
            switching={switchingModel}
            onToggle={() => void togglePower()}
            onOpenEngines={openEngines}
          />

          <PageSwitch page={page} onChange={setPage} />

          <button
            type="button"
            title="设置  ⌘,"
            aria-label="设置"
            onClick={() => setPage("settings")}
            className={cx(
              "flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[8px] transition-colors duration-150 tactile",
              page === "settings"
                ? "bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] text-accent"
                : "text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_5%,transparent)] hover:text-ink",
            )}
          >
            <Icon name="settings" size={15} />
          </button>
        </div>
      </header>
      <ImmersiveTrafficLights />
    </>
  );
}

/// 突破刘海全屏会去掉标题栏与原生红绿灯。鼠标移到屏幕顶部时，在左上角浮出
/// 一枚玻璃胶囊，里面是仿原生的红黄绿三枚按钮：关闭（收进托盘）、最小化、
/// 退出全屏。胶囊只在指针靠近顶部或停留在按钮上时出现，不占内容空间。
function ImmersiveTrafficLights() {
  const immersive = useApp((state) => state.fullscreenMode === "immersive");
  const [visible, setVisible] = useState(false);
  const hideTimer = useRef<number | null>(null);
  const overLights = useRef(false);
  const shown = useRef(false);

  const cancelHide = useCallback(() => {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);
  const hideNow = useCallback(() => {
    cancelHide();
    overLights.current = false;
    shown.current = false;
    setVisible(false);
  }, [cancelHide]);
  const reveal = useCallback(() => {
    cancelHide();
    if (!shown.current) {
      shown.current = true;
      setVisible(true);
    }
  }, [cancelHide]);
  const hideSoon = useCallback(() => {
    if (!shown.current || hideTimer.current !== null || overLights.current) return;
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = null;
      if (!overLights.current) {
        shown.current = false;
        setVisible(false);
      }
    }, 420);
  }, []);

  useEffect(() => {
    if (!immersive) {
      hideNow();
      return;
    }
    const onMove = (event: PointerEvent) => {
      if (event.clientY <= 16) reveal();
      else if (event.clientY > 64) hideSoon();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("blur", hideNow);
    document.addEventListener("pointerleave", hideNow);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("blur", hideNow);
      document.removeEventListener("pointerleave", hideNow);
      cancelHide();
    };
  }, [immersive, reveal, hideSoon, hideNow, cancelHide]);

  if (!immersive) return null;

  const appWindow = getCurrentWindow();
  const minimize = async () => {
    // 沉浸模式隐藏了 Dock 与菜单栏；先退出全屏再最小化，用户还能从 Dock 找回。
    await api.exitFullscreen().catch(() => undefined);
    await appWindow.minimize().catch(() => undefined);
  };

  return (
    <div
      role="group"
      aria-label="窗口控制"
      aria-hidden={!visible}
      onPointerEnter={() => {
        overLights.current = true;
        cancelHide();
      }}
      onPointerLeave={() => {
        overLights.current = false;
        hideSoon();
      }}
      className={cx(
        "glass-panel group/lights fixed left-3 top-2 z-[95] flex select-none items-center gap-2 rounded-full px-2.5 py-[7px] transition-[opacity,transform] duration-200 ease-[var(--ease-spring)]",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
      style={{
        // 收起时整枚滑回屏幕上方，出现时从顶部滑下来。
        transform: visible ? "translateY(0)" : "translateY(calc(-100% - 8px))",
      }}
    >
      <TrafficLight
        color="#ff5f57"
        label="关闭窗口 ⌘W"
        tabIndex={visible ? 0 : -1}
        onClick={() => void appWindow.close()}
      >
        <svg viewBox="0 0 8 8" width="6.5" height="6.5" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden="true">
          <path d="M1.7 1.7 6.3 6.3M6.3 1.7 1.7 6.3" />
        </svg>
      </TrafficLight>
      <TrafficLight
        color="#febc2e"
        label="最小化（先退出全屏）"
        tabIndex={visible ? 0 : -1}
        onClick={() => void minimize()}
      >
        <svg viewBox="0 0 8 8" width="6.5" height="6.5" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden="true">
          <path d="M1.7 4h4.6" />
        </svg>
      </TrafficLight>
      <TrafficLight
        color="#28c840"
        label="退出突破刘海全屏 ⌃⌘F"
        tabIndex={visible ? 0 : -1}
        onClick={() => void api.exitFullscreen()}
      >
        {/* 全屏状态下系统绿色的图标是两枚向内指的三角。 */}
        <svg viewBox="0 0 8 8" width="6.5" height="6.5" fill="currentColor" aria-hidden="true">
          <path d="M1.1 1.1h3.1L1.1 4.2Z" />
          <path d="M6.9 6.9H3.8l3.1-3.1Z" />
        </svg>
      </TrafficLight>
    </div>
  );
}

function TrafficLight({
  color,
  label,
  tabIndex,
  onClick,
  children,
}: {
  color: string;
  label: string;
  tabIndex: number;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      tabIndex={tabIndex}
      onClick={onClick}
      className="flex h-3 w-3 shrink-0 items-center justify-center rounded-full transition-[filter] duration-100 hover:brightness-105"
      style={{
        background: color,
        boxShadow: "inset 0 0 0 0.5px rgba(0, 0, 0, 0.12)",
      }}
    >
      <span className="flex h-full w-full items-center justify-center text-black/55 opacity-0 transition-opacity duration-100 group-hover/lights:opacity-100">
        {children}
      </span>
    </button>
  );
}

/// 顶栏右侧的页面切换：只有概览与对话两页。设置不参与切换——它的按钮在这组
/// 切换的右边，始终是最靠右的一枚。
function PageSwitch({
  page,
  onChange,
}: {
  page: PageId;
  onChange: (page: PageId) => void;
}) {
  const options: Array<{ id: PageId; label: string }> = [
    { id: "overview", label: "概览" },
    { id: "chat", label: "对话" },
  ];
  return (
    <div
      role="tablist"
      aria-label="页面切换"
      className="ml-1 flex h-[28px] shrink-0 items-center rounded-full bg-well p-[2px]"
    >
      {options.map((option) => {
        const active = page === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.id)}
            className={cx(
              "flex h-[24px] items-center rounded-full px-2.5 text-[11.5px] font-medium transition-colors duration-150",
              active ? "bg-surface text-ink shadow-xs" : "text-ink3 hover:text-ink2",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/// 顶栏的实时解码速度。不是一枚按钮：没有底色、没有描边，只有一枚等宽数字，
/// 读起来像状态读数而不是可点的控件。数字前的闪电图标已去掉：`tok/s` 单位
/// 已经说明读数是什么，只剩图标在空闲读数 0.0 旁边额外占位。
///
/// `show` 跟着引擎运行状态走，不是跟着有没有在出 token 走：引擎起来了读数就
/// 常驻，空闲时显示 0.0。之前它是「有流量才出现、停发就整块塌成 0px」，于
/// 是引擎开着但没人说话时，页名会跟着读数一下一下地横跳。
///
/// 槽宽固定，不跟着位数走：`9.8` 和 `128.4` 之前差 15px，右侧的引擎状态符号
/// 就跟着左右挪。数字位固定 5 字符宽（`999.9`）并右对齐，所以读数变化时只
/// 有数字自己在动。
function RateReadout({ tps, show }: { tps: number | null; show: boolean }) {
  // 12.5px 等宽数字每字符约 7.75px，5 字符约 39px；`tok/s` 约 26px。
  const text = (tps ?? 0).toFixed(1);
  const width = 39 + 6 + 26 + 2;
  return (
    <div
      className={cx(
        "h-[28px] shrink-0 transition-[width,opacity] duration-[300ms] ease-[var(--ease-spring)]",
        !show && "pointer-events-none opacity-0",
      )}
      style={{ width: show ? width : 0 }}
      aria-hidden={!show}
    >
      <div
        className="flex h-[28px] items-center gap-1.5 overflow-hidden whitespace-nowrap"
        title="实时解码速度"
      >
        {/* 入场只播一次，不跟着每个数值走：读数每秒都在变，key 绑数值会让
            它每次变化都从 opacity 0 淡入一遍，整块看起来一直在闪。 */}
        <span
          className={cx(
            "num w-[39px] shrink-0 text-right text-[12.5px] font-semibold tabular-nums",
            tps ? "animate-rate-in text-ink" : "text-ink3",
          )}
        >
          {text}
        </span>
        <span className="text-[10.5px] text-ink3">tok/s</span>
      </div>
    </div>
  );
}

/// 顶栏的引擎开关：图标直接就是动作——运行中是停止，停止时是启动，异常是
/// 重启，启动中显示转圈。悬浮时按钮向左延展出当前引擎名，不再弹浮层：是哪台
/// 引擎、能不能点，已经由名字和图标说清楚了，多一层卡片只会挡视线。
function StatusGlyph({
  phase,
  running,
  starting,
  target,
  switching,
  onToggle,
  onOpenEngines,
}: {
  phase: "running" | "starting" | "failed" | "stopped" | "none";
  running: EngineView | undefined;
  starting: EngineView | undefined;
  target: EngineView | null;
  switching: { engineId: string; model: string } | null;
  onToggle: () => void;
  onOpenEngines: () => void;
}) {
  // 截图工具不会真的把指针停在元素上，悬浮态只能由验证页固定住再看。
  const forced = (window as unknown as { __forceStatusHover?: boolean })
    .__forceStatusHover === true;
  const [hover, setHover] = useState(forced);

  const engine = running ?? starting ?? target;
  const name = engine?.name ?? "还没有安装引擎";
  const stateText =
    phase === "running"
      ? "运行中"
      : phase === "starting"
        ? starting?.runtime.phase ?? (switching ? "切换中" : "启动中")
        : phase === "failed"
          ? "异常"
          : phase === "stopped"
            ? "未运行"
            : "未安装";
  const actionText =
    phase === "running" || phase === "starting"
      ? "停止"
      : phase === "failed"
        ? "重启"
        : phase === "stopped"
          ? "启动"
          : "去安装";
  const actionIcon: "stop" | "refresh" | "play" =
    phase === "running" || phase === "starting"
      ? "stop"
      : phase === "failed"
        ? "refresh"
        : "play";
  const tone =
    phase === "starting"
      ? "text-warn"
      : phase === "failed"
        ? "text-bad"
        : "text-ink2";

  const act = () => {
    if (phase === "none") onOpenEngines();
    else onToggle();
  };

  return (
    <button
      type="button"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      onClick={act}
      aria-label={`${name}${stateText}，点击${actionText}`}
      title={`${name} · ${stateText}，点击${actionText}`}
      className={cx(
        "flex h-[28px] shrink-0 items-center rounded-[8px] transition-colors duration-150 ease-[var(--ease-spring)] outline-none focus-visible:ring-2 focus-visible:ring-accent/25",
        hover && "bg-[color-mix(in_oklab,var(--ink)_6%,transparent)]",
        tone,
      )}
    >
      {/* 名字在图标左边展开，按钮因此向左生长，图标本身位置不变。 */}
      <span
        className={cx(
          "flex items-center overflow-hidden whitespace-nowrap text-[11.5px] font-medium transition-[max-width,opacity,padding] duration-300 ease-[var(--ease-spring)]",
          hover
            ? "max-w-[180px] pl-2.5 pr-1 opacity-100"
            : "max-w-0 px-0 opacity-0",
        )}
      >
        {name}
      </span>
      <span className="grid h-[28px] w-[28px] shrink-0 place-items-center">
        {phase === "starting" ? (
          <Spinner size={12} />
        ) : (
          <Icon name={actionIcon} size={11.5} strokeWidth={1.9} />
        )}
      </span>
    </button>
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
