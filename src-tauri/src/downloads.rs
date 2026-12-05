// SPDX-License-Identifier: MIT
// Copyright (c) 2026 wangzhuo

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

use crate::logs::now_seconds;
use crate::paths::{self, Paths};

/// Presence of this file marks a model directory as a still-running or
/// interrupted download. The model scanner skips these directories, so a
/// half-downloaded 36 GB folder never appears as an installed model.
pub(crate) const INCOMPLETE_MARKER: &str = ".flashcat-incomplete";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct DownloadTask {
    pub id: String,
    pub engine: String,
    pub repo: String,
    pub variant: Option<String>,
    pub model: String,
    pub state: String,
    pub received: u64,
    pub total: u64,
    pub files_done: u64,
    pub files_total: u64,
    pub destination: String,
    pub error: Option<String>,
    /// Present for a shared download: the engines the copy is authorized for.
    /// `engine` stays the lead engine so existing UI grouping keeps working.
    pub shared: Option<Vec<String>>,
    /// `huggingFace`, `hfMirror` or `modelScope`. None on tasks written before
    /// the source was recorded; those were all Hugging Face.
    pub source: Option<String>,
    pub started_at: f64,
    pub updated_at: f64,
}

struct TaskRuntime {
    task: DownloadTask,
    cancel: CancellationToken,
    /// Bumped every time a task is (re)started. A cancelled run that is still
    /// unwinding must not overwrite the state of the run that replaced it.
    epoch: u64,
}

pub struct DownloadManager {
    tasks: Mutex<HashMap<String, TaskRuntime>>,
    path: PathBuf,
    next_epoch: AtomicU64,
}

