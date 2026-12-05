// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { create } from "zustand";

import { api, errorMessage, on, type FullscreenMode } from "./lib/api";
import { IMAGE_SLOT_SUFFIX, isImageModel } from "./lib/capabilities";
import { copyText, shortModel } from "./lib/format";
import { sortMissions } from "./lib/missions";
import { findActiveSidebarPlugin } from "./lib/sidebarOrganizer";
import type {
  AppSnapshot,
  ApprovalRequest,
  BrowserState,
  ChatMessage,
  ChatSnapshot,
  ChatThread,
  DownloadTask,
  EngineView,
  LogLine,
  MemoryItem,
  Mission,
  PageId,
  Persona,
  PermissionMode,
  RuntimeView,
  Settings,
  ToolActivity,
  ToolCall,
  VoicePreset,
  Workspace,
} from "./lib/types";

export interface StreamState {
  threadId: string;
  turnId: string;
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  tools: ToolActivity[];
  /// Voice segments synthesized while the answer is still streaming. They are
  /// appended in speaking order and play back to back through the native
  /// player; `chat://done` carries the same list on the message.
  speech: { path: string; note: string | null }[];
  kind: "chat" | "video";
  startedAt: number;
  firstTokenAt: number | null;
}

export interface Toast {
  id: string;
  kind: "info" | "success" | "warning" | "error";
  message: string;
  duration: number;
  count: number;
  createdAt: number;
  leaving?: boolean;
}

interface Payloads {
  "engine://status": { engineId: string; runtime: RuntimeView };
  "log://line": LogLine;
  "logs://cleared": { source: string | null };
  "chat://start": {
    threadId: string;
    turnId: string;
    workspaceId?: string | null;
    personaId?: string | null;
    voiceReplies?: boolean;
    permissionMode?: PermissionMode;
    user: ChatMessage;
    assistant: ChatMessage;
    engine: string;
    model: string;
    kind?: "chat" | "video";
  };
  "chat://delta": {
    threadId: string;
    turnId: string;
    content: string;
    reasoning: string;
    toolCalls: ToolCall[];
  };
  "chat://done": {
    threadId: string;
    turnId: string;
    message: ChatMessage;
    interrupted: boolean;
    duration: number;
  };
  "chat://error": {
    threadId: string;
    turnId: string;
    message: string;
    assistant: ChatMessage;
  };
  "chat://phase": { threadId: string; turnId: string; phase: string };
  "chat://threads": ChatSnapshot;
  "chat://speech": {
    threadId: string;
    turnId: string;
    index: number;
    path: string;
    note: string | null;
    text: string;
  };
  "speech://state": { path: string; playing: boolean };
  "chat://tool": {
    threadId: string;
    turnId: string;
    call: ToolCall;
    status: "running" | "done";
    result?: string;
  };
  "tool://approval": ApprovalRequest;
  "browser://state": BrowserState;
  "browser://activity": { action: string; url: string; title: string };
  "download://progress": DownloadTask;
  "settings://changed": Settings;
  "models://changed": { engine: string; model?: string };
  "plugins://changed": { id: string; enabled: boolean };
  "workspaces://changed": Workspace[];
  "engine://active": { engineId: string };
  "tray://copy-gateway": string;
  "metrics://live": { liveTps: number; active: number };
  "window://fullscreen-mode": FullscreenMode;
  "memory://changed": MemoryItem[];
  "memory://captured": { items: MemoryItem[]; source: string };
  "personas://changed": Persona[];
  "voices://changed": VoicePreset[];
}

interface AppStore {
  snapshot: AppSnapshot | null;
  /// 实时日志单独存放：逐行替换 snapshot 会让所有订阅者跟着重渲染。
  logs: LogLine[];
  page: PageId;
  loading: boolean;
  fatal: string | null;
  selectedEngine: string | null;
  selectedModel: string | null;
  switchingModel: { engineId: string; model: string } | null;
  liveDecodeTps: number | null;
  streaming: Record<string, StreamState>;
  chatPhase: { threadId: string; turnId: string; phase: string } | null;
  /// 当前由后端原生播放器播放的语音文件；null 表示没有在播。
  speechPlayback: { path: string; playing: boolean } | null;
  toasts: Toast[];
  pendingApproval: ApprovalRequest | null;
  fullscreenMode: FullscreenMode;
  sidebarCollapsed: boolean;
  activeWorkspaceId: string | null;
  composerDraft: string;
  logsPaused: boolean;
  modelSquareOpen: boolean;
  pluginsTab: "plugins" | "skills";
  settingsSection: string;
  commandPaletteOpen: boolean;
  /// 内置浏览器的实时状态，由后端 browser://state 驱动。
  browser: BrowserState;
  /// AI 操作浏览器时自动展开右侧浏览器栏，让用户看见它在做什么。
  browserFollow: boolean;
  /// 右侧浏览器栏是否展开。
  browserDockOpen: boolean;
  /// 自主探索任务（含历史），由 mission://state 实时更新。
  missions: Mission[];
  /// 对话页的自主探索面板是否展开。关闭面板不会停止正在进行的任务。
  missionPanelOpen: boolean;
  init: () => Promise<void>;
  refresh: () => Promise<void>;
  setPage: (page: PageId) => void;
  setPluginsTab: (tab: "plugins" | "skills") => void;
  setSettingsSection: (section: string) => void;
  selectEngine: (engine: string, model?: string | null) => void;
  selectModel: (model: string) => void;
  switchModel: (engineId: string, model: string) => Promise<void>;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setFullscreenMode: (mode: FullscreenMode) => void;
  setActiveWorkspaceId: (id: string | null) => void;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  send: (
    text: string,
    images?: string[],
    useMemory?: boolean,
    personaId?: string | null,
    voiceReplies?: boolean,
    permissionMode?: PermissionMode,
  ) => Promise<boolean>;
  generateVideo: (prompt: string, images?: string[]) => Promise<boolean>;
  stop: (turnId: string) => Promise<void>;
  toast: (kind: Toast["kind"], message: string) => void;
  dismissToast: (id: string) => void;
  pauseToasts: () => void;
  resumeToasts: () => void;
  resolveApproval: (approved: boolean) => Promise<void>;
  setComposerDraft: (draft: string) => void;
  setLogsPaused: (paused: boolean) => void;
  setModelSquareOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setBrowserFollow: (follow: boolean) => void;
  setBrowserDockOpen: (open: boolean) => void;
  setMissions: (missions: Mission[]) => void;
  upsertMission: (mission: Mission) => void;
  setMissionPanelOpen: (open: boolean) => void;
  applyChat: (chat: ChatSnapshot) => void;
  startNewChat: (workspaceId?: string | null) => Promise<void>;
  selectPageForThread: (threadId: string) => Promise<void>;
}

