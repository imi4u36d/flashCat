// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::sync::Arc;

use parking_lot::RwLock;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::chat::{ChatSnapshot, ChatStore};
use crate::downloads::DownloadManager;
use crate::engine::descriptor;
use crate::engine::runtime::{EngineRuntimeView, RuntimeManager};
use crate::engine::store::{EngineConfig, EngineConfigStore, InstalledPacks, PackView};
use crate::gateway::GatewayView;
use crate::logs::{now_seconds, LogLine, LogStore};
use crate::metrics::{Meter, MetricsSnapshot};
use crate::models::{Hardware, ModelRow, Recommendation};
use crate::paths::Paths;
use crate::plugins::{PluginRegistry, PluginView};
use crate::settings::{Settings, SettingsStore};
use crate::skills::{SkillRegistry, SkillView};
use crate::workspaces::{Workspace, WorkspaceStore};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineView {
    pub id: String,
    pub name: String,
    pub summary: String,
    pub accent: String,
    pub adapter: String,
    pub default_port: u16,
    pub min_macos: String,
    pub switch_mode: String,
    pub capabilities: Vec<String>,
    pub license: Option<String>,
    pub upstream_repository: Option<String>,
    pub installed: Option<PackView>,
    pub installed_versions: Vec<PackView>,
    pub enabled: bool,
    pub auto_start: bool,
    pub last_model: Option<String>,
    /// Last model made resident by this engine's background helper slot.
    pub image_model: Option<String>,
    pub configured_port: Option<u16>,
    pub tuning: crate::engine::manifest::Tuning,
    /// Model id → draft directory (empty string = explicitly off).
    pub draft_assignments: Option<std::collections::BTreeMap<String, String>>,
    pub active: bool,
    pub runtime: EngineRuntimeView,
    pub models: Vec<ModelRow>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSnapshot {
    pub version: String,
    pub support_dir: String,
    pub hardware: Hardware,
    pub settings: Settings,
    pub engines: Vec<EngineView>,
    pub active_engine: Option<String>,
    pub default_engine: Option<String>,
    pub chat: ChatSnapshot,
    pub workspaces: Vec<Workspace>,
    pub plugins: Vec<PluginView>,
    pub skills: Vec<SkillView>,
    pub memories: Vec<crate::memory::MemoryItem>,
    pub personas: Vec<crate::personas::Persona>,
    pub voices: Vec<crate::voices::VoicePreset>,
    pub downloads: Vec<crate::downloads::DownloadTask>,
    pub gateway: GatewayView,
    pub metrics: MetricsSnapshot,
    pub logs: Vec<LogLine>,
    pub issues: Vec<String>,
    pub started_at: f64,
}

pub struct AppState {
    pub app: AppHandle,
    pub paths: Paths,
    pub settings: RwLock<SettingsStore>,
    pub config: RwLock<EngineConfigStore>,
    pub packs: RwLock<InstalledPacks>,
    pub runtime: Arc<RuntimeManager>,
    pub logs: RwLock<LogStore>,
    pub meter: Arc<Meter>,
    pub chat: ChatStore,
    /// Native voice-message playback. HTML audio needs a user gesture in
    /// WKWebView, so auto-playing a finished reply is owned by the backend.
    pub tts_player: Arc<crate::audio::Player>,
    pub http: reqwest::Client,
    pub gateway: RwLock<GatewayView>,
    pub gateway_cancel: parking_lot::Mutex<Option<tokio_util::sync::CancellationToken>>,
    pub approvals:
        parking_lot::Mutex<std::collections::HashMap<String, tokio::sync::oneshot::Sender<bool>>>,
    pub approval_requests:
        parking_lot::Mutex<std::collections::BTreeMap<String, crate::tools::ApprovalRequest>>,
    /// The single in-app browser child webview and its session state.
    pub browser: std::sync::Arc<crate::browser::BrowserHost>,
    /// Persistent autonomous browsing missions and their background runners.
    pub missions: Arc<crate::missions::MissionRuntime>,
    pub downloads: Arc<DownloadManager>,
    pub packs_installer: Arc<crate::packs::PackInstaller>,
    pub plugins: PluginRegistry,
    pub skills: SkillRegistry,
    pub memory: crate::memory::MemoryStore,
    pub personas: crate::personas::PersonaStore,
    pub voices: crate::voices::VoiceStore,
    pub toolbox: crate::toolbox::ToolboxStore,
    pub workspaces: WorkspaceStore,
    pub upstream: crate::upstream::UpstreamChecker,
    pub started_at: f64,
}

impl AppState {
    pub fn new(app: AppHandle, paths: Paths) -> Arc<Self> {
        let settings = SettingsStore::load(&paths);
        let config = EngineConfigStore::load(&paths);
        let packs = InstalledPacks::scan(&paths);
        let logs = LogStore::new(&paths);
        let meter = Meter::new(&paths);
        let chat = ChatStore::load(&paths);
        let downloads = Arc::new(DownloadManager::load(&paths));
        let plugins = PluginRegistry::load(&paths);
        let skills = SkillRegistry::load(&paths);
        skills.seed_builtins();
        let memory = crate::memory::MemoryStore::load(&paths);
        let personas = crate::personas::PersonaStore::load(&paths);
        let voices = crate::voices::VoiceStore::load(&paths);
        let toolbox = crate::toolbox::ToolboxStore::load(&paths, plugins.tool_seed_state());
        let workspaces = WorkspaceStore::load(&paths);
        let missions = Arc::new(crate::missions::MissionRuntime::new(&paths));
        let http = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(15))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let state = Arc::new(Self {
            app,
            paths,
            settings: RwLock::new(settings),
            config: RwLock::new(config),
            packs: RwLock::new(packs),
            runtime: Arc::new(RuntimeManager::new()),
            logs: RwLock::new(logs),
            meter: meter.clone(),
            chat,
            tts_player: crate::audio::Player::new(),
            http,
            gateway: RwLock::new(GatewayView {
                running: false,
                port: 0,
                base_url: String::new(),
                failure: None,
            }),
            gateway_cancel: parking_lot::Mutex::new(None),
            approvals: parking_lot::Mutex::new(std::collections::HashMap::new()),
            approval_requests: parking_lot::Mutex::new(std::collections::BTreeMap::new()),
            browser: std::sync::Arc::new(crate::browser::BrowserHost::default()),
            missions,
            downloads,
            packs_installer: Arc::new(crate::packs::PackInstaller::new()),
            plugins,
            skills,
            memory,
            personas,
            voices,
            toolbox,
            workspaces,
            upstream: crate::upstream::UpstreamChecker::new(),
            started_at: now_seconds(),
        });
        meter.spawn_sampler(state.app.clone());
        crate::sharing::synchronize(&state.paths);
        state
    }

    pub fn emit(&self, event: &str, payload: impl Serialize + Clone) {
        // Target the app's own webview explicitly. The in-app browser is a
        // second webview on the same window and holds remote pages, so a
        // broadcast would inject chat/tool payloads into whatever site the
        // agent is visiting.
        let _ = self
            .app
            .emit_to(tauri::EventTarget::webview("main"), event, payload);
    }

    pub fn log_line(&self, source: &str, level: &str, text: &str) {
        let line = {
            let mut logs = self.logs.write();
            logs.push(source, level, text)
        };
        if let Some(line) = line {
            self.emit("log://line", &line);
        }
    }

    pub fn log_line_engine(&self, source: &str, text: &str) {
        let line = {
            let mut logs = self.logs.write();
            logs.push_engine_line(source, text)
        };
        if let Some(line) = line {
            self.emit("log://line", &line);
        }
    }

    pub fn log_tail(&self, source: &str, limit: usize) -> Vec<LogLine> {
        self.logs
            .read()
            .lines
            .iter()
            .filter(|line| line.source == source)
            .rev()
            .take(limit)
            .cloned()
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect()
    }

    pub fn refresh_packs(&self) {
        let packs = InstalledPacks::scan(&self.paths);
        *self.packs.write() = packs;
        crate::sharing::synchronize(&self.paths);
    }

    pub fn engine_views(&self) -> Vec<EngineView> {
        let packs = self.packs.read();
        let config = self.config.read();
        let active = config.active_id();
        let views: Vec<EngineView> = descriptor::catalog()
            .into_iter()
            .map(|engine| {
                let installed = packs.latest(&engine.id);
                let versions: Vec<PackView> = packs
                    .by_engine
                    .get(&engine.id)
                    .map(|packs| packs.iter().map(|pack| pack.view()).collect())
                    .unwrap_or_default();
                let config_entry = config.config(&engine.id);
                let descriptor = installed
                    .map(|pack| pack.descriptor())
                    .unwrap_or_else(|| engine.clone());
                let models = crate::models::installed_models(
                    &self.paths,
                    &engine.id,
                    descriptor.model_layout,
                );
                EngineView {
                    id: engine.id.clone(),
                    name: engine.display_name.clone(),
                    summary: engine.summary.clone(),
                    accent: engine.accent.clone(),
                    adapter: format!("{:?}", engine.adapter).to_ascii_lowercase(),
                    default_port: engine.default_port,
                    min_macos: engine.min_macos.clone(),
                    switch_mode: match engine.switch_mode {
                        crate::engine::descriptor::SwitchMode::Hot => "hot".into(),
                        crate::engine::descriptor::SwitchMode::Restart => "restart".into(),
                    },
                    capabilities: engine.capabilities.clone(),
                    license: engine.license.clone(),
                    upstream_repository: engine.upstream_repository.clone(),
                    installed: installed.map(|pack| pack.view()),
                    installed_versions: versions,
                    enabled: config_entry.enabled,
                    auto_start: config_entry.auto_start,
                    last_model: config_entry.last_model.clone(),
                    image_model: config
                        .config(&crate::engine::runtime::auxiliary_slot(&engine.id))
                        .last_model,
                    configured_port: config_entry.port,
                    tuning: config.tuning(&engine.id),
                    draft_assignments: config_entry.draft_assignments.clone(),
                    active: active.as_deref() == Some(engine.id.as_str()),
                    // When only the background helper (image) instance runs,
                    // surface it on the engine card so the user can see the
                    // capability is resident and stop it from one place.
                    runtime: self.runtime.preferred_view(&engine.id),
                    models,
                }
            })
            .collect();
        views
    }

    pub fn refresh_tool_seeds(&self) {
        self.toolbox
            .apply_plugin_state(self.plugins.tool_seed_state());
    }

    pub fn recommendations_for(&self, engine: &str) -> Vec<Recommendation> {
        let packs = self.packs.read();
        crate::models::recommendations(&self.paths, &packs, engine)
    }

    pub fn update_engine_config(
        &self,
        id: &str,
        change: impl FnOnce(&mut EngineConfig),
    ) -> Result<(), String> {
        let mut config = self.config.write();
        let mut entry = config.config(id);
        change(&mut entry);
        config.set(id, &entry)
    }

    pub fn snapshot(&self) -> AppSnapshot {
        let settings = self.settings.read().value.clone();
        let chat = self.chat.snapshot();
        let workspaces = self.workspaces.list();
        let plugins = self.plugins.list();
        let skills = self.skills.list(&workspaces);
        let memories = self.memory.list();
        let personas = self.personas.list();
        let voices = self.voices.list();
        let downloads = self.downloads.list();
        let gateway = self.gateway.read().clone();
        let metrics = self.meter.snapshot();
        let logs = self
            .logs
            .read()
            .lines
            .iter()
            .rev()
            .take(400)
            .cloned()
            .collect::<Vec<_>>();
        let logs = logs.into_iter().rev().collect();
        let issues = {
            let packs = self.packs.read();
            let mut issues = packs.issues.clone();
            issues.extend(self.plugins.issues());
            issues.extend(self.skills.issues());
            issues
        };
        let engines = self.engine_views();
        let (active_engine, default_engine) = {
            let config = self.config.read();
            (config.active_id(), config.default_id())
        };
        AppSnapshot {
            version: env!("CARGO_PKG_VERSION").into(),
            support_dir: self.paths.support.display().to_string(),
            hardware: crate::models::hardware(),
            settings,
            engines,
            active_engine,
            default_engine,
            chat,
            workspaces,
            plugins,
            skills,
            memories,
            personas,
            voices,
            downloads,
            gateway,
            metrics,
            logs,
            issues,
            started_at: self.started_at,
        }
    }

    pub fn engine_launch_candidates(&self) -> Vec<(String, Option<String>)> {
        let packs = self.packs.read();
        let config = self.config.read();
        let settings = self.settings.read().value.clone();
        let mut result = Vec::new();
        for id in descriptor::catalog_ids() {
            if packs.latest(id).is_none() {
                continue;
            }
            let entry = config.config(id);
            if entry.auto_start {
                result.push((id.to_string(), entry.last_model.clone()));
            }
        }
        if settings.auto_start_engine && result.is_empty() {
            if let Some(id) = config
                .default_id()
                .or_else(|| config.active_id())
                .or_else(|| {
                    descriptor::catalog_ids()
                        .into_iter()
                        .find(|id| packs.latest(id).is_some())
                        .map(str::to_string)
                })
            {
                if packs.latest(&id).is_some() {
                    result.push((id.clone(), config.config(&id).last_model));
                }
            }
        }
        result
    }
}
