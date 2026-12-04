// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::Mutex as AsyncMutex;

use crate::engine::descriptor::{Adapter, EngineDescriptor};
use crate::engine::manifest::{Manifest, TemplateContext, Tuning};
use crate::engine::store::{self, InstalledPack};
use crate::logs::now_seconds;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EngineRuntimeView {
    pub state: String,
    pub phase: Option<String>,
    pub pid: Option<u32>,
    pub port: Option<u16>,
    pub model: Option<String>,
    pub started_at: Option<f64>,
    pub error: Option<String>,
    pub version: Option<String>,
    pub loaded_models: Vec<String>,
    pub active_requests: Option<u64>,
    pub waiting_requests: Option<u64>,
    pub memory_bytes: Option<u64>,
    pub peak_memory_bytes: Option<u64>,
    pub context_window: Option<u64>,
    pub avg_decode_tps: Option<f64>,
    pub avg_prefill_tps: Option<f64>,
    pub chip: Option<String>,
    pub unified_memory_bytes: Option<u64>,
    pub draft_acceptance: Option<f64>,
}

impl EngineRuntimeView {
    pub fn stopped() -> Self {
        Self {
            state: "stopped".into(),
            ..Self::default()
        }
    }

    pub fn is_running(&self) -> bool {
        matches!(
            self.state.as_str(),
            "starting" | "loading" | "ready" | "unreachable"
        )
    }
}

struct Runtime {
    generation: u64,
    pack_root: PathBuf,
    manifest: Manifest,
    view: EngineRuntimeView,
}

#[derive(Default)]
pub struct RuntimeManager {
    inner: Mutex<HashMap<String, Runtime>>,
    prepare: AsyncMutex<()>,
    generation: Mutex<u64>,
}

