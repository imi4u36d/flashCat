// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { api, errorMessage } from "../lib/api";
import { cx, relativeTime } from "../lib/format";
import { threadHasContent, useApp } from "../store";
import type { ChatThread, PageId } from "../lib/types";
import { Icon, type IconName } from "./Icon";
import { Button, Collapsible, IconButton, Input, Modal, Popover } from "./ui";

const navItems: Array<{ id: PageId; label: string; icon: IconName }> = [
  { id: "chat", label: "对话", icon: "chat" },
  { id: "gallery", label: "画廊", icon: "image" },
  { id: "overview", label: "概览", icon: "overview" },
  { id: "models", label: "模型", icon: "models" },
  { id: "engines", label: "引擎", icon: "engines" },
  { id: "logs", label: "日志", icon: "logs" },
];

export function Sidebar() {
  const snapshot = useApp((state) => state.snapshot);
  const page = useApp((state) => state.page);
  const setPage = useApp((state) => state.setPage);
  const collapsed = useApp((state) => state.sidebarCollapsed);
  const applyChat = useApp((state) => state.applyChat);
  const toast = useApp((state) => state.toast);
  const refresh = useApp((state) => state.refresh);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<ChatThread | null>(null);
  const [renameText, setRenameText] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ChatThread | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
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

  const threads = (snapshot?.chat.threads ?? []).filter(threadHasContent);
  const workspaces = snapshot?.workspaces ?? [];

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-thread-menu]")) {
        setMenuFor(null);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return threads.filter((thread) => {
      if (filter && thread.workspaceId !== filter) return false;
      if (needle && !thread.title.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [threads, filter, query]);

  const groups = useMemo(() => groupThreads(filtered), [filtered]);

  const newChat = async () => {
    try {
      const chat = await api.newChat(filter);
      applyChat(chat);
      setPage("chat");
      setMenuFor(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const openThread = async (threadId: string) => {
    try {
      await useApp.getState().selectPageForThread(threadId);
      setMenuFor(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const addWorkspace = async () => {
    try {
      const result = await api.chooseWorkspace();
      if (result) {
        await refresh();
        const added = result[result.length - 1];
        if (added) setFilter(added.path);
      }
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const pin = async (thread: ChatThread) => {
    try {
      applyChat(await api.pinChat(thread.id, !thread.pinnedAt));
      setMenuFor(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const rename = async () => {
    if (!renameTarget) return;
    try {
      applyChat(await api.renameChat(renameTarget.id, renameText.trim() || renameTarget.title));
      setRenameTarget(null);
      setMenuFor(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    try {
      applyChat(await api.deleteChat(deleteTarget.id));
      setDeleteTarget(null);
      setMenuFor(null);
    } catch (error) {
      toast("error", errorMessage(error));
    }
  };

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
        <div data-tauri-drag-region className="h-[52px] shrink-0" />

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
                    ? "font-medium text-ink"
                    : "font-normal text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)] hover:text-ink",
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
          <div className="flex h-[30px] shrink-0 items-center justify-between pl-[18px] pr-4">
            <button
              type="button"
              onClick={() => setFilter(null)}
              className="flex items-baseline gap-1 text-[12px] font-medium text-ink3 hover:text-ink2"
              title="显示全部对话"
            >
              工作区
              <span className="num text-[11px] text-ink3/70">
                ({threads.length})
              </span>
            </button>
            <div className="flex items-center gap-0.5">
              {workspaces.length === 0 ? (
                <IconButton
                  icon="folder"
                  label="打开工作目录"
                  onClick={() => void addWorkspace()}
                />
              ) : null}
              <IconButton
                icon={searchOpen ? "close" : "search"}
                label="搜索会话"
                onClick={() => {
                  setSearchOpen((value) => !value);
                  if (searchOpen) setQuery("");
                }}
              />
              <IconButton icon="compose" label="新建对话" onClick={newChat} />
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

          {workspaces.length ? (
            <div className="mt-1 shrink-0 px-1.5">
              <button
                type="button"
                onClick={() => setFilter(null)}
                className={cx(
                  "flex h-[28px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px]",
                  filter === null
                    ? "bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] text-ink"
                    : "text-ink3 hover:text-ink2",
                )}
              >
                <Icon name="chat" size={12} />
                <span className="truncate">普通对话</span>
              </button>
              {workspaces.map((workspace) => (
                <button
                  key={workspace.path}
                  type="button"
                  onClick={() => setFilter(workspace.path)}
                  title={workspace.path}
                  className={cx(
                    "flex h-[28px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px]",
                    filter === workspace.path
                      ? "bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] text-ink"
                      : "text-ink3 hover:text-ink2",
                  )}
                >
                  <Icon name="folder" size={12} />
                  <span className="truncate">{workspace.name}</span>
                  {workspace.pinnedAt ? <Icon name="pin" size={10} className="ml-auto" /> : null}
                </button>
              ))}
              <button
                type="button"
                onClick={addWorkspace}
                className="flex h-[27px] w-full items-center gap-2 rounded-[7px] px-2 text-left text-[11.5px] text-ink3 hover:text-ink2"
              >
                <Icon name="plus" size={12} />
                打开工作目录
              </button>
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2 pt-1">
            {groups.length === 0 ? (
              <div className="px-2 py-6 text-center text-[11px] text-ink3">
                {query ? "没有匹配的对话" : "还没有对话"}
              </div>
            ) : (
              groups.map((group) => (
                <div key={group.label} className="mb-1.5">
                  <div className="flex h-[22px] items-center pl-2.5 text-[11.5px] font-medium tracking-[0.2px] text-ink3">
                    {group.label}
                  </div>
                  {group.threads.map((thread) => (
                    <div key={thread.id} className="relative" data-thread-menu>
                      <button
                        type="button"
                        onClick={() => void openThread(thread.id)}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          setMenuFor(thread.id);
                        }}
                        className={cx(
                          "group flex h-[30px] w-full items-center gap-1.5 rounded-[7px] pl-2.5 pr-2 text-left text-[13.5px] transition-colors duration-150 tactile",
                          snapshot?.chat.activeThreadId === thread.id
                            ? "bg-[color-mix(in_oklab,var(--ink)_7%,transparent)] font-medium text-ink"
                            : "font-normal text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)] hover:text-ink",
                        )}
                      >
                        {snapshot?.chat.activeThreadId === thread.id ? (
                          <span className="animate-pop-in absolute left-1 top-1/2 h-3.5 w-[2.5px] -translate-y-1/2 rounded-full bg-accent" />
                        ) : null}
                        {thread.pinnedAt ? (
                          <Icon name="pin" size={10} className="shrink-0 text-ink3" />
                        ) : null}
                        <span className="truncate">{thread.title}</span>
                        <span
                          className={cx(
                            "num ml-auto w-[34px] shrink-0 text-right text-[11px] text-ink3 transition-opacity duration-150",
                            menuFor === thread.id ? "opacity-0" : "group-hover:opacity-0",
                          )}
                        >
                          {relativeTime(thread.updatedAt)}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="会话操作"
                        onClick={(event) => {
                          event.stopPropagation();
                          setMenuFor(menuFor === thread.id ? null : thread.id);
                        }}
                        className={cx(
                          "absolute right-1.5 top-1/2 -translate-y-1/2 rounded-[5px] p-0.5 text-ink3 transition-opacity duration-150 hover:bg-well hover:text-ink",
                          menuFor === thread.id ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                        )}
                      >
                        <Icon name="more" size={13} />
                      </button>
                      <Popover
                        open={menuFor === thread.id}
                        className="absolute right-0 top-[30px] z-30 w-[156px] py-1"
                      >
                        <MenuItem
                          icon="pin"
                          label={thread.pinnedAt ? "取消置顶" : "置顶"}
                          onClick={() => void pin(thread)}
                        />
                        <MenuItem
                          icon="sliders"
                          label="重命名"
                          onClick={() => {
                            setRenameTarget(thread);
                            setRenameText(thread.title);
                          }}
                        />
                        {thread.workspaceId ? (
                          <MenuItem
                            icon="folder"
                            label="移出工作目录"
                            onClick={async () => {
                              try {
                                applyChat(await api.moveChat(thread.id, null));
                                setMenuFor(null);
                              } catch (error) {
                                toast("error", errorMessage(error));
                              }
                            }}
                          />
                        ) : null}
                        <div className="my-1 h-px bg-line" />
                        <MenuItem
                          icon="trash"
                          label="删除"
                          danger
                          onClick={() => setDeleteTarget(thread)}
                        />
                      </Popover>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>

          <div className="shrink-0 border-t border-line p-1.5">
            <button
              type="button"
              onClick={() => setPage("settings")}
              className={cx(
                "group flex h-[32px] w-full items-center gap-[9px] rounded-[7px] pl-2.5 pr-2 text-left text-[14px] transition-colors duration-150 tactile",
                page === "settings"
                  ? "bg-accent-soft font-medium text-ink"
                  : "font-normal text-ink2 hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)] hover:text-ink",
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
            <Button variant="primary" onClick={() => void rename()}>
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
            if (event.key === "Enter") void rename();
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
            <Button variant="danger" onClick={() => void remove()}>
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

function MenuItem({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "flex h-[27px] w-full items-center gap-2 px-2.5 text-left text-[11.5px] hover:bg-well",
        danger ? "text-bad" : "text-ink2",
      )}
    >
      <Icon name={icon} size={12} />
      {label}
    </button>
  );
}

function groupThreads(threads: ChatThread[]) {
  const pinned = threads.filter((thread) => thread.pinnedAt);
  const rest = threads.filter((thread) => !thread.pinnedAt);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86400000;
  const buckets: Array<{ label: string; from: number; to: number }> = [
    { label: "今天", from: startOfToday, to: Number.POSITIVE_INFINITY },
    { label: "昨天", from: startOfToday - day, to: startOfToday },
    { label: "最近 7 天", from: startOfToday - 7 * day, to: startOfToday - day },
    { label: "最近 30 天", from: startOfToday - 30 * day, to: startOfToday - 7 * day },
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