let initialized = false;
let switchGeneration = 0;

/// 日志和下载进度都是高频事件。逐条 set 会让侧栏、顶栏和当前页面按事件频率
/// 重渲染，所以先攒起来，再以 ~10fps 合并写入；日志只碰独立的 logs 字段。
const LOG_LIMIT = 2500;
const LOG_FLUSH_MS = 90;
const DOWNLOAD_FLUSH_MS = 140;

const TOAST_DURATIONS: Record<Toast["kind"], number> = {
  success: 2800,
  info: 3600,
  warning: 4800,
  error: 6800,
};
const MAX_VISIBLE_TOASTS = 3;
const TOAST_EXIT_MS = 190;
const TOAST_RESUME_MIN_MS = 900;

interface ToastTimerEntry {
  timer: number | null;
  remaining: number;
  startedAt: number;
}

const toastTimers = new Map<string, ToastTimerEntry>();
let toastsPaused = false;

function clearToastTimer(id: string) {
  const entry = toastTimers.get(id);
  if (!entry) return;
  if (entry.timer !== null) {
    window.clearTimeout(entry.timer);
  }
  toastTimers.delete(id);
}

function scheduleToastTimer(id: string, duration: number) {
  clearToastTimer(id);
  const entry: ToastTimerEntry = {
    timer: null,
    remaining: duration,
    startedAt: Date.now(),
  };
  toastTimers.set(id, entry);
  if (!toastsPaused) {
    entry.timer = window.setTimeout(() => useApp.getState().dismissToast(id), duration);
  }
}

let pendingLogs: LogLine[] = [];
let logFlushTimer: number | null = null;
let pendingDownloads = new Map<string, DownloadTask>();
let downloadFlushTimer: number | null = null;
let refreshTimer: number | null = null;
let lastPageTimer: number | null = null;

interface PendingDelta {
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  firstTokenAt: number | null;
}

const pendingDeltas = new Map<string, PendingDelta>();
let deltaFlushHandle: { kind: "raf" | "timeout"; id: number } | null = null;

function cancelDeltaFlush() {
  if (!deltaFlushHandle) return;
  if (deltaFlushHandle.kind === "raf") {
    window.cancelAnimationFrame(deltaFlushHandle.id);
  } else {
    window.clearTimeout(deltaFlushHandle.id);
  }
  deltaFlushHandle = null;
}

function flushPendingDeltas() {
  deltaFlushHandle = null;
  if (!pendingDeltas.size) return;
  const entries = [...pendingDeltas.entries()];
  pendingDeltas.clear();

  const { streaming } = useApp.getState();
  let nextStreaming: Record<string, StreamState> | null = null;
  for (const [turnId, delta] of entries) {
    const current = (nextStreaming ?? streaming)[turnId];
    if (!current) continue;
    nextStreaming ??= { ...streaming };
    nextStreaming[turnId] = {
      ...current,
      content: delta.content ? current.content + delta.content : current.content,
      reasoning: delta.reasoning ? current.reasoning + delta.reasoning : current.reasoning,
      toolCalls: delta.toolCalls.length ? delta.toolCalls : current.toolCalls,
      firstTokenAt: current.firstTokenAt ?? delta.firstTokenAt,
    };
  }
  if (nextStreaming) {
    useApp.setState({ streaming: nextStreaming });
  }
}

function scheduleDeltaFlush() {
  if (deltaFlushHandle !== null) return;
  if (typeof document !== "undefined" && document.hidden) {
    deltaFlushHandle = {
      kind: "timeout",
      id: window.setTimeout(flushPendingDeltas, 16),
    };
  } else {
    deltaFlushHandle = {
      kind: "raf",
      id: window.requestAnimationFrame(flushPendingDeltas),
    };
  }
}

function clearPendingDelta(turnId: string) {
  pendingDeltas.delete(turnId);
  if (!pendingDeltas.size) cancelDeltaFlush();
}

function flushLogs() {
  logFlushTimer = null;
  if (!pendingLogs.length) return;
  const appended = pendingLogs;
  pendingLogs = [];
  const current = useApp.getState().logs;
  // bootstrap 已经在 snapshot 里带了启动前的日志；按 seq 去掉重叠的一小段。
  const lastSeq = current.length ? current[current.length - 1].seq : -1;
  const fresh = appended.filter((line) => line.seq > lastSeq);
  if (!fresh.length) return;
  const logs = current.concat(fresh);
  if (logs.length > LOG_LIMIT) logs.splice(0, logs.length - LOG_LIMIT);
  useApp.setState({ logs });
}

function flushDownloads() {
  downloadFlushTimer = null;
  if (!pendingDownloads.size) return;
  const tasks = [...pendingDownloads.values()];
  pendingDownloads.clear();
  const state = useApp.getState();
  const snapshot = state.snapshot;
  if (!snapshot) return;
  let downloads = snapshot.downloads;
  for (const task of tasks) {
    downloads = downloads.some((row) => row.id === task.id)
      ? downloads.map((row) => (row.id === task.id ? task : row))
      : [task, ...downloads];
  }
  useApp.setState({ snapshot: { ...snapshot, downloads } });
  for (const task of tasks) {
    if (task.state === "done") {
      state.toast("success", `${task.repo} 下载完成`);
      scheduleRefresh(500);
    } else if (task.state === "failed") {
      state.toast("error", task.error ?? `${task.repo} 下载失败`);
    }
  }
}