impl RuntimeManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn snapshot(&self) -> BTreeMap<String, EngineRuntimeView> {
        self.inner
            .lock()
            .iter()
            .map(|(id, runtime)| (id.clone(), runtime.view.clone()))
            .collect()
    }

    pub fn view(&self, id: &str) -> Option<EngineRuntimeView> {
        self.inner
            .lock()
            .get(id)
            .map(|runtime| runtime.view.clone())
    }

    pub fn kill_all_now(&self) {
        let rows: Vec<(u32, u16, PathBuf)> = self
            .inner
            .lock()
            .values()
            .filter_map(|runtime| {
                Some((
                    runtime.view.pid?,
                    runtime.view.port?,
                    runtime.pack_root.clone(),
                ))
            })
            .collect();
        for (pid, port, root) in rows {
            kill_group(pid, false);
            for listener in port_listeners(port) {
                if process_belongs_to(listener, &root) {
                    unsafe {
                        libc::kill(listener as i32, libc::SIGTERM);
                    }
                }
            }
        }
    }

    fn next_generation(&self) -> u64 {
        let mut generation = self.generation.lock();
        *generation += 1;
        *generation
    }

    fn update_view(
        &self,
        id: &str,
        generation: u64,
        update: impl FnOnce(&mut Runtime),
    ) -> Option<EngineRuntimeView> {
        let mut map = self.inner.lock();
        let runtime = map.get_mut(id)?;
        if runtime.generation != generation {
            return None;
        }
        update(runtime);
        Some(runtime.view.clone())
    }

    pub async fn start(
        self: &Arc<Self>,
        state: &Arc<AppState>,
        id: &str,
        requested_model: Option<String>,
    ) -> Result<EngineRuntimeView, String> {
        let _guard = self.prepare.lock().await;
        self.start_locked(state, id, requested_model).await
    }

    async fn start_locked(
        self: &Arc<Self>,
        state: &Arc<AppState>,
        id: &str,
        requested_model: Option<String>,
    ) -> Result<EngineRuntimeView, String> {
        let pack = {
            let packs = state.packs.read();
            packs
                .latest(id)
                .cloned()
                .ok_or_else(|| format!("{id} 还没有安装运行时 pack"))?
        };
        let descriptor = pack.descriptor();
        if !descriptor.enabled_in(&pack) {
            return Err(format!(
                "{} 需要的 macOS {} 在这个系统上不可用",
                descriptor.display_name, descriptor.min_macos
            ));
        }

        let others: Vec<String> = self
            .inner
            .lock()
            .iter()
            .filter(|(engine, runtime)| engine.as_str() != id && runtime.view.is_running())
            .map(|(engine, _)| engine.clone())
            .collect();
        for other in others {
            self.stop_locked(state, &other).await?;
        }

        let config = state.config.read().config(id);
        let existing = self.view(id);
        if let Some(view) = existing.as_ref() {
            if view.is_running() {
                let same_model = match (&requested_model, &view.model) {
                    (None, _) => true,
                    (Some(wanted), Some(current)) => wanted == current,
                    (Some(_), None) => false,
                };
                if same_model {
                    return Ok(view.clone());
                }
                self.stop_locked(state, id).await?;
            }
        }

        let model = requested_model
            .filter(|value| !value.trim().is_empty())
            .or_else(|| config.last_model.clone())
            .or_else(|| {
                let layout = pack.descriptor().model_layout;
                crate::models::installed_model_ids(&state.paths, id, layout)
                    .into_iter()
                    .next()
            });
        if model.is_none() && descriptor.requires_model() {
            return Err(format!(
                "{} 需要一个模型：先下载或选择一个权重",
                descriptor.display_name
            ));
        }

        let port = allocate_port(state, id, &descriptor)?;
        let cache_dir = state.paths.support.join("prefix-cache").join(id);
        let _ = std::fs::create_dir_all(&cache_dir);
        let models_dir = state.paths.models_dir(id);
        let _ = std::fs::create_dir_all(&models_dir);

        let plan = build_launch_plan(state, &pack, &descriptor, model.as_deref(), port)?;
        state.log_line(
            id,
            "info",
            &format!(
                "启动 {} {} · profile={} · port={} · model={}",
                descriptor.display_name,
                pack.version,
                plan.profile,
                port,
                model.as_deref().unwrap_or("-")
            ),
        );

        let mut command = Command::new(&plan.program);
        command
            .args(&plan.args)
            .current_dir(&plan.working_directory)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .process_group(0);
        for (key, value) in &plan.environment {
            command.env(key, value);
        }
        let mut child = command
            .spawn()
            .map_err(|error| format!("启动 {} 失败：{error}", descriptor.display_name))?;
        let pid = child.id().ok_or_else(|| "引擎没有返回 pid".to_string())?;
        let generation = self.next_generation();
        let started = now_seconds();
        let view = EngineRuntimeView {
            state: "starting".into(),
            phase: Some("启动引擎".into()),
            pid: Some(pid),
            port: Some(port),
            model: model.clone(),
            started_at: Some(started),
            version: Some(pack.version.clone()),
            ..EngineRuntimeView::default()
        };
        {
            let mut map = self.inner.lock();
            map.insert(
                id.to_string(),
                Runtime {
                    generation,
                    pack_root: pack.root.clone(),
                    manifest: pack.manifest.clone(),
                    view: view.clone(),
                },
            );
        }
        let _ = std::fs::write(state.paths.pid_file(id), format!("{pid}\n"));
        state.emit("engine://status", json!({"engineId": id, "runtime": view}));

        if let Some(stdout) = child.stdout.take() {
            spawn_log_pump(state.clone(), id.to_string(), stdout);
        }
        if let Some(stderr) = child.stderr.take() {
            spawn_log_pump(state.clone(), id.to_string(), stderr);
        }
        spawn_reaper(
            state.clone(),
            Arc::clone(self),
            id.to_string(),
            generation,
            pid,
            child,
        );

        let ready = self
            .wait_until_ready(state, id, generation, &descriptor)
            .await;
        match ready {
            Ok(()) => {
                if descriptor.adapter == Adapter::Omlx {
                    if let Some(model) = model.as_deref().filter(|model| !model.is_empty()) {
                        sync_omlx_trust_remote_code(state, id, port, model).await;
                    }
                }
                {
                    let mut config = state.config.write();
                    let mut entry = config.config(id);
                    entry.last_model = model.clone();
                    entry.enabled = true;
                    entry.port = Some(port);
                    let _ = config.set(id, &entry);
                    let _ = config.set_active(id);
                }
                state.log_line(id, "info", "引擎就绪");
                if let Some(view) = self.view(id) {
                    state.emit("engine://status", json!({"engineId": id, "runtime": view}));
                }
                self.spawn_poller(state.clone(), id.to_string(), generation);
                Ok(self.view(id).unwrap_or_default())
            }
            Err(error) => {
                let _ = self.stop_locked(state, id).await;
                if let Some(view) = self.update_view(id, generation, |runtime| {
                    runtime.view.state = "failed".into();
                    runtime.view.phase = None;
                    runtime.view.error = Some(error.clone());
                    runtime.view.pid = None;
                }) {
                    state.emit("engine://status", json!({"engineId": id, "runtime": view}));
                }
                Err(error)
            }
        }
    }

    async fn wait_until_ready(
        &self,
        state: &Arc<AppState>,
        id: &str,
        generation: u64,
        descriptor: &EngineDescriptor,
    ) -> Result<(), String> {
        let deadline = tokio::time::Instant::now()
            + Duration::from_secs_f64(descriptor.startup_timeout.max(30.0));
        let manifest = {
            let map = self.inner.lock();
            map.get(id)
                .map(|runtime| runtime.manifest.clone())
                .ok_or_else(|| "引擎状态已失效".to_string())?
        };
        let port = self
            .view(id)
            .and_then(|view| view.port)
            .ok_or_else(|| "引擎端口已失效".to_string())?;
        let health_url = format!("http://127.0.0.1:{port}{}", manifest.health_path());
        let client = &state.http;
        let mut loading = false;
        loop {
            if !self.contains(id, generation) {
                return Err("启动已取消".into());
            }
            let Some(view) = self.view(id) else {
                return Err("启动已取消".into());
            };
            let Some(pid) = view.pid else {
                return Err("引擎进程已退出".into());
            };
            if !process_alive(pid) {
                let tail = state.log_tail(id, 12);
                let detail = tail
                    .last()
                    .map(|line| line.text.clone())
                    .unwrap_or_else(|| "没有更多日志".into());
                return Err(format!("引擎进程已退出：{detail}"));
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(format!(
                    "{} 在 {} 秒内没有就绪",
                    descriptor.display_name, descriptor.startup_timeout as u64
                ));
            }
            match client
                .get(&health_url)
                .timeout(Duration::from_secs(2))
                .send()
                .await
            {
                Ok(response) => {
                    let status = response.status().as_u16();
                    if status == manifest.health_ready_status() as u16 {
                        let updated = self.update_view(id, generation, |runtime| {
                            runtime.view.state = "ready".into();
                            runtime.view.phase = None;
                            runtime.view.error = None;
                        });
                        if let Some(view) = updated {
                            state.emit("engine://status", json!({"engineId": id, "runtime": view}));
                        }
                        return Ok(());
                    }
                    if manifest.health_loading_status() == Some(status as i32) {
                        if !loading {
                            loading = true;
                            let updated = self.update_view(id, generation, |runtime| {
                                runtime.view.state = "loading".into();
                                runtime.view.phase = Some("加载模型".into());
                            });
                            if let Some(view) = updated {
                                state.emit(
                                    "engine://status",
                                    json!({"engineId": id, "runtime": view}),
                                );
                            }
                        }
                    } else if status >= 500 && !loading {
                        let updated = self.update_view(id, generation, |runtime| {
                            runtime.view.state = "loading".into();
                            runtime.view.phase = Some("预热".into());
                        });
                        if let Some(view) = updated {
                            state.emit("engine://status", json!({"engineId": id, "runtime": view}));
                        }
                    }
                }
                Err(_) => {
                    if !loading {
                        // Still compiling / binding; keep the visible phase honest.
                        let _ = self.update_view(id, generation, |runtime| {
                            if runtime.view.phase.is_none() {
                                runtime.view.phase = Some("启动引擎".into());
                            }
                        });
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    }

    fn contains(&self, id: &str, generation: u64) -> bool {
        self.inner
            .lock()
            .get(id)
            .map(|runtime| runtime.generation == generation)
            .unwrap_or(false)
    }

    pub async fn stop(self: &Arc<Self>, state: &Arc<AppState>, id: &str) -> Result<(), String> {
        let _guard = self.prepare.lock().await;
        self.stop_locked(state, id).await
    }

    async fn stop_locked(self: &Arc<Self>, state: &Arc<AppState>, id: &str) -> Result<(), String> {
        let Some(runtime) = self.inner.lock().remove(id) else {
            return Ok(());
        };
        let pid = runtime.view.pid;
        let generation = runtime.generation;
        let port = runtime.view.port;
        let root = runtime.pack_root.clone();
        if let Some(pid) = pid {
            state.log_line(id, "info", &format!("停止引擎 pid={pid}"));
            kill_group(pid, false);
            let deadline = tokio::time::Instant::now() + Duration::from_secs(8);
            while process_alive(pid) && tokio::time::Instant::now() < deadline {
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
            if process_alive(pid) {
                state.log_line(id, "warning", "进程没有按时退出，发送 SIGKILL");
                kill_group(pid, true);
            }
        }
        // Splash's launcher re-execs into a server with a fresh process group.
        // The recorded pid can therefore be gone while the engine still owns
        // its port; close that listener too before reporting the engine stopped.
        if let Some(port) = port {
            let mut rounds = 0;
            loop {
                let listeners: Vec<u32> = port_listeners(port)
                    .into_iter()
                    .filter(|pid| process_belongs_to(*pid, &root))
                    .collect();
                if listeners.is_empty() {
                    break;
                }
                for listener in &listeners {
                    unsafe {
                        libc::kill(
                            *listener as i32,
                            if rounds >= 2 {
                                libc::SIGKILL
                            } else {
                                libc::SIGTERM
                            },
                        );
                    }
                }
                rounds += 1;
                if rounds > 4 {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(350)).await;
            }
        }
        let _ = std::fs::remove_file(state.paths.pid_file(id));
        let mut stopped = EngineRuntimeView::stopped();
        stopped.version = runtime.view.version.clone();
        stopped.model = runtime.view.model.clone();
        let _ = generation;
        state.emit(
            "engine://status",
            json!({"engineId": id, "runtime": stopped}),
        );
        Ok(())
    }

    pub async fn restart(
        self: &Arc<Self>,
        state: &Arc<AppState>,
        id: &str,
        model: Option<String>,
    ) -> Result<EngineRuntimeView, String> {
        let _guard = self.prepare.lock().await;
        self.stop_locked(state, id).await?;
        let model = model.or_else(|| state.config.read().config(id).last_model.clone());
        self.start_locked(state, id, model).await
    }

    /// Switch the weights a running engine serves. Hot engines unload/load in
    /// process; restart engines stop before they launch the new weights, which is
    /// what keeps two sets of Metal buffers from sharing the same unified memory.
    pub async fn prepare_model(
        self: &Arc<Self>,
        state: &Arc<AppState>,
        id: &str,
        model: &str,
    ) -> Result<EngineRuntimeView, String> {
        let _guard = self.prepare.lock().await;
        let Some(pack) = ({
            let packs = state.packs.read();
            packs.latest(id).cloned()
        }) else {
            return Err(format!("{id} 还没有安装运行时"));
        };
        let descriptor = pack.descriptor();
        let current = self.view(id);
        let running = current
            .as_ref()
            .map(|view| view.is_running())
            .unwrap_or(false);

        if !running {
            return self.start_locked(state, id, Some(model.to_string())).await;
        }
        if current.as_ref().and_then(|view| view.model.as_deref()) == Some(model)
            && current
                .as_ref()
                .map(|view| view.state == "ready")
                .unwrap_or(false)
        {
            return Ok(current.unwrap());
        }

        if descriptor.is_hot() {
            let port = current
                .as_ref()
                .and_then(|view| view.port)
                .ok_or_else(|| "引擎没有端口".to_string())?;
            let old = current.as_ref().and_then(|view| view.model.clone());
            if let Some(old) = old.as_deref() {
                if old != model {
                    if let Some(action) = pack
                        .manifest
                        .model_control
                        .as_ref()
                        .and_then(|control| control.unload.as_ref())
                    {
                        let _ = call_model_action(&state.http, port, action, old).await;
                    }
                }
            }
            if descriptor.adapter == Adapter::Omlx {
                sync_omlx_trust_remote_code(state, id, port, model).await;
            }
            if let Some(action) = pack
                .manifest
                .model_control
                .as_ref()
                .and_then(|control| control.load.as_ref())
            {
                call_model_action(&state.http, port, action, model)
                    .await
                    .map_err(|error| format!("加载 {model} 失败：{error}"))?;
            }
            let generation = self
                .inner
                .lock()
                .get(id)
                .map(|runtime| runtime.generation)
                .unwrap_or_default();
            let _ = self.update_view(id, generation, |runtime| {
                runtime.view.model = Some(model.to_string());
                runtime.view.state = "loading".into();
                runtime.view.phase = Some("切换模型".into());
            });
            if let Some(view) = self.view(id) {
                state.emit("engine://status", json!({"engineId": id, "runtime": view}));
            }
            // Wait for the engine to report the new weights as resident, or for
            // health to settle after a 503 loading window.
            let deadline = tokio::time::Instant::now() + Duration::from_secs(120);
            let mut settled = 0u32;
            loop {
                if tokio::time::Instant::now() >= deadline {
                    return Err(format!("{model} 在 120 秒内没有加载完成"));
                }
                if let Some(view) = self.view(id) {
                    if view.state == "ready" {
                        // Some engines' /v1/models does not carry a `loaded`
                        // flag at all. In that case a ready health probe after
                        // the load call is the only observable signal; require
                        // two consecutive polls so a stale 200 cannot pass.
                        if view.loaded_models.iter().any(|item| item == model) {
                            break;
                        }
                        if view.loaded_models.is_empty() {
                            settled += 1;
                            if settled >= 2 {
                                break;
                            }
                        }
                    } else {
                        settled = 0;
                    }
                }
                tokio::time::sleep(Duration::from_millis(600)).await;
                self.poll_once(state, id).await;
            }
            {
                let mut config = state.config.write();
                let mut entry = config.config(id);
                entry.last_model = Some(model.to_string());
                let _ = config.set(id, &entry);
                let _ = config.set_active(id);
            }
            if let Some(view) = self.view(id) {
                let mut view = view;
                view.state = "ready".into();
                view.phase = None;
                view.model = Some(model.to_string());
                state.emit("engine://status", json!({"engineId": id, "runtime": view}));
                return Ok(view);
            }
            return Ok(EngineRuntimeView::stopped());
        }

        self.stop_locked(state, id).await?;
        self.start_locked(state, id, Some(model.to_string())).await
    }

    pub async fn activate(
        self: &Arc<Self>,
        state: &Arc<AppState>,
        id: &str,
        model: Option<String>,
    ) -> Result<EngineRuntimeView, String> {
        let _guard = self.prepare.lock().await;
        let running: Vec<String> = self
            .inner
            .lock()
            .iter()
            .filter(|(engine, _)| engine.as_str() != id)
            .filter(|(_, runtime)| runtime.view.is_running())
            .map(|(engine, _)| engine.clone())
            .collect();
        for engine in running {
            self.stop_locked(state, &engine).await?;
        }
        {
            let mut config = state.config.write();
            let _ = config.set_active(id);
        }
        self.start_locked(state, id, model).await
    }

    fn spawn_poller(self: &Arc<Self>, state: Arc<AppState>, id: String, generation: u64) {
        let manager = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(1)).await;
                if !manager.contains(&id, generation) {
                    break;
                }
                if !manager.poll_once(&state, &id).await {
                    break;
                }
            }
        });
    }

    async fn poll_once(self: &Arc<Self>, state: &Arc<AppState>, id: &str) -> bool {
        let (manifest, port, generation, model) = {
            let map = self.inner.lock();
            let Some(runtime) = map.get(id) else {
                return false;
            };
            (
                runtime.manifest.clone(),
                runtime.view.port.unwrap_or_default(),
                runtime.generation,
                runtime.view.model.clone(),
            )
        };
        if port == 0 {
            return false;
        }
        let base = format!("http://127.0.0.1:{port}");
        let health = state
            .http
            .get(format!("{base}{}", manifest.health_path()))
            .timeout(Duration::from_secs(2))
            .send()
            .await;
        let healthy = health
            .as_ref()
            .map(|response| response.status().as_u16() == manifest.health_ready_status() as u16)
            .unwrap_or(false);
        let loading = health
            .as_ref()
            .map(|response| {
                manifest.health_loading_status() == Some(response.status().as_u16() as i32)
            })
            .unwrap_or(false);

        let models = state
            .http
            .get(format!("{base}{}", manifest.models_path()))
            .timeout(Duration::from_secs(2))
            .send()
            .await
            .ok();
        let models_json = match models {
            Some(response) if response.status().is_success() => response.json::<Value>().await.ok(),
            _ => None,
        };

        let mut status_json = None;
        for source in &manifest.telemetry {
            if source.role == "status" || source.role == "metrics" || source.role == "props" {
                if let Ok(response) = state
                    .http
                    .get(format!("{base}{}", source.path))
                    .timeout(Duration::from_secs(2))
                    .send()
                    .await
                {
                    if response.status().is_success() {
                        status_json = response.json::<Value>().await.ok();
                        if status_json.is_some() {
                            break;
                        }
                    }
                }
            }
        }
        if status_json.is_none() {
            for path in &manifest.status {
                if let Ok(response) = state
                    .http
                    .get(format!("{base}{path}"))
                    .timeout(Duration::from_secs(2))
                    .send()
                    .await
                {
                    if response.status().is_success() {
                        status_json = response.json::<Value>().await.ok();
                        if status_json.is_some() {
                            break;
                        }
                    }
                }
            }
        }

        let updated = self.update_view(id, generation, |runtime| {
            if healthy || loading {
                runtime.view.state = if healthy { "ready" } else { "loading" }.into();
                runtime.view.phase = if healthy {
                    None
                } else {
                    Some("加载模型".into())
                };
                runtime.view.error = None;
            }
            if let Some(models) = models_json.as_ref() {
                let mut ids = Vec::new();
                let mut loaded = Vec::new();
                if let Some(rows) = models.get("data").and_then(Value::as_array) {
                    for row in rows {
                        if let Some(id) = row.get("id").and_then(Value::as_str) {
                            ids.push(id.to_string());
                            let is_loaded =
                                row.get("loaded").and_then(Value::as_bool).unwrap_or(false);
                            if is_loaded {
                                loaded.push(id.to_string());
                            }
                        }
                    }
                }
                if !ids.is_empty() {
                    runtime.view.loaded_models = ids;
                }
                if let Some(model) = model.as_ref() {
                    if !loaded.is_empty() && loaded.iter().any(|item| item == model) {
                        runtime.view.state = "ready".into();
                    }
                }
            }
            if let Some(status) = status_json.as_ref() {
                ingest_status(&runtime.manifest.id, &mut runtime.view, status, id);
            }
        });
        if let Some(view) = updated {
            state.emit("engine://status", json!({"engineId": id, "runtime": view}));
        }

        self.view(id)
            .and_then(|view| view.pid)
            .map(process_alive)
            .unwrap_or(false)
    }
}

