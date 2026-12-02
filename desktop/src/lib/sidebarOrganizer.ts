// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import type { ChatThread, PluginView, Workspace } from "./types";

export type SidebarFilter = "all" | "pinned" | "current" | "general";

export const SIDEBAR_FILTERS: Array<{ id: SidebarFilter; title: string }> = [
  { id: "all", title: "全部任务" },
  { id: "pinned", title: "只看置顶" },
  { id: "current", title: "当前项目" },
  { id: "general", title: "普通对话" },
];

export interface SidebarProject {
  id: string;
  name: string;
  path: string | null;
  isGeneral: boolean;
  isPinned: boolean;
  tasks: ChatThread[];
}

export interface SidebarSnapshot {
  title: string;
  projects: SidebarProject[];
  totalTasks: number;
  isFiltered: boolean;
}

export function findActiveSidebarPlugin(
  plugins: PluginView[] | undefined,
): PluginView | null {
  if (!plugins) return null;
  return (
    plugins.find(
      (plugin) =>
        plugin.enabled &&
        plugin.capabilities.some((capability) => capability.toLowerCase() === "sidebar"),
    ) ?? null
  );
}

export function capabilityLabel(capability: string): string {
  switch (capability) {
    case "sidebar":
      return "任务列表";
    case "context":
      return "项目上下文";
    case "agentTools":
      return "Agent 工具";
    case "toolManagement":
      return "工具管理";
    default:
      return capability;
  }
}

export function buildSidebarSnapshot({
  threads,
  workspaces,
  search,
  filter,
  currentWorkspaceId,
  presentation,
}: {
  threads: ChatThread[];
  workspaces: Workspace[];
  search: string;
  filter: SidebarFilter;
  currentWorkspaceId: string | null;
  presentation?: PluginView["sidebar"];
}): SidebarSnapshot {
  const title = presentation?.title?.trim() || "任务列表";
  const generalGroupTitle = presentation?.generalGroupTitle?.trim() || "普通对话";
  const generalGroupID =
    presentation?.generalGroupID?.trim() || "com.flashcat.conversations.general";

  const needle = search.trim().toLowerCase();
  const isFiltered = needle.length > 0 || filter !== "all";
  const matchedIds = needle
    ? new Set(
        threads
          .filter((thread) => threadMatchesSearch(thread, needle))
          .map((thread) => thread.id),
      )
    : null;
  const workspacePaths = new Set(workspaces.map((workspace) => workspace.path));

  const projects: SidebarProject[] = [];
  for (const workspace of workspaces) {
    const all = threads.filter((thread) => thread.workspaceId === workspace.path);
    const nameMatches =
      needle.length > 0 && workspace.name.toLowerCase().includes(needle);
    const candidates = matchedIds
      ? nameMatches
        ? all
        : all.filter((thread) => matchedIds.has(thread.id))
      : all;
    const visible = applyFilter(
      filter,
      candidates,
      workspace.path,
      false,
      currentWorkspaceId,
    );
    const tasks = sortTasks(visible);
    if (tasks.length > 0 || !isFiltered || nameMatches) {
      projects.push({
        id: workspace.path,
        name: workspace.name,
        path: workspace.path,
        isGeneral: false,
        isPinned: workspace.pinnedAt != null,
        tasks,
      });
    }
  }

  sortProjects(projects);

  const generalThreads = threads.filter(
    (thread) => !thread.workspaceId || !workspacePaths.has(thread.workspaceId),
  );
  const generalSearchNames = Array.from(
    new Set([generalGroupTitle, "普通对话", "General"]),
  );
  const generalNameMatches =
    needle.length > 0 &&
    generalSearchNames.some((name) => name.toLowerCase().includes(needle));
  const generalCandidates = matchedIds
    ? generalNameMatches
      ? generalThreads
      : generalThreads.filter((thread) => matchedIds.has(thread.id))
    : generalThreads;
  const visibleGeneral = applyFilter(
    filter,
    generalCandidates,
    null,
    true,
    currentWorkspaceId,
  );
  const generalTasks = sortTasks(visibleGeneral);
  if (generalTasks.length > 0 || generalNameMatches) {
    projects.push({
      id: generalGroupID,
      name: generalGroupTitle,
      path: null,
      isGeneral: true,
      isPinned: false,
      tasks: generalTasks,
    });
  }

  return {
    title,
    projects,
    totalTasks: threads.length,
    isFiltered,
  };
}

function threadMatchesSearch(thread: ChatThread, needle: string): boolean {
  if (thread.title.toLowerCase().includes(needle)) return true;
  return thread.messages.some(
    (message) =>
      message.role !== "tool" && message.content.toLowerCase().includes(needle),
  );
}

function applyFilter(
  filter: SidebarFilter,
  threads: ChatThread[],
  workspacePath: string | null,
  isGeneral: boolean,
  currentWorkspaceId: string | null,
): ChatThread[] {
  switch (filter) {
    case "all":
      return threads;
    case "pinned":
      return threads.filter((thread) => thread.pinnedAt != null);
    case "current":
      if (isGeneral) return currentWorkspaceId === null ? threads : [];
      return workspacePath === currentWorkspaceId ? threads : [];
    case "general":
      return isGeneral ? threads : [];
  }
}

function sortTasks(threads: ChatThread[]): ChatThread[] {
  return threads.slice().sort((left, right) => {
    const leftPin = left.pinnedAt ?? null;
    const rightPin = right.pinnedAt ?? null;
    if (leftPin !== null && rightPin !== null) {
      if (leftPin !== rightPin) return rightPin - leftPin;
    } else if (leftPin !== null) {
      return -1;
    } else if (rightPin !== null) {
      return 1;
    }
    if (left.updatedAt !== right.updatedAt) {
      return right.updatedAt - left.updatedAt;
    }
    return left.title.localeCompare(right.title, undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });
}

function sortProjects(projects: SidebarProject[]): void {
  projects.sort((left, right) => {
    if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1;
    const leftLatest = latestTaskUpdatedAt(left.tasks);
    const rightLatest = latestTaskUpdatedAt(right.tasks);
    if (leftLatest !== null && rightLatest !== null) {
      if (leftLatest !== rightLatest) return rightLatest - leftLatest;
    } else if (leftLatest !== null) {
      return -1;
    } else if (rightLatest !== null) {
      return 1;
    }
    return left.name.localeCompare(right.name, undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });
}

function latestTaskUpdatedAt(tasks: ChatThread[]): number | null {
  let latest: number | null = null;
  for (const task of tasks) {
    if (latest === null || task.updatedAt > latest) {
      latest = task.updatedAt;
    }
  }
  return latest;
}

export function formatProjectTime(seconds: number | null | undefined): string {
  if (!seconds) return "";
  const delta = Math.max(0, Date.now() / 1000 - seconds);
  if (delta < 60) return "刚刚";
  if (delta < 3600) return `${Math.floor(delta / 60)}分`;
  if (delta < 86400) return `${Math.floor(delta / 3600)}小时`;
  if (delta < 604800) return `${Math.floor(delta / 86400)}天`;
  const date = new Date(seconds * 1000);
  const now = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  if (date.getFullYear() === now.getFullYear()) {
    return `${month}-${day}`;
  }
  return `${date.getFullYear()}-${month}`;
}
