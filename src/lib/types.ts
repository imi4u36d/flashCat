// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

export type PageId =
  | "chat"
  | "gallery"
  | "memory"
  | "overview"
  | "models"
  | "engines"
  | "logs"
  | "settings"
  | "plugins";

export interface BrowserState {
  exists: boolean;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface MissionPolicy {
  allowedHosts: string[];
  allowInteraction: boolean;
  allowSubmit: boolean;
  maxSteps: number;
  maxMinutes: number;
  maxTokens: number;
}

export interface MissionPlanStep {
  text: string;
  done: boolean;
}

export interface MissionJournalEntry {
  step: number;
  at: number;
  action: string;
  detail: string;
  url: string;
  ok: boolean;
}

export type MissionStatus =
  | "running"
  | "paused"
  | "waiting"
  | "done"
  | "failed"
  | "stopped";

export interface Mission {
  id: string;
  goal: string;
  mode: "goal" | "wander";
  status: MissionStatus;
  engine: string;
  model: string;
  personaId: string | null;
  policy: MissionPolicy;
  plan: MissionPlanStep[];
  notes: string;
  journal: MissionJournalEntry[];
  steps: number;
  promptTokens: number;
  completionTokens: number;
  startedAt: number;
  updatedAt: number;
  pausedAt: number | null;
  finishedAt: number | null;
  waitReason: string | null;
  summary: string | null;
  error: string | null;
}

export interface MissionDraft {
  goal: string;
  engine: string;
  model: string;
  personaId?: string | null;
  allowedHosts: string[];
  allowInteraction: boolean;
  allowSubmit: boolean;
  maxSteps: number;
  maxMinutes: number;
  maxTokens: number;
  mode: "goal" | "wander";
}

export interface Settings {
  appearance: "system" | "light" | "dark";
  accentPreset: string;
  accentSeed: number | null;
  gatewayPort: number;
  autoStartEngine: boolean;
  launchAtLogin: boolean;
  defaultEngine: string | null;
  defaultModel: string | null;
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  presencePenalty: number;
  repetitionPenalty: number;
  maxTokens: number;
  thinkingMode: "off" | "on";
  reasoningEffort: "low" | "medium" | "high" | "xhigh";
  systemPrompt: string;
  hfEndpoint: string;
  hfToken: string;
  hubSource: string;
  sidebarVisible: boolean;
  chatColumnWidth: number;
  lastPage: PageId;
  enabledPlugins: Record<string, boolean>;
  reduceMotion: boolean;
  memoryEnabled: boolean;
  memoryAutoExtract: boolean;
  memoryMaxItems: number;
  memoryCaptureMode: "rich" | "key";
  defaultPersonaId: string | null;
  activeVoiceId: string | null;
  speechStyle: string;
  assistantIdentity: SelfIdentity;
  userIdentity: SelfIdentity;
  /// Hosts where the agent may click/type without a per-action approval.
  browserTrustedHosts: string[];
  autonomyWanderEnabled?: boolean;
  autonomyWanderIntervalMinutes?: number;
  autonomyWanderLast?: number;
}

export interface SelfIdentity {
  name: string;
  genderAge: string;
  body: string;
  appearance: string;
  style: string;
  imagePrompt: string;
  imageSeed: number | null;
  imageModel: string | null;
  referenceImages: string[];
}

export type PersonaIconName =
  | "persona"
  | "chat"
  | "heart"
  | "bolt"
  | "terminal"
  | "book"
  | "spark";

export interface Persona {
  id: string;
  name: string;
  tagline: string;
  icon: PersonaIconName | string;
  systemPrompt: string;
  temperature: number | null;
  topP: number | null;
  topK: number | null;
  minP: number | null;
  presencePenalty: number | null;
  repetitionPenalty: number | null;
  thinkingMode: "off" | "on" | null;
  reasoningEffort: "low" | "medium" | "high" | "xhigh" | null;
  identity: SelfIdentity;
  builtin: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PersonaDraft {
  name: string;
  tagline: string;
  icon: string;
  systemPrompt: string;
  temperature: number | null;
  topP: number | null;
  topK: number | null;
  minP: number | null;
  presencePenalty: number | null;
  repetitionPenalty: number | null;
  thinkingMode: "off" | "on" | null;
  reasoningEffort: "low" | "medium" | "high" | "xhigh" | null;
  identity?: SelfIdentity;
}

export type VoiceGender = "female" | "male" | "other";

export interface VoicePreset {
  id: string;
  name: string;
  gender: VoiceGender | string;
  tagline: string;
  style: string;
  voice: string | null;
  seed: number | null;
  sampleText: string;
  builtin: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface VoiceDraft {
  name: string;
  gender: VoiceGender | string;
  tagline: string;
  style: string;
  voice: string | null;
  seed: number | null;
  sampleText: string;
}

export interface PackView {
  id: string;
  version: string;
  root: string;
  source: "user" | "override" | "vendor" | "bundle";
  removable: boolean;
}

/// What the engine owes on the requests it is serving right now. The lifetime
/// averages on `RuntimeView` say how fast the engine has been going; these say
/// what is still ahead, which is the only way to estimate a wait.
export interface EngineThroughput {
  liveDecodeTps: number | null;
  livePrefillTps: number | null;
  pendingPrefillTokens: number;
  pendingOutputTokens: number | null;
  waitingRequests: number;
  takenAt: number;
}

export interface RuntimeView {
  state: "stopped" | "starting" | "loading" | "ready" | "unreachable" | "failed";
  phase: string | null;
  pid: number | null;
  port: number | null;
  model: string | null;
  startedAt: number | null;
  error: string | null;
  version: string | null;
  /// Background helper process (currently the resident image runtime).
  auxiliary: boolean;
  loadedModels: string[];
  activeRequests: number | null;
  waitingRequests: number | null;
  memoryBytes: number | null;
  peakMemoryBytes: number | null;
  contextWindow: number | null;
  contextTokens: number | null;
  avgDecodeTps: number | null;
  avgPrefillTps: number | null;
  chip: string | null;
  unifiedMemoryBytes: number | null;
  draftAcceptance: number | null;
  throughput: EngineThroughput | null;
}

export interface ModelRow {
  id: string;
  engine: string;
  name: string;
  path: string;
  bytes: number;
  modified: number;
  quantization: string | null;
  family: string | null;
  capabilities: string[];
  shared: boolean;
}

/// One oMLX model with the settings its page shows. oMLX stores these in its
/// own `model_settings.json`; flashCat reads and writes that store.
export interface OmlxModelSettings {
  id: string;
  displayName: string | null;
  modelType: string | null;
  loaded: boolean;
  thinkingDefault: boolean | null;
  preserveThinkingDefault: boolean | null;
  reasoningEfforts: string[];
  contextLength: number | null;
  /// Whether the model can use the speculative settings, and why not when it
  /// cannot. oMLX computes this; guessing would show switches the engine
  /// refuses at load time.
  dflashCompatible: boolean;
  dflashCompatibilityReason: string | null;
  mtpCompatible: boolean;
  mtpCompatibilityReason: string | null;
  /// Every setting as oMLX stores it. Render what is known, ignore the rest, so
  /// an upstream addition is an unknown key rather than a failed decode.
  settings: Record<string, unknown> | null;
}

/// What a settings change did. Saving is not applying: a speculative setting
/// needs the model reloaded, and a busy engine defers that.
export interface OmlxSettingsResult {
  settings: Record<string, unknown> | null;
  requiresReload: boolean;
  autoUnloaded: boolean;
  autoReloaded: boolean;
  /// The engine was busy, so the settings are saved but the running model still
  /// uses the old ones.
  reloadDeferred: boolean;
}

/// One per-model setting for an engine that stores them in engines.json.
/// `flag` is null when that engine has no argument for it, which the page shows
/// as unavailable rather than hiding — a field that silently does nothing is
/// what this table exists to prevent.
export interface ModelSettingField {
  key: string;
  title: string;
  detail: string;
  boolean: boolean;
  value: unknown;
  flag: string | null;
}

export type DownloadSource = "huggingFace" | "hfMirror" | "modelScope";

export interface UpstreamRelease {
  version: string;
  tag: string;
  title: string | null;
  publishedAt: string | null;
  pageUrl: string;
  prerelease: boolean;
}

export interface UpstreamStatus {
  engine: string;
  repository: string;
  installed: string | null;
  latest: UpstreamRelease | null;
  status: "current" | "update" | "unavailable";
  error: string | null;
  checkedAt: number;
  cached: boolean;
}

export interface PackRelease {
  version: string;
  url: string;
  sha256: string;
  bytes: number;
  minMacos: string;
  notes: string;
}

export interface HubItem {
  id: string;
  downloads: number;
  likes: number;
  lastModified: string | null;
  pipelineTag: string | null;
  library: string | null;
  tags: string[];
  format: "gguf" | "mlx" | "unknown" | string;
  gated: boolean;
  bytes: number | null;
}

export interface HubPage {
  items: HubItem[];
  page: number;
  hasMore: boolean;
  source: string;
  error: string | null;
}

export interface HubFile {
  name: string;
  bytes: number;
  lfs: boolean;
}

export interface HubVariant {
  id: string;
  label: string;
  bytes: number;
  parts: number;
  missingParts: number;
}

export interface HubCompanionOption {
  id: string;
  label: string;
  bytes: number;
  recommended: boolean;
}

export interface HubCompanion {
  kind: "ngram" | string;
  label: string;
  required: boolean;
  options: HubCompanionOption[];
}

export interface HubRepo {
  id: string;
  format: "gguf" | "mlx" | "unknown" | string;
  size: number;
  files: HubFile[];
  variants: HubVariant[];
  companions: HubCompanion[];
  requiresVariant: boolean;
  gated: boolean;
  tags: string[];
  library: string | null;
  suggestedEngines: string[];
  error: string | null;
}

export interface PackIndexView {
  engines: Record<string, PackRelease[]>;
  installed: Record<string, string[]>;
  source: string;
  sourceNote: string | null;
  updatedAt: number;
  available: boolean;
  error: string | null;
}

export interface PackTaskView {
  id: string;
  engine: string;
  version: string;
  state: "waiting" | "downloading" | "verifying" | "extracting" | "done" | "failed" | "cancelled";
  received: number;
  total: number;
  phase: string;
  error: string | null;
  startedAt: number;
}

export interface Recommendation {
  id: string;
  engine: string;
  name: string;
  detail: string;
  memoryGb: number;
  sizeGb: number;
  installed: boolean;
  repo: string;
  variant: string | null;
  quant: string | null;
}

export interface EngineView {
  id: string;
  name: string;
  summary: string;
  accent: string;
  adapter: string;
  defaultPort: number;
  minMacos: string;
  switchMode: "hot" | "restart";
  capabilities: string[];
  license: string | null;
  upstreamRepository: string | null;
  installed: PackView | null;
  installedVersions: PackView[];
  enabled: boolean;
  autoStart: boolean;
  lastModel: string | null;
  /// Last model loaded by the background image helper for this engine.
  imageModel: string | null;
  configuredPort: number | null;
  tuning: Tuning;
  draftAssignments: Record<string, string> | null;
  active: boolean;
  runtime: RuntimeView;
  models: ModelRow[];
}

export interface DraftOption {
  id: string;
  label: string;
  path: string;
  kind: string;
  bytes: number;
}

export interface DraftOptions {
  model: string;
  editable: boolean;
  note: string | null;
  automatic: DraftOption | null;
  options: DraftOption[];
  current: "auto" | "off" | "custom";
  selectedPath: string | null;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ToolResult {
  callId: string;
  content: string;
}

export interface ToolActivity {
  callId: string;
  name: string;
  arguments: string;
  status: "running" | "done";
  result?: string;
}

export interface ApprovalRequest {
  id: string;
  threadId: string;
  turnId: string;
  tool: string;
  title: string;
  detail: string;
  preview: string;
  danger: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  model: string | null;
  createdAt: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  reasoningTokens: number | null;
  cachedTokens: number | null;
  finishReason: string | null;
  seconds: number | null;
  tokensPerSecond: number | null;
  firstTokenSeconds: number | null;
  thinkingSeconds: number | null;
  reasoning: string | null;
  streaming: boolean;
  interrupted: boolean;
  error: string | null;
  toolCalls: ToolCall[];
  toolResults: ToolResult[];
  toolProtocol: string | null;
  skill: string | null;
  attachmentNames: string[];
  userImagePaths: string[];
  imagePaths: string[];
  imagePath: string | null;
  imageNote: string | null;
  imageSeed?: number | null;
  imageModel?: string | null;
  videoPath: string | null;
  videoNote: string | null;
  speechPaths: string[];
  speechPath: string | null;
  speechNote: string | null;
}

/// Per-conversation permission mode. `default` asks before every write, move,
/// delete and page interaction; `autonomous` runs ordinary writes and page
/// interactions on its own but still asks before a delete; `full` runs
/// everything. Read-only tools never ask.
export type PermissionMode = "default" | "autonomous" | "full";

export interface ChatThread {
  id: string;
  title: string;
  updatedAt: number;
  pinnedAt: number | null;
  workspaceId: string | null;
  personaId: string | null;
  voiceReplies: boolean;
  memoryEnabled: boolean;
  permissionMode: PermissionMode;
  messages: ChatMessage[];
}

export interface ChatSnapshot {
  threads: ChatThread[];
  activeThreadId: string | null;
  conversation: ChatMessage[];
}

export interface Workspace {
  path: string;
  name: string;
  sortIndex: number;
  pinnedAt: number | null;
}

export interface PluginPermission {
  id: string;
  title: string;
  detail: string;
  mode: "automatic" | "ask" | "denied" | string;
}

export interface PluginTool {
  id: string;
  title: string;
  summary: string;
  metaAction?: string;
  parameters?: unknown[];
  steps?: unknown[];
}

export interface ToolParameter {
  name: string;
  detail: string;
  type: "string" | "boolean" | "integer" | "object" | string;
  required: boolean;
  defaultValue: string | null;
}

export interface ToolStep {
  id: string;
  operation: string;
  arguments: Record<string, string>;
  forEach: string | null;
  output: string | null;
}

export interface ToolboxTool {
  id: string;
  title: string;
  summary: string;
  parameters: ToolParameter[];
  steps: ToolStep[];
  metaAction: string | null;
  isBuiltIn: boolean;
  enabled: boolean;
  revision: number;
  updatedAt: number;
}

export interface ToolboxView {
  tools: ToolboxTool[];
  available: boolean;
  enabled: boolean;
  path: string;
}

export interface PluginView {
  id: string;
  name: string;
  version: string;
  summary: string;
  icon: string;
  detail: string;
  capabilities: string[];
  permissions: PluginPermission[];
  tools: PluginTool[];
  sidebar: {
    title?: string;
    generalGroupTitle?: string;
    generalGroupID?: string;
  } | null;
  enabled: boolean;
  bundled: boolean;
  path: string;
}

export interface SkillView {
  id: string;
  name: string;
  description: string;
  scope: "user" | "project" | "claude" | string;
  path: string;
  workspaceId: string | null;
  enabled: boolean;
  removable: boolean;
  bytes: number;
}

export interface SkillResource {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
}

export interface SkillDetail {
  skill: SkillView;
  body: string;
  resources: SkillResource[];
}

export type MemoryCategory =
  | "profile"
  | "preference"
  | "moment"
  | "relationship"
  | "work"
  | "other";

export type MemorySource = "manual" | "tool" | "auto";

export interface MemoryMedia {
  id: string;
  kind: "image" | "sticker" | "video" | string;
  path: string;
  mime: string;
  sourceUrl: string;
  alt: string;
}

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory | string;
  tags: string[];
  pinned: boolean;
  enabled: boolean;
  source: MemorySource | string;
  sourceThreadId: string | null;
  sourceThreadTitle: string | null;
  sourceUrl?: string | null;
  body?: string | null;
  media?: MemoryMedia[];
  createdAt: number;
  updatedAt: number;
  lastRecalledAt: number | null;
  recallCount: number;
}

export interface MemoryImportResult {
  added: number;
  updated: number;
  skipped: number;
  total: number;
}

export interface DownloadTask {
  id: string;
  engine: string;
  repo: string;
  variant: string | null;
  model: string;
  state:
    | "pending"
    | "downloading"
    | "paused"
    | "done"
    | "failed"
    | "cancelled";
  received: number;
  total: number;
  filesDone: number;
  filesTotal: number;
  destination: string;
  error: string | null;
  shared: string[] | null;
  source: DownloadSource | string | null;
  companion: string | null;
  dedicated: boolean;
  /// This run diffs an installed copy and transfers only changed files.
  updating: boolean;
  /// "verifying" while local files are hashed to decide an update.
  phase: string;
  startedAt: number;
  updatedAt: number;
}

/// One local copy of a Hub repository, with the selection it was downloaded
/// with, so the model square can offer an incremental update.
export interface RepoInstall {
  engine: string | null;
  shared: boolean;
  destination: string;
  variant: string | null;
  companion: string | null;
  source: DownloadSource | string | null;
  complete: boolean;
  modified: number;
  /// Top-level file names of the installed copy.
  files: string[];
}

export interface Hardware {
  chip: string;
  cpuCores: number;
  memoryBytes: number;
  diskFreeBytes: number;
  platform: string;
}

export interface GatewayView {
  running: boolean;
  port: number;
  baseUrl: string;
  failure: string | null;
}

export interface RateSample {
  at: number;
  tps: number;
}

export interface RequestRecord {
  id: string;
  at: number;
  model: string;
  engine: string;
  protocol: string;
  client: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  firstTokenMs: number | null;
  durationMs: number;
  decodeTps: number | null;
  finishReason: string | null;
  error: string | null;
}

export interface ActiveProgress {
  id: string;
  model: string;
  engine: string;
  protocol: string;
  /// The conversation this request belongs to, when it came from one.
  threadId: string | null;
  tokens: number;
  elapsed: number;
  firstTokenSeconds: number | null;
  tps: number | null;
  /// Total prompt size to prefill; an estimate until the engine reports one.
  promptTokens: number | null;
  promptEstimated: boolean;
  /// Prompt tokens already processed, only when the engine reports it.
  promptProcessed: number | null;
  /// Output tokens still owed; null when no cap is set.
  pendingOutputTokens: number | null;
  /// Seconds until decoding ends, only when an output cap is set. The prefill
  /// wait is combined on the page with the engine's live prefill rate, which
  /// the meter cannot see before the first token.
  decodeEtaSeconds: number | null;
}

export interface UsageDay {
  requests: number;
  promptTokens: number;
  completionTokens: number;
}

export interface MetricsSnapshot {
  recent: RequestRecord[];
  samples: RateSample[];
  active: ActiveProgress[];
  usage: { days: Record<string, UsageDay> };
  liveTps: number;
}

export interface LogLine {
  seq: number;
  at: number;
  source: string;
  level: "debug" | "info" | "warning" | "error" | string;
  text: string;
}

export interface AppSnapshot {
  version: string;
  supportDir: string;
  hardware: Hardware;
  settings: Settings;
  engines: EngineView[];
  activeEngine: string | null;
  defaultEngine: string | null;
  chat: ChatSnapshot;
  workspaces: Workspace[];
  plugins: PluginView[];
  skills: SkillView[];
  memories: MemoryItem[];
  personas: Persona[];
  voices: VoicePreset[];
  downloads: DownloadTask[];
  gateway: GatewayView;
  metrics: MetricsSnapshot;
  logs: LogLine[];
  issues: string[];
  startedAt: number;
}

// Process-level knobs only. Every field here must reach the engine's command
// line or an HTTP call in src-tauri; a field the backend never reads is a
// switch the page renders and nothing honors. `Tuning` in engine/manifest.rs
// carries the matching guard.
//
// A setting that belongs to a model rather than to the process is not here —
// oMLX keeps those in its own store, read and written through the model page.
// See docs/model-settings.md.
export interface Tuning {
  mtp?: boolean | null;
  loadMtp?: boolean | null;
  mtpQuantBits?: number | null;
  dflash?: boolean | null;
  draftModel?: string | null;
  maxMemory?: string | null;
  maxContext?: string | null;
  languageOnly?: boolean | null;
  idleReleaseOff?: boolean | null;
  pleMemory?: string | null;
  pleSsdOffload?: boolean | null;
  extraArguments?: string | null;
  prefixCacheDiskGb?: number | null;
}

export interface EngineConfig {
  enabled: boolean;
  version: string | null;
  port: number | null;
  lastModel: string | null;
  autoStart: boolean;
  tuning: Tuning | null;
  draftAssignments: Record<string, string> | null;
}

export interface SendReceipt {
  threadId: string;
  turnId: string;
  workspaceId?: string | null;
  personaId?: string | null;
  user: ChatMessage;
  assistant: ChatMessage;
}