impl EngineDescriptor {
    fn enabled_in(&self, _pack: &InstalledPack) -> bool {
        // The pack's minimum OS is enforced by macOS itself when the engine
        // starts; the manifest is still browsable on an older system so the
        // model catalog stays visible.
        true
    }
}

fn spawn_log_pump<R>(state: Arc<AppState>, id: String, stream: R)
where
    R: tokio::io::AsyncRead + Unpin + Send + 'static,
{
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stream).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            state.log_line_engine(&id, &line);
        }
    });
}

fn spawn_reaper(
    state: Arc<AppState>,
    manager: Arc<RuntimeManager>,
    id: String,
    generation: u64,
    pid: u32,
    mut child: tokio::process::Child,
) {
    tauri::async_runtime::spawn(async move {
        let status = child.wait().await;
        let code = status
            .as_ref()
            .map(|status| status.code().unwrap_or(-1))
            .unwrap_or(-1);
        // A launcher that hands the port to a child and exits must not make the
        // UI drop a live engine. Only report a stop when nothing answers on the
        // engine's port any more.
        let port = manager
            .inner
            .lock()
            .get(&id)
            .and_then(|runtime| runtime.view.port);
        if code == 0 {
            if let Some(port) = port {
                if port_listening(port) {
                    if let Some(runtime) = manager.inner.lock().get_mut(&id) {
                        if runtime.generation == generation {
                            runtime.view.pid = None;
                        }
                    }
                    return;
                }
            }
        }
        let mut map = manager.inner.lock();
        let Some(runtime) = map.get_mut(&id) else {
            return;
        };
        if runtime.generation != generation || runtime.view.pid != Some(pid) {
            return;
        }
        runtime.view.state = if code == 0 { "stopped" } else { "failed" }.into();
        runtime.view.phase = None;
        runtime.view.pid = None;
        runtime.view.error = if code == 0 {
            None
        } else {
            Some(format!("引擎进程退出，退出码 {code}"))
        };
        let view = runtime.view.clone();
        drop(map);
        state.log_line(
            &id,
            if code == 0 { "info" } else { "error" },
            &format!("引擎进程退出，退出码 {code}"),
        );
        state.emit("engine://status", json!({"engineId": id, "runtime": view}));
    });
}

