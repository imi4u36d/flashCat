// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { Icon } from "./Icon";
import { IconButton, Spinner } from "./ui";
import { api, errorMessage } from "../lib/api";
import { cx } from "../lib/format";
import { useApp } from "../store";

const MIN_WIDTH = 340;
const MAX_WIDTH = 760;
const DEFAULT_WIDTH = 480;
const WIDTH_KEY = "flashcat.browser.width";
const SUGGESTIONS = [
  { label: "必应", url: "https://cn.bing.com" },
  { label: "GitHub", url: "https://github.com" },
  { label: "Hacker News", url: "https://news.ycombinator.com" },
];

/// Keep the chat column usable: the dock may grow but never eat the window.
function clampWidth(value: number): number {
  const viewport = typeof window === "undefined" ? 1320 : window.innerWidth;
  const upper = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, viewport - 680));
  return Math.round(Math.min(upper, Math.max(MIN_WIDTH, value)));
}

function storedWidth(): number {
  const raw = Number(localStorage.getItem(WIDTH_KEY));
  return clampWidth(Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_WIDTH);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function prettyAddress(url: string): string {
  if (!url || url === "about:blank") return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && parsed.pathname === "/" && !parsed.search) {
      return parsed.host;
    }
  } catch {
    /* keep the raw text */
  }
  return url;
}

