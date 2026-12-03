// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { api, errorMessage } from "../lib/api";
import { cx, relativeTime, shortModel } from "../lib/format";
import {
  SIDEBAR_FILTERS,
  buildSidebarSnapshot,
  findActiveSidebarPlugin,
  formatProjectTime,
  type SidebarFilter,
  type SidebarProject,
} from "../lib/sidebarOrganizer";
import type { ChatThread, PageId } from "../lib/types";
import { threadHasContent, useApp } from "../store";
import { Icon, type IconName } from "./Icon";
import {
  Button,
  Collapsible,
  IconButton,
  Input,
  MenuDivider,
  MenuItem,
  MenuLabel,
  Modal,
  Popover,
  SearchInput,
} from "./ui";

const PREVIEW_LIMIT = 4;

const primaryNavItems: Array<{
  id: PageId;
  label: string;
  icon: IconName;
  shortcut: string;
}> = [
  { id: "chat", label: "对话", icon: "chat", shortcut: "⌘1" },
  { id: "gallery", label: "画廊", icon: "image", shortcut: "⌘2" },
];

const dockNavItems: Array<{
  id: PageId;
  label: string;
  icon: IconName;
  shortcut: string;
}> = [
  { id: "overview", label: "概览", icon: "overview", shortcut: "⌘3" },
  { id: "models", label: "模型", icon: "models", shortcut: "⌘4" },
  { id: "engines", label: "引擎", icon: "engines", shortcut: "⌘5" },
  { id: "logs", label: "日志", icon: "logs", shortcut: "⌘6" },
];

type FloatingMenu =
  | { kind: "thread"; threadId: string; left: number; top: number }
  | { kind: "project"; projectId: string; left: number; top: number };