fn ingest_status(engine: &str, view: &mut EngineRuntimeView, status: &Value, _id: &str) {
    match engine {
        "omlx" => {
            view.version = string(status, &["version"]).or(view.version.take());
            view.memory_bytes = u64_at(status, &["model_memory_used"]).or(view.memory_bytes);
            view.active_requests = u64_at(status, &["active_requests"]);
            view.waiting_requests = u64_at(status, &["waiting_requests"]);
            view.avg_decode_tps = f64_at(status, &["avg_generation_tps"]);
            view.avg_prefill_tps = f64_at(status, &["avg_prefill_tps"]);
            if let Some(models) = status.get("loaded_models").and_then(Value::as_array) {
                let loaded: Vec<String> = models
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect();
                if !loaded.is_empty() {
                    view.loaded_models = loaded;
                }
            }
            if let Some(model) = string(status, &["default_model"]) {
                if view.model.is_none() {
                    view.model = Some(model);
                }
            }
        }
        "mtplx" => {
            view.active_requests =
                u64_at(status, &["active_requests", "scheduler.active_requests"]);
            view.context_window = u64_at(status, &["context_window"]);
            view.memory_bytes = u64_at(
                status,
                &["mem.phys_footprint_bytes", "mem.active_memory_bytes"],
            );
            view.peak_memory_bytes = u64_at(status, &["mem.peak_memory_bytes"]);
            view.chip = string(status, &["machine.chip"]);
            view.unified_memory_bytes = u64_at(status, &["machine.unified_memory_bytes"]);
            if let Some(model) = string(status, &["model_id"]) {
                if view.model.is_none() {
                    view.model = Some(model);
                }
            }
            if let Some(latest) = status.get("latest").filter(|value| !value.is_null()) {
                view.avg_decode_tps = f64_at(latest, &["display_decode_tok_s", "decode_tok_s"]);
                view.avg_prefill_tps = f64_at(latest, &["prefill_tok_s"]);
                let drafted = f64_at(latest, &["drafted_tokens"]).unwrap_or_default();
                let accepted = f64_at(latest, &["accepted_drafts"]).unwrap_or_default();
                if drafted > 0.0 {
                    view.draft_acceptance = Some(accepted / drafted);
                }
            }
        }
        "splash" => {
            view.memory_bytes = u64_at(status, &["memory.used_bytes", "memory_used_bytes"]);
            view.peak_memory_bytes = u64_at(status, &["memory.peak_bytes", "peak_memory_bytes"]);
            view.context_window = u64_at(status, &["context_window", "context.max_tokens"]);
            view.active_requests = u64_at(status, &["active_requests", "requests.active"]);
            view.avg_decode_tps = f64_at(
                status,
                &[
                    "decode_tokens_per_second",
                    "metrics.decode_tokens_per_second",
                ],
            );
            view.avg_prefill_tps = f64_at(
                status,
                &[
                    "prefill_tokens_per_second",
                    "metrics.prefill_tokens_per_second",
                ],
            );
            if let Some(model) = string(status, &["model", "model_id"]) {
                if view.model.is_none() {
                    view.model = Some(model);
                }
            }
        }
        "mlx-serve" => {
            view.active_requests = u64_at(status, &["active_requests"]);
            view.memory_bytes = u64_at(status, &["memory_used_bytes", "memory.active_bytes"]);
            view.peak_memory_bytes = u64_at(status, &["peak_memory_bytes"]);
            view.avg_decode_tps = f64_at(status, &["decode_tokens_per_second"]);
            view.avg_prefill_tps = f64_at(status, &["prefill_tokens_per_second"]);
        }
        _ => {
            view.avg_decode_tps = f64_at(status, &["decode_tokens_per_second"]);
            view.avg_prefill_tps = f64_at(status, &["prefill_tokens_per_second"]);
        }
    }
}