impl DownloadManager {
    pub fn load(paths: &Paths) -> Self {
        let path = paths.download_tasks_file();
        let mut tasks = HashMap::new();
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Ok(stored) = serde_json::from_str::<Vec<DownloadTask>>(&text) {
                for mut task in stored {
                    // A download cannot survive the process that was writing it;
                    // paused tasks keep their partial files and resume later.
                    if task.state == "downloading" || task.state == "pending" {
                        task.state = "paused".into();
                    }
                    // Older versions wrote straight into the model directory and
                    // left no marker; mark interrupted tasks on load so their
                    // partial folders stay out of the installed-model list.
                    if matches!(task.state.as_str(), "paused" | "failed" | "cancelled") {
                        let destination = PathBuf::from(&task.destination);
                        if destination.is_dir() {
                            let _ =
                                std::fs::write(destination.join(INCOMPLETE_MARKER), b"incomplete");
                        }
                    }
                    tasks.insert(
                        task.id.clone(),
                        TaskRuntime {
                            task,
                            cancel: CancellationToken::new(),
                            epoch: 0,
                        },
                    );
                }
            }
        }
        Self {
            tasks: Mutex::new(tasks),
            path,
            next_epoch: AtomicU64::new(1),
        }
    }

    pub fn list(&self) -> Vec<DownloadTask> {
        let mut tasks: Vec<DownloadTask> = self
            .tasks
            .lock()
            .values()
            .map(|runtime| runtime.task.clone())
            .collect();
        tasks.sort_by(|left, right| {
            right
                .updated_at
                .partial_cmp(&left.updated_at)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        tasks
    }

    pub fn pause(&self, id: &str) {
        let mut tasks = self.tasks.lock();
        if let Some(runtime) = tasks.get_mut(id) {
            runtime.cancel.cancel();
            runtime.task.state = "paused".into();
            runtime.task.updated_at = now_seconds();
        }
        drop(tasks);
        self.persist();
    }

    pub fn cancel(&self, id: &str) {
        let mut tasks = self.tasks.lock();
        if let Some(runtime) = tasks.get_mut(id) {
            runtime.cancel.cancel();
            runtime.task.state = "cancelled".into();
            runtime.task.error = None;
            runtime.task.updated_at = now_seconds();
        }
        drop(tasks);
        self.persist();
    }

    pub async fn remove(&self, id: &str) -> Result<(), String> {
        let runtime = self.tasks.lock().remove(id);
        if let Some(runtime) = runtime {
            runtime.cancel.cancel();
            let destination = PathBuf::from(&runtime.task.destination);
            // A Splash task's destination is the whole `models/splash` root:
            // its installer decides where each assembly goes. Deleting that
            // root would take every installed Splash model with the record, so
            // clearing the task only drops the record.
            let splash = runtime.task.engine == "splash";
            if !splash && destination.exists() && runtime.task.state != "done" {
                // A multi-GB model directory must never be deleted on the IPC
                // thread: remove_dir_all can stall long enough to freeze the
                // whole window while the user is cleaning up a cancelled task.
                tauri::async_runtime::spawn_blocking(move || {
                    std::fs::remove_dir_all(&destination)
                        .map_err(|error| format!("删除下载目录失败：{error}"))
                })
                .await
                .map_err(|error| error.to_string())??;
            }
        }
        self.persist();
        Ok(())
    }

    /// Download once into `shared-models/<owner--repo>` and authorize the
    /// selected engines. The actual filesystem links are made after the files
    /// are complete, so a half-download can never look like a usable model.
    pub fn start_shared_with_source(
        self: &Arc<Self>,
        state: &Arc<crate::state::AppState>,
        engines: &[String],
        repo: &str,
        variant: Option<String>,
        source: &str,
    ) -> Result<DownloadTask, String> {
        let source = crate::hub::normalized_source(source).to_string();
        let repo = repo.trim().to_string();
        let base = paths::repository_base(&repo).to_string();
        if !paths::is_safe_repository(&base) {
            return Err("仓库名必须是 owner/name".into());
        }
        let mut targets: Vec<String> = Vec::new();
        for engine in engines {
            if !crate::engine::descriptor::catalog_ids().contains(&engine.as_str()) {
                return Err(format!("未知引擎：{engine}"));
            }
            if !targets.contains(engine) {
                targets.push(engine.clone());
            }
        }
        if targets.is_empty() {
            return Err("共享下载至少要选择一个引擎".into());
        }
        let destination = crate::sharing::shared_path(&state.paths, &base);
        if !paths::contains(&destination, &state.paths.shared_models_dir()) {
            return Err("共享下载目标不在共享模型目录内".into());
        }
        let folder = crate::sharing::folder(&base);
        let id = format!(
            "shared:{folder}{}",
            variant
                .as_deref()
                .map(|value| format!(":{value}"))
                .unwrap_or_default()
        );
        {
            let tasks = self.tasks.lock();
            if let Some(runtime) = tasks.get(&id) {
                if matches!(runtime.task.state.as_str(), "downloading" | "pending") {
                    return Ok(runtime.task.clone());
                }
            }
        }
        if destination.is_dir() {
            // A complete shared copy is not downloaded twice. A paused or
            // failed task may resume into its existing partial files.
            let resumable = self
                .tasks
                .lock()
                .get(&id)
                .map(|runtime| {
                    matches!(
                        runtime.task.state.as_str(),
                        "paused" | "failed" | "cancelled"
                    )
                })
                .unwrap_or(false);
            if !resumable {
                return Err(format!("「{base}」已经在本机的共享目录里，不用重复下载"));
            }
        }
        let task = DownloadTask {
            id: id.clone(),
            engine: targets[0].clone(),
            repo: base.clone(),
            variant: variant.clone(),
            model: folder,
            state: "pending".into(),
            destination: destination.display().to_string(),
            shared: Some(targets.clone()),
            source: Some(source.clone()),
            started_at: now_seconds(),
            updated_at: now_seconds(),
            ..DownloadTask::default()
        };
        let cancel = CancellationToken::new();
        let epoch = self.next_epoch.fetch_add(1, Ordering::Relaxed);
        self.tasks.lock().insert(
            id.clone(),
            TaskRuntime {
                task: task.clone(),
                cancel: cancel.clone(),
                epoch,
            },
        );
        self.persist();
        let manager = Arc::clone(self);
        let state = state.clone();
        tauri::async_runtime::spawn(async move {
            manager.run(state, id, cancel, epoch).await;
        });
        Ok(task)
    }

    pub fn start_with_source(
        self: &Arc<Self>,
        state: &Arc<crate::state::AppState>,
        engine: &str,
        repo: &str,
        variant: Option<String>,
        source: &str,
    ) -> Result<DownloadTask, String> {
        let source = crate::hub::normalized_source(source).to_string();
        if source == "modelScope" && engine == "splash" {
            return Err("Splash 的专用安装器只支持 Hugging Face；ModelScope 请用共享下载，或选 oMLX / MTPLX / MLX-Serve".into());
        }
        let repo = repo.trim().to_string();
        let base = paths::repository_base(&repo).to_string();
        if !paths::is_safe_repository(&base) {
            return Err("仓库名必须是 owner/name".into());
        }
        let layout = crate::models::pack_layout(&state.paths, engine);
        let destination = if engine == "splash" {
            state.paths.models_dir(engine)
        } else {
            crate::engine::store::model_path(&state.paths, engine, layout, &repo)
        };
        if !paths::contains(&destination, &state.paths.models_root()) {
            return Err("下载目标不在模型目录内".into());
        }
        let id = format!(
            "{engine}:{}{}",
            paths::model_folder_name(&base),
            variant
                .as_deref()
                .map(|value| format!(":{value}"))
                .unwrap_or_default()
        );
        {
            let tasks = self.tasks.lock();
            if let Some(runtime) = tasks.get(&id) {
                if matches!(runtime.task.state.as_str(), "downloading" | "pending") {
                    return Ok(runtime.task.clone());
                }
            }
        }
        let model = match layout {
            _ if engine == "splash" => match variant.as_deref() {
                Some(value) => format!("{base}:{value}"),
                None => base.clone(),
            },
            crate::engine::descriptor::ModelLayout::Nested => base.clone(),
            _ => paths::model_folder_name(&base),
        };
        let task = DownloadTask {
            id: id.clone(),
            engine: engine.to_string(),
            repo: base.clone(),
            variant: variant.clone(),
            model,
            state: "pending".into(),
            destination: destination.display().to_string(),
            source: Some(source.clone()),
            started_at: now_seconds(),
            updated_at: now_seconds(),
            ..DownloadTask::default()
        };
        let cancel = CancellationToken::new();
        let epoch = self.next_epoch.fetch_add(1, Ordering::Relaxed);
        self.tasks.lock().insert(
            id.clone(),
            TaskRuntime {
                task: task.clone(),
                cancel: cancel.clone(),
                epoch,
            },
        );
        self.persist();
        let manager = Arc::clone(self);
        let state = state.clone();
        tauri::async_runtime::spawn(async move {
            manager.run(state, id, cancel, epoch).await;
        });
        Ok(task)
    }

    async fn run(
        self: Arc<Self>,
        state: Arc<crate::state::AppState>,
        id: String,
        cancel: CancellationToken,
        epoch: u64,
    ) {
        let (engine, repo, variant, destination, shared, source) = {
            let tasks = self.tasks.lock();
            let Some(runtime) = tasks.get(&id) else {
                return;
            };
            if runtime.epoch != epoch {
                return;
            }
            (
                runtime.task.engine.clone(),
                runtime.task.repo.clone(),
                runtime.task.variant.clone(),
                PathBuf::from(&runtime.task.destination),
                runtime.task.shared.clone(),
                runtime
                    .task
                    .source
                    .clone()
                    .unwrap_or_else(|| "huggingFace".into()),
            )
        };
        self.announce_state(&state, &id, epoch, "downloading", None);
        let result = if shared.is_some() {
            self.download_all(
                &state,
                &id,
                epoch,
                &engine,
                &repo,
                variant.as_deref(),
                &destination,
                &cancel,
                &source,
            )
            .await
        } else if engine == "splash" {
            self.prepare_splash(
                &state,
                &id,
                epoch,
                &repo,
                variant.as_deref(),
                &cancel,
                &source,
            )
            .await
        } else {
            self.download_all(
                &state,
                &id,
                epoch,
                &engine,
                &repo,
                variant.as_deref(),
                &destination,
                &cancel,
                &source,
            )
            .await
        };
        if let Err(error) = result {
            if cancel.is_cancelled() {
                // `cancel_download` already marked the task cancelled; an
                // unwinding run must not turn that into "paused".
                let cancelled = self
                    .tasks
                    .lock()
                    .get(&id)
                    .map(|runtime| runtime.task.state == "cancelled")
                    .unwrap_or(false);
                self.announce_state(
                    &state,
                    &id,
                    epoch,
                    if cancelled { "cancelled" } else { "paused" },
                    None,
                );
            } else {
                self.announce_state(&state, &id, epoch, "failed", Some(error));
            }
            return;
        }
        if let Some(engines) = shared {
            if let Err(error) = crate::sharing::grant(&state.paths, &repo, &engines) {
                self.announce_state(
                    &state,
                    &id,
                    epoch,
                    "failed",
                    Some(format!("共享授权写入失败：{error}")),
                );
                return;
            }
            state.log_line(
                "app",
                "info",
                &format!("共享模型就绪：{repo} → {}", engines.join(", ")),
            );
        }
        let _ = std::fs::remove_file(destination.join(INCOMPLETE_MARKER));
        self.announce_state(&state, &id, epoch, "done", None);
        state.log_line(
            "app",
            "info",
            &format!("模型下载完成：{repo} → {}", destination.display()),
        );
    }

    /// Splash's pack owns its model layout: a repository becomes a prepared
    /// assembly, with the DFlash2 draft attached. The pack's own installer is
    /// the only thing that knows how, so run it and translate its JSON progress
    /// lines rather than writing raw HF files into a folder Splash never reads.
    #[allow(clippy::too_many_arguments)]
    async fn prepare_splash(
        self: &Arc<Self>,
        state: &Arc<crate::state::AppState>,
        id: &str,
        epoch: u64,
        repo: &str,
        variant: Option<&str>,
        cancel: &CancellationToken,
        source: &str,
    ) -> Result<(), String> {
        if crate::hub::normalized_source(source) != "huggingFace"
            && crate::hub::normalized_source(source) != "hfMirror"
        {
            return Err(
                "Splash 的安装器只支持 Hugging Face / HF-Mirror；ModelScope 请用共享下载".into(),
            );
        }
        let pack = {
            let packs = state.packs.read();
            packs
                .latest("splash")
                .cloned()
                .ok_or_else(|| "Splash 还没有安装运行时 pack".to_string())?
        };
        let python = pack.root.join("python/bin/python3");
        if !python.exists() {
            return Err("Splash pack 里找不到 python/bin/python3".into());
        }
        let model = match variant {
            Some(variant) if !variant.is_empty() => format!("{repo}:{variant}"),
            _ => repo.to_string(),
        };
        let mut command = tokio::process::Command::new(&python);
        // `--models` and `--model` belong to the top-level parser: argparse
        // hands everything after the subcommand to `prepare`, which only knows
        // `--json-progress`, so the selection options must precede it.
        command
            .arg("-u")
            .arg("install/models.py")
            .arg("--models")
            .arg(state.paths.models_dir("splash"))
            .arg("--model")
            .arg(&model)
            .arg("prepare")
            .arg("--json-progress")
            .current_dir(&pack.root)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .process_group(0);
        let endpoint = match crate::hub::normalized_source(source) {
            "hfMirror" => "https://hf-mirror.com".to_string(),
            _ => state.settings.read().value.hf_base().to_string(),
        };
        command.env("HF_ENDPOINT", endpoint);
        let mut child = command
            .spawn()
            .map_err(|error| format!("启动 Splash 安装器失败：{error}"))?;
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let stderr_task = stderr.map(|stream| {
            tauri::async_runtime::spawn(async move {
                use tokio::io::AsyncBufReadExt;
                let mut lines = tokio::io::BufReader::new(stream).lines();
                let mut tail: Vec<String> = Vec::new();
                while let Ok(Some(line)) = lines.next_line().await {
                    tail.push(line);
                    if tail.len() > 12 {
                        tail.remove(0);
                    }
                }
                tail
            })
        });
        let mut total = 0u64;
        let mut received = 0u64;
        if let Some(stdout) = stdout {
            use tokio::io::AsyncBufReadExt;
            let mut lines = tokio::io::BufReader::new(stdout).lines();
            loop {
                let line = tokio::select! {
                    _ = cancel.cancelled() => {
                        crate::engine::runtime::kill_process_group(child.id().unwrap_or(0));
                        let _ = child.wait().await;
                        return Err("paused".into());
                    }
                    line = lines.next_line() => line,
                };
                let Ok(Some(line)) = line else { break };
                if let Ok(value) = serde_json::from_str::<Value>(&line) {
                    match value.get("event").and_then(Value::as_str) {
                        Some("download") => {
                            total = value.get("total").and_then(Value::as_u64).unwrap_or(total);
                            received = value
                                .get("done")
                                .and_then(Value::as_u64)
                                .unwrap_or(received);
                            self.progress(state, id, epoch, received, total, 0, 0);
                        }
                        Some("prepared") => {
                            if let Some(outcome) = value.get("outcome") {
                                if let Some(bytes) = outcome.get("bytes").and_then(Value::as_u64) {
                                    total = bytes;
                                    received = bytes;
                                }
                            }
                        }
                        Some("error") => {
                            let message = value
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("Splash 安装失败");
                            return Err(message.to_string());
                        }
                        _ => {}
                    }
                } else if line.starts_with("error:") {
                    state.log_line("splash", "error", &line);
                }
            }
        }
        let status = child.wait().await.map_err(|error| error.to_string())?;
        if !status.success() {
            let tail = match stderr_task {
                Some(task) => task.await.unwrap_or_default(),
                None => Vec::new(),
            };
            let detail = tail.last().cloned().unwrap_or_else(|| "查看日志".into());
            return Err(format!("Splash 安装失败：{detail}"));
        }
        self.progress(
            state,
            id,
            epoch,
            received.max(total),
            total.max(received),
            1,
            1,
        );
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn download_all(
        self: &Arc<Self>,
        state: &Arc<crate::state::AppState>,
        id: &str,
        epoch: u64,
        engine: &str,
        repo: &str,
        variant: Option<&str>,
        destination: &Path,
        cancel: &CancellationToken,
        source: &str,
    ) -> Result<(), String> {
        let source = crate::hub::normalized_source(source);
        let hf_base = match source {
            "hfMirror" => "https://hf-mirror.com".to_string(),
            _ => state.settings.read().value.hf_base().to_string(),
        };
        let mut revision = "main".to_string();
        let mut files: Vec<(String, u64)> = Vec::new();
        if source == "modelScope" {
            let (remote, resolved_revision) =
                crate::hub::model_scope_files(&state.http, repo).await?;
            revision = resolved_revision;
            for file in remote {
                if should_skip(&file.name) {
                    continue;
                }
                if let Some(variant) = variant {
                    if !variant_matches(&file.name, variant) {
                        continue;
                    }
                }
                files.push((file.name, file.bytes));
            }
        } else {
            let api = format!("{hf_base}/api/models/{repo}?blobs=true");
            let mut request = state.http.get(&api);
            let token = state.settings.read().value.hf_token.clone();
            if !token.is_empty() {
                request = request.header("Authorization", format!("Bearer {token}"));
            }
            let response = request
                .timeout(Duration::from_secs(40))
                .send()
                .await
                .map_err(|error| format!("读取仓库信息失败：{error}"))?;
            if !response.status().is_success() {
                return Err(format!(
                    "读取仓库信息失败：HTTP {}",
                    response.status().as_u16()
                ));
            }
            let info: Value = response
                .json()
                .await
                .map_err(|error| format!("仓库信息解析失败：{error}"))?;
            if let Some(rows) = info.get("siblings").and_then(Value::as_array) {
                for row in rows {
                    let Some(name) = row.get("rfilename").and_then(Value::as_str) else {
                        continue;
                    };
                    if should_skip(name) {
                        continue;
                    }
                    if let Some(variant) = variant {
                        if !variant_matches(name, variant) {
                            continue;
                        }
                    }
                    let size = row
                        .get("size")
                        .and_then(Value::as_u64)
                        .or_else(|| {
                            row.get("lfs")
                                .and_then(|lfs| lfs.get("size"))
                                .and_then(Value::as_u64)
                        })
                        .unwrap_or(0);
                    files.push((name.to_string(), size));
                }
            }
        }
        if files.is_empty() {
            return Err("仓库里没有可下载的权重文件".into());
        }
        let total: u64 = files.iter().map(|(_, size)| *size).sum();
        {
            let mut tasks = self.tasks.lock();
            if let Some(runtime) = tasks.get_mut(id) {
                runtime.task.total = total;
                runtime.task.files_total = files.len() as u64;
            }
        }
        self.emit(state, id);
        std::fs::create_dir_all(destination).map_err(|error| error.to_string())?;
        std::fs::write(destination.join(INCOMPLETE_MARKER), b"downloading")
            .map_err(|error| format!("写入下载标记失败：{error}"))?;

        let mut received_total = 0u64;
        for (index, (name, size)) in files.iter().enumerate() {
            if cancel.is_cancelled() {
                return Err("paused".into());
            }
            let target = destination.join(name);
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
            }
            if target.exists()
                && std::fs::metadata(&target)
                    .map(|metadata| *size > 0 && metadata.len() == *size)
                    .unwrap_or(false)
            {
                received_total = received_total.saturating_add(*size);
                self.progress(
                    state,
                    id,
                    epoch,
                    received_total,
                    total,
                    index as u64 + 1,
                    files.len() as u64,
                );
                continue;
            }
            let partial = target.with_extension(format!(
                "{}incomplete",
                target
                    .extension()
                    .map(|value| format!("{}.", value.to_string_lossy()))
                    .unwrap_or_default()
            ));
            let already = std::fs::metadata(&partial)
                .map(|value| value.len())
                .unwrap_or(0);
            let url = if source == "modelScope" {
                crate::hub::model_scope_resolve_url(repo, &revision, name)?
            } else {
                format!("{hf_base}/{repo}/resolve/main/{name}?download=true")
            };
            let mut request = state.http.get(url);
            if source == "modelScope" {
                request = request.header("User-Agent", "flashCat");
            }
            if already > 0 {
                request = request.header("Range", format!("bytes={already}-"));
            }
            if source != "modelScope" {
                let token = state.settings.read().value.hf_token.clone();
                if !token.is_empty() {
                    request = request.header("Authorization", format!("Bearer {token}"));
                }
            }
            let response = tokio::select! {
                _ = cancel.cancelled() => return Err("paused".into()),
                result = request.send() => result.map_err(|error| format!("下载 {name} 失败：{error}"))?,
            };
            if !response.status().is_success() {
                return Err(format!(
                    "下载 {name} 失败：HTTP {}",
                    response.status().as_u16()
                ));
            }
            let append = already > 0 && response.status().as_u16() == 206;
            let mut file = tokio::fs::OpenOptions::new()
                .create(true)
                .write(true)
                .append(append)
                .truncate(!append)
                .open(&partial)
                .await
                .map_err(|error| error.to_string())?;
            let mut file_received = if append { already } else { 0 };
            let mut stream = response.bytes_stream();
            let mut last_emit = std::time::Instant::now();
            loop {
                let chunk = tokio::select! {
                    _ = cancel.cancelled() => {
                        let _ = file.flush().await;
                        return Err("paused".into());
                    }
                    chunk = stream.next() => chunk,
                };
                let Some(chunk) = chunk else { break };
                let chunk = chunk.map_err(|error| format!("下载 {name} 中断：{error}"))?;
                file.write_all(&chunk)
                    .await
                    .map_err(|error| error.to_string())?;
                file_received = file_received.saturating_add(chunk.len() as u64);
                let done = received_total.saturating_add(file_received);
                if last_emit.elapsed() >= Duration::from_millis(200) {
                    last_emit = std::time::Instant::now();
                    self.progress(
                        state,
                        id,
                        epoch,
                        done,
                        total,
                        index as u64,
                        files.len() as u64,
                    );
                }
            }
            file.flush().await.map_err(|error| error.to_string())?;
            drop(file);
            if *size > 0 && file_received != *size {
                return Err(format!(
                    "下载 {name} 大小不符：期望 {size} B，实际 {file_received} B"
                ));
            }
            std::fs::rename(&partial, &target).map_err(|error| error.to_string())?;
            received_total = received_total.saturating_add(file_received);
            self.progress(
                state,
                id,
                epoch,
                received_total,
                total,
                index as u64 + 1,
                files.len() as u64,
            );
        }
        let _ = engine;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn progress(
        &self,
        state: &Arc<crate::state::AppState>,
        id: &str,
        epoch: u64,
        received: u64,
        total: u64,
        files_done: u64,
        files_total: u64,
    ) {
        {
            let mut tasks = self.tasks.lock();
            if let Some(runtime) = tasks.get_mut(id) {
                if runtime.epoch != epoch {
                    return;
                }
                runtime.task.received = received;
                runtime.task.total = total;
                runtime.task.files_done = files_done;
                runtime.task.files_total = files_total;
                runtime.task.updated_at = now_seconds();
            }
        }
        self.emit(state, id);
    }

    /// Returns whether the transition applied. A cancelled run that is still
    /// unwinding has an older epoch and must not touch the current run.
    fn set_state(&self, id: &str, epoch: u64, state: &str, error: Option<String>) -> bool {
        {
            let mut tasks = self.tasks.lock();
            let Some(runtime) = tasks.get_mut(id) else {
                return false;
            };
            if runtime.epoch != epoch {
                return false;
            }
            runtime.task.state = state.into();
            runtime.task.error = error;
            runtime.task.updated_at = now_seconds();
        }
        self.persist();
        true
    }

    /// Finished/failed are states the window renders, not just bookkeeping:
    /// persisting them without an event leaves the download card frozen at its
    /// last progress percentage (usually exactly 100%) until the next refresh.
    fn announce_state(
        &self,
        state: &Arc<crate::state::AppState>,
        id: &str,
        epoch: u64,
        name: &str,
        error: Option<String>,
    ) {
        if self.set_state(id, epoch, name, error) {
            self.emit(state, id);
        }
    }

    fn emit(&self, state: &Arc<crate::state::AppState>, id: &str) {
        // The guard must be released before emitting: `state.emit` fans out to
        // the webview and must never run under the task lock.
        let task = {
            let tasks = self.tasks.lock();
            tasks.get(id).map(|runtime| runtime.task.clone())
        };
        if let Some(task) = task {
            state.emit("download://progress", task);
        }
    }

    pub fn emit_task(&self, state: &Arc<crate::state::AppState>, id: &str) {
        self.emit(state, id);
    }

    pub fn emit_all(&self, state: &Arc<crate::state::AppState>) {
        // Snapshot first, then emit. `for id in self.tasks.lock().keys()...`
        // would keep the guard alive for the whole loop; the first `emit` then
        // re-locks the same (non-reentrant) mutex and deadlocks the thread,
        // which freezes every `snapshot` call on the main thread with it.
        let tasks: Vec<DownloadTask> = {
            let tasks = self.tasks.lock();
            tasks.values().map(|runtime| runtime.task.clone()).collect()
        };
        for task in tasks {
            state.emit("download://progress", task);
        }
    }

    fn persist(&self) {
        let tasks: Vec<DownloadTask> = self
            .tasks
            .lock()
            .values()
            .map(|runtime| runtime.task.clone())
            .collect();
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(text) = serde_json::to_string_pretty(&tasks) {
            let _ = std::fs::write(&self.path, text);
        }
    }
}

fn should_skip(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".md")
        || lower.ends_with(".gitattributes")
        || lower.starts_with('.')
        || lower.contains("readme")
        || lower.ends_with(".png")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".gif")
}