function queueDownload(task: DownloadTask) {
  pendingDownloads.set(task.id, task);
  if (task.state === "downloading") {
    if (downloadFlushTimer === null) {
      downloadFlushTimer = window.setTimeout(flushDownloads, DOWNLOAD_FLUSH_MS);
    }
    return;
  }
  // 暂停、完成、失败这类状态变化立即生效，进度分块才合并。
  if (downloadFlushTimer !== null) {
    window.clearTimeout(downloadFlushTimer);
    downloadFlushTimer = null;
  }
  flushDownloads();
}

function scheduleRefresh(delay: number) {
  if (refreshTimer !== null) window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    void useApp.getState().refresh();
  }, delay);
}

function replaceMessage(
  conversation: ChatMessage[],
  message: ChatMessage,
): ChatMessage[] {
  const index = conversation.findIndex((row) => row.id === message.id);
  if (index < 0) return [...conversation, message];
  const next = conversation.slice();
  next[index] = message;
  return next;
}

/// 空会话只是「新建对话」的草稿：后端保留它以便继续发送，但侧栏、会话数与
/// 用量统计都不该把它当成一段历史。首条消息落盘后它才出现在列表里。
export function threadHasContent(thread: ChatThread): boolean {
  return thread.messages.length > 0;
}

function appendMessage(
  conversation: ChatMessage[],
  message: ChatMessage,
): ChatMessage[] {
  if (conversation.some((row) => row.id === message.id)) return conversation;
  return [...conversation, message];
}

function patchThread(
  threads: ChatThread[],
  threadId: string,
  message: ChatMessage,
): ChatThread[] {
  return threads.map((thread) =>
    thread.id === threadId
      ? {
          ...thread,
          updatedAt: Date.now() / 1000,
          messages: replaceMessage(thread.messages, message),
        }
      : thread,
  );
}

function engineById(
  snapshot: AppSnapshot | null,
  id: string,
): EngineView | undefined {
  return snapshot?.engines.find((engine) => engine.id === id);
}

/// Image models are a drawing capability, never chat weights. Keep them out of
/// every fallback so the composer never binds a conversation to an image model.
function chooseModel(engine: EngineView | undefined): string | null {
  if (!engine) return null;
  const usable = (id: string | null | undefined) =>
    id && !isImageModel(engine.models.find((row) => row.id === id)) ? id : null;
  return (
    usable(engine.runtime.model) ??
    usable(engine.lastModel) ??
    engine.models.find((row) => !isImageModel(row))?.id ??
    null
  );
}

function validWorkspaceId(
  workspaces: Workspace[],
  id: string | null | undefined,
): string | null {
  if (!id) return null;
  return workspaces.some((workspace) => workspace.path === id) ? id : null;
}

function resolveWorkspaceForChat(
  chat: ChatSnapshot,
  workspaces: Workspace[],
  fallback: string | null,
): string | null {
  const active = chat.threads.find((thread) => thread.id === chat.activeThreadId);
  if (active) {
    return validWorkspaceId(workspaces, active.workspaceId);
  }
  return validWorkspaceId(workspaces, fallback);
}