fn lookup<'a>(value: &'a Value, path: &str) -> Option<&'a Value> {
    let mut current = value;
    for part in path.split('.') {
        current = current.get(part)?;
    }
    Some(current)
}

fn u64_at(value: &Value, paths: &[&str]) -> Option<u64> {
    paths.iter().find_map(|path| {
        lookup(value, path).and_then(|value| {
            value
                .as_u64()
                .or_else(|| {
                    value
                        .as_i64()
                        .filter(|number| *number >= 0)
                        .map(|number| number as u64)
                })
                .or_else(|| {
                    value
                        .as_f64()
                        .filter(|number| *number >= 0.0)
                        .map(|number| number as u64)
                })
        })
    })
}

fn f64_at(value: &Value, paths: &[&str]) -> Option<f64> {
    paths
        .iter()
        .find_map(|path| lookup(value, path).and_then(Value::as_f64))
}

fn string(value: &Value, paths: &[&str]) -> Option<String> {
    paths.iter().find_map(|path| {
        lookup(value, path)
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    })
}

pub fn build_launch_plan(
    state: &Arc<AppState>,
    pack: &InstalledPack,
    descriptor: &EngineDescriptor,
    model: Option<&str>,
    port: u16,
) -> Result<crate::engine::manifest::LaunchPlan, String> {
    let manifest = &pack.manifest;
    if manifest.arch != "arm64" {
        return Err(format!("这个 pack 需要 {} 架构", manifest.arch));
    }
    let selected = model.unwrap_or("");
    let splash = descriptor.adapter == crate::engine::descriptor::Adapter::Splash;
    let config = state.config.read().config(&pack.id);
    let tuning = Tuning::effective(&pack.id, config.tuning.as_ref());
    let draft_choice = crate::models::draft_choice(config.draft_assignments.as_ref(), selected);
    let assembly = if splash && !selected.is_empty() {
        crate::models::resolved_assembly(&state.paths, selected)
    } else {
        None
    };
    let assembly_files = assembly
        .as_ref()
        .and_then(|assembly| crate::models::splash_launch_files(&assembly.join("target")));
    // Selecting "off" or another draft for an installed assembly means serving
    // its prepared target directory directly: `--assembly` always carries the
    // draft baked into the assembly. "Auto" keeps the fast `--assembly` path.
    let assembly_explicit = assembly.is_some()
        && assembly_files.is_some()
        && (draft_choice != crate::models::DraftChoice::Auto || tuning.dflash == Some(false));
    let use_assembly = assembly.is_some() && !assembly_explicit;
    // Shared weights are not a prepared assembly: Splash reads them in place
    // with `--target`, but still needs the local profile so the launcher does
    // not treat the id as something to download again.
    let shared = if splash && assembly.is_none() && !selected.is_empty() {
        crate::sharing::shared_model(&state.paths, selected)
            .filter(|_| crate::sharing::visible(&state.paths, selected, "splash"))
    } else {
        None
    };
    let model_path = if selected.is_empty() {
        PathBuf::new()
    } else if let Some(shared) = shared.as_ref() {
        shared.path.clone()
    } else if let Some(assembly) = assembly.as_ref() {
        if assembly_explicit {
            assembly.join("target")
        } else {
            store::model_path(&state.paths, &pack.id, descriptor.model_layout, selected)
        }
    } else {
        store::model_path(&state.paths, &pack.id, descriptor.model_layout, selected)
    };
    // A plain local model is served by the same local profile as a shared one;
    // `--target` hands Splash the file instead of a Hub id.
    let splash_files = if splash && !use_assembly && !selected.is_empty() {
        if assembly_explicit {
            assembly_files.clone()
        } else {
            crate::models::splash_launch_files(&model_path)
        }
    } else {
        None
    };
    if splash
        && assembly.is_some()
        && assembly_files.is_none()
        && (draft_choice != crate::models::DraftChoice::Auto || tuning.dflash == Some(false))
    {
        state.log_line(
            &pack.id,
            "warning",
            "装配里找不到 target 目录，草稿绑定无法生效，继续按装配启动",
        );
    }
    let (profile_name, profile) = if use_assembly || splash_files.is_some() {
        manifest
            .profile("local")
            .map(|profile| ("local".to_string(), profile))
            .or_else(|| manifest.launch_profile(descriptor.adapter))
    } else {
        manifest.launch_profile(descriptor.adapter)
    }
    .ok_or_else(|| "manifest 里没有可用的 launchProfiles".to_string())?;
    let model_id = if selected.is_empty() {
        String::new()
    } else {
        crate::models::model_argument(descriptor, manifest, selected, &model_path)
    };
    let models_dir = state.paths.models_dir(&pack.id);
    let _ = std::fs::create_dir_all(&models_dir);
    let context = TemplateContext {
        root: &pack.root,
        port,
        models: &models_dir,
        model: &model_id,
        model_id: selected,
        model_path: &model_path,
        support: &state.paths.support,
        home: &state.paths.home,
    };
    let program = PathBuf::from(context.expand(&manifest.entrypoint));
    let program = if program.is_absolute() {
        program
    } else {
        pack.root.join(program)
    };
    let working = context.expand(if manifest.working_directory.is_empty() {
        "."
    } else {
        &manifest.working_directory
    });
    let working_directory = if Path::new(&working).is_absolute() {
        PathBuf::from(working)
    } else {
        pack.root.join(working)
    };
    let mut args: Vec<String> = profile.args.iter().map(|arg| context.expand(arg)).collect();
    if use_assembly {
        if let Some(assembly) = assembly.as_ref() {
            args.extend(["--assembly".into(), assembly.display().to_string()]);
        }
    }
    if let Some(files) = splash_files.as_ref() {
        let (extra, warning) = crate::models::splash_launch_arguments(
            &state.paths,
            &pack.id,
            descriptor.model_layout,
            files,
            &draft_choice,
            tuning.draft_model.as_deref(),
            tuning.dflash != Some(false),
            tuning.language_only == Some(true),
        );
        if let Some(warning) = warning {
            state.log_line(&pack.id, "warning", &warning);
        }
        args.extend(extra);
    }
    let cache_dir = state.paths.support.join("prefix-cache").join(&pack.id);
    let _ = std::fs::create_dir_all(&cache_dir);
    args.extend(tuning.arguments(&pack.id, &cache_dir));
    let mut environment = BTreeMap::new();
    for (key, value) in &profile.environment {
        environment.insert(key.clone(), context.expand(value));
    }
    if let Some(warmup) = manifest.warmup.as_ref() {
        if let Some(cache) = warmup.cache_dir.as_ref() {
            let cache = context.expand(cache);
            let _ = std::fs::create_dir_all(&cache);
            for item in &warmup.precompiled {
                let source = pack.root.join(item);
                let name = source.file_name().map(|value| value.to_os_string());
                if let (true, Some(name)) = (source.exists(), name) {
                    let destination = Path::new(&cache).join(name);
                    if !destination.exists() {
                        let _ = std::fs::copy(&source, &destination);
                    }
                }
            }
        }
    }
    Ok(crate::engine::manifest::LaunchPlan {
        profile: profile_name,
        program,
        working_directory,
        args,
        environment,
    })
}

