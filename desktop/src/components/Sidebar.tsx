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
import { cx, relativeTime } from "../lib/format";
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
import { Button, Collapsible, IconButton, Input, Modal, Popover } from "./ui";

const PREVIEW_LIMIT = 4;

const navItems: Array<{ id: PageId; label: string; icon: IconName }> = [
  { id: "chat", label: "对话", icon: "chat" },
  { id: "gallery", label: "画廊", icon: "image" },
  { id: "overview", label: "概览", icon: "overview" },
  { id: "models", label: "模型", icon: "models" },
  { id: "engines", label: "引擎", icon: "engines" },
  { id: "logs", label: "日志", icon: "logs" },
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
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);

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
  const navRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [navIndicator, setNavIndicator] = useState<{
    top: number;
    height: number;
    visible: boolean;
    ready: boolean;
  }>({ top: 0, height: 34, visible: false, ready: false });

  useLayoutEffect(() => {
    const activeEl = navRefs.current[page];
    if (!activeEl) {
      setNavIndicator((prev) => ({ ...prev, visible: false }));
      return;
    }
    setNavIndicator((prev) => ({
      top: activeEl.offsetTop,
      height: activeEl.offsetHeight,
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

  return (
    <aside
      className={cx(
        "relative h-full shrink-0 overflow-hidden border-r border-line bg-sidebar transition-[width] duration-[260ms] ease-[var(--ease-spring)]",
        collapsed ? "w-0 border-r-0" : "w-[226px]",
      )}
    >
      <div
        className={cx(
          "flex h-full w-[226px] flex-col",
          collapsed && "pointer-events-none",
        )}
        aria-hidden={collapsed || undefined}
        inert={collapsed}
      >
        <div
          data-tauri-drag-region={fullscreen ? undefined : true}
          className="h-[52px] shrink-0"
        />

        <nav className="relative flex shrink-0 flex-col gap-0.5 px-2">
          <span
            aria-hidden="true"
            className={cx(
              "pointer-events-none absolute left-2 right-2 top-0 rounded-[7px] bg-accent-soft",
              navIndicator.ready &&
                "transition-[transform,height,opacity] duration-[260ms] ease-[var(--ease-spring)]",
              navIndicator.visible ? "opacity-100" : "opacity-0",
            )}
            style={{
              height: navIndicator.height,
              transform: `translateY(${navIndicator.top}px)`,
            }}
          >
            <span className="absolute left-0 top-1/2 h-3.5 w-[2.5px] -translate-y-1/2 rounded-full bg-accent" />
          </span>
          {navItems.map((item) => {
            const active = page === item.id;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  navRefs.current[item.id] = el;
                }}
                type="button"
                onClick={() => setPage(item.id)}
                className={cx(
                  "relative z-10 flex h-[34px] items-center gap-[9px] rounded-[7px] pl-2.5 pr-2 text-[14px] transition-colors duration-150 tactile",
                  active
                    ? "font-normal text-ink"
                    : "font-light text-ink hover:bg-[color-mix(in_oklab,var(--ink)_4.5%,transparent)]",
                )}
              >
                <span
                  className={cx(
                    "flex w-5 shrink-0 justify-center transition-colors duration-150",
                    active ? "text-accent" : "text-ink2",
                  )}
                >
                  <Icon name={item.icon} size={15} />
                </span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-3 flex min-h-0 flex-1 flex-col">
          {pluginSnapshot ? (
            <>
              <div className="flex h-[30px] shrink-0 items-center justify-between pl-[18px] pr-3">
                <div className="flex items-baseline gap-1 text-[12px] font-normal text-ink3">
                  <span>{pluginSnapshot.title}</span>
                  <span className="num text-[11px] text-ink3/85">
                    ({pluginSnapshot.totalTasks})
                  </span>
                </div>
                <div className="flex items-center gap-0.5">
                  <IconButton
                    icon={searchOpen ? "close" : "search"}
                    label="搜索任务"
                    onClick={() => {
                      setSearchOpen((value) => !value);
                      if (searchOpen) setQuery("");
                    }}
                  />
                  <div className="relative" ref={filterRef}>
                    <IconButton
                      icon="filter"
                      label="筛选任务"
                      className={cx(
                        sidebarFilter !== "all" &&
                          "bg-[color-mix(in_oklab,var(--ink)_8%,transparent)] text-ink",
                      )}
                      onClick={() => setFilterMenuOpen((value) => !value)}
                    />
                    <Popover
                      open={filterMenuOpen}
                      className="absolute right-0 top-[30px] z-30 w-[144px] py-1"
                    >
                      {SIDEBAR_FILTERS.map((item) => {
                        const disabled =
                          item.id === "current" && activeWorkspaceId === null;
                        const active = sidebarFilter === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={disabled}
                            onClick={() => {
                              setSidebarFilter(item.id);
                              setFilterMenuOpen(false);
                            }}
                            className={cx(
                              "flex h-[27px] w-full items-center gap-2 px-2.5 text-left text-[11.5px] transition-colors",
                              disabled
                                ? "cursor-not-allowed text-ink3/45"
                                : active
                                  ? "bg-accent-soft font-medium text-ink"
                                  : "text-ink2 hover:bg-well",
                            )}
                          >
                            <span className="flex w-3 shrink-0 justify-center">
                              {active ? <Icon name="check" size={11} className="text-accent" /> : null}
                            </span>
                            <span className="truncate">{item.title}</span>
                          </button>
                        );
                      })}
                    </Popover>
                  </div>
                </div>
              </div>

              <Collapsible open={searchOpen} className="shrink-0">
                <div className="px-2.5 pb-1 pt-1">
                  <Input
                    ref={searchRef}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索任务或项目"
                    className="h-7 text-[12px]"
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setSearchOpen(false);
                        setQuery("");
                      }
                    }}
                  />
                </div>
              </Collapsible>

              <div className="flex h-[26px] shrink-0 items-center justify-between pl-[18px] pr-3">
                <span className="text-[11.5px] font-normal text-ink3">项目</span>
                <IconButton
                  icon="plus"
                  label="打开工作目录…"
                  onClick={() => void addWorkspace()}
                />
              </div>

              <div
                className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2 pt-0.5"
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
                              "flex h-[30px] w-full items-center gap-[7px] rounded-[7px] pl-2.5 pr-11 text-left text-[13.5px] transition-colors duration-150 hover:bg-[color-mix(in_oklab,var(--ink)_4.5%,transparent)] tactile",
                              projectActive ? "font-normal text-ink" : "font-light text-ink",
                            )}
                          >
                            <Icon
                              name={project.isGeneral ? "chat" : "folder"}
                              size={13}
                              className={cx(
                                "shrink-0",
                                projectActive ? "text-ink" : "text-ink3",
                              )}
                            />
                            <span className="truncate">{project.name}</span>
                            {project.isPinned ? (
                              <Icon name="pin" size={10} className="shrink-0 text-ink3" />
                            ) : null}
                            {project.isGeneral && project.tasks.length > 0 ? (
                              <span className="num rounded-[4px] bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] px-1 py-px text-[10px] text-ink3">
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
                          <div>
                            {preview.map((thread) => (
                              <SidebarThreadRow
                                key={thread.id}
                                thread={thread}
                                active={activeThreadId === thread.id}
                                menuOpen={
                                  menu?.kind === "thread" && menu.threadId === thread.id
                                }
                                timeText={formatProjectTime(thread.updatedAt)}
                                indented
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
                                    menuOpen={
                                      menu?.kind === "thread" && menu.threadId === thread.id
                                    }
                                    timeText={formatProjectTime(thread.updatedAt)}
                                    indented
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
                                className="flex h-[26px] w-full items-center rounded-[6px] pl-[30px] pr-2 text-left text-[11.5px] font-light text-ink3 hover:text-ink"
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
              <div className="flex h-[30px] shrink-0 items-center justify-between pl-[18px] pr-3">
                <div className="flex items-baseline gap-1 text-[12px] font-normal text-ink3">
                  <span>工作区</span>
                  <span className="num text-[11px] text-ink3/85">
                    ({threads.length})
                  </span>
                </div>
                <div className="flex items-center gap-0.5">
                  <IconButton
                    icon={searchOpen ? "close" : "search"}
                    label="搜索会话"
                    onClick={() => {
                      setSearchOpen((value) => !value);
                      if (searchOpen) setQuery("");
                    }}
                  />
                  <IconButton
                    icon="compose"
                    label="新建对话"
                    onClick={() => void newChat(null)}
                  />
                </div>
              </div>

              <Collapsible open={searchOpen} className="shrink-0">
                <div className="px-2.5 pb-1 pt-1">
                  <Input
                    ref={searchRef}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索标题"
                    className="h-7 text-[12px]"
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
                className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2 pt-1"
                onScroll={() => {
                  if (menu) setMenu(null);
                }}
              >
                {classicGroups.length === 0 ? (
                  <div className="px-2 py-6 text-center text-[11px] text-ink3">
                    {query ? "没有匹配的对话" : "还没有对话"}
                  </div>
                ) : (
                  classicGroups.map((group) => (
                    <div key={group.label} className="mb-1.5">
                      <div className="flex h-[22px] items-center pl-2.5 text-[11.5px] font-normal tracking-[0.2px] text-ink3">
                        {group.label}
                      </div>
                      {group.threads.map((thread) => (
                        <SidebarThreadRow
                          key={thread.id}
                          thread={thread}
                          active={activeThreadId === thread.id}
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

          <div className="shrink-0 border-t border-line p-1.5">
            <button
              type="button"
              onClick={() => setPage("settings")}
              className={cx(
                "group flex h-[32px] w-full items-center gap-[9px] rounded-[7px] pl-2.5 pr-2 text-left text-[14px] transition-colors duration-150 tactile",
                page === "settings"
                  ? "bg-accent-soft font-normal text-ink"
                  : "font-light text-ink hover:bg-[color-mix(in_oklab,var(--ink)_4.5%,transparent)]",
              )}
            >
              <span
                className={cx(
                  "flex w-5 shrink-0 justify-center transition-transform duration-300 ease-[var(--ease-spring)] group-hover:rotate-45",
                  page === "settings" ? "text-accent" : "text-ink2",
                )}
              >
                <Icon name="settings" size={15} />
              </span>
              <span>设置</span>
              <kbd className="ml-auto rounded-[4px] border border-line bg-well/80 px-1 py-px font-mono text-[9.5px] text-ink3 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                ⌘,
              </kbd>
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
              <div className="my-1 h-px bg-line" />
              <div className="px-2.5 py-1 text-[10px] font-medium text-ink3">
                移动到项目
              </div>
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
          <div className="my-1 h-px bg-line" />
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
        <FloatingPortal left={menu!.left} top={menu!.top} width={164}>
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
          <div className="my-1 h-px bg-line" />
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
  menuOpen,
  timeText,
  indented = false,
  showsPin = false,
  onOpen,
  onMenu,
}: {
  thread: ChatThread;
  active: boolean;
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
          "flex h-[30px] w-full items-center gap-1.5 rounded-[7px] pr-2 text-left text-[13.5px] transition-colors duration-150 tactile",
          indented ? "pl-[30px]" : "pl-2.5",
          active
            ? "bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] dark:bg-[color-mix(in_oklab,var(--ink)_10%,transparent)] font-normal text-ink"
            : "font-light text-ink hover:bg-[color-mix(in_oklab,var(--ink)_4.5%,transparent)]",
        )}
      >
        {active ? (
          <span className="animate-pop-in absolute left-1 top-1/2 h-3.5 w-[2.5px] -translate-y-1/2 rounded-full bg-accent" />
        ) : null}
        {(showsPin || !indented) && thread.pinnedAt ? (
          <Icon name="pin" size={10} className="shrink-0 text-ink3" />
        ) : null}
        <span className="truncate">{thread.title || "新对话"}</span>
        <span
          className={cx(
            "num ml-auto w-[36px] shrink-0 text-right text-[11px] text-ink3 transition-opacity duration-150",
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
          "absolute right-1.5 top-1/2 -translate-y-1/2 rounded-[5px] p-0.5 text-ink3 transition-opacity duration-150 hover:bg-well hover:text-ink",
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
      className="glass-panel animate-popover-in fixed z-[80] max-h-[250px] overflow-y-auto rounded-[11px] py-1"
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

function MenuItem({
  icon,
  label,
  onClick,
  danger,
  active,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  danger?: boolean;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "flex h-[27px] w-full items-center gap-2 px-2.5 text-left text-[11.5px] hover:bg-well",
        danger ? "text-bad" : active ? "font-medium text-ink" : "text-ink2",
      )}
    >
      <Icon name={icon} size={12} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {active ? <Icon name="check" size={11} className="shrink-0 text-accent" /> : null}
    </button>
  );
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
