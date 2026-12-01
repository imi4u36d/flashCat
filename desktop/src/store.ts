// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { create } from "zustand";

import { api, errorMessage, on } from "./lib/api";
import { copyText } from "./lib/format";
import type {
  AppSnapshot,
  ApprovalRequest,
  ChatMessage,
  ChatSnapshot,
  ChatThread,
  DownloadTask,
  EngineView,
  LogLine,
  PageId,
  RuntimeView,
  Settings,
  ToolActivity,
  ToolCall,
} from "./lib/types";

export interface StreamState {
  threadId: string;
  turnId: string;
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  tools: ToolActivity[];
  kind: "chat" | "image" | "video";
  startedAt: number;
  firstTokenAt: number | null;
}

export interface Toast {
  id: string;
  kind: "info" | "success" | "warning" | "error";
  message: string;
  leaving?: boolean;
}

interface Payloads {
  "engine://status": { engineId: string; runtime: RuntimeView };
  "log://line": LogLine;
  "logs://cleared": { source: string | null };
  "chat://start": {
    threadId: string;
    turnId: string;
    user: ChatMessage;
    assistant: ChatMessage;
    engine: string;
    model: string;
    kind?: "chat" | "image" | "video";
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
  "chat://tool": {
    threadId: string;
    turnId: string;
    call: ToolCall;
    status: "running" | "done";
    result?: string;
  };
  "tool://approval": ApprovalRequest;
  "download://progress": DownloadTask;
  "settings://changed": Settings;
  "models://changed": { engine: string; model?: string };
  "plugins://changed": { id: string; enabled: boolean };
  "engine://active": { engineId: string };
  "tray://copy-gateway": string;
}

interface AppStore {
  snapshot: AppSnapshot | null;
  page: PageId;
  loading: boolean;
  fatal: string | null;
  selectedEngine: string | null;
  selectedModel: string | null;
  streaming: Record<string, StreamState>;
  chatPhase: { threadId: string; turnId: string; phase: string } | null;
  toasts: Toast[];
  pendingApproval: ApprovalRequest | null;
  sidebarCollapsed: boolean;
  composerDraft: string;
  logsPaused: boolean;
  modelSquareOpen: boolean;
  commandPaletteOpen: boolean;
  init: () => Promise<void>;
  refresh: () => Promise<void>;
  setPage: (page: PageId) => void;
  selectEngine: (engine: string, model?: string | null) => void;
  selectModel: (model: string) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  send: (text: string, images?: string[]) => Promise<boolean>;
  generateImage: (prompt: string, images?: string[]) => Promise<boolean>;
  generateVideo: (prompt: string, images?: string[]) => Promise<boolean>;
  stop: (turnId: string) => Promise<void>;
  toast: (kind: Toast["kind"], message: string) => void;
  dismissToast: (id: string) => void;
  resolveApproval: (approved: boolean) => Promise<void>;
  setComposerDraft: (draft: string) => void;
  setLogsPaused: (paused: boolean) => void;
  setModelSquareOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  applyChat: (chat: ChatSnapshot) => void;
  selectPageForThread: (threadId: string) => Promise<void>;
}

let initialized = false;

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

function chooseModel(engine: EngineView | undefined): string | null {
  if (!engine) return null;
  if (engine.runtime.model) return engine.runtime.model;
  if (engine.lastModel) return engine.lastModel;
  return engine.models[0]?.id ?? null;
}

export const useApp = create<AppStore>((set, get) => ({
  snapshot: null,
  page: "overview",
  loading: true,
  fatal: null,
  selectedEngine: null,
  selectedModel: null,
  streaming: {},
  chatPhase: null,
  toasts: [],
  pendingApproval: null,
  sidebarCollapsed: false,
  composerDraft: "",
  logsPaused: false,
  modelSquareOpen: false,
  commandPaletteOpen: false,

  init: async () => {
    if (initialized) return;
    initialized = true;
    await Promise.all([
      on<Payloads["engine://status"]>("engine://status", ({ engineId, runtime }) => {
        const { snapshot, selectedEngine } = get();
        if (!snapshot) return;
        const engines = snapshot.engines.map((engine) =>
          engine.id === engineId ? { ...engine, runtime } : engine,
        );
        let selectedModel = get().selectedModel;
        if (selectedEngine === engineId && runtime.model) {
          selectedModel = runtime.model;
        }
        set({
          snapshot: { ...snapshot, engines },
          selectedModel,
        });
      }),
      on<Payloads["log://line"]>("log://line", (line) => {
        const { snapshot } = get();
        if (!snapshot) return;
        const logs = [...snapshot.logs, line];
        if (logs.length > 2500) logs.splice(0, logs.length - 2500);
        set({ snapshot: { ...snapshot, logs } });
      }),
      on<Payloads["logs://cleared"]>("logs://cleared", ({ source }) => {
        const { snapshot } = get();
        if (!snapshot) return;
        set({
          snapshot: {
            ...snapshot,
            logs: source ? snapshot.logs.filter((line) => line.source !== source) : [],
          },
        });
      }),
      on<Payloads["chat://start"]>("chat://start", (payload) => {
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
                workspaceId: null,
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
              kind: payload.kind ?? "chat",
              startedAt: Date.now(),
              firstTokenAt: null,
            },
          },
        });
      }),
      on<Payloads["chat://delta"]>("chat://delta", (payload) => {
        const { streaming } = get();
        const current = streaming[payload.turnId];
        if (!current) return;
        const hasOutput =
          payload.content.length > 0 || payload.reasoning.length > 0;
        set({
          streaming: {
            ...streaming,
            [payload.turnId]: {
              ...current,
              content: current.content + payload.content,
              reasoning: current.reasoning + payload.reasoning,
              toolCalls: payload.toolCalls.length
                ? payload.toolCalls
                : current.toolCalls,
              firstTokenAt:
                current.firstTokenAt ??
                (hasOutput ? Date.now() : null),
            },
          },
        });
      }),
      on<Payloads["chat://tool"]>("chat://tool", (payload) => {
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
      on<Payloads["chat://done"]>("chat://done", (payload) => {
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
          chatPhase: null,
          pendingApproval:
            get().pendingApproval?.turnId === payload.turnId
              ? null
              : get().pendingApproval,
        });
        if (payload.interrupted) {
          get().toast("info", "已停止生成");
        }
        window.setTimeout(() => void get().refresh(), 600);
      }),
      on<Payloads["chat://error"]>("chat://error", (payload) => {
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
        const { snapshot } = get();
        if (!snapshot) return;
        const exists = snapshot.downloads.some((row) => row.id === task.id);
        const downloads = exists
          ? snapshot.downloads.map((row) => (row.id === task.id ? task : row))
          : [task, ...snapshot.downloads];
        set({ snapshot: { ...snapshot, downloads } });
        if (task.state === "done") {
          get().toast("success", `${task.repo} 下载完成`);
          window.setTimeout(() => void get().refresh(), 500);
        } else if (task.state === "failed") {
          get().toast("error", task.error ?? `${task.repo} 下载失败`);
        }
      }),
      on<Payloads["settings://changed"]>("settings://changed", (settings) => {
        const { snapshot } = get();
        if (!snapshot) return;
        set({ snapshot: { ...snapshot, settings } });
      }),
      on<Payloads["models://changed"]>("models://changed", () => {
        window.setTimeout(() => void get().refresh(), 250);
      }),
      on<Payloads["plugins://changed"]>("plugins://changed", async () => {
        const plugins = await api.plugins();
        const { snapshot } = get();
        if (!snapshot) return;
        set({ snapshot: { ...snapshot, plugins } });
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
    ]);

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
        loading: false,
        selectedEngine: active,
        selectedModel: chooseModel(engine),
        page: validPage(page) ? page : "overview",
        sidebarCollapsed: !snapshot.settings.sidebarVisible,
      });
    } catch (error) {
      set({ loading: false, fatal: errorMessage(error) });
    }
  },

  refresh: async () => {
    try {
      const snapshot = await api.refresh();
      const { selectedEngine, selectedModel } = get();
      const engine =
        engineById(snapshot, selectedEngine ?? "") ??
        engineById(snapshot, snapshot.activeEngine ?? "") ??
        snapshot.engines.find((row) => row.installed);
      const model =
        (engine?.models.some((row) => row.id === selectedModel)
          ? selectedModel
          : null) ?? chooseModel(engine);
      set({ snapshot, selectedEngine: engine?.id ?? null, selectedModel: model });
    } catch (error) {
      get().toast("error", errorMessage(error));
    }
  },

  setPage: (page) => {
    const { snapshot } = get();
    set({ page });
    if (snapshot) {
      const settings = { ...snapshot.settings, lastPage: page };
      set({ snapshot: { ...snapshot, settings } });
      void api.updateSettings(settings).catch(() => undefined);
    }
  },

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

  setSidebarCollapsed: (collapsed) => {
    const { snapshot } = get();
    set({ sidebarCollapsed: collapsed });
    if (snapshot) {
      const settings = { ...snapshot.settings, sidebarVisible: !collapsed };
      set({ snapshot: { ...snapshot, settings } });
      void api.updateSettings(settings).catch(() => undefined);
    }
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

  send: async (text, images = []) => {
    const { snapshot, selectedEngine, selectedModel } = get();
    if (!snapshot || !selectedEngine) {
      get().toast("warning", "先选择一个引擎");
      return false;
    }
    if (!selectedModel) {
      get().toast("warning", "先下载或选择一个模型");
      return false;
    }
    try {
      const receipt = await api.sendMessage({
        engine: selectedEngine,
        model: selectedModel,
        text,
        images,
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
                workspaceId: null,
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

  generateImage: async (prompt, images = []) => {
    const { snapshot, selectedEngine, selectedModel } = get();
    if (!snapshot || !selectedEngine || !selectedModel) {
      get().toast("warning", "先选择一个图像模型");
      return false;
    }
    try {
      const receipt = await api.generateImage({
        engine: selectedEngine,
        model: selectedModel,
        prompt,
        images,
        workspaceId:
          snapshot.chat.threads.find(
            (thread) => thread.id === snapshot.chat.activeThreadId,
          )?.workspaceId ?? null,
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
                workspaceId: null,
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
              kind: "image",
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
    const { snapshot, selectedEngine, selectedModel } = get();
    if (!snapshot || !selectedEngine || !selectedModel) {
      get().toast("warning", "先选择一个视频模型");
      return false;
    }
    try {
      const receipt = await api.generateVideo({
        engine: selectedEngine,
        model: selectedModel,
        prompt,
        images,
        workspaceId:
          snapshot.chat.threads.find(
            (thread) => thread.id === snapshot.chat.activeThreadId,
          )?.workspaceId ?? null,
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
                workspaceId: null,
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
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    set({ toasts: [...get().toasts, { id, kind, message }] });
    window.setTimeout(() => get().dismissToast(id), 4200);
  },

  dismissToast: (id) => {
    const current = get().toasts;
    const target = current.find((toast) => toast.id === id);
    if (!target) return;
    const reduced =
      typeof document !== "undefined" &&
      (document.documentElement.classList.contains("reduce-motion") ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (target.leaving || reduced) {
      set({ toasts: current.filter((toast) => toast.id !== id) });
      return;
    }
    set({
      toasts: current.map((toast) =>
        toast.id === id ? { ...toast, leaving: true } : toast,
      ),
    });
    window.setTimeout(() => {
      set({ toasts: get().toasts.filter((toast) => toast.id !== id) });
    }, 180);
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

  applyChat: (chat) => {
    const { snapshot } = get();
    if (!snapshot) return;
    set({ snapshot: { ...snapshot, chat } });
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
    "overview",
    "models",
    "engines",
    "logs",
    "settings",
    "plugins",
  ].includes(page);
}