async fn call_model_action(
    client: &reqwest::Client,
    port: u16,
    action: &crate::engine::manifest::ManifestAction,
    model: &str,
) -> Result<(), String> {
    let path = action.path.replace(
        "{model}",
        &percent_encoding::utf8_percent_encode(model, percent_encoding::NON_ALPHANUMERIC)
            .to_string(),
    );
    let url = format!("http://127.0.0.1:{port}{path}");
    let mut request = match action.method().to_ascii_uppercase().as_str() {
        "GET" => client.get(url),
        "PUT" => client.put(url),
        "DELETE" => client.delete(url),
        _ => client.post(url),
    };
    if let Some(body) = action.body.as_ref() {
        request = request.json(&expand_body(body, model));
    }
    let response = request
        .timeout(Duration::from_secs(120))
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        return Err(format!(
            "HTTP {}：{}",
            status.as_u16(),
            text.chars().take(300).collect::<String>()
        ));
    }
    Ok(())
}

/// Push the engine-level switch for the model that is about to be served.
async fn sync_omlx_trust_remote_code(state: &Arc<AppState>, id: &str, port: u16, model: &str) {
    let trust = state
        .config
        .read()
        .tuning(id)
        .trust_remote_code
        .unwrap_or(true);
    match apply_omlx_trust_remote_code(state, port, model, trust).await {
        Ok(()) => state.log_line(id, "info", &format!("{model}：trust_remote_code={trust}")),
        Err(error) => state.log_line(
            id,
            "warning",
            &format!("设置 {model} 的 trust_remote_code 失败：{error}"),
        ),
    }
}