export const useApp = create<AppStore>((set, get) => ({
  snapshot: null,
  logs: [],
  page: "overview",
  loading: true,
  fatal: null,
  selectedEngine: null,
  selectedModel: null,
  switchingModel: null,
  liveDecodeTps: null,
  streaming: {},
  chatPhase: null,
  speechPlayback: null,
  toasts: [],
  pendingApproval: null,
  fullscreenMode: "none",
  sidebarCollapsed: false,
  activeWorkspaceId: null,
  composerDraft: "",
  logsPaused: false,
  modelSquareOpen: false,
  pluginsTab: "plugins",
  settingsSection: "general",
  commandPaletteOpen: false,
  browser: {
    exists: false,
    url: "",
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  },
  browserFollow: localStorage.getItem("flashcat.browser.follow") !== "0",
  browserDockOpen: localStorage.getItem("flashcat.browser.dock") === "1",
  missions: [],
  missionPanelOpen: false,

  init: async () => {
    if (initialized) return;
    initialized = true;
    await Promise.all([
      on<Payloads["engine://status"]>("engine://status", ({ engineId, runtime }) => {
        const { snapshot, selectedEngine, switchingModel } = get();
        if (!snapshot) return;
        const helperEngineId = engineId.endsWith(IMAGE_SLOT_SUFFIX)
          ? engineId.slice(0, -IMAGE_SLOT_SUFFIX.length)
          : null;
        const targetEngineId = helperEngineId ?? engineId;
        const engines = snapshot.engines.map((engine) => {
          if (engine.id !== targetEngineId) return engine;
          if (helperEngineId) {
            // A helper-only event must not replace the visible text runtime;
            // it only refreshes the remembered image model.
            return {
              ...engine,
              imageModel: runtime.model ?? engine.imageModel,
            };
          }
          return {
            ...engine,
            runtime,
            imageModel:
              runtime.auxiliary && runtime.model
                ? runtime.model
                : engine.imageModel,
          };
        });
        let selectedModel = get().selectedModel;
        const activeState =
          runtime.state === "starting" ||
          runtime.state === "loading" ||
          runtime.state === "ready";
        if (
          activeState &&
          selectedEngine === engineId &&
          Boolean(runtime.model) &&
          (!switchingModel ||
            switchingModel.engineId !== engineId ||
            switchingModel.model === runtime.model)
        ) {
          selectedModel = runtime.model;
        }
        set({
          snapshot: { ...snapshot, engines },
          selectedModel,
        });
      }),
      on<Payloads["log://line"]>("log://line", (line) => {
        pendingLogs.push(line);
        if (logFlushTimer === null) {
          logFlushTimer = window.setTimeout(flushLogs, LOG_FLUSH_MS);
        }
      }),
      on<Payloads["logs://cleared"]>("logs://cleared", ({ source }) => {
        if (logFlushTimer !== null) {
          window.clearTimeout(logFlushTimer);
          logFlushTimer = null;
        }
        pendingLogs = [];
        const { logs } = get();
        set({
          logs: source ? logs.filter((line) => line.source !== source) : [],
        });
      }),
      on<Payloads["chat://start"]>("chat://start", (payload) => {
        clearPendingDelta(payload.turnId);
        const { snapshot, streaming } = get();
        if (!snapshot) return;
        const conversation = appendMessage(
          appendMessage(snapshot.chat.conversation, payload.user),
          payload.assistant,
        );
        const threads = snapshot.chat.threads.some(
          (thread) => thread.id === payload.threadId,
        )
          ? snapshot.chat.threads.map((thread) =>
              thread.id === payload.threadId
                ? {
                    ...thread,
                    messages: appendMessage(
                      appendMessage(thread.messages, payload.user),
                      payload.assistant,
                    ),
                  }
                : thread,
            )
          : [
              {
                id: payload.threadId,
                title:
                  payload.user.content.trim().slice(0, 28) || "新对话",
                updatedAt: Date.now() / 1000,
                pinnedAt: null,
                workspaceId: payload.workspaceId ?? null,
                personaId: payload.personaId ?? null,
                voiceReplies: payload.voiceReplies ?? false,
                memoryEnabled: true,
                permissionMode: payload.permissionMode ?? "default",
                messages: [payload.user, payload.assistant],
              },
              ...snapshot.chat.threads,
            ];
        set({
          snapshot: {
            ...snapshot,
            chat: {
              ...snapshot.chat,
              activeThreadId: payload.threadId,
              conversation,
              threads,
            },
          },
          streaming: {
            ...streaming,
            [payload.turnId]: {
              threadId: payload.threadId,
              turnId: payload.turnId,
              content: "",
              reasoning: "",
              toolCalls: [],
              tools: [],
              speech: [],
              kind: payload.kind ?? "chat",
              startedAt: Date.now(),
              firstTokenAt: null,
            },
          },
        });
      }),
      on<Payloads["chat://delta"]>("chat://delta", (payload) => {
        const current = get().streaming[payload.turnId];
        if (!current) return;
        const hasOutput =
          payload.content.length > 0 || payload.reasoning.length > 0;
        const existing = pendingDeltas.get(payload.turnId);
        if (existing) {
          if (payload.content) existing.content += payload.content;
          if (payload.reasoning) existing.reasoning += payload.reasoning;
          if (payload.toolCalls.length) existing.toolCalls = payload.toolCalls;
          if (existing.firstTokenAt === null && hasOutput) {
            existing.firstTokenAt = Date.now();
          }
        } else {
          pendingDeltas.set(payload.turnId, {
            content: payload.content,
            reasoning: payload.reasoning,
            toolCalls: payload.toolCalls,
            firstTokenAt: hasOutput ? Date.now() : null,
          });
        }
        scheduleDeltaFlush();
      }),
      on<Payloads["chat://tool"]>("chat://tool", (payload) => {
        flushPendingDeltas();
        const { streaming } = get();
        const current = streaming[payload.turnId];
        if (!current) return;
        const existing = current.tools.find((tool) => tool.callId === payload.call.id);
        const next = existing
          ? current.tools.map((tool) =>
              tool.callId === payload.call.id
                ? {
                    ...tool,
                    status: payload.status,
                    result: payload.result ?? tool.result,
                    arguments: payload.call.arguments || tool.arguments,
                  }
                : tool,
            )
          : [
              ...current.tools,
              {
                callId: payload.call.id,
                name: payload.call.name,
                arguments: payload.call.arguments,
                status: payload.status,
                result: payload.result,
              },
            ];
        set({
          streaming: {
            ...streaming,
            [payload.turnId]: { ...current, tools: next },
          },
        });
      }),
      on<Payloads["tool://approval"]>("tool://approval", (payload) => {
        set({ pendingApproval: payload });
      }),
      on<Payloads["browser://state"]>("browser://state", (payload) => {
        set({ browser: payload });
      }),
      on<Payloads["browser://activity"]>("browser://activity", (payload) => {
        const state = get();
        if (!payload.url) return;
        // 用户没有关掉跟随、也没有弹窗遮住时，把右侧浏览器栏展开。
        if (
          state.browserFollow &&
          !state.browserDockOpen &&
          !state.pendingApproval &&
          !state.commandPaletteOpen
        ) {
          // 自动展开只属于当前会话，不写 localStorage：用户没有主动开过侧栏
          // 的话，下次启动仍然保持清爽。
          set({ browserDockOpen: true });
        }
      }),
      on<Mission>("mission://state", (mission) => {
        const { missions } = get();
        set({
          missions: sortMissions([
            mission,
            ...missions.filter((row) => row.id !== mission.id),
          ]),
        });
      }),
      on<Payloads["chat://done"]>("chat://done", (payload) => {
        clearPendingDelta(payload.turnId);
        const { snapshot, streaming } = get();
        if (!snapshot) return;
        const nextStreaming = { ...streaming };
        delete nextStreaming[payload.turnId];
        set({
          snapshot: {
            ...snapshot,
            chat: {
              ...snapshot.chat,
              conversation: replaceMessage(
                snapshot.chat.conversation,
                payload.message,
              ),
              threads: patchThread(
                snapshot.chat.threads,
                payload.threadId,
                payload.message,
              ),
            },
          },
          streaming: nextStreaming,
          liveDecodeTps:
            Object.keys(nextStreaming).length === 0 ? null : get().liveDecodeTps,
          chatPhase: null,
          pendingApproval:
            get().pendingApproval?.turnId === payload.turnId
              ? null
              : get().pendingApproval,
        });
        if (payload.interrupted) {
          get().toast("info", "已停止生成");
        }
        scheduleRefresh(600);
      }),
      on<Payloads["chat://error"]>("chat://error", (payload) => {
        clearPendingDelta(payload.turnId);
        const { snapshot, streaming } = get();
        if (!snapshot) return;
        const nextStreaming = { ...streaming };
        delete nextStreaming[payload.turnId];
        set({
          snapshot: {
            ...snapshot,
            chat: {
              ...snapshot.chat,
              conversation: replaceMessage(
                snapshot.chat.conversation,
                payload.assistant,
              ),
              threads: patchThread(
                snapshot.chat.threads,
                payload.threadId,
                payload.assistant,
              ),
            },
          },
          streaming: nextStreaming,
          liveDecodeTps:
            Object.keys(nextStreaming).length === 0 ? null : get().liveDecodeTps,
          chatPhase: null,
          pendingApproval:
            get().pendingApproval?.turnId === payload.turnId
              ? null
              : get().pendingApproval,
        });
        get().toast("error", payload.message);
      }),
      on<Payloads["chat://phase"]>("chat://phase", (payload) => {
        set({
          chatPhase: {
            threadId: payload.threadId,
            turnId: payload.turnId,
            phase: payload.phase,
          },
        });
      }),
      on<Payloads["speech://state"]>("speech://state", ({ path, playing }) => {
        if (playing) {
          set({ speechPlayback: { path, playing: true } });
          return;
        }
        // A stale "ended" from the previous message must not clear the next
        // voice bubble that already started.
        if (get().speechPlayback?.path === path) {
          set({ speechPlayback: null });
        }
      }),
      on<Payloads["chat://speech"]>("chat://speech", (payload) => {
        const { streaming } = get();
        const current = streaming[payload.turnId];
        if (!current) return;
        if (current.speech.some((chunk) => chunk.path === payload.path)) return;
        set({
          streaming: {
            ...streaming,
            [payload.turnId]: {
              ...current,
              speech: [...current.speech, { path: payload.path, note: payload.note }],
            },
          },
        });
      }),
      on<Payloads["chat://threads"]>("chat://threads", (chat) => {
        const { snapshot, streaming } = get();
        if (!snapshot) return;
        // Never clobber a live placeholder with an older persisted copy.
        const live = Object.values(streaming).some(
          (stream) => stream.threadId === chat.activeThreadId,
        );
        if (live) {
          set({
            snapshot: {
              ...snapshot,
              chat: { ...snapshot.chat, threads: chat.threads },
            },
          });
        } else {
          set({ snapshot: { ...snapshot, chat } });
        }
      }),
      on<Payloads["download://progress"]>("download://progress", (task) => {
        queueDownload(task);
      }),
      on<Payloads["settings://changed"]>("settings://changed", (settings) => {
        const { snapshot } = get();
        if (!snapshot) return;
        set({ snapshot: { ...snapshot, settings } });
      }),
      on<Payloads["models://changed"]>("models://changed", () => {
        scheduleRefresh(250);
      }),
      on<Payloads["plugins://changed"]>("plugins://changed", async () => {
        const plugins = await api.plugins();
        const { snapshot } = get();
        if (!snapshot) return;
        set({ snapshot: { ...snapshot, plugins } });
      }),
      on<Payloads["workspaces://changed"]>("workspaces://changed", (workspaces) => {
        const { snapshot, activeWorkspaceId } = get();
        if (!snapshot) return;
        set({
          snapshot: { ...snapshot, workspaces },
          activeWorkspaceId: validWorkspaceId(workspaces, activeWorkspaceId),
        });
      }),
      on<Payloads["tray://copy-gateway"]>("tray://copy-gateway", async (base) => {
        const ok = await copyText(base || `http://127.0.0.1:${get().snapshot?.settings.gatewayPort ?? 9000}/v1`);
        if (ok) get().toast("success", "网关地址已复制");
      }),
      on<Payloads["engine://active"]>("engine://active", ({ engineId }) => {
        const { snapshot } = get();
        if (!snapshot) return;
        set({
          snapshot: {
            ...snapshot,
            activeEngine: engineId,
            engines: snapshot.engines.map((engine) => ({
              ...engine,
              active: engine.id === engineId,
            })),
          },
          selectedEngine: engineId,
          selectedModel: chooseModel(engineById(snapshot, engineId)),
        });
      }),
      on<Payloads["metrics://live"]>("metrics://live", ({ liveTps }) => {
        set({ liveDecodeTps: liveTps > 0.05 ? liveTps : null });
      }),
      on<Payloads["window://fullscreen-mode"]>(
        "window://fullscreen-mode",
        (fullscreenMode) => {
          set({ fullscreenMode });
        },
      ),
      on<Payloads["memory://changed"]>("memory://changed", (memories) => {
        const { snapshot } = get();
        if (!snapshot) return;
        set({ snapshot: { ...snapshot, memories } });
      }),
      on<Payloads["personas://changed"]>("personas://changed", (personas) => {
        const { snapshot } = get();
        if (!snapshot) return;
        set({ snapshot: { ...snapshot, personas } });
      }),
      on<Payloads["voices://changed"]>("voices://changed", (voices) => {
        const { snapshot } = get();
        if (!snapshot) return;
        set({ snapshot: { ...snapshot, voices } });
      }),
      on<Payloads["memory://captured"]>("memory://captured", ({ items }) => {
        if (!items.length) return;
        if (items.length === 1) {
          const text = items[0].content.trim();
          const preview = text.length > 28 ? `${text.slice(0, 28)}…` : text;
          get().toast("info", `已记住：${preview}`);
        } else {
          get().toast("info", `已记住 ${items.length} 条新点滴`);
        }
      }),
    ]);

    void api
      .fullscreenMode()
      .then((fullscreenMode) => set({ fullscreenMode }))
      .catch(() => undefined);
    void api
      .browserState()
      .then((browser) => set({ browser }))
      .catch(() => undefined);
    void api
      .missions()
      .then((missions) => set({ missions: sortMissions(missions) }))
      .catch(() => undefined);

    try {
      const snapshot = await api.bootstrap();
      const active =
        snapshot.activeEngine ??
        snapshot.engines.find((engine) => engine.installed)?.id ??
        snapshot.engines[0]?.id ??
        null;
      const engine = engineById(snapshot, active ?? "");
      const page =
        (snapshot.settings.lastPage as PageId | undefined) ?? "overview";
      set({
        snapshot,
        logs: snapshot.logs,
        loading: false,
        selectedEngine: active,
        selectedModel: chooseModel(engine),
        page: validPage(page) ? page : "overview",
        sidebarCollapsed: !snapshot.settings.sidebarVisible,
        activeWorkspaceId: resolveWorkspaceForChat(
          snapshot.chat,
          snapshot.workspaces,
          null,
        ),
      });
    } catch (error) {
      set({ loading: false, fatal: errorMessage(error) });
    }
  },

  refresh: async () => {
    try {
      const snapshot = await api.refresh();
      const { selectedEngine, selectedModel, activeWorkspaceId } = get();
      const engine =
        engineById(snapshot, selectedEngine ?? "") ??
        engineById(snapshot, snapshot.activeEngine ?? "") ??
        snapshot.engines.find((row) => row.installed);
      const model =
        (engine?.models.some(
          (row) => row.id === selectedModel && !isImageModel(row),
        )
          ? selectedModel
          : null) ?? chooseModel(engine);
      set({
        snapshot,
        selectedEngine: engine?.id ?? null,
        selectedModel: model,
        activeWorkspaceId: resolveWorkspaceForChat(
          snapshot.chat,
          snapshot.workspaces,
          activeWorkspaceId,
        ),
      });
    } catch (error) {
      get().toast("error", errorMessage(error));
    }
  },

  setBrowserFollow: (follow) => {
    localStorage.setItem("flashcat.browser.follow", follow ? "1" : "0");
    set({ browserFollow: follow });
  },

  setBrowserDockOpen: (open) => {
    localStorage.setItem("flashcat.browser.dock", open ? "1" : "0");
    set({ browserDockOpen: open });
  },

  setMissions: (missions) => set({ missions: sortMissions(missions) }),

  upsertMission: (mission) => {
    const { missions } = get();
    set({
      missions: sortMissions([
        mission,
        ...missions.filter((row) => row.id !== mission.id),
      ]),
    });
  },

  setMissionPanelOpen: (open) => set({ missionPanelOpen: open }),

  setPage: (page) => {
    const { snapshot, page: current } = get();
    if (current === page) return;
    set({ page });
    if (!snapshot) return;
    // 本地立即更新，保证设置页看到的是当前页；落盘去抖，连点菜单不再触发一串写盘。
    const settings = { ...snapshot.settings, lastPage: page };
    set({ snapshot: { ...snapshot, settings } });
    if (lastPageTimer !== null) window.clearTimeout(lastPageTimer);
    lastPageTimer = window.setTimeout(() => {
      lastPageTimer = null;
      const latest = get().snapshot;
      if (!latest) return;
      void api
        .updateSettings({ ...latest.settings, lastPage: page })
        .catch(() => undefined);
    }, 500);
  },

  setPluginsTab: (tab) => set({ pluginsTab: tab }),

  selectEngine: (engineId, model) => {
    const { snapshot } = get();
    if (!snapshot) return;
    const engine = engineById(snapshot, engineId);
    set({
      selectedEngine: engineId,
      selectedModel: model ?? chooseModel(engine),
    });
  },

  selectModel: (model) => set({ selectedModel: model }),

  switchModel: async (engineId, model) => {
    const { snapshot, streaming } = get();
    if (!snapshot) return;
    if (Object.keys(streaming).length > 0) {
      get().toast("warning", "正在生成，先停止再切换模型");
      return;
    }
    const targetEngine = engineById(snapshot, engineId);
    if (!targetEngine) return;

    // Image models are a drawing capability, not chat weights. Picking one only
    // records the default the `generate_images` tool should use; the chat model
    // and its resident weights stay untouched.
    if (isImageModel(targetEngine.models.find((row) => row.id === model))) {
      try {
        await api.setImageModel(engineId, model);
        get().toast("success", `${shortModel(model)} 已设为默认画图模型`);
      } catch (error) {
        get().toast("error", errorMessage(error));
      }
      return;
    }

    set({
      selectedEngine: engineId,
      selectedModel: model,
    });

    if (
      targetEngine.runtime.state === "ready" &&
      targetEngine.runtime.model === model
    ) {
      return;
    }

    const generation = ++switchGeneration;
    const anyActive = snapshot.engines.some(
      (row) =>
        row.runtime.state === "ready" ||
        row.runtime.state === "starting" ||
        row.runtime.state === "loading",
    );
    if (anyActive || targetEngine.runtime.state === "ready") {
      get().toast("info", `正在切换到 ${shortModel(model)}`);
    } else {
      get().toast("info", `${targetEngine.name} 正在启动 ${shortModel(model)}`);
    }
    set({ switchingModel: { engineId, model } });

    try {
      await api.switchModel(engineId, model);
      if (switchGeneration === generation) {
        set({ switchingModel: null });
        get().toast("success", `${shortModel(model)} 已就绪`);
      }
    } catch (error) {
      if (switchGeneration === generation) {
        set({ switchingModel: null });
        get().toast("error", errorMessage(error));
      }
    }
  },

  setSidebarCollapsed: (collapsed) => {
    const { snapshot } = get();
    set({ sidebarCollapsed: collapsed });
    if (snapshot) {
      const settings = { ...snapshot.settings, sidebarVisible: !collapsed };
      set({ snapshot: { ...snapshot, settings } });
      void api.updateSettings(settings).catch(() => undefined);
    }
  },

  setFullscreenMode: (fullscreenMode) => set({ fullscreenMode }),

  setActiveWorkspaceId: (id) => {
    const { snapshot } = get();
    if (!snapshot) {
      set({ activeWorkspaceId: id });
      return;
    }
    set({ activeWorkspaceId: validWorkspaceId(snapshot.workspaces, id) });
  },

  updateSettings: async (patch) => {
    const { snapshot } = get();
    if (!snapshot) return;
    const next = { ...snapshot.settings, ...patch };
    set({ snapshot: { ...snapshot, settings: next } });
    try {
      const saved = await api.updateSettings(next);
      const current = get().snapshot;
      if (current) set({ snapshot: { ...current, settings: saved } });
    } catch (error) {
      get().toast("error", errorMessage(error));
    }
  },

  send: async (
    text,
    images = [],
    useMemory,
    personaId,
    voiceReplies,
    permissionMode,
  ) => {
    const { snapshot, selectedEngine, selectedModel, activeWorkspaceId } = get();
    if (!snapshot || !selectedEngine) {
      get().toast("warning", "先选择一个引擎");
      return false;
    }
    if (!selectedModel) {
      get().toast("warning", "先下载或选择一个模型");
      return false;
    }
    const workspaceId = resolveWorkspaceForChat(
      snapshot.chat,
      snapshot.workspaces,
      activeWorkspaceId,
    );
    try {
      const receipt = await api.sendMessage({
        engine: selectedEngine,
        model: selectedModel,
        text,
        images,
        workspaceId,
        useMemory: useMemory ?? snapshot.settings.memoryEnabled,
        personaId: personaId ?? null,
        voiceReplies,
        permissionMode,
      });
      const current = get().snapshot;
      if (current) {
        const exists = current.chat.threads.some(
          (thread) => thread.id === receipt.threadId,
        );
        const threads = exists
          ? current.chat.threads.map((thread) =>
              thread.id === receipt.threadId
                ? {
                    ...thread,
                    personaId: receipt.personaId ?? thread.personaId ?? null,
                    voiceReplies: voiceReplies ?? thread.voiceReplies,
                    permissionMode: permissionMode ?? thread.permissionMode,
                    messages: appendMessage(
                      appendMessage(thread.messages, receipt.user),
                      receipt.assistant,
                    ),
                  }
                : thread,
            )
          : [
              {
                id: receipt.threadId,
                title: receipt.user.content.slice(0, 28) || "新对话",
                updatedAt: Date.now() / 1000,
                pinnedAt: null,
                workspaceId: receipt.workspaceId ?? workspaceId ?? null,
                personaId: receipt.personaId ?? personaId ?? null,
                voiceReplies: voiceReplies ?? false,
                memoryEnabled: true,
                permissionMode: permissionMode ?? "default",
                messages: [receipt.user, receipt.assistant],
              },
              ...current.chat.threads,
            ];
        const streaming = get().streaming;
        set({
          snapshot: {
            ...current,
            chat: {
              ...current.chat,
              activeThreadId: receipt.threadId,
              conversation: appendMessage(
                appendMessage(current.chat.conversation, receipt.user),
                receipt.assistant,
              ),
              threads,
            },
          },
          streaming: {
            ...streaming,
            [receipt.turnId]: {
              threadId: receipt.threadId,
              turnId: receipt.turnId,
              content: "",
              reasoning: "",
              toolCalls: [],
              tools: [],
              speech: [],
              kind: "chat",
              startedAt: Date.now(),
              firstTokenAt: null,
            },
          },
        });
      }
      return true;
    } catch (error) {
      get().toast("error", errorMessage(error));
      return false;
    }
  },

  generateVideo: async (prompt, images = []) => {
    const { snapshot, selectedEngine, selectedModel, activeWorkspaceId } = get();
    if (!snapshot || !selectedEngine || !selectedModel) {
      get().toast("warning", "先选择一个视频模型");
      return false;
    }
    const workspaceId = resolveWorkspaceForChat(
      snapshot.chat,
      snapshot.workspaces,
      activeWorkspaceId,
    );
    try {
      const receipt = await api.generateVideo({
        engine: selectedEngine,
        model: selectedModel,
        prompt,
        images,
        workspaceId,
      });
      const current = get().snapshot;
      if (current) {
        const exists = current.chat.threads.some(
          (thread) => thread.id === receipt.threadId,
        );
        const threads = exists
          ? current.chat.threads.map((thread) =>
              thread.id === receipt.threadId
                ? {
                    ...thread,
                    messages: appendMessage(
                      appendMessage(thread.messages, receipt.user),
                      receipt.assistant,
                    ),
                  }
                : thread,
            )
          : [
              {
                id: receipt.threadId,
                title: receipt.user.content.slice(0, 28) || "新对话",
                updatedAt: Date.now() / 1000,
                pinnedAt: null,
                workspaceId: receipt.workspaceId ?? workspaceId ?? null,
                personaId: receipt.personaId ?? null,
                voiceReplies: false,
                memoryEnabled: true,
                permissionMode: "default" as const,
                messages: [receipt.user, receipt.assistant],
              },
              ...current.chat.threads,
            ];
        set({
          snapshot: {
            ...current,
            chat: {
              ...current.chat,
              activeThreadId: receipt.threadId,
              conversation: appendMessage(
                appendMessage(current.chat.conversation, receipt.user),
                receipt.assistant,
              ),
              threads,
            },
          },
          streaming: {
            ...get().streaming,
            [receipt.turnId]: {
              threadId: receipt.threadId,
              turnId: receipt.turnId,
              content: "",
              reasoning: "",
              toolCalls: [],
              tools: [],
              speech: [],
              kind: "video",
              startedAt: Date.now(),
              firstTokenAt: null,
            },
          },
        });
      }
      return true;
    } catch (error) {
      get().toast("error", errorMessage(error));
      return false;
    }
  },

  stop: async (turnId) => {
    try {
      await api.stopMessage(turnId);
    } catch (error) {
      get().toast("error", errorMessage(error));
    }
  },

  toast: (kind, message) => {
    const text = message.trim();
    if (!text) return;
    const duration = TOAST_DURATIONS[kind];
    const now = Date.now();
    const current = get().toasts;
    const existing = current.find(
      (toast) => !toast.leaving && toast.kind === kind && toast.message === text,
    );

    if (existing) {
      const updated: Toast = {
        ...existing,
        duration,
        count: existing.count + 1,
        createdAt: now,
      };
      set({
        toasts: [updated, ...current.filter((toast) => toast.id !== existing.id)],
      });
      scheduleToastTimer(existing.id, duration);
      return;
    }

    const id = `${now}-${Math.random().toString(16).slice(2)}`;
    const nextToast: Toast = {
      id,
      kind,
      message: text,
      duration,
      count: 1,
      createdAt: now,
    };
    const nextToasts = [nextToast, ...current];
    set({ toasts: nextToasts });
    scheduleToastTimer(id, duration);

    const activeToasts = nextToasts.filter((toast) => !toast.leaving);
    for (const extra of activeToasts.slice(MAX_VISIBLE_TOASTS)) {
      get().dismissToast(extra.id);
    }
  },

  dismissToast: (id) => {
    clearToastTimer(id);
    const current = get().toasts;
    const target = current.find((toast) => toast.id === id);
    if (!target) return;
    const reduced =
      typeof document !== "undefined" &&
      (document.documentElement.classList.contains("reduce-motion") ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (target.leaving || reduced) {
      const next = current.filter((toast) => toast.id !== id);
      if (next.every((toast) => toast.leaving)) {
        toastsPaused = false;
      }
      set({ toasts: next });
      return;
    }
    const leavingList = current.map((toast) =>
      toast.id === id ? { ...toast, leaving: true } : toast,
    );
    if (leavingList.every((toast) => toast.leaving)) {
      toastsPaused = false;
    }
    set({ toasts: leavingList });
    window.setTimeout(() => {
      const remaining = get().toasts.filter((toast) => toast.id !== id);
      if (remaining.every((toast) => toast.leaving)) {
        toastsPaused = false;
      }
      set({ toasts: remaining });
    }, TOAST_EXIT_MS);
  },

  pauseToasts: () => {
    if (toastsPaused) return;
    toastsPaused = true;
    const now = Date.now();
    for (const entry of toastTimers.values()) {
      if (entry.timer !== null) {
        window.clearTimeout(entry.timer);
        entry.remaining = Math.max(
          TOAST_RESUME_MIN_MS,
          entry.remaining - (now - entry.startedAt),
        );
        entry.timer = null;
      }
    }
  },

  resumeToasts: () => {
    if (!toastsPaused) return;
    toastsPaused = false;
    const activeIds = new Set(
      get()
        .toasts.filter((toast) => !toast.leaving)
        .map((toast) => toast.id),
    );
    const now = Date.now();
    for (const [id, entry] of toastTimers.entries()) {
      if (!activeIds.has(id)) {
        toastTimers.delete(id);
        continue;
      }
      entry.startedAt = now;
      entry.timer = window.setTimeout(
        () => useApp.getState().dismissToast(id),
        entry.remaining,
      );
    }
  },

  resolveApproval: async (approved) => {
    const pending = get().pendingApproval;
    if (!pending) return;
    set({ pendingApproval: null });
    try {
      await api.resolveToolApproval(pending.id, approved);
    } catch (error) {
      get().toast("error", errorMessage(error));
    }
  },

  setComposerDraft: (draft) => set({ composerDraft: draft }),

  setLogsPaused: (paused) => set({ logsPaused: paused }),

  setModelSquareOpen: (open) => set({ modelSquareOpen: open }),

  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),

  setSettingsSection: (settingsSection) => set({ settingsSection }),

  applyChat: (chat) => {
    const { snapshot, activeWorkspaceId } = get();
    if (!snapshot) return;
    set({
      snapshot: { ...snapshot, chat },
      activeWorkspaceId: resolveWorkspaceForChat(
        chat,
        snapshot.workspaces,
        activeWorkspaceId,
      ),
    });
  },

  startNewChat: async (workspaceId) => {
    const { snapshot, activeWorkspaceId } = get();
    let resolvedWorkspaceId: string | null;
    if (workspaceId === undefined) {
      const sidebarActive = Boolean(findActiveSidebarPlugin(snapshot?.plugins));
      const activeThread = snapshot?.chat.threads.find(
        (thread) => thread.id === snapshot.chat.activeThreadId,
      );
      resolvedWorkspaceId = sidebarActive
        ? validWorkspaceId(
            snapshot?.workspaces ?? [],
            activeThread?.workspaceId ?? activeWorkspaceId,
          )
        : null;
    } else {
      resolvedWorkspaceId = workspaceId;
    }
    try {
      const chat = await api.newChat(resolvedWorkspaceId);
      get().applyChat(chat);
      set({ page: "chat" });
      requestAnimationFrame(() =>
        window.dispatchEvent(new Event("flashcat:focus-composer")),
      );
    } catch (error) {
      get().toast("error", errorMessage(error));
    }
  },

  selectPageForThread: async (threadId) => {
    const chat = await api.openChat(threadId);
    get().applyChat(chat);
    set({ page: "chat" });
  },
}));

function validPage(page: string): page is PageId {
  return [
    "chat",
    "gallery",
    "memory",
    "overview",
    "models",
    "engines",
    "logs",
    "settings",
    "plugins",
  ].includes(page);
}