export function Sidebar() {
  // 分开订阅：日志逐行、下载进度、用量刷新都不再重渲染整个侧栏。
  const chat = useApp((state) => state.snapshot?.chat);
  const workspaces = useApp((state) => state.snapshot?.workspaces) ?? [];
  const plugins = useApp((state) => state.snapshot?.plugins) ?? [];
  const page = useApp((state) => state.page);
  const setPage = useApp((state) => state.setPage);
  const collapsed = useApp((state) => state.sidebarCollapsed);
  const fullscreen = useApp((state) => state.fullscreenMode !== "none");
  const activeWorkspaceId = useApp((state) => state.activeWorkspaceId);
  const setActiveWorkspaceId = useApp((state) => state.setActiveWorkspaceId);
  const applyChat = useApp((state) => state.applyChat);
  const startNewChat = useApp((state) => state.startNewChat);
  const setCommandPaletteOpen = useApp((state) => state.setCommandPaletteOpen);
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);

  // 只订阅原始值，避免流式分片或下载字节变化触发整栏重渲染。
  const streamingKey = useApp((state) =>
    Object.values(state.streaming)
      .map((stream) => stream.threadId)
      .sort()
      .join("\0"),
  );
  const streamingThreadIds = useMemo(
    () => new Set(streamingKey ? streamingKey.split("\0") : []),
    [streamingKey],
  );
  const engineBadgeKey = useApp((state) => {
    const engines = state.snapshot?.engines ?? [];
    const ready = engines.find((engine) => engine.runtime.state === "ready");
    if (ready) {
      return `ready\0${ready.name}\0${ready.runtime.model ?? ""}`;
    }
    const starting = engines.find(
      (engine) =>
        engine.runtime.state === "starting" || engine.runtime.state === "loading",
    );
    if (starting) {
      return `starting\0${starting.name}\0${starting.runtime.model ?? ""}`;
    }
    const failed = engines.find(
      (engine) =>
        engine.runtime.state === "failed" || engine.runtime.state === "unreachable",
    );
    if (failed) {
      return `failed\0${failed.name}\0`;
    }
    return "stopped\0\0";
  });
  const [enginePhase, engineName, engineModel] = engineBadgeKey.split("\0");
  const hasActiveDownload = useApp((state) =>
    Boolean(
      state.snapshot?.downloads.some(
        (task) => task.state === "downloading" || task.state === "pending",
      ),
    ),
  );

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>("all");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(() => new Set());
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => new Set());
  const [menu, setMenu] = useState<FloatingMenu | null>(null);
  const [renameTarget, setRenameTarget] = useState<ChatThread | null>(null);
  const [renameText, setRenameText] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ChatThread | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const primaryRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [primaryIndicator, setPrimaryIndicator] = useState<{
    left: number;
    width: number;
    visible: boolean;
    ready: boolean;
  }>({ left: 0, width: 0, visible: false, ready: false });
  const dockRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [dockIndicator, setDockIndicator] = useState<{
    left: number;
    width: number;
    visible: boolean;
    ready: boolean;
  }>({ left: 0, width: 0, visible: false, ready: false });

  useLayoutEffect(() => {
    const isPrimaryPage = primaryNavItems.some((item) => item.id === page);
    const activeEl = isPrimaryPage ? primaryRefs.current[page] : null;
    if (!activeEl) {
      setPrimaryIndicator((prev) =>
        prev.visible || prev.ready ? { ...prev, visible: false, ready: false } : prev,
      );
      return;
    }
    setPrimaryIndicator((prev) => ({
      left: activeEl.offsetLeft,
      width: activeEl.offsetWidth,
      visible: true,
      ready: prev.ready || prev.visible,
    }));
  }, [page]);

  useLayoutEffect(() => {
    const isDockPage = dockNavItems.some((item) => item.id === page);
    const activeEl = isDockPage ? dockRefs.current[page] : null;
    if (!activeEl) {
      setDockIndicator((prev) =>
        prev.visible || prev.ready ? { ...prev, visible: false, ready: false } : prev,
      );
      return;
    }
    setDockIndicator((prev) => ({
      left: activeEl.offsetLeft,
      width: activeEl.offsetWidth,
      visible: true,
      ready: prev.ready || prev.visible,
    }));
  }, [page]);

  const threads = useMemo(
    () => (chat?.threads ?? []).filter(threadHasContent),
    [chat?.threads],
  );
  const activeThreadId = chat?.activeThreadId ?? null;
  const activeSidebarPlugin = useMemo(
    () => findActiveSidebarPlugin(plugins),
    [plugins],
  );
  const pluginEnabled = Boolean(activeSidebarPlugin);
  const activeFilterLabel = useMemo(
    () => SIDEBAR_FILTERS.find((item) => item.id === sidebarFilter)?.title ?? "",
    [sidebarFilter],
  );

  useEffect(() => {
    if (!pluginEnabled) {
      setSidebarFilter("all");
      setFilterMenuOpen(false);
      setMenu(null);
    }
  }, [pluginEnabled]);

  useEffect(() => {
    if (sidebarFilter === "current" && activeWorkspaceId === null) {
      setSidebarFilter("all");
    }
  }, [sidebarFilter, activeWorkspaceId]);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (filterMenuOpen && filterRef.current && !filterRef.current.contains(target)) {
        setFilterMenuOpen(false);
      }
      if (menu && !target?.closest("[data-sidebar-floating-menu]") && !target?.closest("[data-menu-trigger]")) {
        setMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFilterMenuOpen(false);
        setMenu(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [filterMenuOpen, menu]);

  const pluginSnapshot = useMemo(() => {
    if (!activeSidebarPlugin) return null;
    return buildSidebarSnapshot({
      threads,
      workspaces,
      search: query,
      filter: sidebarFilter,
      currentWorkspaceId: activeWorkspaceId,
      presentation: activeSidebarPlugin.sidebar,
    });
  }, [activeSidebarPlugin, threads, workspaces, query, sidebarFilter, activeWorkspaceId]);

  // Auto-reveal the project and "显示更多" slice containing the active thread.
  useEffect(() => {
    if (!pluginSnapshot || !activeThreadId) return;
    const owner = pluginSnapshot.projects.find((project) =>
      project.tasks.some((task) => task.id === activeThreadId),
    );
    if (!owner) return;
    const index = owner.tasks.findIndex((task) => task.id === activeThreadId);
    if (collapsedProjects.has(owner.id)) {
      setCollapsedProjects((prev) => {
        const next = new Set(prev);
        next.delete(owner.id);
        return next;
      });
    }
    if (index >= PREVIEW_LIMIT && !expandedProjects.has(owner.id)) {
      setExpandedProjects((prev) => {
        const next = new Set(prev);
        next.add(owner.id);
        return next;
      });
    }
  }, [activeThreadId, pluginSnapshot]);

  const classicFiltered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return threads;
    return threads.filter((thread) => thread.title.toLowerCase().includes(needle));
  }, [threads, query]);

  const classicGroups = useMemo(() => groupThreads(classicFiltered), [classicFiltered]);

  const newChat = async (workspaceId: string | null) => {
    try {
      setActiveWorkspaceId(workspaceId);
      const chat = await api.newChat(workspaceId);
      applyChat(chat);
      setPage("chat");
      setMenu(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const openThread = async (thread: ChatThread) => {
    try {
      await useApp.getState().selectPageForThread(thread.id);
      setMenu(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const addWorkspace = async () => {
    try {
      const previousPaths = new Set(workspaces.map((ws) => ws.path));
      const result = await api.chooseWorkspace();
      if (!result) return;
      await refresh();
      const added =
        result.find((ws) => !previousPaths.has(ws.path)) ??
        result[result.length - 1] ??
        null;
      if (added) {
        setActiveWorkspaceId(added.path);
        const chat = await api.newChat(added.path);
        applyChat(chat);
        setPage("chat");
        toast("success", "已打开工作目录");
      }
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const toggleProjectPin = async (project: SidebarProject) => {
    if (!project.path) return;
    try {
      await api.pinWorkspace(project.path, !project.isPinned);
      await refresh();
      setMenu(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const removeWorkspace = async (project: SidebarProject) => {
    if (!project.path) return;
    try {
      await api.removeWorkspace(project.path);
      if (activeWorkspaceId === project.id) {
        setActiveWorkspaceId(null);
      }
      await refresh();
      setMenu(null);
      toast("info", "已从侧栏移除；任务保留在普通对话里，重新打开目录即可恢复。");
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const pinThread = async (thread: ChatThread) => {
    try {
      applyChat(await api.pinChat(thread.id, !thread.pinnedAt));
      setMenu(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const moveThread = async (thread: ChatThread, workspaceId: string | null) => {
    try {
      applyChat(await api.moveChat(thread.id, workspaceId));
      setMenu(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const renameThread = async () => {
    if (!renameTarget) return;
    try {
      applyChat(
        await api.renameChat(
          renameTarget.id,
          renameText.trim() || renameTarget.title,
        ),
      );
      setRenameTarget(null);
      setMenu(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const deleteThread = async () => {
    if (!deleteTarget) return;
    try {
      applyChat(await api.deleteChat(deleteTarget.id));
      setDeleteTarget(null);
      setMenu(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const openThreadMenu = (
    event: ReactMouseEvent<HTMLElement>,
    threadId: string,
    fromContextMenu = false,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const anchor = fromContextMenu
      ? { left: event.clientX, top: event.clientY + 4 }
      : rectBelow(event.currentTarget.getBoundingClientRect());
    setMenu((prev) =>
      !fromContextMenu && prev?.kind === "thread" && prev.threadId === threadId
        ? null
        : { kind: "thread", threadId, ...anchor },
    );
  };

  const openProjectMenu = (
    event: ReactMouseEvent<HTMLElement>,
    projectId: string,
    fromContextMenu = false,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const anchor = fromContextMenu
      ? { left: event.clientX, top: event.clientY + 4 }
      : rectBelow(event.currentTarget.getBoundingClientRect());
    setMenu((prev) =>
      !fromContextMenu && prev?.kind === "project" && prev.projectId === projectId
        ? null
        : { kind: "project", projectId, ...anchor },
    );
  };

  const menuThread =
    menu?.kind === "thread"
      ? threads.find((thread) => thread.id === menu.threadId) ?? null
      : null;
  const menuProject =
    menu?.kind === "project" && pluginSnapshot
      ? pluginSnapshot.projects.find((project) => project.id === menu.projectId) ?? null
      : null;

  const engineTooltip =
    enginePhase !== "stopped" && engineName
      ? `${engineName}${engineModel ? ` · ${shortModel(engineModel)}` : ""}`
      : "查看本地引擎";

  return (
    <aside
      className={cx(
        "relative h-full shrink-0 overflow-hidden bg-sidebar transition-[width] duration-[260ms] ease-[var(--ease-spring)]",
        collapsed ? "w-0" : "w-[240px]",
      )}
    >
      <div
        className={cx(
          "flex h-full w-[240px] flex-col transition-opacity duration-200",
          collapsed ? "pointer-events-none opacity-0" : "opacity-100",
        )}
        aria-hidden={collapsed || undefined}
        inert={collapsed}
      >
        <div
          data-tauri-drag-region={fullscreen ? undefined : true}
          className="h-[52px] shrink-0"
        />

          <div className="flex shrink-0 items-center gap-1.5 px-2.5 pb-2 pt-0.5">
            <button
              type="button"
              onClick={() => void startNewChat()}
              title="新对话  ⌘N"
              className="group flex h-[34px] flex-1 items-center gap-2 rounded-[10px] border border-line-strong/75 bg-raised px-2 text-[12.5px] font-semibold text-ink shadow-[var(--shadow-control)] transition-[background-color,border-color,color,box-shadow,transform] duration-150 hover:border-accent-line hover:text-accent hover:shadow-[var(--shadow-card)] tactile"
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] bg-accent-fill text-on-accent shadow-[0_1px_4px_var(--accent-glow)]">
                <Icon name="compose" size={11.5} />
              </span>
              <span className="truncate">新对话</span>
              <kbd className="ml-auto font-mono text-[10px] font-normal text-ink3 transition-colors group-hover:text-accent">
                ⌘N
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              title="命令面板  ⌘K"
              aria-label="命令面板"
              className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] border border-line-strong/75 bg-[var(--btn-secondary-grad)] text-ink2 shadow-[var(--shadow-control)] transition-[border-color,color,box-shadow,transform] duration-150 hover:border-line-strong hover:text-ink tactile"
            >
              <Icon name="search" size={14} />
            </button>
          </div>

          <nav className="flex shrink-0 flex-col gap-1.5 px-2.5">
            <div className="tactile-trough relative grid grid-cols-2 gap-0.5 rounded-[11px] p-[3px]">
              <span
                aria-hidden="true"
                className={cx(
                  "tactile-keycap pointer-events-none absolute bottom-[3px] top-[3px] left-0 rounded-[8px]",
                  primaryIndicator.ready &&
                    "transition-[transform,width,opacity] duration-[260ms] ease-[var(--ease-spring)]",
                  primaryIndicator.visible ? "opacity-100" : "opacity-0",
                )}
                style={{
                  width: primaryIndicator.width,
                  transform: `translateX(${primaryIndicator.left}px)`,
                }}
              />
              {primaryNavItems.map((item) => {
                const active = page === item.id;
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      primaryRefs.current[item.id] = el;
                    }}
                    type="button"
                    title={`${item.label}  ${item.shortcut}`}
                    onClick={() => setPage(item.id)}
                    className={cx(
                      "relative z-10 flex h-[30px] items-center justify-center gap-1.5 rounded-[8px] px-2 text-[12.5px] transition-colors duration-150 tactile",
                      active
                        ? "font-semibold text-ink"
                        : "font-normal text-ink2 hover:text-ink",
                    )}
                  >
                    <Icon
                      name={item.icon}
                      size={14}
                      className={cx("shrink-0 transition-colors duration-150", active ? "text-accent" : "text-ink2")}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="sidebar-dock-tray relative grid grid-cols-4 gap-0.5 rounded-[11px] p-[3px]">
              <span
                aria-hidden="true"
                className={cx(
                  "tactile-keycap pointer-events-none absolute bottom-[3px] top-[3px] left-0 rounded-[8px]",
                  dockIndicator.ready &&
                    "transition-[transform,width,opacity] duration-[260ms] ease-[var(--ease-spring)]",
                  dockIndicator.visible ? "opacity-100" : "opacity-0",
                )}
                style={{
                  width: dockIndicator.width,
                  transform: `translateX(${dockIndicator.left}px)`,
                }}
              />
              {dockNavItems.map((item) => {
                const active = page === item.id;
                const engineDotClass =
                  item.id === "engines" && enginePhase !== "stopped"
                    ? enginePhase === "ready"
                      ? "bg-good"
                      : enginePhase === "starting"
                        ? "bg-warn breathing-dot"
                        : "bg-bad"
                    : null;
                const downloadDot = item.id === "models" && hasActiveDownload;
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      dockRefs.current[item.id] = el;
                    }}
                    type="button"
                    title={`${item.label}  ${item.shortcut}`}
                    onClick={() => setPage(item.id)}
                    className={cx(
                      "relative z-10 flex h-[40px] flex-col items-center justify-center gap-[3px] rounded-[8px] transition-colors duration-150 tactile",
                      active
                        ? "font-semibold text-ink"
                        : "font-normal text-ink2 hover:text-ink",
                    )}
                  >
                    <span className="relative inline-flex items-center justify-center">
                      <Icon
                        name={item.icon}
                        size={14.5}
                        className={cx(
                          "transition-colors duration-150",
                          active ? "text-accent" : "text-current",
                        )}
                      />
                      {engineDotClass ? (
                        <span
                          className={cx(
                            "absolute -right-1.5 -top-0.5 h-[5px] w-[5px] rounded-full ring-[1.5px] ring-sidebar",
                            engineDotClass,
                          )}
                        />
                      ) : downloadDot ? (
                        <span className="breathing-dot absolute -right-1.5 -top-0.5 h-[5px] w-[5px] rounded-full bg-accent ring-[1.5px] ring-sidebar" />
                      ) : null}
                    </span>
                    <span className="text-[10.5px] leading-none">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>

          <div className="mx-3 mt-2.5 mb-1 h-px shrink-0 bg-gradient-to-r from-transparent via-line-strong/65 to-transparent" />

          <div className="flex min-h-0 flex-1 flex-col">
            {pluginSnapshot ? (
              <>
                <div className="flex h-[30px] shrink-0 items-center justify-between pl-3 pr-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[11px] font-semibold tracking-[0.02em] text-ink3">
                      {pluginSnapshot.title}
                    </span>
                    <span className="num rounded-[5px] bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] px-1.5 py-px text-[10px] text-ink3">
                      {pluginSnapshot.totalTasks}
                    </span>
                    {sidebarFilter !== "all" && activeFilterLabel ? (
                      <button
                        type="button"
                        onClick={() => setSidebarFilter("all")}
                        title="清除筛选"
                        className="inline-flex h-[18px] items-center gap-0.5 rounded-full border border-accent-line/60 bg-accent-soft px-1.5 text-[10px] font-medium text-accent transition-opacity hover:opacity-85"
                      >
                        <span>{activeFilterLabel}</span>
                        <Icon name="close" size={9} />
                      </button>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconButton
                      size="iconXs"
                      icon="plus"
                      label="打开工作目录…"
                      onClick={() => void addWorkspace()}
                    />
                    <IconButton
                      size="iconXs"
                      icon={searchOpen ? "close" : "search"}
                      label="搜索任务"
                      onClick={() => {
                        setSearchOpen((value) => !value);
                        if (searchOpen) setQuery("");
                      }}
                    />
                    <div className="relative" ref={filterRef}>
                      <IconButton
                        size="iconXs"
                        icon="filter"
                        label="筛选任务"
                        className={cx(
                          sidebarFilter !== "all" &&
                            "bg-accent-soft text-accent",
                        )}
                        onClick={() => setFilterMenuOpen((value) => !value)}
                      />
                      <Popover
                        open={filterMenuOpen}
                        className="absolute right-0 top-[30px] z-30 w-[156px]"
                      >
                        {SIDEBAR_FILTERS.map((item) => {
                          const disabled =
                            item.id === "current" && activeWorkspaceId === null;
                          const active = sidebarFilter === item.id;
                          return (
                            <MenuItem
                              key={item.id}
                              label={item.title}
                              active={active}
                              disabled={disabled}
                              onClick={() => {
                                setSidebarFilter(item.id);
                                setFilterMenuOpen(false);
                              }}
                            />
                          );
                        })}
                      </Popover>
                    </div>
                  </div>
                </div>

                <Collapsible open={searchOpen} className="shrink-0">
                  <div className="px-2.5 pb-1.5 pt-1">
                    <SearchInput
                      ref={searchRef}
                      size="sm"
                      value={query}
                      onChange={setQuery}
                      placeholder="搜索任务或项目"
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          setSearchOpen(false);
                          setQuery("");
                        }
                      }}
                    />
                  </div>
                </Collapsible>

                <div
                  className="sidebar-scroll-mask min-h-0 flex-1 overflow-y-auto px-1.5 pb-3 pt-1"
                  onScroll={() => {
                    if (menu) setMenu(null);
                  }}
                >
                  {pluginSnapshot.projects.length === 0 ? (
                    pluginSnapshot.isFiltered ? (
                      <div className="px-3 py-8 text-center">
                        <div className="text-[12px] text-ink2">没有匹配的任务</div>
                        <button
                          type="button"
                          onClick={() => {
                            setQuery("");
                            setSidebarFilter("all");
                          }}
                          className="mt-2 text-[11.5px] font-medium text-accent hover:underline"
                        >
                          清除搜索与筛选
                        </button>
                      </div>
                    ) : (
                      <div className="px-3 py-8 text-center">
                        <div className="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-[10px] bg-well text-ink3">
                          <Icon name="folder" size={16} />
                        </div>
                        <div className="text-[12.5px] font-medium text-ink2">还没有项目</div>
                        <p className="mt-1 text-[11px] leading-4 text-ink3">
                          打开一个工作目录，它本身就是项目；也可以直接新建普通对话。
                        </p>
                        <div className="mt-3 flex flex-col items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void addWorkspace()}
                            className="text-[11.5px] font-medium text-accent hover:underline"
                          >
                            打开工作目录…
                          </button>
                          <button
                            type="button"
                            onClick={() => void newChat(null)}
                            className="text-[11px] text-ink3 hover:text-ink2"
                          >
                            新建普通对话
                          </button>
                        </div>
                      </div>
                    )
                  ) : (
                    pluginSnapshot.projects.map((project) => {
                      const isCollapsed =
                        !pluginSnapshot.isFiltered && collapsedProjects.has(project.id);
                      const showsAll =
                        pluginSnapshot.isFiltered || expandedProjects.has(project.id);
                      const preview = project.tasks.slice(0, PREVIEW_LIMIT);
                      const extra = project.tasks.slice(PREVIEW_LIMIT);
                      const showsMore = !pluginSnapshot.isFiltered && extra.length > 0;
                      const projectActive = project.isGeneral
                        ? activeWorkspaceId === null
                        : activeWorkspaceId === project.id;

                      return (
                        <div key={project.id} className="mb-0.5">
                          <div
                            className="group relative"
                            onContextMenu={(event) =>
                              openProjectMenu(event, project.id, true)
                            }
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setActiveWorkspaceId(project.isGeneral ? null : project.id);
                                if (!pluginSnapshot.isFiltered && project.tasks.length > 0) {
                                  setCollapsedProjects((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(project.id)) next.delete(project.id);
                                    else next.add(project.id);
                                    return next;
                                  });
                                }
                              }}
                              title={project.path ?? project.name}
                              className={cx(
                                "flex h-[30px] w-full items-center gap-[7px] rounded-[8px] pl-2 pr-11 text-left text-[12.5px] transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--ink)_4.5%,transparent)] tactile",
                                projectActive ? "font-medium text-ink" : "font-normal text-ink2",
                              )}
                            >
                              {!pluginSnapshot.isFiltered && project.tasks.length > 0 ? (
                                <Icon
                                  name="chevronRight"
                                  size={10}
                                  className={cx(
                                    "shrink-0 text-ink3 transition-transform duration-200 ease-[var(--ease-spring)]",
                                    !isCollapsed && "rotate-90",
                                  )}
                                />
                              ) : (
                                <Icon
                                  name={project.isGeneral ? "chat" : "folder"}
                                  size={13}
                                  className={cx(
                                    "shrink-0",
                                    projectActive ? "text-accent" : "text-ink3",
                                  )}
                                />
                              )}
                              <span className="truncate">{project.name}</span>
                              {project.isPinned ? (
                                <Icon name="pin" size={10} className="shrink-0 text-ink3" />
                              ) : null}
                              {project.isGeneral && project.tasks.length > 0 ? (
                                <span className="num rounded-[5px] bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] px-1.5 py-px text-[10px] text-ink3">
                                  {project.tasks.length}
                                </span>
                              ) : null}
                            </button>

                            <div
                              className={cx(
                                "absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 transition-opacity duration-150",
                                menu?.kind === "project" && menu.projectId === project.id
                                  ? "opacity-100"
                                  : "opacity-0 group-hover:opacity-100",
                              )}
                            >
                              <button
                                type="button"
                                aria-label="新建会话"
                                title="新建会话"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setCollapsedProjects((prev) => {
                                    if (!prev.has(project.id)) return prev;
                                    const next = new Set(prev);
                                    next.delete(project.id);
                                    return next;
                                  });
                                  void newChat(project.isGeneral ? null : project.path);
                                }}
                                className="flex h-[20px] w-[20px] items-center justify-center rounded-[5px] text-ink3 hover:bg-well hover:text-ink"
                              >
                                <Icon name="compose" size={11} />
                              </button>
                              {!project.isGeneral ? (
                                <button
                                  type="button"
                                  data-menu-trigger
                                  aria-label="项目操作"
                                  title="更多操作"
                                  onClick={(event) => openProjectMenu(event, project.id)}
                                  className="flex h-[20px] w-[20px] items-center justify-center rounded-[5px] text-ink3 hover:bg-well hover:text-ink"
                                >
                                  <Icon name="more" size={11} />
                                </button>
                              ) : null}
                            </div>
                          </div>

                          <Collapsible open={!isCollapsed}>
                            <div className="ml-[13px] border-l border-line/70 pl-1.5">
                              {preview.map((thread) => (
                                <SidebarThreadRow
                                  key={thread.id}
                                  thread={thread}
                                  active={activeThreadId === thread.id}
                                  streaming={streamingThreadIds.has(thread.id)}
                                  menuOpen={
                                    menu?.kind === "thread" && menu.threadId === thread.id
                                  }
                                  timeText={formatProjectTime(thread.updatedAt)}
                                  showsPin
                                  onOpen={() => void openThread(thread)}
                                  onMenu={(event, ctx) => openThreadMenu(event, thread.id, ctx)}
                                />
                              ))}

                              <Collapsible open={showsAll}>
                                <div>
                                  {extra.map((thread) => (
                                    <SidebarThreadRow
                                      key={thread.id}
                                      thread={thread}
                                      active={activeThreadId === thread.id}
                                      streaming={streamingThreadIds.has(thread.id)}
                                      menuOpen={
                                        menu?.kind === "thread" && menu.threadId === thread.id
                                      }
                                      timeText={formatProjectTime(thread.updatedAt)}
                                      showsPin
                                      onOpen={() => void openThread(thread)}
                                      onMenu={(event, ctx) => openThreadMenu(event, thread.id, ctx)}
                                    />
                                  ))}
                                </div>
                              </Collapsible>

                              {showsMore ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setExpandedProjects((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(project.id)) next.delete(project.id);
                                      else next.add(project.id);
                                      return next;
                                    });
                                  }}
                                  className="flex h-[26px] w-full items-center rounded-[6px] pl-2.5 pr-2 text-left text-[11.5px] font-light text-ink3 hover:text-ink"
                                >
                                  {showsAll ? "收起" : "显示更多"}
                                </button>
                              ) : null}
                            </div>
                          </Collapsible>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="flex h-[30px] shrink-0 items-center justify-between pl-3 pr-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-semibold tracking-[0.02em] text-ink3">
                      最近对话
                    </span>
                    <span className="num rounded-[5px] bg-[color-mix(in_oklab,var(--ink)_5.5%,transparent)] px-1.5 py-px text-[10px] text-ink3">
                      {threads.length}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <IconButton
                      size="iconXs"
                      icon={searchOpen ? "close" : "search"}
                      label="搜索会话"
                      onClick={() => {
                        setSearchOpen((value) => !value);
                        if (searchOpen) setQuery("");
                      }}
                    />
                  </div>
                </div>

                <Collapsible open={searchOpen} className="shrink-0">
                  <div className="px-2.5 pb-1.5 pt-1">
                    <SearchInput
                      ref={searchRef}
                      size="sm"
                      value={query}
                      onChange={setQuery}
                      placeholder="搜索标题"
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          setSearchOpen(false);
                          setQuery("");
                        }
                      }}
                    />
                  </div>
                </Collapsible>

                <div
                  className="sidebar-scroll-mask min-h-0 flex-1 overflow-y-auto px-2 pb-3 pt-1"
                  onScroll={() => {
                    if (menu) setMenu(null);
                  }}
                >
                  {classicGroups.length === 0 ? (
                    <div className="px-2 py-8 text-center text-[11.5px] text-ink3">
                      {query ? "没有匹配的对话" : "还没有对话"}
                    </div>
                  ) : (
                    classicGroups.map((group) => (
                      <div key={group.label} className="mb-2">
                        <div className="flex h-[24px] items-center pl-2.5 text-[11px] font-medium tracking-[0.02em] text-ink3">
                          {group.label}
                        </div>
                        {group.threads.map((thread) => (
                          <SidebarThreadRow
                            key={thread.id}
                            thread={thread}
                            active={activeThreadId === thread.id}
                            streaming={streamingThreadIds.has(thread.id)}
                            menuOpen={
                              menu?.kind === "thread" && menu.threadId === thread.id
                            }
                            timeText={relativeTime(thread.updatedAt)}
                            onOpen={() => void openThread(thread)}
                            onMenu={(event, ctx) => openThreadMenu(event, thread.id, ctx)}
                          />
                        ))}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1 border-t border-line/70 px-2 py-1.5">
            <button
              type="button"
              title={engineTooltip}
              onClick={() =>
                setPage(enginePhase === "ready" ? "overview" : "engines")
              }
              className="flex h-[32px] min-w-0 flex-1 items-center gap-2 rounded-[9px] px-2 text-left transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--ink)_4.5%,transparent)] tactile"
            >
              <span
                className={cx(
                  "h-[6px] w-[6px] shrink-0 rounded-full",
                  enginePhase === "ready"
                    ? "breathing-dot bg-good"
                    : enginePhase === "starting"
                      ? "breathing-dot bg-warn"
                      : enginePhase === "failed"
                        ? "bg-bad"
                        : "bg-ink3/35",
                )}
              />
              <span
                className={cx(
                  "truncate text-[12px] tracking-[-0.01em]",
                  enginePhase !== "stopped" && engineName
                    ? "font-medium text-ink2"
                    : "font-normal text-ink3",
                )}
              >
                {enginePhase !== "stopped" && engineName ? engineName : "引擎未运行"}
              </span>
            </button>

            <div className="tactile-trough flex shrink-0 items-center gap-0.5 rounded-[10px] p-[2.5px]">
              <button
                type="button"
                title="插件与技能"
                aria-label="插件与技能"
                onClick={() => setPage("plugins")}
                className={cx(
                  "flex h-[27px] w-[28px] items-center justify-center rounded-[7px] transition-colors duration-150 tactile",
                  page === "plugins"
                    ? "tactile-keycap text-accent"
                    : "text-ink2 hover:text-ink",
                )}
              >
                <Icon name="plugins" size={14} />
              </button>
              <button
                type="button"
                title="设置  ⌘,"
                aria-label="设置"
                onClick={() => setPage("settings")}
                className={cx(
                  "group flex h-[27px] w-[28px] items-center justify-center rounded-[7px] transition-colors duration-150 tactile",
                  page === "settings"
                    ? "tactile-keycap text-accent"
                    : "text-ink2 hover:text-ink",
                )}
              >
                <Icon
                  name="settings"
                  size={14}
                  className="transition-transform duration-300 ease-[var(--ease-spring)] group-hover:rotate-45"
                />
              </button>
            </div>
          </div>
      </div>

      {menuThread ? (
        <FloatingPortal left={menu!.left} top={menu!.top} width={172}>
          <MenuItem
            icon="pin"
            label={menuThread.pinnedAt ? "取消置顶" : "置顶"}
            onClick={() => void pinThread(menuThread)}
          />
          <MenuItem
            icon="sliders"
            label="重命名"
            onClick={() => {
              setRenameTarget(menuThread);
              setRenameText(menuThread.title);
              setMenu(null);
            }}
          />
          {pluginEnabled && workspaces.length > 0 ? (
            <>
              <MenuDivider />
              <MenuLabel>移动到项目</MenuLabel>
              <MenuItem
                icon="chat"
                label="普通对话"
                active={
                  !menuThread.workspaceId ||
                  !workspaces.some((ws) => ws.path === menuThread.workspaceId)
                }
                onClick={() => void moveThread(menuThread, null)}
              />
              {workspaces.map((workspace) => (
                <MenuItem
                  key={workspace.path}
                  icon="folder"
                  label={workspace.name}
                  active={menuThread.workspaceId === workspace.path}
                  onClick={() => void moveThread(menuThread, workspace.path)}
                />
              ))}
            </>
          ) : null}
          <MenuDivider />
          <MenuItem
            icon="trash"
            label="删除"
            danger
            onClick={() => {
              setDeleteTarget(menuThread);
              setMenu(null);
            }}
          />
        </FloatingPortal>
      ) : null}

      {menuProject ? (
        <FloatingPortal left={menu!.left} top={menu!.top} width={172}>
          <MenuItem
            icon="compose"
            label="新建会话"
            onClick={() => void newChat(menuProject.path)}
          />
          <MenuItem
            icon="pin"
            label={menuProject.isPinned ? "取消置顶" : "置顶"}
            onClick={() => void toggleProjectPin(menuProject)}
          />
          {menuProject.path ? (
            <MenuItem
              icon="folder"
              label="在 Finder 中打开"
              onClick={() => {
                if (menuProject.path) {
                  void api.revealPath(menuProject.path).catch(() => undefined);
                }
                setMenu(null);
              }}
            />
          ) : null}
          <MenuDivider />
          <MenuItem
            icon="trash"
            label="从侧栏移除"
            danger
            onClick={() => void removeWorkspace(menuProject)}
          />
        </FloatingPortal>
      ) : null}

      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="重命名对话"
        width={380}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenameTarget(null)}>
              取消
            </Button>
            <Button variant="primary" onClick={() => void renameThread()}>
              保存
            </Button>
          </>
        }
      >
        <Input
          autoFocus
          value={renameText}
          onChange={(event) => setRenameText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void renameThread();
          }}
        />
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="删除对话"
        width={400}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void deleteThread()}>
              删除
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-5 text-ink2">
          删除后本机历史里不再保留这段对话，且无法恢复。
        </p>
        <p className="mt-2 truncate rounded-lg bg-well px-2.5 py-2 font-mono text-[11px] text-ink2">
          {deleteTarget?.title}
        </p>
      </Modal>
    </aside>
  );
}

function SidebarThreadRow({
  thread,
  active,
  streaming = false,
  menuOpen,
  timeText,
  indented = false,
  showsPin = false,
  onOpen,
  onMenu,
}: {
  thread: ChatThread;
  active: boolean;
  streaming?: boolean;
  menuOpen: boolean;
  timeText: string;
  indented?: boolean;
  showsPin?: boolean;
  onOpen: () => void;
  onMenu: (event: ReactMouseEvent<HTMLElement>, fromContextMenu?: boolean) => void;
}) {
  return (
    <div className="group relative">
      <button
        type="button"
        onClick={onOpen}
        onContextMenu={(event) => onMenu(event, true)}
        title={thread.title || "新对话"}
        className={cx(
          "flex h-[31px] w-full items-center gap-1.5 rounded-[8px] pr-2 text-left text-[12.5px] transition-colors duration-150 tactile",
          indented ? "pl-[28px]" : "pl-2.5",
          active
            ? "tactile-keycap font-semibold text-ink"
            : "border border-transparent font-normal text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink",
        )}
      >
        {active ? (
          <span className="animate-pop-in absolute left-1 top-1/2 h-3.5 w-[3.5px] -translate-y-1/2 rounded-full bg-accent shadow-[0_0_8px_var(--accent-glow)]" />
        ) : null}
        {(showsPin || !indented) && thread.pinnedAt ? (
          <Icon name="pin" size={10} className="shrink-0 text-ink3" />
        ) : null}
        <span className="truncate">{thread.title || "新对话"}</span>
        {streaming ? (
          <span
            className="breathing-dot h-[6px] w-[6px] shrink-0 rounded-full bg-accent shadow-[0_0_6px_var(--accent-glow)]"
            title="生成中"
          />
        ) : null}
        <span
          className={cx(
            "num ml-auto w-[36px] shrink-0 text-right text-[10.5px] text-ink3 transition-opacity duration-150",
            menuOpen ? "opacity-0" : "group-hover:opacity-0",
          )}
        >
          {timeText}
        </span>
      </button>
      <button
        type="button"
        data-menu-trigger
        aria-label="会话操作"
        onClick={(event) => onMenu(event, false)}
        className={cx(
          "absolute right-1.5 top-1/2 -translate-y-1/2 rounded-[6px] p-0.5 text-ink3 transition-opacity duration-150 hover:bg-well hover:text-ink",
          menuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100",
        )}
      >
        <Icon name="more" size={13} />
      </button>
    </div>
  );
}

function FloatingPortal({
  left,
  top,
  width,
  children,
}: {
  left: number;
  top: number;
  width: number;
  children: ReactNode;
}) {
  if (typeof document === "undefined") return null;
  const maxLeft = Math.max(8, window.innerWidth - width - 8);
  const clampedLeft = Math.min(Math.max(8, left), maxLeft);
  const maxTop = Math.max(8, window.innerHeight - 260);
  const clampedTop = Math.min(Math.max(8, top), maxTop);
  return createPortal(
    <div
      data-sidebar-floating-menu
      className="glass-panel animate-popover-in fixed z-[80] max-h-[250px] overflow-y-auto rounded-[12px] p-1"
      style={{ left: clampedLeft, top: clampedTop, width }}
    >
      {children}
    </div>,
    document.body,
  );
}

function rectBelow(rect: DOMRect): { left: number; top: number } {
  return {
    left: rect.left,
    top: rect.bottom + 4,
  };
}

function groupThreads(threads: ChatThread[]) {
  const pinned = threads.filter((thread) => thread.pinnedAt);
  const rest = threads.filter((thread) => !thread.pinnedAt);
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const day = 86400000;
  const buckets: Array<{ label: string; from: number; to: number }> = [
    { label: "今天", from: startOfToday, to: Number.POSITIVE_INFINITY },
    { label: "昨天", from: startOfToday - day, to: startOfToday },
    {
      label: "最近 7 天",
      from: startOfToday - 7 * day,
      to: startOfToday - day,
    },
    {
      label: "最近 30 天",
      from: startOfToday - 30 * day,
      to: startOfToday - 7 * day,
    },
    { label: "更早", from: 0, to: startOfToday - 30 * day },
  ];
  const groups: Array<{ label: string; threads: ChatThread[] }> = [];
  if (pinned.length) groups.push({ label: "置顶", threads: pinned });
  for (const bucket of buckets) {
    const rows = rest.filter((thread) => {
      const time = thread.updatedAt * 1000;
      return time >= bucket.from && time < bucket.to;
    });
    if (rows.length) groups.push({ label: bucket.label, threads: rows });
  }
  return groups;
}