/// oMLX keeps `trust_remote_code` as a per-model security opt-in. flashCat's
/// engine settings surface it (default on) and push it for the model that is
/// about to be served. A pack that does not expose the admin route only logs a
/// warning; loading still proceeds with oMLX's own default.
async fn apply_omlx_trust_remote_code(
    state: &Arc<AppState>,
    port: u16,
    model: &str,
    trust: bool,
) -> Result<(), String> {
    let encoded = percent_encoding::utf8_percent_encode(model, percent_encoding::NON_ALPHANUMERIC)
        .to_string();
    let url = format!("http://127.0.0.1:{port}/admin/api/models/{encoded}/settings");
    let mut request = state
        .http
        .put(url)
        .json(&json!({"trust_remote_code": trust}))
        .timeout(Duration::from_secs(10));
    if let Some(key) = omlx_api_key(state) {
        request = request.header("Authorization", format!("Bearer {key}"));
    }
    let response = request.send().await.map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        return Err(format!(
            "HTTP {}：{}",
            status.as_u16(),
            text.chars().take(300).collect::<String>()
        ));
    }
    Ok(())
}

/// The admin API accepts the main oMLX key as a bearer token. Loopback runs
/// usually skip verification, but read the key so a stricter `settings.json`
/// still works.
fn omlx_api_key(state: &Arc<AppState>) -> Option<String> {
    let text =
        std::fs::read_to_string(state.paths.home.join(".omlx").join("settings.json")).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    value
        .get("auth")
        .and_then(|auth| auth.get("api_key"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|key| !key.is_empty())
        .map(str::to_string)
}

fn expand_body(body: &Value, model: &str) -> Value {
    match body {
        Value::String(text) => Value::String(text.replace("{model}", model)),
        Value::Array(items) => {
            Value::Array(items.iter().map(|item| expand_body(item, model)).collect())
        }
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(key, value)| (key.clone(), expand_body(value, model)))
                .collect(),
        ),
        other => other.clone(),
    }
}