/// The browser lives beside the app instead of in a page: chat on the left,
/// live page on the right. The native webview is a child of the main window
/// and is positioned from this panel's placeholder rect.
export function BrowserDock() {
  const browser = useApp((state) => state.browser);
  const follow = useApp((state) => state.browserFollow);
  const setFollow = useApp((state) => state.setBrowserFollow);
  const setDockOpen = useApp((state) => state.setBrowserDockOpen);
  const trustedHosts = useApp(
    (state) => state.snapshot?.settings.browserTrustedHosts ?? [],
  );
  const updateSettings = useApp((state) => state.updateSettings);
  const pendingApproval = useApp((state) => state.pendingApproval);
  const paletteOpen = useApp((state) => state.commandPaletteOpen);
  const toast = useApp((state) => state.toast);

  const frameRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const epochRef = useRef(0);
  const resizeRef = useRef<{ startX: number; startWidth: number; last: number } | null>(null);
  const [width, setWidth] = useState(storedWidth);
  const [resizing, setResizing] = useState(false);
  const [address, setAddress] = useState("");
  const [editing, setEditing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);

  const host = useMemo(() => hostOf(browser.url), [browser.url]);
  const trusted = useMemo(
    () =>
      Boolean(host) &&
      trustedHosts.some((entry) => {
        const candidate = entry.trim().toLowerCase();
        return (
          candidate.length > 0 &&
          (host === candidate || host.endsWith(`.${candidate}`))
        );
      }),
    [host, trustedHosts],
  );

  useEffect(() => {
    if (editing) return;
    setAddress(prettyAddress(browser.url));
    setFailed(null);
  }, [browser.url, editing]);

  useEffect(() => {
    const onResize = () => setWidth((value) => clampWidth(value));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Publish the dock width so centered UI (toasts) can stay in the chat area.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--browser-dock-width", `${width}px`);
    return () => {
      root.style.removeProperty("--browser-dock-width");
    };
  }, [width]);

  // Native webviews always paint above DOM. Hide while any modal, drawer or
  // popover is open, otherwise the dropdown would be cut off behind the page.
  useEffect(() => {
    const sync = () =>
      setOverlayOpen(
        Boolean(
          document.querySelector(
            '[role="dialog"][aria-modal="true"], [data-native-overlay]',
          ),
        ),
      );
    sync();
    // Chat streaming mutates the DOM continuously; coalesce to ~16 checks a
    // second instead of running a querySelector for every mutation batch.
    let timer = 0;
    const schedule = () => {
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        sync();
      }, 60);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  const syncBounds = useCallback(async () => {
    const node = frameRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    try {
      await api.browserSetBounds({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      });
    } catch {
      /* the window may be going away */
    }
  }, []);

  // The native view floats above the DOM: hide it under modals and while the
  // divider is being dragged, and never let requestAnimationFrame gate the
  // initial placement (WebKit suspends it when the window is occluded).
  const covered =
    Boolean(pendingApproval) || paletteOpen || overlayOpen || resizing;
  useEffect(() => {
    const epoch = ++epochRef.current;
    if (!browser.exists || covered) {
      void api.browserVisible(false).catch(() => undefined);
      return;
    }
    void (async () => {
      if (epoch !== epochRef.current) return;
      await syncBounds();
      if (epoch !== epochRef.current) return;
      void api.browserVisible(true).catch(() => undefined);
    })();
  }, [browser.exists, covered, syncBounds]);

  useEffect(
    () => () => {
      epochRef.current += 1;
      void api.browserVisible(false).catch(() => undefined);
    },
    [],
  );

  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    let frame = 0;
    let last = "";
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const rect = node.getBoundingClientRect();
        const key = `${Math.round(rect.left)}:${Math.round(rect.top)}:${Math.round(rect.width)}:${Math.round(rect.height)}`;
        if (key === last) return;
        last = key;
        void syncBounds();
      });
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(node);
    const immediate = () => {
      last = "";
      void syncBounds();
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("focus", immediate);
    document.addEventListener("visibilitychange", immediate);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("focus", immediate);
      document.removeEventListener("visibilitychange", immediate);
    };
  }, [syncBounds]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.code === "KeyL"
      ) {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const open = async (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    setOpening(true);
    setFailed(null);
    try {
      await api.browserOpen(value);
      setEditing(false);
      inputRef.current?.blur();
    } catch (error) {
      const message = errorMessage(error);
      setFailed(message);
      toast("error", message);
    } finally {
      setOpening(false);
    }
  };

  const act = async (action: "back" | "forward" | "reload" | "stop") => {
    try {
      await api.browserAction(action);
    } catch (error) {
      toast("info", errorMessage(error));
    }
  };

  const toggleTrust = async () => {
    if (!host) return;
    const next = trusted
      ? trustedHosts.filter((entry) => {
          const candidate = entry.trim().toLowerCase();
          return !(host === candidate || host.endsWith(`.${candidate}`));
        })
      : [...trustedHosts, host];
    try {
      await updateSettings({ browserTrustedHosts: next });
      toast(
        "success",
        trusted
          ? `已取消信任 ${host}`
          : `已信任 ${host}，AI 在此站点的点击和输入不再逐次询问`,
      );
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const closeDock = () => {
    // Closing the panel is also "stop watching": otherwise the next AI action
    // would immediately reopen it. The globe button or ⌘8 brings it back.
    setFollow(false);
    setDockOpen(false);
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeRef.current = { startX: event.clientX, startWidth: width, last: width };
    setResizing(true);
  };

  const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeRef.current;
    if (!drag) return;
    const next = clampWidth(drag.startWidth + drag.startX - event.clientX);
    drag.last = next;
    setWidth(next);
  };

  const endResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeRef.current;
    if (!drag) return;
    resizeRef.current = null;
    setResizing(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
    localStorage.setItem(WIDTH_KEY, String(drag.last));
  };

  return (
    <aside
      className={cx(
        "relative flex h-full min-h-0 shrink-0 flex-col border-l border-line bg-canvas",
        resizing && "select-none",
      )}
      style={{ width: `${width}px` }}
      aria-label="浏览器侧栏"
    >
      <div className="flex h-[46px] shrink-0 items-center gap-0.5 border-b border-line pl-2 pr-1.5">
        <IconButton
          icon="chevronLeft"
          size="iconXs"
          label="后退"
          disabled={!browser.canGoBack}
          onClick={() => void act("back")}
        />
        <IconButton
          icon="chevronRight"
          size="iconXs"
          label="前进"
          disabled={!browser.canGoForward}
          onClick={() => void act("forward")}
        />
        {browser.loading ? (
          <button
            type="button"
            title="停止加载"
            aria-label="停止加载"
            onClick={() => void act("stop")}
            className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[7px] text-ink2 transition-colors hover:bg-well hover:text-ink"
          >
            <Spinner size={12} />
          </button>
        ) : (
          <IconButton
            icon="refresh"
            size="iconXs"
            label="刷新"
            disabled={!browser.exists}
            onClick={() => void act("reload")}
          />
        )}

        <form
          className="mx-1 flex min-w-0 flex-1 items-center"
          onSubmit={(event) => {
            event.preventDefault();
            void open(address);
          }}
        >
          <div className="relative flex min-w-0 flex-1 items-center">
            <Icon
              name={host ? "globe" : "search"}
              size={12}
              className="pointer-events-none absolute left-2 text-ink3"
            />
            <input
              ref={inputRef}
              value={address}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="网址或搜索词  ⌘L"
              onFocus={() => {
                setEditing(true);
                if (browser.url && browser.url !== "about:blank") {
                  setAddress(browser.url);
                }
              }}
              onBlur={() => {
                setEditing(false);
                setAddress(prettyAddress(browser.url));
              }}
              onChange={(event) => setAddress(event.target.value)}
              className={cx(
                "h-[28px] w-full rounded-[8px] border border-line-strong/70 bg-well/50 pl-7 pr-2 text-[12px] text-ink outline-none transition-[border-color,box-shadow,background-color]",
                "placeholder:text-ink3 focus:border-accent-fill focus:bg-canvas focus:ring-2 focus:ring-accent/20",
              )}
            />
          </div>
          {opening ? <Spinner size={13} /> : null}
        </form>

        <IconButton
          icon="shield"
          size="iconXs"
          variant={trusted ? "soft" : "ghost"}
          label={
            host
              ? trusted
                ? `已信任 ${host}，点击「取消信任」可恢复逐次确认`
                : `信任 ${host}：AI 在此站点的操作不再逐次确认`
              : "打开网页后可信任站点"
          }
          disabled={!host}
          onClick={() => void toggleTrust()}
        />
        <IconButton
          icon="eye"
          size="iconXs"
          variant={follow ? "soft" : "ghost"}
          label={follow ? "跟随 AI：AI 操作时自动展开侧栏" : "不跟随 AI"}
          onClick={() => setFollow(!follow)}
        />
        <IconButton
          icon="close"
          size="iconXs"
          label="关闭侧栏并停止跟随  ⌘8"
          onClick={closeDock}
        />
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={frameRef} className="absolute inset-y-0 right-0 left-[6px]" />
        {!browser.exists ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-auto px-6 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-[12px] border border-accent-line/60 bg-accent-soft text-accent">
              <Icon name="globe" size={19} />
            </span>
            <div>
              <div className="text-[13.5px] font-semibold tracking-[-0.01em] text-ink">
                浏览器
              </div>
              <p className="mt-1 max-w-[300px] text-[11.5px] leading-5 text-ink3">
                输入网址，或在对话里让 AI 去查。它在这个面板里操作，你能同时看着对话和页面。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {SUGGESTIONS.map((item) => (
                <button
                  key={item.url}
                  type="button"
                  onClick={() => void open(item.url)}
                  className="rounded-full border border-line-strong/70 px-2.5 py-1 text-[11px] text-ink2 transition-colors hover:border-accent-line/70 hover:bg-accent-soft hover:text-accent"
                >
                  {item.label}
                </button>
              ))}
            </div>
            {failed ? (
              <div className="max-w-[300px] rounded-[8px] border border-[color-mix(in_oklab,var(--bad)_24%,transparent)] bg-[color-mix(in_oklab,var(--bad)_8%,transparent)] px-2.5 py-1.5 text-[11px] text-bad">
                {failed}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整浏览器侧栏宽度"
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        className="absolute inset-y-0 left-0 z-20 w-[6px] cursor-col-resize touch-none"
      >
        <span
          className={cx(
            "absolute inset-y-0 left-[2px] w-[2px] rounded-full transition-colors",
            resizing ? "bg-accent" : "bg-transparent hover:bg-line-strong/60",
          )}
        />
      </div>
    </aside>
  );
}