fn variant_matches(name: &str, variant: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    let variant = variant.to_ascii_uppercase();
    if upper.contains(&variant) {
        return true;
    }
    // A vision projector is part of every variant of a GGUF repository.
    upper.contains("MMPROJ") || upper.contains("PROJECTOR")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn variants_keep_projectors() {
        assert!(variant_matches("model-UD-Q4_K_M.gguf", "UD-Q4_K_M"));
        assert!(variant_matches("mmproj-model-f16.gguf", "UD-Q4_K_M"));
        assert!(!variant_matches("model-Q2_K.gguf", "UD-Q4_K_M"));
    }

    #[test]
    fn stale_run_cannot_overwrite_resumed_task_state() {
        let dir = std::env::temp_dir().join(format!("flashcat-download-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let task = DownloadTask {
            id: "task".into(),
            state: "paused".into(),
            ..Default::default()
        };
        let manager = DownloadManager {
            tasks: Mutex::new(HashMap::from([(
                "task".to_string(),
                TaskRuntime {
                    task,
                    cancel: CancellationToken::new(),
                    epoch: 7,
                },
            )])),
            path: dir.join("tasks.json"),
            next_epoch: AtomicU64::new(8),
        };
        // The cancelled run still unwinding has epoch 6; it must not turn the
        // resumed task (epoch 7) back into paused/done, and must not announce.
        assert!(!manager.set_state("task", 6, "failed", Some("stale".into())));
        assert_eq!(manager.list()[0].state, "paused");
        assert!(manager.set_state("task", 7, "done", None));
        assert_eq!(manager.list()[0].state, "done");
        let _ = std::fs::remove_dir_all(dir);
    }
}