fn allocate_port(
    state: &Arc<AppState>,
    id: &str,
    descriptor: &EngineDescriptor,
) -> Result<u16, String> {
    let preferred = state.config.read().port(id, descriptor);
    let size = descriptor.port_range_size.max(1);
    let mut candidates: Vec<u16> = (0..size)
        .map(|offset| preferred.saturating_add(offset as u16))
        .filter(|port| *port >= 1024)
        .collect();
    candidates.push(0);
    for port in candidates {
        if port == 0 {
            if let Ok(listener) = std::net::TcpListener::bind(("127.0.0.1", 0)) {
                if let Ok(address) = listener.local_addr() {
                    return Ok(address.port());
                }
            }
            continue;
        }
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return Ok(port);
        }
    }
    Err("没有可用的本机端口".into())
}

fn port_listening(port: u16) -> bool {
    std::net::TcpStream::connect_timeout(
        &std::net::SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_millis(250),
    )
    .is_ok()
}

fn port_listeners(port: u16) -> Vec<u32> {
    let Ok(output) = std::process::Command::new("/usr/sbin/lsof")
        .args(["-nP", "-ti", &format!("tcp:{port}")])
        .output()
    else {
        return Vec::new();
    };
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| line.trim().parse::<u32>().ok())
        .collect()
}

fn process_belongs_to(pid: u32, root: &Path) -> bool {
    let Ok(output) = std::process::Command::new("/bin/ps")
        .args(["-o", "command=", "-p", &pid.to_string()])
        .output()
    else {
        return false;
    };
    let command = String::from_utf8_lossy(&output.stdout);
    command.contains(&root.display().to_string()) || command.contains("flashCat/engines")
}

fn process_alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

pub fn kill_process_group(pid: u32) {
    if pid > 0 {
        kill_group(pid, true);
    }
}

fn kill_group(pid: u32, hard: bool) {
    let signal = if hard { libc::SIGKILL } else { libc::SIGTERM };
    unsafe {
        // The child is spawned as its own process group (`process_group(0)`), so
        // a negative pid reaches Python's workers too.
        if libc::kill(-(pid as i32), signal) != 0 {
            libc::kill(pid as i32, signal);
        }
    }
}
