// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type {
  AppSnapshot,
  BrowserState,
  ChatSnapshot,
  DownloadTask,
  DraftOptions,
  EngineConfig,
  EngineThroughput,
  EngineView,
  GatewayView,
  LogLine,
  ModelRow,
  ModelSettingField,
  OmlxModelSettings,
  OmlxSettingsResult,
  HubPage,
  HubRepo,
  MemoryImportResult,
  MemoryItem,
  Mission,
  MissionDraft,
  PackIndexView,
  PackTaskView,
  Persona,
  PersonaDraft,
  PermissionMode,
  SelfIdentity,
  UpstreamStatus,
  MetricsSnapshot,
  PluginView,
  Recommendation,
  RepoInstall,
  RuntimeView,
  SendReceipt,
  Settings,
  SkillDetail,
  SkillView,
  ToolboxTool,
  ToolboxView,
  Tuning,
  VoiceDraft,
  VoicePreset,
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
  setImageModel: (engine: string, model: string) =>
    call<void>("set_image_model", { engine, model }),
  synthesizeSpeech: (args: {
    text: string;
    instructions?: string | null;
    voice?: string | null;
    seed?: number | null;
  }) =>
    call<string>("synthesize_speech", {
      text: args.text,
      instructions: args.instructions ?? null,
      voice: args.voice ?? null,
      seed: args.seed ?? null,
    }),
  playSpeech: (path: string) => call<void>("play_speech", { path }),
  stopSpeech: () => call<boolean>("stop_speech"),

  models: (engine: string) => call<ModelRow[]>("models", { engine }),
  allModels: () => call<ModelRow[]>("all_models"),
  deleteModel: (engine: string, model: string) =>
    call<void>("delete_model", { engine, model }),
  draftOptions: (engine: string, model: string) =>
    call<DraftOptions>("draft_options", { engine, model }),
  setDraftAssignment: (engine: string, model: string, choice: string) =>
    call<EngineView>("set_draft_assignment", { engine, model, choice }),

  // oMLX owns its per-model settings; these read and write that store rather
  // than a flashCat copy. See docs/model-settings.md.
  omlxModelSettings: (engine: string) =>
    call<OmlxModelSettings[]>("omlx_model_settings", { engine }),
  updateOmlxModelSettings: (engine: string, model: string, patch: Record<string, unknown>) =>
    call<OmlxSettingsResult>("update_omlx_model_settings", { engine, model, patch }),
  resetOmlxModelSettings: (engine: string, model: string) =>
    call<OmlxSettingsResult>("reset_omlx_model_settings", { engine, model }),

  // The engines without a settings API of their own store these in
  // engines.json and apply them as launch arguments.
  modelSettingsFields: (engine: string, model: string) =>
    call<ModelSettingField[]>("model_settings_fields", { engine, model }),
  updateModelSettings: (engine: string, model: string, patch: Record<string, unknown>) =>
    call<ModelSettingField[]>("update_model_settings", { engine, model, patch }),
  resetModelSettings: (engine: string, model: string) =>
    call<ModelSettingField[]>("reset_model_settings", { engine, model }),

  downloadModel: (
    engine: string,
    repo: string,
    variant?: string | null,
    companion?: string | null,
    source?: string | null,
    update?: boolean | null,
  ) =>
    call<DownloadTask>("download_model", {
      engine,
      repo,
      variant: variant ?? null,
      companion: companion ?? null,
      source: source ?? null,
      update: update ?? null,
    }),
  downloadSharedModel: (
    engines: string[],
    repo: string,
    variant?: string | null,
    companion?: string | null,
    source?: string | null,
    update?: boolean | null,
  ) =>
    call<DownloadTask>("download_shared_model", {
      engines,
      repo,
      variant: variant ?? null,
      companion: companion ?? null,
      source: source ?? null,
      update: update ?? null,
    }),
  repoInstalls: (repo: string) =>
    call<RepoInstall[]>("repo_installs", { repo }),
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
  engineThroughput: (engine: string) =>
    call<EngineThroughput | null>("engine_throughput", { engine }),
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
  setChatPersona: (threadId: string, personaId: string | null) =>
    call<ChatSnapshot>("set_chat_persona", {
      threadId,
      personaId,
    }),
  setChatVoice: (threadId: string, enabled: boolean) =>
    call<ChatSnapshot>("set_chat_voice", { threadId, enabled }),
  setChatMemory: (threadId: string, enabled: boolean) =>
    call<ChatSnapshot>("set_chat_memory", { threadId, enabled }),
  setChatPermission: (threadId: string, mode: PermissionMode) =>
    call<ChatSnapshot>("set_chat_permission", { threadId, mode }),
  clearChat: () => call<ChatSnapshot>("clear_chat"),
  sendMessage: (args: {
    engine: string;
    model: string;
    text: string;
    images?: string[];
    workspaceId?: string | null;
    useMemory?: boolean;
    personaId?: string | null;
    voiceReplies?: boolean;
    permissionMode?: PermissionMode | null;
  }) =>
    call<SendReceipt>("send_message", {
      ...args,
      useMemory: args.useMemory ?? true,
      personaId: args.personaId ?? null,
      voiceReplies: args.voiceReplies ?? null,
      permissionMode: args.permissionMode ?? null,
    }),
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

  browserOpen: (url: string) => call<BrowserState>("browser_open", { url }),
  browserNavigate: (url: string) =>
    call<BrowserState>("browser_navigate", { url }),
  browserSetBounds: (bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => call<void>("browser_set_bounds", bounds),
  browserVisible: (visible: boolean) =>
    call<void>("browser_visible", { visible }),
  browserState: () => call<BrowserState>("browser_state"),
  browserAction: (action: "back" | "forward" | "reload" | "stop") =>
    call<BrowserState>("browser_action", { action }),
  browserClose: () => call<void>("browser_close"),

  missions: () => call<Mission[]>("mission_list"),
  mission: (id: string) => call<Mission | null>("mission_get", { id }),
  missionStart: (draft: MissionDraft) =>
    call<Mission>("mission_start", { draft }),
  missionWander: (args: {
    engine: string;
    model: string;
    personaId?: string | null;
  }) =>
    call<Mission>("mission_wander", {
      engine: args.engine,
      model: args.model,
      personaId: args.personaId ?? null,
    }),
  missionPause: (id: string) => call<Mission>("mission_pause", { id }),
  missionResume: (id: string) => call<Mission>("mission_resume", { id }),
  missionStop: (id: string) => call<Mission>("mission_stop", { id }),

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

  memories: () => call<MemoryItem[]>("memories"),
  addMemory: (args: {
    content: string;
    category?: string | null;
    tags?: string[];
    pinned?: boolean;
    threadId?: string | null;
  }) =>
    call<MemoryItem[]>("add_memory", {
      content: args.content,
      category: args.category ?? null,
      tags: args.tags ?? [],
      pinned: args.pinned ?? false,
      threadId: args.threadId ?? null,
    }),
  updateMemory: (args: {
    id: string;
    content?: string;
    category?: string;
    tags?: string[];
    pinned?: boolean;
    enabled?: boolean;
  }) => call<MemoryItem[]>("update_memory", args),
  deleteMemory: (id: string) => call<MemoryItem[]>("delete_memory", { id }),
  clearMemories: () => call<MemoryItem[]>("clear_memories"),
  exportMemories: () => call<string | null>("export_memories"),
  importMemories: () => call<MemoryImportResult | null>("import_memories"),
  extractThreadMemories: (args: {
    engine: string;
    model: string;
    threadId: string;
  }) => call<MemoryItem[]>("extract_thread_memories", args),

  personas: () => call<Persona[]>("personas"),
  createPersona: (draft: PersonaDraft) =>
    call<Persona[]>("create_persona", { draft }),
  updatePersona: (id: string, draft: PersonaDraft) =>
    call<Persona[]>("update_persona", { id, draft }),
  duplicatePersona: (id: string) =>
    call<Persona[]>("duplicate_persona", { id }),
  deletePersona: (id: string) => call<Persona[]>("delete_persona", { id }),
  restoreBuiltinPersonas: () => call<Persona[]>("restore_builtin_personas"),
  resetPersona: (id: string) => call<Persona[]>("reset_persona", { id }),

  voices: () => call<VoicePreset[]>("voices"),
  createVoice: (draft: VoiceDraft) => call<VoicePreset[]>("create_voice", { draft }),
  updateVoice: (id: string, draft: VoiceDraft) =>
    call<VoicePreset[]>("update_voice", { id, draft }),
  duplicateVoice: (id: string) => call<VoicePreset[]>("duplicate_voice", { id }),
  deleteVoice: (id: string) => call<VoicePreset[]>("delete_voice", { id }),
  restoreBuiltinVoices: () => call<VoicePreset[]>("restore_builtin_voices"),
  resetVoice: (id: string) => call<VoicePreset[]>("reset_voice", { id }),
  selectVoice: (id: string) => call<Settings>("select_voice", { id }),

  saveIdentityImage: (path: string) => call<string>("save_identity_image", { path }),
  setIdentityReference: (args: {
    personaId?: string | null;
    path: string;
    seed?: number | null;
    model?: string | null;
    setPrimary?: boolean;
  }) =>
    call<{ path: string; identity: SelfIdentity; personaId: string | null }>(
      "set_identity_reference",
      {
        personaId: args.personaId ?? null,
        path: args.path,
        seed: args.seed ?? null,
        model: args.model ?? null,
        setPrimary: args.setPrimary ?? true,
      },
    ),
  generateIdentityPortrait: (args: {
    personaId?: string | null;
    prompt?: string | null;
    seed?: number | null;
    model?: string | null;
    useExistingReference?: boolean;
    referenceImages?: string[] | null;
    target?: "assistant" | "user";
  }) =>
    call<{ path: string; seed: number; model: string; usedReference: boolean }>(
      "generate_identity_portrait",
      {
        personaId: args.personaId ?? null,
        prompt: args.prompt ?? null,
        seed: args.seed ?? null,
        model: args.model ?? null,
        useExistingReference: args.useExistingReference ?? false,
        referenceImages: args.referenceImages ?? null,
        target: args.target ?? "assistant",
      },
    ),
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
