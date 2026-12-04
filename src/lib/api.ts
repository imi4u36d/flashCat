// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type {
  AppSnapshot,
  ChatSnapshot,
  DownloadTask,
  DraftOptions,
  EngineConfig,
  EngineView,
  GatewayView,
  LogLine,
  ModelRow,
  HubPage,
  HubRepo,
  PackIndexView,
  PackTaskView,
  UpstreamStatus,
  MetricsSnapshot,
  PluginView,
  Recommendation,
  RuntimeView,
  SendReceipt,
  Settings,
  SkillDetail,
  SkillView,
  ToolboxTool,
  ToolboxView,
  Tuning,
  Workspace,
} from "./types";

export type FullscreenMode = "none" | "native" | "immersive";

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    const message =
      typeof error === "string"
        ? error
        : error instanceof Error
          ? error.message
          : JSON.stringify(error);
    throw new Error(message);
  }
}

export const api = {
  bootstrap: () => call<AppSnapshot>("bootstrap"),
  refresh: () => call<AppSnapshot>("refresh"),
  appInfo: () =>
    call<{ version: string; supportDir: string; logsDir: string; startedAt: number }>(
      "app_info",
    ),

  updateSettings: (settings: Settings) =>
    call<Settings>("update_settings", { settings }),

  engines: () => call<EngineView[]>("engines"),
  refreshPacks: () => call<EngineView[]>("refresh_packs"),
  hubSearch: (args: {
    query: string;
    sort: string;
    format: string;
    page: number;
    source: string;
  }) => call<HubPage>("hub_search", args),
  hubRepo: (repo: string, source?: string) =>
    call<HubRepo>("hub_repo", { repo, source: source ?? null }),
  packIndex: (force = false) => call<PackIndexView>("pack_index", { force }),
  packTasks: () => call<PackTaskView[]>("pack_tasks"),
  checkUpstream: (force = false) =>
    call<UpstreamStatus[]>("check_upstream_updates", { force }),
  installPack: (engine: string, version: string) =>
    call<PackTaskView>("install_pack", { engine, version }),
  cancelPackInstall: (id: string) => call<void>("cancel_pack_install", { id }),
  removePack: (engine: string, version: string) =>
    call<void>("remove_pack", { engine, version }),
  startEngine: (engine: string, model?: string | null) =>
    call<RuntimeView>("start_engine", { engine, model: model ?? null }),
  stopEngine: (engine: string) => call<void>("stop_engine", { engine }),
  restartEngine: (engine: string, model?: string | null) =>
    call<RuntimeView>("restart_engine", { engine, model: model ?? null }),
  activateEngine: (engine: string, model?: string | null) =>
    call<RuntimeView>("activate_engine", { engine, model: model ?? null }),
  switchModel: (engine: string, model: string) =>
    call<RuntimeView>("switch_model", { engine, model }),
  updateEngineConfig: (patch: {
    engine: string;
    enabled?: boolean;
    autoStart?: boolean;
    port?: number;
    lastModel?: string;
    tuning?: Tuning;
    makeDefault?: boolean;
  }) => call<EngineView>("update_engine_config", patch),
  setEngineTuning: (engine: string, tuning: Tuning) =>
    call<EngineConfig>("set_engine_tuning", { engine, tuning }),
  recommendations: (engine: string) =>
    call<Recommendation[]>("engine_recommendations", { engine }),
  setDefaultEngine: (engine: string) =>
    call<void>("set_default_engine", { engine }),

  models: (engine: string) => call<ModelRow[]>("models", { engine }),
  allModels: () => call<ModelRow[]>("all_models"),
  deleteModel: (engine: string, model: string) =>
    call<void>("delete_model", { engine, model }),
  draftOptions: (engine: string, model: string) =>
    call<DraftOptions>("draft_options", { engine, model }),
  setDraftAssignment: (engine: string, model: string, choice: string) =>
    call<EngineView>("set_draft_assignment", { engine, model, choice }),

  downloadModel: (
    engine: string,
    repo: string,
    variant?: string | null,
    source?: string | null,
  ) =>
    call<DownloadTask>("download_model", {
      engine,
      repo,
      variant: variant ?? null,
      source: source ?? null,
    }),
  downloadSharedModel: (
    engines: string[],
    repo: string,
    variant?: string | null,
    source?: string | null,
  ) =>
    call<DownloadTask>("download_shared_model", {
      engines,
      repo,
      variant: variant ?? null,
      source: source ?? null,
    }),
  deleteSharedModel: (repo: string) =>
    call<void>("delete_shared_model", { repo }),
  sharedModels: () =>
    call<{ repo: string; engines: string[]; bytes: number }[]>("shared_models"),
  downloadTasks: () => call<DownloadTask[]>("download_tasks"),
  pauseDownload: (id: string) => call<void>("pause_download", { id }),
  resumeDownload: (id: string) => call<DownloadTask>("resume_download", { id }),
  cancelDownload: (id: string) => call<void>("cancel_download", { id }),
  removeDownload: (id: string) => call<void>("remove_download", { id }),

  metrics: () => call<MetricsSnapshot>("metrics"),
  chatSnapshot: () => call<ChatSnapshot>("chat_snapshot"),
  newChat: (workspaceId?: string | null) =>
    call<ChatSnapshot>("new_chat", { workspaceId: workspaceId ?? null }),
  openChat: (threadId: string) =>
    call<ChatSnapshot>("open_chat", { threadId }),
  deleteChat: (threadId: string) =>
    call<ChatSnapshot>("delete_chat", { threadId }),
  renameChat: (threadId: string, title: string) =>
    call<ChatSnapshot>("rename_chat", { threadId, title }),
  pinChat: (threadId: string, pinned: boolean) =>
    call<ChatSnapshot>("pin_chat", { threadId, pinned }),
  moveChat: (threadId: string, workspaceId?: string | null) =>
    call<ChatSnapshot>("move_chat", {
      threadId,
      workspaceId: workspaceId ?? null,
    }),
  clearChat: () => call<ChatSnapshot>("clear_chat"),
  sendMessage: (args: {
    engine: string;
    model: string;
    text: string;
    images?: string[];
    workspaceId?: string | null;
  }) => call<SendReceipt>("send_message", args),
  generateImage: (args: {
    engine: string;
    model: string;
    prompt: string;
    images?: string[];
    workspaceId?: string | null;
  }) => call<SendReceipt>("generate_image", args),
  generateVideo: (args: {
    engine: string;
    model: string;
    prompt: string;
    images?: string[];
    workspaceId?: string | null;
  }) => call<SendReceipt>("generate_video", args),
  stopMessage: (turnId: string) => call<boolean>("stop_message", { turnId }),
  resolveToolApproval: (id: string, approved: boolean) =>
    call<boolean>("resolve_tool_approval", { id, approved }),

  logs: (limit?: number) => call<LogLine[]>("logs", { limit: limit ?? 400 }),
  clearLogs: (source?: string | null) =>
    call<void>("clear_logs", { source: source ?? null }),

  plugins: () => call<PluginView[]>("plugins"),
  toolboxTools: () => call<ToolboxView>("toolbox_tools"),
  updateToolboxTool: (tool: ToolboxTool) =>
    call<ToolboxView>("update_toolbox_tool", { tool }),
  createToolboxTool: (tool: ToolboxTool) =>
    call<ToolboxView>("create_toolbox_tool", { tool }),
  toggleToolboxTool: (id: string, enabled: boolean) =>
    call<ToolboxView>("toggle_toolbox_tool", { id, enabled }),
  deleteToolboxTool: (id: string) =>
    call<ToolboxView>("delete_toolbox_tool", { id }),
  restoreToolboxTools: () => call<ToolboxView>("restore_toolbox_tools"),
  togglePlugin: (id: string, enabled: boolean) =>
    call<PluginView[]>("toggle_plugin", { id, enabled }),
  removePlugin: (id: string) => call<PluginView[]>("remove_plugin", { id }),
  restorePlugin: (id: string) => call<PluginView[]>("restore_plugin", { id }),
  rescanPlugins: () => call<PluginView[]>("rescan_plugins"),
  removedPlugins: () => call<string[]>("removed_plugins"),

  skills: () => call<SkillView[]>("skills"),
  rescanSkills: () => call<SkillView[]>("rescan_skills"),
  toggleSkill: (args: {
    scope: string;
    id: string;
    workspaceId?: string | null;
    enabled: boolean;
  }) => call<SkillView[]>("toggle_skill", args),
  skillDetail: (scope: string, id: string, workspaceId?: string | null) =>
    call<SkillDetail>("skill_detail", { scope, id, workspaceId: workspaceId ?? null }),
  createSkill: (name: string, description: string) =>
    call<SkillView>("create_skill", { name, description }),
  importSkill: () => call<SkillView | null>("import_skill"),
  removeSkill: (scope: string, id: string, workspaceId?: string | null) =>
    call<SkillView[]>("remove_skill", { scope, id, workspaceId: workspaceId ?? null }),
  restoreSkill: (id: string) => call<SkillView[]>("restore_skill", { id }),
  removedSkills: () => call<string[]>("removed_skills"),

  workspaces: () => call<Workspace[]>("workspaces"),
  addWorkspace: (path: string) =>
    call<Workspace[]>("add_workspace", { path }),
  chooseWorkspace: () => call<Workspace[] | null>("choose_workspace"),
  removeWorkspace: (id: string) =>
    call<Workspace[]>("remove_workspace", { id }),
  pinWorkspace: (id: string, pinned: boolean) =>
    call<Workspace[]>("pin_workspace", { id, pinned }),

  gatewayInfo: () => call<GatewayView>("gateway_info"),
  restartGateway: (port?: number) =>
    call<GatewayView>("restart_gateway", { port: port ?? null }),

  pickImages: () => call<string[]>("pick_images"),
  imageDataUrl: (path: string) => call<string>("image_data_url", { path }),
  savePastedImage: (dataUrl: string) =>
    call<string>("save_pasted_image", { dataUrl }),
  pasteImageFromClipboard: () =>
    call<string | null>("paste_image_from_clipboard"),
  setLaunchAtLogin: (enabled: boolean) =>
    call<void>("set_launch_at_login", { enabled }),
  openPath: (path: string) => call<void>("open_path", { path }),
  revealPath: (path: string) => call<void>("reveal_path", { path }),
  fullscreenMode: () => call<FullscreenMode>("fullscreen_mode"),
  setImmersiveFullscreen: (fullscreen: boolean) =>
    call<FullscreenMode>("set_immersive_fullscreen", { fullscreen }),
  toggleImmersiveFullscreen: () =>
    call<FullscreenMode>("toggle_immersive_fullscreen"),
  exitFullscreen: () => call<FullscreenMode>("exit_fullscreen"),
};

export function on<T>(event: string, handler: (payload: T) => void): Promise<UnlistenFn> {
  return listen<T>(event, (message) => handler(message.payload));
}

export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
